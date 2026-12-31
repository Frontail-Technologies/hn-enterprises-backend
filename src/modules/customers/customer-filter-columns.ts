import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { customers } from "@db/schema";
import { LEGACY_FITTING_NAMES, LEGACY_MDPE_NAMES } from "./customer-fittings";
import { CUSTOMER_COLUMN_CATALOG, type CustomerColumnType } from "./customer-columns.catalog";

/**
 * Customer list filters (the Filters panel and the column-header filters): which
 * master-sheet columns can be filtered on the server, and how.
 *
 * Every column that is stored (a customers column, a scalar inside a JSON section, or a
 * LMC pipe record) is filterable; values the grid computes on the fly (KYC, completion
 * audit, created-by name) and the project/status columns (own filters) are not.
 *
 * A filter is a list of strings. Plain values match exactly (text, numbers as text,
 * "true"/"false" for yes/no columns). Tokens:
 *   "__empty" / "__filled"         - blank or not
 *   "__from:YYYY-MM-DD" / "__to:…"  - date range (dates only)
 */

const FIELD = (column: string, field: string) => sql.raw(`(customers.${column}->>'${field}')`);
/** A fitting: from the materials list (by its stock name), else the old fixed field. */
const FITTING = (column: string, name: string, field: string) =>
  sql.raw(`coalesce(customers.${column}->'materials'->>'${name.replace(/'/g, "''")}', customers.${column}->>'${field}')`);
/** Sections whose materials are a list now, and the stock name each old field reads as. */
const LIST_SECTIONS: Record<string, Record<string, string>> = { fittings_accessories: LEGACY_FITTING_NAMES, mdpe_fittings: LEGACY_MDPE_NAMES };
const PIPE = (size: string, column: string) =>
  sql.raw(
    `(SELECT ${column}::text FROM customer_lmc_pipe_records p WHERE p.customer_id = customers.id AND p.pipe_size = '${size}' LIMIT 1)`,
  );

