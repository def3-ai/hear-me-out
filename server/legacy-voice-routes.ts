import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import type { PoolClient } from "pg";
import rateLimit from "express-rate-limit";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, pool } from "./db";
import { storage } from "./storage";
import { searchMemoryTranscripts } from "./memory-search";
import { users } from "@shared/models/auth";
import {
  auditLog,
  legacyVoiceActivationRequests,
  legacyVoiceContacts,
  legacyVoiceConversations,
  legacyVoiceMessages,
  legacyVoiceProfiles,
  legacyVoiceSelections,
  recordings,
} from "@shared/schema";
import { isAuthenticated, isSuperAdmin } from "./replit_integrations/auth";
import { convertWebmToWav, speechToText } from "./replit_integrations/audio/client";
import { readRecordingMedia } from "./recording-media";
import {
  createLegacyVoiceConsent,
  createLegacyVoiceActivationRequest,
  addLegacyVoiceContact,
  claimLegacyVoiceContact,
  createPendingLegacyVoiceSubscription,
  decideLegacyVoiceActivationRequest,
  findLegacyVoiceContactForUser,
  findApprovedLegacyVoiceContactForUser,
  getActiveLegacyVoiceContactSubscription,
  getLatestLegacyVoiceConsent,
  getLatestLegacyVoiceConsentForOwner,
  getLegacyVoiceActivationRequest,
  getLatestLegacyVoiceActivationForContact,
  getLegacyVoiceProfile,
  getLegacyVoiceProfileByOwner,
  getLegacyVoiceRecordingForOwner,
  getLegacyVoiceSubscription,
  getOrCreateLegacyVoiceConversation,
  getOrCreateLegacyVoiceProfile,
  listCurrentLegacyVoiceSelections,
  listLegacyVoiceCollections,
  listLegacyVoiceContacts,
  listLegacyVoiceMessages,
  listLegacyVoiceProfilesForContact,
  listLegacyVoiceRecordings,
  listLegacyVoiceSubscriptionsForProfile,
  listLegacyVoiceUsage,
  listFailedLegacyVoiceNotifications,
  listLegacyVoiceProofCleanupQueue,
  listPendingLegacyVoiceActivationRequests,
  listLegacyVoiceBillingIssues,
  resolveLegacyVoiceBillingIssue,
  addLegacyVoiceUserMessage,
  createLegacyVoiceBillableAnswer,
  countLegacyVoiceMessagesSince,
  getLegacyVoiceSystemConfig,
  getLegacyVoiceContact,
  removeLegacyVoiceContact,
  replaceLegacyVoiceSelections,
  setActivationNotificationStatus,
  setLegacyVoiceSystemConfig,
  updateLegacyVoiceProfile,
  clearActivationProof,
} from "./legacy-voice-storage";
import {
  estimateLegacyVoiceChargeCents,
  findVerbatimLegacyVoiceExcerpts,
  isDisallowedLegacyVoiceSpeechCommand,
  getTranscriptForSpeakerReview,
  isLegacyVoiceCaptchaFresh,
  LEGACY_VOICE_AUDIO_TARGET_SECONDS,
  LEGACY_VOICE_CAPTCHA_WINDOW_MS,
  LEGACY_VOICE_MONTHLY_PRICE_CENTS,
  LEGACY_VOICE_NO_MATCH_TEXT,
  makeLegacyVoiceConsentStatement,
  normalizeLegacyVoiceEmail,
  parseLegacyVoiceRateCents,
  sha256Text,
  type LegacyVoiceMemory,
} from "./legacy-voice-domain";
import { deleteLegacyVoiceObject, isAllowedLegacyAudioType, storeLegacyVoiceObject, validateLegacyProofFile } from "./legacy-voice-media";
import { ElevenLabsLegacyVoiceProvider, LegacyVoiceProviderUnavailableError, type LegacyVoiceSample } from "./legacy-voice-provider";
import {
  sendLegacyVoiceActivationDecision,
  sendLegacyVoiceContactInvite,
  getCanonicalAppUrl,
} from "./lib/email";
import { getLegacyVoiceBasePriceId, getLegacyVoiceStripePrices } from "./stripe-products";
import { getUncachableStripeClient, isStripeReady, STRIPE_NOT_READY_MESSAGE } from "./stripeClient";
import { confirmLegacyVoiceMeterUsage } from "./legacy-voice-billing";

const provider = new ElevenLabsLegacyVoiceProvider();
const LEGACY_VOICE_RATE_KEY = "legacy_voice_rate_cents_per_minute";
const CONSENT_STATEMENT_VERSION = "legacy-voice-consent-v1";
const MAX_CONSENT_BYTES = 10 * 1024 * 1024;
const MAX_QUESTION_AUDIO_BYTES = 12 * 1024 * 1024;
const MAX_PROOF_BYTES = 10 * 1024 * 1024;
const MAX_QUESTION_CHARS = 800;
const MAX_RECORDED_SAMPLE_BYTES = 50 * 1024 * 1024;

const speakerCheckoutLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req: Request) => `legacy-voice-checkout:${(req as any).userId ?? req.ip}`,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, keyGeneratorIpFallback: false },
});

const conversationLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: (req: Request) => `legacy-voice-conversation:${(req as any).userId ?? req.ip}`,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, keyGeneratorIpFallback: false },
});

function currentUserId(req: Request): string {
  return String((req as any).userId ?? "");
}

function currentUser(req: Request): any {
  return (req as any).userRecord;
}

function getDisplayName(user: any): string {
  return [user?.firstName, user?.lastName].filter((value: unknown) => typeof value === "string" && value.trim()).join(" ");
}

function audit(req: Request, action: string, resourceType: string, resourceId: string, details: Record<string, unknown>) {
  const user = currentUser(req);
  return db.insert(auditLog).values({
    actorId: currentUserId(req),
    actorEmail: user?.email ?? null,
    action,
    resourceType,
    resourceId,
    details,
    ipAddress: req.ip,
  });
}

function parseBase64(value: unknown, maxBytes: number): Buffer | null {
  if (typeof value !== "string" || value.length === 0 || value.length > Math.ceil(maxBytes * 4 / 3) + 8) return null;
  const raw = value.replace(/^data:[^;]+;base64,/, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(raw) || raw.length % 4 === 1) return null;
  const bytes = Buffer.from(raw, "base64");
  return bytes.length > 0 && bytes.length <= maxBytes ? bytes : null;
}

function safeDate(value: Date | null | undefined): string | null {
  return value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : null;
}

function activeSubscription(subscription: Awaited<ReturnType<typeof getLegacyVoiceSubscription>>): boolean {
  return !!subscription &&
    subscription.status === "active" &&
    !!subscription.stripeSubscriptionId &&
    !!subscription.currentPeriodEnd &&
    subscription.currentPeriodEnd.getTime() > Date.now();
}

function routeError(res: Response, error: unknown, fallback: string) {
  if (error instanceof LegacyVoiceProviderUnavailableError) {
    return res.status(503).json({ message: "Legacy Voice setup is unavailable until the voice provider is connected." });
  }
  const message = error instanceof Error ? error.message : "";
  if (/Only the account owner|recordings can be selected|locked|consent is unavailable|activation request is already|not available for this contact|selected recording must|no more than|transcript to review|measured duration|playable audio/i.test(message)) {
    return res.status(400).json({ message });
  }
  console.error(`[legacy-voice] ${fallback}:`, error);
  return res.status(500).json({ message: fallback });
}

async function getSpeakerName(ownerId: string): Promise<string> {
  const [user] = await db.select({ firstName: users.firstName, lastName: users.lastName })
    .from(users).where(eq(users.id, ownerId)).limit(1);
  return [user?.firstName, user?.lastName].filter(Boolean).join(" ") || "HearMeOut! member";
}

async function loadApprovedSample(recordingId: number, mediaType: "audio" | "video"): Promise<Buffer> {
  const kind = mediaType === "video" ? "video" : "audio";
  let media = await storage.getRecordingMediaInfo(recordingId, kind);
  if (!media.reference && !media.legacyData) {
    media = await storage.getRecordingMediaInfo(recordingId, kind === "video" ? "audio" : "video");
  }
  let input: Buffer | null = null;
  if (media.reference) input = await readRecordingMedia(media.reference);
  else if (media.legacyData) input = Buffer.from(media.legacyData, "base64");
  if (!input?.length || input.length > MAX_RECORDED_SAMPLE_BYTES) {
    throw new Error("A selected recording is unavailable or too large for voice training");
  }
  const wav = await convertWebmToWav(input);
  if (!wav.length || wav.length > MAX_RECORDED_SAMPLE_BYTES) {
    throw new Error("A selected recording could not be prepared for voice training");
  }
  return wav;
}

