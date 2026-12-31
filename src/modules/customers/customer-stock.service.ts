import { and, eq, inArray, ne, or, isNull, sql } from "drizzle-orm";
import { getDb } from "@db";
import { customers, materials, materialTransactions, plumbers, users } from "@db/schema";
import { assertCustomerAccess, ensureProjectMembers } from "@modules/projects/project-access.service";
import { heldSource, reversalOf } from "@modules/materials/materials.service";
import { auditService } from "@services";
import type { AuthTokenPayload } from "@types";
import { customerMaterials, gcDoneBy, hasGcMaterial, materialsChanged, pipeChanged, pipeMetres, pipeStockItem, stockItemOf, type DrawingStockItem, type MaterialSections } from "./customer-materials";

/**
 * Who took the material from the store: a plumber (their plumber balance), the customer's own
 * plumber unless another is picked. A supervisor only goes on the entry by name, as in the issue form.
 */
export type DrawingStockHolder = {
  plumberId?: string;
  supervisorId?: string;
  /** Who did the GC: the GC pipe and fittings go to them ("" = the same plumber; left out = as saved on the customer). */
  gcPlumberId?: string;
  gcSupervisorId?: string;
};

export type DrawingStockRow = {
  name: string;
  unit: string;
  qty: number;
  /** The stock master item it was matched to (by name); null: not in the master. */
  materialId: string | null;
  /** What the plumber holds of it (issued - returned - consumed), not counting this customer's own entries. */
  held: number;
  /** How much more has to be issued to the plumber for this ("kitna laana hai"). */
  short: number;
  /** The 20 mm MDPE pipe from the GC (Under + Above GC), shown apart in the preview. */
  pipe?: boolean;
  /** GC material (the pipe, GC fittings): the GC plumber's, when one is named. */
  gc?: boolean;
  /** Whose balance it comes from. */
  plumberName?: string;
};

/**
 * The 20 mm MDPE pipe of the customer's GC, on its own: entered only going forward (see matchStock).
 * `entered`: this customer has a pipe entry already; `included`: it is (or would be) in the stock;
 * `byHand`: entered by hand for this customer, so it is left out.
 */
export type PipeStock = { name: string; unit: string; qty: number; materialId: string | null; held: number; short: number; entered: boolean; included: boolean; byHand: boolean };

/** What a save did to the stock, for the message on screen. */
export type StockEntryResult = {
  /** byHand: the same material was already entered by hand for this customer, so nothing was entered. */
  state: "entered" | "unchanged" | "noPlumber" | "byHand" | "failed";
  plumberName?: string | null;
  /** Entries made, and entries taken back (changed or removed material). */
  posted?: number;
  removed?: number;
  /** Not in the stock master: left out. */
  missing?: string[];
  short?: { name: string; qty: number; unit: string; plumberName?: string }[];
  /** The GC plumber, when the GC material went to someone else than the customer's plumber. */
  gcPlumberName?: string;
  /** GI material left out: only the GC plumber is known, the customer has none. */
  noPlumberFor?: string[];
  byHand?: string[];
  /** The 20 mm pipe was entered by hand for this customer: left out (the rest went in). */
  pipeByHand?: string;
  /**
   * The 20 mm pipe has metres but wasn't entered by this save (the plumber was only now set on a
   * customer saved without one, or a hand-entered material stopped the whole entry): enter it with
   * the button, ticked.
   */
  pipeNotEntered?: string;
};

/** The reference every consumption entered for a customer's material carries (drawing button or save). */
const referenceFor = (customerId: string) => `ISO-${customerId}`;
/** Entered with the button, for a plumber who may not be the customer's. */
const BUTTON_REMARK = "From the isometric drawing";
const SAVE_REMARK = "From the customer's material";
/** GC material entered for the plumber named on the GC tab (never taken for a plumber picked with the button). */
const GC_REMARK = "From the customer's GC";
const SHORT_REMARK = "Saved with short stock: issue to the plumber pending";
const round = (value: number) => Math.round(value * 1000) / 1000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Still in effect: not an undo row, and not undone (an edit undoes the original and adds a corrected row). */
const LIVE = sql`(${materialTransactions.linkType} IS NULL OR ${materialTransactions.linkType} <> 'reversal') AND NOT EXISTS (SELECT 1 FROM material_transactions AS undo WHERE undo.related_transaction_id = ${materialTransactions.id} AND undo.link_type = 'reversal')`;

