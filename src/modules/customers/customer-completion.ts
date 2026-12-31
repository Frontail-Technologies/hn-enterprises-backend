import { PENDING_SECTION_APPROVAL_SQL } from "./section-review";
import { sql, type SQL } from "drizzle-orm";

export type SectionStatus = "NOT_STARTED" | "IN_PROGRESS" | "DONE";

export type SectionCompletionResult = {
  status: SectionStatus;
  requiredFields: string[];
  missingRequiredFields: string[];
  /** Done from what is filled in (or billed), whether or not it was marked: reopening it changes nothing. */
  byData?: boolean;
};

export type SectionCompletionKey =
  | "survey"
  | "giMeasurements"
  | "valvesRegulators"
  | "fittingsAccessories"
  | "mdpeFittings"
  | "lmc"
  | "commissioning"
  | "gc"
  | "valveChamber"
  | "preCommissioning"
  | "poleMarker"
  | "routeMarker"
  | "connection"
  | "siteExpenses";

export const PROGRESS_MILESTONE_KEYS = [
  "gc",
  "valveChamber",
  "preCommissioning",
  "poleMarker",
  "routeMarker",
  "connection",
  "siteExpenses",
] as const;
export type ProgressMilestoneKey = (typeof PROGRESS_MILESTONE_KEYS)[number];

export type CustomerSectionCompletion = Record<
  SectionCompletionKey,
  SectionCompletionResult
>;

export type SectionCompletionMeta = {
  completedAt?: string | null;
  completedBy?: string | null;
};

type Dict = Record<string, unknown> | null | undefined;

export function hasValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

const SURVEY_REQUIRED = ["surveyDate", "workableStatus"];
const SURVEY_MEANINGFUL = [
  "surveyDate",
  "assignedSurveyor",
  "workableStatus",
  "initialMeasurements",
  "siteAccessibility",
  "meterPlacement",
  "pipelineRoute",
  "civilWorkRequired",
  "obstaclesRemarks",
  "notes",
];

const COMMISSIONING_REQUIRED = [
  "meterNo",
  "installationDate",
  "commissioningDate",
  "conversionDate",
  "meterType",
  "meterReading",
];
const COMMISSIONING_MEANINGFUL = [
  ...COMMISSIONING_REQUIRED,
  "regulatorPressure",
  "regulatorNo",
  "nonConversionRemark",
  "rfcVisitDate",
  "checkLeakTest",
  "checkMeterFixed",
  "checkApplianceHose",
  "checkFlame",
  "checkBriefed",
  "checkEmergencyNo",
  "checkWarningPlate",
];

