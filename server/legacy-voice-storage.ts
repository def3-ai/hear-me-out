import { and, desc, eq, gte, gt, inArray, isNotNull, sql } from "drizzle-orm";
import {
  collections,
  collectionRecordings,
  legacyVoiceActivationRequests,
  legacyVoiceContacts,
  legacyVoiceConsents,
  legacyVoiceConversations,
  legacyVoiceMessages,
  legacyVoiceProfiles,
  legacyVoiceSelections,
  legacyVoiceSubscriptions,
  legacyVoiceUsage,
  auditLog,
  recordingMedia,
  recordings,
  systemConfig,
  type LegacyVoiceActivationRequest,
  type LegacyVoiceContact,
  type LegacyVoiceConversation,
  type LegacyVoiceMessage,
  type LegacyVoiceProfile,
  type LegacyVoiceSelection,
  type LegacyVoiceSubscription,
} from "@shared/schema";
import { db } from "./db";
import {
  canLegacyVoiceOwnerConfigure,
  canRequestLegacyVoiceActivation,
  getTranscriptForSpeakerReview,
  isLegacyVoiceRecordingEligible,
  normalizeLegacyVoiceEmail,
  sha256Text,
  type LegacyVoiceRecordingCandidate,
} from "./legacy-voice-domain";

export type LegacyVoiceRecordingRow = LegacyVoiceRecordingCandidate & {
  title: string | null;
  storyDate: Date | null;
  hasAudio: boolean;
};

export async function getOrCreateLegacyVoiceProfile(ownerId: string): Promise<LegacyVoiceProfile> {
  await db.insert(legacyVoiceProfiles)
    .values({ ownerId })
    .onConflictDoNothing({ target: legacyVoiceProfiles.ownerId });
  const [profile] = await db.select().from(legacyVoiceProfiles)
    .where(eq(legacyVoiceProfiles.ownerId, ownerId)).limit(1);
  if (!profile) throw new Error("Legacy Voice profile could not be created");
  return profile;
}

export async function getLegacyVoiceProfileByOwner(ownerId: string): Promise<LegacyVoiceProfile | undefined> {
  const [profile] = await db.select().from(legacyVoiceProfiles)
    .where(eq(legacyVoiceProfiles.ownerId, ownerId)).limit(1);
  return profile;
}

export async function getLegacyVoiceProfile(profileId: number): Promise<LegacyVoiceProfile | undefined> {
  const [profile] = await db.select().from(legacyVoiceProfiles)
    .where(eq(legacyVoiceProfiles.id, profileId)).limit(1);
  return profile;
}

export async function updateLegacyVoiceProfile(
  profileId: number,
  values: Partial<typeof legacyVoiceProfiles.$inferInsert>,
): Promise<LegacyVoiceProfile | undefined> {
  const [profile] = await db.update(legacyVoiceProfiles)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(legacyVoiceProfiles.id, profileId))
    .returning();
  return profile;
}

export async function listLegacyVoiceRecordings(ownerId: string): Promise<LegacyVoiceRecordingRow[]> {
  const rows = await db.select({
    id: recordings.id,
    ownerId: recordings.ownerId,
    spaceId: recordings.spaceId,
    contributorId: recordings.contributorId,
    guestSubmissionKey: recordings.guestSubmissionKey,
    duration: recordings.duration,
    mediaType: recordings.mediaType,
    transcription: recordings.transcription,
    transcriptOriginal: recordings.transcriptOriginal,
    transcriptEdited: recordings.transcriptEdited,
    title: recordings.title,
    storyDate: recordings.storyDate,
    hasLegacyMedia: sql<boolean>`${recordings.audioData} IS NOT NULL OR ${recordings.videoData} IS NOT NULL`,
  }).from(recordings)
    .where(eq(recordings.ownerId, ownerId))
    .orderBy(desc(recordings.recordedAt));

  const mediaRows = rows.length
    ? await db.select({ recordingId: recordingMedia.recordingId, kind: recordingMedia.kind })
      .from(recordingMedia)
      .where(inArray(recordingMedia.recordingId, rows.map(row => row.id)))
    : [];
  const hasMedia = new Map<number, Set<string>>();
  for (const media of mediaRows) {
    const values = hasMedia.get(media.recordingId) ?? new Set<string>();
    values.add(media.kind);
    hasMedia.set(media.recordingId, values);
  }

  return rows
    .filter(row => isLegacyVoiceRecordingEligible(row, ownerId))
    .map(row => ({
      id: row.id,
      ownerId: row.ownerId,
      spaceId: row.spaceId,
      contributorId: row.contributorId,
      guestSubmissionKey: row.guestSubmissionKey,
      duration: row.duration,
      mediaType: row.mediaType,
      transcription: row.transcription,
      transcriptOriginal: row.transcriptOriginal,
      transcriptEdited: row.transcriptEdited,
      title: row.title,
      storyDate: row.storyDate,
      hasAudio: row.hasLegacyMedia || !!hasMedia.get(row.id)?.size,
    }));
}

