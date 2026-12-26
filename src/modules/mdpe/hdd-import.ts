import ExcelJS from "exceljs";
import JSZip from "jszip";
import type { HddLandmark, HddLandmarkKind, HddRod, MdpePipeSize } from "@db/schema";

/**
 * One shot read from a client's HDD workbook (one sheet per shot, long shots over two sheets).
 * Two layouts are read: the "HDD DRILL PATH" sheets ("1.Client:- ...", label and value in one
 * cell) and PBG's sheets (a label cell followed by its value cell, a depth graph, and a hand-drawn
 * plan whose landmark cells give the offsets, sides and depths).
 */
export type ParsedHddShot = {
  sheetNames: string[];
  shotNo: string;
  date: string;
  pipeSize: MdpePipeSize | "";
  location: string;
  area: string;
  totalLengthMetres: string;
  hddLengthMetres: string;
  poNumber: string;
  poDate: string;
  client: string;
  tpia: string;
  contractor: string;
  rods: HddRod[];
  roadName: string;
  machineName: string;
  reportNo: string;
  entryLat: number | null;
  entryLng: number | null;
  exitLat: number | null;
  exitLng: number | null;
  landmarks: HddLandmark[];
  crossAtMetres: number | null;
  /** Why the sheet may not be worth importing (an older revision, copied rods...). */
  warnings: string[];
  /** Shown with the shot but not a problem (the sheet's prefilled rows that were left out). */
  notes?: string[];
};

const text = (value: unknown): string => {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const cell = value as { result?: unknown; text?: string; richText?: { text: string }[] };
    if (cell.result !== undefined) return text(cell.result);
    if (cell.text) return cell.text;
    if (Array.isArray(cell.richText)) return cell.richText.map((part) => part.text).join("");
    return "";
  }
  return String(value).trim();
};

const num = (value: string) => {
  const cleaned = value.replace(/[^0-9.+-]/g, "");
  if (!/\d/.test(cleaned)) return NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : NaN;
};

/** "4. Total Length In mtr : 170.00 mtr PAGE 01 OF 02" -> "170.00" (the first number after the colon). */
function after(label: RegExp, cells: string[]) {
  const cell = cells.find((value) => label.test(value));
  if (!cell) return "";
  return cell.replace(label, "").replace(/^[\s:.-]+/, "").trim();
}
const firstNumber = (value: string) => value.match(/-?\d+(?:\.\d+)?/)?.[0] ?? "";

/** "DIA 32MM" / "32 mm" -> "32". */
export function pipeSizeOf(value: string): MdpePipeSize | "" {
  const size = value.match(/(20|32|63|90|125)\s*mm/i)?.[1] ?? value.match(/\b(20|32|63|90|125)\b/)?.[1];
  return (size as MdpePipeSize) ?? "";
}

