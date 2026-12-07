import { t } from "elysia";

const short = (max = 200) => t.Optional(t.String({ maxLength: max }));
const pipeSize = t.Optional(t.Union(["20", "32", "63", "90", "125", ""].map((value) => t.Literal(value))));
const coordinate = t.Optional(t.Union([t.Number(), t.Null()]));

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
});

export const rodSchema = t.Object({
  no: t.Number({ minimum: 0, maximum: 10000 }),
  distance: t.Number({ minimum: 0, maximum: 100000 }),
  angle: t.String({ maxLength: 10 }),
  depth: t.Number({ minimum: -100, maximum: 1000 }),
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
});

export const landmarkSchema = t.Object({
  id: t.String({ maxLength: 40 }),
  label: t.String({ maxLength: 120 }),
  kind: t.Union(["house", "shop", "wall", "pole", "drain", "tree", "culvert", "gate", "plot", "worship", "petrol", "hospital", "other"].map((value) => t.Literal(value))),
  side: t.Union([t.Literal("above"), t.Literal("below")]),
  atMetres: t.Number({ minimum: 0, maximum: 100000 }),
});

export const planSchema = t.Object({
  roadName: short(120),
  roadKind: t.Optional(t.Union(["rcc", "paver", "bitumen", "earth", "highway"].map((value) => t.Literal(value)))),
  landmarks: t.Array(landmarkSchema, { maxItems: 200 }),
  bends: t.Optional(
    t.Array(t.Object({ id: t.String({ maxLength: 40 }), atMetres: t.Number({ minimum: 0, maximum: 100000 }), offsetMetres: t.Number({ minimum: -1000, maximum: 1000 }) }), { maxItems: 50 }),
  ),
});

export const sheetSchema = t.Object({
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
});

export const shotPatchSchema = t.Partial(shotBodySchema);
