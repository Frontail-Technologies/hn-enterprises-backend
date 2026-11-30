import { index, integer, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.schema";
import { customers } from "./customer.schema";

/** One row per AI meter scan: who, for which customer, the result, tokens and cost. */
export const aiScanLogs = pgTable(
  "ai_scan_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    /** "success" or "failed". */
    status: text("status").notNull(),
    /** Models that read the photo, e.g. "claude-haiku-5-5" or "claude-haiku-5-5 + claude-sonnet-5-5". */
    models: text("models").notNull().default(""),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    /** meterNo / reading / meterType / regulatorNo / confidence returned to the app. */
    result: jsonb("result"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    createdAtIdx: index("ai_scan_logs_created_at_idx").on(table.createdAt),
    userIdx: index("ai_scan_logs_user_idx").on(table.userId),
  }),
);