/** "09/08/2025" / "09-01-2025" / "12.06.2026" -> "2025-08-09"; anything else as typed. */
export function dayFirstDate(value: string) {
  const match = value.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (!match) return value.trim();
  return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

/** "26.1357, 91.80799" -> [26.1357, 91.80799]; anything else -> [null, null]. */
export function gpsOf(value: string): [number | null, number | null] {
  const match = value.match(/(-?\d{1,3}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)/);
  if (!match) return [null, null];
  return [Number(match[1]), Number(match[2])];
}

/** PBG header: the label cell's value is the next non-empty cell on its row. */
const PBG_LABELS: [keyof PbgHeader, RegExp][] = [
  ["client", /^client$/i],
  ["consultant", /^consultant$/i],
  ["contractor", /^contractor$/i],
  ["loa", /^loa\b|^loa\/po/i],
  ["site", /^site\s*location/i],
  ["road", /^road\s*name/i],
  ["machine", /^machine\s*name/i],
  ["reportNo", /^report\s*no/i],
  ["date", /^date$/i],
  ["pipeSize", /^mdpe\s*pipe\s*size|^pipe\s*size/i],
  ["shotLength", /^mdpe\s*shot\s*len|^shot\s*len/i],
  ["entryGps", /^entry\s*pit\w*\s*gps/i],
  ["exitGps", /^exit\s*pit\w*\s*gps/i],
];
type PbgHeader = Partial<Record<"client" | "consultant" | "contractor" | "loa" | "site" | "road" | "machine" | "reportNo" | "date" | "pipeSize" | "shotLength" | "entryGps" | "exitGps", string>>;

function pbgHeader(rows: string[][], headerIndex: number): PbgHeader {
  const found: PbgHeader = {};
  for (const row of rows.slice(0, headerIndex)) {
    for (let i = 0; i < row.length; i++) {
      const label = row[i];
      if (!label) continue;
      const key = PBG_LABELS.find(([, test]) => test.test(label))?.[0];
      if (!key || found[key] !== undefined) continue;
      // Merged cells repeat the label across their range: the value is the next different text.
      const value = row.slice(i + 1).find((cell) => cell && cell !== label);
      found[key] = value ?? "";
    }
  }
  return found;
}

/** Keyword -> what the thing is, for the plan's symbols. */
export function landmarkKindOf(label: string): HddLandmarkKind {
  const upper = label.toUpperCase();
  if (/MANDIR|TEMPLE|MASJID|CHURCH|NAMGHAR/.test(upper)) return "worship";
  if (/\bWALL\b|B WALL/.test(upper)) return "wall";
  if (/\bGATE\b/.test(upper)) return "gate";
  if (/POLL|POLE|\bEP\b/.test(upper)) return "pole";
  if (/NALA|DRAIN/.test(upper)) return "drain";
  if (/OPEN\s*AREA|OPEN PLOT|PLOT/.test(upper)) return "plot";
  if (/HOSPITAL|CLINIC/.test(upper)) return "hospital";
  if (/PETROL/.test(upper)) return "petrol";
  if (/SHOP|STORE|SALOON|SALON|HOTEL|OFFICE/.test(upper)) return "shop";
  if (/H\.?\s*NO|HOME|HOUSE|RESIDEN|MENSION|MANSION|GMC\b|QUARTER/.test(upper)) return "house";
  if (/\bTREE\b/.test(upper)) return "tree";
  if (/CULVERT/.test(upper)) return "culvert";
  return "other";
}

/**
 * "WALL 1.1" / "WALL-1.5" / "5.9 GATE H.NO-2" / "H.NO-20-4.3": the offset is the number with a
 * decimal point (house numbers are whole); the label is the rest.
 */
export function splitOffset(raw: string): { label: string; offset: number | undefined } {
  const match = raw.match(/(?<![\d.])(\d+\.\d+)(?![\d.])/);
  if (!match) return { label: raw.replace(/\s+/g, " ").trim(), offset: undefined };
  const label = (raw.slice(0, match.index) + " " + raw.slice((match.index ?? 0) + match[0].length))
    .replace(/\s*-\s*$/, "")
    .replace(/^\s*-\s*/, "")
    .replace(/\s+-\s+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/-$/, "")
    .trim();
  return { label, offset: Number(match[1]) };
}

type Cell = { row: number; col: number; value: string; vertical: boolean };

/** Excel column width (characters) to px, as Excel draws it. */
const colPx = (width: number | undefined) => (width ?? 9) * 7;

/**
 * The plan: landmark cells under the rod table, placed by their column (the chart spans column E
 * to the frame's last column = this page's metres) and sided by their row against the pipe band
 * (the row of depth numbers), with the depth numbers attached to the landmark in their column.
 */
function pbgPlan(sheet: ExcelJS.Worksheet, rods: HddRod[], headerIndex: number, header: PbgHeader, warnings: string[]) {
  const merges = ((sheet.model as { merges?: string[] }).merges ?? []).map((range) => {
    const [from, to] = range.split(":");
    const cell = (ref: string) => ({ col: Number(sheet.getCell(ref).col), row: Number(sheet.getCell(ref).row) });
    return { from: cell(from), to: cell(to) };
  });
  const verticalAt = (row: number, col: number) => merges.some((merge) => merge.from.row === row && merge.from.col === col && merge.to.row - merge.from.row >= 7);
  const isMaster = (row: number, col: number) => !merges.some((merge) => row >= merge.from.row && row <= merge.to.row && col >= merge.from.col && col <= merge.to.col && (row !== merge.from.row || col !== merge.from.col));
  const names = [header.contractor, header.consultant, header.client].map((name) => (name ?? "").replace(/\s+/g, " ").trim().toUpperCase()).filter(Boolean);

  const firstRodRow = headerIndex + 2; // 1-based row of the first rod (the header row is headerIndex + 1)
  // The plan's labels sit to the right of the rod table (columns E on), from a few rows before the
  // table ends down to the signature block.
  const tableEnd = firstRodRow + Math.max(rods.length, 1);
  const planStart = tableEnd - 12;
  const lastRow = sheet.rowCount;
  const cells: Cell[] = [];
  const numbers: { row: number; col: number; value: number }[] = [];
  const ruledRows: { row: number; lastCol: number }[] = [];
  let signRow = lastRow + 1;
  for (let r = Math.max(planStart, headerIndex + 2); r <= lastRow; r++) {
    const row = sheet.getRow(r);
    let borders = 0;
    let lastBordered = 0;
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      const value = text(cell.value);
      if (value) {
        const upper = value.replace(/\s+/g, " ").trim().toUpperCase();
        // The signature block: "SIGN :" or the parties' names (M/S CONTRACTOR | CONSULTANT | CLIENT).
        if (/^sign\s*:?$/i.test(value) || names.some((name) => upper === name || upper === `M/S ${name}`)) signRow = Math.min(signRow, r);
      }
      if (col <= 4) return;
      if (cell.border?.bottom?.style) {
        borders += 1;
        lastBordered = Math.max(lastBordered, col);
      }
      if (!value || !isMaster(r, col)) return;
      const asNumber = Number(value);
      if (Number.isFinite(asNumber) && /^\d*\.?\d+$/.test(value)) {
        if (asNumber > 0.3 && asNumber < 6) numbers.push({ row: r, col, value: asNumber });
        return;
      }
      cells.push({ row: r, col, value, vertical: verticalAt(r, col) });
    });
    if (borders >= 10) ruledRows.push({ row: r, lastCol: lastBordered });
  }
  const planCells = cells.filter((cell) => cell.row < signRow);
  const planNumbers = numbers.filter((entry) => entry.row < signRow);
  if (!planCells.length) return { landmarks: [] as HddLandmark[], crossAtMetres: null as number | null };
  const frameLastCol = Math.max(0, ...ruledRows.filter((ruled) => ruled.row < signRow).map((ruled) => ruled.lastCol));

  // Column -> metres: column E's left edge is 0, the frame's right edge is the page's length.
  const widths = (col: number) => colPx(sheet.getColumn(col).width);
  const leftOf = (col: number) => {
    let x = 0;
    for (let c = 1; c < col; c++) x += widths(c);
    return x;
  };
  const lastCol = frameLastCol || Math.max(...planCells.map((cell) => cell.col));
  // The graph (and so the plan's scale) runs from column E to the frame's end, its plot area inset
  // as the workbook's chart layout (x 8.4 %, width 90.2 % of the chart).
  const frameLeft = leftOf(5);
  const frameRight = leftOf(lastCol) + widths(lastCol);
  const x0 = frameLeft + 0.084 * (frameRight - frameLeft);
  const x1 = frameLeft + 0.986 * (frameRight - frameLeft);
  const rodLength = rods.length > 1 ? Math.max(1, rods[1].distance - rods[0].distance) : 3;
  const pageMetres = Math.max(rods.length, 50) * rodLength;
  const pageFrom = rods.length ? (rods[0].no - 1) * rodLength : 0;
  const metresOf = (col: number) => Math.max(pageFrom, Math.round((pageFrom + ((leftOf(col) + widths(col) / 2 - x0) / Math.max(1, x1 - x0)) * pageMetres) * 10) / 10);

  // The pipe band(s): the row(s) with the most depth numbers; two rows = the pipe crosses the road.
  const byRow = new Map<number, number>();
  for (const entry of planNumbers) byRow.set(entry.row, (byRow.get(entry.row) ?? 0) + 1);
  const bandRows = [...byRow.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([row]) => row)
    .sort((a, b) => a - b);
  const planRows = planCells.map((cell) => cell.row);
  const middle = (Math.min(...planRows) + Math.max(...planRows)) / 2;
  // No depth numbers: the pipe is the ruled line nearest the middle of the labels.
  const ruledPipe = ruledRows.filter((ruled) => ruled.row < signRow && ruled.row > Math.min(...planRows)).sort((a, b) => Math.abs(a.row - middle) - Math.abs(b.row - middle))[0]?.row;
  const upperBand = bandRows[0] ?? ruledPipe ?? Math.round(middle);
  const lowerBand = bandRows[1] ?? upperBand;
  const roadName = (header.road ?? "").replace(/\s+/g, " ").trim().toUpperCase();

  const landmarks: HddLandmark[] = [];
  const colOf = new Map<string, number>();
  let id = 0;
  for (const cell of planCells) {
    const raw = cell.value.replace(/\s+/g, " ").trim();
    if (!raw || /^(entry|exit)\b|OFFSET/i.test(raw)) continue;
    const upper = raw.toUpperCase();
    const isRoadWord = /\b(PATH|ROAD|NAGAR|LANE|BYLANE|MARG|STREET)\b/.test(upper);
    if (isRoadWord && !cell.vertical && (upper === roadName || cell.row >= lowerBand)) continue; // the road's own name under the plan
    const side: HddLandmark["side"] = cell.row <= upperBand ? "above" : "below";
    if (cell.vertical || (isRoadWord && !/WALL|GATE|SHOP|H\.?\s*NO/.test(upper))) {
      // The same side road is often written on both sides of the pipe: one landmark.
      if (!landmarks.some((item) => item.kind === "road" && item.label.toUpperCase() === upper && Math.abs(item.atMetres - metresOf(cell.col)) < 6)) {
        landmarks.push({ id: `imp${++id}`, label: raw, kind: "road", side, atMetres: metresOf(cell.col) });
      }
      continue;
    }
    const { label, offset } = splitOffset(raw.replace(/\s*-\s*$/, ""));
    landmarks.push({ id: `imp${++id}`, label: (label || raw).replace(/\s*-\s*$/, ""), kind: landmarkKindOf(raw), side, atMetres: metresOf(cell.col), ...(offset != null ? { offsetMetres: offset } : {}) });
    colOf.set(`imp${id}`, cell.col);
  }

  // Depth numbers on the band go to the landmark in the same column (one column either way).
  let dropped = 0;
  for (const entry of planNumbers.filter((item) => bandRows.includes(item.row))) {
    const near = landmarks
      .filter((landmark) => landmark.kind !== "road" && !landmark.depth && Math.abs((colOf.get(landmark.id) ?? -9) - entry.col) <= 1)
      .sort((a, b) => Math.abs((colOf.get(a.id) ?? 0) - entry.col) - Math.abs((colOf.get(b.id) ?? 0) - entry.col) || (a.side === "above" ? -1 : 1))[0];
    if (near) near.depth = String(entry.value);
    else dropped += 1;
  }
  if (dropped) warnings.push(`${dropped} depth number${dropped === 1 ? "" : "s"} on the plan had no landmark in their column and were left out`);

  // Landmarks sit at a rod (the sheet's rows): each snaps to the nearest rod's distance.
  if (rods.length) {
    for (const landmark of landmarks) {
      const nearest = rods.reduce((best, rod) => (Math.abs(rod.distance - landmark.atMetres) < Math.abs(best.distance - landmark.atMetres) ? rod : best), rods[0]);
      if (Math.abs(nearest.distance - landmark.atMetres) <= rodLength) landmark.atMetres = nearest.distance;
    }
  }

  // Two bands: the pipe moves to the lower edge where the lower band's numbers start.
  let crossAtMetres: number | null = null;
  if (bandRows.length === 2) {
    const firstLower = planNumbers.filter((item) => item.row === bandRows[1]).sort((a, b) => a.col - b.col)[0];
    if (firstLower) crossAtMetres = metresOf(firstLower.col);
  }
  return { landmarks, crossAtMetres };
}

