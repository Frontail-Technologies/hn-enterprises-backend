import { describe, expect, it } from "bun:test";
import * as XLSX from "xlsx";
import { mapRows, readSheetRows } from "./master-import.mapper";

/** The client's customer sheet (the desktop app's import template), header by header. */
const HEADERS = [
  "REGISTRATION DATE", "REGISTRATION PERSON", "Report No-GI", "Report No-GC", "Report No-Conversion", "GI LAYING DATE",
  "GI TESTING COMMISNING DATE DATE", "GC LAYING DATE", "GC TESTING COMMISNING DATE", "RFC DATE", "CONVERSION DATE", "JOBCARD DONE", "GC REPORT DONE",
  "CONVERSION DONE", "NON-CONCENT FROM DONE", "TR / BP No.", "Customer Name", "Mobile No.", "Full Address", "Project", "Status", "Scheme",
  "Connection Type", "Plumber Name", "Meter No.", "Regulator Pressure", "Regulator No.", "Meter Type", "Meter Reading",
  "TF to Regulator GI Measurement", "Inlet GI Measurement", "Outlet GI Measurement", "Total GI Pipe 1/2 inch", "GI Pipe 3/4 inch", "GI Pipe 1 inch",
  "Common Riser Length", "Isolation Valve 1/2 inch", "Isolation Valve 3/4 inch", "Isolation Valve 1 inch", "Appliance Valve 1/2 inch",
  "Regulator 6Bar-100mBar", "Regulator 6Bar-21mBar", "Regulator 100mBar-21mBar", "Warning Plate", "Clamp 1/2 inch", "Clamp 3 inch-1/2 inch",
  "Elbow 1/2 inch", "M/F Elbow 1/2 inch", "Socket 1/2 inch", "Tee 1/2 inch", "Nipple 2 inch", "Nipple 3 inch", "Nipple 4 inch",
  "Reducer Elbow 3/4-1/2 inch", "3/4 inch-3 inch", "Union 1/2 inch", "Plug 1/2 inch", "Elbow 3/4 inch", "Elbow 1 inch", "Equal Tee 3/4 inch",
  "Equal Tee 1 inch", "Socket 3/4 inch", "Socket 1 inch", "Plug 3/4 inch", "Plug 1 inch", "Clamp 3/4 inch", "Clamp 1 inch",
  "Height Clamp 1/2 x 4 inch", "Height Clamp 1/2 x 6 inch", "Meter Adapter Set 3/4 x 1/2 inch", "Union 3/4 inch", "Union 1 inch",
  "Nipple 3/4 x 2 inch", "Nipple 3/4 x 3 inch", "Nipple 3/4 x 4 inch", "Nipple 1 x 2 inch", "Nipple 1 x 3 inch", "Nipple 1 x 4 inch",
  "Reducer Elbow 1 inch-1/2 inch", "Reducer Tee 3/4 inch-1 inch", "Reducer Tee 3/4 inch-1/2 inch", "Reducer Socket 1 inch-3/4 inch",
  "Reducer Socket 1 inch-1/2 inch", "Meter Clamp", "Extra GI Above 10 Metres", "20 mm Pipe Length", "20 mm Laying Date", "20 mm Testing Date",
  "20 mm Purging Date", "32 mm Pipe Length", "63 mm Pipe Length", "90 mm Pipe Length", "125 mm Pipe Length", "4 MTR Under GC", "4 MTR Above GC",
  "TF 1/2\"", "TF 1\"", "PCC", "RCC / Nala Crossing", "Paver Blocks", "Malwa", "Hard Rock (Cu M)", "Civil Remarks", "Saddle 90-32 mm",
  "Saddle 90 mm", "Saddle 63-32 mm", "Saddle 32-20 mm", "90 mm Tee", "Tee 32 mm", "Tee 20 mm", "90-63 mm Reducer Coupler",
  "Reducer Coupler 63-32 mm", "Reducer Coupler 32-20 mm", "90 mm Coupler", "Coupler 32 mm", "Coupler 20 mm", "90 mm End Cap", "Nipple 3/4\" x 6\"",
  "Nipple 1\" x 5\"", "Nipple 1.5\" x 2\"", "M/F Elbow 3/4\"", "Reducer Coupler 3/4\"-1/2\"", "GI Red Tee 1\" x 1/2\"", "GI Red Tee 1\" x 3/4\"",
  "Reducer Socket 1.5\"-3/4\"", "Gutka 1/2\"", "Gutka 3/4\"", "Gutka 1\"", "Regulator Brass Bushing G1.6", "Regulator Adaptor 2.5G", "RCC Guard",
];
/** Columns the app has no field for: kept as custom fields. */
const NO_FIELD = ["REGISTRATION DATE", "REGISTRATION PERSON", "GC REPORT DONE", "CONVERSION DONE", "NON-CONCENT FROM DONE"];

