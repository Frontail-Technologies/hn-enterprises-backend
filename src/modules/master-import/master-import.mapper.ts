import ExcelJS from "exceljs";
import * as XLSX from "xlsx";
import { CUSTOMER_COLUMN_CATALOG } from "@modules/customers/customer-columns.catalog";
import { importedValue } from "@modules/customers/customer-metres";
import type { NormalizedImportRow, NormalizedLmcPipeRecord, RawSheetRow, SheetCellValue } from "./master-import.types";

type FieldTarget =
  | "projectName"
  | "projectCode"
  | "city"
  | "siteName"
  | "siteCode"
  | "siteAddress"
  | "customerName"
  | "trBpNumber"
  | "mobileNumber"
  | "fullAddress"
  | "connectionType"
  | "houseType"
  | "scheme"
  | "plumberName"
  | "supervisorName"
  | "giReportNumber"
  | "gcReportNumber"
  | "conversionReportNumber"
  | "customerStatus"
  | `survey.${string}`
  | `giMeasurements.${string}`
  | `valvesRegulators.${string}`
  | `fittingsAccessories.${string}`
  | `lmcPipelineWork.${string}`
  | `mdpeFittings.${string}`
  | `commissioningConversion.${string}`
  | `billingCompletion.${string}`
  | "giTestingCommissioningDate"
  | "gcTestingCommissioningDate"
  | `lmcPipe.${"20_mm" | "32_mm" | "63_mm" | "90_mm" | "125_mm" | "other"}.${string}`;

