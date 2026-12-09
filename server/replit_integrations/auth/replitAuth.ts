import session from "express-session";
import type { Express, Request, Response, RequestHandler } from "express";
import connectPg from "connect-pg-simple";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import rateLimit from "express-rate-limit";
import { eq, and, isNull, gt, sql } from "drizzle-orm";
import { authStorage } from "./storage";
import { sendWelcomeEmail, sendPasswordResetEmail } from "../../lib/email";
import { storage } from "../../storage";
import { db } from "../../db";
import { passwordResetTokens } from "@shared/models/auth";

function emailBranding(branding: Awaited<ReturnType<typeof storage.getBranding>>) {
  if (!branding) return undefined;
  return {
    appName: branding.appName,
    tagline: branding.tagline,
    subtitle: branding.subtitle,
    primaryColor: branding.primaryColor,
    secondaryColor: branding.secondaryColor,
    logoUrl: branding.logoUrl,
    faviconUrl: branding.faviconUrl,
    trialDays: branding.trialDays,
    poweredByVisible: branding.poweredByVisible,
    documentClientName: branding.documentClientName,
    documentAuthor: branding.documentAuthor,
  };
}

function hashResetToken(rawToken: string): string {
  // HMAC-SHA-256 keyed with SESSION_SECRET (server-side pepper). Even if the
  // password_reset_tokens table is fully exfiltrated, the attacker cannot
  // forge a valid hash without also knowing SESSION_SECRET.
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET is required to hash password reset tokens");
  }
  return crypto.createHmac("sha256", secret).update(rawToken).digest("hex");
}

async function revokeAllSessionsForUser(userId: string, exceptSid?: string): Promise<void> {
  if (exceptSid) {
    await db.execute(
      sql`DELETE FROM sessions WHERE sess->>'userId' = ${userId} AND sid <> ${exceptSid}`
    );
  } else {
    await db.execute(
      sql`DELETE FROM sessions WHERE sess->>'userId' = ${userId}`
    );
  }
}

export function getSession() {
  const sessionTtl = 7 * 24 * 60 * 60 * 1000;
  const pgStore = connectPg(session);
  const sessionStore = new pgStore({
    conString: process.env.DATABASE_URL,
    createTableIfMissing: false,
    ttl: sessionTtl,
    tableName: "sessions",
  });
  return session({
    secret: process.env.SESSION_SECRET!,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: sessionTtl,
    },
  });
}

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again later." },
});

const passwordResetRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many password reset requests. Please try again later." },
});