export async function getLegacyVoiceRecordingForOwner(
  ownerId: string,
  recordingId: number,
): Promise<LegacyVoiceRecordingRow | undefined> {
  const [row] = await db.select({
    id: recordings.id,
    ownerId: recordings.ownerId,
    spaceId: recordings.spaceId,
    contributorId: recordings.contributorId,
    guestSubmissionKey: recordings.guestSubmissionKey,
    duration: recordings.duration,
    mediaType: recordings.mediaType,
    transcription: recordings.transcription,
    transcriptOriginal: recordings.transcriptOriginal,
    transcriptEdited: recordings.transcriptEdited,
    title: recordings.title,
    storyDate: recordings.storyDate,
    hasLegacyMedia: sql<boolean>`${recordings.audioData} IS NOT NULL OR ${recordings.videoData} IS NOT NULL`,
  }).from(recordings)
    .where(and(eq(recordings.ownerId, ownerId), eq(recordings.id, recordingId)))
    .limit(1);
  if (!row || !isLegacyVoiceRecordingEligible(row, ownerId)) return undefined;
  const [media] = await db.select({ recordingId: recordingMedia.recordingId })
    .from(recordingMedia).where(eq(recordingMedia.recordingId, recordingId)).limit(1);
  return {
    id: row.id,
    ownerId: row.ownerId,
    spaceId: row.spaceId,
    contributorId: row.contributorId,
    guestSubmissionKey: row.guestSubmissionKey,
    duration: row.duration,
    mediaType: row.mediaType,
    transcription: row.transcription,
    transcriptOriginal: row.transcriptOriginal,
    transcriptEdited: row.transcriptEdited,
    title: row.title,
    storyDate: row.storyDate,
    hasAudio: row.hasLegacyMedia || !!media,
  };
}

export async function listLegacyVoiceCollections(ownerId: string): Promise<Array<{
  id: number;
  name: string;
  recordingIds: number[];
}>> {
  const rows = await db.select({ id: collections.id, name: collections.name })
    .from(collections).where(eq(collections.ownerId, ownerId)).orderBy(collections.name);
  if (rows.length === 0) return [];
  const recordingsInCollections = await db.select({
    collectionId: collectionRecordings.collectionId,
    recordingId: collectionRecordings.recordingId,
  }).from(collectionRecordings)
    .where(inArray(collectionRecordings.collectionId, rows.map(row => row.id)));
  const idsByCollection = new Map<number, number[]>();
  for (const item of recordingsInCollections) {
    idsByCollection.set(item.collectionId, [...(idsByCollection.get(item.collectionId) ?? []), item.recordingId]);
  }
  return rows.map(row => ({ ...row, recordingIds: idsByCollection.get(row.id) ?? [] }));
}

export async function listLegacyVoiceSelections(profileId: number): Promise<LegacyVoiceSelection[]> {
  return db.select().from(legacyVoiceSelections)
    .where(eq(legacyVoiceSelections.profileId, profileId))
    .orderBy(legacyVoiceSelections.recordingId);
}

export async function listCurrentLegacyVoiceSelections(profileId: number): Promise<LegacyVoiceSelection[]> {
  const profile = await getLegacyVoiceProfile(profileId);
  if (!profile || profile.status === "deleted") return [];
  const selections = await listLegacyVoiceSelections(profileId);
  const current: LegacyVoiceSelection[] = [];
  for (const selection of selections) {
    const recording = await getLegacyVoiceRecordingForOwner(profile.ownerId, selection.recordingId);
    if (!recording || !recording.hasAudio || !isLegacyVoiceRecordingEligible(recording, profile.ownerId)) continue;
    const transcript = getTranscriptForSpeakerReview(recording);
    if (!transcript || sha256Text(transcript) !== selection.transcriptSha256) continue;
    current.push(selection);
  }
  return current;
}

export async function hasLegacyVoiceSelection(recordingId: number): Promise<boolean> {
  const [row] = await db.select({ id: legacyVoiceSelections.id }).from(legacyVoiceSelections)
    .where(eq(legacyVoiceSelections.recordingId, recordingId)).limit(1);
  return !!row;
}

export async function replaceLegacyVoiceSelections(
  profile: LegacyVoiceProfile,
  ownerId: string,
  approvals: Array<{ recordingId: number; transcriptSha256: string }>,
): Promise<LegacyVoiceSelection[]> {
  if (!canLegacyVoiceOwnerConfigure(profile.ownerId, ownerId, profile.status)) {
    if (profile.ownerId !== ownerId) throw new Error("Only the account owner may change Legacy Voice selections");
    throw new Error("Legacy Voice selections are locked");
  }
  const approvalById = new Map(approvals.map(item => [item.recordingId, item.transcriptSha256]));
  const uniqueIds = [...approvalById.keys()];
  if (uniqueIds.length > 500) throw new Error("Select no more than 500 recordings");

  return db.transaction(async tx => {
    const rows = uniqueIds.length
      ? await tx.select({
          id: recordings.id,
          ownerId: recordings.ownerId,
          spaceId: recordings.spaceId,
          contributorId: recordings.contributorId,
          guestSubmissionKey: recordings.guestSubmissionKey,
          duration: recordings.duration,
          mediaType: recordings.mediaType,
          transcription: recordings.transcription,
          transcriptOriginal: recordings.transcriptOriginal,
          transcriptEdited: recordings.transcriptEdited,
        }).from(recordings).where(inArray(recordings.id, uniqueIds))
      : [];
    if (rows.length !== uniqueIds.length) throw new Error("One or more selected recordings no longer exist");

    const mediaRows = uniqueIds.length
      ? await tx.select({ recordingId: recordingMedia.recordingId })
        .from(recordingMedia)
        .where(inArray(recordingMedia.recordingId, uniqueIds))
      : [];
    const hasStoredMedia = new Set(mediaRows.map(row => row.recordingId));
    const legacyMediaRows = uniqueIds.length
      ? await tx.select({
          id: recordings.id,
          hasLegacyMedia: sql<boolean>`${recordings.audioData} IS NOT NULL OR ${recordings.videoData} IS NOT NULL`,
        }).from(recordings).where(inArray(recordings.id, uniqueIds))
      : [];
    const hasLegacyMedia = new Set(legacyMediaRows.filter(row => row.hasLegacyMedia).map(row => row.id));

    const prepared: Array<typeof legacyVoiceSelections.$inferInsert> = [];
    for (const row of rows) {
      if (!isLegacyVoiceRecordingEligible(row, ownerId)) {
        throw new Error("Only recordings made by the account owner can be selected");
      }
      if (!hasStoredMedia.has(row.id) && !hasLegacyMedia.has(row.id)) {
        throw new Error("Each selected recording must still have playable audio");
      }
      const transcript = getTranscriptForSpeakerReview(row);
      if (!transcript) throw new Error("Each selected recording must have a transcript to review");
      if (approvalById.get(row.id) !== sha256Text(transcript)) {
        throw new Error("Review and approve the current transcript before selecting this recording");
      }
      const duration = row.duration ?? 0;
      if (!Number.isSafeInteger(duration) || duration <= 0) {
        throw new Error("Each selected recording must have a measured duration");
      }
      prepared.push({
        profileId: profile.id,
        recordingId: row.id,
        transcriptSnapshot: transcript,
        transcriptSha256: sha256Text(transcript),
        audioSeconds: duration,
        approvedAt: new Date(),
      });
    }
    await tx.delete(legacyVoiceSelections).where(eq(legacyVoiceSelections.profileId, profile.id));
    if (prepared.length > 0) await tx.insert(legacyVoiceSelections).values(prepared);
    await tx.update(legacyVoiceProfiles)
      .set({
        status: profile.status === "paused" ? "paused" : "setup",
        providerStatus: "needs_retraining",
        updatedAt: new Date(),
      })
      .where(eq(legacyVoiceProfiles.id, profile.id));
    return tx.select().from(legacyVoiceSelections)
      .where(eq(legacyVoiceSelections.profileId, profile.id))
      .orderBy(legacyVoiceSelections.recordingId);
  });
}

