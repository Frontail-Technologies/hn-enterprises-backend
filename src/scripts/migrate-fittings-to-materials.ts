import { eq, isNotNull, or } from "drizzle-orm";
import { getDb, getDbClient } from "@db";
import { customers, materials } from "@db/schema";
import { mdpeSignature, normalizeFittingsSection, normalizeMdpeSection } from "@modules/customers/customer-fittings";

/**
 * Moves every customer's old fixed fitting fields (teeHalfInch, nipple2Inch...) into the
 * materials list (`fittingsAccessories.materials`, stock-master names), and the same for the MDPE
 * fittings (`mdpeFittings.materials`: an old field takes the name of the stock material of the
 * same kind and size, e.g. "MDPE SADDLE 63MM X 32MM", when there is exactly one). Safe to run again.
 *
 *   bun src/scripts/migrate-fittings-to-materials.ts          (dry run: counts only)
 *   bun src/scripts/migrate-fittings-to-materials.ts --apply
 */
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
const rows = await db
  .select({ id: customers.id, fittings: customers.fittingsAccessories, mdpe: customers.mdpeFittings })
  .from(customers)
  .where(or(isNotNull(customers.fittingsAccessories), isNotNull(customers.mdpeFittings)));

// MDPE: the stock master's name for each kind + size (only when one material has it).
const stockBySignature = new Map<string, string | null>();
for (const { name } of await db.select({ name: materials.name }).from(materials)) {
  const signature = mdpeSignature(name);
  if (signature) stockBySignature.set(signature, stockBySignature.has(signature) ? null : name);
}
const toStockNames = (section: Record<string, unknown>) => {
  const list = section.materials as Record<string, string> | undefined;
  if (!list) return section;
  const renamed: Record<string, string> = {};
  for (const [name, qty] of Object.entries(list)) {
    const signature = mdpeSignature(name);
    const stock = signature ? stockBySignature.get(signature) : null;
    const target = stock ?? name;
    renamed[target] = renamed[target] ? String((Number(renamed[target]) || 0) + (Number(qty) || 0)) : qty;
  }
  return { ...section, materials: renamed };
};

let changed = 0;
let mdpeChanged = 0;
for (const row of rows) {
  const set: { fittingsAccessories?: typeof row.fittings; mdpeFittings?: typeof row.mdpe } = {};
  if (row.fittings) {
    const before = row.fittings as Record<string, unknown>;
    const after = normalizeFittingsSection(before);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changed += 1;
      set.fittingsAccessories = after as typeof row.fittings;
    }
  }
  if (row.mdpe) {
    const before = row.mdpe as Record<string, unknown>;
    // Only old fields are renamed to stock names; a list made in the new form stays as typed.
    const after = before.materials ? normalizeMdpeSection(before) : toStockNames(normalizeMdpeSection(before));
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      mdpeChanged += 1;
      set.mdpeFittings = after as typeof row.mdpe;
    }
  }
  if (apply && Object.keys(set).length) await db.update(customers).set(set).where(eq(customers.id, row.id));
}
const verb = apply ? "moved to the materials list" : "would change";
console.info(`${rows.length} customers with fittings: ${changed} fittings, ${mdpeChanged} MDPE fittings ${verb}.`);
await getDbClient().end();
