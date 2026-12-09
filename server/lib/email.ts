import nodemailer, { type Transporter } from "nodemailer";
import type { BrandConfig } from "@shared/brand-config";
import { DEFAULT_BRAND_CONFIG } from "@shared/brand-config";

const GMAIL_USER = process.env.GMAIL_USER;
const GMAIL_APP_PASSWORD = process.env.GMAIL_APP_PASSWORD;
const EMAIL_SENDER_NAME = "Nick@HearMeOut!";

let transporter: Transporter | null = null;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function getAppUrl(): string {
  const domains = process.env.REPLIT_DOMAINS || process.env.REPL_SLUG;
  if (domains) {
    const domain = domains.split(",")[0];
    return `https://${domain}`;
  }
  return "https://justhearmeout.app";
}

// Re-exported so other modules (e.g. share-link generation) can build
// absolute URLs from a trusted origin instead of the request Host header,
// which is attacker-controlled.
export function getCanonicalAppUrl(): string {
  return getAppUrl();
}

function getTransporter(): Transporter | null {
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD) {
    console.warn("[email] GMAIL_USER or GMAIL_APP_PASSWORD not configured — emails will be skipped");
    return null;
  }

  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 587,
      secure: false,
      requireTLS: true,
      auth: {
        user: GMAIL_USER,
        pass: GMAIL_APP_PASSWORD,
      },
    });
  }

  return transporter;
}

export async function sendEmail(
  to: string,
  subject: string,
  html: string,
  fromName?: string
): Promise<boolean> {
  if (!isValidEmail(to)) {
    console.warn(`[email] Invalid recipient address: ${to}`);
    return false;
  }

  const t = getTransporter();
  if (!t) return false;

  const senderName = escapeHtml(EMAIL_SENDER_NAME);

  try {
    await t.sendMail({
      from: `"${senderName}" <${GMAIL_USER}>`,
      to,
      subject,
      html,
    });
    console.log(`[email] Sent "${subject}" to ${to}`);
    return true;
  } catch (error) {
    console.error(`[email] Failed to send "${subject}" to ${to}:`, error);
    return false;
  }
}

export async function sendLegacyVoiceContactInvite(
  to: string,
  speakerName: string,
  claimUrl: string,
): Promise<boolean> {
  const name = escapeHtml(speakerName || "someone you know");
  const url = escapeHtml(claimUrl);
  return sendEmail(
    to,
    "You were named as a Legacy Voice contact",
    `<p>${name} named you as a contact who may request access to their recorded memories in Legacy Voice.</p>
     <p>Accept this invitation while signed in with this email address:</p>
     <p><a href="${url}">Review invitation</a></p>
     <p>This invitation does not activate access. Any request requires proof review by an administrator, and access requires a separate subscription.</p>`,
  );
}

export async function sendLegacyVoiceActivationDecision(
  to: string,
  speakerName: string,
  approved: boolean,
  note?: string | null,
): Promise<boolean> {
  const name = escapeHtml(speakerName || "the speaker");
  const safeNote = note ? `<p>Review note: ${escapeHtml(note)}</p>` : "";
  const outcome = approved ? "approved" : "declined";
  const accessMessage = approved
    ? "The account is now a memorial account. Named contacts can sign in and review access options."
    : "The account has not been activated. You may contact support if you believe this decision needs review.";
  return sendEmail(
    to,
    `Legacy Voice activation request ${outcome}`,
    `<p>Your request concerning ${name}'s Legacy Voice was ${outcome} by an administrator.</p>
     <p>${accessMessage}</p>${safeNote}`,
  );
}

