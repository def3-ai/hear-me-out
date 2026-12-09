import { and, eq, inArray, or } from "drizzle-orm";
import {
  legacyVoiceActivationRequests,
  legacyVoiceContacts,
  legacyVoiceConsents,
  legacyVoiceConversations,
  legacyVoiceMessages,
  legacyVoiceProfiles,
  legacyVoiceSelections,
  legacyVoiceSubscriptions,
  legacyVoiceUsage,
} from "@shared/schema";
import { db } from "./db";
import { deleteLegacyVoiceObject } from "./legacy-voice-media";
import { ElevenLabsLegacyVoiceProvider } from "./legacy-voice-provider";
import { getUncachableStripeClient, isStripeReady } from "./stripeClient";

/**
 * Called before account rows and recordings are deleted. External cleanup must
 * finish first so a retry still has the IDs and object keys it needs.
 */
export async function cleanupLegacyVoiceForAccountDeletion(ownerId: string): Promise<void> {
  const [profile] = await db.select().from(legacyVoiceProfiles)
    .where(eq(legacyVoiceProfiles.ownerId, ownerId)).limit(1);
  const subscriptions = await db.select().from(legacyVoiceSubscriptions)
    .where(or(
      eq(legacyVoiceSubscriptions.payerUserId, ownerId),
      profile ? eq(legacyVoiceSubscriptions.profileId, profile.id) : undefined,
    ));
  const subscriptionIds = subscriptions.map(item => item.id);
  if (subscriptionIds.length) {
    const pending = await db.select({ id: legacyVoiceUsage.id }).from(legacyVoiceUsage)
      .where(and(inArray(legacyVoiceUsage.subscriptionId, subscriptionIds),
        inArray(legacyVoiceUsage.status, ["pending", "needs_review"]))).limit(1);
    if (pending.length) throw new Error("Legacy Voice billing confirmation must finish before account deletion. Please ask an administrator to review pending usage.");
  }
  const activeSubscriptions = subscriptions.filter(item =>
    item.stripeSubscriptionId && ["active", "past_due", "trialing"].includes(item.status));
  if (activeSubscriptions.length) {
    if (!isStripeReady()) throw new Error("Stripe must be reachable to cancel Legacy Voice subscriptions before account deletion");
    const stripe = await getUncachableStripeClient();
    for (const subscription of activeSubscriptions) {
      await stripe.subscriptions.update(subscription.stripeSubscriptionId!, { cancel_at_period_end: true });
    }
  }

  const claimedContacts = await db.select().from(legacyVoiceContacts)
    .where(eq(legacyVoiceContacts.claimedUserId, ownerId));
  const contactIds = claimedContacts.map(item => item.id);
  const contactRequests = contactIds.length
    ? await db.select({ id: legacyVoiceActivationRequests.id, proofObjectKey: legacyVoiceActivationRequests.proofObjectKey })
        .from(legacyVoiceActivationRequests)
        .where(inArray(legacyVoiceActivationRequests.contactId, contactIds))
    : [];
  const requesterRequests = await db.select({
    id: legacyVoiceActivationRequests.id,
    proofObjectKey: legacyVoiceActivationRequests.proofObjectKey,
  }).from(legacyVoiceActivationRequests)
    .where(eq(legacyVoiceActivationRequests.requesterUserId, ownerId));
  const proofKeys = new Set([
    ...contactRequests.map(item => item.proofObjectKey),
    ...requesterRequests.map(item => item.proofObjectKey),
  ].filter((key): key is string => Boolean(key)));
  for (const objectKey of proofKeys) await deleteLegacyVoiceObject(objectKey);

  if (profile?.providerVoiceId) {
    const provider = new ElevenLabsLegacyVoiceProvider();
    try {
      await provider.deleteVoice(profile.providerVoiceId);
    } catch (error) {
      if (!(error instanceof Error && /status 404/.test(error.message))) throw error;
    }
  }

  if (profile) {
    const consentRows = await db.select({ objectKey: legacyVoiceConsents.recordingObjectKey })
      .from(legacyVoiceConsents).where(eq(legacyVoiceConsents.profileId, profile.id));
    const activationRows = await db.select({ objectKey: legacyVoiceActivationRequests.proofObjectKey })
      .from(legacyVoiceActivationRequests).where(eq(legacyVoiceActivationRequests.profileId, profile.id));
    for (const item of consentRows) await deleteLegacyVoiceObject(item.objectKey);
    for (const item of activationRows) {
      if (item.objectKey) await deleteLegacyVoiceObject(item.objectKey);
    }
  }

  await db.transaction(async tx => {
    if (subscriptionIds.length) {
      // Lock referenced subscriptions before checking: a concurrent voice
      // request must not insert a new outbox row after this final check.
      await tx.select({ id: legacyVoiceSubscriptions.id }).from(legacyVoiceSubscriptions)
        .where(inArray(legacyVoiceSubscriptions.id, subscriptionIds)).for("update");
      const pending = await tx.select({ id: legacyVoiceUsage.id }).from(legacyVoiceUsage)
        .where(and(inArray(legacyVoiceUsage.subscriptionId, subscriptionIds),
          inArray(legacyVoiceUsage.status, ["pending", "needs_review"]))).for("update").limit(1);
      if (pending.length) throw new Error("Legacy Voice usage is still awaiting billing confirmation; account deletion can be retried after reconciliation.");
    }
    if (contactIds.length) {
      const conversations = await tx.select({ id: legacyVoiceConversations.id })
        .from(legacyVoiceConversations).where(inArray(legacyVoiceConversations.contactId, contactIds));
      const conversationIds = conversations.map(item => item.id);
      if (conversationIds.length) {
        await tx.update(legacyVoiceMessages).set({
          role: "redacted",
          content: "[deleted]",
          sourceRecordingIds: [],
        }).where(inArray(legacyVoiceMessages.conversationId, conversationIds));
      }
      await tx.update(legacyVoiceContacts).set({
        status: "revoked",
        claimedUserId: null,
        claimTokenSha256: null,
        claimExpiresAt: null,
        updatedAt: new Date(),
      }).where(inArray(legacyVoiceContacts.id, contactIds));
    }
    if (contactIds.length || requesterRequests.length) {
      await tx.update(legacyVoiceActivationRequests).set({
        status: "cancelled",
        reviewNote: "The requesting account was deleted.",
        notificationStatus: "not_applicable",
        decidedAt: new Date(),
        proofObjectKey: null,
        proofContentType: null,
        proofSha256: null,
        proofByteSize: null,
        updatedAt: new Date(),
      }).where(or(
        contactIds.length ? inArray(legacyVoiceActivationRequests.contactId, contactIds) : undefined,
        eq(legacyVoiceActivationRequests.requesterUserId, ownerId),
      ));
    }
    if (profile) {
      const conversations = await tx.select({ id: legacyVoiceConversations.id })
        .from(legacyVoiceConversations)
        .where(eq(legacyVoiceConversations.profileId, profile.id));
      const conversationIds = conversations.map(item => item.id);
      if (conversationIds.length) {
        const messages = await tx.select({ id: legacyVoiceMessages.id })
          .from(legacyVoiceMessages)
          .where(inArray(legacyVoiceMessages.conversationId, conversationIds));
        const messageIds = messages.map(item => item.id);
        if (messageIds.length) {
          await tx.delete(legacyVoiceUsage).where(inArray(legacyVoiceUsage.messageId, messageIds));
        }
        await tx.delete(legacyVoiceMessages).where(inArray(legacyVoiceMessages.conversationId, conversationIds));
        await tx.delete(legacyVoiceConversations).where(inArray(legacyVoiceConversations.id, conversationIds));
      }
      await tx.delete(legacyVoiceSelections).where(eq(legacyVoiceSelections.profileId, profile.id));
      await tx.delete(legacyVoiceActivationRequests).where(eq(legacyVoiceActivationRequests.profileId, profile.id));
      await tx.delete(legacyVoiceConsents).where(eq(legacyVoiceConsents.profileId, profile.id));
      await tx.delete(legacyVoiceContacts).where(eq(legacyVoiceContacts.profileId, profile.id));
      await tx.delete(legacyVoiceSubscriptions).where(eq(legacyVoiceSubscriptions.profileId, profile.id));
      await tx.delete(legacyVoiceProfiles).where(eq(legacyVoiceProfiles.id, profile.id));
    }
  });
}
