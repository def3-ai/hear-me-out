import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { before, after } from "node:test";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { legacyVoiceProfiles, legacyVoiceContacts, legacyVoiceSubscriptions, recordings } from "@shared/schema";
import {
  getOrCreateLegacyVoiceProfile, createLegacyVoiceConsent, getLatestLegacyVoiceConsent,
  replaceLegacyVoiceSelections, listCurrentLegacyVoiceSelections,
  createLegacyVoiceActivationRequest, decideLegacyVoiceActivationRequest,
  getLegacyVoiceProfile, updateLegacyVoiceProfile,
  findApprovedLegacyVoiceContactForUser,
  getOrCreateLegacyVoiceConversation, addLegacyVoiceUserMessage, listLegacyVoiceMessages,
  createLegacyVoiceBillableAnswer, markLegacyVoiceUsageAccepted, markLegacyVoiceUsageFailed, listLegacyVoiceUsage,
  settleLegacyVoiceUsage, listLegacyVoiceBillingIssues, resolveLegacyVoiceBillingIssue,
  type LegacyVoiceMeterSubmission,
} from "./legacy-voice-storage";
import { sha256Text } from "./legacy-voice-domain";
import { storage } from "./storage";

before(async () => {
  const expected = process.env.RELEASE_TEST_SCHEMA;
  assert.match(expected ?? "", /^release_regression_[a-f0-9]{24}$/);
  const { rows } = await pool.query("SELECT current_schema() AS schema");
  assert.equal(rows[0].schema, expected, "Legacy Voice tests require a disposable namespace");
});

test("metered answers are hidden until accepted and failed events preserve a safe audit record", async () => {
  const profile = await getOrCreateLegacyVoiceProfile(`meter-speaker-${randomUUID()}`);
  const [contact] = await db.insert(legacyVoiceContacts).values({
    profileId: profile.id, email: "meter@example.test", status: "claimed", claimedUserId: "meter-user",
  }).returning();
  const start = new Date(Date.now() - 60_000);
  const end = new Date(Date.now() + 60 * 60 * 1000);
  const [subscription] = await db.insert(legacyVoiceSubscriptions).values({
    profileId: profile.id, payerUserId: "meter-user", payerRole: "contact", contactId: contact.id,
    status: "active", currentPeriodStart: start, currentPeriodEnd: end, usageRateCentsPerMinute: 30,
  }).returning();
  const conversation = await getOrCreateLegacyVoiceConversation(profile.id, contact.id);
  const input = {
    profileId: profile.id, contactId: contact.id, subscriptionId: subscription.id, conversationId: conversation.id,
    content: "My recorded words.", sourceRecordingIds: [], generatedAudioSeconds: 43,
    rateCentsPerMinute: 30, meterEventIdentifier: randomUUID(), meterEventTimestamp: Math.floor(Date.now() / 1000),
    billingPeriodStart: start, billingPeriodEnd: end,
  };
  const pending = await createLegacyVoiceBillableAnswer(input);
  assert.equal((await listLegacyVoiceMessages(conversation.id)).length, 0);
  await markLegacyVoiceUsageAccepted(pending.usageId, input.meterEventIdentifier);
  await markLegacyVoiceUsageAccepted(pending.usageId, input.meterEventIdentifier);
  assert.equal((await listLegacyVoiceUsage(contact.id, start, end)).length, 1);
  assert.equal((await listLegacyVoiceMessages(conversation.id)).length, 1);
  await assert.rejects(createLegacyVoiceBillableAnswer(input), "The meter identifier must be unique");
  const failed = await createLegacyVoiceBillableAnswer({ ...input, meterEventIdentifier: randomUUID() });
  await markLegacyVoiceUsageFailed(failed.usageId);
  assert.equal((await listLegacyVoiceMessages(conversation.id)).length, 1);
  assert.equal((await listLegacyVoiceUsage(contact.id, start, end)).length, 1);
});
after(() => pool.end());

