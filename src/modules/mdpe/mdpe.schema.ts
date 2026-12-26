import { t } from "elysia";

const short = (max = 200) => t.Optional(t.String({ maxLength: max }));
const pipeSize = t.Optional(t.Union(["20", "32", "63", "90", "125", ""].map((value) => t.Literal(value))));
const coordinate = t.Optional(t.Union([t.Number(), t.Null()]));

const latLng = t.Object({ lat: t.Number({ minimum: -90, maximum: 90 }), lng: t.Number({ minimum: -180, maximum: 180 }) });
/** The road between the pits from the map (HDD sheet's "Road Layout (Map)" page); never used for lengths or billing. */
const routeSchema = t.Object({
  points: t.Array(latLng, { maxItems: 5000 }),
  junctions: t.Array(t.Object({ lat: t.Number(), lng: t.Number(), bearing: t.Number(), side: t.Union([t.Literal("left"), t.Literal("right")]) }), { maxItems: 500 }),
  length: t.Number({ minimum: 0, maximum: 1_000_000 }),
  bends: t.Array(t.Object({ no: t.Number(), chainage: t.Number(), angle: t.Number(), side: t.Union([t.Literal("left"), t.Literal("right")]) }), { maxItems: 500 }),
  /** map: fetched for the shot; line: a piece of its line's road; manual: drawn. */
  source: t.Union([t.Literal("map"), t.Literal("manual"), t.Literal("line")]),
  /** The line road's via points (the road goes through them). */
  via: t.Optional(t.Array(latLng, { maxItems: 8 })),
  entry: latLng,
  exit: latLng,
});

/** The line's own GPS: start / end (and via points) and the road between them, for laying shots along it. */
const lineGpsSchema = t.Object({
  start: t.Optional(latLng),
  end: t.Optional(latLng),
  via: t.Optional(t.Array(latLng, { maxItems: 8 })),
  road: t.Optional(routeSchema),
});

export const lineBodySchema = t.Object({
  name: t.String({ minLength: 1, maxLength: 200 }),
  location: short(),
  area: short(),
  pipeSize,
  totalLengthMetres: t.Optional(t.Union([t.Number({ minimum: 0 }), t.Null()])),
  hddLengthMetres: t.Optional(t.Union([t.Number({ minimum: 0 }), t.Null()])),
  poNumber: short(100),
  poDate: short(20),
  status: t.Optional(t.Union(["in_progress", "completed", "on_hold"].map((value) => t.Literal(value)))),
  notes: short(2000),
  graph: t.Optional(
    t.Object({
      title: short(300),
      drawingNo: short(80),
      rev: short(20),
      sheetNo: short(20),
      scale: short(40),
      linePressure: short(40),
      warningMat250: short(40),
      warningMat1000: short(40),
      hdpe125: short(40),
      hdpe50: short(40),
      sr: short(40),
      paperSize: t.Optional(t.Union([t.Literal("A0"), t.Literal("A1")])),
      agAb: short(20),
      contractNo: short(80),
      subArea: short(80),
      societyMain: short(80),
      revisions: t.Optional(
        t.Array(
          t.Object({
            rev: short(10),
            date: short(20),
            drawnIni: short(20),
            drawnSign: short(40),
            checkedIni: short(20),
            checkedSign: short(40),
            approvedIni: short(20),
            approvedSign: short(40),
            status: short(40),
            subject: short(200),
          }),
          { maxItems: 3 },
        ),
      ),
      notes: t.Optional(t.Array(t.String({ maxLength: 300 }), { maxItems: 12 })),
      route: t.Optional(
        t.Object({
          points: t.Array(t.Tuple([t.Number({ minimum: -90, maximum: 90 }), t.Number({ minimum: -180, maximum: 180 })]), { maxItems: 5000 }),
          source: t.Optional(t.Union([t.Literal("kml"), t.Literal("drawn"), t.Literal("shots")])),
          layer: short(120),
        }),
      ),
      gps: t.Optional(lineGpsSchema),
      pins: t.Optional(
        t.Array(
          t.Object({
            id: t.String({ maxLength: 40 }),
            lat: t.Number({ minimum: -90, maximum: 90 }),
            lng: t.Number({ minimum: -180, maximum: 180 }),
            name: short(200),
            kind: t.Optional(t.Union(["valve", "chamber", "marker", "pit", "other"].map((value) => t.Literal(value)))),
          }),
          { maxItems: 500 },
        ),
      ),
    }),
  ),
});

export const rodSchema = t.Object({
  no: t.Number({ minimum: 0, maximum: 10000 }),
  distance: t.Number({ minimum: 0, maximum: 100000 }),
  angle: t.String({ maxLength: 10 }),
  /** null: no depth read yet (blank, never stored as 0). */
  depth: t.Union([t.Number({ minimum: -100, maximum: 1000 }), t.Null()]),
});

const paramText = t.Optional(t.String({ maxLength: 60 }));
export const paramsSchema = t.Object({
  drillingLength: paramText,
  maxDepth: paramText,
  entryLeg: paramText,
  exitLeg: paramText,
  entryCurveLength: paramText,
  middleLength: paramText,
  exitCurveLength: paramText,
  entryAngle: paramText,
  exitAngle: paramText,
  entryPitDepth: paramText,
  exitPitDepth: paramText,
  radiusOfCurvature: paramText,
  horizontalLength: paramText,
  curvedLength: paramText,
  rigCapacity: paramText,
  testPressure: paramText,
  reamingHole: paramText,
  carrierPipe: paramText,
  machineName: paramText,
  /** How the pipe was laid: drilled (HDD) or open cut (trench, no bore on the depth graph). */
  method: t.Optional(t.Union([t.Literal("hdd"), t.Literal("open_cut")])),
});