/**
 * Brings the customer's consumption entries in line with their material (see customerMaterials):
 * what is unchanged stays, the rest is taken back and entered again. One transaction, one customer
 * at a time, so two saves can't both enter. Short stock doesn't stop it: the entry carries a note.
 */
async function matchStock(
  customerId: string,
  currentUser: AuthTokenPayload,
  options: {
    items?: DrawingStockItem[];
    holder?: DrawingStockHolder;
    confirm: boolean;
    button: boolean;
    /** A save: whether it filled in or changed Under / Above GC (the 20 mm pipe). */
    pipeChanged?: boolean;
    /** The button: the admin's choice for the 20 mm pipe (default: yes if it was entered before). */
    includePipe?: boolean;
  },
) {
  const db = getDb();
  const { holder = {}, confirm, button } = options;
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`customer-stock:${customerId}`}))`);
    const [customer] = await tx.select().from(customers).where(eq(customers.id, customerId)).limit(1);
    if (!customer) throw new Error("Customer not found");

    const reference = referenceFor(customerId);
    const earlier = await tx
      .select()
      .from(materialTransactions)
      .where(and(eq(materialTransactions.customerId, customerId), eq(materialTransactions.type, "consumption"), eq(materialTransactions.referenceNo, reference), LIVE));

    // A plumber picked with the button keeps the entries when the customer is saved later.
    const picked = button ? undefined : earlier.find((row) => row.plumberId && row.plumberId !== customer.plumberId && row.remarks?.startsWith(BUTTON_REMARK))?.plumberId;
    const giPlumberId = holder.plumberId || picked || customer.plumberId || earlier.find((row) => !row.remarks?.startsWith(GC_REMARK))?.plumberId;
    const plumberOf = async (id: string) => (UUID.test(id) ? (await tx.select({ id: plumbers.id, name: plumbers.name }).from(plumbers).where(eq(plumbers.id, id)).limit(1))[0] : undefined);
    const supervisorOf = async (id: string) => {
      const [row] = UUID.test(id) ? await tx.select({ id: users.id, name: users.name, role: users.role }).from(users).where(eq(users.id, id)).limit(1) : [];
      return row?.role === "supervisor" ? { id: row.id, name: row.name } : null;
    };
    // Who did the GC, as said on the GC tab: the GC pipe and fittings are theirs. One who was deleted since counts as blank.
    const saidGc = gcDoneBy(customer as MaterialSections);
    const gcPlumberId = holder.gcPlumberId ?? saidGc.plumberId;
    const gcPlumber = gcPlumberId ? ((await plumberOf(gcPlumberId)) ?? null) : null;
    if (holder.gcPlumberId && !gcPlumber) throw new Error("Plumber not found");
    const gcSupervisorId = holder.gcSupervisorId ?? saidGc.supervisorId;
    const gcSupervisor = gcSupervisorId ? await supervisorOf(gcSupervisorId) : null;
    if (holder.gcSupervisorId && !gcSupervisor) throw new Error("Supervisor not found");
    if (!giPlumberId && !gcPlumber) return { customer, plumber: null };
    const giPlumber = giPlumberId ? ((await plumberOf(giPlumberId)) ?? null) : null;
    if (giPlumberId && !giPlumber) throw new Error("Plumber not found");
    const plumber = (giPlumber ?? gcPlumber)!;
    const supervisor = holder.supervisorId ? await supervisorOf(holder.supervisorId) : null;
    if (holder.supervisorId && !supervisor) throw new Error("Supervisor not found");
    const holderOf = (row: { gc?: boolean }) => (row.gc && gcPlumber ? gcPlumber : plumber);
    /** The supervisor named on an entry; the GC plumber's entries only ever carry the GC supervisor. */
    const nameOn = (row: { gc?: boolean }) => (row.gc && gcPlumber ? gcSupervisor : row.gc && gcSupervisor ? gcSupervisor : supervisor);

    const drawing = customer.isometricDrawing;
    const allWanted = customerMaterials(customer as MaterialSections, options.items ?? drawing?.materials ?? []);
    // Only the GC plumber is known: the GI material waits for the customer's plumber.
    const wanted = giPlumber ? allWanted : allWanted.filter((item) => item.mdpe);
    const noPlumberFor = allWanted.filter((item) => !wanted.includes(item)).map((item) => item.name);
    const pipeQty = pipeMetres(customer as MaterialSections);
    const stock = await tx.select({ id: materials.id, name: materials.name, unit: materials.unit, archivedAt: materials.archivedAt }).from(materials).orderBy(materials.name);
    // Two names of one stock item add up.
    const byMaterial = new Map<string, DrawingStockRow>();
    const rows: DrawingStockRow[] = [];
    for (const item of wanted) {
      const material = stockItemOf(item, stock);
      const same = material && byMaterial.get(material.id);
      if (same) {
        same.qty = round(same.qty + item.qty);
        continue;
      }
      const row: DrawingStockRow = { name: material?.name ?? item.name, unit: material?.unit ?? item.unit, qty: item.qty, materialId: material?.id ?? null, held: 0, short: 0, gc: Boolean(item.mdpe) };
      if (material) byMaterial.set(material.id, row);
      rows.push(row);
    }

    // The 20 mm MDPE pipe (Under + Above GC), going forward only. A save enters it when it filled in
    // or changed those metres, or when this customer has a pipe entry already (that entry then follows
    // the metres, and goes at 0). Old customers aren't swept in by a fitting or plumber change; the
    // button shows it apart for the admin to decide. A pipe entered by hand for the customer is left out.
    const pipeItem = pipeStockItem(stock);
    const pipeListed = pipeItem ? byMaterial.has(pipeItem.id) : false; // picked in a list: the list counts
    const pipeEntered = pipeItem ? earlier.some((entry) => entry.materialId === pipeItem.id) : false;
    const [pipeHand] = pipeItem
      ? await tx
          .select({ id: materialTransactions.id })
          .from(materialTransactions)
          .where(
            and(
              eq(materialTransactions.customerId, customerId),
              inArray(materialTransactions.type, ["consumption", "pbg_consumption"]),
              eq(materialTransactions.materialId, pipeItem.id),
              or(isNull(materialTransactions.referenceNo), ne(materialTransactions.referenceNo, reference)),
              LIVE,
            ),
          )
          .limit(1)
      : [];
    const pipeWanted = button ? (options.includePipe ?? pipeEntered) : Boolean(options.pipeChanged) || pipeEntered;
    const pipeIncluded = Boolean(pipeItem) && !pipeListed && !pipeHand && pipeWanted;
    const pipeRow: DrawingStockRow | null =
      pipeItem && !pipeListed && (pipeQty > 0 || pipeEntered) ? { name: pipeItem.name, unit: pipeItem.unit, qty: pipeQty, materialId: pipeItem.id, held: 0, short: 0, pipe: true, gc: true } : null;
    if (pipeRow && pipeIncluded && pipeQty > 0) {
      byMaterial.set(pipeItem!.id, pipeRow);
      rows.push(pipeRow);
    }
    // Not wanted this time: its entry (if any) is left as it is, not taken back.
    const untouched = new Set<string>(pipeItem && !pipeIncluded && !pipeListed ? [pipeItem.id] : []);
    const ids = [...byMaterial.keys()];
    const heldIds = [...new Set([...ids, ...(pipeRow?.materialId ? [pipeRow.materialId] : [])])];

    const holdings = heldIds.length
      ? await tx
          .select({
            materialId: materialTransactions.materialId,
            plumberId: materialTransactions.plumberId,
            held: sql<string>`coalesce(sum(CASE ${materialTransactions.type}
              WHEN 'issue' THEN ${materialTransactions.quantity}
              WHEN 'return' THEN -${materialTransactions.quantity}
              WHEN 'consumption' THEN -${materialTransactions.quantity}
              WHEN 'pbg_consumption' THEN -${materialTransactions.quantity}
              WHEN 'adjustment' THEN ${materialTransactions.quantityDelta}
              ELSE 0 END), 0)`,
          })
          .from(materialTransactions)
          .where(and(inArray(materialTransactions.plumberId, [...new Set([plumber.id, gcPlumber?.id ?? plumber.id])]), inArray(materialTransactions.materialId, heldIds)))
          .groupBy(materialTransactions.materialId, materialTransactions.plumberId)
      : [];
    const withPipe = new Map(byMaterial);
    if (pipeRow?.materialId) withPipe.set(pipeRow.materialId, pipeRow);
    for (const [id, row] of withPipe) {
      const by = holderOf(row);
      row.plumberName = by.name;
      const own = earlier.filter((entry) => entry.materialId === id && entry.plumberId === by.id).reduce((sum, entry) => sum + Number(entry.quantity), 0);
      row.held = round(Number(holdings.find((item) => item.materialId === id && item.plumberId === by.id)?.held ?? 0) + own);
      row.short = round(Math.max(0, row.qty - Math.max(row.held, 0)));
    }

    // The same material entered by hand for this customer: entering it here too would count it twice.
    const hand = ids.length
      ? await tx
          .selectDistinct({ name: materials.name })
          .from(materialTransactions)
          .innerJoin(materials, eq(materials.id, materialTransactions.materialId))
          .where(
            and(
              eq(materialTransactions.customerId, customerId),
              inArray(materialTransactions.type, ["consumption", "pbg_consumption"]),
              inArray(materialTransactions.materialId, ids),
              or(isNull(materialTransactions.referenceNo), ne(materialTransactions.referenceNo, reference)),
              LIVE,
            ),
          )
      : [];
    const byHand = hand.map((row) => row.name);
    const pipe: PipeStock | null = pipeRow
      ? { name: pipeRow.name, unit: pipeRow.unit, qty: pipeRow.qty, materialId: pipeRow.materialId, held: pipeRow.held, short: pipeRow.short, entered: pipeEntered, included: pipeIncluded && pipeQty > 0, byHand: Boolean(pipeHand) }
      : null;
    const summary = { customer, plumber, gcPlumber, supervisor, gcSupervisor, noPlumberFor, earlierEntries: earlier.length, rows, byHand, pipe, posted: 0, removed: 0 };
    if (!confirm || (byHand.length && !button)) return summary;
    if (button && !ids.length && !earlier.length) throw new Error("None of the customer's material is in the stock master yet");

    // A drawing saved before its materials were kept with it: what it entered and the lists don't have (the pipe) stays.
    const drawingUnknown = !options.items && Boolean(drawing?.steps?.length) && !drawing?.materials;
    const kept = new Set<string>();
    const dates = new Map<string, Date>();
    const supervisors = new Map<string, { id: string | null; name: string | null }>();
    for (const id of new Set(earlier.map((entry) => entry.materialId))) {
      if (untouched.has(id)) continue;
      const entries = earlier.filter((entry) => entry.materialId === id);
      const want = byMaterial.get(id);
      if (!want && drawingUnknown) continue;
      const [first] = entries;
      if (want && entries.length === 1 && Number(first.quantity) === want.qty && first.plumberId === holderOf(want).id && (nameOn(want) ? first.supervisorId === nameOn(want)!.id : !first.remarks?.startsWith(GC_REMARK) || !first.supervisorId)) {
        kept.add(id);
        continue;
      }
      for (const entry of entries) {
        await tx.insert(materialTransactions).values(reversalOf(entry, "The customer's material changed", currentUser.id));
        summary.removed += 1;
      }
      // Entered again under its own date: a correction doesn't move the use to today.
      dates.set(id, first.transactionDate);
      if (!first.remarks?.startsWith(GC_REMARK)) supervisors.set(id, { id: first.supervisorId, name: first.supervisorName });
    }

    const today = new Date(new Date().toISOString().slice(0, 10));
    for (const [id, row] of byMaterial) {
      if (kept.has(id)) continue;
      const holding = holderOf(row);
      const by = nameOn(row) ?? supervisors.get(id) ?? null;
      const remark = row.gc && gcPlumber ? GC_REMARK : button || picked ? BUTTON_REMARK : SAVE_REMARK;
      await tx.insert(materialTransactions).values({
        materialId: id,
        type: "consumption",
        quantity: String(row.qty),
        quantityDelta: String(-row.qty),
        // From the source (purchase / PBG) the plumber holds most of.
        source: (await heldSource(tx, holding.id, id)) ?? "purchase",
        projectId: customer.projectId,
        plumberId: holding.id,
        supervisorId: by?.id ?? null,
        supervisorName: by?.name ?? null,
        customerId,
        reportNo: customer.giReportNumber || null,
        referenceNo: reference,
        transactionDate: dates.get(id) ?? today,
        remarks: [remark, row.short > 0 ? SHORT_REMARK : ""].filter(Boolean).join(" | "),
        createdBy: currentUser.id,
      });
      summary.posted += 1;
    }
    return summary;
  });

  if (result.plumber && (result.posted || result.removed)) {
    const { customer, plumber, gcPlumber, posted, removed, supervisor } = result;
    const others = [...new Set([plumber.id, gcPlumber?.id ?? plumber.id])].filter((id) => id !== customer.plumberId);
    if (["super_admin", "admin"].includes(currentUser.role) && customer.projectId && others.length) {
      await ensureProjectMembers(customer.projectId, { plumberIds: others }, currentUser.id);
    }
    await auditService.log({
      userId: currentUser.id,
      module: "Inventory",
      action: button ? "Material From Isometric Drawing" : "Material From Customer",
      recordId: customerId,
      projectId: customer.projectId,
      description: `Entered ${posted} material${posted === 1 ? "" : "s"} of ${customer.customerName ?? customer.trBpNumber ?? "a customer"} as ${plumber.name}'s consumption${gcPlumber && gcPlumber.id !== plumber.id ? `, the GC as ${gcPlumber.name}'s` : ""}${supervisor ? ` (supervisor ${supervisor.name})` : ""}${removed ? ` (${removed} earlier entries taken back)` : ""}`,
    });
  }
  return result;
}