const HEADER_ALIASES: Record<string, FieldTarget> = {
  project: "projectName",
  projectname: "projectName",
  projectsite: "projectName",
  projectcode: "projectCode",
  contractid: "projectCode",
  city: "city",
  site: "siteName",
  sitearea: "siteName",
  area: "siteName",
  areasite: "siteName",
  sitename: "siteName",
  sitecode: "siteCode",
  address: "fullAddress",
  fulladdress: "fullAddress",
  siteaddress: "fullAddress",
  reportnogi: "giReportNumber",
  gireportno: "giReportNumber",
  reportnogc: "gcReportNumber",
  gcreportno: "gcReportNumber",
  reportnoconversion: "conversionReportNumber",
  conversionreportno: "conversionReportNumber",
  trno: "trBpNumber",
  bpno: "trBpNumber",
  trbpno: "trBpNumber",
  bptrno: "trBpNumber",
  trnobpno: "trBpNumber",
  mobile: "mobileNumber",
  mobileno: "mobileNumber",
  mobilenumber: "mobileNumber",
  phoneno: "mobileNumber",
  phone: "mobileNumber",
  name: "customerName",
  customername: "customerName",
  paymentstatus: "billingCompletion.paymentStatus",
  paymentmode: "billingCompletion.paymentMode",
  initialamount: "billingCompletion.initialAmount",
  scheme: "scheme",
  plumber: "plumberName",
  plumbername: "plumberName",
  supervisor: "supervisorName",
  supervisorname: "supervisorName",
  customerstatus: "customerStatus",
  status: "customerStatus",
  jobcarddone: "billingCompletion.jobCardDone",
  connectiontype: "connectionType",
  housetype: "houseType",
  surveydate: "survey.surveyDate",
  workablestatus: "survey.workableStatus",
  surveyremarks: "survey.obstaclesRemarks",
  latitude: "survey.latitude",
  lat: "survey.latitude",
  longitude: "survey.longitude",
  long: "survey.longitude",
  lng: "survey.longitude",
  lon: "survey.longitude",
  gps: "survey.gpsLocation",
  gpslocation: "survey.gpsLocation",
  latlong: "survey.gpsLocation",
  latlng: "survey.gpsLocation",
  latitudelongitude: "survey.gpsLocation",
  coordinates: "survey.gpsLocation",
  siteaccessibility: "survey.siteAccessibility",
  meterplacement: "survey.meterPlacement",
  pipelineroute: "survey.pipelineRoute",
  civilworkrequired: "survey.civilWorkRequired",
  initialmeasurements: "survey.initialMeasurements",
  tftoregulator: "giMeasurements.tfToRegulator",
  inlet: "giMeasurements.inlet",
  outlet: "giMeasurements.outlet",
  totalgipipehalfinch: "giMeasurements.totalGiPipeHalfInch",
  totalgipipe12inch: "giMeasurements.totalGiPipeHalfInch",
  gipipe34inch: "giMeasurements.giPipeThreeQuarterInch",
  gipipe1inch: "giMeasurements.giPipeOneInch",
  gipipe15inch: "giMeasurements.giPipeOneAndHalfInch",
  gipipe2inch: "giMeasurements.giPipeTwoInch",
  isolationvalve12inch: "valvesRegulators.isolationValveHalfInch",
  isolationvalve34inch: "valvesRegulators.isolationValveThreeQuarterInch",
  isolationvalve1inch: "valvesRegulators.isolationValveOneInch",
  isolationvalve15inch: "valvesRegulators.isolationValveOneAndHalfInch",
  isolationvalve2inch: "valvesRegulators.isolationValveTwoInch",
  appliancevalve12inch: "valvesRegulators.applianceValveHalfInch",
  regulator6bar100mbar: "valvesRegulators.regulator6BarTo100Mbar",
  regulator6bar21mbar: "valvesRegulators.regulator6BarTo21Mbar",
  regulator100mbar21mbar: "valvesRegulators.regulator100MbarTo21Mbar",
  warningplate: "valvesRegulators.warningPlate",
  clamp12inch: "fittingsAccessories.clampHalfInch",
  clamp3inch12inch: "fittingsAccessories.clamp3InchToHalfInch",
  elbow12inch: "fittingsAccessories.elbowHalfInch",
  mfelbow12inch: "fittingsAccessories.mfElbowHalfInch",
  socket12inch: "fittingsAccessories.socketHalfInch",
  tee12inch: "fittingsAccessories.teeHalfInch",
  nipple2inch: "fittingsAccessories.nipple2Inch",
  nipple3inch: "fittingsAccessories.nipple3Inch",
  nipple4inch: "fittingsAccessories.nipple4Inch",
  reducerelbow34inch12inch: "fittingsAccessories.reducerElbowThreeQuarterToHalfInch",
  union12inch: "fittingsAccessories.unionHalfInch",
  plug12inch: "fittingsAccessories.plugHalfInch",
  extragiabove10metres: "fittingsAccessories.extraGiAbove10Metres",
  fourmetresundergc: "lmcPipelineWork.fourMetresUnderGc",
  fourmetresabovegc: "lmcPipelineWork.fourMetresAboveGc",
  tf12inch: "lmcPipelineWork.tfHalfInch",
  tf1inch: "lmcPipelineWork.tfOneInch",
  pcc: "lmcPipelineWork.pcc",
  rccnalacrossing: "lmcPipelineWork.rccNalaCrossing",
  paverblocks: "lmcPipelineWork.paverBlocks",
  malua: "lmcPipelineWork.malua",
  hardrock: "lmcPipelineWork.hardRock",
  saddle9032mm: "mdpeFittings.saddle90To32Mm",
  saddle90mm: "mdpeFittings.saddle90Mm",
  saddle6332mm: "mdpeFittings.saddle63To32Mm",
  saddle3220mm: "mdpeFittings.saddle32To20Mm",
  tee90mm: "mdpeFittings.tee90Mm",
  tee32mm: "mdpeFittings.tee32Mm",
  tee20mm: "mdpeFittings.tee20Mm",
  reducercoupler9063mm: "mdpeFittings.reducerCoupler90To63Mm",
  reducercoupler6332mm: "mdpeFittings.reducerCoupler63To32Mm",
  reducercoupler3220mm: "mdpeFittings.reducerCoupler32To20Mm",
  coupler90mm: "mdpeFittings.coupler90Mm",
  coupler32mm: "mdpeFittings.coupler32Mm",
  coupler20mm: "mdpeFittings.coupler20Mm",
  endcap90mm: "mdpeFittings.endCap90Mm",
  meterno: "commissioningConversion.meterNo",
  installationdate: "commissioningConversion.installationDate",
  commissioningdate: "commissioningConversion.commissioningDate",
  conversiondate: "commissioningConversion.conversionDate",
  regulatorpressure: "commissioningConversion.regulatorPressure",
  regulatorno: "commissioningConversion.regulatorNo",
  metertype: "commissioningConversion.meterType",
  meterreading: "commissioningConversion.meterReading",
  nonconversionremark: "commissioningConversion.nonConversionRemark",
  jmrdone: "billingCompletion.jmrDone",
  jmrsubmittedinpbg: "billingCompletion.jmrSubmittedInPbg",
  gibilldone: "billingCompletion.giBillDone",
  gcbilldone: "billingCompletion.gcBillDone",
  conversionbilldone: "billingCompletion.conversionBillDone",
  remark: "billingCompletion.remark",
  // Headers as the client's MASTER SHEET writes them (sizes without "inch", its spellings).
  tftoreguletor: "giMeasurements.tfToRegulator",
  totalgipipe12: "giMeasurements.totalGiPipeHalfInch",
  gipipe34: "giMeasurements.giPipeThreeQuarterInch",
  gipipe1: "giMeasurements.giPipeOneInch",
  isolationvalve12: "valvesRegulators.isolationValveHalfInch",
  isolationvalve34: "valvesRegulators.isolationValveThreeQuarterInch",
  isolationvalve1: "valvesRegulators.isolationValveOneInch",
  appliancevalve12: "valvesRegulators.applianceValveHalfInch",
  clamp12: "fittingsAccessories.clampHalfInch",
  clamp312: "fittingsAccessories.clamp3InchToHalfInch",
  elbow12: "fittingsAccessories.elbowHalfInch",
  mfelbow12: "fittingsAccessories.mfElbowHalfInch",
  socket12: "fittingsAccessories.socketHalfInch",
  tee12: "fittingsAccessories.teeHalfInch",
  nipple2: "fittingsAccessories.nipple2Inch",
  nipple3: "fittingsAccessories.nipple3Inch",
  nipple4: "fittingsAccessories.nipple4Inch",
  reducerelbow3412: "fittingsAccessories.reducerElbowThreeQuarterToHalfInch",
  "343": "fittingsAccessories.threeQuarterInchTo3Inch",
  union12: "fittingsAccessories.unionHalfInch",
  plug12: "fittingsAccessories.plugHalfInch",
  extragi10mtrabouve: "fittingsAccessories.extraGiAbove10Metres",
  extragi10mtrabove: "fittingsAccessories.extraGiAbove10Metres",
  "4mtrundergc": "lmcPipelineWork.fourMetresUnderGc",
  "4mtrabouvegc": "lmcPipelineWork.fourMetresAboveGc",
  "4mtrabovegc": "lmcPipelineWork.fourMetresAboveGc",
  tf12: "lmcPipelineWork.tfHalfInch",
  // GC Work labels as on the client's GC report (TF 1", Malwa, Hard Rock (Cu M)).
  malwa: "lmcPipelineWork.malua",
  hardrockcum: "lmcPipelineWork.hardRock",
  tf1: "lmcPipelineWork.tfOneInch",
  commisningdate: "commissioningConversion.commissioningDate",
  reguletorpressure: "commissioningConversion.regulatorPressure",
  jmrsubmitinpbg: "billingCompletion.jmrSubmittedInPbg",
  gitestingdate: "giMeasurements.giTestingDate",
  layingdate: "lmcPipe.20_mm.layingDate",
  // The date columns of the client's customer sheet (HNGC.xlsx, the import template), its spellings.
  gilayingdate: "commissioningConversion.installationDate",
  gitestingcommisningdatedate: "giTestingCommissioningDate",
  gitestingcommisningdate: "giTestingCommissioningDate",
  gitestingcommissioningdate: "giTestingCommissioningDate",
  gclayingdate: "lmcPipe.20_mm.layingDate",
  gctestingcommisningdate: "gcTestingCommissioningDate",
  gctestingcommissioningdate: "gcTestingCommissioningDate",
  rfcdate: "commissioningConversion.rfcVisitDate",
};

