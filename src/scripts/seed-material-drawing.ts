import { eq, isNotNull } from "drizzle-orm";
import { getDb, getDbClient } from "@db";
import { customers, materials, type MaterialDrawing } from "@db/schema";
import { normalizeKey } from "@modules/master-import/master-import.mapper";

/**
 * Moves the isometric drawing's material onto the stock master (docs/MATERIALS_AND_SYMBOLS_PLAN.md):
 * 1. materials.drawing for the items the picker had in code (symbol, size, role, group) and for what
 *    the drawing counts by itself (GI pipe / elbow / tee, reducers, the meter's set);
 * 2. customers' isometric drawings: item steps point at the material ("m:<id>") instead of a code.
 * Catalogue items missing from the stock master are listed; with --create they are added (stock 0).
 * Only fills what is empty; safe to run again.
 *
 *   bun src/scripts/seed-material-drawing.ts            (dry run)
 *   bun src/scripts/seed-material-drawing.ts --apply [--create]
 */
type CatalogueRow = { code: string; kind: string; name: string; group: string; size?: string; replaces?: "elbow" | "tee" | "straight" };
const CATALOGUE: CatalogueRow[] = [{"code":"ballValve-1/2","kind":"valve","name":"1/2\" BALL VALVE","group":"Valves","size":"1/2"},{"code":"ballValve-3/4","kind":"valve","name":"3/4\" BALL VALVE","group":"Valves","size":"3/4"},{"code":"ballValve-1","kind":"valve","name":"1\" BALL VALVE","group":"Valves","size":"1"},{"code":"gasTap-1/2","kind":"appliance","name":"1/2\" GAS TAP (APPLIANCE VALVE)","group":"Valves","size":"1/2"},{"code":"regR16LP","kind":"regulator","name":"REGULATOR R 1.6G (L.P)","group":"Regulator & meter"},{"code":"regR25HP","kind":"regulator","name":"REGULATOR R 2.5G (H.P) 6KG-21MBAR","group":"Regulator & meter"},{"code":"regB10","kind":"regulator","name":"B 10 REGULATOR 6KG-100MBAR","group":"Regulator & meter"},{"code":"regB25","kind":"regulator","name":"B 25 REGULATOR 6KG-100MBAR","group":"Regulator & meter"},{"code":"meter","kind":"meter","name":"METER","group":"Regulator & meter"},{"code":"regBushing","kind":"accessory","name":"REGULATOR BRASS BUSHING G 1.6","group":"Regulator & meter"},{"code":"regAdaptor","kind":"accessory","name":"REGULATOR ADAPTOR 2.5 G","group":"Regulator & meter"},{"code":"coupling-1/2","kind":"socket","name":"1/2\" GI COUPLING","group":"Fittings","size":"1/2"},{"code":"coupling-3/4","kind":"socket","name":"3/4\" GI COUPLING","group":"Fittings","size":"3/4"},{"code":"coupling-1","kind":"socket","name":"1\" GI COUPLING","group":"Fittings","size":"1"},{"code":"union-1/2","kind":"union","name":"1/2\" UNION","group":"Fittings","size":"1/2"},{"code":"union-3/4","kind":"union","name":"3/4\" UNION","group":"Fittings","size":"3/4"},{"code":"union-1","kind":"union","name":"1\" UNION","group":"Fittings","size":"1"},{"code":"plug-1/2","kind":"plug","name":"1/2\" PLUG","group":"Fittings","size":"1/2"},{"code":"plug-3/4","kind":"plug","name":"3/4\" PLUG","group":"Fittings","size":"3/4"},{"code":"plug-1","kind":"plug","name":"1\" PLUG","group":"Fittings","size":"1"},{"code":"clamp-1/2","kind":"clamp","name":"1/2\" GI CLAMP","group":"Fittings","size":"1/2"},{"code":"clamp-3/4","kind":"clamp","name":"3/4\" GI CLAMP","group":"Fittings","size":"3/4"},{"code":"clamp-1","kind":"clamp","name":"1\" GI CLAMP","group":"Fittings","size":"1"},{"code":"heightClamp-3","kind":"clamp","name":"HEIGHT CLAMP 1/2\"x3\"","group":"Fittings","size":"1/2"},{"code":"heightClamp-4","kind":"clamp","name":"HEIGHT CLAMP 1/2\"x4\"","group":"Fittings","size":"1/2"},{"code":"heightClamp-6","kind":"clamp","name":"HEIGHT CLAMP 1/2\"x6\"","group":"Fittings","size":"1/2"},{"code":"nipple-1/2x2","kind":"nipple","name":"GI NIPPLE 1/2\"x2\"","group":"Nipples","size":"1/2"},{"code":"nipple-1/2x3","kind":"nipple","name":"GI NIPPLE 1/2\"x3\"","group":"Nipples","size":"1/2"},{"code":"nipple-1/2x4","kind":"nipple","name":"GI NIPPLE 1/2\"x4\"","group":"Nipples","size":"1/2"},{"code":"nipple-3/4x2","kind":"nipple","name":"GI NIPPLE 3/4\"x2\"","group":"Nipples","size":"3/4"},{"code":"nipple-3/4x3","kind":"nipple","name":"GI NIPPLE 3/4\"x3\"","group":"Nipples","size":"3/4"},{"code":"nipple-3/4x4","kind":"nipple","name":"GI NIPPLE 3/4\"x4\"","group":"Nipples","size":"3/4"},{"code":"nipple-3/4x6","kind":"nipple","name":"GI NIPPLE 3/4\"x6\"","group":"Nipples","size":"3/4"},{"code":"nipple-1x2","kind":"nipple","name":"GI NIPPLE 1\"x2\"","group":"Nipples","size":"1"},{"code":"nipple-1x3","kind":"nipple","name":"GI NIPPLE 1\"x3\"","group":"Nipples","size":"1"},{"code":"nipple-1x4","kind":"nipple","name":"GI NIPPLE 1\"x4\"","group":"Nipples","size":"1"},{"code":"nipple-1x5","kind":"nipple","name":"GI NIPPLE 1\"x5\"","group":"Nipples","size":"1"},{"code":"nipple-1.5x2","kind":"nipple","name":"GI NIPPLE 1.5\"x2\"","group":"Nipples"},{"code":"mfElbow-1/2","kind":"fitting","name":"1/2\" M/F ELBOW","group":"Joint fittings","size":"1/2","replaces":"elbow"},{"code":"mfElbow-3/4","kind":"fitting","name":"3/4\" M/F ELBOW","group":"Joint fittings","size":"3/4","replaces":"elbow"},{"code":"redElbow-3/4x1/2","kind":"fitting","name":"3/4\" - 1/2\" REDUCER ELBOW","group":"Joint fittings","size":"3/4","replaces":"elbow"},{"code":"redTee-3/4x1/2","kind":"fitting","name":"3/4\" - 1/2\" REDUCER TEE","group":"Joint fittings","size":"3/4","replaces":"tee"},{"code":"redTee-1x1/2","kind":"fitting","name":"1X1/2\" GI RED TEE","group":"Joint fittings","size":"1","replaces":"tee"},{"code":"redTee-1x3/4","kind":"fitting","name":"1X3/4\" GI RED TEE","group":"Joint fittings","size":"1","replaces":"tee"},{"code":"redCoupler-3/4x1/2","kind":"fitting","name":"3/4\" - 1/2\" REDUCER COUPLER","group":"Joint fittings","size":"3/4","replaces":"straight"},{"code":"redSocket-1.5x3/4","kind":"fitting","name":"REDUCER SOCKET 1.5\"-3/4\"","group":"Joint fittings","size":"3/4","replaces":"straight"},{"code":"redElbow-1x1/2","kind":"fitting","name":"1\" - 1/2\" REDUCER ELBOW","group":"Joint fittings","size":"1","replaces":"elbow"},{"code":"redElbow-1x3/4","kind":"fitting","name":"1\" - 3/4\" REDUCER ELBOW","group":"Joint fittings","size":"1","replaces":"elbow"},{"code":"redSocket-1x1/2","kind":"fitting","name":"1\" - 1/2\" REDUCER SOCKET","group":"Joint fittings","size":"1","replaces":"straight"},{"code":"redSocket-1x3/4","kind":"fitting","name":"1\" - 3/4\" REDUCER SOCKET","group":"Joint fittings","size":"1","replaces":"straight"},{"code":"redTee-3/4x1","kind":"fitting","name":"3/4\" X 1\" REDUCER TEE","group":"Joint fittings","size":"3/4","replaces":"tee"},{"code":"gutka-1/2","kind":"gutka","name":"GUTKA 1/2\"","group":"Supports & guard","size":"1/2"},{"code":"gutka-3/4","kind":"gutka","name":"GUTKA 3/4\"","group":"Supports & guard","size":"3/4"},{"code":"gutka-1","kind":"gutka","name":"GUTKA 1\"","group":"Supports & guard","size":"1"},{"code":"rccGuard","kind":"rccGuard","name":"RCC GUARD","group":"Supports & guard"}];

