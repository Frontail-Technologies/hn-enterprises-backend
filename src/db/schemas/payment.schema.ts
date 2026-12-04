import { relations } from "drizzle-orm";
import { index, jsonb, numeric, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.schema";
import { customers } from "./customer.schema";
import { plumbers } from "./plumber.schema";
import { projects, projectSites } from "./project.schema";
import { materialTransactions } from "./material.schema";

export const paymentCategoryEnum = pgEnum("payment_category", [
  "worker_payment",
  "supervisor_payment",
  "plumber_payment",
  "rent",
  "material_expense",
  "other_expense",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "draft",
  "submitted",
  "approved",
  "rejected",
]);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    category: paymentCategoryEnum("category").notNull(),
    plumberId: uuid("plumber_id").references(() => plumbers.id, { onDelete: "set null" }),
    /** Customer's name, kept so the expense still says who it was for after the customer is deleted. */
    customerNameSnapshot: text("customer_name_snapshot"),
    paidTo: text("paid_to"),
    siteId: uuid("site_id").references(() => projectSites.id, { onDelete: "set null" }),
    address: text("address"),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    paymentDate: timestamp("payment_date", { withTimezone: true }).notNull(),
    mode: text("mode").notNull(),
    status: paymentStatusEnum("status").notNull().default("draft"),
    purpose: text("purpose"),
    remarks: text("remarks"),
    evidence: jsonb("evidence").$type<Record<string, unknown>[]>(),
    /**
     * Financial attribution: the supervisor this expense belongs to.
     * Set by the server (never trusted from a supervisor's own payload) -
     * see payments.service.ts's create(). Distinct from createdById, which
     * is always the actual authenticated actor.
     */
    supervisorId: uuid("supervisor_id").references(() => users.id, { onDelete: "set null" }),
    /** Immutable snapshots, populated at write time - survive a hard-deleted supervisor/submitter so historical payments/expenses stay attributable. */
    supervisorNameSnapshot: text("supervisor_name_snapshot"),
    // Column stays "submitted_by" in the database (avoids a rename migration);
    // exposed as createdById in application code to match the ownership model.
    createdById: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    createdByNameSnapshot: text("created_by_name_snapshot"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    /** Locked by an admin: nobody can edit or delete it until it is unlocked (null = not locked). */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedByName: text("locked_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    categoryIdx: index("payments_category_idx").on(table.category),
    statusIdx: index("payments_status_idx").on(table.status),
    plumberIdx: index("payments_plumber_idx").on(table.plumberId),
    siteIdx: index("payments_site_idx").on(table.siteId),
    projectIdx: index("payments_project_idx").on(table.projectId),
    dateIdx: index("payments_date_idx").on(table.paymentDate),
    supervisorIdx: index("payments_supervisor_idx").on(table.supervisorId),
  }),
);

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  plumber: one(plumbers, { fields: [payments.plumberId], references: [plumbers.id] }),
  site: one(projectSites, { fields: [payments.siteId], references: [projectSites.id] }),
  customer: one(customers, { fields: [payments.customerId], references: [customers.id] }),
  project: one(projects, { fields: [payments.projectId], references: [projects.id] }),
  supervisor: one(users, { fields: [payments.supervisorId], references: [users.id] }),
  createdByUser: one(users, { fields: [payments.createdById], references: [users.id] }),
  transactions: many(materialTransactions),
}));
