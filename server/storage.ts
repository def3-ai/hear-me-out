import { 
  recordings, Recording, InsertRecording,
  recordingMedia, RecordingMedia,
  comments, Comment, InsertComment,
  shares, Share, InsertShare,
  subscriptions, Subscription, InsertSubscription,
  caseStudies, CaseStudy, InsertCaseStudy,
  caseStudyRecordings, CaseStudyRecording, InsertCaseStudyRecording,
  tenantBranding, TenantBranding, InsertTenantBranding,
  agentRuns, AgentRun, InsertAgentRun,
  agentFindings, AgentFinding, InsertAgentFinding,
  documentDownloads, DocumentDownload, InsertDocumentDownload, DocumentType,
  memoirExports, MemoirExport, InsertMemoirExport,
  stripePaymentRecords, StripePaymentRecord,
  tags, Tag, InsertTag,
  collections, Collection, InsertCollection,
  recordingTags,
  collectionRecordings,
  narratives, Narrative, InsertNarrative,
  prompts, Prompt, InsertPrompt,
  pushSubscriptions, PushSubscription, InsertPushSubscription,
  systemConfig, SystemConfig,
  spaces, Space, InsertSpace,
  spaceMembers, SpaceMember, InsertSpaceMember,
  spaceInvites, SpaceInvite, InsertSpaceInvite,
  auditLog, AuditLogEntry, InsertAuditLogEntry,
  gifts, Gift, InsertGift,
  AgentType
} from "@shared/schema";
import { legacyVoiceSelections } from "@shared/schema";
import { db } from "./db";
import { eq, and, desc, or, sql, gte, lt, lte, inArray, asc, getTableColumns, count, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { users } from "@shared/models/auth";
import { conversations, messages } from "@shared/models/chat";
import {
  DEFAULT_RECORDING_TIME_ZONE,
  getCalendarMonthWindow,
  isValidTimeZone,
  makeRecordingQuotaUsage,
  RecordingLimitReachedError,
  type RecordingQuotaUsage,
} from "./recording-quota";
import {
  deleteRecordingMediaObject,
  type RecordingMediaKind,
  type RecordingMediaReference,
} from "./recording-media";

const recordingMetadataSelection = {
  ...getTableColumns(recordings),
  clientUploadKey: sql<string | null>`NULL::text`.as("client_upload_key"),
  audioData: sql<string | null>`NULL::text`.as("audio_data"),
  videoData: sql<string | null>`NULL::text`.as("video_data"),
};

export interface RecordingCursor {
  date: string | null;      // storyDate ISO string, or null
  recordedAt: string;       // recordedAt ISO string (always set)
  id: number;
}

export interface RecordingFilters {
  q?: string;
  from?: string;
  to?: string;
  mediaType?: "audio" | "video";
  tagIds?: number[];
  collectionId?: number;
  limit?: number;
  cursor?: RecordingCursor | null;
}

export interface IStorage {
  createRecording(recording: InsertRecording): Promise<Recording>;
  createRecordingWithMedia(recording: InsertRecording, media: RecordingMediaReference): Promise<Recording>;
  createRecordingWithMediaWithinQuota(
    quotaOwnerId: string,
    recording: InsertRecording,
    media: RecordingMediaReference,
  ): Promise<Recording>;
  getRecordingByClientUploadKey(ownerId: string, key: string): Promise<Recording | undefined>;
  createRecordingWithMediaIdempotentlyWithinQuota(
    quotaOwnerId: string,
    clientUploadKey: string,
    recording: InsertRecording,
    media: RecordingMediaReference,
  ): Promise<{ recording: Recording; created: boolean }>;
  getRecordingByGuestSubmissionKey(key: string): Promise<Recording | undefined>;
  getGuestRecordingProcessingStatus(
    key: string,
  ): Promise<Pick<Recording, "spaceId" | "processingStatus"> | undefined>;
  createGuestRecording(recording: InsertRecording & { guestSubmissionKey: string }): Promise<{
    recording: Recording;
    created: boolean;
  }>;
  createGuestRecordingWithMedia(
    recording: InsertRecording & { guestSubmissionKey: string },
    media: RecordingMediaReference,
  ): Promise<{ recording: Recording; created: boolean }>;
  createGuestRecordingWithMediaWithinQuota(
    quotaOwnerId: string,
    recording: InsertRecording & { guestSubmissionKey: string },
    media: RecordingMediaReference,
  ): Promise<{ recording: Recording; created: boolean }>;
  getRecording(id: number): Promise<Recording | undefined>;
  getRecordingMediaInfo(recordingId: number, kind: RecordingMediaKind): Promise<{
    reference?: RecordingMedia;
    legacyData?: string | null;
  }>;
  getRecordingMediaReferences(recordingId: number): Promise<RecordingMedia[]>;
  getRecordingMediaAvailability(recordingIds: number[]): Promise<Map<number, { audio: boolean; video: boolean }>>;
  hasRecordingMedia(recordingId: number): Promise<boolean>;
  listLegacyRecordingMedia(afterRecordingId: number, recordingLimit: number, includeMediaBytes: boolean): Promise<{
    files: Array<{ recordingId: number; kind: RecordingMediaKind; base64?: string }>;
    recordingCount: number;
    nextRecordingId: number | null;
  }>;
  linkAndClearLegacyRecordingMedia(
    recordingId: number,
    kind: RecordingMediaKind,
    expectedBase64: string,
    reference: RecordingMediaReference,
  ): Promise<"linked" | "already-moved" | "changed">;
  getRecordingsByOwner(ownerId: string, filters?: RecordingFilters): Promise<{ items: Recording[]; nextCursor: RecordingCursor | null }>;
  getSharedRecordings(userId: string, filters?: Pick<RecordingFilters, 'q' | 'from' | 'to' | 'mediaType'>): Promise<Recording[]>;
  updateRecording(id: number, data: Partial<InsertRecording>): Promise<Recording | undefined>;
  deleteRecording(id: number): Promise<boolean>;

  createComment(comment: InsertComment): Promise<Comment>;
  getComment(id: number): Promise<Comment | undefined>;
  getCommentsByRecording(recordingId: number): Promise<(Comment & { author?: { firstName: string | null; lastName: string | null; profileImageUrl: string | null } })[]>;
  deleteComment(id: number): Promise<boolean>;

  createShare(share: InsertShare): Promise<Share>;
  getShare(id: number): Promise<Share | undefined>;
  getSharesByRecording(recordingId: number): Promise<Share[]>;
  deleteShare(id: number): Promise<boolean>;
  canAccessRecording(userId: string, recordingId: number): Promise<boolean>;

  getSubscription(userId: string): Promise<Subscription | undefined>;
  createOrUpdateSubscription(data: InsertSubscription): Promise<Subscription>;
  getRecordingUsage(userId: string, now?: Date): Promise<RecordingQuotaUsage>;
  setUserTimeZone(userId: string, timeZone: string, onlyIfUnset?: boolean): Promise<void>;
  getSpaceOwnerId(spaceId: number): Promise<string | undefined>;
  
  getUserById(userId: string): Promise<{ id: string; firstName: string | null; lastName: string | null; profileImageUrl: string | null } | undefined>;
  searchUsers(query: string, currentUserId: string): Promise<{ id: string; firstName: string | null; lastName: string | null; email: string | null; profileImageUrl: string | null }[]>;
  getAllUsers(): Promise<{ id: string; email: string | null; firstName: string | null; lastName: string | null; role: string; createdAt: Date | null }[]>;
  updateUserRole(userId: string, role: "user" | "superAdmin"): Promise<void>;

  createCaseStudy(data: InsertCaseStudy): Promise<CaseStudy>;
  getCaseStudy(id: number): Promise<CaseStudy | undefined>;
  getCaseStudiesByOwner(ownerId: string): Promise<CaseStudy[]>;
  updateCaseStudy(id: number, data: Partial<InsertCaseStudy>): Promise<CaseStudy | undefined>;
  deleteCaseStudy(id: number): Promise<boolean>;
  addCaseStudyRecordings(caseStudyId: number, recordingIds: number[]): Promise<void>;
  getCaseStudyRecordingIds(caseStudyId: number): Promise<number[]>;
  removeCaseStudyRecordings(caseStudyId: number): Promise<void>;

  getBranding(): Promise<TenantBranding | undefined>;
  updateBranding(data: Partial<InsertTenantBranding>): Promise<TenantBranding>;

  createAgentRun(data: InsertAgentRun): Promise<AgentRun>;
  updateAgentRun(id: number, data: Partial<InsertAgentRun>): Promise<AgentRun | undefined>;
  bulkInsertFindings(findings: InsertAgentFinding[]): Promise<AgentFinding[]>;
  listAgentRuns(limit?: number): Promise<(AgentRun & { findings: AgentFinding[] })[]>;
  getLastRunByType(agentType: AgentType): Promise<(AgentRun & { findings: AgentFinding[] }) | undefined>;

  recordDocumentDownload(data: InsertDocumentDownload): Promise<DocumentDownload>;
  getDocumentDownloads(limit?: number): Promise<(DocumentDownload & { user?: { firstName: string | null; lastName: string | null; email: string | null } })[]>;

  recordMemoirExport(data: InsertMemoirExport): Promise<MemoirExport>;
  listMemoirExportsByUser(userId: string, limit?: number): Promise<MemoirExport[]>;
  getLastDocumentDownloadsByType(): Promise<Record<DocumentType, (DocumentDownload & { user?: { firstName: string | null; lastName: string | null; email: string | null } }) | null>>;

  claimStripeCheckoutSession(
    sessionId: string,
    userId: string,
    payment: {
      productKey: string;
      amountCents: number;
      currency: string;
      giftMonths?: number;
      recipientEmail?: string | null;
    },
    subscription?: InsertSubscription,
    gift?: InsertGift,
  ): Promise<{ claimed: boolean; subscription?: Subscription; gift?: Gift }>;

  // Tags
  createTag(data: InsertTag): Promise<Tag>;
  getTags(ownerId: string): Promise<Tag[]>;
  updateTag(id: number, data: Partial<InsertTag>): Promise<Tag | undefined>;
  deleteTag(id: number): Promise<boolean>;
  getTagsForRecording(recordingId: number): Promise<Tag[]>;
  assignTagToRecording(recordingId: number, tagId: number): Promise<void>;
  removeTagFromRecording(recordingId: number, tagId: number): Promise<void>;
  setTagsForRecording(recordingId: number, tagIds: number[]): Promise<void>;
  bulkAddTagsToRecordings(recordingIds: number[], tagIds: number[]): Promise<void>;

  // Collections
  createCollection(data: InsertCollection): Promise<Collection>;
  getCollections(ownerId: string): Promise<Collection[]>;
  getCollection(id: number): Promise<Collection | undefined>;
  updateCollection(id: number, data: Partial<InsertCollection>): Promise<Collection | undefined>;
  deleteCollection(id: number): Promise<boolean>;
  getRecordingIdsForCollection(collectionId: number): Promise<number[]>;
  addRecordingToCollection(collectionId: number, recordingId: number): Promise<void>;
  removeRecordingFromCollection(collectionId: number, recordingId: number): Promise<void>;

  // Narratives
  createNarrative(data: InsertNarrative): Promise<Narrative>;
  getNarrative(id: number): Promise<Narrative | undefined>;
  getNarrativesByOwner(ownerId: string): Promise<Narrative[]>;
  updateNarrative(id: number, data: Partial<InsertNarrative>): Promise<Narrative | undefined>;
  deleteNarrative(id: number): Promise<boolean>;
  getRecordingsWithTranscriptions(ownerId: string): Promise<Recording[]>;

  // Prompts
  createPrompt(data: InsertPrompt): Promise<Prompt>;
  getPrompts(activeOnly?: boolean): Promise<Prompt[]>;
  getPromptById(id: number): Promise<Prompt | undefined>;
  updatePrompt(id: number, data: Partial<InsertPrompt>): Promise<Prompt | undefined>;
  deletePrompt(id: number): Promise<boolean>;
  getDailyPrompt(): Promise<Prompt | undefined>;
  seedPrompts(): Promise<void>;

  // Push subscriptions
  savePushSubscription(data: InsertPushSubscription): Promise<PushSubscription>;
  getPushSubscription(userId: string): Promise<PushSubscription | undefined>;
  deletePushSubscription(userId: string): Promise<boolean>;
  getAllActivePushSubscriptions(): Promise<PushSubscription[]>;

  // System config
  getSystemConfig(key: string): Promise<string | undefined>;
  setSystemConfig(key: string, value: string): Promise<void>;

  // Onboarding
  completeOnboarding(userId: string): Promise<void>;
  resetOnboarding(userId: string): Promise<void>;
  getOnboardingStatus(userId: string): Promise<boolean>;

  // On this day
  getOnThisDayRecordings(userId: string): Promise<Recording[]>;

  // Spaces
  createSpace(data: InsertSpace): Promise<Space>;
  getSpace(id: number): Promise<Space | undefined>;
  getSpacesForUser(userId: string): Promise<(Space & { role: string })[]>;
  updateSpace(id: number, data: Partial<InsertSpace>): Promise<Space | undefined>;
  deleteSpace(id: number): Promise<boolean>;

  addSpaceMember(data: InsertSpaceMember): Promise<SpaceMember>;
  getSpaceMembers(spaceId: number): Promise<(SpaceMember & { user?: { firstName: string | null; lastName: string | null; email: string | null; profileImageUrl: string | null } })[]>;
  getSpaceMember(spaceId: number, userId: string): Promise<SpaceMember | undefined>;
  updateSpaceMemberRole(spaceId: number, userId: string, role: "owner" | "contributor" | "viewer"): Promise<void>;
  removeSpaceMember(spaceId: number, userId: string): Promise<boolean>;

  createSpaceInvite(data: InsertSpaceInvite): Promise<SpaceInvite>;
  getSpaceInvite(token: string): Promise<SpaceInvite | undefined>;
  getSpaceInviteById(id: number): Promise<SpaceInvite | undefined>;
  getSpaceInvites(spaceId: number): Promise<SpaceInvite[]>;
  revokeSpaceInvite(id: number): Promise<boolean>;
  markInviteUsed(token: string, userId: string): Promise<void>;

  getSpaceRecordings(spaceId: number): Promise<(Recording & { contributorInfo?: { firstName: string | null; lastName: string | null; profileImageUrl: string | null } | null })[]>;
  getRecentSpaceActivityForUser(userId: string, limit: number): Promise<(Recording & { spaceName: string | null; contributorInfo?: { firstName: string | null; lastName: string | null; profileImageUrl: string | null } | null })[]>;

  // Audit log
  createAuditLog(data: InsertAuditLogEntry): Promise<AuditLogEntry>;
  getAuditLogs(filters?: { actorId?: string; action?: string; from?: Date; to?: Date; limit?: number }): Promise<(AuditLogEntry & { actorName?: string | null })[]>;

  // Storage quota
  getUserStorageUsage(userId: string): Promise<{ totalBytes: number; recordingCount: number }>;

  // Account deletion
  scheduleAccountDeletion(userId: string): Promise<Date>;
  cancelAccountDeletion(userId: string): Promise<void>;
  getDeletionScheduledAt(userId: string): Promise<Date | null | undefined>;
  deleteUserAccount(userId: string): Promise<void>;
  processScheduledDeletions(): Promise<number>;

  // Gifts
  createGift(data: InsertGift): Promise<Gift>;
  getGiftByCode(code: string): Promise<Gift | undefined>;
  getGiftByCheckoutSession(sessionId: string, purchaserId: string): Promise<Gift | undefined>;
  getGiftById(id: number): Promise<Gift | undefined>;
  getGiftsSentByUser(userId: string): Promise<Gift[]>;
  getGiftsReceivedByUser(userId: string): Promise<Gift[]>;
  redeemGift(code: string, userId: string): Promise<{ success: boolean; gift?: Gift; error?: string }>;
  markGiftSent(id: number): Promise<void>;

  // Billing history
  getBillingHistory(userId: string): Promise<{
    subscription: Subscription | undefined;
    giftsSent: Gift[];
    giftsReceived: Gift[];
    payments: Array<{
      sessionId: string;
      paidAt: Date;
      type: "monthly" | "annual" | "video" | "gift";
      months?: number;
    }>;
  }>;
}

class DatabaseStorage implements IStorage {
  private async readRecordingUsage(executor: any, userId: string, now: Date): Promise<RecordingQuotaUsage> {
    const [user] = await executor.select({ timeZone: users.timeZone })
      .from(users)
      .where(eq(users.id, userId));
    const timeZone = isValidTimeZone(user?.timeZone) ? user.timeZone : DEFAULT_RECORDING_TIME_ZONE;
    const window = getCalendarMonthWindow(now, timeZone);
    const [subscription] = await executor.select({ status: subscriptions.status })
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId));
    const [result] = await executor.select({ used: count() })
      .from(recordings)
      .where(and(
        gte(recordings.createdAt, window.start),
        lt(recordings.createdAt, window.end),
        or(
          and(eq(recordings.ownerId, userId), isNull(recordings.spaceId)),
          inArray(
            recordings.spaceId,
            executor.select({ id: spaces.id }).from(spaces).where(eq(spaces.ownerId, userId)),
          ),
        ),
      ));

    return makeRecordingQuotaUsage({
      used: result?.used ?? 0,
      isPremium: subscription?.status === "active",
      timeZone,
      resetAt: window.end,
    });
  }

  private async lockQuotaOwner(tx: any, quotaOwnerId: string): Promise<RecordingQuotaUsage> {
    // A transaction-scoped lock serializes all creation paths for one quota
    // owner, including requests from separate Space members and guests.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(0, hashtext(${quotaOwnerId}))`);
    const usage = await this.readRecordingUsage(tx, quotaOwnerId, new Date());
    if (!usage.canRecord) throw new RecordingLimitReachedError(usage);
    return usage;
  }

  async getRecordingUsage(userId: string, now = new Date()): Promise<RecordingQuotaUsage> {
    return this.readRecordingUsage(db, userId, now);
  }

  async setUserTimeZone(userId: string, timeZone: string, onlyIfUnset = false): Promise<void> {
    if (!isValidTimeZone(timeZone)) throw new RangeError("Invalid IANA timezone");
    await db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(0, hashtext(${userId}))`);
      await tx.update(users)
        .set({ timeZone, updatedAt: new Date() })
        .where(onlyIfUnset
          ? and(eq(users.id, userId), isNull(users.timeZone))
          : eq(users.id, userId));
    });
  }

  async getSpaceOwnerId(spaceId: number): Promise<string | undefined> {
    const [space] = await db.select({ ownerId: spaces.ownerId }).from(spaces).where(eq(spaces.id, spaceId));
    return space?.ownerId;
  }

  async createRecording(recording: InsertRecording): Promise<Recording> {
    const [created] = await db.insert(recordings).values(recording).returning();
    return created;
  }

  async createRecordingWithMedia(recording: InsertRecording, media: RecordingMediaReference): Promise<Recording> {
    return db.transaction(async tx => {
      const [created] = await tx.insert(recordings)
        .values({ ...recording, audioData: null, videoData: null })
        .returning(recordingMetadataSelection);
      await tx.insert(recordingMedia).values({ recordingId: created.id, ...media });
      return created;
    });
  }

  async createRecordingWithMediaWithinQuota(
    quotaOwnerId: string,
    recording: InsertRecording,
    media: RecordingMediaReference,
  ): Promise<Recording> {
    return db.transaction(async tx => {
      await this.lockQuotaOwner(tx, quotaOwnerId);
      const [created] = await tx.insert(recordings)
        .values({ ...recording, audioData: null, videoData: null })
        .returning(recordingMetadataSelection);
      await tx.insert(recordingMedia).values({ recordingId: created.id, ...media });
      return created;
    });
  }

  async getRecordingByClientUploadKey(ownerId: string, key: string): Promise<Recording | undefined> {
    const [recording] = await db.select(recordingMetadataSelection)
      .from(recordings)
      .where(and(
        eq(recordings.ownerId, ownerId),
        eq(recordings.clientUploadKey, key),
      ));
    return recording;
  }

  async createRecordingWithMediaIdempotentlyWithinQuota(
    quotaOwnerId: string,
    clientUploadKey: string,
    recording: InsertRecording,
    media: RecordingMediaReference,
  ): Promise<{ recording: Recording; created: boolean }> {
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(0, hashtext(${quotaOwnerId}))`);
      const keyFilter = and(
        eq(recordings.ownerId, recording.ownerId),
        eq(recordings.clientUploadKey, clientUploadKey),
      );
      const [existing] = await tx.select(recordingMetadataSelection)
        .from(recordings)
        .where(keyFilter);
      if (existing) return { recording: existing, created: false };

      const usage = await this.readRecordingUsage(tx, quotaOwnerId, new Date());
      if (!usage.canRecord) throw new RecordingLimitReachedError(usage);

      const [created] = await tx.insert(recordings)
        .values({
          ...recording,
          clientUploadKey,
          audioData: null,
          videoData: null,
        })
        .onConflictDoNothing({ target: [recordings.ownerId, recordings.clientUploadKey] })
        .returning(recordingMetadataSelection);
      if (created) {
        await tx.insert(recordingMedia).values({ recordingId: created.id, ...media });
        return { recording: created, created: true };
      }

      const [duplicate] = await tx.select(recordingMetadataSelection)
        .from(recordings)
        .where(keyFilter);
      if (!duplicate) {
        throw new Error("Recording upload conflict did not resolve to an existing recording");
      }
      return { recording: duplicate, created: false };
    });
  }

  async getRecordingByGuestSubmissionKey(key: string): Promise<Recording | undefined> {
    const [recording] = await db
      .select(recordingMetadataSelection)
      .from(recordings)
      .where(eq(recordings.guestSubmissionKey, key));
    return recording;
  }

  async getGuestRecordingProcessingStatus(
    key: string,
  ): Promise<Pick<Recording, "spaceId" | "processingStatus"> | undefined> {
    const [recording] = await db
      .select({
        spaceId: recordings.spaceId,
        processingStatus: recordings.processingStatus,
      })
      .from(recordings)
      .where(eq(recordings.guestSubmissionKey, key));
    return recording;
  }

  async createGuestRecording(
    recording: InsertRecording & { guestSubmissionKey: string },
  ): Promise<{ recording: Recording; created: boolean }> {
    const [created] = await db
      .insert(recordings)
      .values(recording)
      .onConflictDoNothing({ target: recordings.guestSubmissionKey })
      .returning();
    if (created) return { recording: created, created: true };

    const existing = await this.getRecordingByGuestSubmissionKey(recording.guestSubmissionKey);
    if (!existing) {
      throw new Error("Guest recording conflict did not resolve to an existing recording");
    }
    return { recording: existing, created: false };
  }

  async createGuestRecordingWithMedia(
    recording: InsertRecording & { guestSubmissionKey: string },
    media: RecordingMediaReference,
  ): Promise<{ recording: Recording; created: boolean }> {
    return db.transaction(async tx => {
      const [created] = await tx.insert(recordings)
        .values({ ...recording, audioData: null, videoData: null })
        .onConflictDoNothing({ target: recordings.guestSubmissionKey })
        .returning(recordingMetadataSelection);
      if (created) {
        await tx.insert(recordingMedia).values({ recordingId: created.id, ...media });
        return { recording: created, created: true };
      }

      const [existing] = await tx.select(recordingMetadataSelection)
        .from(recordings)
        .where(eq(recordings.guestSubmissionKey, recording.guestSubmissionKey));
      if (!existing) throw new Error("Guest recording conflict did not resolve to an existing recording");
      return { recording: existing, created: false };
    });
  }

  async createGuestRecordingWithMediaWithinQuota(
    quotaOwnerId: string,
    recording: InsertRecording & { guestSubmissionKey: string },
    media: RecordingMediaReference,
  ): Promise<{ recording: Recording; created: boolean }> {
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(0, hashtext(${quotaOwnerId}))`);
      const [existing] = await tx.select(recordingMetadataSelection)
        .from(recordings)
        .where(eq(recordings.guestSubmissionKey, recording.guestSubmissionKey));
      if (existing) return { recording: existing, created: false };

      const usage = await this.readRecordingUsage(tx, quotaOwnerId, new Date());
      if (!usage.canRecord) throw new RecordingLimitReachedError(usage);

      const [created] = await tx.insert(recordings)
        .values({ ...recording, audioData: null, videoData: null })
        .onConflictDoNothing({ target: recordings.guestSubmissionKey })
        .returning(recordingMetadataSelection);
      if (created) {
        await tx.insert(recordingMedia).values({ recordingId: created.id, ...media });
        return { recording: created, created: true };
      }

      const [duplicate] = await tx.select(recordingMetadataSelection)
        .from(recordings)
        .where(eq(recordings.guestSubmissionKey, recording.guestSubmissionKey));
      if (!duplicate) throw new Error("Guest recording conflict did not resolve to an existing recording");
      return { recording: duplicate, created: false };
    });
  }

  async getRecording(id: number): Promise<Recording | undefined> {
    const [recording] = await db.select(recordingMetadataSelection).from(recordings).where(eq(recordings.id, id));
    return recording;
  }

  async getRecordingMediaInfo(recordingId: number, kind: RecordingMediaKind): Promise<{
    reference?: RecordingMedia;
    legacyData?: string | null;
  }> {
    const [reference] = await db.select().from(recordingMedia).where(and(
      eq(recordingMedia.recordingId, recordingId),
      eq(recordingMedia.kind, kind),
    ));
    if (reference) return { reference };
    if (kind === "audio") {
      const [row] = await db.select({ legacyData: recordings.audioData })
        .from(recordings).where(eq(recordings.id, recordingId));
      return { legacyData: row?.legacyData };
    }
    const [row] = await db.select({ legacyData: recordings.videoData })
      .from(recordings).where(eq(recordings.id, recordingId));
    return { legacyData: row?.legacyData };
  }

  async getRecordingMediaReferences(recordingId: number): Promise<RecordingMedia[]> {
    return db.select().from(recordingMedia).where(eq(recordingMedia.recordingId, recordingId));
  }

  async getRecordingMediaAvailability(recordingIds: number[]): Promise<Map<number, { audio: boolean; video: boolean }>> {
    const availability = new Map<number, { audio: boolean; video: boolean }>();
    if (recordingIds.length === 0) return availability;
    const rows = await db.select({
      id: recordings.id,
      audio: sql<boolean>`${recordings.audioData} IS NOT NULL`,
      video: sql<boolean>`${recordings.videoData} IS NOT NULL`,
    }).from(recordings).where(inArray(recordings.id, recordingIds));
    for (const row of rows) availability.set(row.id, { audio: row.audio, video: row.video });
    const stored = await db.select({ recordingId: recordingMedia.recordingId, kind: recordingMedia.kind })
      .from(recordingMedia).where(inArray(recordingMedia.recordingId, recordingIds));
    for (const ref of stored) {
      const current = availability.get(ref.recordingId) ?? { audio: false, video: false };
      current[ref.kind] = true;
      availability.set(ref.recordingId, current);
    }
    return availability;
  }

  async hasRecordingMedia(recordingId: number): Promise<boolean> {
    const result = (await this.getRecordingMediaAvailability([recordingId])).get(recordingId);
    return !!result && (result.audio || result.video);
  }

  async listLegacyRecordingMedia(afterRecordingId: number, recordingLimit: number, includeMediaBytes: boolean): Promise<{
    files: Array<{ recordingId: number; kind: RecordingMediaKind; base64?: string }>;
    recordingCount: number;
    nextRecordingId: number | null;
  }> {
    const condition = and(
      sql`${recordings.id} > ${afterRecordingId}`,
      sql`(${recordings.audioData} IS NOT NULL OR ${recordings.videoData} IS NOT NULL)`,
    );
    if (includeMediaBytes) {
      const rows = await db.select({
        recordingId: recordings.id,
        audioData: recordings.audioData,
        videoData: recordings.videoData,
      }).from(recordings).where(condition).orderBy(asc(recordings.id)).limit(recordingLimit);
      const files = rows.flatMap(row => [
        ...(row.audioData !== null ? [{ recordingId: row.recordingId, kind: "audio" as const, base64: row.audioData }] : []),
        ...(row.videoData !== null ? [{ recordingId: row.recordingId, kind: "video" as const, base64: row.videoData }] : []),
      ]);
      return { files, recordingCount: rows.length, nextRecordingId: rows.at(-1)?.recordingId ?? null };
    }

    const rows = await db.select({
      recordingId: recordings.id,
      hasAudio: sql<boolean>`${recordings.audioData} IS NOT NULL`,
      hasVideo: sql<boolean>`${recordings.videoData} IS NOT NULL`,
    }).from(recordings).where(condition).orderBy(asc(recordings.id)).limit(recordingLimit);
    const files = rows.flatMap(row => [
      ...(row.hasAudio ? [{ recordingId: row.recordingId, kind: "audio" as const }] : []),
      ...(row.hasVideo ? [{ recordingId: row.recordingId, kind: "video" as const }] : []),
    ]);
    return { files, recordingCount: rows.length, nextRecordingId: rows.at(-1)?.recordingId ?? null };
  }

  async linkAndClearLegacyRecordingMedia(
    recordingId: number,
    kind: RecordingMediaKind,
    expectedBase64: string,
    reference: RecordingMediaReference,
  ): Promise<"linked" | "already-moved" | "changed"> {
    return db.transaction(async tx => {
      const mediaColumn = kind === "audio" ? recordings.audioData : recordings.videoData;
      const [row] = await tx.select({ legacyData: mediaColumn }).from(recordings)
        .where(eq(recordings.id, recordingId));
      const [existing] = await tx.select().from(recordingMedia).where(and(
        eq(recordingMedia.recordingId, recordingId),
        eq(recordingMedia.kind, kind),
      ));
      if (row?.legacyData !== expectedBase64) {
        return row?.legacyData == null && existing?.sha256 === reference.sha256
          ? "already-moved"
          : "changed";
      }
      if (existing && existing.sha256 !== reference.sha256) return "changed";
      if (!existing) {
        await tx.insert(recordingMedia).values({ recordingId, ...reference });
      }
      const [cleared] = await tx.update(recordings)
        .set(kind === "audio" ? { audioData: null } : { videoData: null })
        .where(and(eq(recordings.id, recordingId), eq(mediaColumn, expectedBase64)))
        .returning({ id: recordings.id });
      if (!cleared) throw new Error("Legacy recording media changed before it could be cleared");
      return "linked";
    });
  }

  // Weighted full-text vector used for both the @@ filter and ts_rank.
  // Kept in one place so query and the matching GIN index stay in sync.
  // Weights:
  //   A — title, aiTitle           (most important)
  //   B — summary, aiSummary, entities (secondary)
  //   C — transcription            (background context)
  // entities is jsonb (people/places/dates arrays); cast to text so the
  // tsvector tokenizer picks up names like "Paris" or "Grandma" even when
  // they appear only in the AI-extracted entities.
  private recordingsSearchVector() {
    return sql`(
      setweight(to_tsvector('english', COALESCE(${recordings.title}, '')), 'A') ||
      setweight(to_tsvector('english', COALESCE(${recordings.aiTitle}, '')), 'A') ||
      setweight(to_tsvector('english', COALESCE(${recordings.summary}, '')), 'B') ||
      setweight(to_tsvector('english', COALESCE(${recordings.aiSummary}, '')), 'B') ||
      setweight(to_tsvector('english', COALESCE(${recordings.entities}::text, '')), 'B') ||
      setweight(to_tsvector('english', COALESCE(${recordings.transcription}, '')), 'C')
    )`;
  }

  async getRecordingsByOwner(ownerId: string, filters?: RecordingFilters): Promise<{ items: Recording[]; nextCursor: RecordingCursor | null }> {
    const conditions = [eq(recordings.ownerId, ownerId)];
    const pageSize = filters?.limit ?? 30;

    if (filters?.from) {
      conditions.push(gte(recordings.storyDate, new Date(filters.from)));
    }
    if (filters?.to) {
      const toDate = new Date(filters.to);
      toDate.setHours(23, 59, 59, 999);
      conditions.push(lte(recordings.storyDate, toDate));
    }
    if (filters?.mediaType) {
      conditions.push(eq(recordings.mediaType, filters.mediaType));
    }
    if (filters?.q) {
      conditions.push(
        sql`${this.recordingsSearchVector()} @@ plainto_tsquery('english', ${filters.q})`
      );
    }

    if (filters?.tagIds && filters.tagIds.length > 0) {
      const taggedRecordingIds = await db
        .selectDistinct({ recordingId: recordingTags.recordingId })
        .from(recordingTags)
        .where(inArray(recordingTags.tagId, filters.tagIds));
      const ids = taggedRecordingIds.map(r => r.recordingId);
      if (ids.length === 0) return { items: [], nextCursor: null };
      conditions.push(inArray(recordings.id, ids));
    }

    if (filters?.collectionId) {
      const collectionRecs = await db
        .select({ recordingId: collectionRecordings.recordingId })
        .from(collectionRecordings)
        .where(eq(collectionRecordings.collectionId, filters.collectionId))
        .orderBy(collectionRecordings.orderIndex);
      const ids = collectionRecs.map(r => r.recordingId);
      if (ids.length === 0) return { items: [], nextCursor: null };
      conditions.push(inArray(recordings.id, ids));
    }

    if (filters?.q) {
      // When a search term is present, rank by ts_rank so title/AI-title hits
      // float above transcript-only hits, then break ties by recency.
      // Search results return all matches (no cursor pagination).
      const searchRows = await db.select(recordingMetadataSelection).from(recordings)
        .where(and(...conditions))
        .orderBy(
          sql`ts_rank(${this.recordingsSearchVector()}, plainto_tsquery('english', ${filters.q})) DESC`,
          desc(recordings.storyDate),
          desc(recordings.recordedAt),
        );
      return { items: searchRows, nextCursor: null };
    }

    // Cursor-based keyset pagination over (storyDate DESC NULLS FIRST, recordedAt DESC, id DESC)
    // Sort order: NULL storyDate rows first, then non-null rows ordered by storyDate desc
    if (filters?.cursor) {
      const { date, recordedAt: cursorRecordedAt, id } = filters.cursor;
      const cursorRecordedAtDate = new Date(cursorRecordedAt);
      if (date === null) {
        // Cursor is in the NULL-storyDate section.
        // Remaining rows: either (storyDate IS NULL AND recordedAt < cursor) or (storyDate IS NULL AND recordedAt = cursor AND id < cursor_id) or (storyDate IS NOT NULL)
        conditions.push(
          sql`(
            (${recordings.storyDate} IS NULL AND (
              ${recordings.recordedAt} < ${cursorRecordedAtDate}
              OR (${recordings.recordedAt} = ${cursorRecordedAtDate} AND ${recordings.id} < ${id})
            ))
            OR ${recordings.storyDate} IS NOT NULL
          )`
        );
      } else {
        // Cursor is in the non-NULL storyDate section — NULL rows are already exhausted.
        const cursorDate = new Date(date);
        conditions.push(
          sql`(
            ${recordings.storyDate} IS NOT NULL AND (
              ${recordings.storyDate} < ${cursorDate}
              OR (${recordings.storyDate} = ${cursorDate} AND ${recordings.recordedAt} < ${cursorRecordedAtDate})
              OR (${recordings.storyDate} = ${cursorDate} AND ${recordings.recordedAt} = ${cursorRecordedAtDate} AND ${recordings.id} < ${id})
            )
          )`
        );
      }
    }

    const rows = await db.select(recordingMetadataSelection).from(recordings)
      .where(and(...conditions))
      .orderBy(desc(recordings.storyDate), desc(recordings.recordedAt), desc(recordings.id))
      .limit(pageSize + 1);

    const hasMore = rows.length > pageSize;
    const items = hasMore ? rows.slice(0, pageSize) : rows;
    const last = items[items.length - 1];
    const nextCursor: RecordingCursor | null = hasMore && last
      ? {
          date: last.storyDate ? last.storyDate.toISOString() : null,
          recordedAt: last.recordedAt.toISOString(),
          id: last.id,
        }
      : null;

    return { items, nextCursor };
  }

  async getSharedRecordings(userId: string, filters?: Pick<RecordingFilters, 'q' | 'from' | 'to' | 'mediaType'>): Promise<Recording[]> {
    const conditions = [eq(shares.sharedWithUserId, userId)];
    if (filters?.from) {
      conditions.push(gte(recordings.storyDate, new Date(filters.from)));
    }
    if (filters?.to) {
      const toDate = new Date(filters.to);
      toDate.setHours(23, 59, 59, 999);
      conditions.push(lte(recordings.storyDate, toDate));
    }
    if (filters?.mediaType) {
      conditions.push(eq(recordings.mediaType, filters.mediaType));
    }
    if (filters?.q) {
      conditions.push(
        sql`${this.recordingsSearchVector()} @@ plainto_tsquery('english', ${filters.q})`
      );
    }
    const baseQuery = db
      .select({ recording: recordingMetadataSelection })
      .from(shares)
      .innerJoin(recordings, eq(shares.recordingId, recordings.id))
      .where(and(...conditions));
    const sharedRecordings = filters?.q
      ? await baseQuery.orderBy(
          sql`ts_rank(${this.recordingsSearchVector()}, plainto_tsquery('english', ${filters.q})) DESC`,
          desc(recordings.storyDate),
          desc(recordings.recordedAt),
        )
      : await baseQuery.orderBy(desc(recordings.storyDate), desc(recordings.recordedAt));
    return sharedRecordings.map(r => r.recording);
  }

  async updateRecording(id: number, data: Partial<InsertRecording>): Promise<Recording | undefined> {
    const [updated] = await db
      .update(recordings)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(recordings.id, id))
      .returning(recordingMetadataSelection);
    return updated;
  }

  async deleteRecording(id: number): Promise<boolean> {
    return db.transaction(async tx => {
      const [recording] = await tx.select({ id: recordings.id }).from(recordings)
        .where(eq(recordings.id, id)).for("update");
      if (!recording) return false;
      const [legacySelection] = await tx.select({ id: legacyVoiceSelections.id })
        .from(legacyVoiceSelections).where(eq(legacyVoiceSelections.recordingId, id)).limit(1);
      if (legacySelection) {
        throw Object.assign(new Error("This recording is included in Legacy Voice. Remove it from the Legacy Voice recording scope before deleting it."), {
          code: "LEGACY_VOICE_SOURCE_IN_USE",
        });
      }
      const media = await tx.select({ objectKey: recordingMedia.objectKey })
        .from(recordingMedia).where(eq(recordingMedia.recordingId, id));
      for (const item of media) await deleteRecordingMediaObject(item.objectKey);
      const result = await tx.delete(recordings).where(eq(recordings.id, id)).returning({ id: recordings.id });
      return result.length > 0;
    });
  }

  async createComment(comment: InsertComment): Promise<Comment> {
    const [created] = await db.insert(comments).values(comment).returning();
    return created;
  }

  async getCommentsByRecording(recordingId: number): Promise<(Comment & { author?: { firstName: string | null; lastName: string | null; profileImageUrl: string | null } })[]> {
    const result = await db
      .select({
        comment: comments,
        author: {
          firstName: users.firstName,
          lastName: users.lastName,
          profileImageUrl: users.profileImageUrl,
        }
      })
      .from(comments)
      .leftJoin(users, eq(comments.authorId, users.id))
      .where(eq(comments.recordingId, recordingId))
      .orderBy(comments.createdAt);
    
    return result.map(r => ({
      ...r.comment,
      author: r.author || undefined
    }));
  }

  async getComment(id: number): Promise<Comment | undefined> {
    const [comment] = await db.select().from(comments).where(eq(comments.id, id));
    return comment;
  }

  async deleteComment(id: number): Promise<boolean> {
    await db.delete(comments).where(eq(comments.id, id));
    return true;
  }

  async createShare(share: InsertShare): Promise<Share> {
    const [created] = await db.insert(shares).values(share).returning();
    return created;
  }

  async getShare(id: number): Promise<Share | undefined> {
    const [share] = await db.select().from(shares).where(eq(shares.id, id));
    return share;
  }

  async getSharesByRecording(recordingId: number): Promise<Share[]> {
    return db.select().from(shares).where(eq(shares.recordingId, recordingId));
  }

  async deleteShare(id: number): Promise<boolean> {
    const [share] = await db.select().from(shares).where(eq(shares.id, id));
    if (!share) return false;

    await db.delete(shares).where(eq(shares.id, id));

    const recording = await this.getRecording(share.recordingId);
    const sharedWithUserId = share.sharedWithUserId;

    if (!recording || recording.ownerId !== sharedWithUserId) {
      const stillHasAccess = await this.canAccessRecording(sharedWithUserId, share.recordingId);
      if (!stillHasAccess) {
        // Find every case study owned by the recipient that referenced
        // the now-revoked recording. We must purge ALL derived content
        // (AI summary/content, chat conversations, chat messages) tied
        // to those case studies — not just the join row — because the
        // generated text and assistant messages may quote or summarise
        // the recording's transcription.
        const affected = await db
          .select({ id: caseStudies.id })
          .from(caseStudies)
          .innerJoin(
            caseStudyRecordings,
            eq(caseStudyRecordings.caseStudyId, caseStudies.id),
          )
          .where(and(
            eq(caseStudies.ownerId, sharedWithUserId),
            eq(caseStudyRecordings.recordingId, share.recordingId),
          ));

        const affectedIds = Array.from(new Set(affected.map(r => r.id)));
        if (affectedIds.length > 0) {
          // Drop the recording association from each affected case study.
          await db.delete(caseStudyRecordings)
            .where(and(
              inArray(caseStudyRecordings.caseStudyId, affectedIds),
              eq(caseStudyRecordings.recordingId, share.recordingId),
            ));

          // Clear the AI-generated summary/content so the recipient can
          // no longer view derived material from the revoked recording.
          await db.update(caseStudies)
            .set({ content: null, summary: null, updatedAt: new Date() })
            .where(inArray(caseStudies.id, affectedIds));

          // Delete chat conversations + messages tied to the affected
          // case studies. Messages cascade on conversation delete via
          // the FK definition in shared/models/chat.ts, but we delete
          // explicitly first to be defensive across DBs.
          const convRows = await db
            .select({ id: conversations.id })
            .from(conversations)
            .where(inArray(conversations.caseStudyId, affectedIds));
          const convIds = convRows.map(r => r.id);
          if (convIds.length > 0) {
            await db.delete(messages).where(inArray(messages.conversationId, convIds));
            await db.delete(conversations).where(inArray(conversations.id, convIds));
          }
        }
      }
    }

    return true;
  }

  async canAccessRecording(userId: string, recordingId: number): Promise<boolean> {
    const recording = await this.getRecording(recordingId);
    if (!recording) return false;
    if (recording.ownerId === userId) return true;
    
    const [share] = await db.select().from(shares)
      .where(and(
        eq(shares.recordingId, recordingId),
        eq(shares.sharedWithUserId, userId)
      ));
    return !!share;
  }

  async getSubscription(userId: string): Promise<Subscription | undefined> {
    const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
    return sub;
  }

  async createOrUpdateSubscription(data: InsertSubscription): Promise<Subscription> {
    const [sub] = await db
      .insert(subscriptions)
      .values(data)
      .onConflictDoUpdate({
        target: subscriptions.userId,
        set: { ...data, updatedAt: new Date() }
      })
      .returning();
    return sub;
  }

  async getUserById(userId: string): Promise<{ id: string; firstName: string | null; lastName: string | null; profileImageUrl: string | null } | undefined> {
    const [user] = await db.select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      profileImageUrl: users.profileImageUrl
    }).from(users).where(eq(users.id, userId));
    return user;
  }

  async searchUsers(query: string, currentUserId: string): Promise<{ id: string; firstName: string | null; lastName: string | null; email: string | null; profileImageUrl: string | null }[]> {
    // Privacy hardening: only resolve users by EXACT email match
    // (case-insensitive). Substring/name search would let any signed-in
    // user enumerate the directory by iterating prefixes.
    const trimmed = query.trim();
    if (!trimmed) return [];
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(trimmed)) return [];
    const normalized = trimmed.toLowerCase();
    return db.select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      profileImageUrl: users.profileImageUrl
    })
    .from(users)
    .where(
      and(
        sql`LOWER(${users.email}) = ${normalized}`,
        sql`${users.id} != ${currentUserId}`
      )
    )
    .limit(1);
  }

  async getAllUsers(): Promise<{ id: string; email: string | null; firstName: string | null; lastName: string | null; role: string; createdAt: Date | null }[]> {
    return db.select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      role: users.role,
      createdAt: users.createdAt,
    }).from(users).orderBy(users.createdAt);
  }

  async updateUserRole(userId: string, role: "user" | "superAdmin"): Promise<void> {
    await db.update(users).set({ role, updatedAt: new Date() }).where(eq(users.id, userId));
  }

  async createCaseStudy(data: InsertCaseStudy): Promise<CaseStudy> {
    const [created] = await db.insert(caseStudies).values(data).returning();
    return created;
  }

  async getCaseStudy(id: number): Promise<CaseStudy | undefined> {
    const [cs] = await db.select().from(caseStudies).where(eq(caseStudies.id, id));
    return cs;
  }

  async getCaseStudiesByOwner(ownerId: string): Promise<CaseStudy[]> {
    return db.select().from(caseStudies)
      .where(eq(caseStudies.ownerId, ownerId))
      .orderBy(desc(caseStudies.createdAt));
  }

  async updateCaseStudy(id: number, data: Partial<InsertCaseStudy>): Promise<CaseStudy | undefined> {
    const [updated] = await db
      .update(caseStudies)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(caseStudies.id, id))
      .returning();
    return updated;
  }

  async deleteCaseStudy(id: number): Promise<boolean> {
    await db.delete(caseStudies).where(eq(caseStudies.id, id));
    return true;
  }

  async addCaseStudyRecordings(caseStudyId: number, recordingIds: number[]): Promise<void> {
    if (recordingIds.length === 0) return;
    const values = recordingIds.map((recordingId, index) => ({
      caseStudyId,
      recordingId,
      orderIndex: index,
    }));
    await db.insert(caseStudyRecordings).values(values);
  }

  async getCaseStudyRecordingIds(caseStudyId: number): Promise<number[]> {
    const rows = await db.select({ recordingId: caseStudyRecordings.recordingId })
      .from(caseStudyRecordings)
      .where(eq(caseStudyRecordings.caseStudyId, caseStudyId))
      .orderBy(caseStudyRecordings.orderIndex);
    return rows.map(r => r.recordingId);
  }

  async removeCaseStudyRecordings(caseStudyId: number): Promise<void> {
    await db.delete(caseStudyRecordings).where(eq(caseStudyRecordings.caseStudyId, caseStudyId));
  }

  async getBranding(): Promise<TenantBranding | undefined> {
    const [branding] = await db.select().from(tenantBranding).limit(1);
    return branding;
  }

  async updateBranding(data: Partial<InsertTenantBranding>): Promise<TenantBranding> {
    const existing = await this.getBranding();
    if (existing) {
      const [updated] = await db.update(tenantBranding)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(tenantBranding.id, existing.id))
        .returning();
      return updated;
    }
    const [created] = await db.insert(tenantBranding).values(data as InsertTenantBranding).returning();
    return created;
  }

  async createAgentRun(data: InsertAgentRun): Promise<AgentRun> {
    const [created] = await db.insert(agentRuns).values(data).returning();
    return created;
  }

  async updateAgentRun(id: number, data: Partial<InsertAgentRun>): Promise<AgentRun | undefined> {
    const [updated] = await db.update(agentRuns).set(data).where(eq(agentRuns.id, id)).returning();
    return updated;
  }

  async bulkInsertFindings(findings: InsertAgentFinding[]): Promise<AgentFinding[]> {
    if (findings.length === 0) return [];
    return db.insert(agentFindings).values(findings).returning();
  }

  async listAgentRuns(limit = 50): Promise<(AgentRun & { findings: AgentFinding[] })[]> {
    const runs = await db.select().from(agentRuns).orderBy(desc(agentRuns.startedAt)).limit(limit);
    const result: (AgentRun & { findings: AgentFinding[] })[] = [];
    for (const run of runs) {
      const findings = await db.select().from(agentFindings).where(eq(agentFindings.runId, run.id));
      result.push({ ...run, findings });
    }
    return result;
  }

  async getLastRunByType(agentType: AgentType): Promise<(AgentRun & { findings: AgentFinding[] }) | undefined> {
    const [run] = await db.select().from(agentRuns)
      .where(eq(agentRuns.agentType, agentType))
      .orderBy(desc(agentRuns.startedAt))
      .limit(1);
    if (!run) return undefined;
    const findings = await db.select().from(agentFindings).where(eq(agentFindings.runId, run.id));
    return { ...run, findings };
  }

  async recordMemoirExport(data: InsertMemoirExport): Promise<MemoirExport> {
    const [created] = await db.insert(memoirExports).values(data).returning();
    return created;
  }

  async listMemoirExportsByUser(userId: string, limit = 20): Promise<MemoirExport[]> {
    return await db
      .select()
      .from(memoirExports)
      .where(eq(memoirExports.userId, userId))
      .orderBy(desc(memoirExports.generatedAt))
      .limit(limit);
  }

  async recordDocumentDownload(data: InsertDocumentDownload): Promise<DocumentDownload> {
    const [created] = await db.insert(documentDownloads).values(data).returning();
    return created;
  }

  async getDocumentDownloads(limit = 50): Promise<(DocumentDownload & { user?: { firstName: string | null; lastName: string | null; email: string | null } })[]> {
    const rows = await db
      .select({
        download: documentDownloads,
        user: {
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        },
      })
      .from(documentDownloads)
      .leftJoin(users, eq(documentDownloads.generatedBy, users.id))
      .orderBy(desc(documentDownloads.generatedAt))
      .limit(limit);
    return rows.map((r) => ({ ...r.download, user: r.user || undefined }));
  }

  async getLastDocumentDownloadsByType(): Promise<Record<DocumentType, (DocumentDownload & { user?: { firstName: string | null; lastName: string | null; email: string | null } }) | null>> {
    const types: DocumentType[] = ["wireframe", "brand_standards", "sow"];
    const result: Record<DocumentType, (DocumentDownload & { user?: { firstName: string | null; lastName: string | null; email: string | null } }) | null> = {
      wireframe: null,
      brand_standards: null,
      sow: null,
    };
    for (const t of types) {
      const [row] = await db
        .select({
          download: documentDownloads,
          user: {
            firstName: users.firstName,
            lastName: users.lastName,
            email: users.email,
          },
        })
        .from(documentDownloads)
        .leftJoin(users, eq(documentDownloads.generatedBy, users.id))
        .where(eq(documentDownloads.documentType, t))
        .orderBy(desc(documentDownloads.generatedAt))
        .limit(1);
      if (row) {
        result[t] = { ...row.download, user: row.user || undefined };
      }
    }
    return result;
  }

  async claimStripeCheckoutSession(
    sessionId: string,
    userId: string,
    payment: {
      productKey: string;
      amountCents: number;
      currency: string;
      giftMonths?: number;
      recipientEmail?: string | null;
    },
    subscription?: InsertSubscription,
    gift?: InsertGift,
  ): Promise<{ claimed: boolean; subscription?: Subscription; gift?: Gift }> {
    return db.transaction(async (tx) => {
      const claimed = await tx
        .insert(stripePaymentRecords)
        .values({
          sessionId,
          userId,
          productKey: payment.productKey,
          amountCents: payment.amountCents,
          currency: payment.currency,
          giftMonths: payment.giftMonths,
          recipientEmail: payment.recipientEmail,
        })
        .onConflictDoNothing()
        .returning({ id: stripePaymentRecords.id });
      if (claimed.length === 0) return { claimed: false };

      if (gift) {
        const [createdGift] = await tx.insert(gifts).values(gift).returning();
        return { claimed: true, gift: createdGift };
      }

      if (subscription) {
        const [createdSubscription] = await tx
          .insert(subscriptions)
          .values(subscription)
          .onConflictDoUpdate({
            target: subscriptions.userId,
            set: { ...subscription, updatedAt: new Date() },
          })
          .returning();
        return { claimed: true, subscription: createdSubscription };
      }

      return { claimed: true };
    });
  }

  // Tags
  async createTag(data: InsertTag): Promise<Tag> {
    const [created] = await db.insert(tags).values(data).returning();
    return created;
  }

  async getTags(ownerId: string): Promise<Tag[]> {
    return db.select().from(tags).where(eq(tags.ownerId, ownerId)).orderBy(tags.name);
  }

  async updateTag(id: number, data: Partial<InsertTag>): Promise<Tag | undefined> {
    const [updated] = await db.update(tags).set(data).where(eq(tags.id, id)).returning();
    return updated;
  }

  async deleteTag(id: number): Promise<boolean> {
    await db.delete(tags).where(eq(tags.id, id));
    return true;
  }

  async getTagsForRecording(recordingId: number): Promise<Tag[]> {
    const rows = await db
      .select({ tag: tags })
      .from(recordingTags)
      .innerJoin(tags, eq(recordingTags.tagId, tags.id))
      .where(eq(recordingTags.recordingId, recordingId));
    return rows.map(r => r.tag);
  }

  async assignTagToRecording(recordingId: number, tagId: number): Promise<void> {
    await db.insert(recordingTags).values({ recordingId, tagId }).onConflictDoNothing();
  }

  async removeTagFromRecording(recordingId: number, tagId: number): Promise<void> {
    await db.delete(recordingTags)
      .where(and(eq(recordingTags.recordingId, recordingId), eq(recordingTags.tagId, tagId)));
  }

  async setTagsForRecording(recordingId: number, tagIds: number[]): Promise<void> {
    await db.delete(recordingTags).where(eq(recordingTags.recordingId, recordingId));
    if (tagIds.length > 0) {
      await db.insert(recordingTags).values(tagIds.map(tagId => ({ recordingId, tagId })));
    }
  }

  async bulkAddTagsToRecordings(recordingIds: number[], tagIds: number[]): Promise<void> {
    if (recordingIds.length === 0 || tagIds.length === 0) return;
    // The `recording_tags` join table has no UNIQUE constraint on
    // (recording_id, tag_id), so onConflictDoNothing won't deduplicate.
    // Fetch existing pairs and filter app-side before inserting to avoid
    // creating duplicate tag associations.
    const existingRows = await db
      .select({ recordingId: recordingTags.recordingId, tagId: recordingTags.tagId })
      .from(recordingTags)
      .where(and(
        inArray(recordingTags.recordingId, recordingIds),
        inArray(recordingTags.tagId, tagIds),
      ));
    const existing = new Set(existingRows.map(r => `${r.recordingId}:${r.tagId}`));
    const rows: { recordingId: number; tagId: number }[] = [];
    for (const recordingId of recordingIds) {
      for (const tagId of tagIds) {
        if (!existing.has(`${recordingId}:${tagId}`)) {
          rows.push({ recordingId, tagId });
        }
      }
    }
    if (rows.length > 0) {
      await db.insert(recordingTags).values(rows);
    }
  }

  // Collections
  async createCollection(data: InsertCollection): Promise<Collection> {
    const [created] = await db.insert(collections).values(data).returning();
    return created;
  }

  async getCollections(ownerId: string): Promise<Collection[]> {
    return db.select().from(collections)
      .where(eq(collections.ownerId, ownerId))
      .orderBy(collections.name);
  }

  async getCollection(id: number): Promise<Collection | undefined> {
    const [col] = await db.select().from(collections).where(eq(collections.id, id));
    return col;
  }

  async updateCollection(id: number, data: Partial<InsertCollection>): Promise<Collection | undefined> {
    const [updated] = await db.update(collections)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(collections.id, id))
      .returning();
    return updated;
  }

  async deleteCollection(id: number): Promise<boolean> {
    await db.delete(collections).where(eq(collections.id, id));
    return true;
  }

  async getRecordingIdsForCollection(collectionId: number): Promise<number[]> {
    const rows = await db.select({ recordingId: collectionRecordings.recordingId })
      .from(collectionRecordings)
      .where(eq(collectionRecordings.collectionId, collectionId))
      .orderBy(collectionRecordings.orderIndex);
    return rows.map(r => r.recordingId);
  }

  async addRecordingToCollection(collectionId: number, recordingId: number): Promise<void> {
    const existing = await this.getRecordingIdsForCollection(collectionId);
    if (existing.includes(recordingId)) return;
    await db.insert(collectionRecordings).values({ collectionId, recordingId, orderIndex: existing.length });
  }

  async removeRecordingFromCollection(collectionId: number, recordingId: number): Promise<void> {
    await db.delete(collectionRecordings)
      .where(and(
        eq(collectionRecordings.collectionId, collectionId),
        eq(collectionRecordings.recordingId, recordingId)
      ));
  }

  // Narratives
  async createNarrative(data: InsertNarrative): Promise<Narrative> {
    const [created] = await db.insert(narratives).values(data).returning();
    return created;
  }

  async getNarrative(id: number): Promise<Narrative | undefined> {
    const [row] = await db.select().from(narratives).where(eq(narratives.id, id));
    return row;
  }

  async getNarrativesByOwner(ownerId: string): Promise<Narrative[]> {
    return db.select().from(narratives)
      .where(eq(narratives.ownerId, ownerId))
      .orderBy(desc(narratives.createdAt));
  }

  async updateNarrative(id: number, data: Partial<InsertNarrative>): Promise<Narrative | undefined> {
    const [updated] = await db.update(narratives)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(narratives.id, id))
      .returning();
    return updated;
  }

  async deleteNarrative(id: number): Promise<boolean> {
    await db.delete(narratives).where(eq(narratives.id, id));
    return true;
  }

  async getRecordingsWithTranscriptions(ownerId: string): Promise<Recording[]> {
    return db.select(recordingMetadataSelection).from(recordings)
      .where(and(eq(recordings.ownerId, ownerId), sql`${recordings.transcription} IS NOT NULL AND ${recordings.transcription} != ''`))
      .orderBy(desc(recordings.storyDate), desc(recordings.recordedAt));
  }

  // Prompts
  async createPrompt(data: InsertPrompt): Promise<Prompt> {
    const [created] = await db.insert(prompts).values(data).returning();
    return created;
  }

  async getPrompts(activeOnly = false): Promise<Prompt[]> {
    const conditions = activeOnly ? [eq(prompts.isActive, true)] : [];
    return db.select().from(prompts)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(asc(prompts.sortOrder), asc(prompts.id));
  }

  async getPromptById(id: number): Promise<Prompt | undefined> {
    const [row] = await db.select().from(prompts).where(eq(prompts.id, id));
    return row;
  }

  async updatePrompt(id: number, data: Partial<InsertPrompt>): Promise<Prompt | undefined> {
    const [updated] = await db.update(prompts).set(data).where(eq(prompts.id, id)).returning();
    return updated;
  }

  async deletePrompt(id: number): Promise<boolean> {
    await db.delete(prompts).where(eq(prompts.id, id));
    return true;
  }

  async getDailyPrompt(): Promise<Prompt | undefined> {
    const activePrompts = await this.getPrompts(true);
    if (activePrompts.length === 0) return undefined;
    const dayOfYear = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0).getTime()) / 86400000);
    return activePrompts[(dayOfYear - 1 + activePrompts.length) % activePrompts.length];
  }

  async seedPrompts(): Promise<void> {
    const existing = await db.select().from(prompts).limit(1);
    if (existing.length > 0) return;

    const seed: InsertPrompt[] = [
      { text: "What is your earliest childhood memory?", category: "childhood", sortOrder: 1 },
      { text: "Describe the home you grew up in — every detail you can remember.", category: "childhood", sortOrder: 2 },
      { text: "Who was your best friend growing up, and what adventures did you have together?", category: "childhood", sortOrder: 3 },
      { text: "What was your favorite toy or game as a child, and why?", category: "childhood", sortOrder: 4 },
      { text: "Tell me about a teacher or mentor who changed your life.", category: "childhood", sortOrder: 5 },
      { text: "What holiday traditions did your family have when you were young?", category: "family", sortOrder: 6 },
      { text: "Describe your grandparents — who were they, and what did you learn from them?", category: "family", sortOrder: 7 },
      { text: "Tell a story about a family reunion or gathering that stands out.", category: "family", sortOrder: 8 },
      { text: "What values did your parents instill in you that you still carry today?", category: "family", sortOrder: 9 },
      { text: "Tell me about the day you became a parent or a significant milestone in your family.", category: "family", sortOrder: 10 },
      { text: "What was your very first job, and what did it teach you?", category: "career", sortOrder: 11 },
      { text: "Describe a moment in your career when you knew you were on the right path.", category: "career", sortOrder: 12 },
      { text: "Tell me about a professional failure that became a turning point.", category: "career", sortOrder: 13 },
      { text: "Who was the most influential colleague or boss in your career?", category: "career", sortOrder: 14 },
      { text: "What did you dream of being when you grew up, and how close did you get?", category: "career", sortOrder: 15 },
      { text: "Describe your most memorable travel experience.", category: "travel", sortOrder: 16 },
      { text: "Tell me about a place that felt like a second home to you.", category: "travel", sortOrder: 17 },
      { text: "Was there a trip that didn't go as planned but became a great story?", category: "travel", sortOrder: 18 },
      { text: "What country or city surprised you the most, and why?", category: "travel", sortOrder: 19 },
      { text: "Describe a moment when you were completely lost — literally or figuratively — and how you found your way.", category: "travel", sortOrder: 20 },
      { text: "How did you meet your closest friend or partner?", category: "relationships", sortOrder: 21 },
      { text: "Tell me about the most important relationship in your life outside of family.", category: "relationships", sortOrder: 22 },
      { text: "Describe a time you had to forgive someone — or ask for forgiveness.", category: "relationships", sortOrder: 23 },
      { text: "Who is someone you've lost that you'd like to tell a story about?", category: "relationships", sortOrder: 24 },
      { text: "Tell me about a letter or conversation you wish you had said sooner.", category: "relationships", sortOrder: 25 },
      { text: "What is the hardest thing you've ever been through, and how did you survive it?", category: "challenges", sortOrder: 26 },
      { text: "Describe a time when everything seemed to fall apart — and what you did next.", category: "challenges", sortOrder: 27 },
      { text: "Tell me about a fear you faced and what happened.", category: "challenges", sortOrder: 28 },
      { text: "Was there a moment you almost gave up? What kept you going?", category: "challenges", sortOrder: 29 },
      { text: "Describe how you got through a health challenge or illness.", category: "challenges", sortOrder: 30 },
      { text: "What is the achievement you are most proud of in your entire life?", category: "achievements", sortOrder: 31 },
      { text: "Tell me about a time you did something that surprised even yourself.", category: "achievements", sortOrder: 32 },
      { text: "Describe the moment you realized you had mastered a skill or craft.", category: "achievements", sortOrder: 33 },
      { text: "What's something you built, created, or made that you are most proud of?", category: "achievements", sortOrder: 34 },
      { text: "Tell me about a goal it took years to achieve — and what it felt like when you did.", category: "achievements", sortOrder: 35 },
      { text: "What do you believe in more now than you did twenty years ago?", category: "values", sortOrder: 36 },
      { text: "What single piece of advice would you give to your younger self?", category: "values", sortOrder: 37 },
      { text: "Describe a moment that changed how you see the world.", category: "values", sortOrder: 38 },
      { text: "What does success mean to you — and has that definition changed?", category: "values", sortOrder: 39 },
      { text: "What is the most important thing you want the people you love to remember about you?", category: "values", sortOrder: 40 },
      { text: "Tell me a funny story that still makes you laugh out loud.", category: "general", sortOrder: 41 },
      { text: "Describe a perfect ordinary day from any period of your life.", category: "general", sortOrder: 42 },
      { text: "What song or piece of music takes you back in time, and where does it take you?", category: "general", sortOrder: 43 },
      { text: "Tell me about a meal you will never forget — what made it special?", category: "general", sortOrder: 44 },
      { text: "Describe a tradition you want to pass on to the next generation.", category: "general", sortOrder: 45 },
      { text: "What was the bravest thing you have ever done?", category: "general", sortOrder: 46 },
      { text: "Tell me about the luckiest day of your life.", category: "general", sortOrder: 47 },
      { text: "What is a hobby or passion that has shaped who you are?", category: "general", sortOrder: 48 },
      { text: "Describe a moment of unexpected kindness from a stranger.", category: "general", sortOrder: 49 },
      { text: "If you could relive one day from your life, which would it be and why?", category: "general", sortOrder: 50 },
    ];

    for (const item of seed) {
      await db.insert(prompts).values(item);
    }
  }

  // Push subscriptions
  async savePushSubscription(data: InsertPushSubscription): Promise<PushSubscription> {
    const [row] = await db.insert(pushSubscriptions)
      .values(data)
      .onConflictDoUpdate({ target: pushSubscriptions.userId, set: { ...data, updatedAt: new Date() } })
      .returning();
    return row;
  }

  async getPushSubscription(userId: string): Promise<PushSubscription | undefined> {
    const [row] = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    return row;
  }

  async deletePushSubscription(userId: string): Promise<boolean> {
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    return true;
  }

  async getAllActivePushSubscriptions(): Promise<PushSubscription[]> {
    return db.select().from(pushSubscriptions);
  }

  // System config
  async getSystemConfig(key: string): Promise<string | undefined> {
    const [row] = await db.select().from(systemConfig).where(eq(systemConfig.key, key));
    return row?.value;
  }

  async setSystemConfig(key: string, value: string): Promise<void> {
    await db.insert(systemConfig)
      .values({ key, value })
      .onConflictDoUpdate({ target: systemConfig.key, set: { value, updatedAt: new Date() } });
  }

  // Onboarding
  async completeOnboarding(userId: string): Promise<void> {
    await db.update(users).set({ onboardingCompletedAt: new Date(), updatedAt: new Date() }).where(eq(users.id, userId));
  }

  async resetOnboarding(userId: string): Promise<void> {
    await db.update(users).set({ onboardingCompletedAt: null, updatedAt: new Date() }).where(eq(users.id, userId));
  }

  async getOnboardingStatus(userId: string): Promise<boolean> {
    const [row] = await db.select({ onboardingCompletedAt: users.onboardingCompletedAt }).from(users).where(eq(users.id, userId));
    return !!row?.onboardingCompletedAt;
  }

  // Spaces
  async createSpace(data: InsertSpace): Promise<Space> {
    const [created] = await db.insert(spaces).values(data).returning();
    return created;
  }

  async getSpace(id: number): Promise<Space | undefined> {
    const [space] = await db.select().from(spaces).where(eq(spaces.id, id));
    return space;
  }

  async getSpacesForUser(userId: string): Promise<(Space & { role: string })[]> {
    const rows = await db
      .select({ space: spaces, role: spaceMembers.role })
      .from(spaceMembers)
      .innerJoin(spaces, eq(spaceMembers.spaceId, spaces.id))
      .where(eq(spaceMembers.userId, userId))
      .orderBy(spaces.name);
    return rows.map(r => ({ ...r.space, role: r.role }));
  }

  async updateSpace(id: number, data: Partial<InsertSpace>): Promise<Space | undefined> {
    const [updated] = await db.update(spaces).set({ ...data, updatedAt: new Date() }).where(eq(spaces.id, id)).returning();
    return updated;
  }

  async deleteSpace(id: number): Promise<boolean> {
    await db.delete(spaces).where(eq(spaces.id, id));
    return true;
  }

  async addSpaceMember(data: InsertSpaceMember): Promise<SpaceMember> {
    const [created] = await db.insert(spaceMembers).values(data).returning();
    return created;
  }

  async getSpaceMembers(spaceId: number): Promise<(SpaceMember & { user?: { firstName: string | null; lastName: string | null; email: string | null; profileImageUrl: string | null } })[]> {
    const rows = await db
      .select({
        member: spaceMembers,
        user: { firstName: users.firstName, lastName: users.lastName, email: users.email, profileImageUrl: users.profileImageUrl }
      })
      .from(spaceMembers)
      .leftJoin(users, eq(spaceMembers.userId, users.id))
      .where(eq(spaceMembers.spaceId, spaceId))
      .orderBy(spaceMembers.joinedAt);
    return rows.map(r => ({ ...r.member, user: r.user || undefined }));
  }

  async getSpaceMember(spaceId: number, userId: string): Promise<SpaceMember | undefined> {
    const [member] = await db.select().from(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId)));
    return member;
  }

  async updateSpaceMemberRole(spaceId: number, userId: string, role: "owner" | "contributor" | "viewer"): Promise<void> {
    await db.update(spaceMembers)
      .set({ role })
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId)));
  }

  async removeSpaceMember(spaceId: number, userId: string): Promise<boolean> {
    await db.delete(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId)));
    return true;
  }

  async createSpaceInvite(data: InsertSpaceInvite): Promise<SpaceInvite> {
    const [created] = await db.insert(spaceInvites).values(data).returning();
    return created;
  }

  async getSpaceInvite(token: string): Promise<SpaceInvite | undefined> {
    const [invite] = await db.select().from(spaceInvites).where(eq(spaceInvites.token, token));
    return invite;
  }

  async getSpaceInviteById(id: number): Promise<SpaceInvite | undefined> {
    const [invite] = await db.select().from(spaceInvites).where(eq(spaceInvites.id, id));
    return invite;
  }

  async getSpaceInvites(spaceId: number): Promise<SpaceInvite[]> {
    return db.select().from(spaceInvites)
      .where(eq(spaceInvites.spaceId, spaceId))
      .orderBy(desc(spaceInvites.createdAt));
  }

  async revokeSpaceInvite(id: number): Promise<boolean> {
    await db.update(spaceInvites).set({ isRevoked: true }).where(eq(spaceInvites.id, id));
    return true;
  }

  async markInviteUsed(token: string, userId: string): Promise<void> {
    await db.update(spaceInvites)
      .set({ usedAt: new Date(), usedByUserId: userId })
      .where(eq(spaceInvites.token, token));
  }

  async getSpaceRecordings(spaceId: number): Promise<(Recording & { contributorInfo?: { firstName: string | null; lastName: string | null; profileImageUrl: string | null } | null })[]> {
    const contributorUsers = alias(users, "contributor_users");
    const rows = await db
      .select({
        recording: recordingMetadataSelection,
        user: { firstName: contributorUsers.firstName, lastName: contributorUsers.lastName, profileImageUrl: contributorUsers.profileImageUrl }
      })
      .from(recordings)
      // Join on contributorId for authenticated members; falls back to null for guests (who have no real userId)
      .leftJoin(contributorUsers, eq(recordings.contributorId, contributorUsers.id))
      .where(eq(recordings.spaceId, spaceId))
      .orderBy(desc(recordings.storyDate), desc(recordings.recordedAt));
    return rows.map(r => ({
      ...r.recording,
      contributorInfo: r.user && (r.user.firstName !== null || r.user.lastName !== null || r.user.profileImageUrl !== null)
        ? r.user
        : null,
    }));
  }

  async getRecentSpaceActivityForUser(userId: string, limit: number): Promise<(Recording & { spaceName: string | null; contributorInfo?: { firstName: string | null; lastName: string | null; profileImageUrl: string | null } | null })[]> {
    const contributorUsers = alias(users, "contributor_users_recent");
    const rows = await db
      .select({
        recording: recordingMetadataSelection,
        spaceName: spaces.name,
        user: { firstName: contributorUsers.firstName, lastName: contributorUsers.lastName, profileImageUrl: contributorUsers.profileImageUrl },
      })
      .from(recordings)
      .innerJoin(spaces, eq(recordings.spaceId, spaces.id))
      .innerJoin(spaceMembers, eq(spaceMembers.spaceId, spaces.id))
      .leftJoin(contributorUsers, eq(recordings.contributorId, contributorUsers.id))
      .where(eq(spaceMembers.userId, userId))
      .orderBy(desc(recordings.recordedAt))
      .limit(limit);
    return rows.map(r => ({
      ...r.recording,
      spaceName: r.spaceName,
      contributorInfo: r.user && (r.user.firstName !== null || r.user.lastName !== null || r.user.profileImageUrl !== null) ? r.user : null,
    }));
  }

  // On this day
  async getOnThisDayRecordings(userId: string): Promise<Recording[]> {
    const now = new Date();
    const month = now.getMonth() + 1;
    const day = now.getDate();
    const currentYear = now.getFullYear();

    return db.select(recordingMetadataSelection).from(recordings)
      .where(
        and(
          eq(recordings.ownerId, userId),
          sql`EXTRACT(MONTH FROM COALESCE(${recordings.storyDate}, ${recordings.recordedAt})) = ${month}`,
          sql`EXTRACT(DAY FROM COALESCE(${recordings.storyDate}, ${recordings.recordedAt})) = ${day}`,
          sql`EXTRACT(YEAR FROM COALESCE(${recordings.storyDate}, ${recordings.recordedAt})) < ${currentYear}`
        )
      )
      .orderBy(desc(recordings.storyDate), desc(recordings.recordedAt));
  }

  // Audit log
  async createAuditLog(data: InsertAuditLogEntry): Promise<AuditLogEntry> {
    const [created] = await db.insert(auditLog).values(data).returning();
    return created;
  }

  async getAuditLogs(filters?: { actorId?: string; action?: string; from?: Date; to?: Date; limit?: number }): Promise<(AuditLogEntry & { actorName?: string | null })[]> {
    const conditions: any[] = [];
    if (filters?.actorId) conditions.push(eq(auditLog.actorId, filters.actorId));
    if (filters?.action) conditions.push(eq(auditLog.action, filters.action));
    if (filters?.from) conditions.push(gte(auditLog.createdAt, filters.from));
    if (filters?.to) {
      const toEndOfDay = new Date(filters.to);
      toEndOfDay.setHours(23, 59, 59, 999);
      conditions.push(lte(auditLog.createdAt, toEndOfDay));
    }

    const rows = await db
      .select({
        log: auditLog,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(auditLog)
      .leftJoin(users, eq(auditLog.actorId, users.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(auditLog.createdAt))
      .limit(filters?.limit ?? 200);

    return rows.map(r => ({
      ...r.log,
      actorName: r.firstName && r.lastName ? `${r.firstName} ${r.lastName}` : r.log.actorEmail || r.log.actorId,
    }));
  }

  // Storage quota
  async getUserStorageUsage(userId: string): Promise<{ totalBytes: number; recordingCount: number }> {
    const rows = await db
      .select({
        id: recordings.id,
        audioData: recordings.audioData,
        videoData: recordings.videoData,
      })
      .from(recordings)
      .where(eq(recordings.ownerId, userId));
    const media = await db
      .select({
        recordingId: recordingMedia.recordingId,
        kind: recordingMedia.kind,
        byteSize: recordingMedia.byteSize,
      })
      .from(recordingMedia)
      .innerJoin(recordings, eq(recordingMedia.recordingId, recordings.id))
      .where(eq(recordings.ownerId, userId));
    const storedSizes = new Map(media.map(item => [
      `${item.recordingId}:${item.kind}`,
      item.byteSize,
    ]));
    // byteSize is captured from the exact Buffer sent to App Storage and new
    // writes/backfill verify the downloaded object against that byte count and
    // SHA-256. The SDK does not expose object-size metadata, so this avoids
    // re-downloading every recording whenever Profile displays quota usage.
    let totalBytes = media.reduce((sum, item) => sum + item.byteSize, 0);
    for (const r of rows) {
      if (r.audioData && !storedSizes.has(`${r.id}:audio`)) {
        totalBytes += Buffer.from(r.audioData, "base64").length;
      }
      if (r.videoData && !storedSizes.has(`${r.id}:video`)) {
        totalBytes += Buffer.from(r.videoData, "base64").length;
      }
    }

    return { totalBytes, recordingCount: rows.length };
  }

  // Account deletion
  async scheduleAccountDeletion(userId: string): Promise<Date> {
    const deletionDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const [row] = await db
      .update(users)
      .set({ deletionScheduledAt: deletionDate, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ deletionScheduledAt: users.deletionScheduledAt });
    return row?.deletionScheduledAt ?? deletionDate;
  }

  async cancelAccountDeletion(userId: string): Promise<void> {
    await db.update(users).set({ deletionScheduledAt: null, updatedAt: new Date() }).where(eq(users.id, userId));
  }

  async getDeletionScheduledAt(userId: string): Promise<Date | null | undefined> {
    const [row] = await db.select({ deletionScheduledAt: users.deletionScheduledAt }).from(users).where(eq(users.id, userId));
    return row?.deletionScheduledAt;
  }

  async deleteUserAccount(userId: string): Promise<void> {
    const { cleanupLegacyVoiceForAccountDeletion } = await import("./legacy-voice-account-cleanup");
    await cleanupLegacyVoiceForAccountDeletion(userId);

    // External objects are removed before any database rows. If object storage
    // is unavailable, throw so scheduled deletion can retry without discarding
    // the references needed for that retry.
    const ownedSpaces = await db.select({ id: spaces.id }).from(spaces).where(eq(spaces.ownerId, userId));
    const ownedSpaceIds = ownedSpaces.map(space => space.id);
    const mediaOwnerCondition = ownedSpaceIds.length
      ? or(
          eq(recordings.ownerId, userId),
          and(
            inArray(recordings.spaceId, ownedSpaceIds),
            sql`${recordings.ownerId} LIKE 'guest:%'`,
          ),
        )
      : eq(recordings.ownerId, userId);
    const ownedMedia = await db
      .select({ objectKey: recordingMedia.objectKey })
      .from(recordingMedia)
      .innerJoin(recordings, eq(recordingMedia.recordingId, recordings.id))
      .where(mediaOwnerCondition);
    for (const item of ownedMedia) await deleteRecordingMediaObject(item.objectKey);

    // Capture the user's email so the final audit entry has a stable identifier
    // after the user row is gone.
    const [userRow] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    const actorEmail = userRow?.email ?? null;

    // 1. Remove user from spaces they belong to (but don't own)
    await db.delete(spaceMembers).where(eq(spaceMembers.userId, userId));

    // 2. Guest submissions are not owned by a registered user, so remove those
    // attached to the deleting user's Spaces along with their external objects.
    if (ownedSpaceIds.length) {
      await db.delete(recordings).where(and(
        inArray(recordings.spaceId, ownedSpaceIds),
        sql`${recordings.ownerId} LIKE 'guest:%'`,
      ));
    }

    // 3. Delete spaces owned by user (cascades spaceMembers + spaceInvites via FK)
    await db.delete(spaces).where(eq(spaces.ownerId, userId));

    // 3. Delete comments authored by user
    await db.delete(comments).where(eq(comments.authorId, userId));

    // 4. Delete shares sent to or by user
    await db.delete(shares).where(
      or(eq(shares.sharedWithUserId, userId), eq(shares.sharedByUserId, userId))
    );

    // 5. Delete case studies (cascades caseStudyRecordings via FK)
    await db.delete(caseStudies).where(eq(caseStudies.ownerId, userId));

    // 6. Delete chat conversations owned by user (cascades messages via FK)
    await db.delete(conversations).where(eq(conversations.ownerId, userId));

    // 7. Delete collections (cascades collectionRecordings via FK)
    await db.delete(collections).where(eq(collections.ownerId, userId));

    // 8. Delete narratives
    await db.delete(narratives).where(eq(narratives.ownerId, userId));

    // 9. Delete tags (cascades recordingTags via FK)
    await db.delete(tags).where(eq(tags.ownerId, userId));

    // 10. Delete recordings
    await db.delete(recordings).where(eq(recordings.ownerId, userId));

    // 11. Delete memoir exports + payment history + gifts purchased
    await db.delete(memoirExports).where(eq(memoirExports.userId, userId));
    await db.delete(stripePaymentRecords).where(eq(stripePaymentRecords.userId, userId));
    await db.delete(gifts).where(eq(gifts.purchaserId, userId));

    // 12. Delete push subscriptions and subscription record
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    await db.delete(subscriptions).where(eq(subscriptions.userId, userId));

    // 13. Delete prior audit log entries actored by this user, then write a
    // final entry recording the account removal so the action is traceable.
    await db.delete(auditLog).where(eq(auditLog.actorId, userId));
    await db.insert(auditLog).values({
      actorId: userId,
      actorEmail,
      action: "account.deleted",
      resourceType: "user",
      resourceId: userId,
      details: { reason: "scheduled_deletion_grace_period_expired" },
    });

    // 14. Delete the user record
    await db.delete(users).where(eq(users.id, userId));
  }

  async processScheduledDeletions(): Promise<number> {
    const now = new Date();
    const due = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`${users.deletionScheduledAt} IS NOT NULL AND ${users.deletionScheduledAt} <= ${now}`);
    let deleted = 0;
    for (const row of due) {
      try {
        await this.deleteUserAccount(row.id);
        deleted++;
      } catch (err) {
        // Log and keep going so one bad row doesn't block the rest of the sweep.
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[deletion] Failed to delete user ${row.id}: ${msg}`);
      }
    }
    return deleted;
  }

  // Gifts
  async createGift(data: InsertGift): Promise<Gift> {
    const [created] = await db.insert(gifts).values(data).returning();
    return created;
  }

  async getGiftByCode(code: string): Promise<Gift | undefined> {
    const [row] = await db.select().from(gifts).where(eq(gifts.code, code.toUpperCase()));
    return row;
  }

  async getGiftByCheckoutSession(sessionId: string, purchaserId: string): Promise<Gift | undefined> {
    const [row] = await db.select().from(gifts).where(and(
      eq(gifts.stripeSessionId, sessionId),
      eq(gifts.purchaserId, purchaserId),
    ));
    return row;
  }

  async getGiftById(id: number): Promise<Gift | undefined> {
    const [row] = await db.select().from(gifts).where(eq(gifts.id, id));
    return row;
  }

  async getGiftsSentByUser(userId: string): Promise<Gift[]> {
    return db.select().from(gifts)
      .where(eq(gifts.purchaserId, userId))
      .orderBy(desc(gifts.purchasedAt));
  }

  async getGiftsReceivedByUser(userId: string): Promise<Gift[]> {
    return db.select().from(gifts)
      .where(eq(gifts.redeemedBy, userId))
      .orderBy(desc(gifts.redeemedAt));
  }

  async redeemGift(code: string, userId: string): Promise<{ success: boolean; gift?: Gift; error?: string }> {
    return db.transaction(async (tx) => {
      const [gift] = await tx.select().from(gifts).where(eq(gifts.code, code.toUpperCase())).for("update");
      if (!gift) return { success: false, error: "Invalid gift code" };
      if (gift.status === "redeemed") return { success: false, error: "This gift has already been redeemed" };
      if (gift.status === "expired") return { success: false, error: "This gift has expired" };
      if (gift.expiresAt && new Date() > gift.expiresAt) {
        await tx.update(gifts).set({ status: "expired" }).where(eq(gifts.id, gift.id));
        return { success: false, error: "This gift code has expired" };
      }
      if (gift.purchaserId === userId) return { success: false, error: "You cannot redeem your own gift" };

      const now = new Date();
      const periodEnd = new Date(now.getTime() + gift.months * 30 * 24 * 60 * 60 * 1000);

      const [existing] = await tx.select().from(subscriptions).where(eq(subscriptions.userId, userId));
      if (existing?.status === "active" && existing.currentPeriodEnd && existing.currentPeriodEnd > now) {
        const extendedEnd = new Date(existing.currentPeriodEnd.getTime() + gift.months * 30 * 24 * 60 * 60 * 1000);
        await tx.update(subscriptions)
          .set({ currentPeriodEnd: extendedEnd, updatedAt: new Date() })
          .where(eq(subscriptions.userId, userId));
      } else {
        await tx.insert(subscriptions)
          .values({
            userId,
            status: "active",
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            monthlyRecordingCount: existing?.monthlyRecordingCount ?? 0,
            monthlyResetDate: existing?.monthlyResetDate ?? new Date(now.getFullYear(), now.getMonth() + 1, 1),
          })
          .onConflictDoUpdate({
            target: subscriptions.userId,
            set: { status: "active", currentPeriodStart: now, currentPeriodEnd: periodEnd, updatedAt: new Date() },
          });
      }

      const [updated] = await tx.update(gifts)
        .set({ status: "redeemed", redeemedBy: userId, redeemedAt: now })
        .where(eq(gifts.id, gift.id))
        .returning();
      return { success: true, gift: updated };
    });
  }

  async markGiftSent(id: number): Promise<void> {
    await db.update(gifts).set({ status: "sent" }).where(eq(gifts.id, id));
  }

  async getBillingHistory(userId: string): Promise<{
    subscription: Subscription | undefined;
    giftsSent: Gift[];
    giftsReceived: Gift[];
    payments: Array<{
      sessionId: string;
      paidAt: Date;
      type: "monthly" | "annual" | "video" | "gift";
      months?: number;
    }>;
  }> {
    const [subscription] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
    const giftsSent = await this.getGiftsSentByUser(userId);
    const giftsReceived = await this.getGiftsReceivedByUser(userId);

    const payments = await db.select()
      .from(stripePaymentRecords)
      .where(eq(stripePaymentRecords.userId, userId))
      .orderBy(desc(stripePaymentRecords.fulfilledAt));

    const giftByOrderId = new Map(
      giftsSent.filter(g => g.stripeSessionId).map(g => [g.stripeSessionId!, g])
    );

    const paymentHistory = payments.map(payment => {
      const type: "monthly" | "annual" | "video" | "gift" =
        payment.productKey.startsWith("gift_") ? "gift" :
        payment.productKey === "video_upgrade" ? "video" :
        payment.productKey === "premium_annual" ? "annual" : "monthly";
      const months = type === "gift" ? giftByOrderId.get(payment.sessionId)?.months : undefined;
      return { sessionId: payment.sessionId, paidAt: payment.fulfilledAt, type, months };
    });

    return { subscription, giftsSent, giftsReceived, payments: paymentHistory };
  }
}

export const storage = new DatabaseStorage();