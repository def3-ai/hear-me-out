import crypto from "crypto";

const TOKEN_VERSION = "v1";

function getSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET is required to sign cancel-deletion tokens");
  }
  return secret;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(str: string): Buffer {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  return Buffer.from(str.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

function sign(payload: string): string {
  const h = crypto.createHmac("sha256", getSecret());
  h.update(payload);
  return b64url(h.digest());
}

export function createCancelDeletionToken(userId: string, scheduledAt: Date): string {
  const scheduledMs = scheduledAt.getTime();
  const payloadJson = JSON.stringify({ v: TOKEN_VERSION, u: userId, s: scheduledMs });
  const payload = b64url(Buffer.from(payloadJson, "utf8"));
  const sig = sign(payload);
  return `${payload}.${sig}`;
}

export interface CancelDeletionTokenPayload {
  userId: string;
  scheduledAt: Date;
}

export function verifyTokenSignature(token: string): CancelDeletionTokenPayload | null {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const idx = token.lastIndexOf(".");
  const payload = token.slice(0, idx);
  const providedSig = token.slice(idx + 1);
  let expectedSig: string;
  try {
    expectedSig = sign(payload);
  } catch {
    return null;
  }
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let parsed: { v?: string; u?: string; s?: number };
  try {
    parsed = JSON.parse(b64urlDecode(payload).toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || parsed.v !== TOKEN_VERSION || typeof parsed.u !== "string" || typeof parsed.s !== "number") {
    return null;
  }

  const maxWindowMs = 7 * 24 * 60 * 60 * 1000;
  if (parsed.s - Date.now() > maxWindowMs + 60_000) return null;
  if (Date.now() > parsed.s) return null;

  return { userId: parsed.u, scheduledAt: new Date(parsed.s) };
}

