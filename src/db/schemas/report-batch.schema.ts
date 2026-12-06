import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.schema";
import { projects } from "./project.schema";

/**
 * A report made for a group of customers (a lane, a pipeline section, an area/phase):
 * Testing Report MDPE + pressure chart, Pre-Commissioning, GCD PE. Totals are worked out
 * from the customers' data when printed; `inputs` holds what is typed for the report
 * (dates, readings, cylinders, report no, sketch image...).
 */
export const reportBatches = pgTable(
  "report_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    templateId: text("template_id").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    customerIds: jsonb("customer_ids").$type<string[]>().notNull().default([]),
    inputs: jsonb("inputs").$type<Record<string, unknown>>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("report_batches_project_idx").on(table.projectId, table.createdAt),
  }),
);