/** One column of the client's sheet that fills two fields. A column of the field's own wins over it. */
const SHARED_DATE_TARGETS: Partial<Record<FieldTarget, FieldTarget[]>> = {
  giTestingCommissioningDate: ["giMeasurements.giTestingDate", "commissioningConversion.commissioningDate"],
  gcTestingCommissioningDate: ["lmcPipe.20_mm.testingDate", "lmcPipe.20_mm.purgingDate"],
};

/** Where each group of the customer register's columns is kept. */
const CATALOG_SECTIONS: Record<string, string> = {
  GI: "giMeasurements",
  Valves: "valvesRegulators",
  Regulators: "valvesRegulators",
  Fittings: "fittingsAccessories",
  Commissioning: "commissioningConversion",
  Civil: "lmcPipelineWork",
  "GC Fittings": "mdpeFittings",
};

/** The register's own column names, so a sheet exported from the app (or made from it) reads back in full. */
const CATALOG_ALIASES = new Map<string, FieldTarget>(
  CUSTOMER_COLUMN_CATALOG.flatMap((column) => {
    const section = CATALOG_SECTIONS[column.group];
    // Approvals are given in the app, not by a sheet.
    if (!section || /approval/i.test(column.key)) return [];
    return [[canonicalHeader(column.label), `${section}.${column.key}` as FieldTarget] as const];
  }),
);

