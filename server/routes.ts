import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import rateLimit from "express-rate-limit";
import crypto from "crypto";
import { storage } from "./storage";
import { isValidTimeZone, RecordingLimitReachedError } from "./recording-quota";
import { audioFormatFromBase64 } from "../shared/audio-format";
import {
  deleteRecordingMediaObject,
  readRecordingMedia,
  storeRecordingMedia,
  videoContentTypeFromBytes,
  type RecordingMediaKind,
  type RecordingMediaReference,
} from "./recording-media";
import { isAuthenticated, isSuperAdmin } from "./replit_integrations/auth";
import { normalizeFreeRecordingCmsContent } from "@shared/free-recording-copy";
import { db } from "./db";
import { searchMemoryTranscripts } from "./memory-search";
import { users } from "@shared/models/auth";
import { eq } from "drizzle-orm";
import { speechToText, speechToTextWithSegments, convertWebmToWav, validateMediaBuffer } from "./replit_integrations/audio/client";
import { insertRecordingSchema, insertCommentSchema, insertShareSchema, insertPromptSchema, insertPushSubscriptionSchema, PREMIUM_PRICE_MONTHLY, PREMIUM_PRICE_ANNUAL, VIDEO_UPGRADE_PRICE, GIFT_PRICE_1_MONTH, GIFT_PRICE_6_MONTHS, GIFT_PRICE_12_MONTHS, InsertRecording, Recording, legacyVoiceSelections } from "@shared/schema";
import { sendMemoirShareEmail, getCanonicalAppUrl, sendAccountDeletionScheduledEmail, sendAccountDeletionCancelledEmail } from "./lib/email";
import { createCancelDeletionToken, verifyTokenSignature } from "./lib/cancelDeletionToken";
import { DEFAULT_BRAND_CONFIG, hexToHsl } from "@shared/brand-config";
import { chatStorage } from "./replit_integrations/chat";
import OpenAI from "openai";
import { runAllAgents } from "./agents/orchestrator";
import * as fs from "fs";
import * as path from "path";
import JSZip from "jszip";
import { generateWireframePdf } from "./generate-wireframe";
import { generateBrandStandardsPdf } from "./generate-brand-standards";
import { generateSowPdf } from "./generate-sow";
import { generateMarketingPlanPdf } from "./generate-marketing-plan";
import { generateBusinessPlanPdf } from "./generate-business-plan";
import { generateTxt, generateSrt, generatePdf, generateDocx, generateMemoirPdf, generateMemoirDocx } from "./generate-export";
import webpush from "web-push";
import { z } from "zod";
import {
  getUncachableStripeClient,
  isStripeReady,
  STRIPE_NOT_READY_MESSAGE,
} from "./stripeClient";
import { getStripePriceId } from "./stripe-products";
import { fulfillStripeCheckoutSession } from "./stripe-payments";
import { registerLegacyVoiceRoutes } from "./legacy-voice-routes";

const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
});

const MAX_AUDIO_PAYLOAD_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_PAYLOAD_BYTES = 25 * 1024 * 1024;
const MAX_CONCURRENT_PROCESSING_JOBS = 3;
const AI_PROCESSING_TIMEOUT_MS = 180_000;

// Caps for the case-study AI endpoints. These bound prompt size, message
// size, and conversation history so that an authenticated user cannot
// drive unbounded AI token spend or hold long-lived SSE connections open.
const CASE_STUDY_AI_TIMEOUT_MS = 60_000;
const CASE_STUDY_MAX_TRANSCRIPTION_CHARS = 60_000;
const CASE_STUDY_CHAT_MAX_MESSAGE_CHARS = 4_000;
const CASE_STUDY_CHAT_MAX_HISTORY_MESSAGES = 30;
// Global cap on concurrent in-flight case-study AI requests. The per-user
// hourly rate limit (20 req/hr) bounds total volume but does not prevent a
// user from opening many simultaneous long-lived connections. This hard cap
// keeps the number of active upstream OpenAI calls (and SSE sockets) bounded
// regardless of request timing.
const MAX_CONCURRENT_CASE_STUDY_AI_JOBS = 5;
let activeCaseStudyAiJobs = 0;

let activeProcessingJobs = 0;

async function withRecordingMediaUrls<T extends Recording>(
  recording: T,
  pathForMedia: (kind: RecordingMediaKind) => string,
): Promise<T> {
  const availability = (await storage.getRecordingMediaAvailability([recording.id])).get(recording.id);
  return {
    ...recording,
    audioData: null,
    videoData: null,
    audioUrl: availability?.audio ? pathForMedia("audio") : null,
    videoUrl: availability?.video ? pathForMedia("video") : null,
  };
}

async function withRecordingMediaUrlsBatch<T extends Recording>(
  recordingsToDecorate: T[],
  pathForMedia: (recording: T, kind: RecordingMediaKind) => string,
): Promise<T[]> {
  const availability = await storage.getRecordingMediaAvailability(recordingsToDecorate.map(recording => recording.id));
  return recordingsToDecorate.map(recording => {
    const present = availability.get(recording.id);
    return {
      ...recording,
      audioData: null,
      videoData: null,
      audioUrl: present?.audio ? pathForMedia(recording, "audio") : null,
      videoUrl: present?.video ? pathForMedia(recording, "video") : null,
    };
  });
}

async function loadRecordingMedia(recordingId: number, kind: RecordingMediaKind): Promise<{
  buffer: Buffer;
  contentType: string;
  sha256?: string;
} | undefined> {
  const media = await storage.getRecordingMediaInfo(recordingId, kind);
  if (media.reference) {
    return {
      buffer: await readRecordingMedia(media.reference),
      contentType: media.reference.contentType,
      sha256: media.reference.sha256,
    };
  }
  if (!media.legacyData) return undefined;
  const buffer = Buffer.from(media.legacyData, "base64");
  return {
    buffer,
    contentType: kind === "video"
      ? videoContentTypeFromBytes(buffer)
      : audioFormatFromBase64(media.legacyData).mimeType,
  };
}

function mediaExtension(kind: RecordingMediaKind, contentType: string): string {
  if (kind === "video") {
    const videoExtensions: Record<string, string> = {
      "video/mp4": "mp4",
      "video/quicktime": "mov",
      "video/webm": "webm",
      "video/ogg": "ogv",
      "video/x-matroska": "mkv",
      "video/mpeg": "mpeg",
      "video/3gpp": "3gp",
    };
    return videoExtensions[contentType.split(";")[0].trim().toLowerCase()] || "webm";
  }
  const extensions: Record<string, string> = {
    "audio/webm": "webm",
    "audio/mp4": "m4a",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/ogg": "ogg",
    "audio/aac": "aac",
  };
  return extensions[contentType.split(";")[0].trim().toLowerCase()] || "bin";
}

const base64Payload = (maxBytes: number) =>
  z.string()
    .min(1, "Payload is required")
    .max(Math.ceil(maxBytes * 4 / 3) + 4, "Payload is too large")
    .regex(/^[A-Za-z0-9+/=_-]+$/, "Payload must be base64 encoded");
const storyDateInput = z.string().max(64).refine(value => !Number.isNaN(Date.parse(value)), "Invalid story date");
const positiveId = z.number().int().positive();
const clientUploadKeyInput = z.string().trim().min(1).max(128);
const recordingCreateSchema = z.object({
  audioData: base64Payload(MAX_AUDIO_PAYLOAD_BYTES),
  title: z.string().trim().max(200).optional(),
  storyDate: storyDateInput.optional(),
  spaceId: positiveId.optional(),
  clientUploadKey: clientUploadKeyInput.optional(),
}).strict();
const guestRecordingCreateSchema = recordingCreateSchema
  .omit({ spaceId: true, clientUploadKey: true })
  .extend({
    submissionId: z.string().uuid().optional(),
    expectedInviteId: positiveId.optional(),
  });
const videoRecordingCreateSchema = z.object({
  videoData: base64Payload(MAX_VIDEO_PAYLOAD_BYTES),
  videoContentType: z.string().max(127).optional(),
  title: z.string().trim().max(200).optional(),
  storyDate: storyDateInput.optional(),
  spaceId: positiveId.optional(),
  clientUploadKey: clientUploadKeyInput.optional(),
}).strict();
const recordingPatchSchema = z.object({
  title: z.string().trim().max(200).optional(),
  storyDate: storyDateInput.nullable().optional(),
  transcription: z.string().max(250_000).nullable().optional(),
  visibility: z.enum(["private", "shared"]).optional(),
  aiTitle: z.string().max(200).nullable().optional(),
  aiSummary: z.string().max(10_000).nullable().optional(),
  speakerMap: z.union([
    z.string().max(20_000),
    z.record(z.string(), z.string().max(200)).refine(value => Object.keys(value).length <= 100),
  ]).nullable().optional(),
  transcriptEdited: z.string().max(250_000).nullable().optional(),
}).strict();
const caseStudyCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  recordingIds: z.array(positiveId).max(200).optional(),
}).strict();
const caseStudyPatchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().max(250_000).nullable().optional(),
  summary: z.string().max(10_000).nullable().optional(),
  status: z.enum(["draft", "published"]).optional(),
  visibility: z.enum(["private", "public"]).optional(),
  recordingIds: z.array(positiveId).max(200).optional(),
}).strict();
const caseStudyChatSchema = z.object({
  message: z.string().trim().min(1).max(CASE_STUDY_CHAT_MAX_MESSAGE_CHARS),
  conversationId: z.number().int().positive().optional().nullable(),
}).strict();
const spaceCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(10_000).optional(),
}).strict();
const spacePatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(10_000).nullable().optional(),
}).strict();
const spaceMemberSchema = z.object({
  userId: z.string().trim().min(1).max(255),
  role: z.enum(["contributor", "viewer"]).optional(),
}).strict();
const spaceEmailInviteSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["contributor", "viewer"]),
}).strict();
const spaceInviteSchema = z.object({
  role: z.enum(["contributor", "viewer"]).default("contributor"),
  daysValid: z.coerce.number().int().min(1).max(90).default(7),
  email: z.string().trim().email().max(254).optional(),
  guestName: z.string().trim().max(200).optional(),
}).strict();
const guestSessionSchema = z.object({
  guestName: z.string().trim().max(200).optional(),
}).strict();
const adminRoleSchema = z.object({
  role: z.enum(["user", "superAdmin"]),
}).strict();

function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown, res: Response): z.infer<T> | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({
      message: "Invalid request body",
      issues: parsed.error.issues.slice(0, 10).map(issue => ({ path: issue.path, message: issue.message })),
    });
    return null;
  }
  return parsed.data;
}

function recordingLimitResponse(error: RecordingLimitReachedError, isSpaceOwnerQuota: boolean) {
  const resetLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: error.usage.timeZone,
    dateStyle: "long",
  }).format(error.usage.resetAt);
  const message = isSpaceOwnerQuota
    ? `The Space owner has reached the free plan limit of 5 recordings this month. It resets on ${resetLabel}.`
    : `You've reached the free plan limit of 5 recordings this month. Your limit resets on ${resetLabel}. Upgrade to Premium for unlimited recordings.`;
  return {
    code: error.code,
    message,
    used: error.usage.used,
    limit: error.usage.limit,
    remaining: 0,
    resetAt: error.usage.resetAt.toISOString(),
    upgradeUrl: isSpaceOwnerQuota ? null : "/pricing",
  };
}

function sendRecordingLimitResponse(
  res: Response,
  error: unknown,
  isSpaceOwnerQuota = false,
) {
  if (!(error instanceof RecordingLimitReachedError)) return false;
  res.status(429).json(recordingLimitResponse(error, isSpaceOwnerQuota));
  return true;
}

function makeAbortableTimeout(
  ms: number,
  label: string,
): { signal: AbortSignal; clear: () => void; abort: (reason?: unknown) => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`${label} timed out after ${ms}ms`));
  }, ms);
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer),
    abort: (reason?: unknown) => {
      clearTimeout(timer);
      if (!controller.signal.aborted) {
        controller.abort(reason ?? new Error(`${label} aborted`));
      }
    },
  };
}

const recordingUploadRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: (req: Request) => `user:${(req as any).userId ?? "anonymous"}`,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  handler: (_req: Request, res: Response) => {
    res.status(429).json({ message: "Too many recording uploads. Please wait before trying again." });
  },
});

function routeParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`Invalid route parameter: ${name}`);
  }
  return value;
}

function routeParamInt(req: Request, name: string): number {
  const value = Number.parseInt(routeParam(req, name), 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`Invalid numeric route parameter: ${name}`);
  }
  return value;
}

// Fire-and-forget audit log writer for recording lifecycle events.
// Failures are swallowed so they never block the host request.
async function logRecordingAudit(opts: {
  actorId: string;
  actorEmail?: string | null;
  action: "recording_created" | "recording_updated" | "recording_deleted" | "recording_shared" | "transcription_completed";
  recordingId: number;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}): Promise<void> {
  try {
    await storage.createAuditLog({
      actorId: opts.actorId,
      actorEmail: opts.actorEmail ?? null,
      action: opts.action,
      resourceType: "recording",
      resourceId: String(opts.recordingId),
      details: opts.details ?? {},
      ipAddress: opts.ipAddress ?? null,
    });
  } catch (err) {
    // Audit logging must never break the host request — swallow + log.
    console.error(`[audit] Failed to write ${opts.action} for recording ${opts.recordingId}:`, err);
  }
}