function parseSheet(sheet: ExcelJS.Worksheet): ParsedHddShot | null {
  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, number) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    rows.push(values.map(text));
    rowNumbers.push(number);
  });
  const cells = [...new Set(rows.flat().filter(Boolean))];

  // The rod table starts under the "Sl.No | Distance | Angle | Depth" header row.
  const headerIndex = rows.findIndex((row) => row.some((cell) => /^sl\.?\s*no/i.test(cell)) && row.some((cell) => /depth/i.test(cell)));
  if (headerIndex < 0) return null;
  const header = rows[headerIndex];
  const col = (test: RegExp) => header.findIndex((cell) => test.test(cell));
  const noCol = col(/^sl\.?\s*no/i);
  const distanceCol = col(/distance/i);
  const angleCol = col(/angle/i);
  const depthCol = col(/depth/i);

  // Rows with a Sl.No. A row between two readings with no depth is a rod whose depth is missing (kept,
  // depth blank); the sheet's prefilled rows after the last reading (Sl.No + distance only) are not
  // rods. Neither is dropped without a word.
  const table = rows
    .slice(headerIndex + 1)
    .map((row) => ({ no: num(row[noCol] ?? ""), distance: num(row[distanceCol] ?? ""), angle: (row[angleCol] ?? "").trim(), depth: num(row[depthCol] ?? "") }))
    .filter((row) => Number.isFinite(row.no));
  const lastReading = table.map((row) => Number.isFinite(row.depth)).lastIndexOf(true);
  const rods: HddRod[] = [];
  const blankBetween: number[] = [];
  const leftOut: number[] = [];
  table.forEach((row, index) => {
    const reading = Number.isFinite(row.depth);
    if (!reading && index > lastReading) {
      if (Number.isFinite(row.distance)) leftOut.push(row.no);
      return;
    }
    if (!reading) blankBetween.push(row.no);
    rods.push({ no: row.no, distance: Number.isFinite(row.distance) ? row.distance : row.no * 3, angle: row.angle, depth: reading ? row.depth : null });
  });
  const pbg = pbgHeader(rows, headerIndex);
  const isPbg = Boolean(pbg.reportNo || pbg.road || pbg.shotLength);
  if (!rods.length && !isPbg) return null;
  const warnings: string[] = [];
  const nos = (list: number[]) => (list.length > 6 ? `${list[0]}–${list.at(-1)}` : list.join(", "));
  if (!rods.length) warnings.push(leftOut.length ? `No depth on any row: ${leftOut.length} row${leftOut.length === 1 ? "" : "s"} with only a distance (Sl.No ${nos(leftOut)}) were left out` : "No rod readings on the sheet (only the plan)");
  const notes: string[] = [];
  if (rods.length && leftOut.length) notes.push(`${leftOut.length} row${leftOut.length === 1 ? "" : "s"} after the last depth reading had a distance but no depth (Sl.No ${nos(leftOut)}): left out`);
  if (blankBetween.length) warnings.push(`Depth is missing on ${blankBetween.length} rod${blankBetween.length === 1 ? "" : "s"} (Sl.No ${nos(blankBetween)}): taken with the depth blank`);
  const plan = isPbg ? pbgPlan(sheet, rods, rowNumbers[headerIndex] - 1, pbg, warnings) : { landmarks: [] as HddLandmark[], crossAtMetres: null };
  const [entryLat, entryLng] = gpsOf(pbg.entryGps ?? "");
  const [exitLat, exitLng] = gpsOf(pbg.exitGps ?? "");

  const poLine = after(/^\s*\d*\.?\s*PO\s*NO\s*&?\s*DATE/i, cells);
  const poDate = poLine.match(/dated?\s*([\d./-]+)/i)?.[1] ?? "";
  const reportNo = (pbg.reportNo ?? "").replace(/\s+/g, "").trim();
  return {
    sheetNames: [sheet.name],
    shotNo: firstNumber(after(/^\s*\d*\.?\s*SHOT\s*NO/i, cells)) || (reportNo ? String(Number(reportNo.match(/(\d+)\s*$/)?.[1] ?? "") || "") : ""),
    date: dayFirstDate(pbg.date ?? after(/^\s*\d*\.?\s*Date/i, cells)),
    pipeSize: pipeSizeOf(pbg.pipeSize ?? after(/^\s*\d*\.?\s*PIPE\s*DIA/i, cells)),
    location: pbg.site ?? after(/^\s*\d*\.?\s*LOCATION/i, cells),
    area: isPbg ? "" : after(/^\s*\d*\.?\s*AREA/i, cells),
    totalLengthMetres: firstNumber(pbg.shotLength ?? after(/^\s*\d*\.?\s*Total\s*Length/i, cells)),
    hddLengthMetres: firstNumber(pbg.shotLength ?? after(/^\s*\d*\.?\s*HDD\s*Length/i, cells)),
    poNumber: pbg.loa ?? poLine.replace(/dated?.*$/i, "").trim(),
    poDate: dayFirstDate(poDate),
    client: pbg.client ?? after(/^\s*\d*\.?\s*Client\s*:?-?/i, cells).replace(/^[-:]+\s*/, ""),
    tpia: pbg.consultant ?? after(/^\s*\d*\.?\s*TPIA/i, cells),
    contractor: pbg.contractor ?? after(/^\s*\d*\.?\s*Contractor\s*Name/i, cells),
    rods,
    roadName: pbg.road ?? "",
    machineName: pbg.machine ?? "",
    reportNo,
    entryLat,
    entryLng,
    exitLat,
    exitLng,
    landmarks: plan.landmarks,
    crossAtMetres: plan.crossAtMetres,
    warnings,
    ...(notes.length ? { notes } : {}),
  };
}

