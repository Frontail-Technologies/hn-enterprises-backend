import { relations, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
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
import { customers } from "./customer.schema";
import { plumbers } from "./plumber.schema";
import { projects, projectSites } from "./project.schema";
import { payments } from "./payment.schema";

export const materialTransactionTypeEnum = pgEnum("material_transaction_type", [
  "purchase",
  "pbg_issue",
  "pbg_consumption",
  "issue",
  "return",
  "adjustment",
  "consumption",
]);

export const materialSourceEnum = pgEnum("material_source", ["purchase", "pbg"]);

export const materialTransactionLinkTypeEnum = pgEnum("material_transaction_link_type", [
  "reversal",
  "correction",
]);

/**
 * How a material is drawn on the isometric sheet (docs/MATERIALS_AND_SYMBOLS_PLAN.md).
 * symbol: "builtin:<kind>" (the app's vector symbols) or "upload:<drawing_symbols.id>".
 * role: where it sits - on the pipe, or at a joint in place of the elbow / tee / straight joint.
 * auto: what the drawing counts by itself (pipe metres, elbows and tees at bends, reducers where
 * sizes meet, the meter's set): no picking.
 */
export type MaterialDrawing = {
  symbol: string;
  size?: string;
  toSize?: string;
  role: "onPipe" | "elbow" | "tee" | "straight";
  group: string;
  auto?: "giPipe" | "giElbow" | "giTee" | "reducerElbow" | "reducerTee" | "reducerSocket" | "meterAdapter" | "meterClamp" | "warningPlate";
};

/** Drawing symbols uploaded by admins (the built-in ones are in the app's code). */
export const drawingSymbols = pgTable("drawing_symbols", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  fileUrl: text("file_url").notNull(),
  turns: boolean("turns").notNull().default(false),
  scale: numeric("scale", { precision: 4, scale: 2 }).notNull().default("1"),
  tint: text("tint").notNull().default("asImage"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const materials = pgTable(
  "materials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    category: text("category"),
    unit: text("unit").notNull(),
    reorderLevel: numeric("reorder_level", { precision: 14, scale: 3 }).notNull().default("0"),
    currentBalance: numeric("current_balance", { precision: 14, scale: 3 }).notNull().default("0"),
    /** Set: archived (used somewhere, so kept): hidden from pickers, still shown where used. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /** How it is drawn on the isometric sheet; null = not a drawing item. */
    drawing: jsonb("drawing").$type<MaterialDrawing>(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    normalizedNameIdx: uniqueIndex("materials_normalized_name_idx").on(table.normalizedName),
    categoryIdx: index("materials_category_idx").on(table.category),
  }),
);

export const materialTransactions = pgTable(
  "material_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    materialId: uuid("material_id")
      .notNull()
      .references(() => materials.id, { onDelete: "restrict" }),
    type: materialTransactionTypeEnum("type").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    quantityDelta: numeric("quantity_delta", { precision: 14, scale: 3 }).notNull(),
    source: materialSourceEnum("source"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    referenceNo: text("reference_no"),
    vendorName: text("vendor_name"),
    rate: numeric("rate", { precision: 14, scale: 2 }),
    billAmount: numeric("bill_amount", { precision: 14, scale: 2 }),
    plumberId: uuid("plumber_id").references(() => plumbers.id, { onDelete: "set null" }),
    supervisorName: text("supervisor_name"),
    supervisorId: uuid("supervisor_id").references(() => users.id, { onDelete: "set null" }),
    siteId: uuid("site_id").references(() => projectSites.id, { onDelete: "set null" }),
    address: text("address"),
    storeLabel: text("store_label"),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    paymentId: uuid("payment_id").references(() => payments.id, { onDelete: "set null" }),
    reportNo: text("report_no"),
    condition: text("condition"),
    adjustmentType: text("adjustment_type"),
    vehicleNo: text("vehicle_no"),
    vehicleQty: numeric("vehicle_qty", { precision: 14, scale: 3 }),
    transactionDate: timestamp("transaction_date", { withTimezone: true }).notNull(),
    evidence: jsonb("evidence").$type<Record<string, unknown>[]>(),
    remarks: text("remarks"),
    relatedTransactionId: uuid("related_transaction_id").references(
      (): AnyPgColumn => materialTransactions.id,
      { onDelete: "set null" },
    ),
    linkType: materialTransactionLinkTypeEnum("link_type"),
    correctionReason: text("correction_reason"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    materialIdx: index("material_transactions_material_idx").on(table.materialId),
    typeIdx: index("material_transactions_type_idx").on(table.type),
    // Every InventoryDetail tab query filters by exactly this pair
    // (materialId + a type or type set) - see materials.service.ts's
    // listTransactionsForDetailTab/buildTransactionListWhere.
    materialTypeIdx: index("material_transactions_material_type_idx").on(table.materialId, table.type),
    sourceIdx: index("material_transactions_source_idx").on(table.source),
    projectIdx: index("material_transactions_project_idx").on(table.projectId),
    // InventoryPage's transaction tabs (purchase/pbgIssue/pbgConsumption/
    // storeIssue/consumption log) all filter by exactly this combination -
    // a domain type (or type set), optionally scoped to a project, ordered/
    // range-filtered by date. See materials.service.ts's
    // getInventoryOverview/buildTransactionListWhere.
    projectTypeDateIdx: index("material_transactions_project_type_date_idx").on(
      table.projectId,
      table.type,
      table.transactionDate,
    ),
    plumberIdx: index("material_transactions_plumber_idx").on(table.plumberId),
    supervisorIdx: index("material_transactions_supervisor_idx").on(table.supervisorId),
    siteIdx: index("material_transactions_site_idx").on(table.siteId),
    customerIdx: index("material_transactions_customer_idx").on(table.customerId),
    paymentIdx: index("material_transactions_payment_idx").on(table.paymentId),
    dateIdx: index("material_transactions_date_idx").on(table.transactionDate),
    relatedTransactionIdx: index("material_transactions_related_idx").on(table.relatedTransactionId),
    /** A transaction can be reversed (or corrected, which reverses it) only once. */
    oneReversalIdx: uniqueIndex("material_transactions_one_reversal_idx")
      .on(table.relatedTransactionId)
      .where(sql`${table.linkType} = 'reversal'`),
  }),
);

export const materialsRelations = relations(materials, ({ many }) => ({
  transactions: many(materialTransactions),
}));

export const materialTransactionsRelations = relations(materialTransactions, ({ one }) => ({
  material: one(materials, {
    fields: [materialTransactions.materialId],
    references: [materials.id],
  }),
  plumber: one(plumbers, {
    fields: [materialTransactions.plumberId],
    references: [plumbers.id],
  }),
  project: one(projects, {
    fields: [materialTransactions.projectId],
    references: [projects.id],
  }),
  site: one(projectSites, {
    fields: [materialTransactions.siteId],
    references: [projectSites.id],
  }),
  customer: one(customers, {
    fields: [materialTransactions.customerId],
    references: [customers.id],
  }),
  payment: one(payments, {
    fields: [materialTransactions.paymentId],
    references: [payments.id],
  }),
}));