async function notifySpaceMembersOfRecording(opts: {
  spaceId: number;
  contributorUserId?: string | null;
  contributorDisplayName: string;
  recordingTitle: string;
}): Promise<void> {
  try {
    const [space, members] = await Promise.all([
      storage.getSpace(opts.spaceId),
      storage.getSpaceMembers(opts.spaceId),
    ]);
    if (!space) return;

    const title = `New recording in ${space.name}`;
    const body = `${opts.contributorDisplayName} added "${opts.recordingTitle}"`;
    const url = `/spaces/${opts.spaceId}`;

    await Promise.all(
      members.map(async (m) => {
        if (opts.contributorUserId && m.userId === opts.contributorUserId) return;
        const sub = await storage.getPushSubscription(m.userId);
        if (!sub) return;
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { auth: sub.auth, p256dh: sub.p256dh } },
            JSON.stringify({ title, body, url }),
          );
        } catch (sendErr: unknown) {
          console.error(`[push] Space recording notify failed for user ${m.userId}:`, sendErr);
          // Stale endpoint — drop the subscription so we stop hammering it
          const status = (sendErr as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            await storage.deletePushSubscription(m.userId).catch(() => {});
          }
        }
      }),
    );
  } catch (err: unknown) {
    console.error("[push] Failed to notify space members:", err);
  }
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  registerLegacyVoiceRoutes(app);

  const paymentRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: (req: Request) => `stripe:${(req as any).userId ?? "anonymous"}`,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ error: "Too many payment requests. Please wait before trying again." });
    },
  });

  const giftCodeRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req: Request) => `giftcode:${(req as any).userId ?? req.ip}`,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false, keyGeneratorIpFallback: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ error: "Too many gift code attempts. Please wait before trying again." });
    },
  });

  // Rate limit expensive AI calls on case-study endpoints. Caps both
  // generation and chat per user to bound external AI cost and prevent
  // a single account from monopolising upstream model resources.
  const caseStudyAiRateLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 20,
    keyGenerator: (req: Request) => `case-study-ai:${(req as any).userId ?? "anonymous"}`,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ message: "Too many AI requests. Please wait before trying again." });
    },
  });

  // Rate-limit user-search lookups per authenticated user. Even with exact-email
  // enforcement in storage, an attacker could script queries to confirm whether
  // specific email addresses have accounts. 20 lookups per 15 minutes is more
  // than enough for legitimate sharing while making bulk enumeration impractical.
  const userSearchRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req: Request) => `usersearch:${(req as any).userId ?? "anonymous"}`,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ message: "Too many search requests. Please wait before trying again." });
    },
  });

  const rejectStripeUntilReady = (res: Response): boolean => {
    if (isStripeReady()) return false;
    res.status(503).json({ message: STRIPE_NOT_READY_MESSAGE });
    return true;
  };

  const stripeCheckoutSchema = z.object({
    product: z.enum([
      "premium_monthly",
      "premium_annual",
      "video_upgrade",
      "gift_1_month",
      "gift_6_months",
      "gift_12_months",
    ]),
    recipientEmail: z.string().trim().email().max(255).optional(),
  }).strict();

  app.post("/api/stripe/checkout", isAuthenticated, paymentRateLimit, async (req: Request, res: Response) => {
    try {
      const parsed = stripeCheckoutSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid checkout details" });
      if (rejectStripeUntilReady(res)) return;

      const { product, recipientEmail } = parsed.data;
      const stripe = await getUncachableStripeClient();
      const priceId = await getStripePriceId(product);
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;
      const origin = getCanonicalAppUrl();
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [{ price: priceId, quantity: 1 }],
        customer_email: userRecord?.email || undefined,
        success_url: `${origin}/pricing?stripe=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/pricing?stripe=cancelled`,
        metadata: {
          userId,
          productKey: product,
          ...(recipientEmail ? { recipientEmail } : {}),
        },
      });
      if (!session.url) return res.status(502).json({ message: "Stripe did not return a checkout URL" });
      res.json({ url: session.url, sessionId: session.id });
    } catch (error) {
      console.error("Stripe checkout error:", error);
      res.status(500).json({ message: "Failed to start Stripe checkout" });
    }
  });

  app.get("/api/stripe/checkout-session/:sessionId", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const sessionId = routeParam(req, "sessionId");
      if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
        return res.status(400).json({ message: "Invalid Stripe checkout session" });
      }
      if (rejectStripeUntilReady(res)) return;
      const stripe = await getUncachableStripeClient();
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.metadata?.userId !== (req as any).userId) {
        return res.status(403).json({ message: "Checkout session does not belong to this account" });
      }
      const result = await fulfillStripeCheckoutSession(session);
      res.json({ paid: session.payment_status === "paid", fulfilled: result.fulfilled,
        giftCode: result.giftCode, giftMonths: result.giftMonths });
    } catch (error) {
      console.error("Stripe checkout session error:", error);
      res.status(500).json({ message: "Failed to verify Stripe checkout" });
    }
  });

  app.get("/api/branding", async (req: Request, res: Response) => {
    try {
      const branding = await storage.getBranding();
      if (!branding) {
        return res.json(DEFAULT_BRAND_CONFIG);
      }
      const heroSlides = branding.heroSlides ? JSON.parse(branding.heroSlides) : undefined;
      const featuresContent = branding.featuresContent ? JSON.parse(branding.featuresContent) : undefined;
      const normalizedContent = normalizeFreeRecordingCmsContent(heroSlides, featuresContent);
      const normalizedHeroJson = normalizedContent.heroSlides === undefined
        ? undefined
        : JSON.stringify(normalizedContent.heroSlides);
      const normalizedFeaturesJson = normalizedContent.featuresContent === undefined
        ? undefined
        : JSON.stringify(normalizedContent.featuresContent);
      const copyUpdate: Record<string, string> = {};
      if (normalizedHeroJson !== branding.heroSlides && normalizedHeroJson !== undefined) {
        copyUpdate.heroSlides = normalizedHeroJson;
      }
      if (normalizedFeaturesJson !== branding.featuresContent && normalizedFeaturesJson !== undefined) {
        copyUpdate.featuresContent = normalizedFeaturesJson;
      }
      if (Object.keys(copyUpdate).length > 0) {
        await storage.updateBranding(copyUpdate).catch(error => {
          console.error("Failed to persist corrected free-plan CMS copy:", error);
        });
      }
      res.json({
        appName: branding.appName,
        tagline: branding.tagline,
        subtitle: branding.subtitle,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.secondaryColor,
        logoUrl: branding.logoUrl,
        faviconUrl: branding.faviconUrl,
        heroSlides: normalizedContent.heroSlides,
        featuresContent: normalizedContent.featuresContent,
        benefitsContent: branding.benefitsContent ? JSON.parse(branding.benefitsContent) : undefined,
        caseStudyContent: branding.caseStudyContent ? JSON.parse(branding.caseStudyContent) : undefined,
        trialDays: branding.trialDays,
        poweredByVisible: branding.poweredByVisible,
        documentClientName: branding.documentClientName,
        documentAuthor: branding.documentAuthor,
      });
    } catch (error) {
      res.json(DEFAULT_BRAND_CONFIG);
    }
  });

  app.put("/api/branding", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const data = req.body;
      const updateData: any = {};
      if (data.appName !== undefined) updateData.appName = data.appName;
      if (data.tagline !== undefined) updateData.tagline = data.tagline;
      if (data.subtitle !== undefined) updateData.subtitle = data.subtitle;
      if (data.primaryColor !== undefined) updateData.primaryColor = data.primaryColor;
      if (data.secondaryColor !== undefined) updateData.secondaryColor = data.secondaryColor;
      if (data.logoUrl !== undefined) updateData.logoUrl = data.logoUrl;
      if (data.faviconUrl !== undefined) updateData.faviconUrl = data.faviconUrl;
      const normalizedContent = normalizeFreeRecordingCmsContent(data.heroSlides, data.featuresContent);
      if (data.heroSlides !== undefined) updateData.heroSlides = JSON.stringify(normalizedContent.heroSlides);
      if (data.featuresContent !== undefined) updateData.featuresContent = JSON.stringify(normalizedContent.featuresContent);
      if (data.benefitsContent !== undefined) updateData.benefitsContent = JSON.stringify(data.benefitsContent);
      if (data.caseStudyContent !== undefined) updateData.caseStudyContent = JSON.stringify(data.caseStudyContent);
      if (data.trialDays !== undefined) updateData.trialDays = data.trialDays;
      if (data.poweredByVisible !== undefined) updateData.poweredByVisible = data.poweredByVisible;
      if (data.documentClientName !== undefined) updateData.documentClientName = data.documentClientName || null;
      if (data.documentAuthor !== undefined) updateData.documentAuthor = data.documentAuthor || null;

      const result = await storage.updateBranding(updateData);

      const actor = (req as any).userRecord;
      if (actor) {
        await storage.createAuditLog({
          actorId: (req as any).userId,
          actorEmail: actor.email,
          action: "branding_updated",
          resourceType: "branding",
          details: { fields: Object.keys(updateData) },
          ipAddress: req.ip,
        });
      }

      res.json(result);
    } catch (error) {
      res.status(500).json({ message: "Failed to update branding" });
    }
  });

  app.get("/api/account/time-zones", isAuthenticated, (_req: Request, res: Response) => {
    const timeZones = ["UTC", ...Intl.supportedValuesOf("timeZone")]
      .sort((left, right) => left.localeCompare(right));
    return res.json({ timeZones });
  });

  app.put("/api/account/time-zone", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const body = z.object({
        timeZone: z.string().min(1).max(64),
        detected: z.boolean().optional(),
      }).safeParse(req.body);
      if (!body.success || !isValidTimeZone(body.data.timeZone)) {
        return res.status(400).json({ message: "Provide a valid IANA timezone." });
      }
      const userId = (req as any).userId;
      await storage.setUserTimeZone(userId, body.data.timeZone, body.data.detected === true);
      const usage = await storage.getRecordingUsage(userId);
      return res.json({ timeZone: usage.timeZone, resetAt: usage.resetAt.toISOString() });
    } catch (error) {
      console.error("Error saving account timezone:", error);
      return res.status(500).json({ message: "Failed to save account timezone" });
    }
  });

  app.get("/api/auth/user", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;

      const [subscription, usage] = await Promise.all([
        storage.getSubscription(userId),
        storage.getRecordingUsage(userId),
      ]);
      const isPremium = usage.isPremium;
      const videoAccess = subscription?.hasVideoAccess ?? false;
      const normalizedSubscription = {
        ...(subscription || { status: "free", monthlyRecordingCount: 0, hasVideoAccess: false }),
        monthlyRecordingCount: usage.used,
        monthlyResetDate: usage.resetAt,
      };

      res.json({
        id: userId,
        email: userRecord.email,
        firstName: userRecord.firstName,
        lastName: userRecord.lastName,
        profileImageUrl: userRecord.profileImageUrl,
        role: userRecord.role,
        timeZone: usage.timeZone,
        savedTimeZone: isValidTimeZone(userRecord.timeZone) ? userRecord.timeZone : null,
        subscription: normalizedSubscription,
        canRecord: usage.canRecord,
        recordingsRemaining: usage.remaining,
        recordingLimit: usage.limit,
        recordingResetAt: usage.resetAt,
        hasVideoAccess: videoAccess
      });
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  app.get("/api/users/search", isAuthenticated, userSearchRateLimit, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const query = req.query.q as string;

      // Require a well-formed email address before touching storage.
      // This prevents substring/prefix enumeration even if the storage
      // layer were ever relaxed, and keeps the route consistent with the
      // exact-email-only contract enforced by searchUsers().
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!query || !emailRegex.test(query.trim())) {
        return res.json([]);
      }

      const users = await storage.searchUsers(query, userId);
      res.json(users);
    } catch (error) {
      console.error("Error searching users:", error);
      res.status(500).json({ message: "Failed to search users" });
    }
  });

  app.post("/api/recordings", isAuthenticated, recordingUploadRateLimit, async (req: Request, res: Response) => {
    let isSpaceOwnerQuota = false;
    try {
      const userId = (req as any).userId;

      const body = parseBody(recordingCreateSchema, req.body, res);
      if (!body) return;
      const { audioData, title, storyDate, spaceId: rawSpaceId, clientUploadKey } = body;

      if (clientUploadKey) {
        const existing = await storage.getRecordingByClientUploadKey(userId, clientUploadKey);
        if (existing) {
          if (existing.mediaType !== "audio") {
            return res.status(409).json({ message: "This upload key is already used for a different media type" });
          }
          return res.status(200).json({
            ...existing,
            audioUrl: `/api/recordings/${existing.id}/media?kind=audio`,
            videoUrl: null,
            storageWarning: false,
          });
        }
      }

      const audioBuffer = Buffer.from(audioData, "base64");
      const decodedSize = audioBuffer.length;
      if (decodedSize > MAX_AUDIO_PAYLOAD_BYTES) {
        return res.status(413).json({ message: "Audio payload too large" });
      }

      // Storage quota enforcement (include incoming payload in projection)
      const [usageInfo, sub] = await Promise.all([
        storage.getUserStorageUsage(userId),
        storage.getSubscription(userId),
      ]);
      const quotaBytes = sub?.status === "active" ? 5 * 1024 * 1024 * 1024 : 500 * 1024 * 1024;
      const projectedBytes = usageInfo.totalBytes + decodedSize;
      const usagePercent = (projectedBytes / quotaBytes) * 100;
      if (usagePercent >= 100) {
        return res.status(507).json({ message: "Storage quota exceeded. Please upgrade to premium or delete some recordings.", quotaExceeded: true });
      }
      const storageWarning = usagePercent >= 80;

      // Validate spaceId if provided — user must be a contributor or owner
      let spaceId: number | null = null;
      if (rawSpaceId !== undefined) {
        const membership = await storage.getSpaceMember(rawSpaceId, userId);
        if (!membership) return res.status(403).json({ message: "Not a member of that space" });
        if (membership.role === "viewer") return res.status(403).json({ message: "Viewers cannot record into a space" });
        spaceId = rawSpaceId;
      }

      const quotaOwnerId = spaceId ? await storage.getSpaceOwnerId(spaceId) : userId;
      if (!quotaOwnerId) return res.status(404).json({ message: "Space owner was not found" });
      isSpaceOwnerQuota = quotaOwnerId !== userId;
      const recordingUsage = await storage.getRecordingUsage(quotaOwnerId);
      if (!recordingUsage.canRecord) {
        return res.status(429).json(recordingLimitResponse(
          new RecordingLimitReachedError(recordingUsage),
          isSpaceOwnerQuota,
        ));
      }

      if (activeProcessingJobs >= MAX_CONCURRENT_PROCESSING_JOBS) {
        return res.status(503).json({ message: "Server is busy processing other recordings. Please try again shortly." });
      }

      // Claim the processing slot synchronously before any await to avoid race conditions.
      activeProcessingJobs++;

      let recording;
      let storedMedia: RecordingMediaReference | undefined;
      try {
        storedMedia = await storeRecordingMedia("audio", audioBuffer, audioFormatFromBase64(audioData).mimeType);
        try {
          const createData = {
            ownerId: userId,
            audioData: null,
            videoData: null,
            title: title || "Untitled Recording",
            storyDate: storyDate ? new Date(storyDate) : null,
            processingStatus: "processing",
            ...(spaceId ? { spaceId, contributorId: userId } : {}),
          };
          const result = clientUploadKey
            ? await storage.createRecordingWithMediaIdempotentlyWithinQuota(
              quotaOwnerId,
              clientUploadKey,
              createData,
              storedMedia,
            )
            : {
              recording: await storage.createRecordingWithMediaWithinQuota(quotaOwnerId, createData, storedMedia),
              created: true,
            };
          recording = result.recording;
          if (!result.created) {
            activeProcessingJobs--;
            await deleteRecordingMediaObject(storedMedia.objectKey).catch(cleanupError =>
              console.error("Failed to clean up duplicate recording media:", cleanupError));
            if (recording.mediaType !== "audio") {
              return res.status(409).json({ message: "This upload key is already used for a different media type" });
            }
            return res.status(200).json({
              ...recording,
              audioUrl: `/api/recordings/${recording.id}/media?kind=audio`,
              videoUrl: null,
              storageWarning,
            });
          }
        } catch (dbError) {
          await deleteRecordingMediaObject(storedMedia.objectKey).catch(cleanupError =>
            console.error("Failed to clean up unlinked recording media:", cleanupError));
          throw dbError;
        }
      } catch (dbError) {
        activeProcessingJobs--;
        throw dbError;
      }
      res.status(201).json({
        ...recording,
        audioUrl: `/api/recordings/${recording.id}/media?kind=audio`,
        videoUrl: null,
        storageWarning,
      });

      const actor = (req as any).userRecord;
      logRecordingAudit({
        actorId: userId,
        actorEmail: actor?.email,
        action: "recording_created",
        recordingId: recording.id,
        details: { title: recording.title, mediaType: "audio", spaceId: spaceId ?? null, sizeBytes: decodedSize },
        ipAddress: req.ip,
      });

      if (spaceId) {
        const display = [actor?.firstName, actor?.lastName].filter(Boolean).join(" ") || actor?.email || "A member";
        notifySpaceMembersOfRecording({
          spaceId,
          contributorUserId: userId,
          contributorDisplayName: display,
          recordingTitle: recording.title || "Untitled Recording",
        }).catch(() => {});
      }

      processRecording(recording.id, audioBuffer)
        .catch(console.error)
        .finally(() => { activeProcessingJobs--; });
    } catch (error) {
      if (sendRecordingLimitResponse(res, error, isSpaceOwnerQuota)) return;
      console.error("Error creating recording:", error);
      res.status(500).json({ message: "Failed to create recording" });
    }
  });

  app.get("/api/recordings", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      
      const { q, from, to, mediaType, tagIds, collectionId } = req.query;

      const filters: import("./storage").RecordingFilters = {};
      if (q && typeof q === "string" && q.trim()) filters.q = q.trim();
      if (from && typeof from === "string") filters.from = from;
      if (to && typeof to === "string") filters.to = to;
      if (mediaType === "audio" || mediaType === "video") filters.mediaType = mediaType;
      if (tagIds) {
        const ids = (Array.isArray(tagIds) ? tagIds : [tagIds])
          .map(id => parseInt(id as string))
          .filter(id => !isNaN(id));
        if (ids.length > 0) filters.tagIds = ids;
      }
      if (collectionId && typeof collectionId === "string") {
        const cid = parseInt(collectionId);
        if (!isNaN(cid)) filters.collectionId = cid;
      }

      const hasFilters = Object.keys(filters).length > 0;

      const limitParam = req.query.limit ? parseInt(req.query.limit as string) : 30;
      const limit = isNaN(limitParam) ? 30 : Math.min(Math.max(1, limitParam), 100);
      const cursorParam = req.query.cursor as string | undefined;
      let cursor: import("./storage").RecordingCursor | null = null;
      if (cursorParam) {
        try {
          const parsed = JSON.parse(Buffer.from(cursorParam, "base64").toString("utf8"));
          if (parsed && typeof parsed === "object" && typeof parsed.id === "number" && "recordedAt" in parsed) {
            cursor = parsed as import("./storage").RecordingCursor;
          }
        } catch {}
      }

      const effectiveFilters = { ...(hasFilters ? filters : {}), limit, cursor: cursor ?? undefined };
      const myResult = await storage.getRecordingsByOwner(userId, effectiveFilters);
      const sharedFilters = hasFilters ? { q: filters.q, from: filters.from, to: filters.to, mediaType: filters.mediaType } : undefined;
      const hasSharedFilters = sharedFilters && Object.values(sharedFilters).some(v => v !== undefined);
      const sharedRecordings = cursor ? [] : await storage.getSharedRecordings(userId, hasSharedFilters ? sharedFilters : undefined);

      const nextCursorEncoded = myResult.nextCursor
        ? Buffer.from(JSON.stringify(myResult.nextCursor)).toString("base64")
        : null;
      const routeForMedia = (recording: Recording, kind: RecordingMediaKind) =>
        `/api/recordings/${recording.id}/media?kind=${kind}`;
      const [my, shared] = await Promise.all([
        withRecordingMediaUrlsBatch(myResult.items, routeForMedia),
        withRecordingMediaUrlsBatch(sharedRecordings, routeForMedia),
      ]);

      res.json({
        my,
        shared,
        nextCursor: nextCursorEncoded,
      });
    } catch (error) {
      console.error("Error fetching recordings:", error);
      res.status(500).json({ message: "Failed to fetch recordings" });
    }
  });

  app.get("/api/recordings/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      
      const canAccess = await storage.canAccessRecording(userId, recordingId);
      if (!canAccess) {
        return res.status(403).json({ message: "Access denied" });
      }

      const recording = await storage.getRecording(recordingId);
      if (!recording) {
        return res.status(404).json({ message: "Recording not found" });
      }

      res.json(await withRecordingMediaUrls(
        recording,
        kind => `/api/recordings/${recording.id}/media?kind=${kind}`,
      ));
    } catch (error) {
      console.error("Error fetching recording:", error);
      res.status(500).json({ message: "Failed to fetch recording" });
    }
  });

  app.get("/api/recordings/:id/media", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      const recording = await storage.getRecording(recordingId);
      if (!recording) return res.status(404).json({ message: "Recording not found" });
      if (!(await storage.canAccessRecording(userId, recordingId))) {
        return res.status(403).json({ message: "Access denied" });
      }
      const requestedKind = req.query.kind;
      if (requestedKind !== undefined && requestedKind !== "audio" && requestedKind !== "video") {
        return res.status(400).json({ message: "Invalid media kind" });
      }
      const kind: RecordingMediaKind = requestedKind === "audio" || requestedKind === "video"
        ? requestedKind
        : recording.mediaType;
      const media = await loadRecordingMedia(recordingId, kind);
      if (!media) return res.status(404).json({ message: "No media data available" });
      res.setHeader("Content-Type", media.contentType);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(media.buffer);
    } catch (error) {
      console.error("Error serving recording media:", error);
      res.status(500).json({ message: "Failed to load recording media" });
    }
  });

  app.patch("/api/recordings/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      
      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const body = parseBody(recordingPatchSchema, req.body, res);
      if (!body) return;
      const { title, storyDate, transcription, visibility, aiTitle, aiSummary, speakerMap, transcriptEdited } = body;
      
      const updateData: Partial<InsertRecording> = {
        title: title !== undefined ? title : recording.title,
        storyDate: storyDate !== undefined ? (storyDate ? new Date(storyDate) : null) : recording.storyDate,
        transcription: transcription !== undefined ? transcription : recording.transcription,
        visibility: ((visibility ?? recording.visibility) as "private" | "shared"),
      };

      if (aiTitle !== undefined) updateData.aiTitle = aiTitle;
      if (aiSummary !== undefined) updateData.aiSummary = aiSummary;
      if (speakerMap !== undefined) {
        if (typeof speakerMap === "string") {
          try {
            updateData.speakerMap = JSON.parse(speakerMap) as Record<string, string>;
          } catch {
            return res.status(400).json({ error: "Invalid speakerMap JSON" });
          }
        } else {
          updateData.speakerMap = speakerMap;
        }
      }
      if (transcriptEdited !== undefined) {
        if (transcriptEdited === null) {
          updateData.transcriptEdited = null;
          updateData.transcriptEditedAt = null;
        } else {
          updateData.transcriptEdited = transcriptEdited;
          updateData.transcriptEditedAt = new Date();
        }
      }

      const updated = await storage.updateRecording(recordingId, updateData);

      const actor = (req as any).userRecord;
      logRecordingAudit({
        actorId: userId,
        actorEmail: actor?.email,
        action: "recording_updated",
        recordingId,
        details: { fields: Object.keys(req.body ?? {}) },
        ipAddress: req.ip,
      });

      res.json(updated);
    } catch (error) {
      console.error("Error updating recording:", error);
      res.status(500).json({ message: "Failed to update recording" });
    }
  });

  // Limit manual AI re-analysis to bound external model cost per user.
  const reanalyzeRateLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 30,
    keyGenerator: (req: Request) => `recording-enrich:${(req as any).userId ?? "anonymous"}`,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ message: "Too many AI re-analysis requests. Please wait before trying again." });
    },
  });

  app.post("/api/recordings/:id/enrich", isAuthenticated, reanalyzeRateLimit, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      if (Number.isNaN(recordingId)) {
        return res.status(400).json({ message: "Invalid recording id" });
      }

      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }
      if (!recording.transcription || recording.transcription.trim().length === 0) {
        return res.status(400).json({ message: "Recording has no transcription to analyze yet" });
      }

      try {
        const enrichment = await enrichTranscription(recording.transcription, "Manual AI re-analysis");
        const updated = await storage.updateRecording(recordingId, {
          transcription: enrichment.formattedTranscript ?? recording.transcription,
          storyDate: enrichment.storyDate ?? recording.storyDate,
          aiTitle: enrichment.aiTitle,
          aiSummary: enrichment.aiSummary,
          speakerMap: enrichment.speakerMap,
          entities: enrichment.entities,
          processingStatus: "complete",
        });
        return res.json(updated);
      } catch (error) {
        console.error("Error re-analyzing recording:", error);
        return res.status(502).json({ message: "AI re-analysis failed. Please try again." });
      }
    } catch (error) {
      console.error("Error in re-analyze handler:", error);
      res.status(500).json({ message: "Failed to re-analyze recording" });
    }
  });

  app.patch("/api/recordings/:id/waveform", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }
      const { waveformData } = req.body;
      if (!Array.isArray(waveformData) || waveformData.length === 0) {
        return res.status(400).json({ message: "waveformData must be a non-empty array" });
      }
      const limited: number[] = (waveformData as unknown[])
        .slice(0, 500)
        .filter((v): v is number => typeof v === "number" && isFinite(v));
      await storage.updateRecording(recordingId, { waveformData: limited });
      res.json({ ok: true, length: limited.length });
    } catch (error) {
      console.error("Error saving waveform:", error);
      res.status(500).json({ message: "Failed to save waveform" });
    }
  });

  app.delete("/api/recordings/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      
      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      await storage.deleteRecording(recordingId);

      const actor = (req as any).userRecord;
      logRecordingAudit({
        actorId: userId,
        actorEmail: actor?.email,
        action: "recording_deleted",
        recordingId,
        details: { title: recording.title, spaceId: recording.spaceId ?? null },
        ipAddress: req.ip,
      });

      res.json({ success: true });
    } catch (error) {
      if ((error as { code?: string }).code === "LEGACY_VOICE_SOURCE_IN_USE") {
        return res.status(409).json({ message: (error as Error).message });
      }
      console.error("Error deleting recording:", error);
      res.status(500).json({ message: "Failed to delete recording" });
    }
  });

  app.get("/api/recordings/:id/comments", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      
      const canAccess = await storage.canAccessRecording(userId, recordingId);
      if (!canAccess) {
        return res.status(403).json({ message: "Access denied" });
      }

      const comments = await storage.getCommentsByRecording(recordingId);
      res.json(comments);
    } catch (error) {
      console.error("Error fetching comments:", error);
      res.status(500).json({ message: "Failed to fetch comments" });
    }
  });

  app.post("/api/recordings/:id/comments", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      
      const canAccess = await storage.canAccessRecording(userId, recordingId);
      if (!canAccess) {
        return res.status(403).json({ message: "Access denied" });
      }

      const { content } = req.body;
      if (!content || !content.trim()) {
        return res.status(400).json({ message: "Comment content is required" });
      }

      const comment = await storage.createComment({
        recordingId,
        authorId: userId,
        content: content.trim()
      });

      res.status(201).json(comment);
    } catch (error) {
      console.error("Error creating comment:", error);
      res.status(500).json({ message: "Failed to create comment" });
    }
  });

  app.delete("/api/comments/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const commentId = routeParamInt(req, "id");
      
      const comment = await storage.getComment(commentId);
      if (!comment) {
        return res.status(404).json({ message: "Comment not found" });
      }
      
      const recording = await storage.getRecording(comment.recordingId);
      const isOwner = comment.authorId === userId;
      const isRecordingOwner = recording?.ownerId === userId;
      
      if (!isOwner && !isRecordingOwner) {
        return res.status(403).json({ message: "Access denied" });
      }

      await storage.deleteComment(commentId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting comment:", error);
      res.status(500).json({ message: "Failed to delete comment" });
    }
  });

  app.get("/api/recordings/:id/shares", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      
      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) {
        return res.status(403).json({ message: "Only the owner can view shares" });
      }

      const shares = await storage.getSharesByRecording(recordingId);
      
      const sharesWithUsers = await Promise.all(
        shares.map(async (share) => {
          const user = await storage.getUserById(share.sharedWithUserId);
          return {
            ...share,
            sharedWith: user
          };
        })
      );

      res.json(sharesWithUsers);
    } catch (error) {
      console.error("Error fetching shares:", error);
      res.status(500).json({ message: "Failed to fetch shares" });
    }
  });

  app.post("/api/recordings/:id/shares", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      
      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) {
        return res.status(403).json({ message: "Only the owner can share recordings" });
      }

      const { sharedWithUserId } = req.body;
      if (!sharedWithUserId) {
        return res.status(400).json({ message: "User to share with is required" });
      }

      const existingShares = await storage.getSharesByRecording(recordingId);
      if (existingShares.some(s => s.sharedWithUserId === sharedWithUserId)) {
        return res.status(400).json({ message: "Already shared with this user" });
      }

      const share = await storage.createShare({
        recordingId,
        sharedWithUserId,
        sharedByUserId: userId
      });

      await storage.updateRecording(recordingId, { visibility: "shared" });

      const actor = (req as any).userRecord;
      logRecordingAudit({
        actorId: userId,
        actorEmail: actor?.email,
        action: "recording_shared",
        recordingId,
        details: { method: "user", sharedWithUserId },
        ipAddress: req.ip,
      });

      res.status(201).json(share);
    } catch (error) {
      console.error("Error creating share:", error);
      res.status(500).json({ message: "Failed to share recording" });
    }
  });

  app.delete("/api/shares/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const shareId = routeParamInt(req, "id");

      const share = await storage.getShare(shareId);
      if (!share) {
        return res.status(404).json({ message: "Share not found" });
      }

      const recording = await storage.getRecording(share.recordingId);
      const isShareCreator = share.sharedByUserId === userId;
      const isRecordingOwner = recording?.ownerId === userId;

      if (!isShareCreator && !isRecordingOwner) {
        return res.status(403).json({ message: "Access denied" });
      }

      await storage.deleteShare(shareId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting share:", error);
      res.status(500).json({ message: "Failed to remove share" });
    }
  });

  app.get("/api/recording-usage", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      let quotaOwnerId = userId;
      let quotaOwner: "account" | "space" = "account";
      if (req.query.spaceId !== undefined) {
        const spaceId = Number(req.query.spaceId);
        if (!Number.isSafeInteger(spaceId) || spaceId <= 0) {
          return res.status(400).json({ message: "Invalid Space ID" });
        }
        const membership = await storage.getSpaceMember(spaceId, userId);
        if (!membership || membership.role === "viewer") {
          return res.status(403).json({ message: "You cannot record into this Space" });
        }
        const ownerId = await storage.getSpaceOwnerId(spaceId);
        if (!ownerId) return res.status(404).json({ message: "Space not found" });
        quotaOwnerId = ownerId;
        quotaOwner = "space";
      }
      const usage = await storage.getRecordingUsage(quotaOwnerId);
      return res.json({
        used: usage.used,
        limit: usage.limit,
        remaining: usage.remaining,
        canRecord: usage.canRecord,
        isPremium: usage.isPremium,
        timeZone: usage.timeZone,
        resetAt: usage.resetAt.toISOString(),
        quotaOwner,
        canUpgrade: quotaOwnerId === userId,
      });
    } catch (error) {
      console.error("Error fetching recording usage:", error);
      return res.status(500).json({ message: "Failed to fetch recording usage" });
    }
  });

  app.get("/api/subscription", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      
      let subscription = await storage.getSubscription(userId);
      
      if (!subscription) {
        subscription = await storage.createOrUpdateSubscription({
          userId,
          status: "free",
          monthlyRecordingCount: 0,
          monthlyResetDate: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1)
        });
      }

      const usage = await storage.getRecordingUsage(userId);

      res.json({
        ...subscription,
        monthlyRecordingCount: usage.used,
        monthlyResetDate: usage.resetAt,
        price: PREMIUM_PRICE_MONTHLY,
        videoPrice: VIDEO_UPGRADE_PRICE,
        freeLimit: usage.limit,
        recordingsRemaining: usage.remaining,
        canRecord: usage.canRecord,
        timeZone: usage.timeZone,
        recordingResetAt: usage.resetAt,
      });
    } catch (error) {
      console.error("Error fetching subscription:", error);
      res.status(500).json({ message: "Failed to fetch subscription" });
    }
  });

  app.post("/api/gifts/redeem", isAuthenticated, giftCodeRateLimit, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const { code } = req.body;

      if (!code || typeof code !== "string" || !code.trim()) {
        return res.status(400).json({ message: "Gift code is required" });
      }

      const result = await storage.redeemGift(code.trim(), userId);
      if (!result.success) {
        return res.status(400).json({ message: result.error || "Failed to redeem gift" });
      }

      res.json({ success: true, gift: result.gift, message: `${result.gift?.months} month(s) of premium access added to your account!` });
    } catch (error) {
      console.error("Error redeeming gift:", error);
      res.status(500).json({ message: "Failed to redeem gift" });
    }
  });

  app.get("/api/gifts/validate/:code", giftCodeRateLimit, async (req: Request, res: Response) => {
    try {
      const code = routeParam(req, "code").trim().toUpperCase();
      if (!code) return res.status(400).json({ message: "Code is required" });
      const gift = await storage.getGiftByCode(code);
      if (!gift) return res.status(404).json({ message: "Invalid gift code" });
      if (gift.status === "redeemed") return res.status(400).json({ message: "This gift has already been redeemed" });
      if (gift.status === "expired" || (gift.expiresAt && new Date() > gift.expiresAt)) {
        return res.status(400).json({ message: "This gift code has expired" });
      }
      res.json({ valid: true, months: gift.months });
    } catch (error) {
      res.status(500).json({ message: "Failed to validate gift code" });
    }
  });

  app.get("/api/billing/history", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const history = await storage.getBillingHistory(userId);
      res.json(history);
    } catch (error) {
      console.error("Error fetching billing history:", error);
      res.status(500).json({ message: "Failed to fetch billing history" });
    }
  });

  // Case Studies Routes
  app.get("/api/case-studies", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const caseStudies = await storage.getCaseStudiesByOwner(userId);
      
      const withRecordings = await Promise.all(
        caseStudies.map(async (cs) => {
          const recordingIds = await storage.getCaseStudyRecordingIds(cs.id);
          const accessChecks = await Promise.all(
            recordingIds.map(async id => ({ id, canAccess: await storage.canAccessRecording(userId, id) }))
          );
          const accessibleIds = accessChecks.filter(r => r.canAccess).map(r => r.id);
          return { ...cs, recordingIds: accessibleIds };
        })
      );
      
      res.json(withRecordings);
    } catch (error) {
      console.error("Error fetching case studies:", error);
      res.status(500).json({ message: "Failed to fetch case studies" });
    }
  });

  app.get("/api/case-studies/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const csId = routeParamInt(req, "id");
      
      const cs = await storage.getCaseStudy(csId);
      if (!cs) return res.status(404).json({ message: "Case study not found" });
      if (cs.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const recordingIds = await storage.getCaseStudyRecordingIds(csId);
      const accessChecks = await Promise.all(
        recordingIds.map(async id => ({ id, canAccess: await storage.canAccessRecording(userId, id) }))
      );
      const accessibleIds = accessChecks.filter(r => r.canAccess).map(r => r.id);
      const recs = await Promise.all(accessibleIds.map(id => storage.getRecording(id)));
      
      res.json({ ...cs, recordingIds: accessibleIds, recordings: recs.filter(Boolean) });
    } catch (error) {
      console.error("Error fetching case study:", error);
      res.status(500).json({ message: "Failed to fetch case study" });
    }
  });

  app.post("/api/case-studies", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const body = parseBody(caseStudyCreateSchema, req.body, res);
      if (!body) return;
      const { title, recordingIds } = body;

      if (recordingIds && recordingIds.length > 0) {
        for (const rid of recordingIds) {
          const canAccess = await storage.canAccessRecording(userId, rid);
          if (!canAccess) {
            return res.status(403).json({ message: "You don't have access to one or more selected recordings" });
          }
        }
      }

      const cs = await storage.createCaseStudy({
        ownerId: userId,
        title: title.trim(),
        status: "draft",
        visibility: "private",
      });

      if (recordingIds && recordingIds.length > 0) {
        await storage.addCaseStudyRecordings(cs.id, recordingIds);
      }

      res.status(201).json({ ...cs, recordingIds: recordingIds || [] });
    } catch (error) {
      console.error("Error creating case study:", error);
      res.status(500).json({ message: "Failed to create case study" });
    }
  });

  app.post("/api/case-studies/:id/generate", isAuthenticated, caseStudyAiRateLimit, async (req: Request, res: Response) => {
    if (activeCaseStudyAiJobs >= MAX_CONCURRENT_CASE_STUDY_AI_JOBS) {
      return res.status(503).json({ message: "Server is busy processing other requests. Please try again shortly." });
    }
    activeCaseStudyAiJobs++;
    const abort = makeAbortableTimeout(CASE_STUDY_AI_TIMEOUT_MS, "Case study generation");
    try {
      const userId = (req as any).userId;
      const csId = routeParamInt(req, "id");

      const cs = await storage.getCaseStudy(csId);
      if (!cs || cs.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const recordingIds = await storage.getCaseStudyRecordingIds(csId);
      if (recordingIds.length === 0) {
        return res.status(400).json({ message: "Add at least one recording to generate a case study" });
      }

      const accessChecks = await Promise.all(
        recordingIds.map(async id => ({ id, canAccess: await storage.canAccessRecording(userId, id) }))
      );
      const accessibleIds = accessChecks.filter(r => r.canAccess).map(r => r.id);

      const recs = await Promise.all(accessibleIds.map(id => storage.getRecording(id)));
      let transcriptions = recs
        .filter(r => r && r.transcription)
        .map((r, i) => `Recording ${i + 1} (${r!.title || "Untitled"}):\n${r!.transcription}`)
        .join("\n\n---\n\n");

      if (!transcriptions.trim()) {
        return res.status(400).json({ message: "Selected recordings have no transcriptions yet. Please wait for processing to complete." });
      }

      // Cap total transcription text sent to the model so a user cannot
      // drive arbitrary AI token spend by attaching huge transcripts.
      let truncated = false;
      if (transcriptions.length > CASE_STUDY_MAX_TRANSCRIPTION_CHARS) {
        transcriptions = transcriptions.slice(0, CASE_STUDY_MAX_TRANSCRIPTION_CHARS);
        truncated = true;
      }

      const response = await openai.chat.completions.create({
        model: "gpt-5-mini",
        messages: [
          {
            role: "system",
            content: `You are a professional business case study writer. Create a compelling, well-structured case study from the provided recording transcriptions. The case study should be attractive and professional.

Return a JSON object with these sections:
{
  "summary": "A 2-3 sentence executive summary",
  "challenge": "What problem or challenge was faced",
  "approach": "The approach or strategy taken",
  "solution": "The solution implemented",
  "results": "The outcomes and results achieved",
  "keyTakeaways": "Key lessons and takeaways as bullet points",
  "testimonial": "A standout quote from the recordings, if applicable"
}

Write in a professional yet engaging tone. Make it compelling and data-driven where possible. If certain sections don't have enough information, write based on what's available and note areas that could be expanded.`
          },
          {
            role: "user",
            content: `Case Study Title: "${cs.title}"\n\nSource Materials${truncated ? " (truncated)" : ""}:\n\n${transcriptions}`
          }
        ],
        response_format: { type: "json_object" },
        max_completion_tokens: 2048,
      }, { signal: abort.signal });

      const content = response.choices[0]?.message?.content || "{}";
      let parsed: any = {};
      try {
        parsed = JSON.parse(content);
      } catch (parseError) {
        console.error("Error parsing AI response JSON:", parseError);
        return res.status(500).json({ message: "AI returned an invalid response. Please try again." });
      }

      const updated = await storage.updateCaseStudy(csId, {
        content,
        summary: parsed.summary || null,
      });

      res.json({ ...updated, recordingIds: accessibleIds });
    } catch (error: any) {
      console.error("Error generating case study:", error);
      if (!res.headersSent) {
        if (error?.name === "AbortError" || abort.signal.aborted) {
          res.status(504).json({ message: "Case study generation timed out. Please try again." });
        } else {
          res.status(500).json({ message: "Failed to generate case study" });
        }
      }
    } finally {
      activeCaseStudyAiJobs--;
      abort.clear();
    }
  });

  app.patch("/api/case-studies/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const csId = routeParamInt(req, "id");

      const cs = await storage.getCaseStudy(csId);
      if (!cs || cs.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const body = parseBody(caseStudyPatchSchema, req.body, res);
      if (!body) return;
      const { title, content, summary, status, visibility, recordingIds } = body;

      if (recordingIds !== undefined) {
        for (const rid of recordingIds) {
          const canAccess = await storage.canAccessRecording(userId, rid);
          if (!canAccess) {
            return res.status(403).json({ message: "You don't have access to one or more selected recordings" });
          }
        }
      }

      const updateData: any = {};
      if (title !== undefined) updateData.title = title;
      if (content !== undefined) updateData.content = content;
      if (summary !== undefined) updateData.summary = summary;
      if (status !== undefined) updateData.status = status;
      if (visibility !== undefined) updateData.visibility = visibility;

      const updated = await storage.updateCaseStudy(csId, updateData);

      if (recordingIds !== undefined) {
        await storage.removeCaseStudyRecordings(csId);
        if (recordingIds.length > 0) {
          await storage.addCaseStudyRecordings(csId, recordingIds);
        }
      }

      res.json({ ...updated, recordingIds: recordingIds || await storage.getCaseStudyRecordingIds(csId) });
    } catch (error) {
      console.error("Error updating case study:", error);
      res.status(500).json({ message: "Failed to update case study" });
    }
  });

  app.delete("/api/case-studies/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const csId = routeParamInt(req, "id");

      const cs = await storage.getCaseStudy(csId);
      if (!cs || cs.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      await storage.deleteCaseStudy(csId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting case study:", error);
      res.status(500).json({ message: "Failed to delete case study" });
    }
  });

  app.post("/api/case-studies/:id/chat", isAuthenticated, caseStudyAiRateLimit, async (req: Request, res: Response) => {
    if (activeCaseStudyAiJobs >= MAX_CONCURRENT_CASE_STUDY_AI_JOBS) {
      return res.status(503).json({ message: "Server is busy processing other requests. Please try again shortly." });
    }
    activeCaseStudyAiJobs++;
    const abort = makeAbortableTimeout(CASE_STUDY_AI_TIMEOUT_MS, "Case study chat");
    // If the client disconnects mid-stream, actually abort the upstream
    // OpenAI request via the AbortController so we don't keep paying for
    // tokens (or holding server resources) after the client is gone.
    let clientDisconnected = false;
    const onClientClose = () => {
      clientDisconnected = true;
      abort.abort(new Error("Client disconnected"));
    };
    req.on("close", onClientClose);
    try {
      const userId = (req as any).userId;
      const csId = routeParamInt(req, "id");
      const body = parseBody(caseStudyChatSchema, req.body, res);
      if (!body) return;
      const { message, conversationId } = body;

      const cs = await storage.getCaseStudy(csId);
      if (!cs || cs.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      let convId = conversationId;
      if (convId) {
        const existingConv = await chatStorage.getConversation(convId);
        if (!existingConv || existingConv.ownerId !== userId || existingConv.caseStudyId !== csId) {
          convId = null;
        }
      }
      if (!convId) {
        const conv = await chatStorage.createConversation(`Case Study Chat: ${cs.title}`, userId, csId);
        convId = conv.id;
      }

      await chatStorage.createMessage(convId, "user", message);

      const fullHistory = await chatStorage.getMessagesByConversation(convId);
      // Cap history sent to the model. Older turns are dropped so prompt
      // size cannot grow unbounded as the conversation gets longer.
      const history = fullHistory.slice(-CASE_STUDY_CHAT_MAX_HISTORY_MESSAGES);
      const chatMessages: { role: "system" | "user" | "assistant"; content: string }[] = [];

      let content: any = null;
      try {
        content = cs.content ? JSON.parse(cs.content) : null;
      } catch {
        content = null;
      }
      const recordingIds = await storage.getCaseStudyRecordingIds(csId);
      const chatAccessChecks = await Promise.all(
        recordingIds.map(async id => ({ id, canAccess: await storage.canAccessRecording(userId, id) }))
      );
      const chatAccessibleIds = chatAccessChecks.filter(r => r.canAccess).map(r => r.id);
      const recs = await Promise.all(chatAccessibleIds.map(id => storage.getRecording(id)));
      let transcriptions = recs
        .filter(r => r && r.transcription)
        .map((r, i) => `Recording ${i + 1} (${r!.title || "Untitled"}):\n${r!.transcription}`)
        .join("\n\n---\n\n");
      let truncated = false;
      if (transcriptions.length > CASE_STUDY_MAX_TRANSCRIPTION_CHARS) {
        transcriptions = transcriptions.slice(0, CASE_STUDY_MAX_TRANSCRIPTION_CHARS);
        truncated = true;
      }

      let systemContent = `You are a helpful case study consultant for "hear me out!" - a voice memoir platform. You help users format, improve, and build compelling professional case studies from their recorded memories and transcriptions.

Your expertise includes:
- Structuring case studies with clear narrative flow
- Improving writing for professional tone and impact
- Suggesting data points and metrics to strengthen the case
- Recommending better formatting and section organization
- Helping with titles, summaries, and executive summaries
- Advising on how to make testimonials more compelling

Case Study Title: "${cs.title}"
Status: ${cs.status}`;

      if (content) {
        systemContent += `\n\nCurrent Case Study Content:\n${JSON.stringify(content, null, 2)}`;
      }

      if (transcriptions.trim()) {
        systemContent += `\n\nSource Recording Transcriptions${truncated ? " (truncated)" : ""}:\n${transcriptions}`;
      }

      systemContent += `\n\nProvide specific, actionable advice. When suggesting rewrites, show the improved text directly. Keep responses concise and focused.`;

      chatMessages.push({ role: "system", content: systemContent });

      for (const m of history) {
        chatMessages.push({
          role: m.role as "user" | "assistant",
          content: m.content,
        });
      }

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const stream = await openai.chat.completions.create({
        model: "gpt-5-mini",
        messages: chatMessages,
        stream: true,
        max_completion_tokens: 2048,
      }, { signal: abort.signal });

      let fullResponse = "";

      for await (const chunk of stream) {
        const c = chunk.choices[0]?.delta?.content || "";
        if (c) {
          fullResponse += c;
          res.write(`data: ${JSON.stringify({ content: c })}\n\n`);
        }
      }

      if (fullResponse && !clientDisconnected) {
        await chatStorage.createMessage(convId, "assistant", fullResponse);
      }

      if (!clientDisconnected) {
        res.write(`data: ${JSON.stringify({ done: true, conversationId: convId })}\n\n`);
        res.end();
      }
    } catch (error: any) {
      const aborted = error?.name === "AbortError" || abort.signal.aborted;
      if (clientDisconnected) {
        // Client gave up; don't try to write to a dead socket and don't log
        // as an error since this is expected.
        console.log("Case study chat aborted: client disconnected");
      } else {
        console.error("Error in case study chat:", error);
        if (res.headersSent) {
          try {
            res.write(`data: ${JSON.stringify({ error: aborted ? "Response timed out" : "Failed to get response" })}\n\n`);
            res.end();
          } catch {
            // socket already closed
          }
        } else if (aborted) {
          res.status(504).json({ message: "Chat response timed out. Please try again." });
        } else {
          res.status(500).json({ message: "Failed to process chat" });
        }
      }
    } finally {
      activeCaseStudyAiJobs--;
      req.off("close", onClientClose);
      abort.clear();
    }
  });

  app.get("/api/case-studies/:id/chat/history", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const csId = routeParamInt(req, "id");
      const convId = parseInt(req.query.conversationId as string);

      const cs = await storage.getCaseStudy(csId);
      if (!cs || cs.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      if (!convId || isNaN(convId)) {
        return res.json({ messages: [] });
      }

      const conv = await chatStorage.getConversation(convId);
      if (!conv || conv.ownerId !== userId || conv.caseStudyId !== csId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const messages = await chatStorage.getMessagesByConversation(convId);
      res.json({ messages });
    } catch (error) {
      console.error("Error fetching chat history:", error);
      res.status(500).json({ message: "Failed to fetch chat history" });
    }
  });

  app.post("/api/recordings/video", isAuthenticated, recordingUploadRateLimit, async (req: Request, res: Response) => {
    let isSpaceOwnerQuota = false;
    try {
      const userId = (req as any).userId;
      if (!userId) {
        return res.status(401).json({ message: "Unauthorized" });
      }

      const body = parseBody(videoRecordingCreateSchema, req.body, res);
      if (!body) return;
      const {
        videoData,
        videoContentType: videoContentTypeHint,
        title,
        storyDate,
        spaceId: rawSpaceId,
        clientUploadKey,
      } = body;

      if (clientUploadKey) {
        const existing = await storage.getRecordingByClientUploadKey(userId, clientUploadKey);
        if (existing) {
          if (existing.mediaType !== "video") {
            return res.status(409).json({ message: "This upload key is already used for a different media type" });
          }
          return res.status(200).json({
            ...existing,
            audioUrl: null,
            videoUrl: `/api/recordings/${existing.id}/media?kind=video`,
            storageWarning: false,
          });
        }
      }

      const subscription = await storage.getSubscription(userId);
      if (!subscription?.hasVideoAccess) {
        return res.status(403).json({ message: "Video recording requires a video-enabled subscription" });
      }

      // Validate spaceId if provided — user must be a contributor or owner
      let videoSpaceId: number | null = null;
      if (rawSpaceId !== undefined) {
        const membership = await storage.getSpaceMember(rawSpaceId, userId);
        if (!membership) return res.status(403).json({ message: "Not a member of that space" });
        if (membership.role === "viewer") return res.status(403).json({ message: "Viewers cannot record into a space" });
        videoSpaceId = rawSpaceId;
      }

      const quotaOwnerId = videoSpaceId ? await storage.getSpaceOwnerId(videoSpaceId) : userId;
      if (!quotaOwnerId) return res.status(404).json({ message: "Space owner was not found" });
      isSpaceOwnerQuota = quotaOwnerId !== userId;
      const recordingUsage = await storage.getRecordingUsage(quotaOwnerId);
      if (!recordingUsage.canRecord) {
        return res.status(429).json(recordingLimitResponse(
          new RecordingLimitReachedError(recordingUsage),
          isSpaceOwnerQuota,
        ));
      }

      const videoBuffer = Buffer.from(videoData, "base64");
      const decodedSize = videoBuffer.length;
      if (decodedSize > MAX_VIDEO_PAYLOAD_BYTES) {
        return res.status(413).json({ message: "Video payload too large" });
      }

      // Storage quota enforcement for video (include incoming payload in projection)
      const [videoUsageInfo, videoSub] = await Promise.all([
        storage.getUserStorageUsage(userId),
        storage.getSubscription(userId),
      ]);
      const videoQuotaBytes = videoSub?.status === "active" ? 5 * 1024 * 1024 * 1024 : 500 * 1024 * 1024;
      const videoDecodedSize = videoBuffer.length;
      const videoUsagePercent = ((videoUsageInfo.totalBytes + videoDecodedSize) / videoQuotaBytes) * 100;
      if (videoUsagePercent >= 100) {
        return res.status(507).json({ message: "Storage quota exceeded. Please upgrade to premium or delete some recordings.", quotaExceeded: true });
      }
      const videoStorageWarning = videoUsagePercent >= 80;

      if (activeProcessingJobs >= MAX_CONCURRENT_PROCESSING_JOBS) {
        return res.status(503).json({ message: "Server is busy processing other recordings. Please try again shortly." });
      }

      // Claim the processing slot synchronously before any await to avoid race conditions.
      activeProcessingJobs++;

      let recording;
      let storedMedia: RecordingMediaReference | undefined;
      try {
        storedMedia = await storeRecordingMedia(
          "video",
          videoBuffer,
          videoContentTypeFromBytes(videoBuffer, videoContentTypeHint),
        );
        try {
          const createData = {
            ownerId: userId,
            audioData: null,
            videoData: null,
            mediaType: "video" as const,
            title: title || "Untitled Video",
            storyDate: storyDate ? new Date(storyDate) : null,
            processingStatus: "processing",
            ...(videoSpaceId ? { spaceId: videoSpaceId, contributorId: userId } : {}),
          };
          const result = clientUploadKey
            ? await storage.createRecordingWithMediaIdempotentlyWithinQuota(
              quotaOwnerId,
              clientUploadKey,
              createData,
              storedMedia,
            )
            : {
              recording: await storage.createRecordingWithMediaWithinQuota(quotaOwnerId, createData, storedMedia),
              created: true,
            };
          recording = result.recording;
          if (!result.created) {
            activeProcessingJobs--;
            await deleteRecordingMediaObject(storedMedia.objectKey).catch(cleanupError =>
              console.error("Failed to clean up duplicate recording media:", cleanupError));
            if (recording.mediaType !== "video") {
              return res.status(409).json({ message: "This upload key is already used for a different media type" });
            }
            return res.status(200).json({
              ...recording,
              audioUrl: null,
              videoUrl: `/api/recordings/${recording.id}/media?kind=video`,
              storageWarning: videoStorageWarning,
            });
          }
        } catch (dbError) {
          await deleteRecordingMediaObject(storedMedia.objectKey).catch(cleanupError =>
            console.error("Failed to clean up unlinked video media:", cleanupError));
          throw dbError;
        }
      } catch (dbError) {
        activeProcessingJobs--;
        throw dbError;
      }
      res.status(201).json({
        ...recording,
        audioUrl: null,
        videoUrl: `/api/recordings/${recording.id}/media?kind=video`,
        storageWarning: videoStorageWarning,
      });

      if (videoSpaceId) {
        const u = (req as any).userRecord;
        const display = [u?.firstName, u?.lastName].filter(Boolean).join(" ") || u?.email || "A member";
        notifySpaceMembersOfRecording({
          spaceId: videoSpaceId,
          contributorUserId: userId,
          contributorDisplayName: display,
          recordingTitle: recording.title || "Untitled Video",
        }).catch(() => {});
      }

      const videoActor = (req as any).userRecord;
      logRecordingAudit({
        actorId: userId,
        actorEmail: videoActor?.email,
        action: "recording_created",
        recordingId: recording.id,
        details: { title: recording.title, mediaType: "video", spaceId: videoSpaceId ?? null, sizeBytes: videoDecodedSize },
        ipAddress: req.ip,
      });

      processVideoRecording(recording.id, videoBuffer)
        .catch(console.error)
        .finally(() => { activeProcessingJobs--; });
    } catch (error) {
      if (sendRecordingLimitResponse(res, error, isSpaceOwnerQuota)) return;
      console.error("Error creating video recording:", error);
      res.status(500).json({ message: "Failed to create video recording" });
    }
  });

  // Admin User Management Routes
  app.get("/api/admin/users", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const allUsers = await storage.getAllUsers();
      res.json(allUsers);
    } catch (error) {
      console.error("Error fetching users:", error);
      res.status(500).json({ message: "Failed to fetch users" });
    }
  });

  app.patch("/api/admin/users/:id/role", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const id = routeParam(req, "id");
      const body = parseBody(adminRoleSchema, req.body, res);
      if (!body) return;
      const { role } = body;
      await storage.updateUserRole(id, role);

      const actor = (req as any).userRecord;
      if (actor) {
        await storage.createAuditLog({
          actorId: (req as any).userId,
          actorEmail: actor.email,
          action: "user_role_changed",
          resourceType: "user",
          resourceId: id,
          details: { newRole: role },
          ipAddress: req.ip,
        });
      }

      res.json({ success: true });
    } catch (error) {
      console.error("Error updating user role:", error);
      res.status(500).json({ message: "Failed to update user role" });
    }
  });

  // Agent Dashboard API Routes
  app.get("/api/admin/agents/runs", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const runs = await storage.listAgentRuns(50);
      res.json(runs);
    } catch (error) {
      console.error("Error fetching agent runs:", error);
      res.status(500).json({ message: "Failed to fetch agent runs" });
    }
  });

  app.get("/api/admin/agents/summary", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const [monitoring, codeQuality, testing] = await Promise.all([
        storage.getLastRunByType("monitoring"),
        storage.getLastRunByType("code_quality"),
        storage.getLastRunByType("testing"),
      ]);
      res.json({ monitoring, codeQuality, testing });
    } catch (error) {
      console.error("Error fetching agent summary:", error);
      res.status(500).json({ message: "Failed to fetch agent summary" });
    }
  });

  app.post("/api/admin/agents/run", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      res.json({ message: "Agent run started", status: "running" });
      runAllAgents().catch((err) => {
        console.error("Background agent run failed:", err);
      });
    } catch (error) {
      console.error("Error triggering agent run:", error);
      res.status(500).json({ message: "Failed to trigger agent run" });
    }
  });

  async function getBrandConfig() {
    try {
      const branding = await storage.getBranding();
      if (!branding) return DEFAULT_BRAND_CONFIG;
      const normalizedContent = normalizeFreeRecordingCmsContent(
        branding.heroSlides ? JSON.parse(branding.heroSlides) : undefined,
        branding.featuresContent ? JSON.parse(branding.featuresContent) : undefined,
      );
      const update: Record<string, string> = {};
      if (normalizedContent.heroSlides !== undefined) {
        const value = JSON.stringify(normalizedContent.heroSlides);
        if (value !== branding.heroSlides) update.heroSlides = value;
      }
      if (normalizedContent.featuresContent !== undefined) {
        const value = JSON.stringify(normalizedContent.featuresContent);
        if (value !== branding.featuresContent) update.featuresContent = value;
      }
      if (Object.keys(update).length > 0) {
        await storage.updateBranding(update).catch(error => {
          console.error("Failed to persist corrected free-plan CMS copy:", error);
        });
      }
      return {
        appName: branding.appName,
        tagline: branding.tagline,
        subtitle: branding.subtitle,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.secondaryColor,
        logoUrl: branding.logoUrl,
        faviconUrl: branding.faviconUrl,
        heroSlides: normalizedContent.heroSlides,
        featuresContent: normalizedContent.featuresContent,
        benefitsContent: branding.benefitsContent ? JSON.parse(branding.benefitsContent) : undefined,
        caseStudyContent: branding.caseStudyContent ? JSON.parse(branding.caseStudyContent) : undefined,
        trialDays: branding.trialDays ?? 3,
        poweredByVisible: branding.poweredByVisible ?? true,
        documentClientName: branding.documentClientName,
        documentAuthor: branding.documentAuthor,
      };
    } catch {
      return DEFAULT_BRAND_CONFIG;
    }
  }

  async function logDocumentDownload(documentType: "wireframe" | "brand_standards" | "sow", userId: string) {
    try {
      await storage.recordDocumentDownload({ documentType, generatedBy: userId });
    } catch (err) {
      console.error("Failed to record document download:", err);
    }
  }

  app.get("/wireframe.pdf", isSuperAdmin, async (req: Request, res: Response) => {
    const pdfPath = path.join(process.cwd(), `wireframe-${Date.now()}.pdf`);
    try {
      const brand = await getBrandConfig();
      await generateWireframePdf(pdfPath, brand);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${brand.appName.replace(/[^a-z0-9]/gi, "-").toLowerCase()}-wireframe.pdf"`);
      res.setHeader("Cache-Control", "no-store");
      await logDocumentDownload("wireframe", (req as any).userId);
      const stream = fs.createReadStream(pdfPath);
      stream.pipe(res);
      stream.on("end", () => { fs.unlink(pdfPath, () => {}); });
      stream.on("error", () => { fs.unlink(pdfPath, () => {}); });
    } catch (error) {
      console.error("Error generating wireframe PDF:", error);
      if (fs.existsSync(pdfPath)) fs.unlink(pdfPath, () => {});
      res.status(500).json({ message: "Failed to generate wireframe PDF" });
    }
  });

  app.get("/api/brand-standards.pdf", isSuperAdmin, async (req: Request, res: Response) => {
    const pdfPath = path.join(process.cwd(), `brand-standards-${Date.now()}.pdf`);
    try {
      const brand = await getBrandConfig();
      await generateBrandStandardsPdf(pdfPath, brand);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${brand.appName.replace(/[^a-z0-9]/gi, "-").toLowerCase()}-brand-standards.pdf"`);
      res.setHeader("Cache-Control", "no-store");
      await logDocumentDownload("brand_standards", (req as any).userId);
      const stream = fs.createReadStream(pdfPath);
      stream.pipe(res);
      stream.on("end", () => { fs.unlink(pdfPath, () => {}); });
      stream.on("error", () => { fs.unlink(pdfPath, () => {}); });
    } catch (error) {
      console.error("Error generating brand standards PDF:", error);
      if (fs.existsSync(pdfPath)) fs.unlink(pdfPath, () => {});
      res.status(500).json({ message: "Failed to generate brand standards PDF" });
    }
  });

  app.get("/api/sow.pdf", isSuperAdmin, async (req: Request, res: Response) => {
    const pdfPath = path.join(process.cwd(), `sow-${Date.now()}.pdf`);
    try {
      const brand = await getBrandConfig();
      await generateSowPdf(pdfPath, brand);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${brand.appName.replace(/[^a-z0-9]/gi, "-").toLowerCase()}-statement-of-work.pdf"`);
      res.setHeader("Cache-Control", "no-store");
      await logDocumentDownload("sow", (req as any).userId);
      const stream = fs.createReadStream(pdfPath);
      stream.pipe(res);
      stream.on("end", () => { fs.unlink(pdfPath, () => {}); });
      stream.on("error", () => { fs.unlink(pdfPath, () => {}); });
    } catch (error) {
      console.error("Error generating SOW PDF:", error);
      if (fs.existsSync(pdfPath)) fs.unlink(pdfPath, () => {});
      res.status(500).json({ message: "Failed to generate SOW PDF" });
    }
  });

  app.get("/api/marketing-plan.pdf", isSuperAdmin, async (req: Request, res: Response) => {
    const pdfPath = path.join(process.cwd(), `marketing-plan-${Date.now()}.pdf`);
    try {
      const brand = await getBrandConfig();
      await generateMarketingPlanPdf(pdfPath, brand);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${brand.appName.replace(/[^a-z0-9]/gi, "-").toLowerCase()}-marketing-plan.pdf"`);
      res.setHeader("Cache-Control", "no-store");
      const stream = fs.createReadStream(pdfPath);
      stream.pipe(res);
      stream.on("end", () => { fs.unlink(pdfPath, () => {}); });
      stream.on("error", () => { fs.unlink(pdfPath, () => {}); });
    } catch (error) {
      console.error("Error generating marketing plan PDF:", error);
      if (fs.existsSync(pdfPath)) fs.unlink(pdfPath, () => {});
      res.status(500).json({ message: "Failed to generate marketing plan PDF" });
    }
  });

  app.get("/api/business-plan.pdf", isSuperAdmin, async (req: Request, res: Response) => {
    const pdfPath = path.join(process.cwd(), `business-plan-${Date.now()}.pdf`);
    try {
      const brand = await getBrandConfig();
      await generateBusinessPlanPdf(pdfPath, brand);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${brand.appName.replace(/[^a-z0-9]/gi, "-").toLowerCase()}-business-plan.pdf"`);
      res.setHeader("Cache-Control", "no-store");
      const stream = fs.createReadStream(pdfPath);
      stream.pipe(res);
      stream.on("end", () => { fs.unlink(pdfPath, () => {}); });
      stream.on("error", () => { fs.unlink(pdfPath, () => {}); });
    } catch (error) {
      console.error("Error generating business plan PDF:", error);
      if (fs.existsSync(pdfPath)) fs.unlink(pdfPath, () => {});
      res.status(500).json({ message: "Failed to generate business plan PDF" });
    }
  });

  app.get("/api/admin/document-downloads", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const limitParam = parseInt((req.query.limit as string) || "50", 10);
      const limit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 50;
      const [history, lastByType] = await Promise.all([
        storage.getDocumentDownloads(limit),
        storage.getLastDocumentDownloadsByType(),
      ]);
      res.json({ history, lastByType });
    } catch (error) {
      console.error("Error fetching document downloads:", error);
      res.status(500).json({ message: "Failed to fetch document downloads" });
    }
  });

  // Tags routes
  app.get("/api/tags", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const tagList = await storage.getTags(userId);
      res.json(tagList);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch tags" });
    }
  });

  app.post("/api/tags", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const { name, color } = req.body;
      if (!name || !name.trim()) return res.status(400).json({ message: "Name is required" });
      const tag = await storage.createTag({ ownerId: userId, name: name.trim(), color: color || "#6366f1" });
      res.status(201).json(tag);
    } catch (error) {
      res.status(500).json({ message: "Failed to create tag" });
    }
  });

  app.patch("/api/tags/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const tagId = parseInt(req.params.id as string);
      const tagList = await storage.getTags(userId);
      if (!tagList.find(t => t.id === tagId)) return res.status(403).json({ message: "Access denied" });
      const { name, color } = req.body;
      const updated = await storage.updateTag(tagId, { ...(name && { name: name.trim() }), ...(color && { color }) });
      res.json(updated);
    } catch (error) {
      res.status(500).json({ message: "Failed to update tag" });
    }
  });

  app.delete("/api/tags/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const tagId = parseInt(req.params.id as string);
      const tagList = await storage.getTags(userId);
      if (!tagList.find(t => t.id === tagId)) return res.status(403).json({ message: "Access denied" });
      await storage.deleteTag(tagId);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ message: "Failed to delete tag" });
    }
  });

  app.get("/api/recordings/:id/tags", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = parseInt(req.params.id as string);
      const canAccess = await storage.canAccessRecording(userId, recordingId);
      if (!canAccess) return res.status(403).json({ message: "Access denied" });
      const tagList = await storage.getTagsForRecording(recordingId);
      res.json(tagList);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch tags" });
    }
  });

  app.post("/api/recordings/bulk-tags", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const { recordingIds, tagIds } = req.body ?? {};
      if (!Array.isArray(recordingIds) || recordingIds.length === 0) {
        return res.status(400).json({ message: "recordingIds must be a non-empty array" });
      }
      if (!Array.isArray(tagIds) || tagIds.length === 0) {
        return res.status(400).json({ message: "tagIds must be a non-empty array" });
      }
      const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;
      if (!recordingIds.every(isInt)) {
        return res.status(400).json({ message: "recordingIds must all be positive integers" });
      }
      if (!tagIds.every(isInt)) {
        return res.status(400).json({ message: "tagIds must all be positive integers" });
      }
      const recIds = Array.from(new Set(recordingIds as number[]));
      const tIds = Array.from(new Set(tagIds as number[]));
      if (recIds.length > 200) {
        return res.status(400).json({ message: "Too many recordings (max 200 per call)" });
      }
      if (tIds.length > 50) {
        return res.status(400).json({ message: "Too many tags (max 50 per call)" });
      }
      // Ownership: every recording must belong to the caller.
      for (const rid of recIds) {
        const rec = await storage.getRecording(rid);
        if (!rec || rec.ownerId !== userId) {
          return res.status(403).json({ message: "One or more recordings do not belong to you" });
        }
      }
      // Tag ownership.
      const userTags = await storage.getTags(userId);
      const userTagIdSet = new Set(userTags.map(t => t.id));
      if (tIds.some(id => !userTagIdSet.has(id))) {
        return res.status(403).json({ message: "One or more tags do not belong to you" });
      }
      await storage.bulkAddTagsToRecordings(recIds, tIds);
      res.json({ success: true, recordingsUpdated: recIds.length, tagsApplied: tIds.length });
    } catch (error) {
      res.status(500).json({ message: "Failed to bulk-tag recordings" });
    }
  });

  app.put("/api/recordings/:id/tags", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = parseInt(req.params.id as string);
      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) return res.status(403).json({ message: "Access denied" });
      const { tagIds } = req.body;
      if (!Array.isArray(tagIds)) return res.status(400).json({ message: "tagIds must be an array" });
      if (tagIds.length > 0) {
        const userTags = await storage.getTags(userId);
        const userTagIdSet = new Set(userTags.map(t => t.id));
        const invalid = tagIds.filter((id: unknown) => typeof id !== "number" || !userTagIdSet.has(id));
        if (invalid.length > 0) return res.status(403).json({ message: "One or more tags do not belong to you" });
      }
      await storage.setTagsForRecording(recordingId, tagIds);
      const tagList = await storage.getTagsForRecording(recordingId);
      res.json(tagList);
    } catch (error) {
      res.status(500).json({ message: "Failed to update tags" });
    }
  });

  // Collections routes
  app.get("/api/collections", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const cols = await storage.getCollections(userId);
      const withCounts = await Promise.all(cols.map(async (col) => {
        const ids = await storage.getRecordingIdsForCollection(col.id);
        return { ...col, recordingCount: ids.length };
      }));
      res.json(withCounts);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch collections" });
    }
  });

  app.post("/api/collections", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const { name, description } = req.body;
      if (!name || !name.trim()) return res.status(400).json({ message: "Name is required" });
      const col = await storage.createCollection({ ownerId: userId, name: name.trim(), description: description || null });
      res.status(201).json({ ...col, recordingCount: 0 });
    } catch (error) {
      res.status(500).json({ message: "Failed to create collection" });
    }
  });

  app.patch("/api/collections/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const colId = parseInt(req.params.id as string);
      const col = await storage.getCollection(colId);
      if (!col || col.ownerId !== userId) return res.status(403).json({ message: "Access denied" });
      const { name, description } = req.body;
      const updated = await storage.updateCollection(colId, {
        ...(name !== undefined && { name: name.trim() }),
        ...(description !== undefined && { description }),
      });
      const ids = await storage.getRecordingIdsForCollection(colId);
      res.json({ ...updated, recordingCount: ids.length });
    } catch (error) {
      res.status(500).json({ message: "Failed to update collection" });
    }
  });

  app.delete("/api/collections/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const colId = parseInt(req.params.id as string);
      const col = await storage.getCollection(colId);
      if (!col || col.ownerId !== userId) return res.status(403).json({ message: "Access denied" });
      await storage.deleteCollection(colId);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ message: "Failed to delete collection" });
    }
  });

  app.post("/api/collections/:id/recordings/bulk", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const colId = parseInt(req.params.id as string);
      const col = await storage.getCollection(colId);
      if (!col || col.ownerId !== userId) return res.status(403).json({ message: "Access denied" });
      const { recordingIds } = req.body ?? {};
      if (!Array.isArray(recordingIds) || recordingIds.length === 0) {
        return res.status(400).json({ message: "recordingIds must be a non-empty array" });
      }
      const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;
      if (!recordingIds.every(isInt)) {
        return res.status(400).json({ message: "recordingIds must all be positive integers" });
      }
      const recIds = Array.from(new Set(recordingIds as number[]));
      if (recIds.length > 200) return res.status(400).json({ message: "Too many recordings (max 200 per call)" });
      let added = 0;
      for (const rid of recIds) {
        const rec = await storage.getRecording(rid);
        if (!rec || rec.ownerId !== userId) {
          return res.status(403).json({ message: "Only your own recordings can be added to a collection" });
        }
        await storage.addRecordingToCollection(colId, rid);
        added++;
      }
      res.json({ success: true, recordingsAdded: added });
    } catch (error) {
      res.status(500).json({ message: "Failed to bulk-add recordings to collection" });
    }
  });

  app.post("/api/collections/:id/recordings/:recordingId", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const colId = parseInt(req.params.id as string);
      const recordingId = parseInt(req.params.recordingId as string);
      const col = await storage.getCollection(colId);
      if (!col || col.ownerId !== userId) return res.status(403).json({ message: "Access denied" });
      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) return res.status(403).json({ message: "Only your own recordings can be added to a collection" });
      await storage.addRecordingToCollection(colId, recordingId);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ message: "Failed to add recording to collection" });
    }
  });

  app.delete("/api/collections/:id/recordings/:recordingId", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const colId = parseInt(req.params.id as string);
      const recordingId = parseInt(req.params.recordingId as string);
      const col = await storage.getCollection(colId);
      if (!col || col.ownerId !== userId) return res.status(403).json({ message: "Access denied" });
      await storage.removeRecordingFromCollection(colId, recordingId);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ message: "Failed to remove recording from collection" });
    }
  });

  // RAG "Ask my memories" endpoint
  app.post("/api/ask", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const { question, conversationHistory } = req.body;

      if (!question || typeof question !== "string" || !question.trim()) {
        return res.status(400).json({ message: "Question is required" });
      }

      const allRecordings = await storage.getRecordingsWithTranscriptions(userId);
      if (allRecordings.length === 0) {
        return res.status(200).json({ answer: "You don't have any transcribed recordings yet. Record some memories first, then come back to ask questions!", citations: [] });
      }

      const scored = searchMemoryTranscripts(question, allRecordings);

      const context = scored.length > 0
        ? scored.map((s, i) => {
            const title = s.recording.aiTitle || s.recording.title || "Untitled";
            const date = s.recording.storyDate ? new Date(s.recording.storyDate).toLocaleDateString() : "Unknown date";
            return `[Memory ${i + 1}] "${title}" (${date}):\n${s.recording.transcription}`;
          }).join("\n\n---\n\n")
        : allRecordings.slice(0, 3).map((r, i) => {
            const title = r.aiTitle || r.title || "Untitled";
            const date = r.storyDate ? new Date(r.storyDate).toLocaleDateString() : "Unknown date";
            return `[Memory ${i + 1}] "${title}" (${date}):\n${r.transcription}`;
          }).join("\n\n---\n\n");

      const citations = scored.length > 0
        ? scored.map(s => ({ id: s.recording.id, title: s.recording.aiTitle || s.recording.title || "Untitled" }))
        : allRecordings.slice(0, 3).map(r => ({ id: r.id, title: r.aiTitle || r.title || "Untitled" }));

      const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
        {
          role: "system",
          content: `You are a thoughtful assistant who helps users explore and understand their personal memories and stories. Answer questions based only on the memory transcripts provided below. Be warm, specific, and cite which memories you are drawing from using phrases like "In your memory about X..." or "Based on what you shared about Y...". If the answer is not in the provided memories, say so honestly.

Relevant memories:
${context}`
        }
      ];

      if (Array.isArray(conversationHistory)) {
        for (const msg of conversationHistory) {
          if (msg.role === "user" || msg.role === "assistant") {
            messages.push({ role: msg.role, content: msg.content });
          }
        }
      }

      messages.push({ role: "user", content: question });

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      res.write(`data: ${JSON.stringify({ citations })}\n\n`);

      const stream = await openai.chat.completions.create({
        model: "gpt-5-mini",
        messages,
        stream: true,
        max_completion_tokens: 1024,
      });

      for await (const chunk of stream) {
        const c = chunk.choices[0]?.delta?.content || "";
        if (c) {
          res.write(`data: ${JSON.stringify({ content: c })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (error) {
      console.error("Error in ask endpoint:", error);
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ error: "Failed to get response" })}\n\n`);
        res.end();
      } else {
        res.status(500).json({ message: "Failed to process question" });
      }
    }
  });

  // Narratives (story stitching) routes
  app.get("/api/narratives", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const list = await storage.getNarrativesByOwner(userId);
      res.json(list);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch narratives" });
    }
  });

  app.get("/api/narratives/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const id = routeParamInt(req, "id");
      const narrative = await storage.getNarrative(id);
      if (!narrative || narrative.ownerId !== userId) {
        return res.status(404).json({ message: "Narrative not found" });
      }
      res.json(narrative);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch narrative" });
    }
  });

  app.post("/api/narratives", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const { title, recordingIds } = req.body;

      if (!title || typeof title !== "string" || !title.trim()) {
        return res.status(400).json({ message: "Title is required" });
      }
      if (!Array.isArray(recordingIds) || recordingIds.length < 2) {
        return res.status(400).json({ message: "At least 2 recordings are required" });
      }

      for (const rid of recordingIds) {
        const canAccess = await storage.canAccessRecording(userId, rid);
        if (!canAccess) {
          return res.status(403).json({ message: "You don't have access to one or more selected recordings" });
        }
      }

      const recs = await Promise.all(recordingIds.map((id: number) => storage.getRecording(id)));
      const transcriptions = recs
        .filter(r => r && r.transcription)
        .map((r, i) => `Segment ${i + 1} (${r!.aiTitle || r!.title || "Untitled"}):\n${r!.transcription}`)
        .join("\n\n---\n\n");

      if (!transcriptions.trim()) {
        return res.status(400).json({ message: "Selected recordings have no transcriptions yet. Please wait for processing to complete." });
      }

      const narrative = await storage.createNarrative({
        ownerId: userId,
        title: title.trim(),
        recordingIds: JSON.stringify(recordingIds),
        content: null,
      });

      res.status(201).json(narrative);

      // Generate content in background
      try {
        const aiResponse = await openai.chat.completions.create({
          model: "gpt-5-mini",
          messages: [
            {
              role: "system",
              content: `You are a skilled narrative writer who weaves personal memories and stories into cohesive, compelling narrative documents. Create a unified, flowing narrative from the provided memory segments. The narrative should feel natural and personal, preserving the authentic voice and details from the original recordings while creating a well-structured story arc. Include emotional depth and vivid details. Format as readable paragraphs.`
            },
            {
              role: "user",
              content: `Title: "${title.trim()}"\n\nSource memories:\n\n${transcriptions}\n\nCreate a unified narrative that weaves these memories together into a single, compelling story.`
            }
          ],
          max_completion_tokens: 2048,
        });

        const content = aiResponse.choices[0]?.message?.content || "";
        await storage.updateNarrative(narrative.id, { content });
      } catch (genError) {
        console.error("Error generating narrative content:", genError);
      }
    } catch (error) {
      console.error("Error creating narrative:", error);
      if (!res.headersSent) {
        res.status(500).json({ message: "Failed to create narrative" });
      }
    }
  });

  app.patch("/api/narratives/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const id = routeParamInt(req, "id");
      const narrative = await storage.getNarrative(id);
      if (!narrative || narrative.ownerId !== userId) {
        return res.status(404).json({ message: "Narrative not found" });
      }
      const { title, content } = req.body;
      const updated = await storage.updateNarrative(id, {
        ...(title !== undefined && { title }),
        ...(content !== undefined && { content }),
      });
      res.json(updated);
    } catch (error) {
      res.status(500).json({ message: "Failed to update narrative" });
    }
  });

  app.delete("/api/narratives/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const id = routeParamInt(req, "id");
      const narrative = await storage.getNarrative(id);
      if (!narrative || narrative.ownerId !== userId) {
        return res.status(404).json({ message: "Narrative not found" });
      }
      await storage.deleteNarrative(id);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ message: "Failed to delete narrative" });
    }
  });

  app.get("/api/recordings/:id/export/media", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");

      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const kind: RecordingMediaKind = recording.mediaType === "video" ? "video" : "audio";
      const media = await loadRecordingMedia(recordingId, kind);
      if (!media) {
        return res.status(404).json({ message: "No media data available" });
      }

      const safeName = (recording.aiTitle || recording.title || "recording").replace(/[^a-z0-9.\-_ ]/gi, "_");
      const ext = mediaExtension(kind, media.contentType);
      res.setHeader("Content-Type", media.contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}.${ext}"`);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(media.buffer);
    } catch (error) {
      console.error("Error exporting media:", error);
      res.status(500).json({ message: "Failed to export media" });
    }
  });

  app.get("/api/recordings/:id/export/txt", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      const canAccess = await storage.canAccessRecording(userId, recordingId);
      if (!canAccess) return res.status(403).json({ message: "Access denied" });
      const recording = await storage.getRecording(recordingId);
      if (!recording) return res.status(404).json({ message: "Recording not found" });
      const txt = generateTxt(recording);
      const filename = `${recording.aiTitle || recording.title || "recording"}.txt`.replace(/[^a-z0-9.\-_ ]/gi, "_");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(txt);
    } catch (error) {
      console.error("Error exporting TXT:", error);
      res.status(500).json({ message: "Failed to export transcript" });
    }
  });

  app.get("/api/recordings/:id/export/srt", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      const canAccess = await storage.canAccessRecording(userId, recordingId);
      if (!canAccess) return res.status(403).json({ message: "Access denied" });
      const recording = await storage.getRecording(recordingId);
      if (!recording) return res.status(404).json({ message: "Recording not found" });
      const srt = generateSrt(recording);
      const filename = `${recording.aiTitle || recording.title || "recording"}.srt`.replace(/[^a-z0-9.\-_ ]/gi, "_");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(srt);
    } catch (error) {
      console.error("Error exporting SRT:", error);
      res.status(500).json({ message: "Failed to export subtitles" });
    }
  });

  app.get("/api/recordings/:id/export/pdf", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      const canAccess = await storage.canAccessRecording(userId, recordingId);
      if (!canAccess) return res.status(403).json({ message: "Access denied" });
      const recording = await storage.getRecording(recordingId);
      if (!recording) return res.status(404).json({ message: "Recording not found" });
      const branding = await storage.getBranding();
      const { DEFAULT_BRAND_CONFIG } = await import("@shared/brand-config");
      const brand = branding ? {
        appName: branding.appName,
        tagline: branding.tagline,
        subtitle: branding.subtitle,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.secondaryColor,
        logoUrl: branding.logoUrl,
        faviconUrl: branding.faviconUrl,
        trialDays: branding.trialDays,
        poweredByVisible: branding.poweredByVisible,
      } : DEFAULT_BRAND_CONFIG;
      const pdfBuffer = await generatePdf(recording, brand);
      const filename = `${recording.aiTitle || recording.title || "recording"}.pdf`.replace(/[^a-z0-9.\-_ ]/gi, "_");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(pdfBuffer);
    } catch (error) {
      console.error("Error exporting PDF:", error);
      res.status(500).json({ message: "Failed to export PDF" });
    }
  });

  app.get("/api/recordings/:id/export/docx", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      const canAccess = await storage.canAccessRecording(userId, recordingId);
      if (!canAccess) return res.status(403).json({ message: "Access denied" });
      const recording = await storage.getRecording(recordingId);
      if (!recording) return res.status(404).json({ message: "Recording not found" });
      const branding = await storage.getBranding();
      const { DEFAULT_BRAND_CONFIG } = await import("@shared/brand-config");
      const brand = branding ? {
        appName: branding.appName,
        tagline: branding.tagline,
        subtitle: branding.subtitle,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.secondaryColor,
        logoUrl: branding.logoUrl,
        faviconUrl: branding.faviconUrl,
        trialDays: branding.trialDays,
        poweredByVisible: branding.poweredByVisible,
      } : DEFAULT_BRAND_CONFIG;
      const docxBuffer = await generateDocx(recording, brand);
      const filename = `${recording.aiTitle || recording.title || "recording"}.docx`.replace(/[^a-z0-9.\-_ ]/gi, "_");
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(docxBuffer);
    } catch (error) {
      console.error("Error exporting DOCX:", error);
      res.status(500).json({ message: "Failed to export DOCX" });
    }
  });

  app.post("/api/memoir/export", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const { recordingIds: rawRecordingIds, format: exportFormat, includeSummary, includeCover } = req.body;

      if (!Array.isArray(rawRecordingIds) || rawRecordingIds.length === 0) {
        return res.status(400).json({ message: "recordingIds array is required" });
      }

      if (rawRecordingIds.length > 100) {
        return res.status(400).json({ message: "Too many recordings selected (max 100)" });
      }

      // Coerce + validate recording IDs to a clean number[] up front so the
      // value is safe to use across access checks, generation, and history
      // logging without sprinkling `any` casts.
      const recordingIds: number[] = [];
      for (const raw of rawRecordingIds) {
        const n = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isInteger(n) || n <= 0) {
          return res.status(400).json({ message: "recordingIds must be positive integers" });
        }
        recordingIds.push(n);
      }

      if (exportFormat !== "pdf" && exportFormat !== "docx") {
        return res.status(400).json({ message: "format must be 'pdf' or 'docx'" });
      }

      const accessChecks = await Promise.all(
        recordingIds.map(async (id) => ({
          id,
          canAccess: await storage.canAccessRecording(userId, id),
        }))
      );
      const unauthorizedIds = accessChecks.filter(c => !c.canAccess).map(c => c.id);
      if (unauthorizedIds.length > 0) {
        return res.status(403).json({ message: "Access denied to one or more recordings" });
      }

      const recordings = (
        await Promise.all(recordingIds.map((id) => storage.getRecording(id)))
      ).filter(Boolean) as import("@shared/schema").Recording[];

      const branding = await storage.getBranding();
      const { DEFAULT_BRAND_CONFIG } = await import("@shared/brand-config");
      const brand = branding ? {
        appName: branding.appName,
        tagline: branding.tagline,
        subtitle: branding.subtitle,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.secondaryColor,
        logoUrl: branding.logoUrl,
        faviconUrl: branding.faviconUrl,
        trialDays: branding.trialDays,
        poweredByVisible: branding.poweredByVisible,
      } : DEFAULT_BRAND_CONFIG;

      const options = {
        includeSummary: includeSummary !== false,
        includeCover: includeCover !== false,
      };

      let buffer: Buffer;
      let contentType: string;
      let filename: string;
      if (exportFormat === "pdf") {
        buffer = await generateMemoirPdf(recordings, brand, options);
        contentType = "application/pdf";
        filename = "memoir.pdf";
      } else {
        buffer = await generateMemoirDocx(recordings, brand, options);
        contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        filename = "memoir.docx";
      }

      // Log the export only AFTER document generation succeeds, so failed
      // exports never appear in history (which would create broken
      // re-download buttons). Logging itself is best-effort — a failed
      // history insert must not abort the user's download.
      try {
        await storage.recordMemoirExport({
          userId,
          format: exportFormat,
          recordingIds,
          recordingCount: recordings.length,
          includeSummary: options.includeSummary,
          includeCover: options.includeCover,
        });
      } catch (logErr) {
        console.error("Failed to record memoir export history:", logErr);
      }

      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (error) {
      console.error("Error generating memoir:", error);
      res.status(500).json({ message: "Failed to generate memoir" });
    }
  });

  // List the authenticated user's recent memoir exports so the UI can show
  // an "Export history" panel with re-download buttons.
  app.get("/api/memoir/exports", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const exports = await storage.listMemoirExportsByUser(userId, 20);
      res.json(exports);
    } catch (error) {
      console.error("Error listing memoir exports:", error);
      res.status(500).json({ message: "Failed to load export history" });
    }
  });

  // ── Shareable Memoir Links ────────────────────────────────────────────────
  // In-memory store for generated memoir buffers exposed via a short-lived,
  // unauthenticated download token. Recipients open the download URL directly
  // (e.g. from an email), so they don't need an account on the platform.
  // Each entry expires after MEMOIR_SHARE_TTL_MS; a janitor prunes hourly.
  // Bounds prevent unauthenticated download buffers from growing unbounded.
  const MEMOIR_SHARE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
  const MEMOIR_SHARE_MAX_PER_USER = 10;
  const memoirShareJobs = new Map<string, {
    ownerId: string;
    buffer: Buffer;
    contentType: string;
    filename: string;
    format: string;
    recordingCount: number;
    createdAt: number;
  }>();
  setInterval(() => {
    const now = Date.now();
    for (const [token, job] of memoirShareJobs) {
      if (now - job.createdAt > MEMOIR_SHARE_TTL_MS) memoirShareJobs.delete(token);
    }
  }, 60 * 60 * 1000);

  // Limit memoir-share creation to bound generation cost and in-memory buffer
  // footprint per user. Memoir generation is CPU-heavy (PDF/DOCX assembly).
  const memoirShareRateLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 20,
    keyGenerator: (req: Request) => `memoir-share:${(req as any).userId ?? "anonymous"}`,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ message: "Too many share links created. Please wait before creating more." });
    },
  });

  app.post("/api/memoir/share", isAuthenticated, memoirShareRateLimit, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;
      const { recordingIds, format: exportFormat, includeSummary, includeCover, emails, message } = req.body;

      if (!Array.isArray(recordingIds) || recordingIds.length === 0) {
        return res.status(400).json({ message: "recordingIds array is required" });
      }
      if (recordingIds.length > 100) {
        return res.status(400).json({ message: "Too many recordings selected (max 100)" });
      }
      if (exportFormat !== "pdf" && exportFormat !== "docx") {
        return res.status(400).json({ message: "format must be 'pdf' or 'docx'" });
      }

      // Per-user active-share cap: prevent buffer-store DoS by an
      // authenticated user. When at the cap, evict their oldest entry
      // before generating the new one.
      const userJobs = Array.from(memoirShareJobs.entries())
        .filter(([, j]) => j.ownerId === userId)
        .sort((a, b) => a[1].createdAt - b[1].createdAt);
      while (userJobs.length >= MEMOIR_SHARE_MAX_PER_USER) {
        const [oldestToken] = userJobs.shift()!;
        memoirShareJobs.delete(oldestToken);
      }

      const accessChecks = await Promise.all(
        recordingIds.map(async (id: number) => ({ id, canAccess: await storage.canAccessRecording(userId, id) }))
      );
      if (accessChecks.some(c => !c.canAccess)) {
        return res.status(403).json({ message: "Access denied to one or more recordings" });
      }

      const recordings = (
        await Promise.all(recordingIds.map((id: number) => storage.getRecording(id)))
      ).filter(Boolean) as import("@shared/schema").Recording[];

      const branding = await storage.getBranding();
      const { DEFAULT_BRAND_CONFIG } = await import("@shared/brand-config");
      const brand = branding ? {
        appName: branding.appName, tagline: branding.tagline, subtitle: branding.subtitle,
        primaryColor: branding.primaryColor, secondaryColor: branding.secondaryColor,
        logoUrl: branding.logoUrl, faviconUrl: branding.faviconUrl,
        trialDays: branding.trialDays, poweredByVisible: branding.poweredByVisible,
      } : DEFAULT_BRAND_CONFIG;
      const options = { includeSummary: includeSummary !== false, includeCover: includeCover !== false };

      let buffer: Buffer;
      let contentType: string;
      if (exportFormat === "pdf") {
        buffer = await generateMemoirPdf(recordings, brand, options);
        contentType = "application/pdf";
      } else {
        buffer = await generateMemoirDocx(recordings, brand, options);
        contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      }

      const token = crypto.randomBytes(24).toString("hex");
      const filename = `memoir.${exportFormat}`;
      const createdAt = Date.now();
      memoirShareJobs.set(token, {
        ownerId: userId, buffer, contentType, filename,
        format: exportFormat, recordingCount: recordings.length, createdAt,
      });

      // Build absolute URL from a trusted configured origin, NOT the request
      // Host header (which is attacker-controllable and would let a bad
      // request poison the share URL we email out).
      const baseUrl = getCanonicalAppUrl();
      const downloadUrl = `${baseUrl}/api/memoir/shared/${token}`;
      const expiresAt = new Date(createdAt + MEMOIR_SHARE_TTL_MS);

      // Optionally email recipients. Validate + de-dup; cap at 10 to prevent
      // accidental fan-out abuse.
      const emailResults: { to: string; sent: boolean }[] = [];
      if (Array.isArray(emails) && emails.length > 0) {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        const cleaned = Array.from(new Set(
          emails
            .filter((e: unknown): e is string => typeof e === "string")
            .map((e: string) => e.trim())
            .filter((e: string) => emailRegex.test(e))
        )).slice(0, 10);
        const senderName = [userRecord?.firstName, userRecord?.lastName].filter(Boolean).join(" ") || userRecord?.email || null;
        const personalMessage = typeof message === "string" && message.trim() ? message.trim().slice(0, 500) : null;
        for (const to of cleaned) {
          const sent = await sendMemoirShareEmail(
            to, senderName, downloadUrl, recordings.length, exportFormat, expiresAt, personalMessage, brand
          );
          emailResults.push({ to, sent });
        }
      }

      res.json({ token, downloadUrl, expiresAt: expiresAt.toISOString(), emailResults });
    } catch (error) {
      console.error("Error creating memoir share link:", error);
      res.status(500).json({ message: "Failed to create memoir share link" });
    }
  });

  // ── Public per-recording share links ────────────────────────────────────
  // Lightweight token-based public sharing for a single recording. Used by
  // the "On This Day" share button so users can forward a memory to family
  // who don't have an account on the platform. Mirrors the memoir share
  // pattern: in-memory store, TTL'd, per-user cap to bound abuse.
  const RECORDING_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
  const RECORDING_SHARE_MAX_PER_USER = 50;
  const recordingShareLinks = new Map<string, {
    recordingId: number;
    ownerId: string;
    createdAt: number;
  }>();
  setInterval(() => {
    const now = Date.now();
    for (const [token, link] of recordingShareLinks) {
      if (now - link.createdAt > RECORDING_SHARE_TTL_MS) recordingShareLinks.delete(token);
    }
  }, 60 * 60 * 1000);

  const recordingShareRateLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 60,
    keyGenerator: (req: Request) => `recording-share:${(req as any).userId ?? "anonymous"}`,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ message: "Too many share links created. Please wait before creating more." });
    },
  });

  // Create (or reuse) a public share link for a recording. Owner-only.
  app.post("/api/recordings/:id/share-link", isAuthenticated, recordingShareRateLimit, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const recordingId = routeParamInt(req, "id");
      if (Number.isNaN(recordingId)) {
        return res.status(400).json({ message: "Invalid recording id" });
      }

      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== userId) {
        return res.status(403).json({ message: "Only the owner can share this recording" });
      }

      // Reuse an existing, unexpired token for this recording+owner so
      // repeated taps of the share button don't pile up dead links.
      const now = Date.now();
      let token: string | null = null;
      let createdAt = now;
      for (const [t, link] of recordingShareLinks) {
        if (link.recordingId === recordingId && link.ownerId === userId &&
            now - link.createdAt <= RECORDING_SHARE_TTL_MS) {
          token = t;
          createdAt = link.createdAt;
          break;
        }
      }

      if (!token) {
        // Per-user cap: evict the oldest link if we're at the limit.
        const userLinks = Array.from(recordingShareLinks.entries())
          .filter(([, l]) => l.ownerId === userId)
          .sort((a, b) => a[1].createdAt - b[1].createdAt);
        while (userLinks.length >= RECORDING_SHARE_MAX_PER_USER) {
          const [oldest] = userLinks.shift()!;
          recordingShareLinks.delete(oldest);
        }
        token = crypto.randomBytes(24).toString("hex");
        createdAt = now;
        recordingShareLinks.set(token, { recordingId, ownerId: userId, createdAt });
      }

      const baseUrl = getCanonicalAppUrl();
      const url = `${baseUrl}/shared/recording/${token}`;
      // Reflect the ACTUAL expiry — when the token will be deleted by the
      // janitor — not just `now + TTL`. Reused tokens are older.
      const expiresAt = new Date(createdAt + RECORDING_SHARE_TTL_MS).toISOString();
      res.json({ token, url, expiresAt });

      const actor = (req as any).userRecord;
      logRecordingAudit({
        actorId: userId,
        actorEmail: actor?.email,
        action: "recording_shared",
        recordingId,
        details: { method: "public_link", expiresAt },
        ipAddress: req.ip,
      });
    } catch (error) {
      console.error("Error creating recording share link:", error);
      res.status(500).json({ message: "Failed to create share link" });
    }
  });

  // Public read — metadata only, no auth required.
  app.get("/api/shared/recording/:token", async (req: Request, res: Response) => {
    const token = routeParam(req, "token");
    const link = recordingShareLinks.get(token);
    if (!link) return res.status(404).json({ message: "Link expired or not found" });
    if (Date.now() - link.createdAt > RECORDING_SHARE_TTL_MS) {
      recordingShareLinks.delete(token);
      return res.status(410).json({ message: "Link expired" });
    }
    const recording = await storage.getRecording(link.recordingId);
    if (!recording) return res.status(404).json({ message: "Recording not found" });

    // Whitelist fields — never leak the raw base64 media blob in JSON, never
    // leak owner-identifying internals. Family-friendly read-only payload.
    res.json({
      title: recording.aiTitle || recording.title || "Untitled",
      summary: recording.aiSummary || recording.summary || null,
      transcription: recording.transcription || null,
      storyDate: recording.storyDate,
      recordedAt: recording.recordedAt,
      duration: recording.duration,
      mediaType: recording.mediaType,
      hasMedia: await storage.hasRecordingMedia(recording.id),
    });
  });

  // Public media stream for the share token. Access remains limited to a
  // valid, unexpired live token; the object key is never returned to clients.
  app.get("/api/shared/recording/:token/media", async (req: Request, res: Response) => {
    const token = routeParam(req, "token");
    const link = recordingShareLinks.get(token);
    if (!link) return res.status(404).json({ message: "Link expired or not found" });
    if (Date.now() - link.createdAt > RECORDING_SHARE_TTL_MS) {
      recordingShareLinks.delete(token);
      return res.status(410).json({ message: "Link expired" });
    }
    const recording = await storage.getRecording(link.recordingId);
    if (!recording) return res.status(404).json({ message: "Recording not found" });

    const kind: RecordingMediaKind = recording.mediaType === "video" ? "video" : "audio";
    const media = await loadRecordingMedia(recording.id, kind);
    if (!media) return res.status(404).json({ message: "No media data available" });

    res.setHeader("Content-Type", media.contentType);
    // Public link, but the contents are personal — disable shared/proxy
    // caches so revoked/expired links don't keep serving from intermediaries.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(media.buffer);
  });

  // Public download — token is the only secret, no auth required so the
  // recipient (who may not have an account) can fetch directly from a link.
  app.get("/api/memoir/shared/:token", async (req: Request, res: Response) => {
    const token = routeParam(req, "token");
    const job = memoirShareJobs.get(token);
    if (!job) return res.status(404).json({ message: "Link expired or not found" });
    if (Date.now() - job.createdAt > MEMOIR_SHARE_TTL_MS) {
      memoirShareJobs.delete(token);
      return res.status(410).json({ message: "Link expired" });
    }
    res.setHeader("Content-Type", job.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${job.filename}"`);
    res.send(job.buffer);
  });

  // ── Prompts ──────────────────────────────────────────────────────────────

  app.get("/api/prompts/daily", isAuthenticated, async (_req: Request, res: Response) => {
    try {
      const prompt = await storage.getDailyPrompt();
      res.json(prompt || null);
    } catch (error) {
      console.error("Error fetching daily prompt:", error);
      res.status(500).json({ message: "Failed to fetch daily prompt" });
    }
  });

  app.get("/api/prompts", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const activeOnly = req.query.active === "true";
      const result = await storage.getPrompts(activeOnly);
      res.json(result);
    } catch (error) {
      console.error("Error fetching prompts:", error);
      res.status(500).json({ message: "Failed to fetch prompts" });
    }
  });

  app.post("/api/prompts", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const parsed = insertPromptSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid prompt data" });
      const prompt = await storage.createPrompt(parsed.data);
      const actor = (req as any).userRecord;
      await storage.createAuditLog({
        actorId: (req as any).userId,
        actorEmail: actor?.email,
        action: "cms_prompt_created",
        resourceType: "prompt",
        resourceId: String(prompt.id),
        details: { text: parsed.data.text },
        ipAddress: req.ip,
      }).catch(() => {});
      res.status(201).json(prompt);
    } catch (error) {
      console.error("Error creating prompt:", error);
      res.status(500).json({ message: "Failed to create prompt" });
    }
  });

  app.patch("/api/prompts/:id", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const id = routeParamInt(req, "id");
      const updated = await storage.updatePrompt(id, req.body);
      if (!updated) return res.status(404).json({ message: "Prompt not found" });
      const actor = (req as any).userRecord;
      await storage.createAuditLog({
        actorId: (req as any).userId,
        actorEmail: actor?.email,
        action: "cms_prompt_updated",
        resourceType: "prompt",
        resourceId: String(id),
        details: { changes: req.body },
        ipAddress: req.ip,
      }).catch(() => {});
      res.json(updated);
    } catch (error) {
      console.error("Error updating prompt:", error);
      res.status(500).json({ message: "Failed to update prompt" });
    }
  });

  app.delete("/api/prompts/:id", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const id = routeParamInt(req, "id");
      await storage.deletePrompt(id);
      const actor = (req as any).userRecord;
      await storage.createAuditLog({
        actorId: (req as any).userId,
        actorEmail: actor?.email,
        action: "cms_prompt_deleted",
        resourceType: "prompt",
        resourceId: String(id),
        details: {},
        ipAddress: req.ip,
      }).catch(() => {});
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting prompt:", error);
      res.status(500).json({ message: "Failed to delete prompt" });
    }
  });

  // ── On this day ──────────────────────────────────────────────────────────

  app.get("/api/recordings/on-this-day", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const result = await storage.getOnThisDayRecordings(userId);
      res.json(await withRecordingMediaUrlsBatch(result, (recording, kind) =>
        `/api/recordings/${recording.id}/media?kind=${kind}`,
      ));
    } catch (error) {
      console.error("Error fetching on-this-day recordings:", error);
      res.status(500).json({ message: "Failed to fetch on-this-day recordings" });
    }
  });

  // ── Push notifications ────────────────────────────────────────────────────

  // Public — the VAPID *public* key is, by definition, safe to expose
  // unauthenticated. The browser needs it BEFORE the user has subscribed,
  // and gating on auth made the previous flow brittle for clients that
  // pre-fetch the key during a page that hasn't yet re-hydrated the
  // session. Long browser cache: keys rotate only when the server's
  // system_config row is wiped, which is a rare admin operation.
  app.get("/api/push/vapid-public-key", async (_req: Request, res: Response) => {
    try {
      const key = await storage.getSystemConfig("vapid_public_key");
      if (!key) return res.status(503).json({ message: "Push notifications not configured" });
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.json({ publicKey: key });
    } catch (error) {
      console.error("Error fetching VAPID key:", error);
      res.status(500).json({ message: "Failed to fetch VAPID key" });
    }
  });

  app.post("/api/push/subscribe", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const { endpoint, keys, frequency, scheduledTime } = req.body;
      if (!endpoint || !keys?.auth || !keys?.p256dh) {
        return res.status(400).json({ message: "Invalid subscription data" });
      }
      try {
        const url = new URL(endpoint);
        if (url.protocol !== "https:") throw new Error("Not https");
      } catch {
        return res.status(400).json({ message: "Endpoint must be a valid HTTPS URL" });
      }
      const sub = await storage.savePushSubscription({
        userId,
        endpoint,
        auth: keys.auth,
        p256dh: keys.p256dh,
        frequency: frequency || "daily",
        scheduledTime: scheduledTime || "09:00",
      });
      res.status(201).json(sub);
    } catch (error) {
      console.error("Error saving push subscription:", error);
      res.status(500).json({ message: "Failed to save push subscription" });
    }
  });

  app.delete("/api/push/unsubscribe", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      await storage.deletePushSubscription(userId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error removing push subscription:", error);
      res.status(500).json({ message: "Failed to remove push subscription" });
    }
  });

  app.get("/api/push/subscription", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const sub = await storage.getPushSubscription(userId);
      res.json(sub || null);
    } catch (error) {
      console.error("Error fetching push subscription:", error);
      res.status(500).json({ message: "Failed to fetch push subscription" });
    }
  });

  app.patch("/api/push/subscription", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const { frequency, scheduledTime } = req.body;
      const existing = await storage.getPushSubscription(userId);
      if (!existing) return res.status(404).json({ message: "No subscription found" });
      const updated = await storage.savePushSubscription({
        userId,
        endpoint: existing.endpoint,
        auth: existing.auth,
        p256dh: existing.p256dh,
        frequency: frequency || existing.frequency,
        scheduledTime: scheduledTime || existing.scheduledTime,
      });
      res.json(updated);
    } catch (error) {
      console.error("Error updating push subscription:", error);
      res.status(500).json({ message: "Failed to update push subscription" });
    }
  });

  // ── Onboarding ────────────────────────────────────────────────────────────

  app.get("/api/onboarding/status", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const completed = await storage.getOnboardingStatus(userId);
      res.json({ completed });
    } catch (error) {
      console.error("Error fetching onboarding status:", error);
      res.status(500).json({ message: "Failed to fetch onboarding status" });
    }
  });

  app.post("/api/onboarding/complete", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      await storage.completeOnboarding(userId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error completing onboarding:", error);
      res.status(500).json({ message: "Failed to complete onboarding" });
    }
  });

  app.post("/api/onboarding/reset", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      await storage.resetOnboarding(userId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error resetting onboarding:", error);
      res.status(500).json({ message: "Failed to reset onboarding" });
    }
  });

  // ─── Spaces ─────────────────────────────────────────────────────────
  // List spaces the current user belongs to
  app.get("/api/spaces", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaces = await storage.getSpacesForUser(userId);
      res.json(spaces);
    } catch (error) {
      console.error("Error fetching spaces:", error);
      res.status(500).json({ message: "Failed to fetch spaces" });
    }
  });

  // Create a new space
  app.post("/api/spaces", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const body = parseBody(spaceCreateSchema, req.body, res);
      if (!body) return;
      const { name, description } = body;

      const space = await storage.createSpace({ ownerId: userId, name: name.trim(), description: description?.trim() || null });
      // Auto-add creator as owner member
      await storage.addSpaceMember({ spaceId: space.id, userId, role: "owner" });
      res.status(201).json({ ...space, role: "owner" });
    } catch (error) {
      console.error("Error creating space:", error);
      res.status(500).json({ message: "Failed to create space" });
    }
  });

  // Get a single space
  // Recent activity across all Spaces a user belongs to (must be registered
  // before any /api/spaces/:id route to avoid being shadowed by the :id matcher).
  app.get("/api/spaces/recent-activity", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const parsed = Number(req.query.limit);
      const limit = Number.isFinite(parsed) ? Math.min(20, Math.max(1, Math.floor(parsed))) : 5;
      const items = await storage.getRecentSpaceActivityForUser(userId, limit);
      const withMedia = await withRecordingMediaUrlsBatch(items, (recording, kind) =>
        `/api/spaces/${recording.spaceId}/recordings/${recording.id}/media?kind=${kind}`,
      );
      res.json(withMedia);
    } catch (error) {
      console.error("Error fetching recent space activity:", error);
      res.status(500).json({ message: "Failed to fetch recent space activity" });
    }
  });

  app.get("/api/spaces/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member) return res.status(403).json({ message: "Access denied" });

      const space = await storage.getSpace(spaceId);
      if (!space) return res.status(404).json({ message: "Space not found" });
      res.json({ ...space, role: member.role });
    } catch (error) {
      console.error("Error fetching space:", error);
      res.status(500).json({ message: "Failed to fetch space" });
    }
  });

  // Update a space (owner only)
  app.patch("/api/spaces/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member || member.role !== "owner") return res.status(403).json({ message: "Only owners can update a space" });

      const body = parseBody(spacePatchSchema, req.body, res);
      if (!body) return;
      const { name, description } = body;
      const patch: Record<string, unknown> = {};
      if (name !== undefined) patch.name = name;
      if (description !== undefined) patch.description = description || null;
      const updated = await storage.updateSpace(spaceId, patch);
      res.json(updated);
    } catch (error) {
      console.error("Error updating space:", error);
      res.status(500).json({ message: "Failed to update space" });
    }
  });

  // Delete a space (owner only)
  app.delete("/api/spaces/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member || member.role !== "owner") return res.status(403).json({ message: "Only owners can delete a space" });

      await storage.deleteSpace(spaceId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting space:", error);
      res.status(500).json({ message: "Failed to delete space" });
    }
  });

  // Get space members
  app.get("/api/spaces/:id/members", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member) return res.status(403).json({ message: "Access denied" });

      const members = await storage.getSpaceMembers(spaceId);
      res.json(members);
    } catch (error) {
      console.error("Error fetching space members:", error);
      res.status(500).json({ message: "Failed to fetch members" });
    }
  });

  // Add member to space (owner only)
  app.post("/api/spaces/:id/members", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member || member.role !== "owner") return res.status(403).json({ message: "Only owners can add members" });

      const body = parseBody(spaceMemberSchema, req.body, res);
      if (!body) return;
      const { userId: targetUserId, role = "contributor" } = body;

      const existing = await storage.getSpaceMember(spaceId, targetUserId);
      if (existing) return res.status(409).json({ message: "User is already a member" });

      const newMember = await storage.addSpaceMember({ spaceId, userId: targetUserId, role });
      res.status(201).json(newMember);
    } catch (error) {
      console.error("Error adding space member:", error);
      res.status(500).json({ message: "Failed to add member" });
    }
  });

  // Invite member by email (owner only): adds directly if user exists, else creates magic-link invite
  app.post("/api/spaces/:id/invite-by-email", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member || member.role !== "owner") return res.status(403).json({ message: "Only owners can invite members" });

      const body = parseBody(spaceEmailInviteSchema, req.body, res);
      if (!body) return;
      const { email, role } = body;

      // Search for an existing user with this email
      const matches = await storage.searchUsers(email, userId);
      const exactMatch = matches.find(u => u.email?.toLowerCase() === email.toLowerCase().trim());

      if (exactMatch) {
        const existing = await storage.getSpaceMember(spaceId, exactMatch.id);
        if (existing) return res.status(409).json({ message: "That user is already a member of this space" });
        const newMember = await storage.addSpaceMember({ spaceId, userId: exactMatch.id, role });
        return res.status(201).json({ type: "added", member: newMember });
      }

      // No existing user — create a magic-link invite tied to this email
      const token = crypto.randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days
      const invite = await storage.createSpaceInvite({
        spaceId,
        token,
        role,
        email: email.trim(),
        expiresAt,
        createdBy: userId,
      });
      const inviteUrl = `${req.protocol}://${req.get("host")}/spaces/join?token=${token}`;
      return res.status(201).json({ type: "invited", invite, inviteUrl });
    } catch (error) {
      console.error("Error inviting by email:", error);
      res.status(500).json({ message: "Failed to invite" });
    }
  });

  // Update member role (owner only)
  app.patch("/api/spaces/:id/members/:memberId", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member || member.role !== "owner") return res.status(403).json({ message: "Only owners can update roles" });

      const targetUserId = routeParam(req, "memberId");
      const body = parseBody(z.object({ role: z.enum(["owner", "contributor", "viewer"]) }).strict(), req.body, res);
      if (!body) return;
      const { role } = body;

      // Prevent demoting the last owner
      if (role !== "owner") {
        const allMembers = await storage.getSpaceMembers(spaceId);
        const targetMember = allMembers.find(m => m.userId === targetUserId);
        if (targetMember?.role === "owner") {
          const ownerCount = allMembers.filter(m => m.role === "owner").length;
          if (ownerCount <= 1) return res.status(400).json({ message: "Cannot demote the last owner. Promote another member first." });
        }
      }

      await storage.updateSpaceMemberRole(spaceId, targetUserId, role);
      res.json({ success: true });
    } catch (error) {
      console.error("Error updating member role:", error);
      res.status(500).json({ message: "Failed to update role" });
    }
  });

  // Remove member from space (owner only, or self-remove)
  app.delete("/api/spaces/:id/members/:memberId", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const targetUserId = routeParam(req, "memberId");

      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member) return res.status(403).json({ message: "Access denied" });

      const isSelf = targetUserId === userId;
      if (!isSelf && member.role !== "owner") return res.status(403).json({ message: "Only owners can remove members" });

      // Can't remove the last owner
      if (targetUserId === userId && member.role === "owner") {
        const allMembers = await storage.getSpaceMembers(spaceId);
        const otherOwners = allMembers.filter(m => m.role === "owner" && m.userId !== userId);
        if (otherOwners.length === 0) return res.status(400).json({ message: "Cannot remove the last owner. Delete the space instead." });
      }

      await storage.removeSpaceMember(spaceId, targetUserId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error removing space member:", error);
      res.status(500).json({ message: "Failed to remove member" });
    }
  });

  app.get("/api/spaces/:id/recordings", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member) return res.status(403).json({ message: "Access denied" });

      const recs = await storage.getSpaceRecordings(spaceId);
      res.json(await withRecordingMediaUrlsBatch(recs, (recording, kind) =>
        `/api/spaces/${spaceId}/recordings/${recording.id}/media?kind=${kind}`,
      ));
    } catch (error) {
      console.error("Error fetching space recordings:", error);
      res.status(500).json({ message: "Failed to fetch recordings" });
    }
  });

  app.get("/api/spaces/:spaceId/recordings/:recordingId/media", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "spaceId");
      const recordingId = routeParamInt(req, "recordingId");
      if (!(await storage.getSpaceMember(spaceId, userId))) {
        return res.status(403).json({ message: "Access denied" });
      }
      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.spaceId !== spaceId) {
        return res.status(404).json({ message: "Recording not found in this space" });
      }
      const requestedKind = req.query.kind;
      if (requestedKind !== undefined && requestedKind !== "audio" && requestedKind !== "video") {
        return res.status(400).json({ message: "Invalid media kind" });
      }
      const kind: RecordingMediaKind = requestedKind === "audio" || requestedKind === "video"
        ? requestedKind
        : recording.mediaType;
      const media = await loadRecordingMedia(recordingId, kind);
      if (!media) return res.status(404).json({ message: "No media data available" });
      res.setHeader("Content-Type", media.contentType);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(media.buffer);
    } catch (error) {
      console.error("Error serving Space recording media:", error);
      res.status(500).json({ message: "Failed to load recording media" });
    }
  });

  // Get space invites (owner only)
  app.get("/api/spaces/:id/invites", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member || member.role !== "owner") return res.status(403).json({ message: "Only owners can view invites" });

      const invites = await storage.getSpaceInvites(spaceId);
      res.json(invites);
    } catch (error) {
      console.error("Error fetching space invites:", error);
      res.status(500).json({ message: "Failed to fetch invites" });
    }
  });

  // Create a magic-link invite (owner only)
  app.post("/api/spaces/:id/invites", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member || member.role !== "owner") return res.status(403).json({ message: "Only owners can create invites" });

      const body = parseBody(spaceInviteSchema, req.body, res);
      if (!body) return;
      const { role, daysValid: days, email, guestName } = body;
      const token = crypto.randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

      // Magic-link invites may only grant contributor or viewer — never owner
      const INVITE_ALLOWED_ROLES = ["contributor", "viewer"] as const;
      type InviteRole = typeof INVITE_ALLOWED_ROLES[number];
      const inviteRole: InviteRole = role;

      const invite = await storage.createSpaceInvite({
        spaceId,
        token,
        email: email?.trim() || null,
        role: inviteRole,
        guestName: guestName?.trim() || null,
        daysValid: days,
        expiresAt,
        createdBy: userId,
        isRevoked: false,
      });
      res.status(201).json(invite);
    } catch (error) {
      console.error("Error creating space invite:", error);
      res.status(500).json({ message: "Failed to create invite" });
    }
  });

  // Revoke an invite (owner only)
  app.delete("/api/spaces/:id/invites/:inviteId", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const spaceId = routeParamInt(req, "id");
      const inviteId = routeParamInt(req, "inviteId");

      const member = await storage.getSpaceMember(spaceId, userId);
      if (!member || member.role !== "owner") return res.status(403).json({ message: "Only owners can revoke invites" });

      // Verify the invite actually belongs to this space (prevents IDOR cross-space revocation)
      const invite = await storage.getSpaceInviteById(inviteId);
      if (!invite || invite.spaceId !== spaceId) return res.status(404).json({ message: "Invite not found" });

      await storage.revokeSpaceInvite(inviteId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error revoking invite:", error);
      res.status(500).json({ message: "Failed to revoke invite" });
    }
  });

  // Accept an invite (public route — no auth required for guests)
  app.get("/api/invite/:token", async (req: Request, res: Response) => {
    try {
      const invite = await storage.getSpaceInvite(routeParam(req, "token"));
      if (!invite) return res.status(404).json({ message: "Invite not found" });
      if (invite.isRevoked) return res.status(410).json({ message: "This invite has been revoked" });
      if (new Date() > invite.expiresAt) return res.status(410).json({ message: "This invite has expired" });

      const space = await storage.getSpace(invite.spaceId);
      res.json({
        spaceId: invite.spaceId,
        spaceName: space?.name,
        role: invite.role,
        guestName: invite.guestName,
        token: invite.token,
      });
    } catch (error) {
      console.error("Error validating invite:", error);
      res.status(500).json({ message: "Failed to validate invite" });
    }
  });

  // Accept invite as authenticated user (joins them to space)
  app.post("/api/invite/:token/join", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const invite = await storage.getSpaceInvite(routeParam(req, "token"));
      if (!invite) return res.status(404).json({ message: "Invite not found" });
      if (invite.isRevoked) return res.status(410).json({ message: "This invite has been revoked" });
      if (new Date() > invite.expiresAt) return res.status(410).json({ message: "This invite has expired" });

      // Defence-in-depth: reject any invite that somehow carries an owner role
      const INVITE_ALLOWED_ROLES = ["contributor", "viewer"] as const;
      if (!INVITE_ALLOWED_ROLES.includes(invite.role as "contributor" | "viewer")) {
        return res.status(403).json({ message: "This invite does not grant a valid membership role" });
      }

      const existing = await storage.getSpaceMember(invite.spaceId, userId);
      if (!existing) {
        await storage.addSpaceMember({ spaceId: invite.spaceId, userId, role: invite.role as "contributor" | "viewer" });
      }
      await storage.markInviteUsed(invite.token, userId);

      res.json({ spaceId: invite.spaceId, role: invite.role });
    } catch (error) {
      console.error("Error joining space:", error);
      res.status(500).json({ message: "Failed to join space" });
    }
  });

  // Accept invite as guest: store token in session for scoped recording
  app.post("/api/invite/:token/guest-session", async (req: Request, res: Response) => {
    try {
      const invite = await storage.getSpaceInvite(routeParam(req, "token"));
      if (!invite) return res.status(404).json({ message: "Invite not found" });
      if (invite.isRevoked) return res.status(410).json({ message: "This invite has been revoked" });
      if (new Date() > invite.expiresAt) return res.status(410).json({ message: "This invite has expired" });

      // Viewers are read-only and cannot start a guest recording session
      if (invite.role === "viewer") {
        return res.status(403).json({ message: "Viewer invites cannot record" });
      }

      const body = parseBody(guestSessionSchema, req.body, res);
      if (!body) return;
      const name = body.guestName || invite.guestName || "Guest";
      (req as any).session.guestInviteToken = invite.token;
      (req as any).session.guestName = name;
      (req as any).session.guestSpaceId = invite.spaceId;

      const space = await storage.getSpace(invite.spaceId);
      res.json({ spaceId: invite.spaceId, spaceName: space?.name, guestName: name });
    } catch (error) {
      console.error("Error starting guest session:", error);
      res.status(500).json({ message: "Failed to start guest session" });
    }
  });

  // Return only the non-secret identity needed to scope a local guest draft.
  app.get("/api/spaces/:id/guest-session", async (req: Request, res: Response) => {
    try {
      const spaceId = routeParamInt(req, "id");
      const session = (req as any).session;
      if (
        !session?.guestSpaceId ||
        session.guestSpaceId !== spaceId ||
        !session.guestInviteToken
      ) {
        return res.status(403).json({ message: "No valid guest session for this space" });
      }

      const invite = await storage.getSpaceInvite(session.guestInviteToken);
      if (
        !invite ||
        invite.spaceId !== spaceId ||
        invite.isRevoked ||
        new Date() > invite.expiresAt ||
        invite.role === "viewer"
      ) {
        return res.status(403).json({ message: "Guest session is no longer valid" });
      }

      res.setHeader("Cache-Control", "no-store");
      return res.json({
        inviteId: invite.id,
        spaceId,
        guestName: session.guestName || "Guest",
      });
    } catch (error) {
      console.error("Error verifying guest recording session:", error);
      return res.status(500).json({ message: "Failed to verify guest session" });
    }
  });

  app.get(
    "/api/spaces/:id/guest-recording/:submissionId/status",
    async (req: Request, res: Response) => {
      res.setHeader("Cache-Control", "no-store");
      try {
        const spaceId = routeParamInt(req, "id");
        const session = (req as any).session;
        if (
          !session?.guestSpaceId ||
          session.guestSpaceId !== spaceId ||
          !session.guestInviteToken
        ) {
          return res.status(403).json({ message: "No valid guest session for this space" });
        }

        const invite = await storage.getSpaceInvite(session.guestInviteToken);
        if (
          !invite ||
          invite.spaceId !== spaceId ||
          invite.isRevoked ||
          new Date() > invite.expiresAt ||
          invite.role === "viewer"
        ) {
          return res.status(403).json({ message: "Guest session is no longer valid" });
        }

        const submissionId = z.string().uuid().safeParse(routeParam(req, "submissionId"));
        if (!submissionId.success) {
          return res.status(400).json({ message: "Invalid guest submission identifier" });
        }

        const guestSubmissionKey = `guest-invite:${invite.id}:${submissionId.data}`;
        const recording = await storage.getGuestRecordingProcessingStatus(guestSubmissionKey);
        if (!recording || recording.spaceId !== spaceId) {
          return res.status(404).json({ message: "Guest recording status is unavailable" });
        }

        switch (recording.processingStatus) {
          case "pending":
          case "processing":
            return res.json({ status: "processing" });
          case "complete":
            return res.json({ status: "ready" });
          case "failed":
            return res.json({ status: "failed" });
          default:
            console.error("Unexpected guest recording processing status");
            return res.status(500).json({ message: "Guest recording status is unavailable" });
        }
      } catch (error) {
        console.error("Error reading guest recording status:", error);
        return res.status(500).json({ message: "Failed to read guest recording status" });
      }
    },
  );

  // Guest recording endpoint (no auth needed — uses session token)
  app.post("/api/spaces/:id/guest-recording", recordingUploadRateLimit, async (req: Request, res: Response) => {
    try {
      const spaceId = routeParamInt(req, "id");
      const session = (req as any).session;

      if (!session?.guestSpaceId || session.guestSpaceId !== spaceId || !session.guestInviteToken) {
        return res.status(403).json({ message: "No valid guest session for this space" });
      }

      const invite = await storage.getSpaceInvite(session.guestInviteToken);
      if (!invite || invite.isRevoked || new Date() > invite.expiresAt) {
        return res.status(403).json({ message: "Guest session is no longer valid" });
      }

      // Viewers cannot record even if they somehow have a session token
      if (invite.role === "viewer") {
        return res.status(403).json({ message: "Viewer invites cannot record" });
      }
      const quotaOwnerId = await storage.getSpaceOwnerId(spaceId);
      if (!quotaOwnerId) return res.status(404).json({ message: "Space owner was not found" });

      const body = parseBody(guestRecordingCreateSchema, req.body, res);
      if (!body) return;
      const { audioData, title, storyDate, submissionId, expectedInviteId } = body;
      if (expectedInviteId !== undefined && expectedInviteId !== invite.id) {
        return res.status(409).json({
          message: "This browser is using a different guest invite. Reopen the original invite to submit this saved recording.",
        });
      }

      const audioBuffer = Buffer.from(audioData, "base64");
      const decodedSize = audioBuffer.length;
      if (decodedSize > MAX_AUDIO_PAYLOAD_BYTES) return res.status(413).json({ message: "Audio payload too large" });

      const guestSubmissionKey = submissionId
        ? `guest-invite:${invite.id}:${submissionId}`
        : undefined;
      if (guestSubmissionKey) {
        const existing = await storage.getRecordingByGuestSubmissionKey(guestSubmissionKey);
        if (existing) return res.status(200).json(existing);
      }

      const recordingUsage = await storage.getRecordingUsage(quotaOwnerId);
      if (!recordingUsage.canRecord) {
        return res.status(429).json(recordingLimitResponse(
          new RecordingLimitReachedError(recordingUsage),
          true,
        ));
      }

      if (activeProcessingJobs >= MAX_CONCURRENT_PROCESSING_JOBS) {
        return res.status(503).json({ message: "Server is busy. Please try again shortly." });
      }
      activeProcessingJobs++;

      const guestOwnerId = `guest:${invite.token.substring(0, 16)}`;
      let recording;
      let created = true;
      let storedMedia: RecordingMediaReference | undefined;
      try {
        storedMedia = await storeRecordingMedia("audio", audioBuffer, audioFormatFromBase64(audioData).mimeType);
        const recordingData = {
          ownerId: guestOwnerId,
          spaceId,
          contributorName: session.guestName || "Guest",
          audioData: null,
          videoData: null,
          title: title || "Untitled Recording",
          storyDate: storyDate ? new Date(storyDate) : null,
          processingStatus: "processing",
        };
        try {
          if (guestSubmissionKey) {
            const result = await storage.createGuestRecordingWithMediaWithinQuota(quotaOwnerId, {
              ...recordingData,
              guestSubmissionKey,
            }, storedMedia);
            recording = result.recording;
            created = result.created;
          } else {
            recording = await storage.createRecordingWithMediaWithinQuota(quotaOwnerId, recordingData, storedMedia);
          }
        } catch (dbError) {
          await deleteRecordingMediaObject(storedMedia.objectKey).catch(cleanupError =>
            console.error("Failed to clean up unlinked guest media:", cleanupError));
          throw dbError;
        }
      } catch (dbError) {
        activeProcessingJobs--;
        throw dbError;
      }

      if (!created) {
        if (storedMedia) {
          await deleteRecordingMediaObject(storedMedia.objectKey).catch(cleanupError =>
            console.error("Failed to clean up duplicate guest media:", cleanupError));
        }
        activeProcessingJobs--;
        return res.status(200).json(recording);
      }

      res.status(201).json(recording);

      notifySpaceMembersOfRecording({
        spaceId,
        contributorUserId: null,
        contributorDisplayName: session.guestName || "Guest",
        recordingTitle: recording.title || "Untitled Recording",
      }).catch(() => {});

      processRecording(recording.id, audioBuffer).catch(console.error).finally(() => { activeProcessingJobs--; });
    } catch (error) {
      if (sendRecordingLimitResponse(res, error, true)) return;
      console.error("Error creating guest recording:", error);
      res.status(500).json({ message: "Failed to create recording" });
    }
  });

  // ── 2FA (TOTP) Routes ──────────────────────────────────────────────────────
  const speakeasy = await import("speakeasy");
  const QRCode = await import("qrcode");

  app.post("/api/auth/2fa/enroll", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;

      if (userRecord.role !== "superAdmin") {
        return res.status(403).json({ message: "2FA is only available for admin accounts" });
      }

      const secret = speakeasy.generateSecret({
        name: `hear me out (${userRecord.email})`,
        length: 20,
      });

      await db.update(users).set({ totpSecret: secret.base32, updatedAt: new Date() }).where(eq(users.id, userId));

      const otpauthUrl = secret.otpauth_url!;
      const qrDataUrl = await QRCode.toDataURL(otpauthUrl);

      await storage.createAuditLog({
        actorId: userId,
        actorEmail: userRecord.email,
        action: "2fa_enroll_started",
        resourceType: "user",
        resourceId: userId,
        ipAddress: req.ip,
      });

      res.json({ otpauthUrl, qrDataUrl, secret: secret.base32 });
    } catch (error) {
      console.error("2FA enroll error:", error);
      res.status(500).json({ message: "Failed to enroll 2FA" });
    }
  });

  app.post("/api/auth/2fa/verify-enroll", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;
      const { token } = req.body;

      if (!token) return res.status(400).json({ message: "Token is required" });

      const [userRow] = await db.select({ totpSecret: users.totpSecret }).from(users).where(eq(users.id, userId));
      if (!userRow?.totpSecret) return res.status(400).json({ message: "No pending 2FA enrollment" });

      const valid = speakeasy.totp.verify({
        secret: userRow.totpSecret,
        encoding: "base32",
        token,
        window: 2,
      });

      if (!valid) return res.status(400).json({ message: "Invalid code. Please try again." });

      await db.update(users).set({ totpEnabled: true, updatedAt: new Date() }).where(eq(users.id, userId));

      await storage.createAuditLog({
        actorId: userId,
        actorEmail: userRecord.email,
        action: "2fa_enabled",
        resourceType: "user",
        resourceId: userId,
        ipAddress: req.ip,
      });

      res.json({ success: true });
    } catch (error) {
      console.error("2FA verify-enroll error:", error);
      res.status(500).json({ message: "Failed to verify 2FA enrollment" });
    }
  });

  app.post("/api/auth/2fa/disable", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;
      const { token } = req.body;

      if (!token) return res.status(400).json({ message: "Token is required to disable 2FA" });

      const [userRow] = await db.select({ totpSecret: users.totpSecret, totpEnabled: users.totpEnabled }).from(users).where(eq(users.id, userId));
      if (!userRow?.totpEnabled || !userRow.totpSecret) return res.status(400).json({ message: "2FA is not enabled" });

      const valid = speakeasy.totp.verify({
        secret: userRow.totpSecret,
        encoding: "base32",
        token,
        window: 2,
      });

      if (!valid) return res.status(400).json({ message: "Invalid code" });

      await db.update(users).set({ totpEnabled: false, totpSecret: null, updatedAt: new Date() }).where(eq(users.id, userId));

      await storage.createAuditLog({
        actorId: userId,
        actorEmail: userRecord.email,
        action: "2fa_disabled",
        resourceType: "user",
        resourceId: userId,
        ipAddress: req.ip,
      });

      res.json({ success: true });
    } catch (error) {
      console.error("2FA disable error:", error);
      res.status(500).json({ message: "Failed to disable 2FA" });
    }
  });

  app.get("/api/auth/2fa/status", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const [userRow] = await db.select({ totpEnabled: users.totpEnabled }).from(users).where(eq(users.id, userId));
      res.json({ totpEnabled: userRow?.totpEnabled ?? false });
    } catch (error) {
      res.status(500).json({ message: "Failed to get 2FA status" });
    }
  });

  // ── Audit Log Routes ───────────────────────────────────────────────────────
  app.get("/api/admin/audit-log", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const { actorId, action, from, to } = req.query;
      const filters: any = { limit: 200 };
      if (actorId && typeof actorId === "string") filters.actorId = actorId;
      if (action && typeof action === "string") filters.action = action;
      if (from && typeof from === "string") filters.from = new Date(from);
      if (to && typeof to === "string") filters.to = new Date(to);

      const logs = await storage.getAuditLogs(filters);
      res.json(logs);
    } catch (error) {
      console.error("Error fetching audit log:", error);
      res.status(500).json({ message: "Failed to fetch audit log" });
    }
  });

  // ── Storage Quota Route ────────────────────────────────────────────────────
  app.get("/api/account/storage", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const usage = await storage.getUserStorageUsage(userId);
      const subscription = await storage.getSubscription(userId);
      const isPremium = subscription?.status === "active";

      const quotaBytes = isPremium
        ? 5 * 1024 * 1024 * 1024
        : 500 * 1024 * 1024;

      const usagePercent = Math.min(100, (usage.totalBytes / quotaBytes) * 100);

      res.json({
        totalBytes: usage.totalBytes,
        recordingCount: usage.recordingCount,
        quotaBytes,
        usagePercent,
        isPremium,
      });
    } catch (error) {
      console.error("Error fetching storage usage:", error);
      res.status(500).json({ message: "Failed to fetch storage usage" });
    }
  });

  // ── Async Data Export ──────────────────────────────────────────────────────
  // In-memory store for generated export artifacts (token → {buffer, createdAt})
  const exportJobs = new Map<string, { status: "pending" | "ready" | "failed"; ownerId: string; buffer?: Buffer; createdAt: number; error?: string }>();

  // Clean up expired jobs every hour
  setInterval(() => {
    const now = Date.now();
    for (const [token, job] of exportJobs) {
      if (now - job.createdAt > 60 * 60 * 1000) exportJobs.delete(token);
    }
  }, 60 * 60 * 1000);

  async function buildExportZip(userId: string, userRecord: any): Promise<Buffer> {
    const { items: myRecordings } = await storage.getRecordingsByOwner(userId, { limit: 100000 });
    const zip = new JSZip();
    const metadata = {
      exportedAt: new Date().toISOString(),
      user: { id: userId, email: userRecord.email, firstName: userRecord.firstName, lastName: userRecord.lastName },
      recordings: myRecordings.map(r => ({
        id: r.id, title: r.title, aiTitle: r.aiTitle, aiSummary: r.aiSummary,
        transcription: r.transcription, transcriptEdited: r.transcriptEdited,
        storyDate: r.storyDate, recordedAt: r.recordedAt, duration: r.duration,
        mediaType: r.mediaType, visibility: r.visibility, entities: r.entities,
        processingStatus: r.processingStatus,
      })),
    };
    zip.file("metadata.json", JSON.stringify(metadata, null, 2));
    const mediaFolder = zip.folder("media")!;
    for (const r of myRecordings) {
      for (const kind of ["audio", "video"] as const) {
        const media = await loadRecordingMedia(r.id, kind);
        if (!media) continue;
        const ext = mediaExtension(kind, media.contentType);
        const suffix = kind === r.mediaType ? "" : `-${kind}`;
        mediaFolder.file(`recording-${r.id}${suffix}.${ext}`, media.buffer);
      }
    }
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }

  // POST: Request an export job (async — returns a token)
  app.post("/api/account/export/request", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;
      const token = crypto.randomBytes(24).toString("hex");
      exportJobs.set(token, { status: "pending", ownerId: userId, createdAt: Date.now() });

      // Run generation in background
      buildExportZip(userId, userRecord).then(async (buffer) => {
        exportJobs.set(token, { status: "ready", ownerId: userId, buffer, createdAt: Date.now() });
        await storage.createAuditLog({
          actorId: userId, actorEmail: userRecord.email, action: "data_export",
          resourceType: "user", resourceId: userId,
          details: {}, ipAddress: req.ip,
        }).catch(() => {});
      }).catch((err) => {
        console.error("Export job failed:", err);
        exportJobs.set(token, { status: "failed", ownerId: userId, createdAt: Date.now(), error: String(err) });
      });

      res.status(202).json({ token, message: "Export job started. Poll /api/account/export/status/:token for readiness." });
    } catch (error) {
      console.error("Error starting export:", error);
      res.status(500).json({ message: "Failed to start export" });
    }
  });

  // GET: Poll job status
  app.get("/api/account/export/status/:token", isAuthenticated, async (req: Request, res: Response) => {
    const userId = (req as any).userId;
    const token = routeParam(req, "token");
    const job = exportJobs.get(token);
    if (!job) return res.status(404).json({ message: "Export job not found or expired" });
    if (job.ownerId !== userId) return res.status(403).json({ message: "Forbidden" });
    res.json({ status: job.status, downloadUrl: job.status === "ready" ? `/api/account/export/download/${token}` : null });
  });

  // GET: Download completed export ZIP
  app.get("/api/account/export/download/:token", isAuthenticated, async (req: Request, res: Response) => {
    const userId = (req as any).userId;
    const token = routeParam(req, "token");
    const job = exportJobs.get(token);
    if (!job || job.status !== "ready" || !job.buffer) return res.status(404).json({ message: "Export not ready or expired" });
    if (job.ownerId !== userId) return res.status(403).json({ message: "Forbidden" });
    const dateStr = new Date().toISOString().split("T")[0];
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="my-memories-export-${dateStr}.zip"`);
    res.send(job.buffer);
    exportJobs.delete(token); // one-time download
  });

  // ── Data Export Route (legacy synchronous — kept for direct download) ──────
  app.get("/api/account/export", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;

      const { items: myRecordings } = await storage.getRecordingsByOwner(userId, { limit: 100000 });

      const zip = new JSZip();

      // metadata.json — transcripts + all text fields, no binary
      const metadata = {
        exportedAt: new Date().toISOString(),
        user: {
          id: userId,
          email: userRecord.email,
          firstName: userRecord.firstName,
          lastName: userRecord.lastName,
        },
        recordings: myRecordings.map(r => ({
          id: r.id,
          title: r.title,
          aiTitle: r.aiTitle,
          aiSummary: r.aiSummary,
          transcription: r.transcription,
          transcriptEdited: r.transcriptEdited,
          storyDate: r.storyDate,
          recordedAt: r.recordedAt,
          duration: r.duration,
          mediaType: r.mediaType,
          visibility: r.visibility,
          entities: r.entities,
          processingStatus: r.processingStatus,
        })),
      };
      zip.file("metadata.json", JSON.stringify(metadata, null, 2));

      // Individual media files
      const mediaFolder = zip.folder("media")!;
      for (const r of myRecordings) {
        for (const kind of ["audio", "video"] as const) {
          const media = await loadRecordingMedia(r.id, kind);
          if (!media) continue;
          const ext = mediaExtension(kind, media.contentType);
          const suffix = kind === r.mediaType ? "" : `-${kind}`;
          mediaFolder.file(`recording-${r.id}${suffix}.${ext}`, media.buffer);
        }
      }

      await storage.createAuditLog({
        actorId: userId,
        actorEmail: userRecord.email,
        action: "data_export",
        resourceType: "user",
        resourceId: userId,
        details: { recordingCount: myRecordings.length },
        ipAddress: req.ip,
      });

      const zipBuffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
      const dateStr = new Date().toISOString().split("T")[0];
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="my-memories-export-${dateStr}.zip"`);
      res.send(zipBuffer);
    } catch (error) {
      console.error("Error exporting data:", error);
      res.status(500).json({ message: "Failed to export data" });
    }
  });

  // ── Account Deletion Routes ────────────────────────────────────────────────
  app.post("/api/account/schedule-deletion", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;

      const deletionDate = await storage.scheduleAccountDeletion(userId);

      await storage.createAuditLog({
        actorId: userId,
        actorEmail: userRecord.email,
        action: "account_deletion_scheduled",
        resourceType: "user",
        resourceId: userId,
        ipAddress: req.ip,
      });

      res.json({ success: true, deletionScheduledAt: deletionDate });

      if (userRecord?.email) {
        let cancelToken: string | undefined;
        try {
          cancelToken = createCancelDeletionToken(userId, deletionDate);
        } catch (err) {
          console.error("[email] Failed to sign cancel-deletion token:", err);
        }
        sendAccountDeletionScheduledEmail(userRecord.email, deletionDate, cancelToken).catch((err) => {
          console.error("[email] Failed to send deletion-scheduled email:", err);
        });
      }
    } catch (error) {
      console.error("Error scheduling account deletion:", error);
      res.status(500).json({ message: "Failed to schedule account deletion" });
    }
  });

  app.post("/api/account/cancel-deletion", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const userRecord = (req as any).userRecord;

      await storage.cancelAccountDeletion(userId);

      await storage.createAuditLog({
        actorId: userId,
        actorEmail: userRecord.email,
        action: "account_deletion_cancelled",
        resourceType: "user",
        resourceId: userId,
        ipAddress: req.ip,
        details: { source: "in_app" },
      });

      res.json({ success: true });

      if (userRecord?.email) {
        sendAccountDeletionCancelledEmail(userRecord.email).catch((err) => {
          console.error("[email] Failed to send deletion-cancelled email:", err);
        });
      }
    } catch (error) {
      console.error("Error cancelling account deletion:", error);
      res.status(500).json({ message: "Failed to cancel account deletion" });
    }
  });

  app.get("/api/account/cancel-deletion/:token", async (req: Request, res: Response) => {
    const renderPage = (status: number, title: string, heading: string, body: string) => {
      const appUrl = getCanonicalAppUrl();
      const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${title}</title>
<style>
  body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f0f4f8;color:#27272a;}
  .wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;}
  .card{background:#fff;max-width:480px;width:100%;border-radius:16px;padding:32px;box-shadow:0 10px 30px rgba(0,0,0,0.08);text-align:center;}
  h1{margin:0 0 12px;font-size:22px;}
  p{margin:0 0 20px;font-size:15px;line-height:1.6;color:#52525b;}
  a.btn{display:inline-block;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;text-decoration:none;padding:12px 28px;border-radius:10px;font-weight:600;font-size:15px;}
</style></head>
<body><div class="wrap"><div class="card"><h1>${heading}</h1><p>${body}</p><a class="btn" href="${appUrl}">Open app</a></div></div></body></html>`;
      res.status(status).type("html").send(html);
    };

    try {
      const token = routeParam(req, "token");
      const signed = verifyTokenSignature(token);
      if (!signed) {
        return renderPage(400, "Invalid link", "This link is invalid", "The cancel link is invalid or has expired. Please sign in and cancel from your account settings.");
      }

      const currentScheduledAt = await storage.getDeletionScheduledAt(signed.userId);
      if (currentScheduledAt == null) {
        return renderPage(200, "Already cancelled", "Deletion already cancelled", "Your account deletion has already been cancelled. Your account is safe.");
      }
      if (currentScheduledAt.getTime() !== signed.scheduledAt.getTime()) {
        return renderPage(400, "Link expired", "This link is no longer valid", "This cancel link is no longer valid. Please sign in and cancel from your account settings.");
      }

      const verified = signed;
      await storage.cancelAccountDeletion(verified.userId);

      const [userRow] = await db.select({ email: users.email }).from(users).where(eq(users.id, verified.userId));

      await storage.createAuditLog({
        actorId: verified.userId,
        actorEmail: userRow?.email ?? null,
        action: "account_deletion_cancelled",
        resourceType: "user",
        resourceId: verified.userId,
        ipAddress: req.ip,
        details: { source: "email_one_click" },
      });

      if (userRow?.email) {
        sendAccountDeletionCancelledEmail(userRow.email).catch((err) => {
          console.error("[email] Failed to send deletion-cancelled email:", err);
        });
      }

      return renderPage(200, "Deletion cancelled", "Your account is safe", "We've cancelled the scheduled deletion. Your account and recordings will not be removed.");
    } catch (error) {
      console.error("Error cancelling account deletion via token:", error);
      return renderPage(500, "Something went wrong", "We couldn't cancel right now", "Something went wrong while cancelling. Please sign in and try again from your account settings.");
    }
  });

  app.get("/api/account/deletion-status", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId;
      const deletionScheduledAt = await storage.getDeletionScheduledAt(userId);
      res.json({ deletionScheduledAt: deletionScheduledAt ?? null });
    } catch (error) {
      res.status(500).json({ message: "Failed to get deletion status" });
    }
  });

  return httpServer;
}

interface EnrichmentResult {
  storyDate: Date | null;
  aiTitle: string | null;
  aiSummary: string | null;
  speakerMap: Record<string, string> | null;
  entities: { people?: string[]; places?: string[]; dates?: string[] } | null;
  formattedTranscript: string | null;
}

async function enrichTranscription(transcription: string, label: string): Promise<EnrichmentResult> {
  const result: EnrichmentResult = {
    storyDate: null,
    aiTitle: null,
    aiSummary: null,
    speakerMap: null,
    entities: null,
    formattedTranscript: null,
  };
  const enrichAbort = makeAbortableTimeout(AI_PROCESSING_TIMEOUT_MS, label);
  let enrichResponse;
  try {
    enrichResponse = await openai.chat.completions.create(
      {
        model: "gpt-5-mini",
        messages: [
          {
            role: "system",
            content: `You are an AI assistant that analyzes personal memory recordings. Given a transcript, extract the following and return as JSON:
{
  "date": "YYYY-MM-DD or null",
  "title": "A short, evocative title (max 8 words) capturing the core memory",
  "summary": "1-2 sentence summary of the memory",
  "speakers": ["Speaker 1 label if multi-voice like 'Me', or null for single voice. Label as Speaker 1, Speaker 2, etc. Max 4"],
  "formattedTranscript": "If and only if multiple speakers are detected, reformat the transcript by prepending 'Speaker 1: ' or 'Speaker 2: ' etc. to each speaker's lines. Use newlines between segments. If single speaker, set to null.",
  "entities": {
    "people": ["list of people mentioned by name"],
    "places": ["list of places mentioned"],
    "dates": ["list of specific dates or periods mentioned as strings"]
  }
}

For date: today is ${new Date().toISOString().split('T')[0]}. Extract the story date from context.
For speakers: if the transcript clearly has multiple voices, label them. Otherwise use null for speakers array.
Keep all fields concise.`,
          },
          { role: "user", content: transcription },
        ],
        response_format: { type: "json_object" },
      },
      { signal: enrichAbort.signal }
    );
  } finally {
    enrichAbort.clear();
  }

  const enrichResult = JSON.parse(enrichResponse.choices[0]?.message?.content || "{}");
  if (enrichResult.date) result.storyDate = new Date(enrichResult.date);
  if (enrichResult.title) result.aiTitle = enrichResult.title;
  if (enrichResult.summary) result.aiSummary = enrichResult.summary;
  const activeSpeakers = enrichResult.speakers?.filter(Boolean) ?? [];
  if (activeSpeakers.length > 1) {
    const speakersObj: Record<string, string> = {};
    activeSpeakers.forEach((s: string, i: number) => {
      speakersObj[`Speaker ${i + 1}`] = s;
    });
    result.speakerMap = speakersObj;
    if (enrichResult.formattedTranscript && typeof enrichResult.formattedTranscript === "string") {
      result.formattedTranscript = enrichResult.formattedTranscript;
    }
  }
  if (enrichResult.entities) result.entities = enrichResult.entities;
  return result;
}

async function processRecording(recordingId: number, audioBuffer: Buffer): Promise<void> {
  try {
    validateMediaBuffer(audioBuffer);
    const wavBuffer = await convertWebmToWav(audioBuffer);

    const sttAbort = makeAbortableTimeout(AI_PROCESSING_TIMEOUT_MS, "Audio transcription");
    let transcription: string;
    let transcriptSegments: { id: number; start: number; end: number; text: string }[] | null = null;
    try {
      const result = await speechToTextWithSegments(wavBuffer, "wav", sttAbort.signal);
      transcription = result.text;
      if (result.segments.length > 0) {
        transcriptSegments = result.segments;
      }
    } finally {
      sttAbort.clear();
    }

    await storage.updateRecording(recordingId, {
      transcription,
      transcriptOriginal: transcription,
      ...(transcriptSegments ? { transcriptSegments } : {}),
    });

    let storyDate: Date | null = null;
    let aiTitle: string | null = null;
    let aiSummary: string | null = null;
    let speakerMap: Record<string, string> | null = null;
    let entities: { people?: string[]; places?: string[]; dates?: string[] } | null = null;

    try {
      const enrichAbort = makeAbortableTimeout(AI_PROCESSING_TIMEOUT_MS, "AI enrichment");
      let enrichResponse;
      try {
        enrichResponse = await openai.chat.completions.create(
          {
            model: "gpt-5-mini",
            messages: [
              {
                role: "system",
                content: `You are an AI assistant that analyzes personal memory recordings. Given a transcript, extract the following and return as JSON:
{
  "date": "YYYY-MM-DD or null",
  "title": "A short, evocative title (max 8 words) capturing the core memory",
  "summary": "1-2 sentence summary of the memory",
  "speakers": ["Speaker 1 label if multi-voice like 'Me', or null for single voice. Label as Speaker 1, Speaker 2, etc. Max 4"],
  "formattedTranscript": "If and only if multiple speakers are detected, reformat the transcript by prepending 'Speaker 1: ' or 'Speaker 2: ' etc. to each speaker's lines. Use newlines between segments. If single speaker, set to null.",
  "entities": {
    "people": ["list of people mentioned by name"],
    "places": ["list of places mentioned"],
    "dates": ["list of specific dates or periods mentioned as strings"]
  }
}

For date: today is ${new Date().toISOString().split('T')[0]}. Extract the story date from context.
For speakers: if the transcript clearly has multiple voices, label them. Otherwise use null for speakers array.
Keep all fields concise.`
              },
              { role: "user", content: transcription }
            ],
            response_format: { type: "json_object" }
          },
          { signal: enrichAbort.signal }
        );
      } finally {
        enrichAbort.clear();
      }

      const enrichResult = JSON.parse(enrichResponse.choices[0]?.message?.content || "{}");

      if (enrichResult.date) {
        storyDate = new Date(enrichResult.date);
      }
      if (enrichResult.title) {
        aiTitle = enrichResult.title;
      }
      if (enrichResult.summary) {
        aiSummary = enrichResult.summary;
      }
      const activeSpeakers = enrichResult.speakers?.filter(Boolean) ?? [];
      if (activeSpeakers.length > 1) {
        const speakersObj: Record<string, string> = {};
        activeSpeakers.forEach((s: string, i: number) => {
          speakersObj[`Speaker ${i + 1}`] = s;
        });
        speakerMap = speakersObj;
        if (enrichResult.formattedTranscript && typeof enrichResult.formattedTranscript === "string") {
          transcription = enrichResult.formattedTranscript;
        }
      }
      if (enrichResult.entities) {
        entities = enrichResult.entities;
      }
    } catch (error) {
      console.error("Error enriching recording:", error);
    }

    await storage.updateRecording(recordingId, {
      transcription,
      storyDate: storyDate || new Date(),
      aiTitle,
      aiSummary,
      speakerMap,
      entities,
      processingStatus: "complete"
    });

    const owner = await storage.getRecording(recordingId);
    if (owner) {
      logRecordingAudit({
        actorId: owner.ownerId,
        action: "transcription_completed",
        recordingId,
        details: { mediaType: "audio", transcriptionLength: transcription?.length ?? 0 },
      });
    }
  } catch (error) {
    console.error("Error processing recording:", error);
    await storage.updateRecording(recordingId, {
      processingStatus: "failed"
    });
  }
}

async function processVideoRecording(recordingId: number, videoBuffer: Buffer): Promise<void> {
  try {
    validateMediaBuffer(videoBuffer);
    const wavBuffer = await convertWebmToWav(videoBuffer);

    const sttAbort = makeAbortableTimeout(AI_PROCESSING_TIMEOUT_MS, "Video transcription");
    let transcription: string;
    let transcriptSegments: { id: number; start: number; end: number; text: string }[] | null = null;
    try {
      const result = await speechToTextWithSegments(wavBuffer, "wav", sttAbort.signal);
      transcription = result.text;
      if (result.segments.length > 0) {
        transcriptSegments = result.segments;
      }
    } finally {
      sttAbort.clear();
    }

    await storage.updateRecording(recordingId, {
      transcription,
      transcriptOriginal: transcription,
      ...(transcriptSegments ? { transcriptSegments } : {}),
    });

    let storyDate: Date | null = null;
    let aiTitle: string | null = null;
    let aiSummary: string | null = null;
    let speakerMap: Record<string, string> | null = null;
    let entities: { people?: string[]; places?: string[]; dates?: string[] } | null = null;

    try {
      const enrichAbort = makeAbortableTimeout(AI_PROCESSING_TIMEOUT_MS, "Video AI enrichment");
      let enrichResponse;
      try {
        enrichResponse = await openai.chat.completions.create(
          {
            model: "gpt-5-mini",
            messages: [
              {
                role: "system",
                content: `You are an AI assistant that analyzes personal memory recordings. Given a transcript, extract the following and return as JSON:
{
  "date": "YYYY-MM-DD or null",
  "title": "A short, evocative title (max 8 words) capturing the core memory",
  "summary": "1-2 sentence summary of the memory",
  "speakers": ["Speaker 1 label if multi-voice like 'Me', or null for single voice. Label as Speaker 1, Speaker 2, etc. Max 4"],
  "formattedTranscript": "If and only if multiple speakers are detected, reformat the transcript by prepending 'Speaker 1: ' or 'Speaker 2: ' etc. to each speaker's lines. Use newlines between segments. If single speaker, set to null.",
  "entities": {
    "people": ["list of people mentioned by name"],
    "places": ["list of places mentioned"],
    "dates": ["list of specific dates or periods mentioned as strings"]
  }
}

For date: today is ${new Date().toISOString().split('T')[0]}. Extract the story date from context.
For speakers: if the transcript clearly has multiple voices, label them. Otherwise use null for speakers array.
Keep all fields concise.`
              },
              { role: "user", content: transcription }
            ],
            response_format: { type: "json_object" }
          },
          { signal: enrichAbort.signal }
        );
      } finally {
        enrichAbort.clear();
      }

      const enrichResult = JSON.parse(enrichResponse.choices[0]?.message?.content || "{}");

      if (enrichResult.date) storyDate = new Date(enrichResult.date);
      if (enrichResult.title) aiTitle = enrichResult.title;
      if (enrichResult.summary) aiSummary = enrichResult.summary;
      const activeVideoSpeakers = enrichResult.speakers?.filter(Boolean) ?? [];
      if (activeVideoSpeakers.length > 1) {
        const speakersObj: Record<string, string> = {};
        activeVideoSpeakers.forEach((s: string, i: number) => {
          speakersObj[`Speaker ${i + 1}`] = s;
        });
        speakerMap = speakersObj;
        if (enrichResult.formattedTranscript && typeof enrichResult.formattedTranscript === "string") {
          transcription = enrichResult.formattedTranscript;
        }
      }
      if (enrichResult.entities) entities = enrichResult.entities;
    } catch (error) {
      console.error("Error enriching video recording:", error);
    }

    await storage.updateRecording(recordingId, {
      transcription,
      storyDate: storyDate || new Date(),
      aiTitle,
      aiSummary,
      speakerMap,
      entities,
      processingStatus: "complete"
    });

    const videoOwner = await storage.getRecording(recordingId);
    if (videoOwner) {
      logRecordingAudit({
        actorId: videoOwner.ownerId,
        action: "transcription_completed",
        recordingId,
        details: { mediaType: "video", transcriptionLength: transcription?.length ?? 0 },
      });
    }
  } catch (error) {
    console.error("Error processing video recording:", error);
    await storage.updateRecording(recordingId, {
      processingStatus: "failed"
    });
  }
}