const SIZES: [string, string][] = [["1/2", '1/2"'], ["3/4", '3/4"'], ["1", '1"']];
const AUTO: { name: string; auto: NonNullable<MaterialDrawing["auto"]>; size?: string; toSize?: string }[] = [
  ...SIZES.map(([size, label]) => ({ name: `${label} GI PIPE`, auto: "giPipe" as const, size })),
  ...SIZES.map(([size, label]) => ({ name: `${label} GI ELBOW`, auto: "giElbow" as const, size })),
  ...SIZES.map(([size, label]) => ({ name: `${label} GI TEE`, auto: "giTee" as const, size })),
  { name: '3/4" - 1/2" REDUCER COUPLER', auto: "reducerSocket", size: "3/4", toSize: "1/2" },
  { name: '1" - 3/4" REDUCER SOCKET', auto: "reducerSocket", size: "1", toSize: "3/4" },
  { name: '1" - 1/2" REDUCER SOCKET', auto: "reducerSocket", size: "1", toSize: "1/2" },
  { name: '3/4" - 1/2" REDUCER ELBOW', auto: "reducerElbow", size: "3/4", toSize: "1/2" },
  { name: '1" - 1/2" REDUCER ELBOW', auto: "reducerElbow", size: "1", toSize: "1/2" },
  { name: '1" - 3/4" REDUCER ELBOW', auto: "reducerElbow", size: "1", toSize: "3/4" },
  { name: '3/4" - 1/2" REDUCER TEE', auto: "reducerTee", size: "3/4", toSize: "1/2" },
  { name: '1X1/2" GI RED TEE', auto: "reducerTee", size: "1", toSize: "1/2" },
  { name: '1X3/4" GI RED TEE', auto: "reducerTee", size: "1", toSize: "3/4" },
  { name: '3/4" X 1" REDUCER TEE', auto: "reducerTee", size: "3/4", toSize: "1" },
  { name: "METER ADAPTER G 1.6 (SET)", auto: "meterAdapter" },
  { name: "METER CLAMP", auto: "meterClamp" },
  { name: "WARNING PLATE 3MM", auto: "warningPlate" },
];

