import { twoDecimals } from "@modules/customers/customer-metres";
import { fittingQty, LEGACY_FITTING_NAMES, LEGACY_MDPE_NAMES, mdpeQty } from "@modules/customers/customer-fittings";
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
  tfToRegulator: (r) => numOf(twoDecimals(r.giMeasurements?.tfToRegulator)),
  inlet: (r) => numOf(twoDecimals(r.giMeasurements?.inlet)),
  outlet: (r) => numOf(twoDecimals(r.giMeasurements?.outlet)),
  totalGiPipeHalfInch: (r) => numOf(twoDecimals(r.giMeasurements?.totalGiPipeHalfInch)),
  giPipeThreeQuarterInch: (r) => numOf(twoDecimals(r.giMeasurements?.giPipeThreeQuarterInch)),
  giPipeOneInch: (r) => numOf(twoDecimals(r.giMeasurements?.giPipeOneInch)),
  giPipeOneAndHalfInch: (r) => numOf(twoDecimals(r.giMeasurements?.giPipeOneAndHalfInch)),
  giPipeTwoInch: (r) => numOf(twoDecimals(r.giMeasurements?.giPipeTwoInch)),
  giTestingDate: (r) => dateOf(r.giMeasurements?.giTestingDate),
  giTestTime1: (r) => textOf(r.giMeasurements?.giTestTime1),
  giTestPressure1: (r) => textOf(r.giMeasurements?.giTestPressure1),
  giTestTime2: (r) => textOf(r.giMeasurements?.giTestTime2),
  giTestPressure2: (r) => textOf(r.giMeasurements?.giTestPressure2),
  giTestTime3: (r) => textOf(r.giMeasurements?.giTestTime3),
  giTestPressure3: (r) => textOf(r.giMeasurements?.giTestPressure3),
  giTestTime4: (r) => textOf(r.giMeasurements?.giTestTime4),
  giTestPressure4: (r) => textOf(r.giMeasurements?.giTestPressure4),
  commonRiserLength: (r) => numOf(twoDecimals(r.giMeasurements?.commonRiserLength)),
  commonRiserHouses: (r) => numOf(r.giMeasurements?.commonRiserHouses),
  commonRiserPerHouse: (r) => numOf(twoDecimals(r.giMeasurements?.commonRiserPerHouse)),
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
  clampHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.clampHalfInch) || undefined),
  clamp3InchToHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.clamp3InchToHalfInch) || undefined),
  elbowHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.elbowHalfInch) || undefined),
  mfElbowHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.mfElbowHalfInch) || undefined),
  socketHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.socketHalfInch) || undefined),
  teeHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.teeHalfInch) || undefined),
  nipple2Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nipple2Inch) || undefined),
  nipple3Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nipple3Inch) || undefined),
  nipple4Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nipple4Inch) || undefined),
  reducerElbowThreeQuarterToHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.reducerElbowThreeQuarterToHalfInch) || undefined),
  threeQuarterInchTo3Inch: (r) => numOf(undefined),
  unionHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.unionHalfInch) || undefined),
  plugHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.plugHalfInch) || undefined),
  elbowThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.elbowThreeQuarterInch) || undefined),
  elbowOneInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.elbowOneInch) || undefined),
  teeThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.teeThreeQuarterInch) || undefined),
  teeOneInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.teeOneInch) || undefined),
  socketThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.socketThreeQuarterInch) || undefined),
  socketOneInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.socketOneInch) || undefined),
  plugThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.plugThreeQuarterInch) || undefined),
  plugOneInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.plugOneInch) || undefined),
  clampThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.clampThreeQuarterInch) || undefined),
  clampOneInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.clampOneInch) || undefined),
  heightClampHalfBy4Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.heightClampHalfBy4Inch) || undefined),
  heightClampHalfBy6Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.heightClampHalfBy6Inch) || undefined),
  meterAdapterSet: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.meterAdapterSet) || undefined),
  unionThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.unionThreeQuarterInch) || undefined),
  unionOneInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.unionOneInch) || undefined),
  nippleThreeQuarterBy2Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nippleThreeQuarterBy2Inch) || undefined),
  nippleThreeQuarterBy3Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nippleThreeQuarterBy3Inch) || undefined),
  nippleThreeQuarterBy4Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nippleThreeQuarterBy4Inch) || undefined),
  nippleOneBy2Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nippleOneBy2Inch) || undefined),
  nippleOneBy3Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nippleOneBy3Inch) || undefined),
  nippleOneBy4Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nippleOneBy4Inch) || undefined),
  reducerElbowOneToHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.reducerElbowOneToHalfInch) || undefined),
  reducerTeeThreeQuarterToOneInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.reducerTeeThreeQuarterToOneInch) || undefined),
  reducerTeeThreeQuarterToHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.reducerTeeThreeQuarterToHalfInch) || undefined),
  reducerSocketOneToThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.reducerSocketOneToThreeQuarterInch) || undefined),
  reducerSocketOneToHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.reducerSocketOneToHalfInch) || undefined),
  meterClamp: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.meterClamp) || undefined),
  nippleThreeQuarterBy6Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nippleThreeQuarterBy6Inch) || undefined),
  nippleOneBy5Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nippleOneBy5Inch) || undefined),
  nippleOneHalfBy2Inch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.nippleOneHalfBy2Inch) || undefined),
  mfElbowThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.mfElbowThreeQuarterInch) || undefined),
  reducerCouplerThreeQuarterToHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.reducerCouplerThreeQuarterToHalfInch) || undefined),
  redTeeOneByHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.redTeeOneByHalfInch) || undefined),
  redTeeOneByThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.redTeeOneByThreeQuarterInch) || undefined),
  reducerSocketOneHalfToThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.reducerSocketOneHalfToThreeQuarterInch) || undefined),
  gutkaHalfInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.gutkaHalfInch) || undefined),
  gutkaThreeQuarterInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.gutkaThreeQuarterInch) || undefined),
  gutkaOneInch: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.gutkaOneInch) || undefined),
  regulatorBushing: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.regulatorBushing) || undefined),
  regulatorAdaptor: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.regulatorAdaptor) || undefined),
  rccGuard: (r) => numOf(fittingQty(r.fittingsAccessories, LEGACY_FITTING_NAMES.rccGuard) || undefined),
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
  fourMetresUnderGc: (r) => numOf(twoDecimals(r.lmcPipelineWork?.fourMetresUnderGc)),
  fourMetresAboveGc: (r) => numOf(twoDecimals(r.lmcPipelineWork?.fourMetresAboveGc)),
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
  gcPlumberName: (r) => textOf(r.lmcPipelineWork?.gcPlumberName),
  gcSupervisorName: (r) => textOf(r.lmcPipelineWork?.gcSupervisorName),
  saddle90To32Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.saddle90To32Mm) || undefined),
  saddle90Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.saddle90Mm) || undefined),
  saddle63To32Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.saddle63To32Mm) || undefined),
  saddle32To20Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.saddle32To20Mm) || undefined),
  tee90Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.tee90Mm) || undefined),
  tee32Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.tee32Mm) || undefined),
  tee20Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.tee20Mm) || undefined),
  reducerCoupler90To63Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.reducerCoupler90To63Mm) || undefined),
  reducerCoupler63To32Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.reducerCoupler63To32Mm) || undefined),
  reducerCoupler32To20Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.reducerCoupler32To20Mm) || undefined),
  coupler90Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.coupler90Mm) || undefined),
  coupler32Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.coupler32Mm) || undefined),
  coupler20Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.coupler20Mm) || undefined),
  endCap90Mm: (r) => numOf(mdpeQty(r.mdpeFittings, LEGACY_MDPE_NAMES.endCap90Mm) || undefined),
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