/**
 * Sheet names ExcelJS refuses (tabs written as `_x0009_`, control characters, duplicates once
 * trimmed): rewritten in the workbook's XML before it is read, so the file opens.
 */
export async function cleanSheetNames(buffer: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buffer);
  const entry = zip.file("xl/workbook.xml");
  if (!entry) return buffer;
  const xml = await entry.async("string");
  const seen = new Set<string>();
  let changed = false;
  // `<sheet name="..." sheetId=...>` from Excel, `<sheet sheetId=... name="...">` from other writers.
  const fixed = xml.replace(/(<sheet\b[^>]*?\sname=")([^"]*)(")/g, (whole, before: string, name: string, quote: string) => {
    let clean = name
      .replace(/_x[0-9A-Fa-f]{4}_/g, " ")
      .replace(/[\u0000-\u001f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 31);
    if (!clean) clean = "Sheet";
    const base = clean;
    let n = 2;
    while (seen.has(clean.toLowerCase())) clean = `${base.slice(0, 26)} (${n++})`;
    seen.add(clean.toLowerCase());
    if (clean !== name) changed = true;
    return clean === name ? whole : `${before}${clean}${quote}`;
  });
  if (!changed) return buffer;
  zip.file("xl/workbook.xml", fixed);
  return zip.generateAsync({ type: "nodebuffer" });
}