export async function sendWelcomeEmail(
  to: string,
  firstName: string | null,
  brand?: Partial<BrandConfig>
): Promise<boolean> {
  const b = { ...DEFAULT_BRAND_CONFIG, ...brand };
  const name = escapeHtml(firstName || "there");
  const appName = escapeHtml(b.appName);
  const tagline = escapeHtml(b.tagline);
  const subtitle = escapeHtml(b.subtitle);
  const appUrl = getAppUrl();
  const logoUrl = `${appUrl}/logo-email.png`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0; padding:0; background-color:#f0f4f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f0f4f8; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
          <!-- Logo Banner -->
          <tr>
            <td style="background: linear-gradient(135deg, ${b.primaryColor} 0%, ${b.secondaryColor} 100%); padding: 40px 32px; text-align:center; border-radius:16px 16px 0 0;">
              <img src="${escapeHtml(logoUrl)}" alt="${appName}" style="height:72px; width:auto; margin-bottom:12px;" />
              <p style="color:rgba(255,255,255,0.95); margin:0; font-size:16px; font-weight:500; letter-spacing:0.3px;">${tagline}</p>
            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td style="background-color:#ffffff; padding: 40px 32px 32px;">
              <h1 style="margin:0 0 8px; font-size:26px; color:#18181b; font-weight:700;">Welcome, ${name}!</h1>
              <p style="margin:0 0 28px; font-size:15px; line-height:1.6; color:#71717a;">
                Your account is ready. Here's what you can do with ${appName}:
              </p>

              <!-- Feature List -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;">
                <tr>
                  <td style="padding:14px 16px; background-color:#f8fafc; border-radius:10px; margin-bottom:8px;">
                    <table cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="width:36px; vertical-align:top; padding-top:2px;">
                          <div style="width:28px; height:28px; background-color:${b.primaryColor}; border-radius:8px; text-align:center; line-height:28px; font-size:14px;">&#127908;</div>
                        </td>
                        <td style="padding-left:12px;">
                          <p style="margin:0; font-size:14px; font-weight:600; color:#18181b;">Record Memories</p>
                          <p style="margin:2px 0 0; font-size:13px; color:#71717a;">Capture voice and video recordings</p>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr><td style="height:8px;"></td></tr>
                <tr>
                  <td style="padding:14px 16px; background-color:#f8fafc; border-radius:10px;">
                    <table cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="width:36px; vertical-align:top; padding-top:2px;">
                          <div style="width:28px; height:28px; background-color:${b.secondaryColor}; border-radius:8px; text-align:center; line-height:28px; font-size:14px;">&#9997;&#65039;</div>
                        </td>
                        <td style="padding-left:12px;">
                          <p style="margin:0; font-size:14px; font-weight:600; color:#18181b;">AI Transcription</p>
                          <p style="margin:2px 0 0; font-size:13px; color:#71717a;">Automatic speech-to-text for every recording</p>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr><td style="height:8px;"></td></tr>
                <tr>
                  <td style="padding:14px 16px; background-color:#f8fafc; border-radius:10px;">
                    <table cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="width:36px; vertical-align:top; padding-top:2px;">
                          <div style="width:28px; height:28px; background-color:${b.primaryColor}; border-radius:8px; text-align:center; line-height:28px; font-size:14px;">&#128197;</div>
                        </td>
                        <td style="padding-left:12px;">
                          <p style="margin:0; font-size:14px; font-weight:600; color:#18181b;">Timeline & Sharing</p>
                          <p style="margin:2px 0 0; font-size:13px; color:#71717a;">Organize stories and share with loved ones</p>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- CTA Button -->
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center">
                    <a href="${appUrl}/record" style="display:inline-block; background: linear-gradient(135deg, ${b.primaryColor}, ${b.secondaryColor}); color:#ffffff; text-decoration:none; padding:14px 40px; border-radius:10px; font-size:16px; font-weight:600; letter-spacing:0.3px;">
                      Start Recording
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#fafafa; padding: 24px 32px; border-top:1px solid #e4e4e7; border-radius:0 0 16px 16px; text-align:center;">
              <p style="margin:0 0 4px; font-size:13px; color:#71717a; font-style:italic;">
                ${subtitle}
              </p>
              <p style="margin:0; font-size:12px; color:#a1a1aa;">
                Free to start &mdash; 5 recordings a month, no credit card
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return sendEmail(to, "Welcome to HearMeOut!", html, b.appName);
}