export async function createLegacyVoiceConsent(input: {
  profileId: number;
  ownerId: string;
  statementText: string;
  statementVersion: string;
  recordingObjectKey: string;
  recordingContentType: string;
  recordingSha256: string;
}): Promise<void> {
  await db.transaction(async tx => {
    const [profile] = await tx.select().from(legacyVoiceProfiles)
      .where(and(eq(legacyVoiceProfiles.id, input.profileId), eq(legacyVoiceProfiles.ownerId, input.ownerId)))
      .limit(1);
    if (!profile || !canLegacyVoiceOwnerConfigure(profile.ownerId, input.ownerId, profile.status)) {
      throw new Error("Legacy Voice consent is unavailable for this account");
    }
    await tx.insert(legacyVoiceConsents).values({
      profileId: profile.id,
      statementText: input.statementText,
      statementVersion: input.statementVersion,
      recordingObjectKey: input.recordingObjectKey,
      recordingContentType: input.recordingContentType,
      recordingSha256: input.recordingSha256,
      consentedAt: new Date(),
    });
    await tx.insert(auditLog).values({
      actorId: input.ownerId, action: "legacy_voice_consent_recorded",
      resourceType: "legacy_voice_profile", resourceId: String(profile.id),
      details: { statementVersion: input.statementVersion, audioSha256: input.recordingSha256 },
    });
    await tx.update(legacyVoiceProfiles).set({
      status: "setup",
      providerStatus: "consent_recorded",
      updatedAt: new Date(),
    }).where(eq(legacyVoiceProfiles.id, profile.id));
  });
}

export async function getLatestLegacyVoiceConsent(profileId: number) {
  const [consent] = await db.select().from(legacyVoiceConsents)
    .where(eq(legacyVoiceConsents.profileId, profileId))
    .orderBy(desc(legacyVoiceConsents.consentedAt))
    .limit(1);
  return consent;
}

export async function getLatestLegacyVoiceConsentForOwner(ownerId: string) {
  const [consent] = await db.select({ consent: legacyVoiceConsents })
    .from(legacyVoiceConsents)
    .innerJoin(legacyVoiceProfiles, eq(legacyVoiceConsents.profileId, legacyVoiceProfiles.id))
    .where(eq(legacyVoiceProfiles.ownerId, ownerId))
    .orderBy(desc(legacyVoiceConsents.consentedAt))
    .limit(1);
  return consent?.consent;
}

export async function addLegacyVoiceContact(
  profileId: number,
  email: string,
  tokenSha256: string,
  expiresAt: Date,
): Promise<LegacyVoiceContact> {
  const normalized = normalizeLegacyVoiceEmail(email);
  const [contact] = await db.insert(legacyVoiceContacts).values({
    profileId,
    email: normalized,
    status: "invited",
    claimTokenSha256: tokenSha256,
    claimExpiresAt: expiresAt,
    claimedUserId: null,
    claimedAt: null,
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: [legacyVoiceContacts.profileId, legacyVoiceContacts.email],
    set: {
      status: "invited",
      claimTokenSha256: tokenSha256,
      claimExpiresAt: expiresAt,
      claimedUserId: null,
      claimedAt: null,
      updatedAt: new Date(),
    },
  }).returning();
  return contact;
}

export async function listLegacyVoiceContacts(profileId: number): Promise<LegacyVoiceContact[]> {
  return db.select().from(legacyVoiceContacts)
    .where(eq(legacyVoiceContacts.profileId, profileId))
    .orderBy(legacyVoiceContacts.email);
}

export async function getLegacyVoiceContact(contactId: number): Promise<LegacyVoiceContact | undefined> {
  const [contact] = await db.select().from(legacyVoiceContacts)
    .where(eq(legacyVoiceContacts.id, contactId)).limit(1);
  return contact;
}

export async function findLegacyVoiceContactForUser(profileId: number, userId: string): Promise<LegacyVoiceContact | undefined> {
  const [contact] = await db.select().from(legacyVoiceContacts)
    .where(and(
      eq(legacyVoiceContacts.profileId, profileId),
      eq(legacyVoiceContacts.claimedUserId, userId),
      eq(legacyVoiceContacts.status, "claimed"),
    )).limit(1);
  return contact;
}

