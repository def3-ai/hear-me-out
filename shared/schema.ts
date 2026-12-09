import { sql, relations } from "drizzle-orm";
import { pgTable, text, varchar, serial, integer, timestamp, boolean, pgEnum, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export * from "./models/auth";
export * from "./models/chat";

export const tenantBranding = pgTable("tenant_branding", {
  id: serial("id").primaryKey(),
  appName: varchar("app_name", { length: 255 }).default("hear me out!").notNull(),
  tagline: varchar("tagline", { length: 500 }).default("Tell Your Story. Share Your Legacy.").notNull(),
  subtitle: varchar("subtitle", { length: 500 }).default("For families, storytellers, writers & professionals").notNull(),
  primaryColor: varchar("primary_color", { length: 9 }).default("#2196F3").notNull(),
  secondaryColor: varchar("secondary_color", { length: 9 }).default("#3CB371").notNull(),
  logoUrl: text("logo_url"),
  faviconUrl: text("favicon_url"),
  heroSlides: text("hero_slides"),
  featuresContent: text("features_content"),
  benefitsContent: text("benefits_content"),
  caseStudyContent: text("case_study_content"),
  trialDays: integer("trial_days").default(3).notNull(),
  poweredByVisible: boolean("powered_by_visible").default(true).notNull(),
  documentClientName: varchar("document_client_name", { length: 255 }),
  documentAuthor: varchar("document_author", { length: 255 }),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertTenantBrandingSchema = createInsertSchema(tenantBranding).omit({
  id: true,
  updatedAt: true,
});

export type TenantBranding = typeof tenantBranding.$inferSelect;
export type InsertTenantBranding = z.infer<typeof insertTenantBrandingSchema>;

export const visibilityEnum = pgEnum("visibility", ["private", "shared"]);

export const subscriptionStatusEnum = pgEnum("subscription_status", ["free", "active", "cancelled", "expired"]);

export const billingCycleEnum = pgEnum("billing_cycle", ["monthly", "annual"]);

export const mediaTypeEnum = pgEnum("media_type", ["audio", "video"]);

export const spaceMemberRoleEnum = pgEnum("space_member_role", ["owner", "contributor", "viewer"]);

export interface TranscriptSegment {
  id: number;
  start: number;
  end: number;
  text: string;
}

export const spaces = pgTable("spaces", {
  id: serial("id").primaryKey(),
  ownerId: varchar("owner_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const spaceMembers = pgTable("space_members", {
  id: serial("id").primaryKey(),
  spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull(),
  role: spaceMemberRoleEnum("role").default("contributor").notNull(),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("space_members_space_id_user_id_unique").on(t.spaceId, t.userId)]);

export const spaceInvites = pgTable("space_invites", {
  id: serial("id").primaryKey(),
  spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 128 }).notNull().unique(),
  email: varchar("email", { length: 255 }),
  role: spaceMemberRoleEnum("role").default("contributor").notNull(),
  guestName: varchar("guest_name", { length: 255 }),
  daysValid: integer("days_valid").default(7).notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  usedByUserId: varchar("used_by_user_id"),
  isRevoked: boolean("is_revoked").default(false).notNull(),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const recordings = pgTable("recordings", {
  id: serial("id").primaryKey(),
  ownerId: varchar("owner_id").notNull(),
  spaceId: integer("space_id"),
  guestSubmissionKey: text("guest_submission_key"),
  clientUploadKey: text("client_upload_key"),
  contributorId: varchar("contributor_id"),
  contributorName: varchar("contributor_name", { length: 255 }),
  title: varchar("title", { length: 255 }),
  audioUrl: text("audio_url"),
  audioData: text("audio_data"),
  videoUrl: text("video_url"),
  videoData: text("video_data"),
  mediaType: mediaTypeEnum("media_type").default("audio").notNull(),
  transcription: text("transcription"),
  summary: text("summary"),
  aiTitle: text("ai_title"),
  aiSummary: text("ai_summary"),
  speakerMap: jsonb("speaker_map").$type<Record<string, string>>(),
  entities: jsonb("entities").$type<{ people?: string[]; places?: string[]; dates?: string[] }>(),
  transcriptSegments: jsonb("transcript_segments").$type<TranscriptSegment[]>(),
  transcriptOriginal: text("transcript_original"),
  transcriptEdited: text("transcript_edited"),
  transcriptEditedAt: timestamp("transcript_edited_at"),
  storyDate: timestamp("story_date"),
  recordedAt: timestamp("recorded_at").defaultNow().notNull(),
  duration: integer("duration"),
  visibility: visibilityEnum("visibility").default("private").notNull(),
  processingStatus: varchar("processing_status", { length: 50 }).default("pending"),
  waveformData: jsonb("waveform_data").$type<number[]>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("recordings_guest_submission_key_unique").on(table.guestSubmissionKey),
  uniqueIndex("recordings_owner_client_upload_key_unique").on(table.ownerId, table.clientUploadKey),
]);

export const recordingMedia = pgTable("recording_media", {
  recordingId: integer("recording_id").notNull().references(() => recordings.id, { onDelete: "cascade" }),
  kind: mediaTypeEnum("kind").notNull(),
  objectKey: text("object_key").notNull(),
  byteSize: integer("byte_size").notNull(),
  contentType: varchar("content_type", { length: 127 }).notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("recording_media_recording_kind_unique").on(table.recordingId, table.kind),
]);

export type RecordingMedia = typeof recordingMedia.$inferSelect;
export type InsertRecordingMedia = typeof recordingMedia.$inferInsert;

export const comments = pgTable("comments", {
  id: serial("id").primaryKey(),
  recordingId: integer("recording_id").notNull().references(() => recordings.id, { onDelete: "cascade" }),
  authorId: varchar("author_id").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const shares = pgTable("shares", {
  id: serial("id").primaryKey(),
  recordingId: integer("recording_id").notNull().references(() => recordings.id, { onDelete: "cascade" }),
  sharedWithUserId: varchar("shared_with_user_id").notNull(),
  sharedByUserId: varchar("shared_by_user_id").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const subscriptions = pgTable("subscriptions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique(),
  status: subscriptionStatusEnum("status").default("free").notNull(),
  billingCycle: billingCycleEnum("billing_cycle"),
  autoRenew: boolean("auto_renew").default(true).notNull(),
  hasVideoAccess: boolean("has_video_access").default(false).notNull(),
  currentPeriodStart: timestamp("current_period_start"),
  currentPeriodEnd: timestamp("current_period_end"),
  monthlyRecordingCount: integer("monthly_recording_count").default(0).notNull(),
  monthlyResetDate: timestamp("monthly_reset_date"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const caseStudyStatusEnum = pgEnum("case_study_status", ["draft", "published"]);

export const caseStudies = pgTable("case_studies", {
  id: serial("id").primaryKey(),
  ownerId: varchar("owner_id").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  summary: text("summary"),
  content: text("content"),
  status: caseStudyStatusEnum("case_study_status").default("draft").notNull(),
  visibility: visibilityEnum("visibility").default("private").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const caseStudyRecordings = pgTable("case_study_recordings", {
  id: serial("id").primaryKey(),
  caseStudyId: integer("case_study_id").notNull().references(() => caseStudies.id, { onDelete: "cascade" }),
  recordingId: integer("recording_id").notNull().references(() => recordings.id, { onDelete: "cascade" }),
  orderIndex: integer("order_index").default(0).notNull(),
});

export const caseStudiesRelations = relations(caseStudies, ({ many }) => ({
  caseStudyRecordings: many(caseStudyRecordings),
}));

export const caseStudyRecordingsRelations = relations(caseStudyRecordings, ({ one }) => ({
  caseStudy: one(caseStudies, {
    fields: [caseStudyRecordings.caseStudyId],
    references: [caseStudies.id],
  }),
  recording: one(recordings, {
    fields: [caseStudyRecordings.recordingId],
    references: [recordings.id],
  }),
}));

export const spacesRelations = relations(spaces, ({ many }) => ({
  members: many(spaceMembers),
  invites: many(spaceInvites),
}));

export const spaceMembersRelations = relations(spaceMembers, ({ one }) => ({
  space: one(spaces, { fields: [spaceMembers.spaceId], references: [spaces.id] }),
}));

export const spaceInvitesRelations = relations(spaceInvites, ({ one }) => ({
  space: one(spaces, { fields: [spaceInvites.spaceId], references: [spaces.id] }),
}));

export const recordingsRelations = relations(recordings, ({ many }) => ({
  comments: many(comments),
  shares: many(shares),
  caseStudyRecordings: many(caseStudyRecordings),
}));

export const commentsRelations = relations(comments, ({ one }) => ({
  recording: one(recordings, {
    fields: [comments.recordingId],
    references: [recordings.id],
  }),
}));

export const sharesRelations = relations(shares, ({ one }) => ({
  recording: one(recordings, {
    fields: [shares.recordingId],
    references: [recordings.id],
  }),
}));

export const insertSpaceSchema = createInsertSchema(spaces).omit({ id: true, createdAt: true, updatedAt: true });
export const insertSpaceMemberSchema = createInsertSchema(spaceMembers).omit({ id: true, joinedAt: true });
export const insertSpaceInviteSchema = createInsertSchema(spaceInvites).omit({ id: true, createdAt: true });

export type Space = typeof spaces.$inferSelect;
export type InsertSpace = z.infer<typeof insertSpaceSchema>;
export type SpaceMember = typeof spaceMembers.$inferSelect;
export type InsertSpaceMember = z.infer<typeof insertSpaceMemberSchema>;
export type SpaceInvite = typeof spaceInvites.$inferSelect;
export type InsertSpaceInvite = z.infer<typeof insertSpaceInviteSchema>;
export type SpaceMemberRole = "owner" | "contributor" | "viewer";

export const insertRecordingSchema = createInsertSchema(recordings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  clientUploadKey: true,
});

export const insertCommentSchema = createInsertSchema(comments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertShareSchema = createInsertSchema(shares).omit({
  id: true,
  createdAt: true,
});

export const insertSubscriptionSchema = createInsertSchema(subscriptions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCaseStudySchema = createInsertSchema(caseStudies).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCaseStudyRecordingSchema = createInsertSchema(caseStudyRecordings).omit({
  id: true,
});

export type Recording = typeof recordings.$inferSelect;
export type InsertRecording = z.infer<typeof insertRecordingSchema>;
export type Comment = typeof comments.$inferSelect;
export type InsertComment = z.infer<typeof insertCommentSchema>;
export type Share = typeof shares.$inferSelect;
export type InsertShare = z.infer<typeof insertShareSchema>;
export type Subscription = typeof subscriptions.$inferSelect;
export type InsertSubscription = z.infer<typeof insertSubscriptionSchema>;
export type CaseStudy = typeof caseStudies.$inferSelect;
export type InsertCaseStudy = z.infer<typeof insertCaseStudySchema>;
export type CaseStudyRecording = typeof caseStudyRecordings.$inferSelect;
export type InsertCaseStudyRecording = z.infer<typeof insertCaseStudyRecordingSchema>;

export const agentTypeEnum = pgEnum("agent_type", ["monitoring", "code_quality", "testing"]);
export const agentStatusEnum = pgEnum("agent_status", ["running", "success", "failed"]);
export const severityEnum = pgEnum("severity", ["critical", "warning", "info", "pass", "fail"]);

export const agentRuns = pgTable("agent_runs", {
  id: serial("id").primaryKey(),
  agentType: agentTypeEnum("agent_type").notNull(),
  status: agentStatusEnum("status").notNull().default("running"),
  startedAt: timestamp("started_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
  summary: text("summary"),
});

export const agentFindings = pgTable("agent_findings", {
  id: serial("id").primaryKey(),
  runId: integer("run_id").notNull().references(() => agentRuns.id, { onDelete: "cascade" }),
  severity: severityEnum("severity").notNull(),
  category: varchar("category", { length: 100 }).notNull(),
  title: varchar("title", { length: 500 }).notNull(),
  detail: text("detail"),
  metric: varchar("metric", { length: 255 }),
});

export const agentRunsRelations = relations(agentRuns, ({ many }) => ({
  findings: many(agentFindings),
}));

export const agentFindingsRelations = relations(agentFindings, ({ one }) => ({
  run: one(agentRuns, {
    fields: [agentFindings.runId],
    references: [agentRuns.id],
  }),
}));

export const insertAgentRunSchema = createInsertSchema(agentRuns).omit({
  id: true,
  startedAt: true,
});

export const insertAgentFindingSchema = createInsertSchema(agentFindings).omit({
  id: true,
});

export type AgentRun = typeof agentRuns.$inferSelect;
export type InsertAgentRun = z.infer<typeof insertAgentRunSchema>;
export type AgentFinding = typeof agentFindings.$inferSelect;
export type InsertAgentFinding = z.infer<typeof insertAgentFindingSchema>;

export type AgentType = "monitoring" | "code_quality" | "testing";
export type AgentStatus = "running" | "success" | "failed";
export type FindingSeverity = "critical" | "warning" | "info" | "pass" | "fail";

export const documentTypeEnum = pgEnum("document_type", ["wireframe", "brand_standards", "sow"]);

export const documentDownloads = pgTable("document_downloads", {
  id: serial("id").primaryKey(),
  documentType: documentTypeEnum("document_type").notNull(),
  generatedAt: timestamp("generated_at").defaultNow().notNull(),
  generatedBy: varchar("generated_by").notNull(),
});

export const insertDocumentDownloadSchema = createInsertSchema(documentDownloads).omit({
  id: true,
  generatedAt: true,
});

export type DocumentDownload = typeof documentDownloads.$inferSelect;
export type InsertDocumentDownload = z.infer<typeof insertDocumentDownloadSchema>;
export type DocumentType = "wireframe" | "brand_standards" | "sow";

export const memoirFormatEnum = pgEnum("memoir_format", ["pdf", "docx"]);

export const memoirExports = pgTable("memoir_exports", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  format: memoirFormatEnum("format").notNull(),
  recordingIds: integer("recording_ids").array().notNull(),
  recordingCount: integer("recording_count").notNull(),
  includeSummary: boolean("include_summary").default(true).notNull(),
  includeCover: boolean("include_cover").default(true).notNull(),
  generatedAt: timestamp("generated_at").defaultNow().notNull(),
});

export const insertMemoirExportSchema = createInsertSchema(memoirExports).omit({
  id: true,
  generatedAt: true,
});

export type MemoirExport = typeof memoirExports.$inferSelect;
export type InsertMemoirExport = z.infer<typeof insertMemoirExportSchema>;

export const stripePaymentRecords = pgTable("stripe_payment_records", {
  id: serial("id").primaryKey(),
  sessionId: varchar("session_id", { length: 255 }).notNull().unique(),
  userId: varchar("user_id").notNull(),
  productKey: varchar("product_key", { length: 32 }).notNull(),
  amountCents: integer("amount_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  giftMonths: integer("gift_months"),
  recipientEmail: varchar("recipient_email", { length: 255 }),
  fulfilledAt: timestamp("fulfilled_at").defaultNow().notNull(),
});

export const insertStripePaymentRecordSchema = createInsertSchema(stripePaymentRecords).omit({
  id: true,
});

export type StripePaymentRecord = typeof stripePaymentRecords.$inferSelect;
export type InsertStripePaymentRecord = z.infer<typeof insertStripePaymentRecordSchema>;

export const tags = pgTable("tags", {
  id: serial("id").primaryKey(),
  ownerId: varchar("owner_id").notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  color: varchar("color", { length: 9 }).default("#6366f1").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const collections = pgTable("collections", {
  id: serial("id").primaryKey(),
  ownerId: varchar("owner_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const recordingTags = pgTable("recording_tags", {
  id: serial("id").primaryKey(),
  recordingId: integer("recording_id").notNull().references(() => recordings.id, { onDelete: "cascade" }),
  tagId: integer("tag_id").notNull().references(() => tags.id, { onDelete: "cascade" }),
});

export const collectionRecordings = pgTable("collection_recordings", {
  id: serial("id").primaryKey(),
  collectionId: integer("collection_id").notNull().references(() => collections.id, { onDelete: "cascade" }),
  recordingId: integer("recording_id").notNull().references(() => recordings.id, { onDelete: "cascade" }),
  orderIndex: integer("order_index").default(0).notNull(),
});

export const tagsRelations = relations(tags, ({ many }) => ({
  recordingTags: many(recordingTags),
}));

export const collectionsRelations = relations(collections, ({ many }) => ({
  collectionRecordings: many(collectionRecordings),
}));

export const recordingTagsRelations = relations(recordingTags, ({ one }) => ({
  recording: one(recordings, { fields: [recordingTags.recordingId], references: [recordings.id] }),
  tag: one(tags, { fields: [recordingTags.tagId], references: [tags.id] }),
}));

export const collectionRecordingsRelations = relations(collectionRecordings, ({ one }) => ({
  collection: one(collections, { fields: [collectionRecordings.collectionId], references: [collections.id] }),
  recording: one(recordings, { fields: [collectionRecordings.recordingId], references: [recordings.id] }),
}));

export const insertTagSchema = createInsertSchema(tags).omit({ id: true, createdAt: true });
export const insertCollectionSchema = createInsertSchema(collections).omit({ id: true, createdAt: true, updatedAt: true });
export const insertRecordingTagSchema = createInsertSchema(recordingTags).omit({ id: true });
export const insertCollectionRecordingSchema = createInsertSchema(collectionRecordings).omit({ id: true });

export type Tag = typeof tags.$inferSelect;
export type InsertTag = z.infer<typeof insertTagSchema>;
export type Collection = typeof collections.$inferSelect;
export type InsertCollection = z.infer<typeof insertCollectionSchema>;
export type RecordingTag = typeof recordingTags.$inferSelect;
export type CollectionRecording = typeof collectionRecordings.$inferSelect;

export const narratives = pgTable("narratives", {
  id: serial("id").primaryKey(),
  ownerId: varchar("owner_id").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  content: text("content"),
  recordingIds: text("recording_ids"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const narrativesRelations = relations(narratives, ({ one }) => ({}));

export const insertNarrativeSchema = createInsertSchema(narratives).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type Narrative = typeof narratives.$inferSelect;
export type InsertNarrative = z.infer<typeof insertNarrativeSchema>;

export const FREE_TIER_MONTHLY_LIMIT = 5;
export const PREMIUM_PRICE_MONTHLY = 0.01;
export const PREMIUM_PRICE_ANNUAL = 0.10;
export const PREMIUM_MAX_UPLOADS = 999999;
export const PREMIUM_FIRST_MONTH_FREE = true;
export const VIDEO_UPGRADE_PRICE = 2.99;
export const GIFT_PRICE_1_MONTH = 0.01;
export const GIFT_PRICE_6_MONTHS = 0.05;
export const GIFT_PRICE_12_MONTHS = 0.10;

export const giftStatusEnum = pgEnum("gift_status", ["pending", "sent", "redeemed", "expired"]);

export const gifts = pgTable("gifts", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 32 }).notNull().unique(),
  months: integer("months").notNull(),
  purchaserId: varchar("purchaser_id").notNull(),
  recipientEmail: varchar("recipient_email", { length: 255 }),
  redeemedBy: varchar("redeemed_by"),
  status: giftStatusEnum("status").default("pending").notNull(),
  stripeSessionId: varchar("stripe_session_id", { length: 255 }),
  purchasedAt: timestamp("purchased_at").defaultNow().notNull(),
  redeemedAt: timestamp("redeemed_at"),
  expiresAt: timestamp("expires_at"),
});

export const insertGiftSchema = createInsertSchema(gifts).omit({ id: true, purchasedAt: true });

export type Gift = typeof gifts.$inferSelect;
export type InsertGift = z.infer<typeof insertGiftSchema>;

export const promptCategoryEnum = pgEnum("prompt_category", [
  "childhood", "family", "career", "travel", "relationships", "challenges", "achievements", "values", "general"
]);

export const prompts = pgTable("prompts", {
  id: serial("id").primaryKey(),
  text: text("text").notNull(),
  category: promptCategoryEnum("category").default("general").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertPromptSchema = createInsertSchema(prompts).omit({ id: true, createdAt: true });
export type Prompt = typeof prompts.$inferSelect;
export type InsertPrompt = z.infer<typeof insertPromptSchema>;

export const pushSubscriptionFrequencyEnum = pgEnum("push_frequency", ["daily", "weekly"]);

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique(),
  endpoint: text("endpoint").notNull(),
  auth: text("auth").notNull(),
  p256dh: text("p256dh").notNull(),
  frequency: pushSubscriptionFrequencyEnum("frequency").default("daily").notNull(),
  scheduledTime: varchar("scheduled_time", { length: 5 }).default("09:00").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertPushSubscriptionSchema = createInsertSchema(pushSubscriptions).omit({ id: true, createdAt: true, updatedAt: true });
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type InsertPushSubscription = z.infer<typeof insertPushSubscriptionSchema>;

export const systemConfig = pgTable("system_config", {
  id: serial("id").primaryKey(),
  key: varchar("key", { length: 255 }).notNull().unique(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type SystemConfig = typeof systemConfig.$inferSelect;

export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  actorId: varchar("actor_id").notNull(),
  actorEmail: varchar("actor_email", { length: 255 }),
  action: varchar("action", { length: 100 }).notNull(),
  resourceType: varchar("resource_type", { length: 100 }),
  resourceId: varchar("resource_id", { length: 255 }),
  details: jsonb("details").$type<Record<string, unknown>>(),
  ipAddress: varchar("ip_address", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertAuditLogSchema = createInsertSchema(auditLog).omit({ id: true, createdAt: true });
export type AuditLogEntry = typeof auditLog.$inferSelect;
export type InsertAuditLogEntry = z.infer<typeof insertAuditLogSchema>;

// Legacy Voice data is kept in separate records so consent and access state
// can be audited independently from ordinary account and recording metadata.
export const legacyVoiceProfiles = pgTable("legacy_voice_profiles", {
  id: serial("id").primaryKey(),
  ownerId: varchar("owner_id").notNull().unique(),
  status: varchar("status", { length: 32 }).default("setup").notNull(),
  provider: varchar("provider", { length: 50 }).default("elevenlabs").notNull(),
  providerVoiceId: text("provider_voice_id"),
  providerStatus: varchar("provider_status", { length: 32 }).default("not_started").notNull(),
  captchaIssuedAt: timestamp("captcha_issued_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const legacyVoiceConsents = pgTable("legacy_voice_consents", {
  id: serial("id").primaryKey(),
  profileId: integer("profile_id").notNull().references(() => legacyVoiceProfiles.id, { onDelete: "cascade" }),
  statementText: text("statement_text").notNull(),
  statementVersion: varchar("statement_version", { length: 64 }).notNull(),
  recordingObjectKey: text("recording_object_key").notNull(),
  recordingContentType: varchar("recording_content_type", { length: 127 }).notNull(),
  recordingSha256: varchar("recording_sha256", { length: 64 }).notNull(),
  consentedAt: timestamp("consented_at").defaultNow().notNull(),
});

export const legacyVoiceSelections = pgTable("legacy_voice_selections", {
  id: serial("id").primaryKey(),
  profileId: integer("profile_id").notNull().references(() => legacyVoiceProfiles.id, { onDelete: "cascade" }),
  recordingId: integer("recording_id").notNull().references(() => recordings.id, { onDelete: "restrict" }),
  transcriptSnapshot: text("transcript_snapshot").notNull(),
  transcriptSha256: varchar("transcript_sha256", { length: 64 }).notNull(),
  audioSeconds: integer("audio_seconds").notNull(),
  approvedAt: timestamp("approved_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("legacy_voice_selections_profile_recording_unique").on(table.profileId, table.recordingId),
]);

export const legacyVoiceContacts = pgTable("legacy_voice_contacts", {
  id: serial("id").primaryKey(),
  profileId: integer("profile_id").notNull().references(() => legacyVoiceProfiles.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 254 }).notNull(),
  status: varchar("status", { length: 32 }).default("invited").notNull(),
  claimedUserId: varchar("claimed_user_id"),
  claimTokenSha256: varchar("claim_token_sha256", { length: 64 }),
  claimExpiresAt: timestamp("claim_expires_at"),
  claimedAt: timestamp("claimed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("legacy_voice_contacts_profile_email_unique").on(table.profileId, table.email),
]);

export const legacyVoiceActivationRequests = pgTable("legacy_voice_activation_requests", {
  id: serial("id").primaryKey(),
  profileId: integer("profile_id").notNull().references(() => legacyVoiceProfiles.id, { onDelete: "cascade" }),
  contactId: integer("contact_id").notNull().references(() => legacyVoiceContacts.id, { onDelete: "cascade" }),
  requesterUserId: varchar("requester_user_id").notNull(),
  relationship: varchar("relationship", { length: 120 }).notNull(),
  proofObjectKey: text("proof_object_key"),
  proofContentType: varchar("proof_content_type", { length: 127 }),
  proofSha256: varchar("proof_sha256", { length: 64 }),
  proofByteSize: integer("proof_byte_size"),
  status: varchar("status", { length: 32 }).default("pending").notNull(),
  reviewerId: varchar("reviewer_id"),
  reviewNote: text("review_note"),
  notificationStatus: varchar("notification_status", { length: 32 }).default("pending").notNull(),
  decidedAt: timestamp("decided_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const legacyVoiceConversations = pgTable("legacy_voice_conversations", {
  id: serial("id").primaryKey(),
  profileId: integer("profile_id").notNull().references(() => legacyVoiceProfiles.id, { onDelete: "cascade" }),
  contactId: integer("contact_id").notNull().references(() => legacyVoiceContacts.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("legacy_voice_conversations_profile_contact_unique").on(table.profileId, table.contactId),
]);

export const legacyVoiceMessages = pgTable("legacy_voice_messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull().references(() => legacyVoiceConversations.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 16 }).notNull(),
  content: text("content").notNull(),
  sourceRecordingIds: jsonb("source_recording_ids").$type<number[]>().default([]).notNull(),
  generatedAudioSeconds: integer("generated_audio_seconds"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const legacyVoiceSubscriptions = pgTable("legacy_voice_subscriptions", {
  id: serial("id").primaryKey(),
  profileId: integer("profile_id").notNull().references(() => legacyVoiceProfiles.id, { onDelete: "cascade" }),
  payerUserId: varchar("payer_user_id").notNull(),
  payerRole: varchar("payer_role", { length: 16 }).notNull(),
  contactId: integer("contact_id").references(() => legacyVoiceContacts.id, { onDelete: "cascade" }),
  stripeCustomerId: varchar("stripe_customer_id", { length: 255 }),
  stripeSubscriptionId: varchar("stripe_subscription_id", { length: 255 }).unique(),
  checkoutSessionId: varchar("checkout_session_id", { length: 255 }).unique(),
  basePriceId: varchar("base_price_id", { length: 255 }),
  meterPriceId: varchar("meter_price_id", { length: 255 }),
  usageRateCentsPerMinute: integer("usage_rate_cents_per_minute"),
  status: varchar("status", { length: 32 }).default("pending").notNull(),
  currentPeriodStart: timestamp("current_period_start"),
  currentPeriodEnd: timestamp("current_period_end"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("legacy_voice_subscriptions_payer_unique").on(table.profileId, table.payerUserId, table.payerRole),
]);

export const legacyVoiceUsage = pgTable("legacy_voice_usage", {
  id: serial("id").primaryKey(),
  profileId: integer("profile_id").notNull().references(() => legacyVoiceProfiles.id, { onDelete: "cascade" }),
  contactId: integer("contact_id").notNull().references(() => legacyVoiceContacts.id, { onDelete: "cascade" }),
  subscriptionId: integer("subscription_id").notNull().references(() => legacyVoiceSubscriptions.id, { onDelete: "cascade" }),
  messageId: integer("message_id").notNull().references(() => legacyVoiceMessages.id, { onDelete: "restrict" }).unique(),
  meterEventIdentifier: varchar("meter_event_identifier", { length: 255 }).notNull().unique(),
  meterEventTimestamp: integer("meter_event_timestamp").notNull(),
  status: varchar("status", { length: 32 }).default("pending").notNull(),
  stripeMeterEventId: varchar("stripe_meter_event_id", { length: 255 }),
  durationSeconds: integer("duration_seconds").notNull(),
  rateCentsPerMinute: integer("rate_cents_per_minute").notNull(),
  billingPeriodStart: timestamp("billing_period_start").notNull(),
  billingPeriodEnd: timestamp("billing_period_end").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type LegacyVoiceProfile = typeof legacyVoiceProfiles.$inferSelect;
export type LegacyVoiceConsent = typeof legacyVoiceConsents.$inferSelect;
export type LegacyVoiceSelection = typeof legacyVoiceSelections.$inferSelect;
export type LegacyVoiceContact = typeof legacyVoiceContacts.$inferSelect;
export type LegacyVoiceActivationRequest = typeof legacyVoiceActivationRequests.$inferSelect;
export type LegacyVoiceConversation = typeof legacyVoiceConversations.$inferSelect;
export type LegacyVoiceMessage = typeof legacyVoiceMessages.$inferSelect;
export type LegacyVoiceSubscription = typeof legacyVoiceSubscriptions.$inferSelect;
export type LegacyVoiceUsage = typeof legacyVoiceUsage.$inferSelect;
