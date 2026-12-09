import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { WebhookHandlers } from "./webhookHandlers";
import { serveStatic } from "./static";
import { createServer } from "http";
import { setupAuth } from "./replit_integrations/auth";
import cron from "node-cron";
import { runAllAgents } from "./agents/orchestrator";
import webpush from "web-push";
import { registerSeoRoutes } from "./seo";
import { runMigrations } from "stripe-replit-sync";
import {
  getStripeSync,
  isStripeReady,
  setStripeReady,
  STRIPE_NOT_READY_MESSAGE,
} from "./stripeClient";
import { pool } from "./db";

const app = express();
const httpServer = createServer(app);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

// Reject oversized recording uploads before the body is read into memory.
// Audio: ~14 MB raw body covers 10 MB of decoded binary.
// Video: ~35 MB raw body covers 25 MB of decoded binary.
const MAX_AUDIO_CONTENT_LENGTH = 14 * 1024 * 1024;
const MAX_VIDEO_CONTENT_LENGTH = 35 * 1024 * 1024;

// Default body limit for the vast majority of API routes. Anything that
// legitimately needs a larger body (recording uploads, guest contributions)
// must opt in via a route-specific parser mounted BEFORE the default below.
const DEFAULT_JSON_LIMIT = "1mb";

const captureRawBody = (req: Request, _res: Response, buf: Buffer) => {
  req.rawBody = buf;
};

async function initStripe() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required for Stripe");

  // stripe-replit-sync 1.0.0 checks enum names globally before creating them.
  // This app already has a public.subscription_status enum, so create the
  // namespaced Stripe enum explicitly before the sync migrations run.
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS stripe;
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE t.typname = 'subscription_status' AND n.nspname = 'stripe'
      ) THEN
        CREATE TYPE stripe.subscription_status AS ENUM (
          'trialing', 'active', 'canceled', 'incomplete',
          'incomplete_expired', 'past_due', 'unpaid'
        );
      END IF;
    END $$;
  `);
  await runMigrations({ databaseUrl });
  const stripeSync = await getStripeSync();
  const webhookBaseUrl = `https://${process.env.REPLIT_DOMAINS?.split(",")[0]}`;
  await stripeSync.findOrCreateManagedWebhook(`${webhookBaseUrl}/api/stripe/webhook`);
  stripeSync.syncBackfill().catch((error) => {
    console.error("Stripe backfill failed:", error);
  });
}

const STRIPE_RETRY_INITIAL_DELAY_MS = 5_000;
const STRIPE_RETRY_MAX_DELAY_MS = 5 * 60_000;

async function waitForStripeRetry(delayMs: number): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, delayMs);
    timer.unref();
  });
}

async function initializeStripeWithRetry(): Promise<void> {
  let attempt = 0;
  while (!isStripeReady()) {
    attempt += 1;
    try {
      await initStripe();
      setStripeReady(true);
      log("Stripe initialization completed", "stripe");
      return;
    } catch (error) {
      setStripeReady(false);
      const delayMs = Math.min(
        STRIPE_RETRY_INITIAL_DELAY_MS * 2 ** Math.min(attempt - 1, 6),
        STRIPE_RETRY_MAX_DELAY_MS,
      );
      console.error(
        `Stripe initialization attempt ${attempt} failed; retrying in ${Math.ceil(delayMs / 1000)} seconds`,
        error,
      );
      await waitForStripeRetry(delayMs);
    }
  }
}

// Reject oversized requests by Content-Length before any body bytes are read.
function makeContentLengthGuard(maxBytes: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH") {
      const contentLength = parseInt(req.headers["content-length"] || "0", 10);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        return res.status(413).json({ message: "Payload too large" });
      }
    }
    next();
  };
}

// Video recording uploads — 35 MB cap (covers 25 MB decoded binary).
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    const signature = req.headers["stripe-signature"];
    if (!signature || Array.isArray(signature)) {
      return res.status(400).json({ error: "Missing stripe-signature" });
    }
    if (!isStripeReady()) {
      return res.status(503).json({ message: STRIPE_NOT_READY_MESSAGE });
    }
    try {
      await WebhookHandlers.processWebhook(req.body as Buffer, signature);
      return res.json({ received: true });
    } catch (error) {
      console.error("Stripe webhook error:", error);
      return res.status(400).json({ error: "Webhook processing error" });
    }
  },
);

app.post(
  "/api/recordings/video",
  makeContentLengthGuard(MAX_VIDEO_CONTENT_LENGTH),
  express.json({ limit: `${MAX_VIDEO_CONTENT_LENGTH}b`, verify: captureRawBody }),
);

// Audio recording uploads — 14 MB cap (covers 10 MB decoded binary).
// Mounted on the parent path so it covers POST /api/recordings and the
// guest-contribution route under /api/spaces/:id/guest-recording is handled
// separately below. Excludes /api/recordings/video (matched above).
app.post(
  "/api/recordings",
  makeContentLengthGuard(MAX_AUDIO_CONTENT_LENGTH),
  express.json({ limit: `${MAX_AUDIO_CONTENT_LENGTH}b`, verify: captureRawBody }),
);

app.post(
  /^\/api\/spaces\/[^/]+\/guest-recording$/,
  makeContentLengthGuard(MAX_AUDIO_CONTENT_LENGTH),
  express.json({ limit: `${MAX_AUDIO_CONTENT_LENGTH}b`, verify: captureRawBody }),
);

