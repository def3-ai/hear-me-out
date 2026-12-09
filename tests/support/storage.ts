/**
 * Disposable persistence adapter for route/browser integration tests.
 * Real route authorization, sessions, bcrypt, ZIP export and processing run.
 * Unknown storage calls fail rather than silently producing permissive data.
 */
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import {
  deleteRecordingMediaObject,
  type RecordingMediaKind,
  type RecordingMediaReference,
} from "./recording-media";
import { FREE_TIER_MONTHLY_LIMIT } from "../../shared/schema";
import {
  DEFAULT_RECORDING_TIME_ZONE,
  getCalendarMonthWindow,
  isValidTimeZone,
  makeRecordingQuotaUsage,
  RecordingLimitReachedError,
} from "../../server/recording-quota";
import { DEFAULT_BRAND_CONFIG } from "../../shared/brand-config";

type Row = Record<string, any>;
export const users = new Map<string, Row>();
const recordings = new Map<number, Row>();
const spaces = new Map<number, Row>();
const members = new Map<string, Row>();
const invites = new Map<number, Row>();
const subscriptions = new Map<string, Row>();
const gifts = new Map<number, Row>();
const payments = new Map<string, Row>();
const mediaReferences = new Map<string, RecordingMediaReference>();
let branding: Row | null = null;
const claimedOrders = new Set<string>();
const onboarding = new Set<string>();
const logs: Row[] = [];
let nextId = 1;
const quotaLocks = new Map<string, Promise<void>>();
const recordingQuotaTimeOverrides = new Map<string, Date>();
let recordingUsageBarrier: {
  ownerId: string;
  participants: number;
  arrivals: number;
  promise: Promise<void>;
  release: () => void;
  timeout: NodeJS.Timeout;
} | null = null;
const key = (spaceId: number, userId: string) => `${spaceId}:${userId}`;
const mediaKey = (recordingId: number, kind: RecordingMediaKind) => `${recordingId}:${kind}`;
const values = (map: Map<any, Row>) => [...map.values()];
const create = (map: Map<number, Row>, data: Row) => {
  const row = { id: nextId++, createdAt: new Date(), ...data };
  map.set(row.id, row);
  return row;
};

export function armRecordingUsageBarrier(ownerId: string, participants: number) {
  if (recordingUsageBarrier) throw new Error("A recording usage barrier is already armed");
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  const barrier = {
    ownerId,
    participants,
    arrivals: 0,
    promise,
    release,
    timeout: setTimeout(() => {
      if (recordingUsageBarrier === barrier) recordingUsageBarrier = null;
      release();
    }, 15_000),
  };
  barrier.timeout.unref();
  recordingUsageBarrier = barrier;
}

async function waitAtRecordingUsageBarrier(ownerId: string) {
  const barrier = recordingUsageBarrier;
  if (!barrier || barrier.ownerId !== ownerId) return;
  barrier.arrivals += 1;
  if (barrier.arrivals >= barrier.participants) {
    recordingUsageBarrier = null;
    clearTimeout(barrier.timeout);
    barrier.release();
  }
  await barrier.promise;
}

