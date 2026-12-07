import { index, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.schema";
import { projects } from "./project.schema";

/** MDPE pipe sizes laid on the road (mm). */
export type MdpePipeSize = "20" | "32" | "63" | "90" | "125";

/** One drill rod of an HDD shot: where the rod ended (distance along the bore), its angle and depth. */
export type HddRod = { no: number; distance: number; angle: string; depth: number };

/** Bore parameters typed for the sheet (strings: printed as typed, blank = not given). */
export type HddShotParams = {
  /** HDD length as written on the drill sheet (blank: where the last rod ends). */
  drillingLength?: string;
  maxDepth?: string;
  entryLeg?: string;
  exitLeg?: string;
  entryCurveLength?: string;
  middleLength?: string;
  exitCurveLength?: string;
  entryAngle?: string;
  exitAngle?: string;
  entryPitDepth?: string;
  exitPitDepth?: string;
  radiusOfCurvature?: string;
  horizontalLength?: string;
  curvedLength?: string;
  rigCapacity?: string;
  testPressure?: string;
  reamingHole?: string;
  carrierPipe?: string;
};

export type HddLandmarkKind = "house" | "shop" | "wall" | "pole" | "drain" | "tree" | "culvert" | "gate" | "plot" | "worship" | "petrol" | "hospital" | "other";

/** Something beside the road on the plan view, placed by its distance from the entry pit. */
export type HddLandmark = { id: string; label: string; kind: HddLandmarkKind; side: "above" | "below"; atMetres: number };

export type HddShotPlan = {
  roadName?: string;
  roadKind?: "rcc" | "paver" | "bitumen" | "earth" | "highway";
  landmarks: HddLandmark[];
  /** Road bends: at `atMetres` the road is `offsetMetres` to the side (+ = up on the sheet). */
  bends?: { id: string; atMetres: number; offsetMetres: number }[];
};

export type HddShotSheet = {
  title?: string;
  drawingNo?: string;
  rev?: string;
  sheetNo?: string;
  scale?: string;
  notes?: string[];
  stage?: "proposed" | "as_built";
  crossing?: "parallel" | "across";
  profileScale?: "1" | "2" | "5" | "10" | "fit";
};

/** A road / section of the MDPE network: HDD shots and (later) the as-built drawing hang off it. */
export const mdpeLines = pgTable(
  "mdpe_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    location: text("location"),
    area: text("area"),
    pipeSize: text("pipe_size").$type<MdpePipeSize>(),
    totalLengthMetres: numeric("total_length_metres", { precision: 12, scale: 2 }),
    hddLengthMetres: numeric("hdd_length_metres", { precision: 12, scale: 2 }),
    poNumber: text("po_number"),
    poDate: text("po_date"),
    status: text("status").notNull().default("in_progress"),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("mdpe_lines_project_idx").on(table.projectId, table.createdAt),
  }),
);

/** One HDD shot (bore) of a line: its rods, bore parameters and what the bore plan sheet shows. */
export const hddShots = pgTable(
  "hdd_shots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lineId: uuid("line_id")
      .notNull()
      .references(() => mdpeLines.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    shotNo: text("shot_no").notNull(),
    date: text("date"),
    pipeSize: text("pipe_size").$type<MdpePipeSize>(),
    chainageFrom: text("chainage_from"),
    chainageTo: text("chainage_to"),
    entryLat: numeric("entry_lat", { precision: 10, scale: 6 }),
    entryLng: numeric("entry_lng", { precision: 10, scale: 6 }),
    exitLat: numeric("exit_lat", { precision: 10, scale: 6 }),
    exitLng: numeric("exit_lng", { precision: 10, scale: 6 }),
    rodLengthMetres: numeric("rod_length_metres", { precision: 6, scale: 2 }).notNull().default("3"),
    rods: jsonb("rods").$type<HddRod[]>().notNull().default([]),
    params: jsonb("params").$type<HddShotParams>().notNull().default({}),
    plan: jsonb("plan").$type<HddShotPlan>().notNull().default({ landmarks: [] }),
    sheet: jsonb("sheet").$type<HddShotSheet>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdByName: text("created_by_name"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedByName: text("updated_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    lineIdx: index("hdd_shots_line_idx").on(table.lineId, table.createdAt),
    projectIdx: index("hdd_shots_project_idx").on(table.projectId),
  }),
);

export type MdpeLineRow = typeof mdpeLines.$inferSelect;
export type HddShotRow = typeof hddShots.$inferSelect;