async function saveGcDoneBy(customerId: string, holder: DrawingStockHolder) {
  const db = getDb();
  const patch: Record<string, string> = {};
  if (holder.gcPlumberId !== undefined) {
    const [row] = UUID.test(holder.gcPlumberId) ? await db.select({ name: plumbers.name }).from(plumbers).where(eq(plumbers.id, holder.gcPlumberId)).limit(1) : [];
    if (holder.gcPlumberId && !row) throw new Error("Plumber not found");
    Object.assign(patch, { gcPlumberId: holder.gcPlumberId, gcPlumberName: row?.name ?? "" });
  }
  if (holder.gcSupervisorId !== undefined) {
    const [row] = UUID.test(holder.gcSupervisorId) ? await db.select({ name: users.name, role: users.role }).from(users).where(eq(users.id, holder.gcSupervisorId)).limit(1) : [];
    if (holder.gcSupervisorId && row?.role !== "supervisor") throw new Error("Supervisor not found");
    Object.assign(patch, { gcSupervisorId: holder.gcSupervisorId, gcSupervisorName: row?.name ?? "" });
  }
  await db
    .update(customers)
    .set({ lmcPipelineWork: sql`coalesce(${customers.lmcPipelineWork}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb` })
    .where(eq(customers.id, customerId));
}

