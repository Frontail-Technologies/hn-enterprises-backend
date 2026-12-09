import type ExcelJS from "exceljs";
import { customers } from "@db/schema";
import { CUSTOMER_COLUMN_CATALOG } from "@modules/customers/customer-columns.catalog";
import { resolveSectionCompletion } from "@modules/customers/customer-completion";
import { boolOf, dateOf, numOf, textOf, writeValueMatrixSheet, type ColType } from "./flat-register";


export type { ColType };

type CustomerBase = typeof customers.$inferSelect;

type LmcPipeRecordRow = {
  pipeSize: string;
  lengthMetres: string | null;
  layingDate: Date | string | null;
  testingDate: Date | string | null;
  purgingDate: Date | string | null;
};

type CustomerDocumentRow = {
  category: string | null;
  status: string;
};

export type CustomerExportRow = CustomerBase & {
  project?: { name: string | null } | null;
  site?: { name: string | null } | null;
  lmcPipeRecords?: LmcPipeRecordRow[];
  documents?: CustomerDocumentRow[];
};

export type ColumnContext = {
  resolveUser: (id: string | null | undefined) => string | null;
};

export type CustomerColumnGetter = (row: CustomerExportRow, rowNumber: number, ctx: ColumnContext) => ExcelJS.CellValue;

function pipeRecord(row: CustomerExportRow, size: LmcPipeRecordRow["pipeSize"]) {
  return row.lmcPipeRecords?.find((record) => record.pipeSize === size);
}

function kycVerified(row: CustomerExportRow): boolean {
  return Boolean(row.documents?.some((doc) => doc.category === "ID / Address Proof" && doc.status === "approved"));
}

function lastPaymentDate(row: CustomerExportRow) {
  return row.billingCompletion?.paymentStatus === "Completed" ? row.commissioningConversion?.conversionDate : null;
}

