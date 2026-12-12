import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@db";
import { customers, materials, materialTransactions, plumbers, users } from "@db/schema";
import { normalizeKey } from "@modules/master-import/master-import.mapper";
import { assertCustomerAccess } from "@modules/projects/project-access.service";
import { materialsService } from "@modules/materials/materials.service";
import { auditService } from "@services";
import type { AuthTokenPayload } from "@types";

/** One material of the drawing (the issue slip's name). */
export type DrawingStockItem = { name: string; qty: number; unit: string };

/**
 * Who took the material from the store: a plumber (their plumber balance), the customer's own
 * plumber unless another is picked. A supervisor only goes on the entry by name, as in the issue form.
 */
export type DrawingStockHolder = { plumberId?: string; supervisorId?: string };

export type DrawingStockRow = {
  name: string;
  unit: string;
  qty: number;
  /** The stock master item it was matched to (by name); null: not in the master. */
  materialId: string | null;
  /** What the plumber holds of it (issued - returned - consumed), not counting this drawing's earlier entry. */
  held: number;
  /** How much more has to be issued to the plumber for this ("kitna laana hai"). */
  short: number;
};

/** The reference every consumption made from a customer's drawing carries. */
const referenceFor = (customerId: string) => `ISO-${customerId}`;
const REMARK = "From the isometric drawing";
const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * The drawing's material as consumption by the customer's plumber (stock sheet / consumption log /
 * plumber balance). `confirm: false` only shows what would be entered; `confirm: true` reverses the
 * entries an earlier post of this drawing made and makes new ones. Short stock doesn't stop it: the
 * entry is made with a note, and the shortfall is returned so the issue to the plumber can follow.
 */