const GI_MEANINGFUL = [
  "tfToRegulator",
  "inlet",
  "outlet",
  "totalGiPipeHalfInch",
  "giPipeThreeQuarterInch",
  "giPipeOneInch",
  "giPipeOneAndHalfInch",
  "giPipeTwoInch",
  "giTestingDate",
  "giTestTime1",
  "giTestPressure1",
  "giTestTime2",
  "giTestPressure2",
  "giTestTime3",
  "giTestPressure3",
  "giTestTime4",
  "giTestPressure4",
  "commonRiserLength",
  "commonRiserHouses",
  "commonRiserPerHouse",
];
const VALVES_MEANINGFUL = [
  "isolationValveHalfInch",
  "isolationValveThreeQuarterInch",
  "isolationValveOneInch",
  "isolationValveOneAndHalfInch",
  "isolationValveTwoInch",
  "applianceValveHalfInch",
  "regulator6BarTo100Mbar",
  "regulator6BarTo21Mbar",
  "regulator100MbarTo21Mbar",
  "warningPlate",
];
const FITTINGS_MEANINGFUL = [
  "clampHalfInch",
  "clamp3InchToHalfInch",
  "elbowHalfInch",
  "mfElbowHalfInch",
  "socketHalfInch",
  "teeHalfInch",
  "nipple2Inch",
  "nipple3Inch",
  "nipple4Inch",
  "reducerElbowThreeQuarterToHalfInch",
  "threeQuarterInchTo3Inch",
  "unionHalfInch",
  "plugHalfInch",
  "elbowThreeQuarterInch",
  "elbowOneInch",
  "teeThreeQuarterInch",
  "teeOneInch",
  "socketThreeQuarterInch",
  "socketOneInch",
  "plugThreeQuarterInch",
  "plugOneInch",
  "clampThreeQuarterInch",
  "clampOneInch",
  "heightClampHalfBy4Inch",
  "heightClampHalfBy6Inch",
  "meterAdapterSet",
  "unionThreeQuarterInch",
  "unionOneInch",
  "nippleThreeQuarterBy2Inch",
  "nippleThreeQuarterBy3Inch",
  "nippleThreeQuarterBy4Inch",
  "nippleOneBy2Inch",
  "nippleOneBy3Inch",
  "nippleOneBy4Inch",
  "reducerElbowOneToHalfInch",
  "reducerTeeThreeQuarterToOneInch",
  "reducerTeeThreeQuarterToHalfInch",
  "reducerSocketOneToThreeQuarterInch",
  "reducerSocketOneToHalfInch",
  "meterClamp",
  "nippleThreeQuarterBy6Inch",
  "nippleOneBy5Inch",
  "nippleOneHalfBy2Inch",
  "mfElbowThreeQuarterInch",
  "reducerCouplerThreeQuarterToHalfInch",
  "redTeeOneByHalfInch",
  "redTeeOneByThreeQuarterInch",
  "reducerSocketOneHalfToThreeQuarterInch",
  "gutkaHalfInch",
  "gutkaThreeQuarterInch",
  "gutkaOneInch",
  "regulatorBushing",
  "regulatorAdaptor",
  "rccGuard",
  "fittingsOneAndHalfInchQuantity",
  "fittingsTwoInchQuantity",
  "extraGiAbove10Metres",
];
const MDPE_MEANINGFUL = [
  "saddle90To32Mm",
  "saddle90Mm",
  "saddle63To32Mm",
  "saddle32To20Mm",
  "tee90Mm",
  "tee32Mm",
  "tee20Mm",
  "reducerCoupler90To63Mm",
  "reducerCoupler63To32Mm",
  "reducerCoupler32To20Mm",
  "coupler90Mm",
  "coupler32Mm",
  "coupler20Mm",
  "endCap90Mm",
];
const LMC_CIVIL_MEANINGFUL = [
  "fourMetresUnderGc",
  "fourMetresAboveGc",
  "tfHalfInch",
  "tfOneInch",
  "pcc",
  "rccNalaCrossing",
  "paverBlocks",
  "malua",
  "hardRock",
  "civilRemarks",
];

function completedAtOf(section: Dict): unknown {
  const completion = (section ?? {})["completion"] as Dict;
  return completion ? completion["completedAt"] : undefined;
}

export type ResolvedSectionCompletion = {
  completedOn: string | null;
  completedBy: string | null;
};

export function resolveSectionCompletion(
  section: Dict,
  resolveUserName: (id: string | null | undefined) => string | null,
): ResolvedSectionCompletion {
  const completion = (section ?? {})["completion"] as
    | SectionCompletionMeta
    | undefined;
  return {
    completedOn: (completion?.completedAt as string | null | undefined) ?? null,
    completedBy: resolveUserName(completion?.completedBy ?? null),
  };
}

export type CustomerCompletionAudit = {
  giCompletedOn: string | null;
  giCompletedBy: string | null;
  valvesCompletedOn: string | null;
  valvesCompletedBy: string | null;
  fittingsCompletedOn: string | null;
  fittingsCompletedBy: string | null;
  lmcCompletedOn: string | null;
  lmcCompletedBy: string | null;
  mdpeCompletedOn: string | null;
  mdpeCompletedBy: string | null;
  gcCompletedOn: string | null;
  gcCompletedBy: string | null;
  valveChamberCompletedOn: string | null;
  valveChamberCompletedBy: string | null;
  preCommissioningCompletedOn: string | null;
  preCommissioningCompletedBy: string | null;
  poleMarkerCompletedOn: string | null;
  poleMarkerCompletedBy: string | null;
  routeMarkerCompletedOn: string | null;
  routeMarkerCompletedBy: string | null;
  connectionCompletedOn: string | null;
  connectionCompletedBy: string | null;
  siteExpensesCompletedOn: string | null;
  siteExpensesCompletedBy: string | null;
};