const PIPE_HEADER_ALIASES: Record<string, NormalizedLmcPipeRecord["pipeSize"]> = {
  "20mm": "20_mm",
  "20mmpipe": "20_mm",
  total20mmlaying: "20_mm",
  "32mm": "32_mm",
  "32mmpipe": "32_mm",
  "63mm": "63_mm",
  "63mmpipe": "63_mm",
  "90mm": "90_mm",
  "90mmpipe": "90_mm",
  "125mm": "125_mm",
  "125mmpipe": "125_mm",
};

const PIPE_PROPERTY_ALIASES: Record<string, keyof Omit<NormalizedLmcPipeRecord, "pipeSize">> = {
  length: "lengthMetres",
  quantity: "lengthMetres",
  qty: "lengthMetres",
  laying: "lengthMetres",
  layingdate: "layingDate",
  testingdate: "testingDate",
  purgingdate: "purgingDate",
  layingstatus: "layingStatus",
  testingstatus: "testingStatus",
  purgingstatus: "purgingStatus",
  joint: "jointFittingDetails",
  jointdetails: "jointFittingDetails",
  fittingdetails: "jointFittingDetails",
  jointfittingdetails: "jointFittingDetails",
  remarks: "remarks",
  remark: "remarks",
};

export function canonicalHeader(value: string) {
  return value
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/½/g, "12")
    .replace(/¾/g, "34")
    .replace(/1½/g, "15")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

export function normalizeText(value: unknown) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizeKey(value: unknown) {
  return normalizeText(value).toLowerCase();
}

export async function readSheetRows(file: File): Promise<RawSheetRow[]> {
  const fileName = file.name.toLowerCase();
  const buffer = Buffer.from(await file.arrayBuffer());

  if (fileName.endsWith(".csv")) {
    return parseCsvRows(buffer.toString("utf8"));
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);

    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new Error("No worksheet found in uploaded file");
    }

    const matrix: SheetCellValue[][] = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const values = row.values;
      const cells = Array.isArray(values) ? values.slice(1).map(extractCellValue) : [];
      matrix.push(cells);
    });

    return matrixToRows(matrix);
  } catch (excelJsError) {
    try {
      const xlsWorkbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
      const firstSheetName = xlsWorkbook.SheetNames[0];
      if (!firstSheetName) {
        throw new Error("No worksheet found in uploaded file");
      }
      const sheet = xlsWorkbook.Sheets[firstSheetName];
      if (!sheet) {
        throw new Error("No worksheet found in uploaded file");
      }
      // The cells' own values, not their text: a date's text is month first ("12/16/26").
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: true });
      return matrixToRows(rows.map((cells) => cells.map((cell) => (cell instanceof Date ? sheetJsDay(cell) : (cell as SheetCellValue)))));
    } catch (sheetJsError) {
      const isFormatError = sheetJsError instanceof Error && sheetJsError.message.includes("No worksheet");
      if (isFormatError) throw sheetJsError;
      throw new Error(
        "Unable to read this file. Please make sure it is a valid .xlsx, .xls, or .csv file and try again.",
      );
    }
  }
}


/** SheetJS gives a date cell in local time, off by some seconds; as ExcelJS gives it: midnight UTC of that day. */
function sheetJsDay(value: Date) {
  const near = new Date(value.getTime() + 60_000);
  return new Date(Date.UTC(near.getFullYear(), near.getMonth(), near.getDate()));
}