const map = (values: Record<string, string | number>) => mapRows([{ rowNumber: 2, values }])[0]!;

describe("the client's customer sheet", () => {
  it("knows every column but the ones the app has no field for", () => {
    const row = map(Object.fromEntries(HEADERS.map((header) => [header, "7"])));
    expect(HEADERS).toHaveLength(131);
    expect(Object.keys(row.customFields)).toEqual(NO_FIELD);
  });

  it("reads the date columns, one of them into two fields", () => {
    const row = map({
      "TR / BP No.": "T1",
      "GI LAYING DATE": "16.12.2026",
      "GI TESTING COMMISNING DATE DATE": "17.12.2026",
      "GC LAYING DATE": "18.12.2026",
      "GC TESTING COMMISNING DATE": "19.12.2026",
      "RFC DATE": "20.12.2026",
    });
    expect(row.commissioningConversion).toEqual({ installationDate: "2026-12-16", commissioningDate: "2026-12-17", rfcVisitDate: "2026-12-20" });
    expect(row.giMeasurements).toEqual({ giTestingDate: "2026-12-17" });
    expect(row.lmcPipeRecords).toEqual([{ pipeSize: "20_mm", layingDate: "2026-12-18", testingDate: "2026-12-19", purgingDate: "2026-12-19" }]);
  });

  it("keeps a real date cell as its day", () => {
    const row = mapRows([{ rowNumber: 2, values: { "GI LAYING DATE": new Date("2026-12-16T00:00:00Z") } }])[0]!;
    expect(row.commissioningConversion).toEqual({ installationDate: "2026-12-16" });
  });

  it("reads an old .xls with its dates and numbers", async () => {
    const sheet = XLSX.utils.aoa_to_sheet([["TR / BP No.", "Customer Name", "GI LAYING DATE", "Clamp 1/2 inch"], ["T1", "A", new Date(2026, 11, 5), 1]], { cellDates: true });
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Customer Register");
    const file = new File([XLSX.write(book, { type: "array", bookType: "biff8" })], "customers.xls");
    const row = mapRows(await readSheetRows(file))[0]!;
    expect(row.commissioningConversion).toEqual({ installationDate: "2026-12-05" });
    expect(row.fittingsAccessories).toEqual({ clampHalfInch: "1" });
  });

  it("lets a date column of its own win over the shared one", () => {
    const row = map({ "20 mm Purging Date": "21.12.2026", "GC TESTING COMMISNING DATE": "19.12.2026" });
    expect(row.lmcPipeRecords).toEqual([{ pipeSize: "20_mm", purgingDate: "2026-12-21", testingDate: "2026-12-19" }]);
  });

  it("keeps 90 mm fittings apart from the 90 mm pipe", () => {
    const row = map({ "90 mm Tee": 2, "90 mm Coupler": 3, "90 mm End Cap": 1, "90-63 mm Reducer Coupler": 4, "90 mm Pipe Length": 12 });
    expect(row.lmcPipeRecords).toEqual([{ pipeSize: "90_mm", lengthMetres: "12" }]);
    expect(row.mdpeFittings).toEqual({ tee90Mm: "2", coupler90Mm: "3", endCap90Mm: "1", reducerCoupler90To63Mm: "4" });
  });

  it("keeps 1 and 0 as quantities, and as Yes / No in the billing columns only", () => {
    const row = map({ "Clamp 1/2 inch": 1, PCC: 0, "Meter Reading": 1, "JOBCARD DONE": 1, "Total GI Pipe 1/2 inch": 11.649999999999999 });
    expect(row.fittingsAccessories).toEqual({ clampHalfInch: "1" });
    expect(row.lmcPipelineWork).toEqual({ pcc: "0" });
    expect(row.commissioningConversion).toEqual({ meterReading: "1" });
    expect(row.billingCompletion).toEqual({ jobCardDone: true });
    expect(row.giMeasurements).toEqual({ totalGiPipeHalfInch: "11.65" });
  });
});