export async function sendGiftEmail(
  to: string,
  giftCode: string,
  months: number,
  senderName: string | null,
  brand?: Partial<BrandConfig>
): Promise<boolean> {
  const b = { ...DEFAULT_BRAND_CONFIG, ...brand };
  const appName = escapeHtml(b.appName);
  const appUrl = getAppUrl();
  const redeemLink = `${appUrl}/redeem?code=${giftCode}`;
  const sender = escapeHtml(senderName || "Someone");
  const monthLabel = months === 1 ? "1 month" : `${months} months`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0; padding:0; background-color:#f0f4f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f0f4f8; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
          <tr>
            <td style="background: linear-gradient(135deg, ${b.primaryColor} 0%, ${b.secondaryColor} 100%); padding: 40px 32px; text-align:center; border-radius:16px 16px 0 0;">
              <div style="font-size:48px; margin-bottom:12px;">🎁</div>
              <h1 style="margin:0; font-size:24px; color:#ffffff; font-weight:700;">You've received a gift!</h1>
              <p style="color:rgba(255,255,255,0.9); margin:8px 0 0; font-size:15px;">${sender} gave you ${monthLabel} of ${appName} Premium</p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#ffffff; padding: 40px 32px 32px;">
              <p style="margin:0 0 24px; font-size:15px; line-height:1.6; color:#71717a;">
                Your gift gives you full premium access — unlimited recordings, AI transcriptions, family spaces, and more.
              </p>
              <div style="background-color:#f8fafc; border-radius:12px; padding:20px; text-align:center; margin-bottom:28px; border:2px dashed #e4e4e7;">
                <p style="margin:0 0 8px; font-size:13px; color:#71717a; text-transform:uppercase; letter-spacing:1px; font-weight:600;">Your Gift Code</p>
                <p style="margin:0; font-size:28px; font-weight:700; color:#18181b; letter-spacing:4px; font-family:monospace;">${escapeHtml(giftCode)}</p>
              </div>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
                <tr>
                  <td align="center">
                    <a href="${redeemLink}" style="display:inline-block; background: linear-gradient(135deg, ${b.primaryColor}, ${b.secondaryColor}); color:#ffffff; text-decoration:none; padding:14px 40px; border-radius:10px; font-size:16px; font-weight:600;">
                      Redeem Your Gift
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0; font-size:13px; color:#a1a1aa; text-align:center;">
                Or visit ${escapeHtml(appUrl)}/redeem and enter the code above.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#fafafa; padding: 24px 32px; border-top:1px solid #e4e4e7; border-radius:0 0 16px 16px; text-align:center;">
              <p style="margin:0; font-size:12px; color:#a1a1aa;">
                ${appName} &mdash; Tell Your Story. Share Your Legacy.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return sendEmail(to, `🎁 You've received a ${monthLabel} gift of ${appName} Premium!`, html, b.appName);
}

export async function sendPasswordResetEmail(
  to: string,
  firstName: string | null,
  resetToken: string,
  brand?: Partial<BrandConfig>
): Promise<boolean> {
  const b = { ...DEFAULT_BRAND_CONFIG, ...brand };
  const appName = escapeHtml(b.appName);
  const appUrl = getAppUrl();
  const logoUrl = `${appUrl}/logo-email.png`;
  const resetLink = `${appUrl}/auth?mode=reset&token=${resetToken}`;
  const name = escapeHtml(firstName || "there");

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0; padding:0; background-color:#f0f4f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f0f4f8; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
          <tr>
            <td style="background: linear-gradient(135deg, ${b.primaryColor} 0%, ${b.secondaryColor} 100%); padding: 40px 32px; text-align:center; border-radius:16px 16px 0 0;">
              <img src="${escapeHtml(logoUrl)}" alt="${appName}" style="height:72px; width:auto; margin-bottom:12px;" />
            </td>
          </tr>
          <tr>
            <td style="background-color:#ffffff; padding: 40px 32px 32px;">
              <h1 style="margin:0 0 8px; font-size:24px; color:#18181b; font-weight:700;">Reset Your Password</h1>
              <p style="margin:0 0 24px; font-size:15px; line-height:1.6; color:#71717a;">
                Hi ${name}, we received a request to reset your password. Click the button below to create a new one.
              </p>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
                <tr>
                  <td align="center">
                    <a href="${resetLink}" style="display:inline-block; background: linear-gradient(135deg, ${b.primaryColor}, ${b.secondaryColor}); color:#ffffff; text-decoration:none; padding:14px 40px; border-radius:10px; font-size:16px; font-weight:600;">
                      Reset Password
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px; font-size:13px; line-height:1.6; color:#a1a1aa;">
                This link expires in 1 hour. If you didn't request a password reset, you can safely ignore this email.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#fafafa; padding: 24px 32px; border-top:1px solid #e4e4e7; border-radius:0 0 16px 16px; text-align:center;">
              <p style="margin:0; font-size:12px; color:#a1a1aa;">
                ${appName} &mdash; ${escapeHtml(b.subtitle)}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return sendEmail(to, `Reset your ${appName} password`, html, b.appName);
}

