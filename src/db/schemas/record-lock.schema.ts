import { index, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.schema";

/** The kinds of records an admin can lock (each has locked_at / locked_by_name on its own table). */
export const LOCKABLE_TYPES = ["customer", "project", "bill", "expense"] as const;
export type LockableType = (typeof LOCKABLE_TYPES)[number];

/** A lock's settings: how long a PIN opens the record, and the wrong-PIN counter. */
export const recordLocks = pgTable(
  "record_locks",
  {
    recordType: text("record_type").$type<LockableType>().notNull(),
    recordId: uuid("record_id").notNull(),
    /** How long a correct PIN lets someone edit (minutes). */
    editMinutes: integer("edit_minutes").notNull().default(15),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    /** After too many wrong PINs, nobody can try again until then. */
    blockedUntil: timestamp("blocked_until", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.recordType, table.recordId] }),
  }),
);

/**
 * One-time PINs an admin generates for a locked record: each works once, before
 * expires_at, and (when for_user_id is set) only for that supervisor.
 */
export const recordLockPins = pgTable(
  "record_lock_pins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recordType: text("record_type").$type<LockableType>().notNull(),
    recordId: uuid("record_id").notNull(),
    pinHash: text("pin_hash").notNull(),
    forUserId: uuid("for_user_id").references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    usedBy: uuid("used_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    recordIdx: index("record_lock_pins_record_idx").on(table.recordType, table.recordId),
  }),
);

/** A user opened a locked record with its PIN: they may edit it until expires_at. */
export const recordUnlockGrants = pgTable(
  "record_unlock_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recordType: text("record_type").$type<LockableType>().notNull(),
    recordId: uuid("record_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    recordUserIdx: index("record_unlock_grants_record_user_idx").on(table.recordType, table.recordId, table.userId),
  }),
);