export async function findApprovedLegacyVoiceContactForUser(profileId: number, userId: string): Promise<LegacyVoiceContact | undefined> {
  const contact = await findLegacyVoiceContactForUser(profileId, userId);
  if (!contact) return undefined;
  const latest = await getLatestLegacyVoiceActivationForContact(profileId, contact.id);
  return latest?.status === "approved" ? contact : undefined;
}

export async function claimLegacyVoiceContact(
  tokenSha256: string,
  userId: string,
  email: string,
): Promise<LegacyVoiceContact | undefined> {
  const [contact] = await db.update(legacyVoiceContacts).set({
    status: "claimed",
    claimedUserId: userId,
    claimTokenSha256: null,
    claimExpiresAt: null,
    claimedAt: new Date(),
    updatedAt: new Date(),
  }).where(and(
    eq(legacyVoiceContacts.claimTokenSha256, tokenSha256),
    eq(legacyVoiceContacts.email, normalizeLegacyVoiceEmail(email)),
    eq(legacyVoiceContacts.status, "invited"),
    gt(legacyVoiceContacts.claimExpiresAt, new Date()),
  )).returning();
  return contact;
}

export async function removeLegacyVoiceContact(profileId: number, contactId: number): Promise<boolean> {
  return db.transaction(async tx => {
    const [contact] = await tx.select({ id: legacyVoiceContacts.id })
      .from(legacyVoiceContacts)
      .where(and(
        eq(legacyVoiceContacts.id, contactId),
        eq(legacyVoiceContacts.profileId, profileId),
      )).limit(1);
    if (!contact) return false;
    const conversations = await tx.select({ id: legacyVoiceConversations.id })
      .from(legacyVoiceConversations)
      .where(and(
        eq(legacyVoiceConversations.profileId, profileId),
        eq(legacyVoiceConversations.contactId, contactId),
      ));
    const conversationIds = conversations.map(item => item.id);
    if (conversationIds.length) {
      await tx.update(legacyVoiceMessages).set({
        content: "[deleted]",
        sourceRecordingIds: [],
        role: "redacted",
      }).where(inArray(legacyVoiceMessages.conversationId, conversationIds));
    }
    await tx.update(legacyVoiceActivationRequests).set({
      status: "cancelled",
      reviewNote: "Contact access was revoked by the speaker.",
      notificationStatus: "not_applicable",
      decidedAt: new Date(),
      proofObjectKey: null,
      proofContentType: null,
      proofSha256: null,
      proofByteSize: null,
      updatedAt: new Date(),
    }).where(and(
      eq(legacyVoiceActivationRequests.contactId, contactId),
      eq(legacyVoiceActivationRequests.status, "pending"),
    ));
    await tx.update(legacyVoiceContacts).set({
      status: "revoked",
      claimedUserId: null,
      claimTokenSha256: null,
      claimExpiresAt: null,
      updatedAt: new Date(),
    }).where(eq(legacyVoiceContacts.id, contactId));
    return true;
  });
}

