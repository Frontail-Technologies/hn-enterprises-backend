import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@db";
import { materials, materialTransactions } from "@db/schema";

/**
 * Material the client issued, as Inventory records it ("Received from PBG" = pbg_issue entries of the
 * project): one SIV row per SIV no. (reference no.) and date, its materials mapped to the SIV columns.
 * Reversals / corrections net out (quantity_delta is summed). Read-only: change them in Inventory.
 */

/** Inventory material name -> SIV column, e.g. "63MM MDPE PIPE" -> mdpe63. */
export function sivKeyOf(name: string): string | undefined {
  const text = name.toUpperCase().replace(/\s+/g, " ");
  if (/MDPE|\bPE\b|HDPE/.test(text) && /PIPE/.test(text)) {
    const size = text.match(/\b(20|32|63|90|125)\s*MM\b|\b(20|32|63|90|125)MM/);
    const value = size?.[1] ?? size?.[2];
    if (value) return `mdpe${value}`;
  }
  if (/\bGI\b/.test(text) && /PIPE/.test(text)) {
    if (/1\/2|½|15\s*MM/.test(text)) return "giHalf";
    if (/3\/4|¾|20\s*MM/.test(text)) return "giThreeQuarter";
    if (/\b1\s*("|INCH|”)|25\s*MM/.test(text)) return "giOne";
  }
  if (/REGULATOR/.test(text)) {
    if (/6\s*BAR.*100/.test(text)) return "reg6to100";
    if (/6\s*BAR.*21/.test(text)) return "reg6to21";
    if (/100\s*MBAR.*21/.test(text)) return "reg100to21";
  }
  if (/METER/.test(text) && /CLAMP/.test(text)) return "meterClamps";
  if (/METER/.test(text) && /R\/H|RIGHT/.test(text)) return "meterRH";
  if (/METER/.test(text) && /L\/H|LEFT/.test(text)) return "meterLH";
  return undefined;
}

export type InventorySiv = {
  id: string;
  projectId: string;
  date: string | null;
  sivNo: string;
  quantities: Record<string, number>;
  remarks: string | null;
  source: "inventory";
  /** Materials received that have no SIV column (shown so nothing is lost silently). */
  unmapped: string[];
};

export async function inventorySivs(projectId: string): Promise<InventorySiv[]> {
  const rows = await getDb()
    .select({
      referenceNo: materialTransactions.referenceNo,
      date: sql<string>`to_char(${materialTransactions.transactionDate} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`,
      name: materials.name,
      quantity: sql<string>`sum(${materialTransactions.quantityDelta})`,
    })
    .from(materialTransactions)
    .innerJoin(materials, eq(materials.id, materialTransactions.materialId))
    .where(and(eq(materialTransactions.projectId, projectId), eq(materialTransactions.type, "pbg_issue")))
    .groupBy(materialTransactions.referenceNo, sql`2`, materials.name);
  const byKey = new Map<string, InventorySiv>();
  for (const row of rows) {
    const quantity = Number(row.quantity);
    if (!(quantity > 0)) continue;
    const sivNo = row.referenceNo?.trim() || "No SIV no.";
    const key = `${sivNo}|${row.date}`;
    const siv = byKey.get(key) ?? { id: `inventory:${key}`, projectId, date: row.date, sivNo, quantities: {}, remarks: "From Inventory (Received from PBG)", source: "inventory" as const, unmapped: [] };
    const column = sivKeyOf(row.name);
    if (column) siv.quantities[column] = (siv.quantities[column] ?? 0) + quantity;
    else siv.unmapped.push(`${row.name} ${quantity}`);
    byKey.set(key, siv);
  }
  return [...byKey.values()].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.sivNo.localeCompare(b.sivNo));
}

const sivKey = (sivNo: string) => sivNo.replace(/\s+/g, "").toUpperCase();

/** The project's typed / imported SIVs plus Inventory's; an Inventory SIV whose no. is already typed is left out. */
export function withInventorySivs<T extends { sivNo: string; date: string | null }>(typed: T[], inventory: InventorySiv[]) {
  const known = new Set(typed.map((siv) => sivKey(siv.sivNo)));
  return [...typed.map((siv) => ({ ...siv, source: "typed" as const })), ...inventory.filter((siv) => !known.has(sivKey(siv.sivNo)))].sort((a, b) =>
    (a.date ?? "").localeCompare(b.date ?? ""),
  );
}
