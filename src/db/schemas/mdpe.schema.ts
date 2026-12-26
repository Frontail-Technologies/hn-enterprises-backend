import { index, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.schema";
import { projects } from "./project.schema";

/** MDPE pipe sizes laid on the road (mm). */
export type MdpePipeSize = "20" | "32" | "63" | "90" | "125";

/** One drill rod of an HDD shot: where the rod ended (distance along the bore), its angle and depth. */
/** `depth` null: no depth read yet (blank, never 0). */
export type HddRod = { no: number; distance: number; angle: string; depth: number | null };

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
  machineName?: string;
  /** How the pipe was laid: drilled (HDD, the default) or open cut (a trench: no bore drawn on the depth graph, billed as open cut). */
  method?: "hdd" | "open_cut";
};

export type HddLandmarkKind = "house" | "shop" | "wall" | "pole" | "drain" | "tree" | "culvert" | "gate" | "plot" | "worship" | "petrol" | "hospital" | "road" | "other";

/** Something beside the road on the plan view, placed by its distance from the entry pit. */
export type HddLandmark = { id: string; label: string; kind: HddLandmarkKind; side: "above" | "below"; atMetres: number; offsetMetres?: number; depth?: string };

/** Something marked at a station on the AS GRAPH (fittings, poles, rock...). */
export type HddStationMark =
  | "coupler"
  | "reducer"
  | "tee"
  | "saddle"
  | "elbow"
  | "endcap"
  | "valve"
  | "transition"
  | "ep"
  | "transformer"
  | "hardRock"
  | "roadCrossing"
  | "drain"
  | "stoneMarker"
  | "plateMarker"
  | "poleMarker"
  | "chamber600"
  | "chamber1000";

/**
 * An as-built measurement along the shot (every ~10 m on site): how far the pipe is from the road's
 * centre line, its depth, how far it is from the property line, what is there, and any mark.
 * Distances are printed as written.
 */
export type HddStation = {
  id: string;
  atMetres: number;
  centreOffset?: string;
  depth?: string;
  propertyOffset?: string;
  label?: string;
  mark?: HddStationMark;
  /** For a fitting: its size ("125", "125x32"). */
  markSize?: string;
  /** The stock material the fitting is (materials.id). */
  materialId?: string;
};

export type HddRoadRoute = {
  points: { lat: number; lng: number }[];
  junctions: { lat: number; lng: number; bearing: number; side: "left" | "right" }[];
  length: number;
  bends: { no: number; chainage: number; angle: number; side: "left" | "right" }[];
  /** map: fetched for the shot; line: a piece of its line's road; manual: drawn. */
  source: "map" | "manual" | "line";
  entry: { lat: number; lng: number };
  exit: { lat: number; lng: number };
  /** The line road's via points. */
  via?: { lat: number; lng: number }[];
};

export type HddShotPlan = {
  roadName?: string;
  roadKind?: "rcc" | "paver" | "bitumen" | "earth" | "highway";
  landmarks: HddLandmark[];
  /** Road bends: at `atMetres` the road is `offsetMetres` to the side (+ = up on the sheet). */
  bends?: { id: string; atMetres: number; offsetMetres: number }[];
  /** As-built stations for the AS GRAPH. */
  stations?: HddStation[];
  /** PBG sheet: the pipe moves from the upper road edge to the lower one here (m). */
  crossAtMetres?: number;
  /** Which edge of the road the pipe runs along (left = above on the sheet); blank = by the offsets. */
  pipeSide?: "left" | "right";
  /** "shorter": pipe on the side with the shorter offsets (new shots); unset: the old rule. */
  pipeSideRule?: "shorter";
  /** Pit GPS filled in from the line's road (true) until someone types their own. */
  gpsFromLine?: { entry?: boolean; exit?: boolean };
  /** The road between the pits from the map (sheet's "Road Layout (Map)" page); never used for lengths or billing. */
  route?: HddRoadRoute;
  /** The "Road Layout (Map)" page on the sheet (default on). */
  showRoadPage?: boolean;
};

/** What the line's AS GRAPH sheet prints besides its shots. */
export type MdpeLineGraph = {
  title?: string;
  drawingNo?: string;
  rev?: string;
  sheetNo?: string;
  scale?: string;
  linePressure?: string;
  warningMat250?: string;
  warningMat1000?: string;
  hdpe125?: string;
  hdpe50?: string;
  /** S.R. (service regulators) count, as typed. */
  sr?: string;
  /** Paper the sheet is printed on (the drawing is the same, scaled). */
  paperSize?: "A0" | "A1";
  agAb?: string;
  contractNo?: string;
  subArea?: string;
  societyMain?: string;
  /** The title block's revision rows (up to 3). */
  revisions?: GraphRevision[];
  notes?: string[];
  /** Network map: where the line runs ([lat, lng] points, as drawn / imported from Google My Maps / from the shots' GPS). */
  route?: { points: [number, number][]; source?: "kml" | "drawn" | "shots"; layer?: string };
  /** Network map: pins on the line (valves, chambers, markers...). */
  pins?: { id: string; lat: number; lng: number; name?: string; kind?: "valve" | "chamber" | "marker" | "pit" | "other" }[];
  /** The line's own GPS (start / end / via) and the road between them; separate from the network map's `route`. */
  gps?: { start?: { lat: number; lng: number }; end?: { lat: number; lng: number }; via?: { lat: number; lng: number }[]; road?: HddRoadRoute };
};

export type GraphRevision = {
  rev?: string;
  date?: string;
  drawnIni?: string;
  drawnSign?: string;
  checkedIni?: string;
  checkedSign?: string;
  approvedIni?: string;
  approvedSign?: string;
  status?: string;
  subject?: string;
};

export type HddShotSheet = {
  format?: "pbg" | "bore_plan";
  /** The AS GRAPH's length line for this job: "O/T- 99.0M" (default) or "JOB LENGTH-96.0". */
  graphLabel?: "ot" | "job";
  reportNo?: string;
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
    /** AS GRAPH sheet details (title block, line pressure, warning mat / HDPE lengths). */
    graph: jsonb("graph").$type<MdpeLineGraph>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("mdpe_lines_project_idx").on(table.projectId, table.createdAt),
  }),
);

/** The shot's row on the client's LAYING / COMMISSIONING sheets. */
export type HddShotLaying = {
  reportNo?: string;
  openCutMetres?: number;
  coupler?: number;
  tee?: number;
  saddle?: number;
  endcap?: number;
  pcc?: number;
  commissioningDate?: string;
};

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
    laying: jsonb("laying").$type<HddShotLaying>().notNull().default({}),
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
