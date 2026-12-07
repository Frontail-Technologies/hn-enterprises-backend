import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import { dayFirstDate, parseHddWorkbook, pipeSizeOf } from "./hdd-import";

/** A sheet laid out like the client's "HDD DRILL PATH" workbook. */
function addShotSheet(workbook: ExcelJS.Workbook, name: string, page: string, firstRod: number, rods: number) {
  const sheet = workbook.addWorksheet(name);
  sheet.getCell("B3").value = "1.Client:- ADANI TOTAL GAS LIMITED.";
  sheet.getCell("U3").value = "13. Date: 09/08/2025";
  sheet.getCell("B4").value = "2.TPIA: BRD.";
  sheet.getCell("J4").value = "7. PIPE DIA : DIA 32MM";
  sheet.getCell("B5").value = "3.Contractor Name: ATUL FABRICATORS.";
  sheet.getCell("J5").value = "8. LOCATION : GOPOBANDHU NAGAR";
  sheet.getCell("B6").value = `4. Total Length In mtr : 170.00 mtr ${page}`;
  sheet.getCell("J6").value = "9. AREA : BHADRAK ";
  sheet.getCell("B7").value = "5. HDD Length In mtr : 170.00 mtr";
  sheet.getCell("J7").value = "15. SHOT NO :  07";
  sheet.getCell("B8").value = "6. PO NO & DATE : 48110110316 DATED 09-01-2025";
  sheet.getRow(9).values = ["", "Sl.No", "Distance", "Angle (Degree)", "Depth(Mtr)"];
  for (let i = 0; i < rods; i++) {
    const no = firstRod + i;
    sheet.getRow(11 + i).values = ["", no, no * 3, i % 2 ? "+00" : "-2", 1.2 + i / 100];
  }
}

describe("parseHddWorkbook", () => {
  test("reads the header and rods, and joins a 'page 2' sheet onto its shot", async () => {
    const workbook = new ExcelJS.Workbook();
    addShotSheet(workbook, "9.8 32MM", "PAGE 01 OF 02", 1, 50);
    addShotSheet(workbook, "9.8OF2 32MM", "PAGE 02 OF 02", 51, 7);
    addShotSheet(workbook, "8.8 63MM", "PAGE 01 OF 01", 1, 10);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const shots = await parseHddWorkbook(buffer);

    expect(shots).toHaveLength(2);
    const [first, second] = shots;
    expect(first.sheetNames).toEqual(["9.8 32MM", "9.8OF2 32MM"]);
    expect(first.rods).toHaveLength(57);
    expect(first.rods[0]).toEqual({ no: 1, distance: 3, angle: "-2", depth: 1.2 });
    expect(first.rods.at(-1)?.no).toBe(57);
    expect(first.shotNo).toBe("07");
    expect(first.date).toBe("2025-08-09");
    expect(first.pipeSize).toBe("32");
    expect(first.location).toBe("GOPOBANDHU NAGAR");
    expect(first.area).toBe("BHADRAK");
    expect(first.totalLengthMetres).toBe("170.00");
    expect(first.hddLengthMetres).toBe("170.00");
    expect(first.poNumber).toBe("48110110316");
    expect(first.poDate).toBe("2025-01-09");
    expect(first.tpia).toBe("BRD.");
    expect(first.contractor).toBe("ATUL FABRICATORS.");
    expect(second.rods).toHaveLength(10);
  });

  test("helpers", () => {
    expect(pipeSizeOf("DIA 125MM")).toBe("125");
    expect(pipeSizeOf("63 mm")).toBe("63");
    expect(dayFirstDate("9.8.2025")).toBe("2025-08-09");
  });
});