export function consolidateAddress(row: NormalizedImportRow) {
  if (!row.fullAddress && row.siteAddress) {
    row.fullAddress = row.siteAddress;
  } else if (row.fullAddress && !row.siteAddress) {
    row.siteAddress = row.fullAddress;
  }
}

/**
 * Latitude / Longitude columns (or one "lat, lng" Location column) -> numbers
 * on the survey, which the map reads. Swapped values (longitude first, as
 * Indian sites have lng 68-98 / lat 6-38) are put right; anything unreadable
 * is dropped with a warning.
 */
export function applyCoordinates(row: NormalizedImportRow) {
  const survey = row.survey as Record<string, unknown>;
  const combined = typeof survey.gpsLocation === "string" ? survey.gpsLocation : "";
  delete survey.gpsLocation;
  let latText = String(survey.latitude ?? "").trim();
  let lngText = String(survey.longitude ?? "").trim();
  if (combined && !latText && !lngText) {
    const parts = combined.split(/[,;\s]+/).filter(Boolean);
    latText = parts[0] ?? "";
    lngText = parts[1] ?? "";
  }
  delete survey.latitude;
  delete survey.longitude;
  if (!latText && !lngText) return;

  let lat = Number(latText);
  let lng = Number(lngText);
  if (!latText || !lngText || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    row.warnings.push(`Location "${[latText, lngText].filter(Boolean).join(", ")}" is not a valid latitude / longitude - left empty`);
    return;
  }
  const inIndia = (a: number, b: number) => a >= 6 && a <= 38 && b >= 68 && b <= 98;
  if (!inIndia(lat, lng) && inIndia(lng, lat)) {
    [lat, lng] = [lng, lat];
    row.warnings.push("Latitude and longitude looked swapped - corrected");
  } else if (!inIndia(lat, lng)) {
    row.warnings.push(`Location ${lat}, ${lng} is outside India - check it`);
  }
  survey.latitude = lat;
  survey.longitude = lng;
}

export function applyBaseValidation(row: NormalizedImportRow) {
  if (!row.trBpNumber) row.issues.push("BP/TR number is required");

  const mobileDigits = row.mobileNumber.replace(/\D/g, "");
  if (row.mobileNumber && mobileDigits.length < 10) {
    row.warnings.push("Mobile number looks incomplete");
  }
}

export function mapRows(rows: RawSheetRow[]): NormalizedImportRow[] {
  const seenTrBp = new Map<string, number>();

  return rows.map((row) => {
    const normalized = createEmptyNormalizedRow(row);
    const filled = new Set<FieldTarget>();
    const shared: { targets: FieldTarget[]; value: SheetCellValue }[] = [];

    for (const [label, value] of Object.entries(row.values)) {
      const cleanValue = normalizeText(value);
      if (!cleanValue) continue;

      const target = resolveHeaderTarget(label);
      if (!target) {
        normalized.customFields[label] = value instanceof Date ? value.toISOString() : value;
        continue;
      }

      const sharedTargets = SHARED_DATE_TARGETS[target];
      if (sharedTargets) {
        shared.push({ targets: sharedTargets, value });
        continue;
      }
      setMappedValue(normalized, target, value);
      filled.add(target);
    }
    for (const { targets, value } of shared) {
      for (const target of targets) if (!filled.has(target)) setMappedValue(normalized, target, value);
    }

    consolidateAddress(normalized);
    applyCoordinates(normalized);
    applyBaseValidation(normalized);

    const trBpKey = normalizeKey(normalized.trBpNumber);
    if (trBpKey) {
      const duplicateRow = seenTrBp.get(trBpKey);
      if (duplicateRow) {
        normalized.issues.push(`Duplicate BP/TR number in row ${duplicateRow}`);
      } else {
        seenTrBp.set(trBpKey, row.rowNumber);
      }
    }

    return normalized;
  });
}