export const CUSTOMER_COLUMN_GETTERS: Record<string, CustomerColumnGetter> = {
  reportNoGi: (r) => textOf(r.giReportNumber),
  reportNoGc: (r) => textOf(r.gcReportNumber),
  reportNoConversion: (r) => textOf(r.conversionReportNumber),
  trBpNo: (r) => textOf(r.trBpNumber),
  customerName: (r) => textOf(r.customerName),
  mobileNo: (r) => textOf(r.mobileNumber),
  fullAddress: (r) => textOf(r.fullAddress),
  projectName: (r) => textOf(r.project?.name),
  city: (r) => textOf(r.city),
  status: (r) => textOf(r.status),
  scheme: (r) => textOf(r.scheme),
  jobCardDone: (r) => textOf(r.billingCompletion?.jobCardDone),
  connectionType: (r) => textOf(r.connectionType),
  houseType: (r) => textOf(r.houseType),
  kycVerified: (r) => (kycVerified(r) ? "Yes" : "No"),
  paymentStatus: (r) => textOf(r.billingCompletion?.paymentStatus),
  paymentMode: (r) => textOf(r.billingCompletion?.paymentMode),
  initialAmount: (r) => numOf(r.billingCompletion?.initialAmount),
  lastPaymentDate: (r) => dateOf(lastPaymentDate(r)),
  plumberName: (r) => textOf(r.plumberName),
  meterNo: (r) => textOf(r.commissioningConversion?.meterNo),
  installationDate: (r) => dateOf(r.commissioningConversion?.installationDate),
  commissioningDate: (r) => dateOf(r.commissioningConversion?.commissioningDate),
  conversionDate: (r) => dateOf(r.commissioningConversion?.conversionDate),
  regulatorPressure: (r) => textOf(r.commissioningConversion?.regulatorPressure),
  regulatorNo: (r) => textOf(r.commissioningConversion?.regulatorNo),
  meterType: (r) => textOf(r.commissioningConversion?.meterType),
  meterReading: (r) => numOf(r.commissioningConversion?.meterReading),
  nonConversionRemark: (r) => textOf(r.commissioningConversion?.nonConversionRemark),
  rfcVisitDate: (r) => dateOf(r.commissioningConversion?.rfcVisitDate),
  checkLeakTest: (r) => textOf(r.commissioningConversion?.checkLeakTest),
  checkMeterFixed: (r) => textOf(r.commissioningConversion?.checkMeterFixed),
  checkApplianceHose: (r) => textOf(r.commissioningConversion?.checkApplianceHose),
  checkFlame: (r) => textOf(r.commissioningConversion?.checkFlame),
  checkBriefed: (r) => textOf(r.commissioningConversion?.checkBriefed),
  checkEmergencyNo: (r) => textOf(r.commissioningConversion?.checkEmergencyNo),
  checkWarningPlate: (r) => textOf(r.commissioningConversion?.checkWarningPlate),
  tfToRegulator: (r) => numOf(r.giMeasurements?.tfToRegulator),
  inlet: (r) => numOf(r.giMeasurements?.inlet),
  outlet: (r) => numOf(r.giMeasurements?.outlet),
  totalGiPipeHalfInch: (r) => numOf(r.giMeasurements?.totalGiPipeHalfInch),
  giPipeThreeQuarterInch: (r) => numOf(r.giMeasurements?.giPipeThreeQuarterInch),
  giPipeOneInch: (r) => numOf(r.giMeasurements?.giPipeOneInch),
  giPipeOneAndHalfInch: (r) => numOf(r.giMeasurements?.giPipeOneAndHalfInch),
  giPipeTwoInch: (r) => numOf(r.giMeasurements?.giPipeTwoInch),
  giTestingDate: (r) => dateOf(r.giMeasurements?.giTestingDate),
  giTestTime1: (r) => textOf(r.giMeasurements?.giTestTime1),
  giTestPressure1: (r) => textOf(r.giMeasurements?.giTestPressure1),
  giTestTime2: (r) => textOf(r.giMeasurements?.giTestTime2),
  giTestPressure2: (r) => textOf(r.giMeasurements?.giTestPressure2),
  giTestTime3: (r) => textOf(r.giMeasurements?.giTestTime3),
  giTestPressure3: (r) => textOf(r.giMeasurements?.giTestPressure3),
  giTestTime4: (r) => textOf(r.giMeasurements?.giTestTime4),
  giTestPressure4: (r) => textOf(r.giMeasurements?.giTestPressure4),
  commonRiserLength: (r) => numOf(r.giMeasurements?.commonRiserLength),
  commonRiserHouses: (r) => numOf(r.giMeasurements?.commonRiserHouses),
  commonRiserPerHouse: (r) => numOf(r.giMeasurements?.commonRiserPerHouse),
  giApprovalStatus: (r) => textOf(r.giMeasurements?.approvalStatus),
  giApprovalComments: (r) => textOf(r.giMeasurements?.approvalComments),
  isolationValveHalfInch: (r) => numOf(r.valvesRegulators?.isolationValveHalfInch),
  isolationValveThreeQuarterInch: (r) => numOf(r.valvesRegulators?.isolationValveThreeQuarterInch),
  isolationValveOneInch: (r) => numOf(r.valvesRegulators?.isolationValveOneInch),
  isolationValveOneAndHalfInch: (r) => numOf(r.valvesRegulators?.isolationValveOneAndHalfInch),
  isolationValveTwoInch: (r) => numOf(r.valvesRegulators?.isolationValveTwoInch),
  applianceValveHalfInch: (r) => numOf(r.valvesRegulators?.applianceValveHalfInch),
  regulator6BarTo100Mbar: (r) => numOf(r.valvesRegulators?.regulator6BarTo100Mbar),
  regulator6BarTo21Mbar: (r) => numOf(r.valvesRegulators?.regulator6BarTo21Mbar),
  regulator100MbarTo21Mbar: (r) => numOf(r.valvesRegulators?.regulator100MbarTo21Mbar),
  warningPlate: (r) => numOf(r.valvesRegulators?.warningPlate),
  clampHalfInch: (r) => numOf(r.fittingsAccessories?.clampHalfInch),
  clamp3InchToHalfInch: (r) => numOf(r.fittingsAccessories?.clamp3InchToHalfInch),
  elbowHalfInch: (r) => numOf(r.fittingsAccessories?.elbowHalfInch),
  mfElbowHalfInch: (r) => numOf(r.fittingsAccessories?.mfElbowHalfInch),
  socketHalfInch: (r) => numOf(r.fittingsAccessories?.socketHalfInch),
  teeHalfInch: (r) => numOf(r.fittingsAccessories?.teeHalfInch),
  nipple2Inch: (r) => numOf(r.fittingsAccessories?.nipple2Inch),
  nipple3Inch: (r) => numOf(r.fittingsAccessories?.nipple3Inch),
  nipple4Inch: (r) => numOf(r.fittingsAccessories?.nipple4Inch),
  reducerElbowThreeQuarterToHalfInch: (r) => numOf(r.fittingsAccessories?.reducerElbowThreeQuarterToHalfInch),
  threeQuarterInchTo3Inch: (r) => numOf(r.fittingsAccessories?.threeQuarterInchTo3Inch),
  unionHalfInch: (r) => numOf(r.fittingsAccessories?.unionHalfInch),
  plugHalfInch: (r) => numOf(r.fittingsAccessories?.plugHalfInch),
  elbowThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.elbowThreeQuarterInch),
  elbowOneInch: (r) => numOf(r.fittingsAccessories?.elbowOneInch),
  teeThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.teeThreeQuarterInch),
  teeOneInch: (r) => numOf(r.fittingsAccessories?.teeOneInch),
  socketThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.socketThreeQuarterInch),
  socketOneInch: (r) => numOf(r.fittingsAccessories?.socketOneInch),
  plugThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.plugThreeQuarterInch),
  plugOneInch: (r) => numOf(r.fittingsAccessories?.plugOneInch),
  clampThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.clampThreeQuarterInch),
  clampOneInch: (r) => numOf(r.fittingsAccessories?.clampOneInch),
  heightClampHalfBy4Inch: (r) => numOf(r.fittingsAccessories?.heightClampHalfBy4Inch),
  heightClampHalfBy6Inch: (r) => numOf(r.fittingsAccessories?.heightClampHalfBy6Inch),
  meterAdapterSet: (r) => numOf(r.fittingsAccessories?.meterAdapterSet),
  unionThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.unionThreeQuarterInch),
  unionOneInch: (r) => numOf(r.fittingsAccessories?.unionOneInch),
  nippleThreeQuarterBy2Inch: (r) => numOf(r.fittingsAccessories?.nippleThreeQuarterBy2Inch),
  nippleThreeQuarterBy3Inch: (r) => numOf(r.fittingsAccessories?.nippleThreeQuarterBy3Inch),
  nippleThreeQuarterBy4Inch: (r) => numOf(r.fittingsAccessories?.nippleThreeQuarterBy4Inch),
  nippleOneBy2Inch: (r) => numOf(r.fittingsAccessories?.nippleOneBy2Inch),
  nippleOneBy3Inch: (r) => numOf(r.fittingsAccessories?.nippleOneBy3Inch),
  nippleOneBy4Inch: (r) => numOf(r.fittingsAccessories?.nippleOneBy4Inch),
  reducerElbowOneToHalfInch: (r) => numOf(r.fittingsAccessories?.reducerElbowOneToHalfInch),
  reducerTeeThreeQuarterToOneInch: (r) => numOf(r.fittingsAccessories?.reducerTeeThreeQuarterToOneInch),
  reducerTeeThreeQuarterToHalfInch: (r) => numOf(r.fittingsAccessories?.reducerTeeThreeQuarterToHalfInch),
  reducerSocketOneToThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.reducerSocketOneToThreeQuarterInch),
  reducerSocketOneToHalfInch: (r) => numOf(r.fittingsAccessories?.reducerSocketOneToHalfInch),
  meterClamp: (r) => numOf(r.fittingsAccessories?.meterClamp),
  nippleThreeQuarterBy6Inch: (r) => numOf(r.fittingsAccessories?.nippleThreeQuarterBy6Inch),
  nippleOneBy5Inch: (r) => numOf(r.fittingsAccessories?.nippleOneBy5Inch),
  nippleOneHalfBy2Inch: (r) => numOf(r.fittingsAccessories?.nippleOneHalfBy2Inch),
  mfElbowThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.mfElbowThreeQuarterInch),
  reducerCouplerThreeQuarterToHalfInch: (r) => numOf(r.fittingsAccessories?.reducerCouplerThreeQuarterToHalfInch),
  redTeeOneByHalfInch: (r) => numOf(r.fittingsAccessories?.redTeeOneByHalfInch),
  redTeeOneByThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.redTeeOneByThreeQuarterInch),
  reducerSocketOneHalfToThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.reducerSocketOneHalfToThreeQuarterInch),
  gutkaHalfInch: (r) => numOf(r.fittingsAccessories?.gutkaHalfInch),
  gutkaThreeQuarterInch: (r) => numOf(r.fittingsAccessories?.gutkaThreeQuarterInch),
  gutkaOneInch: (r) => numOf(r.fittingsAccessories?.gutkaOneInch),
  regulatorBushing: (r) => numOf(r.fittingsAccessories?.regulatorBushing),
  regulatorAdaptor: (r) => numOf(r.fittingsAccessories?.regulatorAdaptor),
  rccGuard: (r) => numOf(r.fittingsAccessories?.rccGuard),
  fittingsOneAndHalfInchQuantity: (r) => numOf(r.fittingsAccessories?.fittingsOneAndHalfInchQuantity),
  fittingsTwoInchQuantity: (r) => numOf(r.fittingsAccessories?.fittingsTwoInchQuantity),
  extraGiAbove10Metres: (r) => numOf(r.fittingsAccessories?.extraGiAbove10Metres),
  pipe20Length: (r) => numOf(pipeRecord(r, "20_mm")?.lengthMetres),
  pipe20LayingDate: (r) => dateOf(pipeRecord(r, "20_mm")?.layingDate),
  pipe20TestingDate: (r) => dateOf(pipeRecord(r, "20_mm")?.testingDate),
  pipe20PurgingDate: (r) => dateOf(pipeRecord(r, "20_mm")?.purgingDate),
  pipe32Length: (r) => numOf(pipeRecord(r, "32_mm")?.lengthMetres),
  pipe63Length: (r) => numOf(pipeRecord(r, "63_mm")?.lengthMetres),
  pipe90Length: (r) => numOf(pipeRecord(r, "90_mm")?.lengthMetres),
  pipe125Length: (r) => numOf(pipeRecord(r, "125_mm")?.lengthMetres),
  fourMetresUnderGc: (r) => numOf(r.lmcPipelineWork?.fourMetresUnderGc),
  fourMetresAboveGc: (r) => numOf(r.lmcPipelineWork?.fourMetresAboveGc),
  tfHalfInch: (r) => numOf(r.lmcPipelineWork?.tfHalfInch),
  tfOneInch: (r) => numOf(r.lmcPipelineWork?.tfOneInch),
  lmcApprovalStatus: (r) => textOf(r.lmcPipelineWork?.approvalStatus),
  lmcApprovalComments: (r) => textOf(r.lmcPipelineWork?.approvalComments),
  pcc: (r) => numOf(r.lmcPipelineWork?.pcc),
  rccNalaCrossing: (r) => numOf(r.lmcPipelineWork?.rccNalaCrossing),
  paverBlocks: (r) => numOf(r.lmcPipelineWork?.paverBlocks),
  malua: (r) => numOf(r.lmcPipelineWork?.malua),
  hardRock: (r) => numOf(r.lmcPipelineWork?.hardRock),
  civilRemarks: (r) => textOf(r.lmcPipelineWork?.civilRemarks),
  saddle90To32Mm: (r) => numOf(r.mdpeFittings?.saddle90To32Mm),
  saddle90Mm: (r) => numOf(r.mdpeFittings?.saddle90Mm),
  saddle63To32Mm: (r) => numOf(r.mdpeFittings?.saddle63To32Mm),
  saddle32To20Mm: (r) => numOf(r.mdpeFittings?.saddle32To20Mm),
  tee90Mm: (r) => numOf(r.mdpeFittings?.tee90Mm),
  tee32Mm: (r) => numOf(r.mdpeFittings?.tee32Mm),
  tee20Mm: (r) => numOf(r.mdpeFittings?.tee20Mm),
  reducerCoupler90To63Mm: (r) => numOf(r.mdpeFittings?.reducerCoupler90To63Mm),
  reducerCoupler63To32Mm: (r) => numOf(r.mdpeFittings?.reducerCoupler63To32Mm),
  reducerCoupler32To20Mm: (r) => numOf(r.mdpeFittings?.reducerCoupler32To20Mm),
  coupler90Mm: (r) => numOf(r.mdpeFittings?.coupler90Mm),
  coupler32Mm: (r) => numOf(r.mdpeFittings?.coupler32Mm),
  coupler20Mm: (r) => numOf(r.mdpeFittings?.coupler20Mm),
  endCap90Mm: (r) => numOf(r.mdpeFittings?.endCap90Mm),
  jmrDone: (r) => boolOf(r.billingCompletion?.jmrDone),
  jmrSubmittedInPbg: (r) => boolOf(r.billingCompletion?.jmrSubmittedInPbg),
  giBillDone: (r) => boolOf(r.billingCompletion?.giBillDone),
  gcBillDone: (r) => boolOf(r.billingCompletion?.gcBillDone),
  conversionBillDone: (r) => boolOf(r.billingCompletion?.conversionBillDone),
  billingRemark: (r) => textOf(r.billingCompletion?.remark),
  surveyId: (r) => textOf(r.survey?.surveyId),
  surveyDate: (r) => dateOf(r.survey?.surveyDate),
  assignedSurveyor: (r) => textOf(r.survey?.assignedSurveyor),
  submittedBy: (r) => textOf(r.survey?.submittedBy),
  submissionDate: (r) => dateOf(r.survey?.submissionDate),
  latitude: (r) => numOf(r.survey?.latitude),
  longitude: (r) => numOf(r.survey?.longitude),
  captureAccuracy: (r) => textOf(r.survey?.captureAccuracy),
  workableStatus: (r) => textOf(r.survey?.workableStatus),
  surveyApprovalStatus: (r) => textOf(r.survey?.approvalStatus),
  initialMeasurements: (r) => textOf(r.survey?.initialMeasurements),
  siteAccessibility: (r) => textOf(r.survey?.siteAccessibility),
  meterPlacement: (r) => textOf(r.survey?.meterPlacement),
  pipelineRoute: (r) => textOf(r.survey?.pipelineRoute),
  civilWorkRequired: (r) => textOf(r.survey?.civilWorkRequired),
  obstaclesRemarks: (r) => textOf(r.survey?.obstaclesRemarks),
  surveyNotes: (r) => textOf(r.survey?.notes),
  surveyReason: (r) => textOf(r.survey?.reason),
  surveyRecommendedAction: (r) => textOf(r.survey?.recommendedAction),
  surveyExpectedResolutionDate: (r) => dateOf(r.survey?.expectedResolutionDate),
  surveyApprovalComments: (r) => textOf(r.survey?.approvalComments),
  giCompletedOn: (r, _n, ctx) => dateOf(resolveSectionCompletion(r.giMeasurements, ctx.resolveUser).completedOn),
  giCompletedBy: (r, _n, ctx) => resolveSectionCompletion(r.giMeasurements, ctx.resolveUser).completedBy,
  valvesCompletedOn: (r, _n, ctx) => dateOf(resolveSectionCompletion(r.valvesRegulators, ctx.resolveUser).completedOn),
  valvesCompletedBy: (r, _n, ctx) => resolveSectionCompletion(r.valvesRegulators, ctx.resolveUser).completedBy,
  fittingsCompletedOn: (r, _n, ctx) =>
    dateOf(resolveSectionCompletion(r.fittingsAccessories, ctx.resolveUser).completedOn),
  fittingsCompletedBy: (r, _n, ctx) => resolveSectionCompletion(r.fittingsAccessories, ctx.resolveUser).completedBy,
  lmcCompletedOn: (r, _n, ctx) => dateOf(resolveSectionCompletion(r.lmcPipelineWork, ctx.resolveUser).completedOn),
  lmcCompletedBy: (r, _n, ctx) => resolveSectionCompletion(r.lmcPipelineWork, ctx.resolveUser).completedBy,
  mdpeCompletedOn: (r, _n, ctx) => dateOf(resolveSectionCompletion(r.mdpeFittings, ctx.resolveUser).completedOn),
  mdpeCompletedBy: (r, _n, ctx) => resolveSectionCompletion(r.mdpeFittings, ctx.resolveUser).completedBy,
  createdBy: (r, _n, ctx) => (r.createdBy ? ctx.resolveUser(r.createdBy) : ""),
  createdAt: (r) => dateOf(r.createdAt),
  updatedAt: (r) => dateOf(r.updatedAt),
};

const missingGetters = CUSTOMER_COLUMN_CATALOG.map((entry) => entry.key).filter((key) => !CUSTOMER_COLUMN_GETTERS[key]);
if (missingGetters.length) {
  throw new Error(`customer-register-columns.ts is missing value getters for: ${missingGetters.join(", ")}`);
}

const FROZEN_IDENTITY_COLS = 5;

export function writeCustomerRegisterSheet(sheet: ExcelJS.Worksheet, columns: { header: string; type: ColType }[], valueRows: ExcelJS.CellValue[][]) {
  writeValueMatrixSheet(sheet, columns, valueRows, {
    frozenCols: Math.min(FROZEN_IDENTITY_COLS, columns.length),
    wrapHeader: false,
  });
}