export async function stockFromDrawing(
  customerId: string,
  items: DrawingStockItem[],
  confirm: boolean,
  currentUser: AuthTokenPayload,
  holder: DrawingStockHolder = {},
) {
  await assertCustomerAccess(currentUser, customerId);
  const db = getDb();
  const [customer] = await db
    .select({
      id: customers.id,
      name: customers.customerName,
      bp: customers.trBpNumber,
      plumberId: customers.plumberId,
      plumberName: customers.plumberName,
      projectId: customers.projectId,
      reportNo: customers.giReportNumber,
    })
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  if (!customer) throw new Error("Customer not found");
  const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const plumberId = holder.plumberId || customer.plumberId;
  if (!plumberId) throw new Error("Pick the plumber who took the material (the customer has none assigned)");
  if (!UUID.test(plumberId)) throw new Error("Plumber not found");
  const [plumber] = await db.select({ id: plumbers.id, name: plumbers.name }).from(plumbers).where(eq(plumbers.id, plumberId)).limit(1);
  if (!plumber) throw new Error("Plumber not found");
  let supervisor: { id: string; name: string } | null = null;
  if (holder.supervisorId) {
    if (!UUID.test(holder.supervisorId)) throw new Error("Supervisor not found");
    const [row] = await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(eq(users.id, holder.supervisorId)).limit(1);
    if (!row || row.role !== "supervisor") throw new Error("Supervisor not found");
    supervisor = { id: row.id, name: row.name };
  }

  // The same material twice (e.g. typed twice) counts once, added up.
  const wanted = new Map<string, DrawingStockItem>();
  for (const item of items) {
    const qty = Number(item.qty);
    const name = item.name?.trim();
    if (!name || !(qty > 0)) continue;
    const key = normalizeKey(name);
    const current = wanted.get(key);
    wanted.set(key, { name, unit: item.unit, qty: round((current?.qty ?? 0) + qty) });
  }
  const keys = [...wanted.keys()];
  const found = keys.length
    ? await db.select({ id: materials.id, normalizedName: materials.normalizedName, unit: materials.unit }).from(materials).where(inArray(materials.normalizedName, keys))
    : [];
  const byKey = new Map(found.map((row) => [row.normalizedName, row]));

  // This drawing's earlier entries that are still standing (not reversed yet).
  const reference = referenceFor(customerId);
  const earlier = await db
    .select({
      id: materialTransactions.id,
      materialId: materialTransactions.materialId,
      quantity: materialTransactions.quantity,
      plumberId: materialTransactions.plumberId,
      supervisorId: materialTransactions.supervisorId,
    })
    .from(materialTransactions)
    .where(
      and(
        eq(materialTransactions.customerId, customerId),
        eq(materialTransactions.type, "consumption"),
        eq(materialTransactions.referenceNo, reference),
        isNull(materialTransactions.relatedTransactionId),
        sql`NOT EXISTS (SELECT 1 FROM material_transactions r WHERE r.related_transaction_id = ${materialTransactions.id})`,
      ),
    );
  const earlierByMaterial = new Map<string, number>();
  // Only an earlier entry of the same plumber is given back to what they hold.
  for (const row of earlier) if (row.plumberId === plumber.id) earlierByMaterial.set(row.materialId, (earlierByMaterial.get(row.materialId) ?? 0) + Number(row.quantity));

  const rows: DrawingStockRow[] = [];
  for (const [key, item] of wanted) {
    const material = byKey.get(key);
    let held = 0;
    if (material) {
      const [row] = await db.execute<{ held: string }>(sql`
        SELECT coalesce(sum(CASE type
          WHEN 'issue' THEN quantity
          WHEN 'return' THEN -quantity
          WHEN 'consumption' THEN -quantity
          WHEN 'pbg_consumption' THEN -quantity
          WHEN 'adjustment' THEN quantity_delta
          ELSE 0 END), 0) AS held
        FROM material_transactions
        WHERE plumber_id = ${plumber.id}::uuid AND material_id = ${material.id}::uuid
      `);
      // Posting again first takes back what the earlier post consumed.
      held = round(Number(row?.held ?? 0) + (earlierByMaterial.get(material.id) ?? 0));
    }
    rows.push({ name: item.name, unit: material?.unit ?? item.unit, qty: item.qty, materialId: material?.id ?? null, held, short: material ? round(Math.max(0, item.qty - Math.max(held, 0))) : 0 });
  }

  const summary = {
    plumberId: plumber.id,
    plumberName: plumber.name,
    supervisorId: supervisor?.id ?? null,
    supervisorName: supervisor?.name ?? null,
    earlierEntries: earlier.length,
    rows,
  };
  if (!confirm) return { ...summary, posted: 0 };

  const entered = rows.filter((row) => row.materialId);
  if (!entered.length) throw new Error("None of the drawing's material is in the stock master yet");
  for (const row of earlier) await materialsService.reverseTransaction(row.id, "Isometric drawing posted again", currentUser.id);
  const today = new Date().toISOString().slice(0, 10);
  for (const row of entered) {
    // Consumed from the plumber's stock of this material: the source it was issued from (purchase /
    // PBG), the one they hold most of, so the plumber balance nets on one line.
    const held = (await materialsService.plumberBalances({ plumberId: plumber.id, materialId: row.materialId! })).sort((a, b) => b.balance - a.balance)[0];
    await materialsService.createTransaction(
      {
        materialId: row.materialId!,
        source: held?.source ?? undefined,
        type: "consumption",
        quantity: row.qty,
        transactionDate: today,
        plumberId: plumber.id,
        supervisorId: supervisor?.id,
        customerId,
        projectId: customer.projectId ?? undefined,
        reportNo: customer.reportNo ?? undefined,
        referenceNo: reference,
        remarks: REMARK,
        allowShortage: "true",
        shortageReason: "issue to the plumber pending",
      },
      currentUser.id,
      currentUser,
    );
  }
  await auditService.log({
    userId: currentUser.id,
    module: "Inventory",
    action: "Material From Isometric Drawing",
    recordId: customerId,
    projectId: customer.projectId,
    description: `Entered ${entered.length} material${entered.length === 1 ? "" : "s"} of ${customer.name ?? customer.bp ?? "a customer"}'s drawing as ${plumber.name}'s consumption${supervisor ? ` (supervisor ${supervisor.name})` : ""}${earlier.length ? ` (replacing ${earlier.length} earlier entries)` : ""}`,
  });
  return { ...summary, posted: entered.length };
}
