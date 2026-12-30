import { t } from "elysia";
import { customerDocumentStatusEnum, customerStatusEnum, lmcPipeSizeEnum, lmcPipeStatusEnum } from "@db/schema";

const customerStatusSchema = t.Union(customerStatusEnum.enumValues.map((value) => t.Literal(value)));
const customerDocumentStatusSchema = t.Union(
  customerDocumentStatusEnum.enumValues.map((value) => t.Literal(value)),
);
const lmcPipeSizeSchema = t.Union(lmcPipeSizeEnum.enumValues.map((value) => t.Literal(value)));
const lmcPipeStatusSchema = t.Union(lmcPipeStatusEnum.enumValues.map((value) => t.Literal(value)));

export const saveCustomerColumnsBodySchema = t.Object({
  columns: t.Array(t.Object({ key: t.String(), visible: t.Boolean() })),
});

export const customerListQuerySchema = t.Object({
  page: t.Optional(t.String()),
  limit: t.Optional(t.String()),
  search: t.Optional(t.String()),
  status: t.Optional(customerStatusSchema),
  projectId: t.Optional(t.String()),
  siteId: t.Optional(t.String()),
  statKey: t.Optional(t.String()),
  stage: t.Optional(t.String()),
  city: t.Optional(t.String()),
  month: t.Optional(t.String()),
  year: t.Optional(t.String()),
  // Whitelisted sort columns only - never pass arbitrary column names into SQL.
  sortBy: t.Optional(t.Union([t.Literal("customerName"), t.Literal("trBpNumber"), t.Literal("mobileNumber"), t.Literal("createdAt")])),
  sortOrder: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
  ids: t.Optional(t.String()),
  columnFilters: t.Optional(t.String()),
  tempIds: t.Optional(t.String()),
});

export const replaceTempIdsBodySchema = t.Object({
  rows: t.Array(t.Object({ tempId: t.String({ maxLength: 120 }), trBpNumber: t.String({ maxLength: 120 }) }), { maxItems: 5000 }),
  apply: t.Boolean(),
});

export const customerFilterOptionsQuerySchema = t.Object({
  column: t.String(),
  search: t.Optional(t.String()),
  status: t.Optional(customerStatusSchema),
  projectId: t.Optional(t.String()),
  siteId: t.Optional(t.String()),
  statKey: t.Optional(t.String()),
  stage: t.Optional(t.String()),
  city: t.Optional(t.String()),
  month: t.Optional(t.String()),
  year: t.Optional(t.String()),
  columnFilters: t.Optional(t.String()),
});

const jsonSection = t.Optional(t.Record(t.String(), t.Unknown()));

const customerJsonSectionsSchema = t.Object({
  survey: jsonSection,
  giMeasurements: jsonSection,
  valvesRegulators: jsonSection,
  fittingsAccessories: jsonSection,
  lmcPipelineWork: jsonSection,
  mdpeFittings: jsonSection,
  commissioningConversion: jsonSection,
  billingCompletion: jsonSection,
  customFields: jsonSection,
});

const createCustomerFieldsSchema = t.Composite([
  t.Object({
    projectId: t.String({ minLength: 1 }),
    siteId: t.Optional(t.String()),
    trBpNumber: t.String({ minLength: 1 }),
    mobileNumber: t.Optional(t.String()),
    customerName: t.String({ minLength: 1 }),
    fullAddress: t.Optional(t.String()),
    city: t.Optional(t.String()),
    connectionType: t.Optional(t.String()),
    houseType: t.Optional(t.String()),
    scheme: t.Optional(t.String()),
    plumberId: t.String({ minLength: 1 }),
    giReportNumber: t.Optional(t.String()),
    gcReportNumber: t.Optional(t.String()),
    conversionReportNumber: t.Optional(t.String()),
    status: t.Optional(customerStatusSchema),
  }),
  customerJsonSectionsSchema,
]);

/** Mobile "Add customer": the basics a supervisor knows at the door. */
export const fieldCustomerBodySchema = t.Object({
  projectId: t.String({ minLength: 1 }),
  /** Empty: a temporary ID (TEMP-APP-...) is given, to be replaced with the real BP / TR later. */
  trBpNumber: t.Optional(t.String({ maxLength: 60 })),
  customerName: t.String({ minLength: 1, maxLength: 200 }),
  mobileNumber: t.Optional(t.String({ maxLength: 20 })),
  fullAddress: t.Optional(t.String({ maxLength: 500 })),
  connectionType: t.Optional(t.String()),
  houseType: t.Optional(t.String()),
  scheme: t.Optional(t.String()),
  plumberId: t.Optional(t.String()),
  latitude: t.Optional(t.Number({ minimum: -90, maximum: 90 })),
  longitude: t.Optional(t.Number({ minimum: -180, maximum: 180 })),
});
export type FieldCustomerBody = typeof fieldCustomerBodySchema.static;