export async function sendAccountDeletionScheduledEmail(
  to: string,
  deletionDate: Date,
  cancelToken?: string,
  brand?: Partial<BrandConfig>
): Promise<boolean> {
  const b = { ...DEFAULT_BRAND_CONFIG, ...brand };
  const appName = escapeHtml(b.appName);
  const appUrl = getAppUrl();
  const logoUrl = `${appUrl}/logo-email.png`;
  const cancelUrl = cancelToken
    ? `${appUrl}/api/account/cancel-deletion/${encodeURIComponent(cancelToken)}`
    : `${appUrl}/settings/account`;
  const dateStr = deletionDate.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0; padding:0; background-color:#f0f4f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f0f4f8; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
          <tr>
            <td style="background: linear-gradient(135deg, ${b.primaryColor} 0%, ${b.secondaryColor} 100%); padding: 32px 32px 24px; text-align:center; border-radius:16px 16px 0 0;">
              <img src="${escapeHtml(logoUrl)}" alt="${appName}" style="height:56px; width:auto; margin-bottom:8px;" />
              <h1 style="margin:8px 0 0; font-size:22px; color:#ffffff; font-weight:700;">Account deletion scheduled</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color:#ffffff; padding: 32px;">
              <p style="margin:0 0 16px; font-size:15px; line-height:1.6; color:#3f3f46;">
                We received a request to delete your ${appName} account. Your account and all of its recordings will be permanently removed on:
              </p>
              <div style="background-color:#fef3c7; border-left:4px solid #f59e0b; padding:14px 16px; border-radius:6px; margin-bottom:24px;">
                <p style="margin:0; font-size:15px; font-weight:600; color:#78350f;">${escapeHtml(dateStr)}</p>
              </div>
              <p style="margin:0 0 24px; font-size:14px; line-height:1.6; color:#52525b;">
                If you didn't request this, or you've changed your mind, you can cancel the deletion any time before that date.
              </p>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
                <tr>
                  <td align="center">
                    <a href="${cancelUrl}" style="display:inline-block; background: linear-gradient(135deg, ${b.primaryColor}, ${b.secondaryColor}); color:#ffffff; text-decoration:none; padding:14px 36px; border-radius:10px; font-size:15px; font-weight:600;">
                      Cancel Deletion
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:16px 0 0; font-size:12px; color:#a1a1aa; text-align:center;">
                Or visit ${escapeHtml(cancelUrl)}
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#fafafa; padding: 20px 32px; border-top:1px solid #e4e4e7; border-radius:0 0 16px 16px; text-align:center;">
              <p style="margin:0; font-size:12px; color:#a1a1aa;">${appName}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return sendEmail(to, `Your ${appName} account is scheduled for deletion`, html, b.appName);
}

