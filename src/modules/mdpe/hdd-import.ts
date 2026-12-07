import ExcelJS from "exceljs";
import type { HddRod, MdpePipeSize } from "@db/schema";

/** One shot read from the client's "HDD DRILL PATH" workbook (one sheet per shot, long shots over two). */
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

/** "09/08/2025" / "09-01-2025" -> "2025-08-09"; anything else as typed. */
export function dayFirstDate(value: string) {
  const match = value.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (!match) return value.trim();
  return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

function parseSheet(sheet: ExcelJS.Worksheet): ParsedHddShot | null {
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    rows.push(values.map(text));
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

  const rods: HddRod[] = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const no = num(row[noCol] ?? "");
    const depth = num(row[depthCol] ?? "");
    if (!Number.isFinite(no) || !Number.isFinite(depth)) continue;
    const distance = num(row[distanceCol] ?? "");
    rods.push({ no, distance: Number.isFinite(distance) ? distance : no * 3, angle: (row[angleCol] ?? "").trim(), depth });
  }
  if (!rods.length) return null;

  const poLine = after(/^\s*\d*\.?\s*PO\s*NO\s*&?\s*DATE/i, cells);
  const poDate = poLine.match(/dated?\s*([\d./-]+)/i)?.[1] ?? "";
  return {
    sheetNames: [sheet.name],
    shotNo: firstNumber(after(/^\s*\d*\.?\s*SHOT\s*NO/i, cells)) || "",
    date: dayFirstDate(after(/^\s*\d*\.?\s*Date/i, cells)),
    pipeSize: pipeSizeOf(after(/^\s*\d*\.?\s*PIPE\s*DIA/i, cells)),
    location: after(/^\s*\d*\.?\s*LOCATION/i, cells),
    area: after(/^\s*\d*\.?\s*AREA/i, cells),
    totalLengthMetres: firstNumber(after(/^\s*\d*\.?\s*Total\s*Length/i, cells)),
    hddLengthMetres: firstNumber(after(/^\s*\d*\.?\s*HDD\s*Length/i, cells)),
    poNumber: poLine.replace(/dated?.*$/i, "").trim(),
    poDate: dayFirstDate(poDate),
    client: after(/^\s*\d*\.?\s*Client\s*:?-?/i, cells).replace(/^[-:]+\s*/, ""),
    tpia: after(/^\s*\d*\.?\s*TPIA/i, cells),
    contractor: after(/^\s*\d*\.?\s*Contractor\s*Name/i, cells),
    rods,
  };
}

/**
 * Every sheet of the workbook that has a rod table. A sheet whose first rod carries on from the
 * sheet before it ("PAGE 02 OF 02", same date and location) is joined onto that shot.
 */
export async function parseHddWorkbook(buffer: Buffer): Promise<ParsedHddShot[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const shots: ParsedHddShot[] = [];
  for (const sheet of workbook.worksheets) {
    const shot = parseSheet(sheet);
    if (!shot) continue;
    const previous = shots.at(-1);
    // Page 2 of a shot: its rods carry on from the last sheet's, on the same day and road.
    const continues =
      previous &&
      shot.rods[0].no > 1 &&
      shot.rods[0].no === (previous.rods.at(-1)?.no ?? 0) + 1 &&
      shot.date === previous.date &&
      shot.location === previous.location;
    if (continues) {
      previous.rods.push(...shot.rods);
      previous.sheetNames.push(sheet.name);
    } else {
      shots.push(shot);
    }
  }
  return shots;
}
