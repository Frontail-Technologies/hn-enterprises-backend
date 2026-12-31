import { relations } from "drizzle-orm";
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
import { plumbers } from "./plumber.schema";
import { projects, projectSites } from "./project.schema";

type SectionCompletionMeta = {
  completedAt?: string | null;
  completedBy?: string | null;
};

type CustomerSurveyPayload = {
  surveyId?: string;
  surveyDate?: string;
  assignedSurveyor?: string;
  submittedBy?: string;
  submissionDate?: string;
  latitude?: number;
  longitude?: number;
  captureAccuracy?: string;
  workableStatus?: string;
  approvalStatus?: string;
  initialMeasurements?: string;
  siteAccessibility?: string;
  meterPlacement?: string;
  pipelineRoute?: string;
  civilWorkRequired?: string;
  obstaclesRemarks?: string;
  notes?: string;
  reason?: string;
  recommendedAction?: string;
  expectedResolutionDate?: string;
  approvalComments?: string;
  revisions?: Record<string, unknown>[];
  photos?: Record<string, unknown>[];
  evidence?: Record<string, unknown>[];
};

export type IsometricDirection = "up" | "down" | "left" | "right" | "front" | "back";
export type IsometricPipeSize = "1/2" | "3/4" | "1";
export type IsometricItem = "valve" | "regulator" | "meter" | "appliance" | "socket" | "union" | "plug" | "clamp" | "nipple" | "fitting" | "gutka" | "rccGuard" | "accessory";

/** One line of the isometric drawing: a pipe run, or an item at the point the pipe has reached. */
export type IsometricStep =
  | { id: string; kind: "pipe"; dir: IsometricDirection; length: number; size: IsometricPipeSize; drawn?: number; nipple?: "2" | "3" | "4" }
  | { id: string; kind: IsometricItem; label?: string; variant?: string }
  /** A branch (tee): the next steps start from the end of step `from` ("" = the start point). */
  | { id: string; kind: "branch"; from: string };

/** The customer's GI isometric drawing, drawn by an admin from these steps. */
export type CustomerIsometricDrawing = {
  steps: IsometricStep[];
  plumber?: string;
  supervisor?: string;
  elbow?: string;
  clamp?: string;
  nipple?: string;
  notes?: string;
  /** What the drawing counts (the desktop works it out), for the stock entries; older drawings have none. */
  materials?: { name: string; qty: number; unit: string }[];
  /** Taken off the reports; kept, to bring back. Saving the drawing shows it again. */
  hidden?: boolean;
  updatedAt?: string;
  updatedByName?: string | null;
};

type CustomerGiMeasurementsPayload = {
  tfToRegulator?: string;
  inlet?: string;
  outlet?: string;
  totalGiPipeHalfInch?: string;
  giPipeThreeQuarterInch?: string;
  giPipeOneInch?: string;
  giPipeOneAndHalfInch?: string;
  giPipeTwoInch?: string;
  giTestingDate?: string;
  giTestTime1?: string;
  giTestPressure1?: string;
  giTestTime2?: string;
  giTestPressure2?: string;
  giTestTime3?: string;
  giTestPressure3?: string;
  giTestTime4?: string;
  giTestPressure4?: string;
  commonRiserLength?: string;
  commonRiserHouses?: string;
  commonRiserPerHouse?: string;
  evidence?: Record<string, unknown>[];
  completion?: SectionCompletionMeta;
  approvalStatus?: string;
  approvalComments?: string;
};

type CustomerValvesRegulatorsPayload = {
  isolationValveHalfInch?: string;
  isolationValveThreeQuarterInch?: string;
  isolationValveOneInch?: string;
  isolationValveOneAndHalfInch?: string;
  isolationValveTwoInch?: string;
  applianceValveHalfInch?: string;
  regulator6BarTo100Mbar?: string;
  regulator6BarTo21Mbar?: string;
  regulator100MbarTo21Mbar?: string;
  warningPlate?: string;
  evidence?: Record<string, unknown>[];
  completion?: SectionCompletionMeta;
};