export const landmarkSchema = t.Object({
  id: t.String({ maxLength: 40 }),
  label: t.String({ maxLength: 120 }),
  kind: t.Union(["house", "shop", "wall", "pole", "drain", "tree", "culvert", "gate", "plot", "worship", "petrol", "hospital", "road", "other"].map((value) => t.Literal(value))),
  side: t.Union([t.Literal("above"), t.Literal("below")]),
  atMetres: t.Number({ minimum: 0, maximum: 100000 }),
  offsetMetres: t.Optional(t.Number({ minimum: 0, maximum: 1000 })),
  depth: short(20),
});

const STATION_MARKS = ["coupler", "reducer", "tee", "saddle", "elbow", "endcap", "valve", "transition", "ep", "transformer", "hardRock", "roadCrossing", "drain", "stoneMarker", "plateMarker", "poleMarker", "chamber600", "chamber1000"];
export const stationSchema = t.Object({
  id: t.String({ maxLength: 40 }),
  atMetres: t.Number({ minimum: 0, maximum: 100000 }),
  centreOffset: short(20),
  depth: short(20),
  propertyOffset: short(20),
  label: short(120),
  mark: t.Optional(t.Union(STATION_MARKS.map((value) => t.Literal(value)))),
  markSize: short(20),
  materialId: t.Optional(t.String({ maxLength: 40 })),
});



export const planSchema = t.Object({
  roadName: short(120),
  roadKind: t.Optional(t.Union(["rcc", "paver", "bitumen", "earth", "highway"].map((value) => t.Literal(value)))),
  landmarks: t.Array(landmarkSchema, { maxItems: 200 }),
  stations: t.Optional(t.Array(stationSchema, { maxItems: 500 })),
  bends: t.Optional(
    t.Array(t.Object({ id: t.String({ maxLength: 40 }), atMetres: t.Number({ minimum: 0, maximum: 100000 }), offsetMetres: t.Number({ minimum: -1000, maximum: 1000 }) }), { maxItems: 50 }),
  ),
  crossAtMetres: t.Optional(t.Number({ minimum: 0, maximum: 100000 })),
  pipeSide: t.Optional(t.Union([t.Literal("left"), t.Literal("right")])),
  /** "shorter": the side with the shorter offsets (shots made since this rule); unset: the old rule. */
  pipeSideRule: t.Optional(t.Literal("shorter")),
  /** Pit GPS filled in from the line (shown "From line, check on site" until someone types their own). */
  gpsFromLine: t.Optional(t.Object({ entry: t.Optional(t.Boolean()), exit: t.Optional(t.Boolean()) })),
  route: t.Optional(routeSchema),
  /** The "Road Layout (Map)" page on the sheet (default on). */
  showRoadPage: t.Optional(t.Boolean()),
});

const quantity = t.Optional(t.Number({ minimum: 0, maximum: 1_000_000 }));
/** The shot's row on the client's LAYING / COMMISSIONING sheets. */
export const layingSchema = t.Object({
  reportNo: t.Optional(t.String({ maxLength: 60 })),
  openCutMetres: quantity,
  coupler: quantity,
  tee: quantity,
  saddle: quantity,
  endcap: quantity,
  pcc: quantity,
  commissioningDate: t.Optional(t.String({ maxLength: 30 })),
});

export const sheetSchema = t.Object({
  format: t.Optional(t.Union([t.Literal("pbg"), t.Literal("bore_plan")])),
  graphLabel: t.Optional(t.Union([t.Literal("ot"), t.Literal("job")])),
  reportNo: short(80),
  title: short(300),
  drawingNo: short(80),
  rev: short(20),
  sheetNo: short(20),
  scale: short(40),
  notes: t.Optional(t.Array(t.String({ maxLength: 300 }), { maxItems: 12 })),
  stage: t.Optional(t.Union([t.Literal("proposed"), t.Literal("as_built")])),
  crossing: t.Optional(t.Union([t.Literal("parallel"), t.Literal("across")])),
  profileScale: t.Optional(t.Union(["1", "2", "5", "10", "fit"].map((value) => t.Literal(value)))),
});

export const shotBodySchema = t.Object({
  shotNo: t.String({ minLength: 1, maxLength: 60 }),
  date: short(20),
  pipeSize,
  chainageFrom: short(40),
  chainageTo: short(40),
  entryLat: coordinate,
  entryLng: coordinate,
  exitLat: coordinate,
  exitLng: coordinate,
  rodLengthMetres: t.Optional(t.Number({ minimum: 0.1, maximum: 100 })),
  rods: t.Optional(t.Array(rodSchema, { maxItems: 2000 })),
  params: t.Optional(paramsSchema),
  plan: t.Optional(planSchema),
  sheet: t.Optional(sheetSchema),
  laying: t.Optional(layingSchema),
});

export const shotPatchSchema = t.Partial(shotBodySchema);