test("ambiguous meter responses and failed durable writes reconcile once without hiding charges", async () => {
  const profile = await getOrCreateLegacyVoiceProfile(`outbox-speaker-${randomUUID()}`);
  const [contact] = await db.insert(legacyVoiceContacts).values({
    profileId: profile.id, email: "outbox@example.test", status: "claimed", claimedUserId: "outbox-user",
  }).returning();
  const start = new Date(Date.now() - 60_000);
  const end = new Date(Date.now() + 3_600_000);
  const [subscription] = await db.insert(legacyVoiceSubscriptions).values({
    profileId: profile.id, payerUserId: "outbox-user", payerRole: "contact", contactId: contact.id,
    stripeCustomerId: "cus_outbox_synthetic", status: "active",
    currentPeriodStart: start, currentPeriodEnd: end, usageRateCentsPerMinute: 30,
  }).returning();
  const conversation = await getOrCreateLegacyVoiceConversation(profile.id, contact.id);
  const input = {
    profileId: profile.id, contactId: contact.id, subscriptionId: subscription.id, conversationId: conversation.id,
    content: "My exact words.", sourceRecordingIds: [], generatedAudioSeconds: 43,
    rateCentsPerMinute: 30, meterEventIdentifier: randomUUID(), meterEventTimestamp: Math.floor(Date.now() / 1000),
    billingPeriodStart: start, billingPeriodEnd: end,
  };
  const events = new Map<string, string>();
  const submissions: LegacyVoiceMeterSubmission[] = [];
  const submit = async (payload: LegacyVoiceMeterSubmission) => {
    submissions.push({ ...payload });
    events.set(payload.identifier, payload.identifier);
    return payload.identifier;
  };
  const lostResponse = await createLegacyVoiceBillableAnswer(input);
  await assert.rejects(settleLegacyVoiceUsage(lostResponse.usageId, async payload => {
    await submit(payload);
    throw new Error("Synthetic response lost after Stripe accepted");
  }), /response lost/);
  assert.equal((await listLegacyVoiceBillingIssues(contact.id))[0].status, "pending");
  assert.equal((await listLegacyVoiceUsage(contact.id, start, end))[0].status, "pending", "The estimate includes ambiguous charges");
  assert.equal((await listLegacyVoiceMessages(conversation.id)).length, 0);
  assert.equal(await settleLegacyVoiceUsage(lostResponse.usageId, submit), "accepted");
  assert.deepEqual(submissions[0], submissions[1], "Retries preserve identifier, timestamp, customer and seconds");
  assert.equal(await settleLegacyVoiceUsage(lostResponse.usageId, async () => { throw new Error("Must not resubmit accepted usage"); }), "accepted");

  const failedCommit = await createLegacyVoiceBillableAnswer({ ...input, meterEventIdentifier: randomUUID() });
  await pool.query(`CREATE FUNCTION legacy_test_reject_accept() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic durable write outage'; END $$`);
  await pool.query(`CREATE TRIGGER legacy_test_reject_accept BEFORE UPDATE ON legacy_voice_usage
    FOR EACH ROW WHEN (NEW.id = ${failedCommit.usageId} AND NEW.status = 'accepted')
    EXECUTE FUNCTION legacy_test_reject_accept()`);
  try {
    await assert.rejects(settleLegacyVoiceUsage(failedCommit.usageId, submit),
      error => error instanceof Error && error.cause instanceof Error && /durable write outage/.test(error.cause.message));
    assert.equal((await listLegacyVoiceBillingIssues(contact.id))[0].status, "pending");
    assert.equal((await listLegacyVoiceMessages(conversation.id)).length, 1, "An uncommitted answer stays hidden");
  } finally {
    await pool.query("DROP TRIGGER legacy_test_reject_accept ON legacy_voice_usage");
    await pool.query("DROP FUNCTION legacy_test_reject_accept()");
  }
  assert.equal(await settleLegacyVoiceUsage(failedCommit.usageId, submit), "accepted");
  assert.deepEqual(submissions[2], submissions[3]);
  assert.equal(events.size, 2, "Each durable identifier has only one external charge");
  assert.equal((await listLegacyVoiceMessages(conversation.id)).length, 2);

  const old = await createLegacyVoiceBillableAnswer({
    ...input, meterEventIdentifier: randomUUID(), meterEventTimestamp: input.meterEventTimestamp - 24 * 3600,
  });
  assert.equal(await settleLegacyVoiceUsage(old.usageId, async () => { throw new Error("Do not replay outside the idempotency window"); }), "needs_review");
  await assert.rejects(resolveLegacyVoiceBillingIssue(old.usageId, "failed", "test-admin", ""), /verification|checked/i);
  await resolveLegacyVoiceBillingIssue(old.usageId, "failed", "test-admin", "Verified absent from the synthetic Stripe ledger.");
  assert.equal((await listLegacyVoiceBillingIssues(contact.id)).length, 0);
});

