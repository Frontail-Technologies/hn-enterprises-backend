import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import ExcelJS from "exceljs";
import { cleanSheetNames, dayFirstDate, gpsOf, landmarkKindOf, parseHddWorkbook, pipeSizeOf, splitOffset } from "./hdd-import";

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

/**
 * A sheet laid out like PBG's workbook: label cells with their value in the next (merged) cell, the
 * rod table in A-D, and the plan under it: labels above and below the pipe band (the row of depth
 * numbers), a side road in a tall merged cell, the road's name, and the signature block.
 */
function addPbgSheet(workbook: ExcelJS.Workbook, name: string, options: { reportNo: string; road: string; firstRod: number; rods: number; depths?: number[]; plan?: boolean }) {
  const sheet = workbook.addWorksheet(name);
  for (let c = 1; c <= 26; c++) sheet.getColumn(c).width = 10;
  sheet.getCell("A2").value = "CLIENT";
  sheet.getCell("E2").value = "PURBA BHARATI GAS PVT LTD";
  sheet.getCell("J2").value = "ROAD NAME";
  sheet.mergeCells("J2:M2");
  sheet.getCell("N2").value = options.road;
  sheet.mergeCells("N2:S2");
  sheet.getCell("T2").value = "MDPE PIPE SIZE";
  sheet.getCell("W2").value = "63MM";
  sheet.getCell("A3").value = "CONSULTANT";
  sheet.getCell("E3").value = "MECON LIMITED";
  sheet.getCell("J3").value = "MACHINE NAME";
  sheet.getCell("N3").value = "DRILLTO";
  sheet.getCell("T3").value = "MDPE SHOT LENTHG";
  sheet.getCell("W3").value = "150 MTR";
  sheet.getCell("A4").value = "CONTRACTOR";
  sheet.getCell("E4").value = "PRADIP KUMAR GOGOI";
  sheet.getCell("J4").value = "REPORT NO";
  sheet.getCell("N4").value = options.reportNo;
  sheet.getCell("T4").value = "ENTRY PIT GPS LOC";
  sheet.getCell("V4").value = "26.137360,91.805878";
  sheet.getCell("A5").value = "LOA NO";
  sheet.getCell("E5").value = "PBGPL/LOA/05";
  sheet.getCell("J5").value = "DATE";
  sheet.getCell("N5").value = "12.06.2026";
  sheet.getCell("T5").value = "EXIT PIT GPS LOC";
  sheet.getCell("V5").value = " 26.13750,91.8078";
  sheet.getCell("A6").value = "SITE LOCATION";
  sheet.getCell("E6").value = "TRIBENI PATH, GUWAHATI";
  sheet.getRow(7).values = ["Sl.No", "Distance", "Angle (Degree)", "Depth(Mtr)"];
  for (let i = 0; i < options.rods; i++) {
    const no = options.firstRod + i;
    sheet.getRow(9 + i).values = [no, no * 3, i % 2 ? "+0" : "-1", options.depths?.[i] ?? 1.2 + (i % 7) / 20];
  }
  if (options.plan === false) return;
  // Frame line, labels above, the pipe band with depths, labels below, the road's name, signatures.
  for (let c = 5; c <= 25; c++) sheet.getCell(53, c).border = { bottom: { style: "medium" } };
  sheet.getCell("J55").value = "2.1 GATE";
  sheet.getCell("G57").value = "WALL-1.5";
  sheet.getCell("T58").value = "1.7 ELECTRIC POLL";
  sheet.getCell("F52").value = "SACHAL PATH";
  sheet.mergeCells("F52:F75");
  for (let c = 6; c <= 25; c++) sheet.getCell(62, c).border = { bottom: { style: "thin" } };
  sheet.getCell("J63").value = 1.4;
  sheet.getCell("T63").value = 2;
  sheet.getCell("W63").value = 1.34;
  sheet.getCell("J68").value = "5.9 GATE H.NO-2";
  sheet.getCell("W69").value = "WALL 4.4";
  sheet.getCell("N71").value = options.road;
  sheet.mergeCells("N71:Q72");
  sheet.getCell("A76").value = "M/S PRADIP KUMAR GOGOI";
  sheet.mergeCells("A76:J76");
  sheet.getCell("K76").value = "MECON LIMITED";
  sheet.getCell("R76").value = "PURBA BHARATI GAS LIMITED";
  sheet.getCell("A77").value = "SIGN:";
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
    expect(first.landmarks).toEqual([]);
    expect(first.warnings).toEqual([]);
    expect(second.rods).toHaveLength(10);
  });

  test("reads PBG's layout: header pairs, the plan's landmarks with sides, offsets and depths, page 2, copies", async () => {
    const workbook = new ExcelJS.Workbook();
    addPbgSheet(workbook, "HDD-09", { reportNo: "HDD/PKG/HN/09", road: "TRIBENI PATH", firstRod: 1, rods: 50 });
    addPbgSheet(workbook, "HDD-09(1)", { reportNo: "HDD/PKG/HN/09", road: "TRIBENI PATH", firstRod: 51, rods: 5, plan: false });
    addPbgSheet(workbook, "HDD-09 (2)", { reportNo: "HDD/PKG/HN/09", road: "TRIBENI PATH", firstRod: 1, rods: 50, depths: Array.from({ length: 50 }, (_, i) => 1.3 + (i % 3) / 10) });
    addPbgSheet(workbook, "COPY", { reportNo: "HDD/PKG/HN/10", road: "OTHER PATH", firstRod: 1, rods: 50 });
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const shots = await parseHddWorkbook(buffer);

    expect(shots.map((shot) => shot.sheetNames)).toEqual([["HDD-09", "HDD-09(1)"], ["HDD-09 (2)"], ["COPY"]]);
    const [first, revision, copy] = shots;
    expect(first.rods).toHaveLength(55);
    expect(first.shotNo).toBe("9");
    expect(first.reportNo).toBe("HDD/PKG/HN/09");
    expect(first.roadName).toBe("TRIBENI PATH");
    expect(first.machineName).toBe("DRILLTO");
    expect(first.date).toBe("2026-06-12");
    expect(first.pipeSize).toBe("63");
    expect(first.hddLengthMetres).toBe("150");
    expect(first.poNumber).toBe("PBGPL/LOA/05");
    expect(first.location).toBe("TRIBENI PATH, GUWAHATI");
    expect(first.client).toBe("PURBA BHARATI GAS PVT LTD");
    expect(first.tpia).toBe("MECON LIMITED");
    expect(first.contractor).toBe("PRADIP KUMAR GOGOI");
    expect([first.entryLat, first.entryLng, first.exitLat, first.exitLng]).toEqual([26.13736, 91.805878, 26.1375, 91.8078]);

    const by = (label: string, side: string) => first.landmarks.find((item) => item.label === label && item.side === side);
    const gateAbove = by("GATE", "above");
    expect(gateAbove).toMatchObject({ kind: "gate", offsetMetres: 2.1, depth: "1.4" });
    expect(by("WALL", "above")).toMatchObject({ kind: "wall", offsetMetres: 1.5 });
    expect(by("ELECTRIC POLL", "above")).toMatchObject({ kind: "pole", offsetMetres: 1.7, depth: "2" });
    expect(by("GATE H.NO-2", "below")).toMatchObject({ kind: "gate", offsetMetres: 5.9 });
    expect(by("WALL", "below")).toMatchObject({ kind: "wall", offsetMetres: 4.4, depth: "1.34" });
    expect(first.landmarks.filter((item) => item.kind === "road")).toHaveLength(1);
    expect(first.landmarks.find((item) => item.kind === "road")?.label).toBe("SACHAL PATH");
    // Chainage follows the column: J (col 10) is about a third of the way along, W near the end.
    expect(gateAbove!.atMetres).toBeGreaterThan(25);
    expect(gateAbove!.atMetres).toBeLessThan(45);
    expect(by("WALL", "below")!.atMetres).toBeGreaterThan(120);
    // The road's own name under the plan and the signature block are not landmarks.
    expect(first.landmarks.some((item) => /PRADIP|MECON|PURBA/.test(item.label))).toBe(false);
    expect(first.landmarks.filter((item) => item.label === "TRIBENI PATH")).toHaveLength(0);

    // "(2)" is the later copy of the report: the base sheet is the one marked.
    expect(first.warnings[0]).toMatch(/Another copy of report HDD\/PKG\/HN\/09; the latest is "HDD-09 \(2\)"/);
    expect(revision.warnings).toEqual([]);
    expect(copy.warnings).toEqual([expect.stringMatching(/Rods identical to "HDD-09"/)]);
  });

  test("opens a workbook whose sheet name holds tabs", async () => {
    const workbook = new ExcelJS.Workbook();
    addShotSheet(workbook, "PKG LAY 32 49", "PAGE 01 OF 01", 1, 10);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    // Put the tabs back into the stored name, as Excel writes them.
    const dirty = await (async () => {
      const JSZip = (await import("jszip")).default;
      const zip = await JSZip.loadAsync(buffer);
      const xml = (await zip.file("xl/workbook.xml")!.async("string")).replace('name="PKG LAY 32 49"', 'name="PKG LAY 32 49_x0009__x0009_"');
      zip.file("xl/workbook.xml", xml);
      return Buffer.from(await zip.generateAsync({ type: "nodebuffer" }));
    })();
    const cleaned = await cleanSheetNames(dirty);
    expect(cleaned).not.toBe(dirty);
    const shots = await parseHddWorkbook(dirty);
    expect(shots).toHaveLength(1);
    expect(shots[0].sheetNames).toEqual(["PKG LAY 32 49"]);
  });

  test("helpers", () => {
    expect(pipeSizeOf("DIA 125MM")).toBe("125");
    expect(pipeSizeOf("63 mm")).toBe("63");
    expect(dayFirstDate("9.8.2025")).toBe("2025-08-09");
    expect(gpsOf(" 26.13750,91.8078")).toEqual([26.1375, 91.8078]);
    expect(gpsOf("26.1357, 91.80799")).toEqual([26.1357, 91.80799]);
    expect(gpsOf("")).toEqual([null, null]);
    expect(splitOffset("WALL 1.1")).toEqual({ label: "WALL", offset: 1.1 });
    expect(splitOffset("WALL-1.5")).toEqual({ label: "WALL", offset: 1.5 });
    expect(splitOffset("5.9 GATE H.NO-2")).toEqual({ label: "GATE H.NO-2", offset: 5.9 });
    expect(splitOffset("H.NO-20-4.3")).toEqual({ label: "H.NO-20", offset: 4.3 });
    expect(splitOffset("H NO 123")).toEqual({ label: "H NO 123", offset: undefined });
    expect(landmarkKindOf("5.9 GATE H.NO-2")).toBe("gate");
    expect(landmarkKindOf("SHREE BAGHESWARI DEVI MANDIR")).toBe("worship");
    expect(landmarkKindOf("H NO 123")).toBe("house");
    expect(landmarkKindOf("NALA")).toBe("drain");
    expect(landmarkKindOf("OPEN AREA")).toBe("plot");
  });

  const realFile = "C:/Users/ASUS/Downloads/63 MM (1) (1).xlsx";
  test.skipIf(!existsSync(realFile))("reads the contractor's 63 MM workbook", async () => {
    const buffer = Buffer.from(await Bun.file(realFile).arrayBuffer());
    const shots = await parseHddWorkbook(buffer);
    expect(shots.length).toBeGreaterThan(120);
    const hdd09 = shots.find((shot) => shot.sheetNames[0] === "HDD-09 (2)")!;
    expect(hdd09.reportNo).toBe("HDD/PKG/HN/09");
    expect(hdd09.rods).toHaveLength(50);
    expect(hdd09.landmarks.length).toBeGreaterThan(25);
    expect(hdd09.landmarks.filter((item) => item.side === "above").length).toBeGreaterThan(10);
    expect(hdd09.landmarks.filter((item) => item.depth).length).toBeGreaterThan(10);
    const hira = shots.find((shot) => shot.sheetNames.includes("HDD-HIRA28(2)"))!;
    expect(hira.sheetNames).toEqual(["HDD-HIRA28", "HDD-HIRA28(2)"]);
    expect(hira.rods).toHaveLength(94);
    expect(new Set(hira.landmarks.map((item) => item.id)).size).toBe(hira.landmarks.length);
    expect(shots.filter((shot) => shot.warnings.some((warning) => warning.startsWith("Rods identical"))).length).toBeGreaterThan(50);
  }, 120000);
});