type CustomerFittingsAccessoriesPayload = {
  /** Stock-master material name -> qty (see customer-fittings.ts); the fixed fields below are the old form. */
  materials?: Record<string, string>;
  clampHalfInch?: string;
  clamp3InchToHalfInch?: string;
  elbowHalfInch?: string;
  mfElbowHalfInch?: string;
  socketHalfInch?: string;
  teeHalfInch?: string;
  nipple2Inch?: string;
  nipple3Inch?: string;
  nipple4Inch?: string;
  reducerElbowThreeQuarterToHalfInch?: string;
  threeQuarterInchTo3Inch?: string;
  unionHalfInch?: string;
  plugHalfInch?: string;
  elbowThreeQuarterInch?: string;
  elbowOneInch?: string;
  teeThreeQuarterInch?: string;
  teeOneInch?: string;
  socketThreeQuarterInch?: string;
  socketOneInch?: string;
  plugThreeQuarterInch?: string;
  plugOneInch?: string;
  clampThreeQuarterInch?: string;
  clampOneInch?: string;
  heightClampHalfBy4Inch?: string;
  heightClampHalfBy6Inch?: string;
  meterAdapterSet?: string;
  unionThreeQuarterInch?: string;
  unionOneInch?: string;
  nippleThreeQuarterBy2Inch?: string;
  nippleThreeQuarterBy3Inch?: string;
  nippleThreeQuarterBy4Inch?: string;
  nippleOneBy2Inch?: string;
  nippleOneBy3Inch?: string;
  nippleOneBy4Inch?: string;
  reducerElbowOneToHalfInch?: string;
  reducerTeeThreeQuarterToOneInch?: string;
  reducerTeeThreeQuarterToHalfInch?: string;
  reducerSocketOneToThreeQuarterInch?: string;
  reducerSocketOneToHalfInch?: string;
  meterClamp?: string;
  nippleThreeQuarterBy6Inch?: string;
  nippleOneBy5Inch?: string;
  nippleOneHalfBy2Inch?: string;
  mfElbowThreeQuarterInch?: string;
  reducerCouplerThreeQuarterToHalfInch?: string;
  redTeeOneByHalfInch?: string;
  redTeeOneByThreeQuarterInch?: string;
  reducerSocketOneHalfToThreeQuarterInch?: string;
  gutkaHalfInch?: string;
  gutkaThreeQuarterInch?: string;
  gutkaOneInch?: string;
  regulatorBushing?: string;
  regulatorAdaptor?: string;
  rccGuard?: string;
  fittingsOneAndHalfInchQuantity?: string;
  fittingsTwoInchQuantity?: string;
  extraGiAbove10Metres?: string;
  evidence?: Record<string, unknown>[];
  completion?: SectionCompletionMeta;
};

type CustomerLmcCivilPayload = {
  fourMetresUnderGc?: string;
  fourMetresAboveGc?: string;
  tfHalfInch?: string;
  tfOneInch?: string;
  pcc?: string;
  rccNalaCrossing?: string;
  paverBlocks?: string;
  malua?: string;
  hardRock?: string;
  /** Who did the GC (blank: the customer's plumber): its pipe and fittings come from their balance. */
  gcPlumberId?: string;
  gcPlumberName?: string;
  gcSupervisorId?: string;
  gcSupervisorName?: string;
  civilRemarks?: string;
  civilEvidence?: Record<string, unknown>[];
  completion?: SectionCompletionMeta;
  approvalStatus?: string;
  approvalComments?: string;
};

type CustomerMdpeFittingsPayload = {
  /** Stock-master material name -> qty (see customer-fittings.ts); the fixed fields below are the old form. */
  materials?: Record<string, string>;
  saddle90To32Mm?: string;
  saddle90Mm?: string;
  saddle63To32Mm?: string;
  saddle32To20Mm?: string;
  tee90Mm?: string;
  tee32Mm?: string;
  tee20Mm?: string;
  reducerCoupler90To63Mm?: string;
  reducerCoupler63To32Mm?: string;
  reducerCoupler32To20Mm?: string;
  coupler90Mm?: string;
  coupler32Mm?: string;
  coupler20Mm?: string;
  endCap90Mm?: string;
  completion?: SectionCompletionMeta;
};

type CustomerCommissioningConversionPayload = {
  meterNo?: string;
  installationDate?: string;
  commissioningDate?: string;
  conversionDate?: string;
  regulatorPressure?: string;
  regulatorNo?: string;
  meterType?: string;
  meterReading?: string;
  nonConversionRemark?: string;
  rfcVisitDate?: string;
  checkLeakTest?: string;
  checkMeterFixed?: string;
  checkApplianceHose?: string;
  checkFlame?: string;
  checkBriefed?: string;
  checkEmergencyNo?: string;
  checkWarningPlate?: string;
  evidence?: Record<string, unknown>[];
  approvalStatus?: string;
  approvalComments?: string;
};