export async function sendAccountDeletionCancelledEmail(
  to: string,
  brand?: Partial<BrandConfig>
): Promise<boolean> {
  const b = { ...DEFAULT_BRAND_CONFIG, ...brand };
  const appName = escapeHtml(b.appName);
  const appUrl = getAppUrl();
  const logoUrl = `${appUrl}/logo-email.png`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0; padding:0; background-color:#f0f4f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f0f4f8; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
          <tr>
            <td style="background: linear-gradient(135deg, ${b.primaryColor} 0%, ${b.secondaryColor} 100%); padding: 32px 32px 24px; text-align:center; border-radius:16px 16px 0 0;">
              <img src="${escapeHtml(logoUrl)}" alt="${appName}" style="height:56px; width:auto; margin-bottom:8px;" />
              <h1 style="margin:8px 0 0; font-size:22px; color:#ffffff; font-weight:700;">Welcome back!</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color:#ffffff; padding: 32px;">
              <p style="margin:0 0 16px; font-size:15px; line-height:1.6; color:#3f3f46;">
                Your account deletion has been cancelled. Your ${appName} account and all of your recordings are safe.
              </p>
              <p style="margin:0 0 24px; font-size:14px; line-height:1.6; color:#52525b;">
                If you didn't cancel this yourself, please change your password right away and review your recent activity.
              </p>
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center">
                    <a href="${appUrl}" style="display:inline-block; background: linear-gradient(135deg, ${b.primaryColor}, ${b.secondaryColor}); color:#ffffff; text-decoration:none; padding:14px 36px; border-radius:10px; font-size:15px; font-weight:600;">
                      Open ${appName}
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="background-color:#fafafa; padding: 20px 32px; border-top:1px solid #e4e4e7; border-radius:0 0 16px 16px; text-align:center;">
              <p style="margin:0; font-size:12px; color:#a1a1aa;">${appName}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return sendEmail(to, `Your ${appName} account deletion was cancelled`, html, b.appName);
}

export async function sendMemoirShareEmail(
  to: string,
  senderName: string | null,
  downloadUrl: string,
  recordingCount: number,
  format: string,
  expiresAt: Date,
  personalMessage: string | null,
  brand?: Partial<BrandConfig>
): Promise<boolean> {
  const b = { ...DEFAULT_BRAND_CONFIG, ...brand };
  const appName = escapeHtml(b.appName);
  const sender = escapeHtml(senderName || "Someone");
  const fmt = escapeHtml(format.toUpperCase());
  const expiresStr = expiresAt.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
  const escapedMsg = personalMessage ? escapeHtml(personalMessage).replace(/\n/g, "<br>") : null;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0; padding:0; background-color:#f0f4f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f0f4f8; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
          <tr>
            <td style="background: linear-gradient(135deg, ${b.primaryColor} 0%, ${b.secondaryColor} 100%); padding: 40px 32px; text-align:center; border-radius:16px 16px 0 0;">
              <div style="font-size:42px; margin-bottom:8px;">📖</div>
              <h1 style="margin:0; font-size:22px; color:#ffffff; font-weight:700;">${sender} shared a memoir with you</h1>
              <p style="color:rgba(255,255,255,0.9); margin:8px 0 0; font-size:14px;">${recordingCount} recording${recordingCount !== 1 ? "s" : ""} compiled into a ${fmt} document</p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#ffffff; padding: 36px 32px 28px;">
              ${escapedMsg ? `<div style="background-color:#f8fafc; border-left:3px solid ${b.primaryColor}; padding:14px 16px; border-radius:6px; margin-bottom:24px;">
                <p style="margin:0; font-size:14px; line-height:1.6; color:#3f3f46; font-style:italic;">${escapedMsg}</p>
              </div>` : ""}
              <p style="margin:0 0 24px; font-size:15px; line-height:1.6; color:#52525b;">
                Click below to download the memoir. The link will work until <strong>${escapeHtml(expiresStr)}</strong>.
              </p>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
                <tr>
                  <td align="center">
                    <a href="${escapeHtml(downloadUrl)}" style="display:inline-block; background: linear-gradient(135deg, ${b.primaryColor}, ${b.secondaryColor}); color:#ffffff; text-decoration:none; padding:14px 36px; border-radius:10px; font-size:15px; font-weight:600;">
                      Download Memoir
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0; font-size:12px; color:#a1a1aa; text-align:center; word-break:break-all;">
                Or copy this link into your browser:<br>
                <span style="color:#71717a;">${escapeHtml(downloadUrl)}</span>
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#fafafa; padding: 20px 32px; border-top:1px solid #e4e4e7; border-radius:0 0 16px 16px; text-align:center;">
              <p style="margin:0; font-size:12px; color:#a1a1aa;">
                Sent via ${appName}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return sendEmail(to, `${sender} shared a memoir with you on ${appName}`, html, b.appName);
}