/** JSON section column -> catalog key -> field inside the section (same name unless given). */
const SECTION_FIELDS: Record<string, Record<string, string>> = {
  billing_completion: {
    jobCardDone: "jobCardDone",
    paymentStatus: "paymentStatus",
    paymentMode: "paymentMode",
    initialAmount: "initialAmount",
    jmrDone: "jmrDone",
    jmrSubmittedInPbg: "jmrSubmittedInPbg",
    giBillDone: "giBillDone",
    gcBillDone: "gcBillDone",
    conversionBillDone: "conversionBillDone",
    billingRemark: "remark",
  },
  commissioning_conversion: {
    meterNo: "meterNo",
    installationDate: "installationDate",
    commissioningDate: "commissioningDate",
    conversionDate: "conversionDate",
    regulatorPressure: "regulatorPressure",
    regulatorNo: "regulatorNo",
    meterType: "meterType",
    meterReading: "meterReading",
    nonConversionRemark: "nonConversionRemark",
    rfcVisitDate: "rfcVisitDate",
    checkLeakTest: "checkLeakTest",
    checkMeterFixed: "checkMeterFixed",
    checkApplianceHose: "checkApplianceHose",
    checkFlame: "checkFlame",
    checkBriefed: "checkBriefed",
    checkEmergencyNo: "checkEmergencyNo",
    checkWarningPlate: "checkWarningPlate",
  },
  gi_measurements: {
    tfToRegulator: "tfToRegulator",
    inlet: "inlet",
    outlet: "outlet",
    totalGiPipeHalfInch: "totalGiPipeHalfInch",
    giPipeThreeQuarterInch: "giPipeThreeQuarterInch",
    giPipeOneInch: "giPipeOneInch",
    giPipeOneAndHalfInch: "giPipeOneAndHalfInch",
    giPipeTwoInch: "giPipeTwoInch",
    giTestingDate: "giTestingDate",
    giTestTime1: "giTestTime1",
    giTestPressure1: "giTestPressure1",
    giTestTime2: "giTestTime2",
    giTestPressure2: "giTestPressure2",
    giTestTime3: "giTestTime3",
    giTestPressure3: "giTestPressure3",
    giTestTime4: "giTestTime4",
    giTestPressure4: "giTestPressure4",
    commonRiserLength: "commonRiserLength",
    commonRiserHouses: "commonRiserHouses",
    commonRiserPerHouse: "commonRiserPerHouse",
    giApprovalStatus: "approvalStatus",
    giApprovalComments: "approvalComments",
  },
  valves_regulators: {
    isolationValveHalfInch: "isolationValveHalfInch",
    isolationValveThreeQuarterInch: "isolationValveThreeQuarterInch",
    isolationValveOneInch: "isolationValveOneInch",
    isolationValveOneAndHalfInch: "isolationValveOneAndHalfInch",
    isolationValveTwoInch: "isolationValveTwoInch",
    applianceValveHalfInch: "applianceValveHalfInch",
    regulator6BarTo100Mbar: "regulator6BarTo100Mbar",
    regulator6BarTo21Mbar: "regulator6BarTo21Mbar",
    regulator100MbarTo21Mbar: "regulator100MbarTo21Mbar",
    warningPlate: "warningPlate",
  },
  fittings_accessories: {
    clampHalfInch: "clampHalfInch",
    clamp3InchToHalfInch: "clamp3InchToHalfInch",
    elbowHalfInch: "elbowHalfInch",
    mfElbowHalfInch: "mfElbowHalfInch",
    socketHalfInch: "socketHalfInch",
    teeHalfInch: "teeHalfInch",
    nipple2Inch: "nipple2Inch",
    nipple3Inch: "nipple3Inch",
    nipple4Inch: "nipple4Inch",
    reducerElbowThreeQuarterToHalfInch: "reducerElbowThreeQuarterToHalfInch",
    threeQuarterInchTo3Inch: "threeQuarterInchTo3Inch",
    unionHalfInch: "unionHalfInch",
    plugHalfInch: "plugHalfInch",
    elbowThreeQuarterInch: "elbowThreeQuarterInch",
    elbowOneInch: "elbowOneInch",
    teeThreeQuarterInch: "teeThreeQuarterInch",
    teeOneInch: "teeOneInch",
    socketThreeQuarterInch: "socketThreeQuarterInch",
    socketOneInch: "socketOneInch",
    plugThreeQuarterInch: "plugThreeQuarterInch",
    plugOneInch: "plugOneInch",
    clampThreeQuarterInch: "clampThreeQuarterInch",
    clampOneInch: "clampOneInch",
    heightClampHalfBy4Inch: "heightClampHalfBy4Inch",
    heightClampHalfBy6Inch: "heightClampHalfBy6Inch",
    meterAdapterSet: "meterAdapterSet",
    unionThreeQuarterInch: "unionThreeQuarterInch",
    unionOneInch: "unionOneInch",
    nippleThreeQuarterBy2Inch: "nippleThreeQuarterBy2Inch",
    nippleThreeQuarterBy3Inch: "nippleThreeQuarterBy3Inch",
    nippleThreeQuarterBy4Inch: "nippleThreeQuarterBy4Inch",
    nippleOneBy2Inch: "nippleOneBy2Inch",
    nippleOneBy3Inch: "nippleOneBy3Inch",
    nippleOneBy4Inch: "nippleOneBy4Inch",
    reducerElbowOneToHalfInch: "reducerElbowOneToHalfInch",
    reducerTeeThreeQuarterToOneInch: "reducerTeeThreeQuarterToOneInch",
    reducerTeeThreeQuarterToHalfInch: "reducerTeeThreeQuarterToHalfInch",
    reducerSocketOneToThreeQuarterInch: "reducerSocketOneToThreeQuarterInch",
    reducerSocketOneToHalfInch: "reducerSocketOneToHalfInch",
    meterClamp: "meterClamp",
    nippleThreeQuarterBy6Inch: "nippleThreeQuarterBy6Inch",
    nippleOneBy5Inch: "nippleOneBy5Inch",
    nippleOneHalfBy2Inch: "nippleOneHalfBy2Inch",
    mfElbowThreeQuarterInch: "mfElbowThreeQuarterInch",
    reducerCouplerThreeQuarterToHalfInch: "reducerCouplerThreeQuarterToHalfInch",
    redTeeOneByHalfInch: "redTeeOneByHalfInch",
    redTeeOneByThreeQuarterInch: "redTeeOneByThreeQuarterInch",
    reducerSocketOneHalfToThreeQuarterInch: "reducerSocketOneHalfToThreeQuarterInch",
    gutkaHalfInch: "gutkaHalfInch",
    gutkaThreeQuarterInch: "gutkaThreeQuarterInch",
    gutkaOneInch: "gutkaOneInch",
    regulatorBushing: "regulatorBushing",
    regulatorAdaptor: "regulatorAdaptor",
    rccGuard: "rccGuard",
    fittingsOneAndHalfInchQuantity: "fittingsOneAndHalfInchQuantity",
    fittingsTwoInchQuantity: "fittingsTwoInchQuantity",
    extraGiAbove10Metres: "extraGiAbove10Metres",
  },
  lmc_pipeline_work: {
    fourMetresUnderGc: "fourMetresUnderGc",
    fourMetresAboveGc: "fourMetresAboveGc",
    tfHalfInch: "tfHalfInch",
    tfOneInch: "tfOneInch",
    lmcApprovalStatus: "approvalStatus",
    lmcApprovalComments: "approvalComments",
    pcc: "pcc",
    rccNalaCrossing: "rccNalaCrossing",
    paverBlocks: "paverBlocks",
    malua: "malua",
    hardRock: "hardRock",
    civilRemarks: "civilRemarks",
    gcPlumberName: "gcPlumberName",
    gcSupervisorName: "gcSupervisorName",
  },
  mdpe_fittings: {
    saddle90To32Mm: "saddle90To32Mm",
    saddle90Mm: "saddle90Mm",
    saddle63To32Mm: "saddle63To32Mm",
    saddle32To20Mm: "saddle32To20Mm",
    tee90Mm: "tee90Mm",
    tee32Mm: "tee32Mm",
    tee20Mm: "tee20Mm",
    reducerCoupler90To63Mm: "reducerCoupler90To63Mm",
    reducerCoupler63To32Mm: "reducerCoupler63To32Mm",
    reducerCoupler32To20Mm: "reducerCoupler32To20Mm",
    coupler90Mm: "coupler90Mm",
    coupler32Mm: "coupler32Mm",
    coupler20Mm: "coupler20Mm",
    endCap90Mm: "endCap90Mm",
  },
  survey: {
    surveyId: "surveyId",
    surveyDate: "surveyDate",
    assignedSurveyor: "assignedSurveyor",
    submittedBy: "submittedBy",
    submissionDate: "submissionDate",
    captureAccuracy: "captureAccuracy",
    workableStatus: "workableStatus",
    surveyApprovalStatus: "approvalStatus",
    initialMeasurements: "initialMeasurements",
    siteAccessibility: "siteAccessibility",
    meterPlacement: "meterPlacement",
    pipelineRoute: "pipelineRoute",
    civilWorkRequired: "civilWorkRequired",
    obstaclesRemarks: "obstaclesRemarks",
    surveyNotes: "notes",
    surveyReason: "reason",
    surveyRecommendedAction: "recommendedAction",
    surveyExpectedResolutionDate: "expectedResolutionDate",
    surveyApprovalComments: "approvalComments",
  },
};

