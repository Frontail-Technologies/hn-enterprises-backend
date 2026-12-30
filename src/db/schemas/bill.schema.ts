import { relations, sql } from "drizzle-orm";
import {
  index,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.schema";
import { projects } from "./project.schema";

export const billStatusEnum = pgEnum("bill_status", [
  "draft",
  "submitted",
  "completed",
  "overdue",
]);

/** standard: our bills; hn: HN Enterprises' own (royalty); client: bills raised to the client (RA bills). */
export const billTypeEnum = pgEnum("bill_type", ["standard", "hn", "client"]);

export const billPaymentStatusEnum = pgEnum("bill_payment_status", [
  "pending",
  "cleared",
  "bounced",
]);

/** A photo of the bill (or anything attached to it), uploaded via /uploads. */
export type BillAttachment = { id: string; label: string; fileName: string; fileUrl: string };

export const bills = pgTable(
  "bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    billNumber: text("bill_number").notNull(),
    normalizedBillNumber: text("normalized_bill_number").notNull(),
    billType: billTypeEnum("bill_type").notNull().default("standard"),
    billDate: timestamp("bill_date", { withTimezone: true }),
    dueDate: timestamp("due_date", { withTimezone: true }),
    totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).notNull(),
    tax: numeric("tax", { precision: 14, scale: 2 }).notNull().default("0"),
    paidAmount: numeric("paid_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    /** Deductions by the client. Net to receive = total + tax - TDS (income tax, GST) - PRS - BG held - hold held. */
    tdsIncome: numeric("tds_income", { precision: 14, scale: 2 }).notNull().default("0"),
    tdsGst: numeric("tds_gst", { precision: 14, scale: 2 }).notNull().default("0"),
    prs: numeric("prs", { precision: 14, scale: 2 }).notNull().default("0"),
    /** Bank guarantee / hold amounts kept back by the client; "released" = paid out later (also counted in paidAmount). */
    bankGuarantee: numeric("bank_guarantee", { precision: 14, scale: 2 }).notNull().default("0"),
    bgReleased: numeric("bg_released", { precision: 14, scale: 2 }).notNull().default("0"),
    holdAmount: numeric("hold_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    holdReleased: numeric("hold_released", { precision: 14, scale: 2 }).notNull().default("0"),
    status: billStatusEnum("status").notNull().default("draft"),
    remarks: text("remarks"),
    attachments: jsonb("attachments").$type<BillAttachment[]>().notNull().default([]),
    /** Locked by an admin: nobody can edit or delete it until it is unlocked (null = not locked). */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedByName: text("locked_by_name"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // Our own and HN bills: one number per type. Client (RA) bills: one number per project.
    ownNumberIdx: uniqueIndex("bills_own_type_number_idx").on(table.billType, table.normalizedBillNumber).where(sql`${table.billType} <> 'client'`),
    clientNumberIdx: uniqueIndex("bills_client_project_number_idx").on(table.projectId, table.normalizedBillNumber).where(sql`${table.billType} = 'client'`),
    typeIdx: index("bills_type_idx").on(table.billType),
    projectIdx: index("bills_project_idx").on(table.projectId),
    statusIdx: index("bills_status_idx").on(table.status),
  }),
);

export const billPayments = pgTable(
  "bill_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => bills.id, { onDelete: "cascade" }),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    paymentDate: timestamp("payment_date", { withTimezone: true }).notNull(),
    mode: text("mode").notNull(),
    referenceNumber: text("reference_number"),
    status: billPaymentStatusEnum("status").notNull().default("cleared"),
    receivedBy: uuid("received_by").references(() => users.id, { onDelete: "set null" }),
    remarks: text("remarks"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    billIdx: index("bill_payments_bill_idx").on(table.billId),
  }),
);

export const billsRelations = relations(bills, ({ one, many }) => ({
  project: one(projects, {
    fields: [bills.projectId],
    references: [projects.id],
  }),
  payments: many(billPayments),
}));

export const billPaymentsRelations = relations(billPayments, ({ one }) => ({
  bill: one(bills, {
    fields: [billPayments.billId],
    references: [bills.id],
  }),
}));