export type CustomerProgressMilestonesPayload = {
  gc?: SectionCompletionMeta;
  valveChamber?: SectionCompletionMeta;
  preCommissioning?: SectionCompletionMeta;
  poleMarker?: SectionCompletionMeta;
  routeMarker?: SectionCompletionMeta;
  connection?: SectionCompletionMeta;
  siteExpenses?: SectionCompletionMeta;
};

type CustomerBillingCompletionPayload = {
  paymentStatus?: string;
  paymentMode?: string;
  initialAmount?: string;
  jmrDone?: boolean;
  jmrSubmittedInPbg?: boolean;
  giBillDone?: boolean;
  gcBillDone?: boolean;
  conversionBillDone?: boolean;
  jobCardDone?: string;
  remark?: string;
  evidence?: Record<string, unknown>[];
};

export const customerStatusEnum = pgEnum("customer_status", [
  "draft",
  "pending",
  "active",
  "inactive",
  "on_hold",
  "completed",
  "archived",
]);

export const customerDocumentStatusEnum = pgEnum("customer_document_status", [
  "draft",
  "submitted",
  "in_review",
  "approved",
  "sent_back",
  "rejected",
  "completed",
]);

export const lmcPipeSizeEnum = pgEnum("lmc_pipe_size", [
  "20_mm",
  "32_mm",
  "63_mm",
  "90_mm",
  "125_mm",
  "other",
]);

export const lmcPipeStatusEnum = pgEnum("lmc_pipe_status", [
  "not_started",
  "in_progress",
  "laying_completed",
  "testing_pending",
  "testing_completed",
  "purging_completed",
  "not_required",
  "on_hold",
  "testing_failed",
]);

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    siteId: uuid("site_id").references(() => projectSites.id, { onDelete: "restrict" }),
    trBpNumber: text("tr_bp_number").notNull(),
    normalizedTrBpNumber: text("normalized_tr_bp_number").notNull(),
    mobileNumber: text("mobile_number"),
    customerName: text("customer_name").notNull(),
    normalizedCustomerName: text("normalized_customer_name").notNull(),
    fullAddress: text("full_address"),
    city: text("city"),
    connectionType: text("connection_type"),
    houseType: text("house_type"),
    scheme: text("scheme"),
    plumberName: text("plumber_name"),
    plumberId: uuid("plumber_id").references(() => plumbers.id, { onDelete: "set null" }),
    giReportNumber: text("gi_report_number"),
    gcReportNumber: text("gc_report_number"),
    conversionReportNumber: text("conversion_report_number"),
    status: customerStatusEnum("status").notNull().default("active"),
    survey: jsonb("survey").$type<CustomerSurveyPayload>(),
    giMeasurements: jsonb("gi_measurements").$type<CustomerGiMeasurementsPayload>(),
    isometricDrawing: jsonb("isometric_drawing").$type<CustomerIsometricDrawing>(),
    valvesRegulators: jsonb("valves_regulators").$type<CustomerValvesRegulatorsPayload>(),
    fittingsAccessories: jsonb("fittings_accessories").$type<CustomerFittingsAccessoriesPayload>(),
    lmcPipelineWork: jsonb("lmc_pipeline_work").$type<CustomerLmcCivilPayload>(),
    mdpeFittings: jsonb("mdpe_fittings").$type<CustomerMdpeFittingsPayload>(),
    commissioningConversion:
      jsonb("commissioning_conversion").$type<CustomerCommissioningConversionPayload>(),
    billingCompletion: jsonb("billing_completion").$type<CustomerBillingCompletionPayload>(),
    progressMilestones: jsonb("progress_milestones").$type<CustomerProgressMilestonesPayload>(),
    customFields: jsonb("custom_fields").$type<Record<string, unknown>>(),
    importedFields: jsonb("imported_fields").$type<Record<string, unknown>>(),
    /** Admin lock: nobody edits the customer unless they open it with the lock's PIN (record_locks). */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedByName: text("locked_by_name"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    normalizedTrBpIdx: uniqueIndex("customers_normalized_tr_bp_idx").on(
      table.normalizedTrBpNumber,
    ),
    projectIdx: index("customers_project_idx").on(table.projectId),
    siteIdx: index("customers_site_idx").on(table.siteId),
    mobileIdx: index("customers_mobile_idx").on(table.mobileNumber),
    nameIdx: index("customers_name_idx").on(table.normalizedCustomerName),
    plumberIdx: index("customers_plumber_idx").on(table.plumberId),
    createdAtIdx: index("customers_created_at_idx").on(table.createdAt),
  }),
);