/**
 * The button on the customer page: the customer's material (the drawing's `items` and the lists) as
 * a plumber's consumption. `confirm: false` only shows what would be entered.
 */
export async function stockFromDrawing(
  customerId: string,
  items: DrawingStockItem[],
  confirm: boolean,
  currentUser: AuthTokenPayload,
  holder: DrawingStockHolder = {},
  /** The 20 mm MDPE pipe: the admin's tick (left out: yes if it was entered before). */
  includePipe?: boolean,
) {
  await assertCustomerAccess(currentUser, customerId);
  // Who did the GC, picked here: kept on the customer, so a later save goes to the same plumber.
  if (confirm && (holder.gcPlumberId !== undefined || holder.gcSupervisorId !== undefined)) await saveGcDoneBy(customerId, holder);
  const done = await matchStock(customerId, currentUser, { items, holder, confirm, button: true, includePipe });
  if (!done.plumber) throw new Error("Pick the plumber who took the material (the customer has none assigned)");
  return {
    plumberId: done.plumber.id,
    plumberName: done.plumber.name,
    supervisorId: done.supervisor?.id ?? null,
    supervisorName: done.supervisor?.name ?? null,
    gcPlumberId: done.gcPlumber?.id ?? null,
    gcPlumberName: done.gcPlumber?.name ?? null,
    gcSupervisorId: done.gcSupervisor?.id ?? null,
    /** Whether there is GC material to ask a GC plumber for. */
    hasGc: hasGcMaterial(done.customer as MaterialSections),
    noPlumberFor: done.noPlumberFor,
    earlierEntries: done.earlierEntries,
    // The 20 mm pipe comes apart (`pipe`), with the admin's tick.
    rows: done.rows.filter((row) => !row.pipe),
    pipe: done.pipe,
    byHand: done.byHand,
    posted: done.posted,
  };
}