export const createCustomerBodySchema = t.Object({
  ...createCustomerFieldsSchema.properties,
  files: t.Optional(t.Files()),
});

export const updateCustomerBodySchema = t.Object({
  ...t.Partial(createCustomerFieldsSchema).properties,
  files: t.Optional(t.Files()),
});

export const upsertLmcPipeRecordBodySchema = t.Object({
  pipeSize: lmcPipeSizeSchema,
  lengthMetres: t.Optional(t.Union([t.Number(), t.String()])),
  layingDate: t.Optional(t.String()),
  testingDate: t.Optional(t.String()),
  purgingDate: t.Optional(t.String()),
  layingStatus: t.Optional(lmcPipeStatusSchema),
  testingStatus: t.Optional(lmcPipeStatusSchema),
  purgingStatus: t.Optional(lmcPipeStatusSchema),
  jointFittingDetails: t.Optional(t.String()),
  remarks: t.Optional(t.String()),
  evidence: t.Optional(t.Array(t.Record(t.String(), t.Unknown()))),
  files: t.Optional(t.Files()),
});

export const createCustomerWithPipeRecordsBodySchema = t.Object({
  ...createCustomerBodySchema.properties,
  pipeRecords: t.Optional(t.Array(upsertLmcPipeRecordBodySchema)),
});

export const updateCustomerWithPipeRecordsBodySchema = t.Object({
  ...updateCustomerBodySchema.properties,
  pipeRecords: t.Optional(t.Array(upsertLmcPipeRecordBodySchema)),
});

export const setSectionCompletionBodySchema = t.Object({
  completed: t.Boolean(),
});

const isometricText = t.Optional(t.String({ maxLength: 200 }));

export const saveIsometricDrawingBodySchema = t.Object({
  steps: t.Array(
    t.Union([
      t.Object({
        id: t.String({ maxLength: 64 }),
        kind: t.Literal("pipe"),
        dir: t.Union(["up", "down", "left", "right", "front", "back"].map((value) => t.Literal(value))),
        length: t.Number({ minimum: 0, maximum: 1000 }),
        size: t.Union(["1/2", "3/4", "1"].map((value) => t.Literal(value))),
        // How long it is drawn (grid units, not to scale) and whether it is a GI nipple (inches).
        drawn: t.Optional(t.Number({ minimum: 0, maximum: 100 })),
        nipple: t.Optional(t.Union(["2", "3", "4"].map((value) => t.Literal(value)))),
      }),
      t.Object({
        id: t.String({ maxLength: 64 }),
        kind: t.Union(
          ["valve", "regulator", "meter", "appliance", "socket", "union", "plug", "clamp", "nipple", "fitting", "gutka", "rccGuard", "accessory"].map((value) => t.Literal(value)),
        ),
        label: isometricText,
        // The material's catalogue code (older drawings: regulator type, clamp kind, nipple length).
        variant: t.Optional(t.String({ maxLength: 40 })),
      }),
      // A branch (tee): the next steps start from the end of step `from` ("" = the start point).
      t.Object({
        id: t.String({ maxLength: 64 }),
        kind: t.Literal("branch"),
        from: t.String({ maxLength: 64 }),
      }),
    ]),
    { maxItems: 200 },
  ),
  plumber: isometricText,
  supervisor: isometricText,
  elbow: isometricText,
  clamp: isometricText,
  nipple: isometricText,
  notes: t.Optional(t.String({ maxLength: 1000 })),
  materials: t.Optional(
    t.Array(t.Object({ name: t.String({ minLength: 1, maxLength: 200 }), qty: t.Number({ minimum: 0, maximum: 100000 }), unit: t.String({ maxLength: 20 }) }), { maxItems: 200 }),
  ),
  // false: don't enter the material in stock on this save (the desktop asks first, then uses the stock button).
  stock: t.Optional(t.Boolean()),
});

export const createCustomerNoteBodySchema = t.Object({
  note: t.String({ minLength: 1 }),
});

export const createCustomerDocumentBodySchema = t.Object({
  documentType: t.String({ minLength: 1 }),
  category: t.Optional(t.String()),
  referenceNumber: t.Optional(t.String()),
  issueDate: t.Optional(t.String()),
  expiryDate: t.Optional(t.String()),
  amount: t.Optional(t.Numeric()),
  fileUrl: t.Optional(t.String({ minLength: 1 })),
  fileName: t.Optional(t.String({ minLength: 1 })),
  mimeType: t.Optional(t.String()),
  file: t.Optional(t.File()),
  status: t.Optional(customerDocumentStatusSchema),
  remarks: t.Optional(t.String()),
});