export function resolveCustomFieldKeys(
  customFields: Record<string, unknown>,
  definitions: { key: string; label: string }[],
): Record<string, unknown> {
  const entries = Object.entries(customFields);
  if (!entries.length) return customFields;

  const labelToKey = new Map(definitions.map((definition) => [normalizeKey(definition.label), definition.key]));
  const resolved: Record<string, unknown> = {};
  for (const [header, value] of entries) {
    resolved[labelToKey.get(normalizeKey(header)) ?? header] = value;
  }
  return resolved;
}

function parseCsvRows(content: string) {
  const matrix = content
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map(parseCsvLine);

  return matrixToRows(matrix);
}

function parseCsvLine(line: string) {
  const cells: string[] = [];
  let current = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];

    if (char === '"' && quoted && next === '"') {
      current += '"';
      index += 1;
      continue;
    }

    if (char === '"') {
      quoted = !quoted;
      continue;
    }

    if (char === "," && !quoted) {
      cells.push(current);
      current = "";
      continue;
    }

    current += char;
  }

  cells.push(current);
  return cells;
}

function matrixToRows(matrix: SheetCellValue[][]): RawSheetRow[] {
  const headerIndex = findHeaderIndex(matrix);
  const headers = (matrix[headerIndex] ?? []).map((cell) => normalizeText(cell));

  return matrix
    .slice(headerIndex + 1)
    .map((cells, index) => {
      const values: Record<string, SheetCellValue> = {};
      headers.forEach((header, cellIndex) => {
        if (!header) return;
        const value = cells[cellIndex] ?? null;
        if (normalizeText(value)) values[header] = value;
      });
      return {
        rowNumber: headerIndex + index + 2,
        values,
      };
    })
    .filter((row) => Object.keys(row.values).length > 0);
}

function findHeaderIndex(matrix: SheetCellValue[][]) {
  let bestIndex = 0;
  let bestScore = -1;

  matrix.forEach((row, index) => {
    const score = row.reduce<number>((currentScore, cell) => {
      const header = normalizeText(cell);
      if (!header) return currentScore;
      return currentScore + (resolveHeaderTarget(header) ? 1 : 0);
    }, 0);

    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });

  return bestIndex;
}

function extractCellValue(value: unknown): SheetCellValue {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;

  if (value && typeof value === "object") {
    const maybeFormula = value as { result?: unknown; text?: string; richText?: { text: string }[] };
    if (maybeFormula.result !== undefined) return extractCellValue(maybeFormula.result);
    if (maybeFormula.text) return maybeFormula.text;
    if (Array.isArray(maybeFormula.richText)) {
      return maybeFormula.richText.map((part) => part.text).join("");
    }
  }

  return normalizeText(value);
}

function resolveHeaderTarget(label: string): FieldTarget | null {
  const canonical = canonicalHeader(label);
  // The MASTER SHEET has two of these: "TESTING /PURGING DATE" (the GI line, next to the
  // installation date) and "TESTING/PURGING DATE" (the 20 mm LMC pipe, next to the laying date).
  if (canonical === "testingpurgingdate") {
    return /\s\/|\/\s/.test(label) ? "giMeasurements.giTestingDate" : "lmcPipe.20_mm.testingDate";
  }
  const direct = HEADER_ALIASES[canonical];
  if (direct) return direct;
  // Before the pipe sizes below: "90 mm Tee" is a fitting, not a length of 90 mm pipe.
  const catalog = CATALOG_ALIASES.get(canonical);
  if (catalog) return catalog;

  for (const [pipeAlias, pipeSize] of Object.entries(PIPE_HEADER_ALIASES)) {
    if (!canonical.includes(pipeAlias)) continue;

    const remaining = canonical.replace(pipeAlias, "");
    const property = PIPE_PROPERTY_ALIASES[remaining] ?? PIPE_PROPERTY_ALIASES.laying;
    return `lmcPipe.${pipeSize}.${property}`;
  }

  return null;
}

export function createEmptyNormalizedRow(row: RawSheetRow): NormalizedImportRow {
  return {
    rowNumber: row.rowNumber,
    rawData: row.values,
    projectName: "",
    projectCode: "",
    city: "",
    siteName: "",
    siteCode: "",
    siteAddress: "",
    customerName: "",
    trBpNumber: "",
    mobileNumber: "",
    fullAddress: "",
    connectionType: "",
    houseType: "",
    scheme: "",
    plumberName: "",
    supervisorName: "",
    giReportNumber: "",
    gcReportNumber: "",
    conversionReportNumber: "",
    customerStatus: "",
    survey: {},
    giMeasurements: {},
    valvesRegulators: {},
    fittingsAccessories: {},
    lmcPipelineWork: {},
    lmcPipeRecords: [],
    mdpeFittings: {},
    commissioningConversion: {},
    billingCompletion: {},
    customFields: {},
    issues: [],
    warnings: [],
  };
}