export function buildCustomerCompletionAudit(
  customer: {
    giMeasurements?: Dict;
    valvesRegulators?: Dict;
    fittingsAccessories?: Dict;
    lmcPipelineWork?: Dict;
    mdpeFittings?: Dict;
    progressMilestones?: Dict;
  },
  resolveUserName: (id: string | null | undefined) => string | null,
): CustomerCompletionAudit {
  const gi = resolveSectionCompletion(customer.giMeasurements, resolveUserName);
  const valves = resolveSectionCompletion(
    customer.valvesRegulators,
    resolveUserName,
  );
  const fittings = resolveSectionCompletion(
    customer.fittingsAccessories,
    resolveUserName,
  );
  const lmc = resolveSectionCompletion(
    customer.lmcPipelineWork,
    resolveUserName,
  );
  const mdpe = resolveSectionCompletion(customer.mdpeFittings, resolveUserName);
  const milestones = (customer.progressMilestones ?? {}) as Record<
    string,
    SectionCompletionMeta | undefined
  >;
  const resolveMilestone = (meta: SectionCompletionMeta | undefined) => ({
    completedOn: meta?.completedAt ?? null,
    completedBy: resolveUserName(meta?.completedBy ?? null),
  });
  const gc = resolveMilestone(milestones.gc);
  const valveChamber = resolveMilestone(milestones.valveChamber);
  const preCommissioning = resolveMilestone(milestones.preCommissioning);
  const poleMarker = resolveMilestone(milestones.poleMarker);
  const routeMarker = resolveMilestone(milestones.routeMarker);
  const connection = resolveMilestone(milestones.connection);
  const siteExpenses = resolveMilestone(milestones.siteExpenses);
  return {
    giCompletedOn: gi.completedOn,
    giCompletedBy: gi.completedBy,
    valvesCompletedOn: valves.completedOn,
    valvesCompletedBy: valves.completedBy,
    fittingsCompletedOn: fittings.completedOn,
    fittingsCompletedBy: fittings.completedBy,
    lmcCompletedOn: lmc.completedOn,
    lmcCompletedBy: lmc.completedBy,
    mdpeCompletedOn: mdpe.completedOn,
    mdpeCompletedBy: mdpe.completedBy,
    gcCompletedOn: gc.completedOn,
    gcCompletedBy: gc.completedBy,
    valveChamberCompletedOn: valveChamber.completedOn,
    valveChamberCompletedBy: valveChamber.completedBy,
    preCommissioningCompletedOn: preCommissioning.completedOn,
    preCommissioningCompletedBy: preCommissioning.completedBy,
    poleMarkerCompletedOn: poleMarker.completedOn,
    poleMarkerCompletedBy: poleMarker.completedBy,
    routeMarkerCompletedOn: routeMarker.completedOn,
    routeMarkerCompletedBy: routeMarker.completedBy,
    connectionCompletedOn: connection.completedOn,
    connectionCompletedBy: connection.completedBy,
    siteExpensesCompletedOn: siteExpenses.completedOn,
    siteExpensesCompletedBy: siteExpenses.completedBy,
  };
}

function evaluateFieldDriven(
  section: Dict,
  required: string[],
  meaningful: string[],
): SectionCompletionResult {
  const data = section ?? {};
  const missing = required.filter((field) => !hasValue(data[field]));
  if (missing.length === 0)
    return {
      status: "DONE",
      requiredFields: required,
      missingRequiredFields: [],
    };
  const started = meaningful.some((field) => hasValue(data[field]));
  return {
    status: started ? "IN_PROGRESS" : "NOT_STARTED",
    requiredFields: required,
    missingRequiredFields: missing,
  };
}

function evaluateExplicit(section: Dict): SectionCompletionResult {
  if (hasValue(completedAtOf(section)))
    return { status: "DONE", requiredFields: [], missingRequiredFields: [] };
  const data = section ?? {};
  const started =
    Object.keys(data).some(
      (key) =>
        key !== "completion" && key !== "evidence" && hasValue(data[key]),
    ) || hasValue(data["evidence"]);
  return {
    status: started ? "IN_PROGRESS" : "NOT_STARTED",
    requiredFields: [],
    missingRequiredFields: [],
  };
}

function evaluateMilestone(
  meta: SectionCompletionMeta | null | undefined,
): SectionCompletionResult {
  if (hasValue(meta?.completedAt))
    return { status: "DONE", requiredFields: [], missingRequiredFields: [] };
  return {
    status: "NOT_STARTED",
    requiredFields: [],
    missingRequiredFields: [],
  };
}

