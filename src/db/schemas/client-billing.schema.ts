import { index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.schema";
import { bills } from "./bill.schema";
import { mdpeLines } from "./mdpe.schema";
import { projects } from "./project.schema";

/** What a marker row put in (POLE & ROUTE MARKER SUMMARY columns). */
export type MarkerCounts = Partial<
  Record<"routeMarker" | "poleMarker" | "chamber600" | "chamber1000" | "valve32" | "valve63" | "valve90" | "valve125", number>
>;

/** Route / pole markers, valve chambers and PE valves put in at a location. */
export const projectMarkers = pgTable(
  "project_markers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    date: text("date"),
    location: text("location").notNull().default(""),
    /** What the mark is: valve (ball valve), note, chamber600, chamber1000, routeMarker, poleMarker, marker (old entries). */
    kind: text("kind").notNull().default("marker"),
    /** Size of a valve ("90"). */
    size: text("size"),
    /** The MDPE line it sits on (nearest within a few metres when placed). */
    lineId: uuid("line_id").references(() => mdpeLines.id, { onDelete: "set null" }),
    latitude: numeric("latitude", { precision: 10, scale: 6 }),
    longitude: numeric("longitude", { precision: 10, scale: 6 }),
    counts: jsonb("counts").$type<MarkerCounts>().notNull().default({}),
    pcc: numeric("pcc", { precision: 12, scale: 2 }),
    remarks: text("remarks"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({ projectIdx: index("project_markers_project_idx").on(table.projectId, table.date) }),
);

/** Material the client issued (SIV): material key -> quantity. */
export const projectSivs = pgTable(
  "project_sivs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    date: text("date"),
    sivNo: text("siv_no").notNull(),
    quantities: jsonb("quantities").$type<Record<string, number>>().notNull().default({}),
    remarks: text("remarks"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({ projectIdx: index("project_sivs_project_idx").on(table.projectId, table.date) }),
);

/** One payment stage of an SOR item (e.g. 75 % on laying), where its quantity comes from and its opening quantity. */
export type SorBreakup = {
  id: string;
  label: string;
  /** Share of the rate, 0..1. */
  percent: number;
  /** Measure key the current quantity comes from (e.g. "pe32.laying"); blank = typed in the bill. */
  measure?: string;
  /** Cumulative quantity billed before the app's first bill (from the last Excel bill). */
  openingQty?: number;
};

/** An item of the contract's schedule of rates (a heading when it has no break-ups). */
export const clientSorItems = pgTable(
  "client_sor_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    code: text("code").notNull().default(""),
    title: text("title").notNull().default(""),
    description: text("description"),
    unit: text("unit"),
    sorQty: numeric("sor_qty", { precision: 14, scale: 3 }),
    roQty: numeric("ro_qty", { precision: 14, scale: 3 }),
    rate: numeric("rate", { precision: 14, scale: 2 }),
    breakups: jsonb("breakups").$type<SorBreakup[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({ projectIdx: index("client_sor_items_project_idx").on(table.projectId, table.sortOrder) }),
);

/** Changes typed on a bill: break-up id -> current quantity, and the MOP figures that are typed. */
export type RaBillOverrides = {
  currentQty?: Record<string, number>;
  retention?: number;
  retentionRelease?: number;
  extraWork?: number;
  remarks?: string;
  /** The HDD shots billed on this bill, as ticked. Not set (older drafts): the period's shots not billed yet. */
  shotIds?: string[];
};

export type RaBillStatus = "draft" | "submitted";

/** An RA bill raised to the client for a measurement period. */
export const clientRaBills = pgTable(
  "client_ra_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    raNo: text("ra_no").notNull(),
    periodFrom: text("period_from").notNull(),
    periodTo: text("period_to").notNull(),
    invoiceNo: text("invoice_no"),
    invoiceDate: text("invoice_date"),
    status: text("status").$type<RaBillStatus>().notNull().default("draft"),
    overrides: jsonb("overrides").$type<RaBillOverrides>().notNull().default({}),
    /** Frozen bill on submit: every tab's rows, the AOM / AOP lines (with cumulative quantities) and FIM. */
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>(),
    totalExclGst: numeric("total_excl_gst", { precision: 16, scale: 2 }),
    gst: numeric("gst", { precision: 16, scale: 2 }),
    totalInclGst: numeric("total_incl_gst", { precision: 16, scale: 2 }),
    netPayable: numeric("net_payable", { precision: 16, scale: 2 }),
    ledgerBillId: uuid("ledger_bill_id").references(() => bills.id, { onDelete: "set null" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({ projectSeqIdx: uniqueIndex("client_ra_bills_project_seq_idx").on(table.projectId, table.sequence) }),
);

export type ClientRaBillRow = typeof clientRaBills.$inferSelect;
export type ClientSorItemRow = typeof clientSorItems.$inferSelect;