async function withQuotaLock<T>(ownerId: string, action: () => Promise<T>): Promise<T> {
  const previous = quotaLocks.get(ownerId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  const queued = previous.then(() => current);
  quotaLocks.set(ownerId, queued);
  await previous;
  try {
    return await action();
  } finally {
    release();
    if (quotaLocks.get(ownerId) === queued) quotaLocks.delete(ownerId);
  }
}

export function setRecordingQuotaTime(ownerId: string, now?: Date) {
  if (now) recordingQuotaTimeOverrides.set(ownerId, new Date(now));
  else recordingQuotaTimeOverrides.delete(ownerId);
}

function recordingUsage(ownerId: string, now?: Date) {
  const account = users.get(ownerId);
  const timeZone = isValidTimeZone(account?.timeZone) ? account.timeZone : DEFAULT_RECORDING_TIME_ZONE;
  const window = getCalendarMonthWindow(now ?? recordingQuotaTimeOverrides.get(ownerId) ?? new Date(), timeZone);
  const ownedSpaceIds = new Set(values(spaces).filter(space => space.ownerId === ownerId).map(space => space.id));
  const used = values(recordings).filter(recording =>
    recording.createdAt >= window.start &&
    recording.createdAt < window.end &&
    ((recording.ownerId === ownerId && recording.spaceId == null) || ownedSpaceIds.has(recording.spaceId)),
  ).length;
  return makeRecordingQuotaUsage({
    used,
    isPremium: subscriptions.get(ownerId)?.status === "active",
    timeZone,
    resetAt: window.end,
  });
}

export const ADMIN = {
  email: "admin-fixture@example.test",
  password: "Synthetic-admin-password-123!",
  // Published synthetic fixture, never a real user's enrollment secret.
  totpSecret: "JBSWY3DPEHPK3PXP",
};

export const authStorage = {
  async getUser(id: string) { return users.get(id); },
  async getUserByEmail(email: string) { return values(users).find(u => u.email === email); },
  async upsertUser(data: Row) {
    const id = data.id || crypto.randomUUID();
    const row = {
      id, role: "user", totpEnabled: false, totpSecret: null,
      createdAt: new Date(), updatedAt: new Date(), deletionScheduledAt: null,
      ...users.get(id), ...data,
    };
    users.set(id, row);
    return row;
  },
};

export async function seedAdmin() {
  await authStorage.upsertUser({
    email: ADMIN.email, password: await bcrypt.hash(ADMIN.password, 10),
    role: "superAdmin", totpEnabled: true, totpSecret: ADMIN.totpSecret,
  });
}

function newDefaultBranding(): Row {
  return {
    id: 1,
    appName: DEFAULT_BRAND_CONFIG.appName,
    tagline: DEFAULT_BRAND_CONFIG.tagline,
    subtitle: DEFAULT_BRAND_CONFIG.subtitle,
    primaryColor: DEFAULT_BRAND_CONFIG.primaryColor,
    secondaryColor: DEFAULT_BRAND_CONFIG.secondaryColor,
    logoUrl: DEFAULT_BRAND_CONFIG.logoUrl,
    faviconUrl: DEFAULT_BRAND_CONFIG.faviconUrl,
    heroSlides: null,
    featuresContent: null,
    benefitsContent: null,
    caseStudyContent: null,
    trialDays: DEFAULT_BRAND_CONFIG.trialDays,
    poweredByVisible: DEFAULT_BRAND_CONFIG.poweredByVisible,
    documentClientName: null,
    documentAuthor: null,
    updatedAt: new Date(),
  };
}

export function seedTestBranding(data: Row | null) {
  branding = data ? { ...newDefaultBranding(), ...data } : null;
}

export function getTestBranding() {
  return branding ? { ...branding } : null;
}

const methods = {
  getUserById: authStorage.getUser,
  async getAllUsers() {
    return values(users).map(({ password, totpSecret, ...user }) => user);
  },
  async updateUserRole(id: string, role: string) {
    const row = users.get(id);
    if (row) row.role = role;
    return row;
  },
  async getBranding() { return getTestBranding() ?? undefined; },
  async updateBranding(data: Row) {
    branding = { ...(branding ?? newDefaultBranding()), ...data, updatedAt: new Date() };
    return { ...branding };
  },
  async getSystemConfig() { return undefined; },
  async getSubscription(id: string) { return subscriptions.get(id); },
  async createOrUpdateSubscription(data: Row) {
    const row = { status: "free", monthlyRecordingCount: 0, hasVideoAccess: false,
      ...subscriptions.get(data.userId), ...data };
    subscriptions.set(data.userId, row);
    return row;
  },
  async getRecordingUsage(userId: string, now?: Date) {
    const usage = recordingUsage(userId, now);
    await waitAtRecordingUsageBarrier(userId);
    return usage;
  },
  async setUserTimeZone(userId: string, timeZone: string, onlyIfUnset = false) {
    const row = users.get(userId);
    if (row && (!onlyIfUnset || row.timeZone == null)) row.timeZone = timeZone;
  },
  async getSpaceOwnerId(spaceId: number) { return spaces.get(spaceId)?.ownerId; },
  async claimStripeCheckoutSession(sessionId: string, userId: string, payment: Row, subscription?: Row, gift?: Row) {
    if (claimedOrders.has(sessionId)) return { claimed: false };
    claimedOrders.add(sessionId);
    payments.set(sessionId, { ...payment, sessionId, userId, paidAt: new Date() });
    if (gift) return { claimed: true, gift: create(gifts, {
      purchasedAt: new Date(), redeemedBy: null, redeemedAt: null, ...gift,
    }) };
    if (subscription) await methods.createOrUpdateSubscription({ ...subscription, userId });
    return { claimed: true };
  },
  async getGiftByCode(code: string) { return values(gifts).find(g => g.code === code.toUpperCase()); },
  async getGiftByCheckoutSession(sessionId: string, purchaserId: string) {
    return values(gifts).find(g => g.stripeSessionId === sessionId && g.purchaserId === purchaserId);
  },
  async markGiftSent(id: number) { gifts.get(id)!.status = "sent"; },
  async redeemGift(code: string, userId: string) {
    const gift = values(gifts).find(g => g.code === code.toUpperCase());
    if (!gift) return { success: false, error: "Invalid gift code" };
    if (gift.status === "redeemed") return { success: false, error: "This gift has already been redeemed" };
    if (gift.expiresAt < new Date()) return { success: false, error: "This gift has expired" };
    if (gift.purchaserId === userId) return { success: false, error: "You cannot redeem your own gift" };
    Object.assign(gift, { status: "redeemed", redeemedBy: userId, redeemedAt: new Date() });
    const existing = subscriptions.get(userId);
    const start = existing?.status === "active" && existing.currentPeriodEnd > new Date()
      ? existing.currentPeriodEnd.getTime() : Date.now();
    await methods.createOrUpdateSubscription({ userId, status: "active",
      currentPeriodStart: new Date(), currentPeriodEnd: new Date(start + gift.months * 30 * 86400000) });
    return { success: true, gift };
  },
  async getBillingHistory(userId: string) {
    return { subscription: subscriptions.get(userId),
      giftsSent: values(gifts).filter(g => g.purchaserId === userId),
      giftsReceived: values(gifts).filter(g => g.redeemedBy === userId),
      payments: values(payments).filter(p => p.userId === userId).map(p => ({
        sessionId: p.sessionId, paidAt: p.paidAt, months: p.giftMonths,
        type: p.productKey.startsWith("gift_") ? "gift" : p.productKey === "video_upgrade" ? "video" :
          p.productKey === "premium_annual" ? "annual" : "monthly",
      })) };
  },
  async getUserStorageUsage(userId: string) {
    const owned = values(recordings).filter(r => r.ownerId === userId);
    let totalBytes = 0;
    for (const recording of owned) {
      for (const kind of ["audio", "video"] as const) {
        const reference = mediaReferences.get(mediaKey(recording.id, kind));
        const legacyData = kind === "audio" ? recording.audioData : recording.videoData;
        totalBytes += reference?.byteSize ?? (legacyData ? Buffer.from(legacyData, "base64").length : 0);
      }
    }
    return { totalBytes, recordingCount: owned.length };
  },
  async createRecording(data: Row) {
    return create(recordings, {
      title: "Untitled Recording", recordedAt: new Date(), mediaType: "audio",
      transcription: null, aiSummary: null, aiTitle: null, visibility: "private", ...data,
    });
  },
  async createRecordingWithMedia(data: Row, media: RecordingMediaReference) {
    const recording = await methods.createRecording({ ...data, audioData: null, videoData: null });
    mediaReferences.set(mediaKey(recording.id, media.kind), media);
    return recording;
  },
  async createRecordingWithMediaWithinQuota(ownerId: string, data: Row, media: RecordingMediaReference) {
    return withQuotaLock(ownerId, async () => {
      const usage = recordingUsage(ownerId);
      if (!usage.canRecord) throw new RecordingLimitReachedError(usage);
      return methods.createRecordingWithMedia(data, media);
    });
  },
  async getRecordingByClientUploadKey(ownerId: string, key: string) {
    const recording = values(recordings).find(recording =>
      recording.ownerId === ownerId && recording.clientUploadKey === key,
    );
    return recording ? { ...recording, clientUploadKey: null } : undefined;
  },
  async createRecordingWithMediaIdempotentlyWithinQuota(
    quotaOwnerId: string,
    clientUploadKey: string,
    data: Row,
    media: RecordingMediaReference,
  ) {
    return withQuotaLock(quotaOwnerId, async () => {
      const existing = await methods.getRecordingByClientUploadKey(data.ownerId, clientUploadKey);
      if (existing) return { recording: existing, created: false };
      const usage = recordingUsage(quotaOwnerId);
      if (!usage.canRecord) throw new RecordingLimitReachedError(usage);
      const recording = await methods.createRecordingWithMedia({
        ...data,
        clientUploadKey,
      }, media);
      return { recording: { ...recording, clientUploadKey: null }, created: true };
    });
  },
  async getRecordingByGuestSubmissionKey(key: string) {
    return values(recordings).find(recording => recording.guestSubmissionKey === key);
  },
  async getGuestRecordingProcessingStatus(key: string) {
    const recording = values(recordings).find(row => row.guestSubmissionKey === key);
    return recording
      ? { spaceId: recording.spaceId ?? null, processingStatus: recording.processingStatus ?? null }
      : undefined;
  },
  async createGuestRecording(data: Row) {
    const existing = await methods.getRecordingByGuestSubmissionKey(data.guestSubmissionKey);
    if (existing) return { recording: existing, created: false };
    return { recording: await methods.createRecording(data), created: true };
  },
  async createGuestRecordingWithMedia(data: Row, media: RecordingMediaReference) {
    const existing = values(recordings).find(row => row.guestSubmissionKey === data.guestSubmissionKey);
    if (existing) return { recording: existing, created: false };
    const recording = await methods.createRecording({ ...data, audioData: null, videoData: null });
    mediaReferences.set(mediaKey(recording.id, media.kind), media);
    return { recording, created: true };
  },
  async createGuestRecordingWithMediaWithinQuota(ownerId: string, data: Row, media: RecordingMediaReference) {
    return withQuotaLock(ownerId, async () => {
      const existing = values(recordings).find(row => row.guestSubmissionKey === data.guestSubmissionKey);
      if (existing) return { recording: existing, created: false };
      const usage = recordingUsage(ownerId);
      if (!usage.canRecord) throw new RecordingLimitReachedError(usage);
      return methods.createGuestRecordingWithMedia(data, media);
    });
  },
  async getRecording(id: number) { return recordings.get(id); },
  async getRecordingMediaInfo(recordingId: number, kind: RecordingMediaKind) {
    const reference = mediaReferences.get(mediaKey(recordingId, kind));
    if (reference) return { reference };
    const recording = recordings.get(recordingId);
    return { legacyData: kind === "audio" ? recording?.audioData : recording?.videoData };
  },
  async getRecordingMediaReferences(recordingId: number) {
    return [...mediaReferences.entries()]
      .filter(([key]) => key.startsWith(`${recordingId}:`))
      .map(([, reference]) => reference);
  },
  async getRecordingMediaAvailability(recordingIds: number[]) {
    const result = new Map<number, { audio: boolean; video: boolean }>();
    for (const id of recordingIds) {
      const recording = recordings.get(id);
      const audioRef = mediaReferences.get(mediaKey(id, "audio"));
      const videoRef = mediaReferences.get(mediaKey(id, "video"));
      result.set(id, {
        audio: !!audioRef || !!recording?.audioData,
        video: !!videoRef || !!recording?.videoData,
      });
    }
    return result;
  },
  async hasRecordingMedia(recordingId: number) {
    const present = await methods.getRecordingMediaAvailability([recordingId]);
    const media = present.get(recordingId);
    return !!media && (media.audio || media.video);
  },
  async updateRecording(id: number, data: Row) {
    const row = recordings.get(id);
    if (row) Object.assign(row, data);
    return row;
  },
  async deleteRecording(id: number) {
    for (const [key, reference] of mediaReferences) {
      if (!key.startsWith(`${id}:`)) continue;
      await deleteRecordingMediaObject(reference.objectKey);
      mediaReferences.delete(key);
    }
    recordings.delete(id);
  },
  async getRecordingsByOwner(userId: string, filters: Row = {}) {
    const owned = values(recordings).filter(r => r.ownerId === userId);
    return { items: owned.slice(0, filters.limit || 100), nextCursor: null };
  },
  async getSharedRecordings() { return []; },
  async canAccessRecording(userId: string, id: number) {
    const row = recordings.get(id);
    return !!row && (row.ownerId === userId || members.has(key(row.spaceId, userId)));
  },
  async getCommentsByRecording() { return []; },
  async getTags() { return []; },
  async getTagsForRecording() { return []; },
  async getCollections() { return []; },
  async getCollectionsForRecording() { return []; },
  async getSharesByRecording() { return []; },
  async getOnThisDayRecordings() { return []; },
  async getPrompts() { return []; },
  async getRandomPrompt() { return null; },
  async getDailyPrompt() { return null; },
  async getCaseStudiesByOwner() { return []; },
  async getPushSubscription() { return undefined; },
  async getOnboardingStatus(id: string) { return onboarding.has(id); },
  async completeOnboarding(id: string) { onboarding.add(id); },
  async resetOnboarding(id: string) { onboarding.delete(id); },
  async createSpace(data: Row) { return create(spaces, data); },
  async getSpace(id: number) { return spaces.get(id); },
  async updateSpace(id: number, data: Row) {
    const row = spaces.get(id);
    if (row) Object.assign(row, data);
    return row;
  },
  async deleteSpace(id: number) {
    spaces.delete(id);
    for (const [k, m] of members) if (m.spaceId === id) members.delete(k);
    for (const [k, i] of invites) if (i.spaceId === id) invites.delete(k);
  },
  async addSpaceMember(data: Row) {
    const row = { id: nextId++, joinedAt: new Date(), ...data };
    members.set(key(data.spaceId, data.userId), row);
    return row;
  },
  async getSpaceMember(spaceId: number, userId: string) { return members.get(key(spaceId, userId)); },
  async getSpaceMembers(spaceId: number) {
    return values(members).filter(m => m.spaceId === spaceId)
      .map(m => ({ firstName: users.get(m.userId)?.firstName, email: users.get(m.userId)?.email, ...m }));
  },
  async updateSpaceMemberRole(spaceId: number, userId: string, role: string) {
    const member = members.get(key(spaceId, userId));
    if (member) member.role = role;
  },
  async removeSpaceMember(spaceId: number, userId: string) { members.delete(key(spaceId, userId)); },
  async getSpacesForUser(userId: string) {
    return values(members).filter(m => m.userId === userId)
      .map(m => ({ ...spaces.get(m.spaceId), role: m.role, memberCount: 1 }));
  },
  async getRecentSpaceActivityForUser() { return []; },
  async getSpaceRecordings(spaceId: number) { return values(recordings).filter(r => r.spaceId === spaceId); },
  async createSpaceInvite(data: Row) {
    return create(invites, { token: crypto.randomBytes(24).toString("hex"), isRevoked: false, ...data });
  },
  async getSpaceInvite(token: string) { return values(invites).find(i => i.token === token); },
  async getSpaceInviteById(id: number) { return invites.get(id); },
  async getSpaceInvites(spaceId: number) { return values(invites).filter(i => i.spaceId === spaceId); },
  async revokeSpaceInvite(id: number) { const row = invites.get(id); if (row) row.isRevoked = true; },
  async markInviteUsed() {},
  async createAuditLog(data: Row) { logs.push(data); return data; },
  async getAuditLogs() { return logs; },
  async scheduleAccountDeletion(id: string) {
    const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    users.get(id)!.deletionScheduledAt = date;
    return date;
  },
  async cancelAccountDeletion(id: string) { users.get(id)!.deletionScheduledAt = null; },
  async getDeletionScheduledAt(id: string) { return users.get(id)?.deletionScheduledAt || null; },
  async deleteUserAccount(id: string) {
    const ownedSpaceIds = values(spaces).filter(space => space.ownerId === id).map(space => space.id);
    const owned = values(recordings).filter(recording =>
      recording.ownerId === id ||
      (ownedSpaceIds.includes(recording.spaceId) && String(recording.ownerId).startsWith("guest:")),
    );
    for (const recording of owned) await methods.deleteRecording(recording.id);
    for (const spaceId of ownedSpaceIds) spaces.delete(spaceId);
    users.delete(id);
  },
};
export const storage = new Proxy(methods, {
  get(target, name) {
    if (!(name in target)) throw new Error(`Test storage adapter missing: ${String(name)}`);
    return target[name as keyof typeof target];
  },
});

// Narrow DB adapter used only by the real 2FA status endpoint. Other SQL fails.
export const pool = {
  async connect(): Promise<never> {
    throw new Error("Legacy Voice database lifecycle checks use the isolated PostgreSQL regression lane");
  },
};
export const db = {
  select() {
    return { from() { return {
      async where(condition: any) {
        const params: any[] = [];
        const visit = (part: any): void => {
          if (part?.queryChunks) part.queryChunks.forEach(visit);
          if (part && "value" in part) params.push(part.value);
        };
        visit(condition);
        return values(users).filter(user => params.includes(user.id));
      },
    }; } };
  },
};