/** A number above 0, as the SQL rule reads it (see `positive`). */
const isPositive = (value: unknown) => /^\s*[0-9]*\.?[0-9]+\s*$/.test(String(value ?? "")) && Number(value) > 0;
const GI_PIPE_KEYS = ["totalGiPipeHalfInch", "giPipeThreeQuarterInch", "giPipeOneInch", "giPipeOneAndHalfInch", "giPipeTwoInch"];

/** Done by the same rule as the dashboard, the map and the project page (STAT_CONDITION_SQL), else as marked. */
const orByData = (marked: SectionCompletionResult, done: boolean): SectionCompletionResult =>
  done ? { status: "DONE", requiredFields: [], missingRequiredFields: [], byData: true } : marked;

const LAYING_TERMINAL = new Set(["laying_completed", "not_required"]);
const TESTING_TERMINAL = new Set(["testing_completed", "not_required"]);
const PURGING_TERMINAL = new Set(["purging_completed", "not_required"]);

type LmcPipe = {
  layingStatus: string;
  testingStatus: string;
  purgingStatus: string;
};

function evaluateLmc(
  pipeRecords: LmcPipe[],
  civil: Dict,
): SectionCompletionResult {
  const hasCivil = LMC_CIVIL_MEANINGFUL.some((field) =>
    hasValue((civil ?? {})[field]),
  );

  if (pipeRecords.length === 0) {
    if (hasValue(completedAtOf(civil)))
      return { status: "DONE", requiredFields: [], missingRequiredFields: [] };
    return {
      status: hasCivil ? "IN_PROGRESS" : "NOT_STARTED",
      requiredFields: [],
      missingRequiredFields: [],
    };
  }

  const allTerminal = pipeRecords.every(
    (pipe) =>
      LAYING_TERMINAL.has(pipe.layingStatus) &&
      TESTING_TERMINAL.has(pipe.testingStatus) &&
      PURGING_TERMINAL.has(pipe.purgingStatus),
  );

  if (allTerminal || hasValue(completedAtOf(civil)))
    return { status: "DONE", requiredFields: [], missingRequiredFields: [] };
  return {
    status: "IN_PROGRESS",
    requiredFields: [],
    missingRequiredFields: [],
  };
}

export function evaluateCustomerCompletion(
  customer: {
    survey?: Dict;
    giMeasurements?: Dict;
    valvesRegulators?: Dict;
    fittingsAccessories?: Dict;
    mdpeFittings?: Dict;
    lmcPipelineWork?: Dict;
    commissioningConversion?: Dict;
    billingCompletion?: Dict;
    progressMilestones?: Dict;
  },
  pipeRecords: LmcPipe[],
): CustomerSectionCompletion {
  const milestones = (customer.progressMilestones ?? {}) as Record<
    string,
    SectionCompletionMeta | undefined
  >;
  const billed = (key: string) => String((customer.billingCompletion ?? {})[key] ?? "") === "true";
  const gi = customer.giMeasurements ?? {};
  const gcWork = customer.lmcPipelineWork ?? {};
  const meter = customer.commissioningConversion ?? {};
  return {
    survey: evaluateFieldDriven(
      customer.survey,
      SURVEY_REQUIRED,
      SURVEY_MEANINGFUL,
    ),
    commissioning: evaluateFieldDriven(
      customer.commissioningConversion,
      COMMISSIONING_REQUIRED,
      COMMISSIONING_MEANINGFUL,
    ),
    giMeasurements: orByData(evaluateExplicit(customer.giMeasurements), billed("giBillDone") || GI_PIPE_KEYS.some((key) => isPositive(gi[key]))),
    valvesRegulators: evaluateExplicit(customer.valvesRegulators),
    fittingsAccessories: evaluateExplicit(customer.fittingsAccessories),
    mdpeFittings: evaluateExplicit(customer.mdpeFittings),
    lmc: evaluateLmc(pipeRecords, customer.lmcPipelineWork),
    gc: orByData(evaluateMilestone(milestones.gc), billed("gcBillDone") || isPositive(gcWork.fourMetresUnderGc) || isPositive(gcWork.fourMetresAboveGc)),
    valveChamber: evaluateMilestone(milestones.valveChamber),
    preCommissioning: orByData(evaluateMilestone(milestones.preCommissioning), Boolean(String(meter.meterNo ?? "").trim() && String(meter.installationDate ?? "").trim())),
    poleMarker: evaluateMilestone(milestones.poleMarker),
    routeMarker: evaluateMilestone(milestones.routeMarker),
    connection: evaluateMilestone(milestones.connection),
    siteExpenses: evaluateMilestone(milestones.siteExpenses),
  };
}