const PIPE_COLUMNS: Record<string, SQL> = {
  pipe20Length: PIPE("20_mm", "length_metres"),
  pipe20LayingDate: PIPE("20_mm", "laying_date"),
  pipe20TestingDate: PIPE("20_mm", "testing_date"),
  pipe20PurgingDate: PIPE("20_mm", "purging_date"),
  pipe32Length: PIPE("32_mm", "length_metres"),
  pipe63Length: PIPE("63_mm", "length_metres"),
  pipe90Length: PIPE("90_mm", "length_metres"),
  pipe125Length: PIPE("125_mm", "length_metres"),
};

export const CUSTOMER_FILTER_COLUMNS: Record<string, SQLWrapper> = {
  customerName: customers.customerName,
  trBpNo: customers.trBpNumber,
  mobileNo: customers.mobileNumber,
  fullAddress: customers.fullAddress,
  city: customers.city,
  connectionType: customers.connectionType,
  houseType: customers.houseType,
  scheme: customers.scheme,
  plumberName: customers.plumberName,
  reportNoGi: customers.giReportNumber,
  reportNoGc: customers.gcReportNumber,
  reportNoConversion: customers.conversionReportNumber,
  createdAt: sql.raw("(customers.created_at::text)"),
  updatedAt: sql.raw("(customers.updated_at::text)"),
  ...Object.fromEntries(
    Object.entries(SECTION_FIELDS).flatMap(([column, fields]) =>
      Object.entries(fields).map(([key, field]) => [key, LIST_SECTIONS[column]?.[field] ? FITTING(column, LIST_SECTIONS[column][field], field) : FIELD(column, field)]),
    ),
  ),
  ...PIPE_COLUMNS,
};

