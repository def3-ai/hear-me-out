import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import type { PoolClient } from "pg";
import { and, eq } from "drizzle-orm";
import { recordings, recordingMedia } from "@shared/schema";
import type { InsertRecording } from "@shared/schema";
import type { RecordingMediaReference } from "./recording-media";
import { db, pool } from "./db";
import { storage } from "./storage";

before(async () => {
  const expected = process.env.RELEASE_TEST_SCHEMA;
  assert.match(expected ?? "", /^release_regression_[a-f0-9]{24}$/);
  const { rows } = await pool.query("SELECT current_schema() AS schema");
  assert.equal(rows[0].schema, expected, "Recording idempotency tests require a disposable namespace");
});

after(() => pool.end());

function waitForTwoIndependentConnections(excludedProcessId: number): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const processIds = new Set<number>();
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Two independent PostgreSQL connections were not acquired"));
    }, 5_000);
    const onAcquire = (client: PoolClient) => {
      if (client.processID !== excludedProcessId) processIds.add(client.processID);
      if (processIds.size >= 2) {
        cleanup();
        resolve([...processIds]);
      }
    };
    const cleanup = () => {
      clearTimeout(timeout);
      pool.removeListener("acquire", onAcquire);
    };
    pool.on("acquire", onAcquire);
  });
}

async function waitForAdvisoryLockWaiters(lockClient: PoolClient, processIds: number[]): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const { rows } = await lockClient.query(
      "SELECT pid FROM pg_stat_activity WHERE pid = ANY($1::int[]) AND wait_event_type = 'Lock'",
      [processIds],
    );
    if (rows.length === processIds.length) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail("Both PostgreSQL requests should wait on the same owner lock concurrently");
}

function recordingInput(ownerId: string, title: string): InsertRecording {
  return { ownerId, title, mediaType: "audio", visibility: "private" };
}

function mediaReference(objectKey: string): RecordingMediaReference {
  return {
    kind: "audio",
    objectKey,
    byteSize: 24,
    contentType: "audio/webm",
    sha256: "a".repeat(64),
  };
}

test("owner-scoped local upload retries stay unique across PostgreSQL connections", async () => {
  const suffix = randomUUID();
  const ownerId = `recording-idempotency-owner-${suffix}`;
  const otherOwnerId = `recording-idempotency-other-${suffix}`;
  const clientUploadKey = `audio_local_backup_${suffix}`;
  const ownerMedia = mediaReference(`test-recordings/${suffix}/owner`);
  const otherMedia = mediaReference(`test-recordings/${suffix}/other-owner`);
  const lockClient = await pool.connect();
  let lockHeld = false;
  let requests: Array<Promise<{ recording: { id: number }; created: boolean }>> = [];

  try {
    await lockClient.query("BEGIN");
    lockHeld = true;
    await lockClient.query("SELECT pg_advisory_xact_lock(0, hashtext($1))", [ownerId]);

    const acquiredConnections = waitForTwoIndependentConnections(lockClient.processID);
    requests = [
      storage.createRecordingWithMediaIdempotentlyWithinQuota(
        ownerId,
        clientUploadKey,
        recordingInput(ownerId, "Concurrent local backup retry"),
        ownerMedia,
      ),
      storage.createRecordingWithMediaIdempotentlyWithinQuota(
        ownerId,
        clientUploadKey,
        recordingInput(ownerId, "Concurrent local backup retry"),
        ownerMedia,
      ),
    ];

    const processIds = await acquiredConnections;
    await waitForAdvisoryLockWaiters(lockClient, processIds);
    await lockClient.query("COMMIT");
    lockHeld = false;

    const [first, second] = await Promise.all(requests);
    assert.equal(first.recording.id, second.recording.id);
    assert.deepEqual([first.created, second.created].sort(), [false, true]);

    const [ownerRecording] = await db.select({
      id: recordings.id,
      ownerId: recordings.ownerId,
    }).from(recordings).where(and(
      eq(recordings.ownerId, ownerId),
      eq(recordings.clientUploadKey, clientUploadKey),
    ));
    assert.ok(ownerRecording);
    const ownerMediaRows = await db.select().from(recordingMedia)
      .where(eq(recordingMedia.recordingId, ownerRecording.id));
    assert.equal(ownerMediaRows.length, 1);
    assert.equal(ownerMediaRows[0].objectKey, ownerMedia.objectKey);

    const otherOwnerResult = await storage.createRecordingWithMediaIdempotentlyWithinQuota(
      otherOwnerId,
      clientUploadKey,
      recordingInput(otherOwnerId, "Same retry key for another owner"),
      otherMedia,
    );
    assert.equal(otherOwnerResult.created, true);
    assert.notEqual(otherOwnerResult.recording.id, ownerRecording.id);

    const sameKeyRows = await db.select({
      id: recordings.id,
      ownerId: recordings.ownerId,
    }).from(recordings).where(eq(recordings.clientUploadKey, clientUploadKey));
    assert.equal(sameKeyRows.length, 2);
    assert.deepEqual(new Set(sameKeyRows.map(row => row.ownerId)), new Set([ownerId, otherOwnerId]));
    const otherMediaRows = await db.select().from(recordingMedia)
      .where(eq(recordingMedia.recordingId, otherOwnerResult.recording.id));
    assert.equal(otherMediaRows.length, 1);
    assert.equal(otherMediaRows[0].objectKey, otherMedia.objectKey);
  } finally {
    if (lockHeld) await lockClient.query("ROLLBACK").catch(() => {});
    await Promise.allSettled(requests);
    lockClient.release();
  }
});