function present(expr: string): string {
  return `NULLIF(TRIM(${expr}), '') IS NOT NULL`;
}

const LAYING_TERMINAL_SQL = "('laying_completed', 'not_required')";
const TESTING_TERMINAL_SQL = "('testing_completed', 'not_required')";
const PURGING_TERMINAL_SQL = "('purging_completed', 'not_required')";
const UNRESOLVED_COMPLAINT_SQL = "('open', 'in_progress')";

/** A JSON text value that is a number above 0 (blank, "0" and text count as not filled). */
function positive(expr: string): string {
  return `(CASE WHEN ${expr} ~ '^\\s*[0-9]*\\.?[0-9]+\\s*$' THEN (${expr})::numeric ELSE 0 END) > 0`;
}

/** GI is done once its pipe is measured (any GI pipe size filled), or it was marked / approved done. */
const GI_PIPE_FILLED_SQL = GI_PIPE_KEYS
  .map((key) => positive(`gi_measurements->>'${key}'`))
  .join(" OR ");
/** GC is done once the 20 mm service is laid (4 MTR under / above GC filled), or it was marked done. */
const GC_SERVICE_LAID_SQL = `${positive("lmc_pipeline_work->>'fourMetresUnderGc'")} OR ${positive("lmc_pipeline_work->>'fourMetresAboveGc'")}`;
/** The GC date: purging (else testing, else laying) date of the connection's pipe. */
const GC_PIPE_DATE_SQL =
  "(SELECT to_char(MAX(COALESCE(purging_date, testing_date, laying_date)), 'YYYY-MM-DD') FROM customer_lmc_pipe_records WHERE customer_id = customers.id)";

const STAT_CONDITION_SQL: Record<string, string> = {
  "survey-done": `${present("survey->>'surveyDate'")} AND ${present("survey->>'workableStatus'")}`,
  "gi-done": `${present("gi_measurements->'completion'->>'completedAt'")} OR billing_completion->>'giBillDone' = 'true' OR ${GI_PIPE_FILLED_SQL}`,
  "conversion-done": `${present("commissioning_conversion->>'conversionDate'")} OR billing_completion->>'conversionBillDone' = 'true'`,
  "gc-done": `${present("progress_milestones->'gc'->>'completedAt'")} OR billing_completion->>'gcBillDone' = 'true' OR ${GC_SERVICE_LAID_SQL}`,
  commissioning: present("commissioning_conversion->>'commissioningDate'"),
  "jmr-done": "billing_completion->>'jmrDone' = 'true'",
  // The job card is marked "Yes" on the Billing tab (older rows: true).
  "job-card-done": "LOWER(TRIM(billing_completion->>'jobCardDone')) IN ('yes', 'true')",
  "gi-bill-done": "billing_completion->>'giBillDone' = 'true'",
  "gc-bill-done": "billing_completion->>'gcBillDone' = 'true'",
  "conversion-bill-done": "billing_completion->>'conversionBillDone' = 'true'",
  "total-pbg-assignment": "billing_completion->>'jmrSubmittedInPbg' = 'true'",
  "connection-remark":
    "status = 'on_hold' OR survey->>'approvalStatus' IN ('Sent Back', 'Rejected') OR EXISTS (SELECT 1 FROM customer_lmc_pipe_records WHERE customer_id = customers.id AND laying_status = 'on_hold')",
  // Customers with a section waiting for approval (section-review.ts); mirrors the dashboard
  // "pending approvals" count so the drill-down can scope server-side.
  "pending-survey-approval": PENDING_SECTION_APPROVAL_SQL,
  "total-connection-remark": present("billing_completion->>'remark'"),
  "commissioning-done": COMMISSIONING_REQUIRED.map((field) =>
    present(`commissioning_conversion->>'${field}'`),
  ).join(" AND "),

  "valve-chamber-done": present(
    "progress_milestones->'valveChamber'->>'completedAt'",
  ),
  // Pre-commissioning: the meter is fixed (meter no + installation date on the Meter tab), or marked done.
  "pre-commissioning-done": `${present("progress_milestones->'preCommissioning'->>'completedAt'")} OR (${present("commissioning_conversion->>'meterNo'")} AND ${present("commissioning_conversion->>'installationDate'")})`,
  "pole-marker-done": present(
    "progress_milestones->'poleMarker'->>'completedAt'",
  ),
  "route-marker-done": present(
    "progress_milestones->'routeMarker'->>'completedAt'",
  ),
  "connection-done": present(
    "progress_milestones->'connection'->>'completedAt'",
  ),
  "site-expenses-done": present(
    "progress_milestones->'siteExpenses'->>'completedAt'",
  ),

  "laying-done": `EXISTS (SELECT 1 FROM customer_lmc_pipe_records WHERE customer_id = customers.id) AND NOT EXISTS (SELECT 1 FROM customer_lmc_pipe_records WHERE customer_id = customers.id AND laying_status NOT IN ${LAYING_TERMINAL_SQL})`,
  "flushing-testing-done": `EXISTS (SELECT 1 FROM customer_lmc_pipe_records WHERE customer_id = customers.id) AND NOT EXISTS (SELECT 1 FROM customer_lmc_pipe_records WHERE customer_id = customers.id AND (testing_status NOT IN ${TESTING_TERMINAL_SQL} OR purging_status NOT IN ${PURGING_TERMINAL_SQL}))`,

  "complaint-customer": `EXISTS (SELECT 1 FROM complaints WHERE customer_id = customers.id AND status IN ${UNRESOLVED_COMPLAINT_SQL})`,
  "customer-resolved": `EXISTS (SELECT 1 FROM complaints WHERE customer_id = customers.id) AND NOT EXISTS (SELECT 1 FROM complaints WHERE customer_id = customers.id AND status IN ${UNRESOLVED_COMPLAINT_SQL})`,
};