export type CustomerFilterColumnKey = string;

const TYPE_BY_KEY = new Map<string, CustomerColumnType>(CUSTOMER_COLUMN_CATALOG.map((entry) => [entry.key, entry.type]));

export function isCustomerFilterColumnKey(key: string): key is CustomerFilterColumnKey {
  return Object.prototype.hasOwnProperty.call(CUSTOMER_FILTER_COLUMNS, key);
}

/** The column as text, for comparing and listing its values. */
function textExpr(key: CustomerFilterColumnKey) {
  return sql`(${CUSTOMER_FILTER_COLUMNS[key]})::text`;
}

const DATE_TOKEN = /^(__from|__to):(\d{4}-\d{2}-\d{2})$/;

/**
 * The condition for one column's filter: any picked value matches (OR), and a date
 * range limits it (AND).
 */
export function customerFilterColumnInArray(key: CustomerFilterColumnKey, values: string[]) {
  const expr = textExpr(key);
  const blank = sql`nullif(btrim(${expr}), '') IS NULL`;
  const anyOf: SQL[] = [];
  const all: SQL[] = [];
  const plain: string[] = [];
  for (const value of values) {
    const date = DATE_TOKEN.exec(value);
    if (value === "__empty") anyOf.push(blank);
    else if (value === "__filled") anyOf.push(sql`NOT (${blank})`);
    else if (date) all.push(date[1] === "__from" ? sql`left(${expr}, 10) >= ${date[2]}` : sql`left(${expr}, 10) <= ${date[2]}`);
    else plain.push(value);
  }
  if (plain.length) {
    anyOf.push(
      TYPE_BY_KEY.get(key) === "bool"
        ? sql`coalesce(${expr}, 'false') in (${sql.join(plain.map((value) => sql`${value}`), sql`, `)})`
        : sql`${expr} in (${sql.join(plain.map((value) => sql`${value}`), sql`, `)})`,
    );
  }
  if (anyOf.length) all.push(sql`(${sql.join(anyOf, sql` OR `)})`);
  return all.length ? sql`(${sql.join(all, sql` AND `)})` : sql`TRUE`;
}

/** Distinct values of a column for its filter list (as text). */
export function customerFilterColumnValue(key: CustomerFilterColumnKey) {
  return sql<string | null>`${textExpr(key)}`;
}