function activePeriod(subscription: NonNullable<Awaited<ReturnType<typeof getLegacyVoiceSubscription>>>) {
  if (!subscription.currentPeriodStart || !subscription.currentPeriodEnd) return null;
  return { start: subscription.currentPeriodStart, end: subscription.currentPeriodEnd };
}

export function registerLegacyVoiceRoutes(app: Express): void {
  // Serialize lifecycle changes across instances, including provider calls.
  // A separate namespace avoids the storage transactions' own advisory locks.
  app.use(["/api/legacy-voice", "/api/admin/legacy-voice"], isAuthenticated, async (req: Request, res: Response, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "GET" && req.path !== "/status") return next();
    if (!["POST", "PUT", "PATCH", "DELETE", "GET"].includes(req.method)) return next();
    let connection: PoolClient | undefined;
    try {
      const explicitProfileId = /^\/profiles\/(\d+)(?:\/|$)/.exec(req.path)?.[1] ??
        (req.path === "/checkout" ? req.body?.profileId : undefined);
      const activationId = /^\/activation-requests\/(\d+)(?:\/|$)/.exec(req.path)?.[1];
      let profileId: number | undefined;
      if (explicitProfileId !== undefined) {
        profileId = Number(explicitProfileId);
      } else if (activationId) {
        profileId = (await getLegacyVoiceActivationRequest(Number(activationId)))?.profileId;
      } else if (!req.baseUrl.includes("/admin/") && req.path !== "/claim") {
        profileId = (await getOrCreateLegacyVoiceProfile(currentUserId(req))).id;
      }
      if (!profileId || !Number.isSafeInteger(profileId)) return next();
      connection = await pool.connect();
      const result = await connection.query("SELECT pg_try_advisory_lock(27019, $1) AS locked", [profileId]);
      if (!result.rows[0]?.locked) {
        connection.release();
        return res.status(409).json({ message: "Another Legacy Voice change is finishing. Please try again shortly." });
      }
      const held = connection;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        void held.query("SELECT pg_advisory_unlock(27019, $1)", [profileId])
          .then(() => held.release(), () => held.release(true));
      };
      res.once("finish", release);
      // A disconnected browser must not unlock an in-flight provider change.
      // Handlers always finish with end/json, even if their socket has closed.
      const originalEnd = res.end.bind(res);
      res.end = ((...args: any[]) => {
        try { return (originalEnd as any)(...args); }
        finally { release(); }
      }) as typeof res.end;
      next();
    } catch (error) {
      connection?.release(true);
      routeError(res, error, "Legacy Voice changes are temporarily unavailable");
    }
  });

  app.get("/api/legacy-voice/me", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = currentUserId(req);
      const user = currentUser(req);
      const profile = await getOrCreateLegacyVoiceProfile(userId);
      const [consent, recordingsForOwner, collectionsForOwner, contacts, selections, speakerSubscription, rateValue] =
        await Promise.all([
          getLatestLegacyVoiceConsent(profile.id),
          listLegacyVoiceRecordings(userId),
          listLegacyVoiceCollections(userId),
          listLegacyVoiceContacts(profile.id),
          listCurrentLegacyVoiceSelections(profile.id),
          getLegacyVoiceSubscription(profile.id, userId, "speaker"),
          getLegacyVoiceSystemConfig(LEGACY_VOICE_RATE_KEY),
        ]);
      const recordingById = new Map(recordingsForOwner.map(recording => [recording.id, recording]));
      const approved = new Map(selections
        .filter(item => {
          const recording = recordingById.get(item.recordingId);
          return !!recording && item.transcriptSha256 === sha256Text(getTranscriptForSpeakerReview(recording));
        })
        .map(item => [item.recordingId, item]));
      const selectedSeconds = [...approved.values()].reduce((sum, item) => sum + item.audioSeconds, 0);
      res.setHeader("Cache-Control", "private, no-store");
      res.json({
        profile: {
          id: profile.id,
          status: profile.status,
          providerStatus: profile.providerStatus,
          createdAt: profile.createdAt,
          updatedAt: profile.updatedAt,
        },
        displayName: getDisplayName(user),
        consentStatement: makeLegacyVoiceConsentStatement(getDisplayName(user)),
        consent: consent ? {
          statementText: consent.statementText,
          statementVersion: consent.statementVersion,
          consentedAt: consent.consentedAt,
        } : null,
        speakerSubscription: speakerSubscription ? {
          status: speakerSubscription.status,
          active: activeSubscription(speakerSubscription),
          currentPeriodEnd: safeDate(speakerSubscription.currentPeriodEnd),
        } : null,
        providerConfigured: Boolean(process.env.ELEVENLABS_API_KEY),
        stripeReady: isStripeReady(),
        collections: collectionsForOwner,
        recordings: recordingsForOwner.map(recording => ({
          id: recording.id,
          title: recording.title || "Untitled recording",
          mediaType: recording.mediaType,
          durationSeconds: recording.duration ?? 0,
          hasAudio: recording.hasAudio,
          transcript: getTranscriptForSpeakerReview(recording),
          transcriptSha256: sha256Text(getTranscriptForSpeakerReview(recording)),
          transcriptApproved: approved.get(recording.id)?.transcriptSha256 === sha256Text(getTranscriptForSpeakerReview(recording)),
          selected: approved.get(recording.id)?.transcriptSha256 === sha256Text(getTranscriptForSpeakerReview(recording)),
          storyDate: safeDate(recording.storyDate),
        })),
        contacts: contacts.filter(contact => contact.status !== "revoked").map(contact => ({
          id: contact.id,
          email: contact.email,
          status: contact.status,
          createdAt: contact.createdAt,
        })),
        selectedAudioSeconds: selectedSeconds,
        audioTargetSeconds: LEGACY_VOICE_AUDIO_TARGET_SECONDS,
        audioProgress: Math.min(100, Math.floor(selectedSeconds / LEGACY_VOICE_AUDIO_TARGET_SECONDS * 100)),
        usageRateCentsPerMinute: parseLegacyVoiceRateCents(rateValue),
        monthlyPriceCents: LEGACY_VOICE_MONTHLY_PRICE_CENTS,
      });
    } catch (error) {
      routeError(res, error, "Could not load Legacy Voice setup");
    }
  });

  app.post("/api/legacy-voice/consent", isAuthenticated, async (req: Request, res: Response) => {
    let objectKey: string | undefined;
    let consentSaved = false;
    try {
      const userId = currentUserId(req);
      const profile = await getOrCreateLegacyVoiceProfile(userId);
      const statementText = makeLegacyVoiceConsentStatement(getDisplayName(currentUser(req)));
      if (req.body?.statementText !== statementText) {
        return res.status(400).json({ message: "The consent statement must match the text shown on screen." });
      }
      const contentType = String(req.body?.contentType ?? "").split(";")[0].trim().toLowerCase();
      const bytes = parseBase64(req.body?.audioBase64, MAX_CONSENT_BYTES);
      if (!bytes || !isAllowedLegacyAudioType(contentType)) {
        return res.status(400).json({ message: "Record and upload the consent statement in a supported audio format." });
      }
      const stored = await storeLegacyVoiceObject("consent", profile.id, bytes, contentType);
      objectKey = stored.objectKey;
      await createLegacyVoiceConsent({
        profileId: profile.id,
        ownerId: userId,
        statementText,
        statementVersion: CONSENT_STATEMENT_VERSION,
        recordingObjectKey: stored.objectKey,
        recordingContentType: stored.contentType,
        recordingSha256: stored.sha256,
      });
      consentSaved = true;
      await audit(req, "legacy_voice_consent_recorded", "legacy_voice_profile", String(profile.id), {
        statementVersion: CONSENT_STATEMENT_VERSION,
        audioSha256: stored.sha256,
      });
      res.status(201).json({ saved: true, consentedAt: new Date().toISOString() });
    } catch (error) {
      if (objectKey && !consentSaved) await deleteLegacyVoiceObject(objectKey).catch(() => {});
      routeError(res, error, "Could not save the consent recording");
    }
  });

  app.put("/api/legacy-voice/selections", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const parsed = z.object({
        approvals: z.array(z.object({
          recordingId: z.number().int().positive(),
          transcriptSha256: z.string().regex(/^[a-f0-9]{64}$/),
        })).max(500),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Choose valid recordings." });
      const userId = currentUserId(req);
      const profile = await getOrCreateLegacyVoiceProfile(userId);
      const saved = await replaceLegacyVoiceSelections(profile, userId, parsed.data.approvals);
      const totalSeconds = saved.reduce((sum, item) => sum + item.audioSeconds, 0);
      await audit(req, "legacy_voice_recordings_selected", "legacy_voice_profile", String(profile.id), {
        selectedCount: saved.length,
        totalAudioSeconds: totalSeconds,
      });
      res.json({
        saved: true,
        selectedAudioSeconds: totalSeconds,
        audioTargetSeconds: LEGACY_VOICE_AUDIO_TARGET_SECONDS,
        audioProgress: Math.min(100, Math.floor(totalSeconds / LEGACY_VOICE_AUDIO_TARGET_SECONDS * 100)),
      });
    } catch (error) {
      routeError(res, error, "Could not update selected recordings");
    }
  });

  app.post("/api/legacy-voice/contacts", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const parsed = z.object({ email: z.string().trim().email().max(254) }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Enter a valid contact email." });
      const userId = currentUserId(req);
      const profile = await getOrCreateLegacyVoiceProfile(userId);
      if (["memorial", "deleted", "deleting"].includes(profile.status)) {
        return res.status(409).json({ message: "Legacy Voice contacts are locked for this account." });
      }
      const email = normalizeLegacyVoiceEmail(parsed.data.email);
      if (email === normalizeLegacyVoiceEmail(String(currentUser(req)?.email ?? ""))) {
        return res.status(400).json({ message: "Choose a different email for your legacy contact." });
      }
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const contact = await addLegacyVoiceContact(
        profile.id,
        email,
        createHash("sha256").update(token).digest("hex"),
        expiresAt,
      );
      const claimUrl = new URL("/legacy-voice/claim", getCanonicalAppUrl());
      claimUrl.searchParams.set("token", token);
      const sent = await sendLegacyVoiceContactInvite(email, getDisplayName(currentUser(req)), claimUrl.toString());
      await audit(req, "legacy_voice_contact_invited", "legacy_voice_contact", String(contact.id), {
        invitationEmailSent: sent,
      });
      res.status(201).json({
        id: contact.id,
        email: contact.email,
        status: contact.status,
        invitationSent: sent,
        message: sent ? "Invitation sent." : "Contact saved, but the invitation email could not be sent. Retry the invitation from this screen.",
      });
    } catch (error) {
      routeError(res, error, "Could not add the legacy contact");
    }
  });

  app.post("/api/legacy-voice/contacts/:id/resend", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid contact." });
      const profile = await getLegacyVoiceProfileByOwner(currentUserId(req));
      const contact = await getLegacyVoiceContact(id);
      if (!profile || !contact || contact.profileId !== profile.id) return res.status(404).json({ message: "Contact not found." });
      if (["memorial", "deleted", "deleting"].includes(profile.status)) {
        return res.status(409).json({ message: "Contacts are locked for this account." });
      }
      if (contact.status !== "invited") return res.status(409).json({ message: "This invitation is no longer pending." });
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      await addLegacyVoiceContact(profile.id, contact.email, createHash("sha256").update(token).digest("hex"), expiresAt);
      const claimUrl = new URL("/legacy-voice/claim", getCanonicalAppUrl());
      claimUrl.searchParams.set("token", token);
      const sent = await sendLegacyVoiceContactInvite(contact.email, getDisplayName(currentUser(req)), claimUrl.toString());
      await audit(req, "legacy_voice_contact_invitation_resent", "legacy_voice_contact", String(id), { invitationEmailSent: sent });
      res.json({ sent });
    } catch (error) {
      routeError(res, error, "Could not resend the invitation");
    }
  });

  app.delete("/api/legacy-voice/contacts/:id", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const profile = await getLegacyVoiceProfileByOwner(currentUserId(req));
      const contact = await getLegacyVoiceContact(id);
      if (!profile || !contact || contact.profileId !== profile.id) return res.status(404).json({ message: "Contact not found." });
      const subscription = await getLegacyVoiceSubscription(profile.id, contact.claimedUserId ?? "", "contact");
      if (subscription?.stripeSubscriptionId && subscription.status === "active") {
        if (!isStripeReady()) return res.status(503).json({ message: STRIPE_NOT_READY_MESSAGE });
        const stripe = await getUncachableStripeClient();
        await stripe.subscriptions.update(subscription.stripeSubscriptionId, { cancel_at_period_end: true });
      }
      const pendingProofs = await db.select({ proofObjectKey: legacyVoiceActivationRequests.proofObjectKey })
        .from(legacyVoiceActivationRequests)
        .where(and(
          eq(legacyVoiceActivationRequests.contactId, id),
          eq(legacyVoiceActivationRequests.status, "pending"),
        ));
      for (const proof of pendingProofs) {
        if (proof.proofObjectKey) await deleteLegacyVoiceObject(proof.proofObjectKey);
      }
      const deleted = await removeLegacyVoiceContact(profile.id, id);
      if (!deleted) return res.status(404).json({ message: "Contact not found." });
      await audit(req, "legacy_voice_contact_removed", "legacy_voice_contact", String(id), {});
      res.json({ removed: true });
    } catch (error) {
      routeError(res, error, "Could not remove the contact");
    }
  });

  app.post("/api/legacy-voice/claim", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const parsed = z.object({ token: z.string().min(20).max(128) }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid invitation." });
      const email = String(currentUser(req)?.email ?? "");
      if (!email) return res.status(403).json({ message: "Your account needs a verified email address to accept this invitation." });
      const contact = await claimLegacyVoiceContact(
        createHash("sha256").update(parsed.data.token).digest("hex"),
        currentUserId(req),
        email,
      );
      if (!contact) return res.status(404).json({ message: "This invitation is invalid, expired, or belongs to another email." });
      await audit(req, "legacy_voice_contact_claimed", "legacy_voice_contact", String(contact.id), {});
      res.json({ claimed: true });
    } catch (error) {
      routeError(res, error, "Could not accept the invitation");
    }
  });

  app.post("/api/legacy-voice/training", isAuthenticated, async (req: Request, res: Response) => {
    let createdVoiceId: string | null = null;
    const userId = currentUserId(req);
    try {
      if (!process.env.ELEVENLABS_API_KEY) {
        return res.status(503).json({ message: "Connect the voice provider before starting Legacy Voice setup." });
      }
      const profile = await getOrCreateLegacyVoiceProfile(userId);
      if (["memorial", "deleted", "deleting"].includes(profile.status)) {
        return res.status(409).json({ message: "This Legacy Voice cannot be changed." });
      }
      const consent = await getLatestLegacyVoiceConsent(profile.id);
      if (!consent) return res.status(409).json({ message: "Record and save your spoken consent first." });
      const subscription = await getLegacyVoiceSubscription(profile.id, userId, "speaker");
      if (!activeSubscription(subscription)) {
        return res.status(402).json({ message: "An active Legacy Voice setup subscription is required." });
      }
      const contacts = await listLegacyVoiceContacts(profile.id);
      if (!contacts.some(contact => contact.status !== "revoked")) return res.status(409).json({ message: "Add at least one legacy contact before setup." });
      const selections = await listCurrentLegacyVoiceSelections(profile.id);
      const totalSeconds = selections.reduce((sum, item) => sum + item.audioSeconds, 0);
      if (totalSeconds <= 0) {
        return res.status(409).json({
          message: "Select clean audio from your own approved recordings before starting voice training. Thirty minutes is recommended; the provider may require more.",
          selectedAudioSeconds: totalSeconds,
          requiredSeconds: LEGACY_VOICE_AUDIO_TARGET_SECONDS,
        });
      }
      const selected = await listLegacyVoiceRecordings(userId);
      const selectedById = new Map(selected.map(recording => [recording.id, recording]));
      const samples: LegacyVoiceSample[] = [];
      if (profile.providerVoiceId) await provider.deleteVoice(profile.providerVoiceId);
      createdVoiceId = await provider.createProfessionalVoice(`Legacy Voice ${profile.id}`, "en");
      await updateLegacyVoiceProfile(profile.id, {
        providerVoiceId: createdVoiceId,
        providerStatus: "uploading_samples",
        status: "setup",
      });
      for (let i = 0; i < selections.length; i += 3) {
        const batch: LegacyVoiceSample[] = [];
        for (const selection of selections.slice(i, i + 3)) {
          const recording = selectedById.get(selection.recordingId);
          if (!recording || selection.transcriptSha256 !== sha256Text(selection.transcriptSnapshot)) {
            throw new Error("A selected recording changed and needs speaker review again");
          }
          batch.push({
            bytes: await loadApprovedSample(selection.recordingId, recording.mediaType),
            fileName: `legacy-voice-${selection.recordingId}.wav`,
            contentType: "audio/wav",
          });
        }
        await provider.addSamples(createdVoiceId, batch);
        samples.push(...batch);
      }
      // Release converted audio buffers immediately after provider upload.
      for (const sample of samples) sample.bytes.fill(0);
      await updateLegacyVoiceProfile(profile.id, { providerStatus: "awaiting_verification" });
      await audit(req, "legacy_voice_samples_uploaded", "legacy_voice_profile", String(profile.id), {
        selectedCount: selections.length,
        totalAudioSeconds: totalSeconds,
      });
      res.json({ uploaded: selections.length, selectedAudioSeconds: totalSeconds, providerStatus: "awaiting_verification" });
    } catch (error) {
      if (createdVoiceId) {
        let cleaned = false;
        try {
          await provider.deleteVoice(createdVoiceId);
          cleaned = true;
        } catch (cleanupError) {
          console.error("[legacy-voice] Provider cleanup needs retry:", cleanupError);
        }
        const profile = await getLegacyVoiceProfileByOwner(userId);
        if (profile) await updateLegacyVoiceProfile(profile.id, {
          providerVoiceId: cleaned ? null : createdVoiceId,
          providerStatus: cleaned ? "setup_failed" : "cleanup_required",
          status: "setup",
        }).catch(() => {});
      }
      routeError(res, error, "Could not prepare the voice training samples");
    }
  });

  app.get("/api/legacy-voice/captcha", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const profile = await getLegacyVoiceProfileByOwner(currentUserId(req));
      if (!profile?.providerVoiceId || profile.providerStatus !== "awaiting_verification") {
        return res.status(409).json({ message: "Prepare approved recordings before verifying your voice." });
      }
      const challenge = await provider.getCaptcha(profile.providerVoiceId);
      const issuedAt = new Date();
      await updateLegacyVoiceProfile(profile.id, { captchaIssuedAt: issuedAt });
      res.setHeader("Cache-Control", "no-store");
      res.json({
        challengeDataUrl: challenge.dataUrl,
        challengeContentType: challenge.contentType,
        issuedAt: issuedAt.toISOString(),
        timeLimitSeconds: LEGACY_VOICE_CAPTCHA_WINDOW_MS / 1000,
        instruction: "Read the provider’s on-screen phrase aloud in your own voice before the timer ends.",
      });
    } catch (error) {
      routeError(res, error, "Could not load the voice verification challenge");
    }
  });

  app.post("/api/legacy-voice/captcha", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const profile = await getLegacyVoiceProfileByOwner(currentUserId(req));
      if (!profile?.providerVoiceId || profile.providerStatus !== "awaiting_verification") {
        return res.status(409).json({ message: "Voice verification is not ready." });
      }
      if (!isLegacyVoiceCaptchaFresh(profile.captchaIssuedAt)) {
        return res.status(410).json({ message: "The verification phrase expired. Request a new phrase and try again." });
      }
      const contentType = String(req.body?.contentType ?? "").split(";")[0].trim().toLowerCase();
      const audio = parseBase64(req.body?.audioBase64, MAX_QUESTION_AUDIO_BYTES);
      if (!audio || !isAllowedLegacyAudioType(contentType)) {
        return res.status(400).json({ message: "Record the phrase in a supported audio format." });
      }
      const wav = await convertWebmToWav(audio);
      const verified = await provider.verifyCaptcha(profile.providerVoiceId, wav);
      await updateLegacyVoiceProfile(profile.id, {
        captchaIssuedAt: null,
        providerStatus: verified ? "training" : "awaiting_verification",
      });
      if (!verified) {
        await audit(req, "legacy_voice_verification_failed", "legacy_voice_profile", String(profile.id), {});
        return res.status(422).json({ message: "The voice check could not confirm the match. Request a new phrase and try again." });
      }
      await provider.startTraining(profile.providerVoiceId);
      await audit(req, "legacy_voice_verification_passed", "legacy_voice_profile", String(profile.id), {});
      await audit(req, "legacy_voice_training_started", "legacy_voice_profile", String(profile.id), {});
      res.json({ verified: true, providerStatus: "training" });
    } catch (error) {
      routeError(res, error, "Could not verify the spoken phrase");
    }
  });

  app.get("/api/legacy-voice/status", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const profile = await getLegacyVoiceProfileByOwner(currentUserId(req));
      if (!profile) return res.status(404).json({ message: "Legacy Voice setup was not found." });
      if (["memorial", "deleted", "deleting"].includes(profile.status)) {
        return res.json({ status: profile.status, providerStatus: profile.providerStatus });
      }
      if (!["training", "queued", "fine_tuning", "delayed", "ready"].includes(profile.providerStatus)) {
        return res.json({ status: profile.status, providerStatus: profile.providerStatus });
      }
      if (!profile.providerVoiceId) return res.json({ status: profile.status, providerStatus: profile.providerStatus });
      const providerStatus = await provider.getTrainingState(profile.providerVoiceId);
      const ready = providerStatus === "succeeded";
      const failed = providerStatus === "failed";
      const nextStatus = ready && profile.status !== "paused" ? "ready" : profile.status;
      await updateLegacyVoiceProfile(profile.id, {
        providerStatus: ready ? "ready" : failed ? "training_failed" : providerStatus,
        status: nextStatus,
      });
      if (ready && profile.providerStatus !== "ready") {
        await audit(req, "legacy_voice_training_completed", "legacy_voice_profile", String(profile.id), {});
      } else if (failed && profile.providerStatus !== "training_failed") {
        await audit(req, "legacy_voice_training_failed", "legacy_voice_profile", String(profile.id), {});
      }
      res.json({ status: nextStatus, providerStatus: ready ? "ready" : providerStatus });
    } catch (error) {
      routeError(res, error, "Could not check voice training status");
    }
  });

  app.patch("/api/legacy-voice/profile", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const parsed = z.object({ action: z.enum(["pause", "resume"]) }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Choose pause or resume." });
      const userId = currentUserId(req);
      const profile = await getLegacyVoiceProfileByOwner(userId);
      if (!profile) return res.status(404).json({ message: "Legacy Voice setup was not found." });
      if (["memorial", "deleted", "deleting"].includes(profile.status)) {
        return res.status(409).json({ message: "A memorial Legacy Voice cannot be changed." });
      }
      if (parsed.data.action === "resume") {
        const subscription = await getLegacyVoiceSubscription(profile.id, userId, "speaker");
        if (!activeSubscription(subscription) || profile.providerStatus !== "ready") {
          return res.status(409).json({ message: "An active setup subscription and completed voice training are required to resume." });
        }
      }
      const updated = await updateLegacyVoiceProfile(profile.id, {
        status: parsed.data.action === "pause" ? "paused" : "ready",
      });
      await audit(req, `legacy_voice_${parsed.data.action}d`, "legacy_voice_profile", String(profile.id), {});
      res.json({ status: updated?.status });
    } catch (error) {
      routeError(res, error, "Could not update Legacy Voice status");
    }
  });

  app.post("/api/legacy-voice/checkout", isAuthenticated, speakerCheckoutLimit, async (req: Request, res: Response) => {
    try {
      const parsed = z.object({
        profileId: z.number().int().positive(),
        payerRole: z.enum(["speaker", "contact"]),
        expectedRateCentsPerMinute: z.number().int().positive().optional(),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid Legacy Voice checkout." });
      if (!isStripeReady()) return res.status(503).json({ message: STRIPE_NOT_READY_MESSAGE });
      const userId = currentUserId(req);
      const profile = await getLegacyVoiceProfile(parsed.data.profileId);
      if (!profile) return res.status(404).json({ message: "Legacy Voice profile not found." });
      const previousSubscription = await getLegacyVoiceSubscription(profile.id, userId, parsed.data.payerRole);
      let contactId: number | null = null;
      let basePriceId: string;
      let meterPriceId: string | null = null;
      let rate: number | null = null;
      if (parsed.data.payerRole === "speaker") {
        if (profile.ownerId !== userId || ["memorial", "deleted", "deleting"].includes(profile.status)) {
          return res.status(403).json({ message: "Only the living account owner can subscribe to setup Legacy Voice." });
        }
        const existing = await getLegacyVoiceSubscription(profile.id, userId, "speaker");
        if (existing && ["active", "past_due", "trialing", "incomplete"].includes(existing.status)) {
          return res.status(409).json({ message: "A Legacy Voice setup subscription already exists for this account." });
        }
        basePriceId = await getLegacyVoiceBasePriceId();
      } else {
        if (profile.status !== "memorial") return res.status(409).json({ message: "Legacy Voice conversations are not activated." });
        const contact = await findApprovedLegacyVoiceContactForUser(profile.id, userId);
        if (!contact) return res.status(403).json({ message: "This account is not a named legacy contact." });
        const existing = await getLegacyVoiceSubscription(profile.id, userId, "contact");
        if (existing && ["active", "past_due", "trialing", "incomplete"].includes(existing.status)) {
          return res.status(409).json({ message: "A Legacy Voice contact subscription already exists for this account." });
        }
        contactId = contact.id;
        if ((await listLegacyVoiceBillingIssues(contact.id)).length) {
          return res.status(409).json({ message: "Resolve pending usage confirmation before starting another subscription." });
        }
        rate = parseLegacyVoiceRateCents(await getLegacyVoiceSystemConfig(LEGACY_VOICE_RATE_KEY));
        if (rate === null) return res.status(409).json({ message: "Legacy Voice metered usage is not configured yet." });
        if (parsed.data.expectedRateCentsPerMinute !== rate) {
          return res.status(409).json({ message: "The usage rate changed or has not been reviewed. Refresh and review the per-minute price before subscribing." });
        }
        const prices = await getLegacyVoiceStripePrices(rate);
        basePriceId = prices.basePriceId;
        meterPriceId = prices.meterPriceId;
      }
      const stripe = await getUncachableStripeClient();
      const user = currentUser(req);
      if (previousSubscription?.status === "pending" && previousSubscription.checkoutSessionId) {
        const previousCheckout = await stripe.checkout.sessions.retrieve(previousSubscription.checkoutSessionId);
        if (previousCheckout.status === "open" && previousCheckout.url) {
          if (parsed.data.payerRole === "speaker" || previousSubscription.usageRateCentsPerMinute === rate) {
            return res.json({ url: previousCheckout.url });
          }
          // Do not send someone to an older checkout with a different price
          // than the explicit quote they just reviewed.
          await stripe.checkout.sessions.expire(previousCheckout.id);
        }
        if (previousCheckout.status === "complete") {
          return res.status(409).json({ message: "Your payment is being confirmed. Please refresh shortly instead of paying again." });
        }
      }
      const origin = getCanonicalAppUrl();
      const metadata: Record<string, string> = {
        productKey: "legacy_voice",
        profileId: String(profile.id),
        payerUserId: userId,
        payerRole: parsed.data.payerRole,
        basePriceId,
        meterPriceId: meterPriceId ?? "",
        usageRateCentsPerMinute: rate === null ? "" : String(rate),
        ...(contactId ? { contactId: String(contactId) } : {}),
      };
      const checkoutIdempotencyKey = createHash("sha256")
        .update(`${profile.id}:${userId}:${parsed.data.payerRole}:${previousSubscription?.checkoutSessionId ?? "first"}:${rate ?? "base"}`)
        .digest("hex");
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [
          { price: basePriceId, quantity: 1 },
          ...(meterPriceId ? [{ price: meterPriceId }] : []),
        ],
        customer_email: user?.email || undefined,
        success_url: parsed.data.payerRole === "contact"
          ? `${origin}/legacy-voice/${profile.id}?checkout=success`
          : `${origin}/legacy-voice?checkout=success`,
        cancel_url: parsed.data.payerRole === "contact"
          ? `${origin}/legacy-voice/${profile.id}?checkout=cancelled`
          : `${origin}/legacy-voice?checkout=cancelled`,
        metadata,
        subscription_data: { metadata },
      }, { idempotencyKey: `legacy-voice-${checkoutIdempotencyKey}` });
      if (!session.url) return res.status(502).json({ message: "Stripe did not return a checkout URL." });
      await createPendingLegacyVoiceSubscription({
        profileId: profile.id,
        payerUserId: userId,
        payerRole: parsed.data.payerRole,
        contactId,
        checkoutSessionId: session.id,
        basePriceId,
        meterPriceId,
        usageRateCentsPerMinute: rate,
      });
      await audit(req, "legacy_voice_checkout_started", "legacy_voice_profile", String(profile.id), {
        payerRole: parsed.data.payerRole,
        usageRateCentsPerMinute: rate,
      });
      res.json({ url: session.url });
    } catch (error) {
      routeError(res, error, "Could not start Legacy Voice checkout");
    }
  });

  app.delete("/api/legacy-voice/profile", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const userId = currentUserId(req);
      const profile = await getLegacyVoiceProfileByOwner(userId);
      if (!profile) return res.status(404).json({ message: "Legacy Voice setup was not found." });
      if (profile.status === "memorial") {
        return res.status(409).json({ message: "A memorial Legacy Voice is permanently locked." });
      }
      const subscriptions = await listLegacyVoiceSubscriptionsForProfile(profile.id);
      const active = subscriptions.filter(item => item.status === "active" && item.stripeSubscriptionId);
      if (active.length && !isStripeReady()) return res.status(503).json({ message: STRIPE_NOT_READY_MESSAGE });
      if (active.length) {
        const stripe = await getUncachableStripeClient();
        for (const subscription of active) {
          await stripe.subscriptions.update(subscription.stripeSubscriptionId!, { cancel_at_period_end: true });
        }
      }
      await updateLegacyVoiceProfile(profile.id, { status: "deleting", providerStatus: "cleanup_required" });
      if (profile.providerVoiceId) await provider.deleteVoice(profile.providerVoiceId);

      const contacts = await listLegacyVoiceContacts(profile.id);
      const activations = await db.select().from(legacyVoiceActivationRequests)
        .where(eq(legacyVoiceActivationRequests.profileId, profile.id));
      for (const activation of activations) {
        if (activation.proofObjectKey) await deleteLegacyVoiceObject(activation.proofObjectKey);
      }
      await db.transaction(async tx => {
        await tx.delete(legacyVoiceSelections).where(eq(legacyVoiceSelections.profileId, profile.id));
        await tx.update(legacyVoiceContacts).set({
          status: "revoked",
          claimedUserId: null,
          claimTokenSha256: null,
          claimExpiresAt: null,
          updatedAt: new Date(),
        }).where(eq(legacyVoiceContacts.profileId, profile.id));
        await tx.update(legacyVoiceActivationRequests).set({
          status: "cancelled",
          reviewNote: "Legacy Voice was deleted by the speaker.",
          notificationStatus: "not_applicable",
          decidedAt: new Date(),
          proofObjectKey: null,
          proofContentType: null,
          proofSha256: null,
          proofByteSize: null,
          updatedAt: new Date(),
        }).where(eq(legacyVoiceActivationRequests.profileId, profile.id));
        await tx.update(legacyVoiceConversations).set({ updatedAt: new Date() })
          .where(eq(legacyVoiceConversations.profileId, profile.id));
        await tx.update(legacyVoiceMessages).set({
          content: "[deleted]",
          sourceRecordingIds: [],
          role: "redacted",
        }).where(inArray(
          legacyVoiceMessages.conversationId,
          tx.select({ id: legacyVoiceConversations.id })
            .from(legacyVoiceConversations)
            .where(eq(legacyVoiceConversations.profileId, profile.id)),
        ));
        await tx.update(legacyVoiceProfiles).set({
          status: "deleted",
          providerStatus: "deleted",
          providerVoiceId: null,
          captchaIssuedAt: null,
          updatedAt: new Date(),
        }).where(eq(legacyVoiceProfiles.id, profile.id));
      });
      await audit(req, "legacy_voice_permanently_deleted", "legacy_voice_profile", String(profile.id), {
        revokedContactCount: contacts.length,
        preservedConsentRecord: true,
      });
      res.json({ deleted: true, consentRecordPreserved: true });
    } catch (error) {
      routeError(res, error, "Could not delete Legacy Voice and its training data");
    }
  });

  app.get("/api/legacy-voice/contact-profiles", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const profiles = await listLegacyVoiceProfilesForContact(currentUserId(req));
      res.setHeader("Cache-Control", "private, no-store");
      res.json(await Promise.all(profiles.map(async ({ profile, contact }) => ({
        profileId: profile.id,
        contactId: contact.id,
        speakerName: await getSpeakerName(profile.ownerId),
        status: profile.status,
        providerReady: profile.providerStatus === "ready",
        activationRequest: await getLatestLegacyVoiceActivationForContact(profile.id, contact.id) ?? null,
      }))));
    } catch (error) {
      routeError(res, error, "Could not load legacy contact profiles");
    }
  });

  app.post("/api/legacy-voice/profiles/:profileId/activation-requests", isAuthenticated, async (req: Request, res: Response) => {
    let proofKey: string | undefined;
    let requestSaved = false;
    try {
      const profileId = Number(req.params.profileId);
      if (!Number.isSafeInteger(profileId) || profileId < 1) return res.status(400).json({ message: "Invalid Legacy Voice profile." });
      const parsed = z.object({
        relationship: z.string().trim().min(2).max(120),
        contentType: z.string().max(127),
        proofBase64: z.string(),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Upload proof of death and describe your relationship." });
      const contact = await findLegacyVoiceContactForUser(profileId, currentUserId(req));
      if (!contact) return res.status(403).json({ message: "Only a named legacy contact may request activation." });
      const profile = await getLegacyVoiceProfile(profileId);
      if (!profile || !["ready", "memorial"].includes(profile.status) || profile.providerStatus !== "ready") {
        return res.status(409).json({ message: "This Legacy Voice is not available for activation." });
      }
      const contentType = parsed.data.contentType.split(";")[0].trim().toLowerCase();
      const proofBytes = parseBase64(parsed.data.proofBase64, MAX_PROOF_BYTES);
      if (!proofBytes || !validateLegacyProofFile(proofBytes, contentType)) {
        return res.status(400).json({ message: "Upload a valid PDF, PNG, or JPEG death certificate or obituary (10 MB maximum)." });
      }
      const stored = await storeLegacyVoiceObject("activation-proof", profileId, proofBytes, contentType);
      proofKey = stored.objectKey;
      const request = await createLegacyVoiceActivationRequest({
        profileId,
        contactId: contact.id,
        requesterUserId: currentUserId(req),
        relationship: parsed.data.relationship.trim(),
        proofObjectKey: stored.objectKey,
        proofContentType: stored.contentType,
        proofSha256: stored.sha256,
        proofByteSize: stored.byteSize,
      });
      requestSaved = true;
      await audit(req, "legacy_voice_activation_requested", "legacy_voice_activation_request", String(request.id), {
        profileId,
        contactId: contact.id,
        proofContentType: contentType,
        proofByteSize: stored.byteSize,
      });
      res.status(201).json({ submitted: true, requestId: request.id, status: "pending_review" });
    } catch (error) {
      if (proofKey && !requestSaved) await deleteLegacyVoiceObject(proofKey).catch(() => {});
      routeError(res, error, "Could not submit the activation request");
    }
  });

  app.get("/api/legacy-voice/profiles/:profileId/conversation", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const profileId = Number(req.params.profileId);
      const userId = currentUserId(req);
      const profile = await getLegacyVoiceProfile(profileId);
      const contact = profile ? await findApprovedLegacyVoiceContactForUser(profile.id, userId) : undefined;
      if (!profile || profile.status !== "memorial" || profile.providerStatus !== "ready" || !contact) {
        return res.status(404).json({ message: "This memorial conversation is not available to this account." });
      }
      const subscription = await getActiveLegacyVoiceContactSubscription(profile.id, contact.id, userId);
      const outstanding = await listLegacyVoiceBillingIssues(contact.id);
      if (!subscription || !activeSubscription(subscription)) {
        return res.status(402).json({
          message: "Subscribe to Legacy Voice to start a private conversation.",
          monthlyPriceCents: LEGACY_VOICE_MONTHLY_PRICE_CENTS,
          usageRateCentsPerMinute: parseLegacyVoiceRateCents(await getLegacyVoiceSystemConfig(LEGACY_VOICE_RATE_KEY)),
          stripeReady: isStripeReady(),
          pendingSeconds: outstanding.reduce((sum, row) => sum + row.durationSeconds, 0),
          pendingChargeCents: Math.ceil(outstanding.reduce((sum, row) => sum + row.durationSeconds * row.rateCentsPerMinute / 60, 0)),
        });
      }
      const conversation = await getOrCreateLegacyVoiceConversation(profile.id, contact.id);
      const history = await listLegacyVoiceMessages(conversation.id);
      const ids = [...new Set(history.flatMap(message => message.sourceRecordingIds))];
      const recordingRows = ids.length
        ? await db.select({ id: recordings.id, title: recordings.title, mediaType: recordings.mediaType })
          .from(recordings).where(inArray(recordings.id, ids))
        : [];
      const titleById = new Map(recordingRows.map(recording => [recording.id, recording.title || "Memory recording"]));
      const mediaTypeById = new Map(recordingRows.map(recording => [recording.id, recording.mediaType]));
      const usageRows = subscription.currentPeriodStart && subscription.currentPeriodEnd
        ? await listLegacyVoiceUsage(contact.id, subscription.currentPeriodStart, subscription.currentPeriodEnd)
        : [];
      const totalSeconds = usageRows.reduce((sum, row) => sum + row.durationSeconds, 0);
      const estimatedCents = usageRows.reduce(
        (sum, row) => sum + row.durationSeconds * row.rateCentsPerMinute / 60,
        0,
      );
      res.setHeader("Cache-Control", "private, no-store");
      res.json({
        profileId,
        speakerLabel: "Memorial account",
        aiVoiceDisclosure: "AI voice built only from the speaker’s approved recordings",
        conversationId: conversation.id,
        history: history.filter(message => message.role !== "pending" && message.role !== "redacted").map(message => ({
          id: message.id,
          role: message.role,
          content: message.content,
          createdAt: message.createdAt,
          sources: message.sourceRecordingIds.map(recordingId => ({
            recordingId,
            title: titleById.get(recordingId) || "Memory recording",
            mediaType: mediaTypeById.get(recordingId),
            url: `/api/legacy-voice/profiles/${profileId}/source/${recordingId}`,
          })),
        })),
        usage: {
          pendingSeconds: outstanding.reduce((sum, row) => sum + row.durationSeconds, 0),
          pendingChargeCents: Math.ceil(outstanding.reduce((sum, row) => sum + row.durationSeconds * row.rateCentsPerMinute / 60, 0)),
          needsBillingReview: outstanding.some(row => row.status === "needs_review"),
          audioSeconds: totalSeconds,
          minutes: Math.round(totalSeconds / 6) / 10,
          estimatedChargeCents: Math.ceil(estimatedCents),
          periodStart: safeDate(subscription.currentPeriodStart),
          periodEnd: safeDate(subscription.currentPeriodEnd),
          rateCentsPerMinute: subscription.usageRateCentsPerMinute,
        },
      });
    } catch (error) {
      routeError(res, error, "Could not load the private conversation");
    }
  });

  app.post("/api/legacy-voice/profiles/:profileId/conversation/ask", isAuthenticated, conversationLimit, async (req: Request, res: Response) => {
    try {
      const profileId = Number(req.params.profileId);
      const userId = currentUserId(req);
      const profile = await getLegacyVoiceProfile(profileId);
      const contact = profile ? await findApprovedLegacyVoiceContactForUser(profile.id, userId) : undefined;
      if (!profile || profile.status !== "memorial" || profile.providerStatus !== "ready" || !profile.providerVoiceId || !contact) {
        return res.status(404).json({ message: "This memorial conversation is not available to this account." });
      }
      if (!isStripeReady()) return res.status(503).json({ message: STRIPE_NOT_READY_MESSAGE });
      if (!process.env.ELEVENLABS_API_KEY) {
        return res.status(503).json({ message: "Legacy Voice playback is unavailable until the voice provider is connected." });
      }
      const subscription = await getActiveLegacyVoiceContactSubscription(profile.id, contact.id, userId);
      const period = subscription ? activePeriod(subscription) : null;
      if (!activeSubscription(subscription) || !subscription?.stripeCustomerId || !subscription.meterPriceId ||
          !subscription.usageRateCentsPerMinute || !period) {
        return res.status(402).json({ message: "An active subscription and configured metered rate are required." });
      }
      const recentMessageCount = await countLegacyVoiceMessagesSince(contact.id, new Date(Date.now() - 60 * 60 * 1000));
      if (recentMessageCount >= 20) return res.status(429).json({ message: "You’ve reached the conversation limit for this hour. Please try again later." });
      if ((await listLegacyVoiceBillingIssues(contact.id)).length) {
        return res.status(409).json({ message: "A previous generated reply is awaiting billing confirmation. Check pending usage; new voice generation is paused until it is resolved." });
      }

      let question = "";
      if (typeof req.body?.text === "string") {
        question = req.body.text.trim().slice(0, MAX_QUESTION_CHARS);
      } else if (typeof req.body?.audioBase64 === "string") {
        const audio = parseBase64(req.body.audioBase64, MAX_QUESTION_AUDIO_BYTES);
        const contentType = String(req.body.contentType ?? "").split(";")[0].trim().toLowerCase();
        if (!audio || !isAllowedLegacyAudioType(contentType)) {
          return res.status(400).json({ message: "Record a short question in a supported audio format." });
        }
        const wav = await convertWebmToWav(audio);
        question = (await speechToText(wav, "wav")).trim().slice(0, MAX_QUESTION_CHARS);
      } else {
        return res.status(400).json({ message: "Ask a question by text or voice." });
      }
      if (!question) return res.status(400).json({ message: "We could not understand that question. Please try again." });
      if (isDisallowedLegacyVoiceSpeechCommand(question)) {
        return res.status(400).json({ message: "Legacy Voice answers questions from recorded memories only; it cannot read or repeat arbitrary text." });
      }

      const selections = await listCurrentLegacyVoiceSelections(profile.id);
      const memoryById = new Map(selections.map(item => [item.recordingId, item]));
      const selectedRecordingRows = selections.length
        ? await db.select({
            id: recordings.id,
            title: recordings.title,
            aiTitle: recordings.aiTitle,
            summary: recordings.summary,
            aiSummary: recordings.aiSummary,
            transcription: recordings.transcription,
          }).from(recordings).where(inArray(recordings.id, selections.map(item => item.recordingId)))
        : [];
      const rankedRecordingIds = new Set(searchMemoryTranscripts(question, selectedRecordingRows.map(recording => ({
        ...recording, transcription: memoryById.get(recording.id)?.transcriptSnapshot ?? "",
      })))
        .map(result => result.recording.id));
      const excerpts = findVerbatimLegacyVoiceExcerpts(question, selections
        .filter(item => rankedRecordingIds.has(item.recordingId))
        .map(item => ({
        recordingId: item.recordingId,
        title: selectedRecordingRows.find(recording => recording.id === item.recordingId)?.aiTitle ||
          selectedRecordingRows.find(recording => recording.id === item.recordingId)?.title ||
          `Recording ${item.recordingId}`,
        transcript: item.transcriptSnapshot,
      })));
      const conversation = await getOrCreateLegacyVoiceConversation(profile.id, contact.id);
      const questionMessage = await addLegacyVoiceUserMessage(conversation.id, question);
      if (excerpts.length === 0) {
        const [answer] = await db.insert(legacyVoiceMessages).values({
          conversationId: conversation.id,
          role: "assistant",
          content: LEGACY_VOICE_NO_MATCH_TEXT,
          sourceRecordingIds: [],
        }).returning();
        return res.json({
          questionMessageId: questionMessage.id,
          answer: {
            id: answer.id,
            content: LEGACY_VOICE_NO_MATCH_TEXT,
            sources: [],
            disclosure: "AI voice built only from the speaker’s approved recordings",
          },
        });
      }

      const selectedIds = [...new Set(excerpts
        .filter(excerpt => memoryById.has(excerpt.recordingId))
        .map(excerpt => excerpt.recordingId))];
      const exactText = excerpts.map(excerpt => excerpt.excerpt).join("\n");
      const speech = await provider.synthesizeVerbatim(profile.providerVoiceId, exactText);
      const meterEventIdentifier = randomUUID();
      const meterEventTimestamp = Math.floor(Date.now() / 1000);
      let pending: Awaited<ReturnType<typeof createLegacyVoiceBillableAnswer>>;
      try {
        pending = await createLegacyVoiceBillableAnswer({
          conversationId: conversation.id,
          profileId: profile.id,
          contactId: contact.id,
          subscriptionId: subscription.id,
          content: exactText,
          sourceRecordingIds: selectedIds,
          generatedAudioSeconds: speech.durationSeconds,
          rateCentsPerMinute: subscription.usageRateCentsPerMinute,
          meterEventIdentifier,
          meterEventTimestamp,
          billingPeriodStart: period.start,
          billingPeriodEnd: period.end,
        });
      } catch (error) {
        speech.bytes.fill(0);
        throw error;
      }
      try {
        if (await confirmLegacyVoiceMeterUsage(pending.usageId) !== "accepted") {
          throw new Error("Usage confirmation is not durable");
        }
      } catch {
        speech.bytes.fill(0);
        console.warn(`[legacy-voice] Billing confirmation ${pending.usageId} is pending; speech withheld`);
        return res.status(503).json({
          message: "Your generated reply is awaiting billing confirmation. No audio was delivered. Check pending usage before asking again; confirmation retries automatically.",
          code: "LEGACY_VOICE_BILLING_PENDING",
        });
      }
      const sourceTitles = await db.select({ id: recordings.id, title: recordings.title, mediaType: recordings.mediaType })
        .from(recordings).where(inArray(recordings.id, selectedIds));
      const titleById = new Map(sourceTitles.map(item => [item.id, item.title || "Memory recording"]));
      const mediaTypeById = new Map(sourceTitles.map(item => [item.id, item.mediaType]));
      await audit(req, "legacy_voice_answer_generated", "legacy_voice_conversation", String(conversation.id), {
        sourceCount: selectedIds.length,
        generatedAudioSeconds: speech.durationSeconds,
        rateCentsPerMinute: subscription.usageRateCentsPerMinute,
      });
      res.setHeader("Cache-Control", "private, no-store");
      res.json({
        questionMessageId: questionMessage.id,
        answer: {
          id: pending.message.id,
          content: exactText,
          audioBase64: speech.bytes.toString("base64"),
          audioContentType: speech.contentType,
          audioDurationSeconds: speech.durationSeconds,
          sources: selectedIds.map(recordingId => ({
            recordingId,
            title: titleById.get(recordingId) || "Memory recording",
            mediaType: mediaTypeById.get(recordingId),
            url: `/api/legacy-voice/profiles/${profile.id}/source/${recordingId}`,
          })),
          disclosure: "AI voice built only from the speaker’s approved recordings",
        },
      });
      speech.bytes.fill(0);
    } catch (error) {
      routeError(res, error, "Could not answer from the selected recordings");
    }
  });

  app.get("/api/legacy-voice/profiles/:profileId/source/:recordingId", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const profileId = Number(req.params.profileId);
      const recordingId = Number(req.params.recordingId);
      const profile = await getLegacyVoiceProfile(profileId);
      const contact = profile ? await findApprovedLegacyVoiceContactForUser(profile.id, currentUserId(req)) : undefined;
      const subscription = profile && contact
        ? await getActiveLegacyVoiceContactSubscription(profile.id, contact.id, currentUserId(req))
        : undefined;
      if (!profile || profile.status !== "memorial" || !contact || !activeSubscription(subscription) ||
          !(await listCurrentLegacyVoiceSelections(profile.id)).some(item => item.recordingId === recordingId)) {
        return res.status(404).json({ message: "The source recording is not available." });
      }
      const [selection] = await db.select().from(legacyVoiceSelections).where(and(
        eq(legacyVoiceSelections.profileId, profile.id),
        eq(legacyVoiceSelections.recordingId, recordingId),
      )).limit(1);
      if (!selection) return res.status(404).json({ message: "The source recording is not available." });
      const recording = await storage.getRecording(recordingId);
      if (!recording || recording.ownerId !== profile.ownerId) return res.status(404).json({ message: "The source recording is not available." });
      const kind = recording.mediaType === "video" ? "video" : "audio";
      let media = await storage.getRecordingMediaInfo(recordingId, kind);
      if (!media.reference && !media.legacyData) {
        media = await storage.getRecordingMediaInfo(recordingId, kind === "video" ? "audio" : "video");
      }
      const bytes = media.reference
        ? await readRecordingMedia(media.reference)
        : media.legacyData ? Buffer.from(media.legacyData, "base64") : null;
      if (!bytes?.length) return res.status(404).json({ message: "The source recording is no longer available." });
      res.setHeader("Content-Type", media.reference?.contentType ?? (kind === "video" ? "video/webm" : "audio/webm"));
      res.setHeader("Content-Disposition", "inline");
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(bytes);
    } catch (error) {
      routeError(res, error, "Could not play the source recording");
    }
  });

  app.get("/api/legacy-voice/profiles/:profileId/usage", isAuthenticated, async (req: Request, res: Response) => {
    try {
      const profileId = Number(req.params.profileId);
      const profile = await getLegacyVoiceProfile(profileId);
      const contact = profile ? await findLegacyVoiceContactForUser(profile.id, currentUserId(req)) : undefined;
      const subscription = profile && contact
        ? await getActiveLegacyVoiceContactSubscription(profile.id, contact.id, currentUserId(req))
        : undefined;
      if (!profile || !contact || !subscription || !activeSubscription(subscription) || !subscription.currentPeriodStart || !subscription.currentPeriodEnd) {
        return res.status(404).json({ message: "Usage details are not available." });
      }
      const rows = await listLegacyVoiceUsage(contact.id, subscription.currentPeriodStart, subscription.currentPeriodEnd);
      const totalSeconds = rows.reduce((sum, row) => sum + row.durationSeconds, 0);
      const estimatedChargeCents = Math.ceil(rows.reduce(
        (sum, row) => sum + row.durationSeconds * row.rateCentsPerMinute / 60,
        0,
      ));
      res.setHeader("Cache-Control", "private, no-store");
      res.json({
        audioSeconds: totalSeconds,
        minutes: Math.round(totalSeconds / 6) / 10,
        estimatedChargeCents,
        pendingSeconds: rows.filter(row => row.status !== "accepted").reduce((sum, row) => sum + row.durationSeconds, 0),
        periodStart: safeDate(subscription.currentPeriodStart),
        periodEnd: safeDate(subscription.currentPeriodEnd),
        rateCentsPerMinute: subscription.usageRateCentsPerMinute,
      });
    } catch (error) {
      routeError(res, error, "Could not load Legacy Voice usage");
    }
  });

  app.get("/api/admin/legacy-voice/billing-issues", isSuperAdmin, async (_req: Request, res: Response) => {
    try { res.json(await listLegacyVoiceBillingIssues()); }
    catch (error) { routeError(res, error, "Could not load pending billing confirmations"); }
  });

  app.post("/api/admin/legacy-voice/billing-issues/:usageId/resolve", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const parsed = z.object({
        decision: z.enum(["accepted", "failed"]),
        note: z.string().trim().min(10).max(2000),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "A Stripe verification note and decision are required." });
      await resolveLegacyVoiceBillingIssue(Number(req.params.usageId), parsed.data.decision, currentUserId(req), parsed.data.note);
      res.json({ resolved: true });
    } catch (error) { routeError(res, error, "Could not resolve the billing confirmation"); }
  });

  app.get("/api/admin/legacy-voice/activation-requests", isSuperAdmin, async (_req: Request, res: Response) => {
    try {
      const rows = await listPendingLegacyVoiceActivationRequests();
      res.setHeader("Cache-Control", "no-store");
      res.json(rows.map(({ request, contactEmail, speakerId }) => ({
        id: request.id,
        profileId: request.profileId,
        contactEmail,
        speakerId,
        relationship: request.relationship,
        status: request.status,
        requestedAt: request.createdAt,
        proofContentType: request.proofContentType,
        proofByteSize: request.proofByteSize,
        proofUrl: `/api/admin/legacy-voice/activation-requests/${request.id}/proof`,
      })));
    } catch (error) {
      routeError(res, error, "Could not load activation review queue");
    }
  });

  app.get("/api/admin/legacy-voice/failed-notifications", isSuperAdmin, async (_req: Request, res: Response) => {
    try {
      const rows = await listFailedLegacyVoiceNotifications();
      res.setHeader("Cache-Control", "no-store");
      res.json(rows.map(({ request, contactEmail, speakerId }) => ({
        id: request.id,
        profileId: request.profileId,
        contactEmail,
        speakerId,
        status: request.status,
        relationship: request.relationship,
        decidedAt: request.decidedAt,
      })));
    } catch (error) {
      routeError(res, error, "Could not load failed activation notifications");
    }
  });

  app.get("/api/admin/legacy-voice/proof-cleanup", isSuperAdmin, async (_req: Request, res: Response) => {
    try {
      const rows = await listLegacyVoiceProofCleanupQueue();
      res.setHeader("Cache-Control", "no-store");
      res.json(rows.map(({ request, contactEmail }) => ({
        id: request.id,
        contactEmail,
        status: request.status,
        decidedAt: request.decidedAt,
      })));
    } catch (error) {
      routeError(res, error, "Could not load proof cleanup items");
    }
  });

  app.post("/api/admin/legacy-voice/activation-requests/:id/retry-proof-cleanup", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid activation request." });
      const request = await getLegacyVoiceActivationRequest(id);
      if (!request || request.status === "pending" || !request.proofObjectKey) {
        return res.status(404).json({ message: "No retained proof file needs cleanup." });
      }
      await deleteLegacyVoiceObject(request.proofObjectKey);
      await clearActivationProof(id);
      await audit(req, "legacy_voice_activation_proof_deleted", "legacy_voice_activation_request", String(id), {
        retry: true,
      });
      res.json({ deleted: true });
    } catch (error) {
      routeError(res, error, "Could not delete the retained proof file");
    }
  });

  app.get("/api/admin/legacy-voice/activation-requests/:id/proof", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const request = await getLegacyVoiceActivationRequest(id);
      if (!request || request.status !== "pending" || !request.proofObjectKey) {
        return res.status(404).json({ message: "Proof file is no longer available." });
      }
      const { readLegacyVoiceObject } = await import("./legacy-voice-media");
      const bytes = await readLegacyVoiceObject({
        objectKey: request.proofObjectKey,
        byteSize: request.proofByteSize ?? 0,
        contentType: request.proofContentType ?? "application/octet-stream",
        sha256: request.proofSha256 ?? "",
      });
      res.setHeader("Content-Type", request.proofContentType ?? "application/octet-stream");
      res.setHeader("Content-Disposition", "inline");
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      await audit(req, "legacy_voice_activation_proof_viewed", "legacy_voice_activation_request", String(id), {});
      res.send(bytes);
    } catch (error) {
      routeError(res, error, "Could not open proof file");
    }
  });

  app.post("/api/admin/legacy-voice/activation-requests/:id/decision", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const parsed = z.object({
        decision: z.enum(["approved", "declined"]),
        reviewNote: z.string().trim().max(1000).optional(),
      }).safeParse(req.body);
      if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) {
        return res.status(400).json({ message: "Choose an approval decision." });
      }
      if (parsed.data.decision === "declined" && !parsed.data.reviewNote?.trim()) {
        return res.status(400).json({ message: "A reason is required when declining an activation request." });
      }
      const request = await getLegacyVoiceActivationRequest(id);
      if (!request || request.status !== "pending") return res.status(404).json({ message: "Pending activation request not found." });
      const profile = await getLegacyVoiceProfile(request.profileId);
      const contact = await getLegacyVoiceContact(request.contactId);
      if (!profile || !contact) return res.status(404).json({ message: "Activation request details are incomplete." });
      if (parsed.data.decision === "approved") {
        const speakerSubscription = await getLegacyVoiceSubscription(profile.id, profile.ownerId, "speaker");
        if (speakerSubscription?.status === "active" && speakerSubscription.stripeSubscriptionId) {
          if (!isStripeReady()) return res.status(503).json({ message: STRIPE_NOT_READY_MESSAGE });
          const stripe = await getUncachableStripeClient();
          await stripe.subscriptions.update(speakerSubscription.stripeSubscriptionId, { cancel_at_period_end: true });
        }
      }
      const result = await decideLegacyVoiceActivationRequest(
        id,
        currentUserId(req),
        parsed.data.decision,
        parsed.data.reviewNote || null,
      );
      const speakerName = await getSpeakerName(profile.ownerId);
      const sent = await sendLegacyVoiceActivationDecision(contact.email, speakerName, parsed.data.decision === "approved", parsed.data.reviewNote);
      await setActivationNotificationStatus(id, sent ? "sent" : "failed");
      if (request.proofObjectKey) {
        try {
          await deleteLegacyVoiceObject(request.proofObjectKey);
          await clearActivationProof(id);
          await audit(req, "legacy_voice_activation_proof_deleted", "legacy_voice_activation_request", String(id), {});
        } catch (error) {
          console.error("[legacy-voice] Failed to delete reviewed proof file:", error);
        }
      }
      await audit(req, "legacy_voice_activation_reviewed", "legacy_voice_activation_request", String(id), {
        decision: parsed.data.decision,
        notificationSent: sent,
      });
      res.json({ status: result.request.status, notificationSent: sent });
    } catch (error) {
      routeError(res, error, "Could not review activation request");
    }
  });

  app.post("/api/admin/legacy-voice/activation-requests/:id/notify", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const request = await getLegacyVoiceActivationRequest(id);
      if (!request || !["approved", "declined"].includes(request.status)) {
        return res.status(404).json({ message: "A decided activation request was not found." });
      }
      const contact = await getLegacyVoiceContact(request.contactId);
      const profile = await getLegacyVoiceProfile(request.profileId);
      if (!contact || !profile) return res.status(404).json({ message: "Notification details are incomplete." });
      const sent = await sendLegacyVoiceActivationDecision(
        contact.email,
        await getSpeakerName(profile.ownerId),
        request.status === "approved",
        request.reviewNote,
      );
      await setActivationNotificationStatus(id, sent ? "sent" : "failed");
      await audit(req, "legacy_voice_activation_notification_retried", "legacy_voice_activation_request", String(id), {
        notificationSent: sent,
      });
      res.json({ sent });
    } catch (error) {
      routeError(res, error, "Could not resend the activation update");
    }
  });

  app.get("/api/admin/legacy-voice/usage-rate", isSuperAdmin, async (_req: Request, res: Response) => {
    const rate = parseLegacyVoiceRateCents(await getLegacyVoiceSystemConfig(LEGACY_VOICE_RATE_KEY));
    res.json({ centsPerMinute: rate });
  });

  app.put("/api/admin/legacy-voice/usage-rate", isSuperAdmin, async (req: Request, res: Response) => {
    try {
      const parsed = z.object({ centsPerMinute: z.number().int().min(1).max(100_000) }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Enter a usage rate between 1 and 100000 cents per minute." });
      await setLegacyVoiceSystemConfig(LEGACY_VOICE_RATE_KEY, String(parsed.data.centsPerMinute));
      await audit(req, "legacy_voice_usage_rate_updated", "system_config", LEGACY_VOICE_RATE_KEY, {
        centsPerMinute: parsed.data.centsPerMinute,
        appliesTo: "new contact subscriptions",
      });
      res.json({ centsPerMinute: parsed.data.centsPerMinute });
    } catch (error) {
      routeError(res, error, "Could not update the Legacy Voice usage rate");
    }
  });
}