export async function setupAuth(app: Express) {
  app.set("trust proxy", 1);
  app.use(getSession());

  app.post("/api/auth/register", authRateLimit, async (req: Request, res: Response) => {
    try {
      const { email, password, firstName, lastName } = req.body;

      if (!email || !password) {
        return res.status(400).json({ message: "Email and password are required" });
      }

      if (password.length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters" });
      }

      const normalizedEmail = email.toLowerCase().trim();

      const superAdminEmail = process.env.SUPER_ADMIN_EMAIL;
      if (superAdminEmail && normalizedEmail === superAdminEmail.toLowerCase()) {
        return res.status(403).json({ message: "This email address cannot be used for self-registration." });
      }

      const existing = await authStorage.getUserByEmail(normalizedEmail);
      if (existing) {
        return res.status(409).json({ message: "An account with this email already exists" });
      }

      const hashedPassword = await bcrypt.hash(password, 10);

      const user = await authStorage.upsertUser({
        email: normalizedEmail,
        password: hashedPassword,
        firstName: firstName || null,
        lastName: lastName || null,
        role: "user",
      });

      (req.session as any).userId = user.id;

      const branding = await storage.getBranding();
      if (user.email) {
        sendWelcomeEmail(user.email, user.firstName, emailBranding(branding)).catch((err) => {
          console.error("[email] Welcome email error:", err);
        });
      }

      res.status(201).json({
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
      });
    } catch (error) {
      console.error("Registration error:", error);
      res.status(500).json({ message: "Registration failed" });
    }
  });

  app.post("/api/auth/login", authRateLimit, async (req: Request, res: Response) => {
    try {
      const { email, password, totpToken } = req.body;

      if (!email || !password) {
        return res.status(400).json({ message: "Email and password are required" });
      }

      const user = await authStorage.getUserByEmail(email.toLowerCase().trim());
      if (!user || !user.password) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      const valid = await bcrypt.compare(password, user.password);
      if (!valid) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      const superAdminEmail = process.env.SUPER_ADMIN_EMAIL;
      if (superAdminEmail && user.email?.toLowerCase() === superAdminEmail.toLowerCase() && user.role !== "superAdmin") {
        await authStorage.upsertUser({ ...user, role: "superAdmin" });
        user.role = "superAdmin";
      }

      if (user.role === "superAdmin" && user.totpEnabled && user.totpSecret) {
        if (!totpToken) {
          return res.status(200).json({ requiresTOTP: true });
        }
        const speakeasy = await import("speakeasy");
        const totpValid = speakeasy.totp.verify({
          secret: user.totpSecret,
          encoding: "base32",
          token: totpToken,
          window: 2,
        });
        if (!totpValid) {
          return res.status(401).json({ message: "Invalid authentication code" });
        }
      }

      (req.session as any).userId = user.id;

      try {
        const { storage: authStorageModule } = await import("../../storage");
        await authStorageModule.createAuditLog({
          actorId: user.id,
          actorEmail: user.email ?? undefined,
          action: user.totpEnabled ? "login_2fa" : "login",
          resourceType: "user",
          resourceId: user.id,
          ipAddress: req.ip,
        });
      } catch {}

      res.json({
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
      });
    } catch (error) {
      console.error("Login error:", error);
      res.status(500).json({ message: "Login failed" });
    }
  });

  app.post("/api/auth/logout", (req: Request, res: Response) => {
    req.session.destroy((err) => {
      if (err) {
        console.error("Logout error:", err);
        return res.status(500).json({ message: "Logout failed" });
      }
      res.json({ message: "Logged out" });
    });
  });

  app.post("/api/auth/forgot-password", passwordResetRateLimit, async (req: Request, res: Response) => {
    try {
      const { email } = req.body;

      if (!email) {
        return res.status(400).json({ message: "Email is required" });
      }

      const user = await authStorage.getUserByEmail(email.toLowerCase().trim());

      res.json({ message: "If an account with that email exists, we've sent a password reset link." });

      if (!user) return;

      const rawToken = crypto.randomBytes(32).toString("hex");
      const tokenHash = hashResetToken(rawToken);
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

      await db.insert(passwordResetTokens).values({
        userId: user.id,
        token: tokenHash,
        expiresAt,
      });

      const branding = await storage.getBranding();
      if (user.email) {
        sendPasswordResetEmail(user.email, user.firstName, rawToken, emailBranding(branding)).catch((err) => {
          console.error("[email] Password reset email error:", err);
        });
      }
    } catch (error) {
      console.error("Forgot password error:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  });

  app.post("/api/auth/reset-password", passwordResetRateLimit, async (req: Request, res: Response) => {
    try {
      const { token, password } = req.body;

      if (!token || !password) {
        return res.status(400).json({ message: "Token and new password are required" });
      }

      if (password.length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters" });
      }

      const tokenHash = hashResetToken(token);

      const [resetRecord] = await db
        .select()
        .from(passwordResetTokens)
        .where(
          and(
            eq(passwordResetTokens.token, tokenHash),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, new Date())
          )
        );

      if (!resetRecord) {
        return res.status(400).json({ message: "This reset link has expired or is invalid. Please request a new one." });
      }

      const hashedPassword = await bcrypt.hash(password, 10);

      const user = await authStorage.getUser(resetRecord.userId);
      if (!user) {
        return res.status(400).json({ message: "Account not found" });
      }

      await authStorage.upsertUser({
        ...user,
        password: hashedPassword,
      });

      await db
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(eq(passwordResetTokens.id, resetRecord.id));

      // Invalidate any other unused reset tokens for this user so a stale link
      // (e.g. from a phishing attempt) cannot be used after reset.
      await db
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(passwordResetTokens.userId, resetRecord.userId),
            isNull(passwordResetTokens.usedAt)
          )
        );

      // Revoke ALL existing sessions for this user. Anyone with a stolen
      // session cookie is now signed out and must re-authenticate with the
      // new password. Fail closed: if revocation fails we surface a 500 so
      // the security guarantee is not silently broken — the password change
      // has already been persisted, so the user can still log in with the
      // new password on retry.
      await revokeAllSessionsForUser(resetRecord.userId);

      res.json({ message: "Password reset successfully. You can now sign in." });
    } catch (error) {
      console.error("Reset password error:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  });
}

export const isAuthenticated: RequestHandler = async (req, res, next) => {
  const userId = (req.session as any)?.userId;

  if (!userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const user = await authStorage.getUser(userId);
  if (!user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  (req as any).userId = user.id;
  (req as any).userRecord = user;
  next();
};

export const isSuperAdmin: RequestHandler = async (req, res, next) => {
  const userId = (req.session as any)?.userId;

  if (!userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const user = await authStorage.getUser(userId);
  if (!user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  if (user.role !== "superAdmin") {
    return res.status(403).json({ message: "Access denied. Super admin privileges required." });
  }

  (req as any).userId = user.id;
  (req as any).userRecord = user;
  next();
};