/** The tag letters a joint fitting shows (as fittingTag in the app). */
const tag = (code: string) =>
  code.startsWith("mfElbow") ? "MF" : code.startsWith("redElbow") ? "RE" : code.startsWith("redTee") ? "RT" : code.startsWith("redCoupler") ? "RC" : code.startsWith("redSocket") ? "RS" : "F";
const symbolOf = (row: CatalogueRow) => (row.kind === "fitting" ? `builtin:fitting:${tag(row.code)}` : `builtin:${row.kind}`);
const categoryOf = (group: string) =>
  group === "Valves" || group === "Regulator & meter" ? "Isolation Valves & Regulators" : group === "Supports & guard" ? "Fittings & Accessories" : "GI Pipes & Fittings";

const apply = process.argv.includes("--apply");
const create = process.argv.includes("--create");
const host = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").host;
  } catch {
    return "(unknown)";
  }
})();
console.info(`Database: ${host}${apply ? "" : " (dry run, add --apply to write)"}`);

const db = getDb();
const stock = await db.select({ id: materials.id, name: materials.name, normalizedName: materials.normalizedName, drawing: materials.drawing }).from(materials);
const byKey = new Map(stock.map((row) => [row.normalizedName, row]));

// 1. What each material is on the drawing.
const wanted = new Map<string, { name: string; drawing: MaterialDrawing }>();
for (const row of CATALOGUE) {
  wanted.set(normalizeKey(row.name), {
    name: row.name,
    drawing: { symbol: symbolOf(row), ...(row.size ? { size: row.size } : {}), role: row.replaces ?? "onPipe", group: row.group },
  });
}
for (const row of AUTO) {
  const key = normalizeKey(row.name);
  const current = wanted.get(key);
  const extra = { auto: row.auto, ...(row.size ? { size: row.size } : {}), ...(row.toSize ? { toSize: row.toSize } : {}) };
  wanted.set(key, {
    name: row.name,
    // Counted by the drawing only (pipe, plain elbows / tees, the meter's set): not in the picker.
    drawing: current ? { ...current.drawing, ...extra } : { symbol: "builtin:auto", role: "onPipe", group: "Counted by the drawing", ...extra },
  });
}

