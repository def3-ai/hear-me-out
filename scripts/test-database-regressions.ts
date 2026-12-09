/**
 * Real PostgreSQL tests in an ephemeral namespace, not the application's tables.
 * Schema DDL is derived from shared/schema.ts, never maintained as a second copy.
 */
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { pool } from "../server/db";
import { subscriptions, stripePaymentRecords, gifts,
  subscriptionStatusEnum, billingCycleEnum, giftStatusEnum,
  recordings, recordingMedia, mediaTypeEnum, visibilityEnum, spaces, collections, collectionRecordings,
  legacyVoiceProfiles, legacyVoiceConsents, legacyVoiceSelections, legacyVoiceContacts,
  legacyVoiceActivationRequests, legacyVoiceConversations, legacyVoiceMessages,
  legacyVoiceSubscriptions, legacyVoiceUsage,
  auditLog,
} from "../shared/schema";
import { userRoleEnum, users } from "../shared/models/auth";

const schema = `release_regression_${crypto.randomBytes(12).toString("hex")}`;
const quotedSchema = `"${schema}"`;
let created = false;
try {
  await pool.query(`CREATE SCHEMA ${quotedSchema}`);
  created = true;
  const connection = await pool.connect();
  try {
    await connection.query(`SET search_path TO ${quotedSchema}`);
    const empty = generateDrizzleJson({});
    const current = generateDrizzleJson({
      subscriptions, stripePaymentRecords, gifts,
      subscriptionStatusEnum, billingCycleEnum, giftStatusEnum,
      recordings, recordingMedia, mediaTypeEnum, visibilityEnum, spaces, collections, collectionRecordings,
      legacyVoiceProfiles, legacyVoiceConsents, legacyVoiceSelections, legacyVoiceContacts,
      legacyVoiceActivationRequests, legacyVoiceConversations, legacyVoiceMessages,
      legacyVoiceSubscriptions, legacyVoiceUsage,
      auditLog, users, userRoleEnum,
    }, empty.id);
    const statements = await generateMigration(empty, current);
    for (const statement of statements) {
      // Drizzle emits explicit public enum references. Redirect them only into
      // this freshly-created namespace; the app's tables/enum types stay intact.
      await connection.query(statement.replaceAll('"public".', `${quotedSchema}.`));
    }
  } finally { connection.release(); }

  const files = (await readdir("server")).filter(name => name.endsWith(".test.ts")).map(name => `server/${name}`);
  const code = await new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "--test", ...files], {
      stdio: "inherit",
      env: { ...process.env, PGOPTIONS: `-c search_path=${schema}`, RELEASE_TEST_SCHEMA: schema },
    });
    child.once("error", reject);
    child.once("exit", code => resolve(code ?? 1));
  });
  process.exitCode = code;
} finally {
  // The generated, random namespace is the only destructive operation here.
  if (created) await pool.query(`DROP SCHEMA ${quotedSchema} CASCADE`);
  await pool.end();
}