export const customerLmcPipeRecords = pgTable(
  "customer_lmc_pipe_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    pipeSize: lmcPipeSizeEnum("pipe_size").notNull(),
    lengthMetres: numeric("length_metres", { precision: 12, scale: 3 }),
    layingDate: timestamp("laying_date", { withTimezone: true }),
    testingDate: timestamp("testing_date", { withTimezone: true }),
    purgingDate: timestamp("purging_date", { withTimezone: true }),
    layingStatus: lmcPipeStatusEnum("laying_status").notNull().default("not_started"),
    testingStatus: lmcPipeStatusEnum("testing_status").notNull().default("not_started"),
    purgingStatus: lmcPipeStatusEnum("purging_status").notNull().default("not_started"),
    jointFittingDetails: text("joint_fitting_details"),
    remarks: text("remarks"),
    evidence: jsonb("evidence").$type<Record<string, unknown>[]>(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    customerIdx: index("customer_lmc_pipe_records_customer_idx").on(table.customerId),
    customerPipeSizeIdx: uniqueIndex("customer_lmc_pipe_records_customer_pipe_size_idx").on(
      table.customerId,
      table.pipeSize,
    ),
    pipeSizeIdx: index("customer_lmc_pipe_records_pipe_size_idx").on(table.pipeSize),
  }),
);

export const customerNotes = pgTable(
  "customer_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    /** Immutable snapshot, populated at write time - survives a hard-deleted author so historical notes stay attributable. */
    authorName: text("author_name"),
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    customerIdx: index("customer_notes_customer_idx").on(table.customerId),
  }),
);

export const customerDocuments = pgTable(
  "customer_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    siteId: uuid("site_id").references(() => projectSites.id, { onDelete: "restrict" }),
    documentType: text("document_type").notNull(),
    category: text("category"),
    referenceNumber: text("reference_number"),
    issueDate: timestamp("issue_date", { withTimezone: true }),
    expiryDate: timestamp("expiry_date", { withTimezone: true }),
    amount: numeric("amount", { precision: 14, scale: 2 }),
    fileUrl: text("file_url").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type"),
    status: customerDocumentStatusEnum("status").notNull().default("submitted"),
    remarks: text("remarks"),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    /** Immutable snapshot, populated at write time - survives a hard-deleted uploader so historical documents stay attributable. */
    uploadedByName: text("uploaded_by_name"),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    customerIdx: index("customer_documents_customer_idx").on(table.customerId),
    projectIdx: index("customer_documents_project_idx").on(table.projectId),
    typeIdx: index("customer_documents_type_idx").on(table.documentType),
  }),
);

export const customersRelations = relations(customers, ({ one, many }) => ({
  project: one(projects, {
    fields: [customers.projectId],
    references: [projects.id],
  }),
  site: one(projectSites, {
    fields: [customers.siteId],
    references: [projectSites.id],
  }),
  plumber: one(plumbers, {
    fields: [customers.plumberId],
    references: [plumbers.id],
  }),
  documents: many(customerDocuments),
  lmcPipeRecords: many(customerLmcPipeRecords),
  notes: many(customerNotes),
}));

export const customerNotesRelations = relations(customerNotes, ({ one }) => ({
  customer: one(customers, {
    fields: [customerNotes.customerId],
    references: [customers.id],
  }),
  author: one(users, {
    fields: [customerNotes.authorId],
    references: [users.id],
  }),
}));

export const customerLmcPipeRecordsRelations = relations(customerLmcPipeRecords, ({ one }) => ({
  customer: one(customers, {
    fields: [customerLmcPipeRecords.customerId],
    references: [customers.id],
  }),
}));

export const customerDocumentsRelations = relations(customerDocuments, ({ one }) => ({
  customer: one(customers, {
    fields: [customerDocuments.customerId],
    references: [customers.id],
  }),
  project: one(projects, {
    fields: [customerDocuments.projectId],
    references: [projects.id],
  }),
  site: one(projectSites, {
    fields: [customerDocuments.siteId],
    references: [projectSites.id],
  }),
}));