test("consent ownership, transcript approval, admin activation, and contact history stay isolated", async () => {
  const ownerId = `legacy-speaker-${randomUUID()}`;
  const profile = await getOrCreateLegacyVoiceProfile(ownerId);
  const consent = {
    profileId: profile.id, ownerId, statementText: "I consent to Legacy Voice.",
    statementVersion: "test", recordingObjectKey: "synthetic/consent",
    recordingContentType: "audio/wav", recordingSha256: "a".repeat(64),
  };
  await assert.rejects(createLegacyVoiceConsent({ ...consent, ownerId: "impostor" }), /unavailable/);
  await createLegacyVoiceConsent(consent);
  assert.equal((await getLatestLegacyVoiceConsent(profile.id))?.statementText, consent.statementText);

  const transcript = "My family visited the coast every summer.";
  const [recording] = await db.insert(recordings).values({
    ownerId, transcription: transcript, duration: 120,
    audioData: Buffer.from("synthetic audio bytes").toString("base64"),
  }).returning();
  await assert.rejects(replaceLegacyVoiceSelections(profile, ownerId, [{
    recordingId: recording.id, transcriptSha256: "b".repeat(64),
  }]), /review|changed/i);
  await replaceLegacyVoiceSelections(profile, ownerId, [{
    recordingId: recording.id, transcriptSha256: sha256Text(transcript),
  }]);
  assert.equal((await listCurrentLegacyVoiceSelections(profile.id)).length, 1);
  await assert.rejects(storage.deleteRecording(recording.id), /included in Legacy Voice/);
  const [preserved] = await db.select().from(recordings).where(eq(recordings.id, recording.id));
  assert.equal(preserved.audioData, recording.audioData, "A protected recording retains its media");
  await db.update(recordings).set({ transcriptEdited: "A different transcript." }).where(eq(recordings.id, recording.id));
  assert.equal((await listCurrentLegacyVoiceSelections(profile.id)).length, 0);
  await db.update(recordings).set({ transcriptEdited: null }).where(eq(recordings.id, recording.id));

  const [contact1, contact2] = await db.insert(legacyVoiceContacts).values([
    { profileId: profile.id, email: "legacy-first@example.test", status: "claimed", claimedUserId: "contact-one" },
    { profileId: profile.id, email: "legacy-second@example.test", status: "claimed", claimedUserId: "contact-two" },
  ]).returning();
  const activation = {
    profileId: profile.id, contactId: contact1.id, requesterUserId: "contact-one",
    relationship: "Child", proofObjectKey: "synthetic/proof", proofContentType: "application/pdf",
    proofSha256: "c".repeat(64), proofByteSize: 99,
  };
  await assert.rejects(createLegacyVoiceActivationRequest(activation), /not available/);
  await updateLegacyVoiceProfile(profile.id, { status: "ready", providerStatus: "ready", providerVoiceId: "synthetic-voice" });
  const pending = await createLegacyVoiceActivationRequest(activation);
  assert.equal((await getLegacyVoiceProfile(profile.id))?.status, "ready");
  await decideLegacyVoiceActivationRequest(pending.id, "test-admin", "approved", "Test approval");
  const memorial = (await getLegacyVoiceProfile(profile.id))!;
  assert.equal(memorial.status, "memorial");
  assert.ok(await findApprovedLegacyVoiceContactForUser(profile.id, "contact-one"));
  assert.equal(await findApprovedLegacyVoiceContactForUser(profile.id, "contact-two"), undefined);
  const secondRequest = await createLegacyVoiceActivationRequest({
    ...activation, contactId: contact2.id, requesterUserId: "contact-two",
  });
  await decideLegacyVoiceActivationRequest(secondRequest.id, "test-admin", "declined", "Additional proof needed");
  assert.equal(await findApprovedLegacyVoiceContactForUser(profile.id, "contact-two"), undefined);
  assert.equal((await listCurrentLegacyVoiceSelections(profile.id)).length, 1, "Memorial selections remain usable");
  await assert.rejects(createLegacyVoiceConsent(consent), /unavailable/);
  await assert.rejects(replaceLegacyVoiceSelections(memorial, ownerId, []), /locked/);
  await assert.rejects(decideLegacyVoiceActivationRequest(pending.id, "test-admin", "declined", "Too late"), /no longer pending/);

  const first = await getOrCreateLegacyVoiceConversation(profile.id, contact1.id);
  const second = await getOrCreateLegacyVoiceConversation(profile.id, contact2.id);
  await addLegacyVoiceUserMessage(first.id, "Private question from first contact");
  assert.equal((await listLegacyVoiceMessages(first.id)).length, 1);
  assert.equal((await listLegacyVoiceMessages(second.id)).length, 0);
});