export function customerStatCondition(statKey: string): SQL | undefined {
  const expr = STAT_CONDITION_SQL[statKey];
  if (!expr) return undefined;
  return sql`(${sql.raw(expr)})`;
}

const STAT_DATE_SQL: Record<string, string> = {
  "survey-done": "survey->>'surveyDate'",
  // GI testing date, else when it was marked done, else the meter installation date.
  "gi-done":
    "COALESCE(NULLIF(gi_measurements->>'giTestingDate', ''), NULLIF(gi_measurements->'completion'->>'completedAt', ''), NULLIF(commissioning_conversion->>'installationDate', ''))",
  "gc-done": `COALESCE(NULLIF(progress_milestones->'gc'->>'completedAt', ''), ${GC_PIPE_DATE_SQL})`,
  "conversion-done": "commissioning_conversion->>'conversionDate'",
  commissioning: "commissioning_conversion->>'commissioningDate'",
  "valve-chamber-done": "progress_milestones->'valveChamber'->>'completedAt'",
  "pre-commissioning-done":
    "COALESCE(NULLIF(progress_milestones->'preCommissioning'->>'completedAt', ''), NULLIF(commissioning_conversion->>'installationDate', ''))",
  "pole-marker-done": "progress_milestones->'poleMarker'->>'completedAt'",
  "route-marker-done": "progress_milestones->'routeMarker'->>'completedAt'",
  "connection-done": "progress_milestones->'connection'->>'completedAt'",
  "site-expenses-done": "progress_milestones->'siteExpenses'->>'completedAt'",
};

export function statHasEventDate(statKey: string): boolean {
  return typeof STAT_DATE_SQL[statKey] === "string";
}

export function customerStatDateCondition(
  statKey: string,
  month?: number,
  year?: number,
): SQL | undefined {
  if (!month && !year) return undefined;
  const dateExpr = STAT_DATE_SQL[statKey];
  if (!dateExpr) return undefined;

  const parts: string[] = [];
  if (month)
    parts.push(
      `EXTRACT(MONTH FROM NULLIF(${dateExpr}, '')::date) = ${Number(month)}`,
    );
  if (year)
    parts.push(
      `EXTRACT(YEAR FROM NULLIF(${dateExpr}, '')::date) = ${Number(year)}`,
    );
  return sql`(${sql.raw(parts.join(" AND "))})`;
}