const missing: string[] = [];
let set = 0;
for (const [key, item] of wanted) {
  let material = byKey.get(key);
  if (!material) {
    missing.push(item.name);
    if (!(apply && create)) continue;
    const [row] = await db
      .insert(materials)
      .values({ name: item.name, normalizedName: key, category: categoryOf(item.drawing.group), unit: item.drawing.auto === "giPipe" ? "Mtr" : "Nos", drawing: item.drawing })
      .returning({ id: materials.id, name: materials.name, normalizedName: materials.normalizedName, drawing: materials.drawing });
    byKey.set(key, row);
    continue;
  }
  if (material.drawing) continue;
  set += 1;
  if (apply) await db.update(materials).set({ drawing: item.drawing }).where(eq(materials.id, material.id));
  material = { ...material, drawing: item.drawing };
}
console.info(`Materials given their drawing settings: ${set}${apply ? "" : " (would be)"}.`);
console.info(`Not in the stock master (${missing.length})${create && apply ? " - added" : create ? " - would be added" : ""}:${missing.map((name) => `\n  ${name}`).join("")}`);

// 2. Drawing steps: catalogue code -> material id.
const idByCode = new Map<string, string>();
for (const row of CATALOGUE) {
  const material = byKey.get(normalizeKey(row.name));
  if (material) idByCode.set(row.code, material.id);
}
const drawings = await db.select({ id: customers.id, drawing: customers.isometricDrawing }).from(customers).where(isNotNull(customers.isometricDrawing));
let changedDrawings = 0;
let changedSteps = 0;
const unmatchedCodes = new Map<string, number>();
for (const customer of drawings) {
  const steps = ((customer.drawing as { steps?: { kind: string; variant?: string }[] } | null)?.steps ?? []) as { kind: string; variant?: string }[];
  let changed = false;
  const next = steps.map((step) => {
    const code = step.variant;
    if (!code || code.startsWith("m:")) return step;
    const id = code.startsWith("stock:") ? byKey.get(normalizeKey(code.slice(6)))?.id : idByCode.get(code);
    if (!id) {
      if (CATALOGUE.some((row) => row.code === code) || code.startsWith("stock:")) unmatchedCodes.set(code, (unmatchedCodes.get(code) ?? 0) + 1);
      return step;
    }
    changed = true;
    changedSteps += 1;
    return { ...step, variant: `m:${id}` };
  });
  if (!changed) continue;
  changedDrawings += 1;
  if (apply) await db.update(customers).set({ isometricDrawing: { ...(customer.drawing as object), steps: next } as typeof customer.drawing }).where(eq(customers.id, customer.id));
}
console.info(`Drawings: ${changedDrawings} of ${drawings.length} ${apply ? "moved" : "would move"} to material ids (${changedSteps} items).`);
if (unmatchedCodes.size) console.info(`Items whose material is not in the stock master (left as they are):${[...unmatchedCodes].map(([code, n]) => `\n  ${code} x${n}`).join("")}`);
await getDbClient().end();