/**
 * Sheets from India write dates day-first (05-11-2026 = 5 November). JavaScript
 * would read that as 11 May, so date columns are rewritten to yyyy-mm-dd here.
 * Anything that isn't a clear d-m-y date is left as typed.
 */
export function normalizeDayFirstDate(text: string) {
  const match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (!match) return text;
  const [, day, month, rawYear] = match;
  const year = rawYear!.length === 2 ? `20${rawYear}` : rawYear!;
  const d = Number(day), m = Number(month);
  if (m < 1 || m > 12 || d < 1 || d > 31) return text;
  const date = new Date(Date.UTC(Number(year), m - 1, d));
  if (date.getUTCMonth() !== m - 1) return text; // e.g. 31-02-2026
  return `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function setMappedValue(row: NormalizedImportRow, target: FieldTarget, value: SheetCellValue) {
  const isDateField = /date/i.test(target.split(".").pop() ?? "");
  const normalizedValue = isDateField ? normalizeDayFirstDate(normalizeFieldValue(value)) : normalizeFieldValue(value);

  if (!target.includes(".")) {
    row[target as keyof Pick<
      NormalizedImportRow,
      | "projectName"
      | "projectCode"
      | "city"
      | "siteName"
      | "siteCode"
      | "siteAddress"
      | "customerName"
      | "trBpNumber"
      | "mobileNumber"
      | "fullAddress"
      | "connectionType"
      | "houseType"
      | "scheme"
      | "plumberName"
      | "supervisorName"
      | "giReportNumber"
      | "gcReportNumber"
      | "conversionReportNumber"
      | "customerStatus"
    >] = normalizedValue;
    return;
  }

  const [group, key, nestedKey] = target.split(".");

  if (group === "lmcPipe" && key && nestedKey) {
    const existing = row.lmcPipeRecords.find((record) => record.pipeSize === key);
    const record = existing ?? { pipeSize: key as NormalizedLmcPipeRecord["pipeSize"] };
    Object.assign(record, { [nestedKey]: normalizedValue });
    if (!existing) row.lmcPipeRecords.push(record);
    return;
  }

  const section = row[group as keyof Pick<
    NormalizedImportRow,
    | "survey"
    | "giMeasurements"
    | "valvesRegulators"
    | "fittingsAccessories"
    | "lmcPipelineWork"
    | "mdpeFittings"
    | "commissioningConversion"
    | "billingCompletion"
  >] as Record<string, unknown>;

  section[key] = importedValue(key, normalizeTypedValue(normalizedValue, group, key));
}

function normalizeFieldValue(value: SheetCellValue) {
  // A date cell is that day (midnight UTC), kept as the app keeps its dates.
  if (value instanceof Date) return value.toISOString().replace(/T00:00:00\.000Z$/, "");
  // Excel's sums carry noise (11.649999999999999 for 11.65).
  if (typeof value === "number" && !Number.isInteger(value)) return String(Number(value.toPrecision(12)));
  return normalizeText(value);
}

/** The billing columns that are a Yes / No; 1 / 0 mean that only here (elsewhere they are quantities). */
const YES_NO_KEYS = new Set(["jobCardDone", "jmrDone", "jmrSubmittedInPbg", "giBillDone", "gcBillDone", "conversionBillDone"]);

function normalizeTypedValue(value: string, group: string, key: string) {
  // The JMR checklist is kept as the words themselves (Yes / No / NA).
  if (group === "commissioningConversion" && key.startsWith("check")) return value;
  const lower = value.toLowerCase();
  const yesNo = group === "billingCompletion" && YES_NO_KEYS.has(key);
  if (["yes", "true", "done", "completed"].includes(lower) || (yesNo && lower === "1")) return true;
  if (["no", "false", "not done"].includes(lower) || (yesNo && lower === "0")) return false;
  return value;
}
