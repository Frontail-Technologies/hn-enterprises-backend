import { fittingMaterials, mdpeMaterials, mdpeSignature } from "./customer-fittings";
import { valveFieldOf, valveQuantities } from "./customer-valves";

/** One material of the isometric drawing (the desktop counts them; saved with the drawing). */
export type DrawingStockItem = { name: string; qty: number; unit: string };

type Section = Record<string, unknown> | null | undefined;
export type MaterialSections = {
  fittingsAccessories?: unknown;
  valvesRegulators?: unknown;
  mdpeFittings?: unknown;
  isometricDrawing?: { steps?: unknown[]; materials?: DrawingStockItem[] } | null;
  /** GC: "4 MTR Under GC" + "4 MTR Above GC" are the 20 mm MDPE pipe the customer's connection used. */
  lmcPipelineWork?: unknown;
};
export type WantedMaterial = { name: string; qty: number; unit: string; valveField?: string; mdpe?: boolean };
type StockItem = { id: string; name: string; unit: string; archivedAt?: Date | null };

export const materialKey = (name: string) => name.replace(/\s+/g, "").toLowerCase();
const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * What a customer's work used, each material once: the GI fittings and valves, the GC / MDPE
 * fittings, and from the drawing what those lists don't have (the GI pipe, mostly). Where both have
 * a material the customer's list counts, also when it says 0. The drawing's GI elbows typed as M/F
 * elbows are the same elbows.
 */
export function customerMaterials(sections: MaterialSections, drawingItems: DrawingStockItem[] = sections.isometricDrawing?.materials ?? []): WantedMaterial[] {
  const out = new Map<string, WantedMaterial>();
  const add = (item: WantedMaterial) => {
    const key = materialKey(item.name);
    if (!key || !Number.isFinite(item.qty) || item.qty < 0) return;
    const current = out.get(key);
    out.set(key, current ? { ...current, qty: round(current.qty + item.qty) } : { ...item, qty: round(item.qty) });
  };
  const drawn = drawingItems.filter((item) => item.name?.trim());

  for (const valve of valveQuantities(sections.valvesRegulators as Section)) {
    // The drawing names the exact valve picked.
    const name = drawn.find((item) => valveFieldOf(item.name) === valve.field)?.name ?? valve.name;
    add({ name, qty: valve.qty, unit: "Nos", valveField: valve.field });
  }
  for (const [name, qty] of Object.entries(fittingMaterials(sections.fittingsAccessories as Section))) add({ name, qty: Number(qty), unit: "Nos" });
  for (const [name, qty] of Object.entries(mdpeMaterials(sections.mdpeFittings as Section))) add({ name, qty: Number(qty), unit: "Nos", mdpe: true });

  const listed = new Set(out.keys());
  const valveFields = new Set([...out.values()].map((item) => item.valveField).filter(Boolean));
  const drawnKeys = new Set(drawn.map((item) => materialKey(item.name)));
  for (const item of drawn) {
    const key = materialKey(item.name);
    const field = valveFieldOf(item.name);
    const twin = materialKey(item.name.replace(/GI\s*ELBOW/i, "M/F ELBOW"));
    if (listed.has(key) || (field && valveFields.has(field))) continue;
    if (twin !== key && listed.has(twin) && !drawnKeys.has(twin)) continue;
    add({ name: item.name.trim(), qty: Number(item.qty), unit: item.unit });
  }
  return [...out.values()].filter((item) => item.qty > 0);
}

/** The stock-master item of a material: by name; a valve by its field, a GC fitting by kind and sizes. */
export function stockItemOf(item: WantedMaterial, stock: StockItem[]): StockItem | undefined {
  const key = materialKey(item.name);
  const exact = stock.find((row) => materialKey(row.name) === key);
  if (exact) return exact;
  const active = stock.filter((row) => !row.archivedAt);
  if (item.valveField) return active.find((row) => valveFieldOf(row.name) === item.valveField);
  const signature = item.mdpe ? mdpeSignature(item.name) : null;
  if (!signature) return undefined;
  const same = active.filter((row) => /MDPE|SADDLE|END\s*CAP|\d\s*MM\b/i.test(row.name) && mdpeSignature(row.name) === signature);
  return same.length === 1 ? same[0] : undefined;
}

const metres = (value: unknown) => {
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/** The 20 mm MDPE pipe of the customer's GC: Under GC + Above GC metres. */
export function pipeMetres(sections: MaterialSections) {
  const gc = (sections.lmcPipelineWork ?? {}) as Record<string, unknown>;
  return round(metres(gc.fourMetresUnderGc) + metres(gc.fourMetresAboveGc));
}

/** Whether the customer has GC material: the 20 mm pipe or GC fittings. */
export const hasGcMaterial = (sections: MaterialSections) => pipeMetres(sections) > 0 || customerMaterials(sections, []).some((item) => item.mdpe);

/** Whether this save filled in or changed Under / Above GC (a new customer: whether it has them). */
export function pipeChanged(before: MaterialSections | null, after: MaterialSections) {
  if (!before) return pipeMetres(after) > 0;
  const gc = (sections: MaterialSections) => (sections.lmcPipelineWork ?? {}) as Record<string, unknown>;
  return metres(gc(before).fourMetresUnderGc) !== metres(gc(after).fourMetresUnderGc) || metres(gc(before).fourMetresAboveGc) !== metres(gc(after).fourMetresAboveGc);
}

/** The stock master's 20 mm MDPE pipe: "20MM MDPE PIPE", else the one active item named like it. */
export function pipeStockItem<T extends StockItem>(stock: T[]): T | undefined {
  const exact = stock.find((row) => materialKey(row.name) === "20mmmdpepipe" && !row.archivedAt);
  if (exact) return exact;
  const like = stock.filter((row) => !row.archivedAt && /\b20\s*MM\b/i.test(row.name) && /MDPE/i.test(row.name) && /PIPE/i.test(row.name) && !/SADDLE|COUPLER|TEE|ELBOW|REDUCER|CAP|VALVE/i.test(row.name));
  return like.length === 1 ? like[0] : undefined;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Who did the customer's GC, when it is said on the GC tab (blank: the customer's plumber). */
export function gcDoneBy(sections: MaterialSections) {
  const gc = (sections.lmcPipelineWork ?? {}) as Record<string, unknown>;
  return { plumberId: text(gc.gcPlumberId), supervisorId: text(gc.gcSupervisorId) };
}

/** Whether a save changed the material, the 20 mm pipe, who did the GC or the plumber (a new phone number doesn't touch the stock). */
export function materialsChanged(
  before: (MaterialSections & { plumberId: string | null }) | null,
  after: MaterialSections & { plumberId: string | null },
) {
  const print = (row: MaterialSections & { plumberId: string | null }) =>
    JSON.stringify([row.plumberId, customerMaterials(row).map((item) => [materialKey(item.name), item.qty]).sort()]);
  if (pipeChanged(before, after)) return true;
  if (before && hasGcMaterial(after)) {
    const [was, now] = [gcDoneBy(before), gcDoneBy(after)];
    if (was.plumberId !== now.plumberId || was.supervisorId !== now.supervisorId) return true;
  }
  return before ? print(before) !== print(after) : customerMaterials(after).length > 0;
}