/** "PKG LAY 90 27 (10)" -> 10; no suffix -> 0. */
const revisionOf = (name: string) => Number(name.match(/\((\d+)\)\s*$/)?.[1] ?? 0);

/**
 * Every sheet of the workbook that has a rod table. A sheet whose first rod carries on from the
 * sheet before it (same report / date / road) is joined onto that shot. Copies of the same report
 * and sheets whose rods are a copy of another sheet's are kept, with a warning.
 */
export async function parseHddWorkbook(buffer: Buffer): Promise<ParsedHddShot[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await cleanSheetNames(buffer)) as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const shots: ParsedHddShot[] = [];
  const rodSignatures = new Map<string, string>();
  for (const sheet of workbook.worksheets) {
    const shot = parseSheet(sheet);
    if (!shot) continue;
    // The same readings as an earlier sheet (10+ rods): copied, not measured.
    if (shot.rods.length >= 10) {
      const signature = shot.rods.map((rod) => `${rod.no}:${rod.depth}:${rod.angle}`).join("|");
      const twin = rodSignatures.get(signature);
      if (twin && twin !== shot.sheetNames[0]) shot.warnings.push(`Rods identical to "${twin}": copied, not measured`);
      else rodSignatures.set(signature, sheet.name);
    }
    // Page 2 of a shot: its rods carry on from the last sheet's (same report, or same day and road),
    // or from an earlier sheet of the same report anywhere in the workbook (either page first).
    const previous = shots.at(-1);
    // A sheet with copied rods is never joined onto a real shot elsewhere in the workbook.
    const copied = shot.warnings.some((warning) => warning.startsWith("Rods identical"));
    const first = shot.rods[0]?.no ?? 0;
    const last = shot.rods.at(-1)?.no ?? 0;
    const sameAsPrevious = previous && ((shot.reportNo && shot.reportNo === previous.reportNo) || (shot.date === previous.date && shot.location === previous.location));
    const appendTo =
      (sameAsPrevious && first > 1 && first === (previous.rods.at(-1)?.no ?? 0) + 1 ? previous : undefined) ??
      (shot.reportNo && first > 1 && !copied ? shots.find((other) => other.reportNo === shot.reportNo && other.roadName === shot.roadName && first === (other.rods.at(-1)?.no ?? 0) + 1) : undefined);
    const prependTo =
      !appendTo && shot.reportNo && first === 1 && last > 0 && !copied
        ? shots.find((other) => other.reportNo === shot.reportNo && other.roadName === shot.roadName && other.rods.length > 0 && other.rods[0].no === last + 1)
        : undefined;
    const target = appendTo ?? prependTo;
    if (target) {
      if (appendTo) {
        target.rods.push(...shot.rods);
        target.sheetNames.push(sheet.name);
      } else {
        target.rods.unshift(...shot.rods);
        target.sheetNames.unshift(sheet.name);
        // The first page carries the header worth keeping.
        Object.assign(target, { date: shot.date || target.date, entryLat: shot.entryLat ?? target.entryLat, entryLng: shot.entryLng ?? target.entryLng });
      }
      target.landmarks.push(...shot.landmarks);
      if (target.crossAtMetres == null) target.crossAtMetres = shot.crossAtMetres;
      target.warnings.push(...shot.warnings.filter((warning) => !target.warnings.includes(warning)));
      if (shot.notes?.length) target.notes = [...(target.notes ?? []), ...shot.notes];
    } else {
      shots.push(shot);
    }
  }
  // Landmarks of joined pages were numbered per sheet: one id each.
  for (const shot of shots) shot.landmarks.forEach((landmark, index) => (landmark.id = `imp${index + 1}`));
  // Several sheets of one report: the highest "(n)" copy is the one to take.
  const byReport = new Map<string, ParsedHddShot[]>();
  for (const shot of shots) if (shot.reportNo) byReport.set(shot.reportNo, [...(byReport.get(shot.reportNo) ?? []), shot]);
  for (const group of byReport.values()) {
    if (group.length < 2) continue;
    const latest = [...group].sort((a, b) => revisionOf(b.sheetNames[0]) - revisionOf(a.sheetNames[0]))[0];
    for (const shot of group) {
      if (shot !== latest) shot.warnings.unshift(`Another copy of report ${shot.reportNo}; the latest is "${latest.sheetNames[0]}"`);
    }
  }
  return shots;
}
