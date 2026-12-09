import { getDb, getDbClient } from "@db";
import { materials } from "@db/schema";
import { mdpeSignature } from "@modules/customers/customer-fittings";
import { normalizeKey } from "@modules/master-import/master-import.mapper";

/**
 * Adds the MDPE fittings to the stock master (category "MDPE Fittings", Nos, stock 0): the AS GRAPH
 * bill of material's sizes plus the customer form's old MDPE fields. A fitting the stock master
 * already has (same kind and size, any wording) is skipped. Safe to run again.
 *
 *   bun src/scripts/add-mdpe-materials.ts          (dry run: lists what it would add)
 *   bun src/scripts/add-mdpe-materials.ts --apply
 */
const MDPE_FITTINGS = [
  ...["125", "90", "63", "32", "20"].map((size) => `MDPE COUPLER ${size} MM`),
  ...["125X32", "90X32", "90", "63X32", "63X20", "32X20"].map((size) => `MDPE SADDLE ${size} MM`),
  ...["125X90", "90X63", "63X32", "32X20"].map((size) => `MDPE REDUCER COUPLER ${size} MM`),
  ...["125", "90", "63", "32", "20", "32X20"].map((size) => `MDPE TEE ${size} MM`),
  ...["90", "63", "32"].map((size) => `MDPE ELBOW ${size} MM`),
  ...["125", "90", "63", "32", "20"].map((size) => `MDPE END CAP ${size} MM`),
];

const apply = process.argv.includes("--apply");
const host = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").host;
  } catch {
    return "(unknown)";
  }
})();
console.info(`Database: ${host}${apply ? "" : " (dry run, add --apply to write)"}`);

const db = getDb();
const existing = await db.select({ name: materials.name, normalizedName: materials.normalizedName }).from(materials);
const bySignature = new Map(existing.map((row) => [mdpeSignature(row.name), row.name] as const).filter(([signature]) => signature));
const names = new Set(existing.map((row) => row.normalizedName));

const toAdd: string[] = [];
for (const name of MDPE_FITTINGS) {
  const already = bySignature.get(mdpeSignature(name)) ?? (names.has(normalizeKey(name)) ? name : null);
  if (already) console.info(`  skip  ${name}  (stock has "${already}")`);
  else toAdd.push(name);
}
for (const name of toAdd) console.info(`  add   ${name}`);
if (apply && toAdd.length) {
  await db.insert(materials).values(toAdd.map((name) => ({ name, normalizedName: normalizeKey(name), category: "MDPE Fittings", unit: "Nos" })));
}
console.info(`${toAdd.length} to add, ${MDPE_FITTINGS.length - toAdd.length} already in stock${apply ? " - added" : ""}.`);
await getDbClient().end();
