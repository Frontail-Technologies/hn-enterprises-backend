import { eq, isNotNull } from "drizzle-orm";
import { getDb, getDbClient } from "@db";
import { customers } from "@db/schema";
import { normalizeFittingsSection } from "@modules/customers/customer-fittings";

/**
 * Moves every customer's old fixed fitting fields (teeHalfInch, nipple2Inch...) into the
 * materials list (`fittingsAccessories.materials`, stock-master names). Safe to run again.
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
const rows = await db.select({ id: customers.id, fittings: customers.fittingsAccessories }).from(customers).where(isNotNull(customers.fittingsAccessories));
let changed = 0;
for (const row of rows) {
  const before = (row.fittings ?? {}) as Record<string, unknown>;
  const after = normalizeFittingsSection(before);
  if (JSON.stringify(before) === JSON.stringify(after)) continue;
  changed += 1;
  if (apply) await db.update(customers).set({ fittingsAccessories: after as typeof row.fittings }).where(eq(customers.id, row.id));
}
console.info(`${rows.length} customers with fittings, ${changed} ${apply ? "moved to the materials list" : "would change"}.`);
await getDbClient().end();