/**
 * After a customer or drawing is saved: their material goes into the stock as their plumber's
 * consumption. Only when the material or the plumber changed. The save is already done, so a
 * problem here never fails it; it comes back as the message to show. Null: nothing to say.
 */
export async function stockAfterSave(
  before: (MaterialSections & { plumberId: string | null }) | null,
  after: MaterialSections & { id: string; plumberId: string | null },
  currentUser: AuthTokenPayload,
): Promise<StockEntryResult | null> {
  try {
    if (!materialsChanged(before, after)) return null;
    const pipeNow = pipeChanged(before, after);
    const done = await matchStock(after.id, currentUser, { confirm: true, button: false, pipeChanged: pipeNow });
    if (!done.plumber) return customerMaterials(after).length || (pipeNow && pipeMetres(after) > 0) ? { state: "noPlumber" } : null;
    const missing = done.rows.filter((row) => !row.materialId).map((row) => row.name);
    // A hand-entered 20 mm pipe only leaves the pipe out; it's said along with the rest.
    const pipeByHand = done.pipe?.byHand && (pipeNow || done.pipe.entered) ? done.pipe.name : undefined;
    // A hand-entered material stops the whole entry: the pipe it would have entered is stopped too.
    if (done.byHand.length) {
      const pipeNotEntered = done.pipe?.included && !done.pipe.entered ? done.pipe.name : undefined;
      return { state: "byHand", plumberName: done.plumber.name, byHand: done.byHand, missing, pipeByHand, pipeNotEntered };
    }
    // The plumber only now set on a customer saved without one: the pipe already had its metres, so it
    // isn't entered by itself (it isn't "this save's" pipe), but say so, for the button.
    // The same when the GC plumber is only now named on an older customer.
    const plumberJustSet = Boolean(before && ((!before.plumberId && after.plumberId) || gcDoneBy(before).plumberId !== gcDoneBy(after).plumberId));
    const pipeNotEntered =
      plumberJustSet && !pipeNow && done.pipe && done.pipe.qty > 0 && !done.pipe.entered && !done.pipe.byHand ? done.pipe.name : undefined;
    const gcPlumberName = done.gcPlumber && done.gcPlumber.id !== done.plumber.id && done.rows.some((row) => row.gc) ? done.gcPlumber.name : undefined;
    const short = done.rows.filter((row) => row.materialId && row.short > 0).map((row) => ({ name: row.name, qty: row.short, unit: row.unit, plumberName: row.plumberName }));
    return { state: done.posted || done.removed ? "entered" : "unchanged", plumberName: done.plumber.name, posted: done.posted, removed: done.removed, missing, short, pipeByHand, pipeNotEntered, gcPlumberName, noPlumberFor: done.noPlumberFor.length ? done.noPlumberFor : undefined };
  } catch (error) {
    console.error("Customer material to stock failed", after.id, error);
    return { state: "failed" };
  }
}