// Legacy Voice carries consent audio, voice-verification clips, and proof
// documents as bounded base64 JSON. These route-specific parsers must precede
// the default 1 MB parser below.
app.post(
  "/api/legacy-voice/consent",
  makeContentLengthGuard(14 * 1024 * 1024),
  express.json({ limit: "14mb", verify: captureRawBody }),
);
app.post(
  "/api/legacy-voice/captcha",
  makeContentLengthGuard(17 * 1024 * 1024),
  express.json({ limit: "17mb", verify: captureRawBody }),
);
app.post(
  /^\/api\/legacy-voice\/profiles\/[^/]+\/activation-requests$/,
  makeContentLengthGuard(14 * 1024 * 1024),
  express.json({ limit: "14mb", verify: captureRawBody }),
);
app.post(
  /^\/api\/legacy-voice\/profiles\/[^/]+\/conversation\/ask$/,
  makeContentLengthGuard(17 * 1024 * 1024),
  express.json({ limit: "17mb", verify: captureRawBody }),
);

// Security: default JSON / URL-encoded parsers for all other routes.
//
// The 1 MB cap prevents an unauthenticated attacker from forcing the server
// to buffer large JSON bodies on arbitrary API paths (e.g. case-study,
// payment, branding, auth) before authentication or route-specific logic can
// reject the request. Resource-exhaustion via concurrent large-body requests
// is bounded at the express layer, not just by upstream proxies or TLS.
//
// Routes that legitimately need a larger body (recording / video uploads,
// guest contributions) mount their own route-specific parser with an explicit
// size cap ABOVE this block so they match first. They also use
// makeContentLengthGuard() to reject by Content-Length before any bytes are
// read into memory, providing defence-in-depth against chunked requests.
app.use(
  express.json({
    limit: DEFAULT_JSON_LIMIT,
    verify: captureRawBody,
  }),
);

app.use(express.urlencoded({ extended: false, limit: DEFAULT_JSON_LIMIT }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      const logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      log(logLine);
    }
  });

  next();
});

(async () => {
  await setupAuth(app);

  // Initialize VAPID keys for push notifications
  const { storage } = await import("./storage");
  let vapidPublicKey = await storage.getSystemConfig("vapid_public_key");
  let vapidPrivateKey = await storage.getSystemConfig("vapid_private_key");
  if (!vapidPublicKey || !vapidPrivateKey) {
    const keys = webpush.generateVAPIDKeys();
    vapidPublicKey = keys.publicKey;
    vapidPrivateKey = keys.privateKey;
    await storage.setSystemConfig("vapid_public_key", vapidPublicKey);
    await storage.setSystemConfig("vapid_private_key", vapidPrivateKey);
    log("Generated and stored VAPID keys", "push");
  }
  webpush.setVapidDetails(
    "mailto:hello@hearmeout.app",
    vapidPublicKey,
    vapidPrivateKey
  );
  log("VAPID keys initialized", "push");

  // Seed prompts
  await storage.seedPrompts();
  log("Story prompts seeded", "prompts");

  await registerRoutes(httpServer, app);
  registerSeoRoutes(app);

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Internal Server Error:", err);

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true,
    },
    () => {
      log(`serving on port ${port}`);
      // Stripe setup can depend on a publishing connection that is not ready
      // when the server starts. Keep serving the app while setup retries.
      void initializeStripeWithRetry();
      void import("./legacy-voice-billing").then(module => module.startLegacyVoiceMeterReconciliation())
        .catch(() => console.warn("[legacy-voice] Billing reconciliation could not start"));
      // Schedule push notification prompts every minute to match exact HH:MM times chosen by users
      cron.schedule("* * * * *", async () => {
        try {
          const { storage: s } = await import("./storage");
          const subs = await s.getAllActivePushSubscriptions();
          const now = new Date();
          const currentHour = now.getUTCHours().toString().padStart(2, "0");
          const currentMinute = now.getUTCMinutes().toString().padStart(2, "0");
          const currentTime = `${currentHour}:${currentMinute}`;
          const dayOfWeek = now.getUTCDay();

          for (const sub of subs) {
            if (sub.scheduledTime !== currentTime) continue;
            if (sub.frequency === "weekly" && dayOfWeek !== 1) continue;

            const prompt = await s.getDailyPrompt();
            if (!prompt) continue;

            try {
              await webpush.sendNotification(
                { endpoint: sub.endpoint, keys: { auth: sub.auth, p256dh: sub.p256dh } },
                JSON.stringify({
                  title: "hear me out! — Story Prompt",
                  body: prompt.text,
                  url: `/record?prompt=${encodeURIComponent(prompt.text)}`,
                })
              );
            } catch (sendErr) {
              log(`Push send failed for user ${sub.userId}: ${sendErr}`, "push");
              await s.deletePushSubscription(sub.userId);
            }
          }
        } catch (err) {
          log(`Push scheduler error: ${err}`, "push");
        }
      }, { timezone: "UTC" });
      log("Push notification scheduler registered (per-minute, UTC)", "push");

      // Schedule all agents to run at 6am EST (11:00 UTC), pinned to UTC timezone
      cron.schedule("0 11 * * *", async () => {
        log("Scheduled agent run starting...", "cron");
        try {
          const result = await runAllAgents();
          log(`Scheduled agent run completed in ${result.totalDuration}ms`, "cron");
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          log(`Scheduled agent run failed: ${msg}`, "cron");
        }
      }, { timezone: "UTC" });
      log("Agent scheduler registered (daily at 6am EST)", "cron");

      // Process scheduled account deletions daily at 2am UTC
      cron.schedule("0 2 * * *", async () => {
        log("Account deletion sweep starting...", "cron");
        try {
          const { storage: s } = await import("./storage");
          const deleted = await s.processScheduledDeletions();
          log(`Account deletion sweep: ${deleted} account(s) deleted`, "cron");
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          log(`Account deletion sweep failed: ${msg}`, "cron");
        }
      }, { timezone: "UTC" });
      log("Account deletion scheduler registered (daily at 2am UTC)", "cron");
    },
  );
})();
