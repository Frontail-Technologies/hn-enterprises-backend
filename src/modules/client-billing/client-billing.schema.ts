import { t } from "elysia";

const qty = t.Number({ minimum: 0, maximum: 100_000_000 });
const text = (max: number) => t.Optional(t.String({ maxLength: max }));
const date = text(30);

export const markerBodySchema = t.Object({
  date,
  location: t.String({ maxLength: 300 }),
  kind: t.Optional(t.Union(["valve", "note", "chamber600", "chamber1000", "routeMarker", "poleMarker", "marker"].map((value) => t.Literal(value)))),
  size: t.Optional(t.Union([t.String({ maxLength: 20 }), t.Null()])),
  lineId: t.Optional(t.Union([t.String({ format: "uuid" }), t.Null()])),
  latitude: t.Optional(t.Union([t.Number({ minimum: -90, maximum: 90 }), t.Null()])),
  longitude: t.Optional(t.Union([t.Number({ minimum: -180, maximum: 180 }), t.Null()])),
  counts: t.Optional(t.Record(t.String({ maxLength: 40 }), qty)),
  pcc: t.Optional(t.Union([qty, t.Null()])),
  remarks: text(500),
});

export const sivBodySchema = t.Object({
  date,
  sivNo: t.String({ minLength: 1, maxLength: 120 }),
  quantities: t.Optional(t.Record(t.String({ maxLength: 40 }), qty)),
  remarks: text(500),
});

const breakupSchema = t.Object({
  id: t.String({ minLength: 1, maxLength: 60 }),
  label: t.String({ maxLength: 600 }),
  percent: t.Number({ minimum: 0, maximum: 1 }),
  measure: text(60),
  openingQty: t.Optional(t.Number()),
});

const sorItemSchema = t.Object({
  code: t.String({ maxLength: 30 }),
  title: t.String({ maxLength: 8000 }),
  description: text(40000),
  unit: text(30),
  sorQty: t.Optional(t.Union([t.Number(), t.Null()])),
  roQty: t.Optional(t.Union([t.Number(), t.Null()])),
  rate: t.Optional(t.Union([t.Number(), t.Null()])),
  breakups: t.Optional(t.Array(breakupSchema, { maxItems: 12 })),
});

/** The whole schedule of rates, replaced at once (editor save / import). */
export const sorBodySchema = t.Object({ items: t.Array(sorItemSchema, { maxItems: 1000 }) });

const overridesSchema = t.Object({
  currentQty: t.Optional(t.Record(t.String({ maxLength: 60 }), t.Number())),
  retention: t.Optional(t.Number()),
  retentionRelease: t.Optional(t.Number()),
  extraWork: t.Optional(t.Number()),
  remarks: text(2000),
  shotIds: t.Optional(t.Array(t.String({ format: "uuid" }), { maxItems: 5000 })),
});

export const raBillBodySchema = t.Object({
  sequence: t.Optional(t.Integer({ minimum: 1, maximum: 999 })),
  raNo: t.String({ minLength: 1, maxLength: 120 }),
  periodFrom: t.String({ minLength: 8, maxLength: 30 }),
  periodTo: t.String({ minLength: 8, maxLength: 30 }),
  invoiceNo: text(120),
  invoiceDate: date,
  overrides: t.Optional(overridesSchema),
});

export const raBillPatchSchema = t.Partial(raBillBodySchema);

/** A bill's totals; the deductions (this bill's TDS, GST TDS, retention less release) go to the Payments ledger. */
const totalsSchema = t.Object({
  totalExclGst: t.Number(),
  gst: t.Number(),
  totalInclGst: t.Number(),
  netPayable: t.Number(),
  incomeTaxTds: t.Optional(t.Number()),
  gstTds: t.Optional(t.Number()),
  retention: t.Optional(t.Number()),
});

export const raBillSubmitSchema = t.Object({
  snapshot: t.Record(t.String(), t.Any()),
  totals: totalsSchema,
});

/** The last bill made in Excel, saved as a submitted bill so the app's next bill carries on from it. */
export const openingBillSchema = t.Object({
  sequence: t.Integer({ minimum: 1, maximum: 999 }),
  raNo: t.String({ minLength: 1, maxLength: 120 }),
  periodFrom: t.String({ maxLength: 30 }),
  periodTo: t.String({ maxLength: 30 }),
  invoiceNo: text(120),
  invoiceDate: date,
  snapshot: t.Record(t.String(), t.Any()),
  totals: totalsSchema,
});

export const companyBodySchema = t.Object({
  name: text(200),
  address: text(600),
  pan: text(20),
  gstin: text(20),
  signatory: text(120),
});