export async function createLegacyVoiceActivationRequest(input: {
  profileId: number;
  contactId: number;
  requesterUserId: string;
  relationship: string;
  proofObjectKey: string;
  proofContentType: string;
  proofSha256: string;
  proofByteSize: number;
}): Promise<LegacyVoiceActivationRequest> {
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(0, ${input.profileId})`);
    const [profile] = await tx.select().from(legacyVoiceProfiles)
      .where(eq(legacyVoiceProfiles.id, input.profileId)).limit(1);
    const [contact] = await tx.select().from(legacyVoiceContacts)
      .where(and(
        eq(legacyVoiceContacts.id, input.contactId),
        eq(legacyVoiceContacts.profileId, input.profileId),
        eq(legacyVoiceContacts.claimedUserId, input.requesterUserId),
        eq(legacyVoiceContacts.status, "claimed"),
      )).limit(1);
    if (!profile || !contact || !canRequestLegacyVoiceActivation(profile.status, profile.providerStatus, contact.status)) {
      throw new Error("Legacy Voice activation is not available for this contact");
    }
    const [existing] = await tx.select({ id: legacyVoiceActivationRequests.id })
      .from(legacyVoiceActivationRequests)
      .where(and(
        eq(legacyVoiceActivationRequests.profileId, input.profileId),
        eq(legacyVoiceActivationRequests.contactId, input.contactId),
        inArray(legacyVoiceActivationRequests.status, ["pending", "approved"]),
      )).limit(1);
    if (existing) throw new Error("A Legacy Voice activation request is already awaiting review");
    const [request] = await tx.insert(legacyVoiceActivationRequests).values({
      ...input,
      status: "pending",
      notificationStatus: "pending",
    }).returning();
    await tx.insert(auditLog).values({
      actorId: input.requesterUserId, action: "legacy_voice_activation_requested",
      resourceType: "legacy_voice_activation_request", resourceId: String(request.id),
      details: { profileId: input.profileId, contactId: input.contactId },
    });
    return request;
  });
}

export async function listPendingLegacyVoiceActivationRequests() {
  return db.select({
    request: legacyVoiceActivationRequests,
    contactEmail: legacyVoiceContacts.email,
    speakerId: legacyVoiceProfiles.ownerId,
  }).from(legacyVoiceActivationRequests)
    .innerJoin(legacyVoiceContacts, eq(legacyVoiceActivationRequests.contactId, legacyVoiceContacts.id))
    .innerJoin(legacyVoiceProfiles, eq(legacyVoiceActivationRequests.profileId, legacyVoiceProfiles.id))
    .where(eq(legacyVoiceActivationRequests.status, "pending"))
    .orderBy(legacyVoiceActivationRequests.createdAt);
}

export async function listFailedLegacyVoiceNotifications() {
  return db.select({
    request: legacyVoiceActivationRequests,
    contactEmail: legacyVoiceContacts.email,
    speakerId: legacyVoiceProfiles.ownerId,
  }).from(legacyVoiceActivationRequests)
    .innerJoin(legacyVoiceContacts, eq(legacyVoiceActivationRequests.contactId, legacyVoiceContacts.id))
    .innerJoin(legacyVoiceProfiles, eq(legacyVoiceActivationRequests.profileId, legacyVoiceProfiles.id))
    .where(and(
      inArray(legacyVoiceActivationRequests.status, ["approved", "declined"]),
      inArray(legacyVoiceActivationRequests.notificationStatus, ["failed", "pending"]),
    ))
    .orderBy(desc(legacyVoiceActivationRequests.decidedAt));
}

export async function listLegacyVoiceProofCleanupQueue() {
  return db.select({
    request: legacyVoiceActivationRequests,
    contactEmail: legacyVoiceContacts.email,
  }).from(legacyVoiceActivationRequests)
    .innerJoin(legacyVoiceContacts, eq(legacyVoiceActivationRequests.contactId, legacyVoiceContacts.id))
    .where(and(
      inArray(legacyVoiceActivationRequests.status, ["approved", "declined", "cancelled"]),
      isNotNull(legacyVoiceActivationRequests.proofObjectKey),
    ))
    .orderBy(desc(legacyVoiceActivationRequests.decidedAt));
}

export async function getLegacyVoiceActivationRequest(id: number): Promise<LegacyVoiceActivationRequest | undefined> {
  const [request] = await db.select().from(legacyVoiceActivationRequests)
    .where(eq(legacyVoiceActivationRequests.id, id)).limit(1);
  return request;
}

export async function getLatestLegacyVoiceActivationForContact(profileId: number, contactId: number) {
  const [request] = await db.select({
    status: legacyVoiceActivationRequests.status,
    createdAt: legacyVoiceActivationRequests.createdAt,
    notificationStatus: legacyVoiceActivationRequests.notificationStatus,
  }).from(legacyVoiceActivationRequests)
    .where(and(
      eq(legacyVoiceActivationRequests.profileId, profileId),
      eq(legacyVoiceActivationRequests.contactId, contactId),
    ))
    .orderBy(desc(legacyVoiceActivationRequests.createdAt))
    .limit(1);
  return request;
}

export async function decideLegacyVoiceActivationRequest(
  id: number,
  reviewerId: string,
  decision: "approved" | "declined",
  reviewNote: string | null,
): Promise<{ request: LegacyVoiceActivationRequest; profile: LegacyVoiceProfile }> {
  return db.transaction(async tx => {
    const [request] = await tx.select().from(legacyVoiceActivationRequests)
      .where(eq(legacyVoiceActivationRequests.id, id)).limit(1);
    if (!request) throw new Error("Activation request not found");
    await tx.execute(sql`SELECT pg_advisory_xact_lock(0, ${request.profileId})`);
    const [current] = await tx.select().from(legacyVoiceActivationRequests)
      .where(eq(legacyVoiceActivationRequests.id, id)).limit(1);
    if (!current || current.status !== "pending") throw new Error("Activation request is no longer pending");
    if (decision === "declined" && !reviewNote?.trim()) throw new Error("A decline reason is required");
    const [profile] = await tx.select().from(legacyVoiceProfiles)
      .where(eq(legacyVoiceProfiles.id, current.profileId)).limit(1);
    if (!profile) throw new Error("Legacy Voice profile not found");
    const contact = await tx.select().from(legacyVoiceContacts)
      .where(and(eq(legacyVoiceContacts.id, current.contactId), eq(legacyVoiceContacts.status, "claimed"))).limit(1);
    if (decision === "approved" && (!contact.length || !["ready", "memorial"].includes(profile.status) || profile.providerStatus !== "ready")) {
      throw new Error("Only a verified, trained Legacy Voice can be activated");
    }
    const [updatedRequest] = await tx.update(legacyVoiceActivationRequests).set({
      status: decision,
      reviewerId,
      reviewNote,
      decidedAt: new Date(),
      updatedAt: new Date(),
      notificationStatus: "pending",
    }).where(eq(legacyVoiceActivationRequests.id, id)).returning();
    const [updatedProfile] = await tx.update(legacyVoiceProfiles).set({
      ...(decision === "approved" ? { status: "memorial" } : {}),
      updatedAt: new Date(),
    }).where(eq(legacyVoiceProfiles.id, profile.id)).returning();
    await tx.insert(auditLog).values({
      actorId: reviewerId, action: "legacy_voice_activation_reviewed",
      resourceType: "legacy_voice_activation_request", resourceId: String(id),
      details: { decision, reviewNote, profileId: profile.id, contactId: current.contactId, memorial: updatedProfile.status === "memorial" },
    });
    return { request: updatedRequest, profile: updatedProfile };
  });
}

export async function clearActivationProof(id: number): Promise<void> {
  await db.update(legacyVoiceActivationRequests).set({
    proofObjectKey: null,
    proofContentType: null,
    proofSha256: null,
    proofByteSize: null,
    updatedAt: new Date(),
  }).where(eq(legacyVoiceActivationRequests.id, id));
}

export async function setActivationNotificationStatus(id: number, status: "sent" | "failed"): Promise<void> {
  await db.update(legacyVoiceActivationRequests)
    .set({ notificationStatus: status, updatedAt: new Date() })
    .where(eq(legacyVoiceActivationRequests.id, id));
}

export async function getOrCreateLegacyVoiceConversation(
  profileId: number,
  contactId: number,
): Promise<LegacyVoiceConversation> {
  await db.insert(legacyVoiceConversations).values({ profileId, contactId })
    .onConflictDoNothing({ target: [legacyVoiceConversations.profileId, legacyVoiceConversations.contactId] });
  const [conversation] = await db.select().from(legacyVoiceConversations)
    .where(and(
      eq(legacyVoiceConversations.profileId, profileId),
      eq(legacyVoiceConversations.contactId, contactId),
    )).limit(1);
  if (!conversation) throw new Error("Legacy Voice conversation could not be created");
  return conversation;
}

export async function listLegacyVoiceMessages(conversationId: number): Promise<LegacyVoiceMessage[]> {
  return db.select().from(legacyVoiceMessages)
    .where(and(
      eq(legacyVoiceMessages.conversationId, conversationId),
      inArray(legacyVoiceMessages.role, ["user", "assistant"]),
    ))
    .orderBy(legacyVoiceMessages.createdAt);
}

export async function countLegacyVoiceMessagesSince(contactId: number, since: Date): Promise<number> {
  const [result] = await db.select({ count: sql<number>`count(*)::int` })
    .from(legacyVoiceMessages)
    .innerJoin(legacyVoiceConversations, eq(legacyVoiceMessages.conversationId, legacyVoiceConversations.id))
    .where(and(
      eq(legacyVoiceConversations.contactId, contactId),
      gt(legacyVoiceMessages.createdAt, since),
    ));
  return result?.count ?? 0;
}

export async function addLegacyVoiceUserMessage(conversationId: number, content: string): Promise<LegacyVoiceMessage> {
  const [message] = await db.insert(legacyVoiceMessages)
    .values({ conversationId, role: "user", content, sourceRecordingIds: [] })
    .returning();
  return message;
}

export async function createLegacyVoiceBillableAnswer(input: {
  conversationId: number;
  profileId: number;
  contactId: number;
  subscriptionId: number;
  content: string;
  sourceRecordingIds: number[];
  generatedAudioSeconds: number;
  rateCentsPerMinute: number;
  meterEventIdentifier: string;
  meterEventTimestamp: number;
  billingPeriodStart: Date;
  billingPeriodEnd: Date;
}): Promise<{ message: LegacyVoiceMessage; usageId: number }> {
  return db.transaction(async tx => {
    const [message] = await tx.insert(legacyVoiceMessages).values({
      conversationId: input.conversationId,
      role: "pending",
      content: input.content,
      sourceRecordingIds: input.sourceRecordingIds,
      generatedAudioSeconds: input.generatedAudioSeconds,
    }).returning();
    const [usage] = await tx.insert(legacyVoiceUsage).values({
      profileId: input.profileId,
      contactId: input.contactId,
      subscriptionId: input.subscriptionId,
      messageId: message.id,
      meterEventIdentifier: input.meterEventIdentifier,
      meterEventTimestamp: input.meterEventTimestamp,
      status: "pending",
      durationSeconds: input.generatedAudioSeconds,
      rateCentsPerMinute: input.rateCentsPerMinute,
      billingPeriodStart: input.billingPeriodStart,
      billingPeriodEnd: input.billingPeriodEnd,
    }).returning({ id: legacyVoiceUsage.id });
    await tx.update(legacyVoiceConversations).set({ updatedAt: new Date() })
      .where(eq(legacyVoiceConversations.id, input.conversationId));
    return { message, usageId: usage.id };
  });
}

export async function markLegacyVoiceUsageAccepted(
  usageId: number,
  stripeMeterEventId: string | null,
): Promise<void> {
  await db.transaction(async tx => {
    const [usage] = await tx.select({ messageId: legacyVoiceUsage.messageId })
      .from(legacyVoiceUsage).where(eq(legacyVoiceUsage.id, usageId)).limit(1);
    if (!usage) throw new Error("Legacy Voice usage record not found");
    await tx.update(legacyVoiceUsage).set({
      status: "accepted",
      stripeMeterEventId,
    }).where(eq(legacyVoiceUsage.id, usageId));
    await tx.update(legacyVoiceMessages).set({ role: "assistant" })
      .where(eq(legacyVoiceMessages.id, usage.messageId));
  });
}

export async function markLegacyVoiceUsageFailed(usageId: number): Promise<void> {
  const [usage] = await db.select({ messageId: legacyVoiceUsage.messageId })
    .from(legacyVoiceUsage).where(eq(legacyVoiceUsage.id, usageId)).limit(1);
  if (!usage) return;
  await db.transaction(async tx => {
    await tx.update(legacyVoiceUsage).set({ status: "failed" })
      .where(eq(legacyVoiceUsage.id, usageId));
    await tx.update(legacyVoiceMessages).set({
      role: "redacted", content: "[generation unavailable]", sourceRecordingIds: [],
    }).where(eq(legacyVoiceMessages.id, usage.messageId));
  });
}

export async function listLegacyVoiceUsage(contactId: number, start: Date, end: Date) {
  return db.select({
    durationSeconds: legacyVoiceUsage.durationSeconds,
    rateCentsPerMinute: legacyVoiceUsage.rateCentsPerMinute,
    status: legacyVoiceUsage.status,
  }).from(legacyVoiceUsage)
    .where(and(
      eq(legacyVoiceUsage.contactId, contactId),
      inArray(legacyVoiceUsage.status, ["accepted", "pending", "needs_review"]),
      gte(legacyVoiceUsage.createdAt, start),
      sql`${legacyVoiceUsage.createdAt} < ${end}`,
    ));
}

export type LegacyVoiceMeterSubmission = {
  customerId: string;
  durationSeconds: number;
  identifier: string;
  timestamp: number;
};

// Stripe's identifier/request idempotency windows are finite. Never blindly
// replay an ambiguous submission after 23 hours; retain it for human review.
export const LEGACY_VOICE_METER_RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;

export async function settleLegacyVoiceUsage(
  usageId: number,
  submit: (input: LegacyVoiceMeterSubmission) => Promise<string>,
  now = new Date(),
): Promise<"accepted" | "needs_review" | "busy" | "failed"> {
  return db.transaction(async tx => {
    const [row] = await tx.select({
      usage: legacyVoiceUsage,
      customerId: legacyVoiceSubscriptions.stripeCustomerId,
    }).from(legacyVoiceUsage)
      .innerJoin(legacyVoiceSubscriptions, eq(legacyVoiceUsage.subscriptionId, legacyVoiceSubscriptions.id))
      .where(eq(legacyVoiceUsage.id, usageId))
      .for("update", { of: legacyVoiceUsage, skipLocked: true })
      .limit(1);
    if (!row) return "busy";
    if (row.usage.status === "accepted") return "accepted";
    if (row.usage.status === "needs_review") return "needs_review";
    if (row.usage.status !== "pending") return "failed";
    const age = now.getTime() - row.usage.meterEventTimestamp * 1000;
    if (age >= LEGACY_VOICE_METER_RETRY_WINDOW_MS || age < -5 * 60 * 1000) {
      await tx.update(legacyVoiceUsage).set({ status: "needs_review" }).where(eq(legacyVoiceUsage.id, usageId));
      return "needs_review";
    }
    if (!row.customerId) throw new Error("Meter submission has no billing customer");
    const receipt = await submit({
      customerId: row.customerId,
      durationSeconds: row.usage.durationSeconds,
      identifier: row.usage.meterEventIdentifier,
      timestamp: row.usage.meterEventTimestamp,
    });
    await tx.update(legacyVoiceUsage).set({ status: "accepted", stripeMeterEventId: receipt })
      .where(eq(legacyVoiceUsage.id, usageId));
    await tx.update(legacyVoiceMessages).set({ role: "assistant" })
      .where(eq(legacyVoiceMessages.id, row.usage.messageId));
    return "accepted";
  });
}

export async function listPendingLegacyVoiceUsageIds(now = new Date()): Promise<number[]> {
  const rows = await db.select({ id: legacyVoiceUsage.id }).from(legacyVoiceUsage)
    .where(and(
      eq(legacyVoiceUsage.status, "pending"),
      sql`${legacyVoiceUsage.createdAt} < ${new Date(now.getTime() - 30_000)}`,
    )).orderBy(legacyVoiceUsage.createdAt).limit(100);
  return rows.map(row => row.id);
}

export async function listLegacyVoiceBillingIssues(contactId?: number) {
  return db.select({
    id: legacyVoiceUsage.id,
    contactId: legacyVoiceUsage.contactId,
    profileId: legacyVoiceUsage.profileId,
    status: legacyVoiceUsage.status,
    durationSeconds: legacyVoiceUsage.durationSeconds,
    rateCentsPerMinute: legacyVoiceUsage.rateCentsPerMinute,
    identifier: legacyVoiceUsage.meterEventIdentifier,
    timestamp: legacyVoiceUsage.meterEventTimestamp,
    createdAt: legacyVoiceUsage.createdAt,
    customerId: legacyVoiceSubscriptions.stripeCustomerId,
  }).from(legacyVoiceUsage)
    .innerJoin(legacyVoiceSubscriptions, eq(legacyVoiceUsage.subscriptionId, legacyVoiceSubscriptions.id))
    .where(and(
      inArray(legacyVoiceUsage.status, ["pending", "needs_review"]),
      contactId === undefined ? undefined : eq(legacyVoiceUsage.contactId, contactId),
    )).orderBy(legacyVoiceUsage.createdAt).limit(100);
}

export async function resolveLegacyVoiceBillingIssue(
  usageId: number,
  decision: "accepted" | "failed",
  reviewerId: string,
  note: string,
): Promise<void> {
  if (note.trim().length < 10) throw new Error("Document how the Stripe charge was checked before resolving it");
  await db.transaction(async tx => {
    const [usage] = await tx.select().from(legacyVoiceUsage)
      .where(eq(legacyVoiceUsage.id, usageId)).for("update").limit(1);
    if (!usage || !["pending", "needs_review"].includes(usage.status)) {
      throw new Error("Billing confirmation is already resolved");
    }
    if (Date.now() - usage.meterEventTimestamp * 1000 < LEGACY_VOICE_METER_RETRY_WINDOW_MS) {
      throw new Error("Automatic reconciliation is still active. Do not manually classify an in-flight Stripe event.");
    }
    await tx.update(legacyVoiceUsage).set({
      status: decision,
      stripeMeterEventId: decision === "accepted" ? usage.meterEventIdentifier : null,
    }).where(eq(legacyVoiceUsage.id, usageId));
    await tx.update(legacyVoiceMessages).set(decision === "accepted"
      ? { role: "assistant" }
      : { role: "redacted", content: "[generation unavailable]", sourceRecordingIds: [] })
      .where(eq(legacyVoiceMessages.id, usage.messageId));
    await tx.insert(auditLog).values({
      actorId: reviewerId, action: "legacy_voice_billing_reconciled",
      resourceType: "legacy_voice_usage", resourceId: String(usageId),
      details: { decision, note: note.trim(), identifier: usage.meterEventIdentifier },
    });
  });
}

export async function getLegacyVoiceSubscription(
  profileId: number,
  payerUserId: string,
  payerRole: "speaker" | "contact",
): Promise<LegacyVoiceSubscription | undefined> {
  const [subscription] = await db.select().from(legacyVoiceSubscriptions)
    .where(and(
      eq(legacyVoiceSubscriptions.profileId, profileId),
      eq(legacyVoiceSubscriptions.payerUserId, payerUserId),
      eq(legacyVoiceSubscriptions.payerRole, payerRole),
    )).limit(1);
  return subscription;
}

export async function getActiveLegacyVoiceContactSubscription(
  profileId: number,
  contactId: number,
  payerUserId: string,
): Promise<LegacyVoiceSubscription | undefined> {
  const [subscription] = await db.select().from(legacyVoiceSubscriptions)
    .where(and(
      eq(legacyVoiceSubscriptions.profileId, profileId),
      eq(legacyVoiceSubscriptions.contactId, contactId),
      eq(legacyVoiceSubscriptions.payerUserId, payerUserId),
      eq(legacyVoiceSubscriptions.payerRole, "contact"),
      eq(legacyVoiceSubscriptions.status, "active"),
    )).limit(1);
  return subscription;
}

export async function listLegacyVoiceSubscriptionsForProfile(profileId: number): Promise<LegacyVoiceSubscription[]> {
  return db.select().from(legacyVoiceSubscriptions)
    .where(eq(legacyVoiceSubscriptions.profileId, profileId));
}

export async function createPendingLegacyVoiceSubscription(input: {
  profileId: number;
  payerUserId: string;
  payerRole: "speaker" | "contact";
  contactId?: number | null;
  checkoutSessionId: string;
  basePriceId: string;
  meterPriceId?: string | null;
  usageRateCentsPerMinute?: number | null;
}): Promise<LegacyVoiceSubscription> {
  const [subscription] = await db.insert(legacyVoiceSubscriptions).values({
    ...input,
    status: "pending",
  }).onConflictDoUpdate({
    target: [
      legacyVoiceSubscriptions.profileId,
      legacyVoiceSubscriptions.payerUserId,
      legacyVoiceSubscriptions.payerRole,
    ],
    set: {
      contactId: input.contactId ?? null,
      checkoutSessionId: input.checkoutSessionId,
      basePriceId: input.basePriceId,
      meterPriceId: input.meterPriceId ?? null,
      usageRateCentsPerMinute: input.usageRateCentsPerMinute ?? null,
      status: sql`CASE
        WHEN ${legacyVoiceSubscriptions.status} IN ('active', 'past_due', 'trialing')
          THEN ${legacyVoiceSubscriptions.status}
        ELSE 'pending'
      END`,
      updatedAt: new Date(),
    },
  }).returning();
  return subscription;
}

export async function activateLegacyVoiceSubscription(input: {
  checkoutSessionId: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string;
  status: string;
  currentPeriodStart?: Date | null;
  currentPeriodEnd?: Date | null;
}): Promise<LegacyVoiceSubscription | undefined> {
  const [subscription] = await db.update(legacyVoiceSubscriptions).set({
    stripeCustomerId: input.stripeCustomerId,
    stripeSubscriptionId: input.stripeSubscriptionId,
    status: input.status,
    currentPeriodStart: input.currentPeriodStart ?? null,
    currentPeriodEnd: input.currentPeriodEnd ?? null,
    updatedAt: new Date(),
  }).where(eq(legacyVoiceSubscriptions.checkoutSessionId, input.checkoutSessionId))
    .returning();
  return subscription;
}

export async function updateLegacyVoiceSubscriptionByStripeId(
  stripeSubscriptionId: string,
  status: string,
  currentPeriodStart?: Date | null,
  currentPeriodEnd?: Date | null,
): Promise<void> {
  await db.update(legacyVoiceSubscriptions).set({
    status,
    currentPeriodStart: currentPeriodStart ?? null,
    currentPeriodEnd: currentPeriodEnd ?? null,
    updatedAt: new Date(),
  }).where(eq(legacyVoiceSubscriptions.stripeSubscriptionId, stripeSubscriptionId));
}

export async function syncLegacyVoiceSubscriptionFromWebhook(input: {
  profileId: number;
  payerUserId: string;
  payerRole: "speaker" | "contact";
  contactId: number | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string;
  basePriceId: string | null;
  meterPriceId: string | null;
  usageRateCentsPerMinute: number | null;
  status: string;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
}): Promise<void> {
  await db.insert(legacyVoiceSubscriptions).values(input).onConflictDoUpdate({
    target: [
      legacyVoiceSubscriptions.profileId,
      legacyVoiceSubscriptions.payerUserId,
      legacyVoiceSubscriptions.payerRole,
    ],
    set: {
      contactId: input.contactId,
      stripeCustomerId: input.stripeCustomerId,
      stripeSubscriptionId: input.stripeSubscriptionId,
      basePriceId: input.basePriceId,
      meterPriceId: input.meterPriceId,
      usageRateCentsPerMinute: input.usageRateCentsPerMinute,
      status: input.status,
      currentPeriodStart: input.currentPeriodStart,
      currentPeriodEnd: input.currentPeriodEnd,
      updatedAt: new Date(),
    },
    setWhere: sql`${legacyVoiceSubscriptions.stripeSubscriptionId} IS NULL
      OR ${legacyVoiceSubscriptions.stripeSubscriptionId} = ${input.stripeSubscriptionId}
      OR ${legacyVoiceSubscriptions.status} IN ('pending', 'canceled', 'incomplete_expired')`,
  });
}

export async function listLegacyVoiceProfilesForContact(userId: string): Promise<Array<{
  profile: LegacyVoiceProfile;
  contact: LegacyVoiceContact;
}>> {
  return db.select({
    profile: legacyVoiceProfiles,
    contact: legacyVoiceContacts,
  }).from(legacyVoiceContacts)
    .innerJoin(legacyVoiceProfiles, eq(legacyVoiceContacts.profileId, legacyVoiceProfiles.id))
    .where(and(
      eq(legacyVoiceContacts.claimedUserId, userId),
      eq(legacyVoiceContacts.status, "claimed"),
      inArray(legacyVoiceProfiles.status, ["ready", "memorial"]),
    ));
}

export async function getLegacyVoiceSystemConfig(key: string): Promise<string | undefined> {
  const [row] = await db.select({ value: systemConfig.value })
    .from(systemConfig).where(eq(systemConfig.key, key)).limit(1);
  return row?.value;
}

export async function setLegacyVoiceSystemConfig(key: string, value: string): Promise<void> {
  await db.insert(systemConfig).values({ key, value })
    .onConflictDoUpdate({
      target: systemConfig.key,
      set: { value, updatedAt: new Date() },
    });
}
