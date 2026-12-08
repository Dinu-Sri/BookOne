import { boolean, integer, jsonb, pgTable, text, timestamp, uniqueIndex, index, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './users';

/**
 * Expert certification of the golden companies (docs/EXPERT_CERTIFICATION_DESIGN.md §5).
 * Platform level: no company data and no tenant_id. Reached through the platform login only.
 * Decisions, citations, resolutions, CA answers and sign-offs are append only (guard G12, migration 073).
 */
export const reviewExperts = pgTable(
  'review_experts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Lower case. One expert account per email. */
    email: varchar('email', { length: 254 }).notNull(),
    fullName: varchar('full_name', { length: 160 }),
    mobile: varchar('mobile', { length: 30 }),
    passwordHash: text('password_hash'),
    /** invited | active | suspended */
    status: varchar('status', { length: 20 }).notNull().default('invited'),
    expertise: jsonb('expertise').$type<string[]>().notNull().default([]),
    declarationAt: timestamp('declaration_at', { withTimezone: true }),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    invitedBy: uuid('invited_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('review_experts_email_uq').on(t.email)],
);

export const reviewInvites = pgTable(
  'review_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expertId: uuid('expert_id')
      .notNull()
      .references(() => reviewExperts.id),
    tempPasswordHash: text('temp_password_hash').notNull(),
    /** Null means no time limit: usable until first use or revoke. */
    validUntil: timestamp('valid_until', { withTimezone: true }),
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    sentBy: uuid('sent_by').references(() => users.id),
    emailSent: boolean('email_sent').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('review_invites_expert_idx').on(t.expertId)],
);

export const reviewSessions = pgTable(
  'review_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expertId: uuid('expert_id')
      .notNull()
      .references(() => reviewExperts.id),
    /** sha256 of the cookie token; the token itself is never stored. */
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    /** True until the expert has set their own password (first login with the temporary one). */
    setupOnly: boolean('setup_only').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('review_sessions_token_uq').on(t.tokenHash)],
);

export const reviewQualifications = pgTable(
  'review_qualifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expertId: uuid('expert_id')
      .notNull()
      .references(() => reviewExperts.id),
    kind: varchar('kind', { length: 30 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    institution: varchar('institution', { length: 160 }),
    year: integer('year'),
    membershipNo: varchar('membership_no', { length: 60 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('review_qualifications_expert_idx').on(t.expertId)],
);

export const reviewSources = pgTable('review_sources', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: varchar('title', { length: 200 }).notNull(),
  issuer: varchar('issuer', { length: 160 }),
  versionLabel: varchar('version_label', { length: 80 }),
  effectiveDate: varchar('effective_date', { length: 10 }),
  /** Stored PDF (object storage key) or null when only linked. */
  fileKey: text('file_key'),
  fileName: varchar('file_name', { length: 200 }),
  url: text('url'),
  uploadedBy: uuid('uploaded_by').references(() => users.id),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const goldenEventReviews = pgTable(
  'golden_event_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expertId: uuid('expert_id')
      .notNull()
      .references(() => reviewExperts.id),
    companyCode: varchar('company_code', { length: 10 }).notNull(),
    eventId: varchar('event_id', { length: 20 }).notNull(),
    fingerprint: varchar('fingerprint', { length: 64 }).notNull(),
    /** approved | not_approved */
    decision: varchar('decision', { length: 20 }).notNull(),
    reasoning: text('reasoning').notNull(),
    proposedEntry: text('proposed_entry'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('golden_event_reviews_event_idx').on(t.companyCode, t.eventId)],
);

export const goldenReviewCitations = pgTable(
  'golden_review_citations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reviewId: uuid('review_id').references(() => goldenEventReviews.id),
    caAnswerId: uuid('ca_answer_id'),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => reviewSources.id),
    pages: varchar('pages', { length: 60 }).notNull(),
    section: varchar('section', { length: 160 }).notNull(),
    note: varchar('note', { length: 300 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('golden_review_citations_review_idx').on(t.reviewId)],
);

export const goldenEventResolutions = pgTable('golden_event_resolutions', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyCode: varchar('company_code', { length: 10 }).notNull(),
  eventId: varchar('event_id', { length: 20 }).notNull(),
  fingerprint: varchar('fingerprint', { length: 64 }).notNull(),
  /** accept_approvals | key_corrected */
  decision: varchar('decision', { length: 30 }).notNull(),
  reason: text('reason').notNull(),
  decidedBy: uuid('decided_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const goldenCaAnswers = pgTable('golden_ca_answers', {
  id: uuid('id').primaryKey().defaultRandom(),
  expertId: uuid('expert_id')
    .notNull()
    .references(() => reviewExperts.id),
  companyCode: varchar('company_code', { length: 10 }).notNull(),
  questionId: varchar('question_id', { length: 20 }).notNull(),
  answer: text('answer').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const goldenKeySignoffs = pgTable('golden_key_signoffs', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyCode: varchar('company_code', { length: 10 }).notNull(),
  keyVersion: integer('key_version').notNull(),
  /** sha256 of all event fingerprints of the key at sign-off. */
  keyHash: varchar('key_hash', { length: 64 }).notNull(),
  experts: jsonb('experts').$type<{ name: string; qualifications: string[]; membershipNos: string[] }[]>().notNull(),
  signedBy: uuid('signed_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
