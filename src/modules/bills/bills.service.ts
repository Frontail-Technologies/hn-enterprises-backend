import type { BillType } from "./bills.types";
import { and, count, eq, getTableColumns, ilike, ne, sql } from "drizzle-orm";
import { getDb } from "@db";
import { billPayments, bills, projects } from "@db/schema";
import { normalizeKey } from "@modules/master-import/master-import.mapper";
import { inProjects } from "@modules/projects/project-access.service";
import { snapshotRecords } from "@modules/recycle-bin/recycle-bin.service";
import { assertEditable, assertUnlocked, auditService, recordLockService } from "@services";
import { buildPaginationMeta, cleanObject, parsePagination, round, toSearchPattern } from "@utils";
import type {
  BillListQuery,
  BillPaymentStatus,
  CreateBillBody,
  CreateBillPaymentBody,
  UpdateBillBody,
  UpdateBillPaymentBody,
} from "./bills.types";

/** ₹ amount for messages the user reads (₹1,15,000). */
const rupees = (value: number) => `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

type BillMoney = {
  totalAmount: string;
  tax: string;
  paidAmount: string;
  tdsIncome?: string;
  tdsGst?: string;
  prs?: string;
  bankGuarantee?: string;
  bgReleased?: string;
  holdAmount?: string;
  holdReleased?: string;
};

const n = (value: string | undefined) => Number(value ?? 0);

/** What the client still owes: total + tax - TDS - PRS - BG still held - hold still held. */
export function netPayable(bill: BillMoney) {
  const bgHeld = n(bill.bankGuarantee) - n(bill.bgReleased);
  const holdHeld = n(bill.holdAmount) - n(bill.holdReleased);
  return round(n(bill.totalAmount) + n(bill.tax) - n(bill.tdsIncome) - n(bill.tdsGst) - n(bill.prs) - bgHeld - holdHeld);
}

/** Same as netPayable, in SQL (for sums). */
export const NET_PAYABLE_SQL = sql`(${bills.totalAmount} + ${bills.tax} - ${bills.tdsIncome} - ${bills.tdsGst} - ${bills.prs}
  - (${bills.bankGuarantee} - ${bills.bgReleased}) - (${bills.holdAmount} - ${bills.holdReleased}))`;

/** Still to receive, in SQL. */
export const PENDING_SQL = sql`(${NET_PAYABLE_SQL} - ${bills.paidAmount})`;

/** Clients round what they pay: less than this (rupees) left over counts as fully received. */
const SETTLED_BELOW = 5;

/**
 * The status to show and count. The stored one is set by hand, so a bill past
 * its due date with money pending counts as overdue, and a fully received one
 * as completed, whatever was picked. Drafts stay drafts.
 */
export const BILL_STATUS_SQL = sql<(typeof bills.$inferSelect)["status"]>`(CASE
  WHEN ${bills.status} = 'draft' THEN 'draft'
  WHEN ${PENDING_SQL} < ${sql.raw(String(SETTLED_BELOW))} THEN 'completed'
  WHEN ${bills.status} = 'overdue' THEN 'overdue'
  WHEN (${bills.dueDate} AT TIME ZONE 'Asia/Kolkata')::date < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'overdue'
  ELSE ${bills.status}::text END)`;

/** Shared by list() and summary(), so the cards always describe the rows. */
function listConditions(query: BillListQuery, projectIds: string[] | null) {
  const searchPattern = toSearchPattern(query.search);
  return [
    eq(bills.billType, query.billingType ?? "standard"),
    inProjects(bills.projectId, projectIds),
    query.projectId ? eq(bills.projectId, query.projectId) : undefined,
    query.status ? sql`${BILL_STATUS_SQL} = ${query.status}` : undefined,
    searchPattern ? ilike(bills.billNumber, searchPattern) : undefined,
  ];
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * The bill, held against parallel changes for this transaction. Refused when an admin has
 * locked it, unless this user opened it with the lock's PIN; a delete always needs it unlocked.
 */
async function getEditableBill(tx: Tx, id: string, userId: string, mode: "edit" | "delete" = "edit") {
  const [bill] = await tx.select().from(bills).where(eq(bills.id, id)).limit(1).for("update");
  if (!bill) throw new Error("Bill not found");
  if (mode === "delete") assertUnlocked(bill, "bill");
  else await assertEditable("bill", id, userId, bill);
  return bill;
}

/** Money received or on its way (cheques not cleared yet), without bounced payments. */
async function committedAmount(tx: Tx, billId: string, exceptPaymentId?: string) {
  const [row] = await tx
    .select({ value: sql<string>`coalesce(sum(${billPayments.amount}), 0)` })
    .from(billPayments)
    .where(
      and(
        eq(billPayments.billId, billId),
        ne(billPayments.status, "bounced"),
        exceptPaymentId ? ne(billPayments.id, exceptPaymentId) : undefined,
      ),
    );
  return Number(row?.value ?? 0);
}

function assertFits(amount: number, net: number, committed: number) {
  // Rounded to paise: 0.1 + 0.2 is slightly more than 0.3 in floating point.
  const remaining = round(net - committed);
  if (amount > remaining) throw new Error(`Payment of ${rupees(amount)} is more than the ${rupees(remaining)} still pending on this bill`);
}

/** Received = cleared payments only; the status follows it. */
async function refreshReceived(tx: Tx, before: typeof bills.$inferSelect, userId: string | null) {
  const [bill] = await tx
    .update(bills)
    .set({
      paidAmount: sql`(SELECT coalesce(sum(p.amount), 0) FROM bill_payments p WHERE p.bill_id = ${before.id}::uuid AND p.status = 'cleared')`,
      ...(userId ? { updatedBy: userId } : {}),
      updatedAt: new Date(),
    })
    .where(eq(bills.id, before.id))
    .returning();
  const settled = (row: typeof before) => netPayable(row) - Number(row.paidAmount) < SETTLED_BELOW;
  const status = settled(bill)
    ? "completed"
    : bill.status === "draft" || (bill.status === "completed" && settled(before))
      ? "submitted"
      : bill.status;
  if (status !== bill.status) await tx.update(bills).set({ status }).where(eq(bills.id, bill.id));
}

/**
 * After a deleted bill payment is put back from the recycle bin: a guarantee / hold release counts
 * as released again, and received / status are worked out again.
 */
export async function afterBillPaymentRestored(tx: Pick<Tx, "execute">, paymentId: string) {
  const db = tx as Tx;
  const [payment] = await db.select().from(billPayments).where(eq(billPayments.id, paymentId)).limit(1);
  if (!payment) return;
  const kind = releaseKind(payment.remarks);
  if (kind) {
    const amount = Number(payment.amount);
    await db
      .update(bills)
      .set(kind === "bg" ? { bgReleased: sql`${bills.bgReleased} + ${amount}` } : { holdReleased: sql`${bills.holdReleased} + ${amount}` })
      .where(eq(bills.id, payment.billId));
  }
  const [bill] = await db.select().from(bills).where(eq(bills.id, payment.billId)).limit(1);
  if (bill) await refreshReceived(db, bill, null);
}

/** A payment recorded by "release" of the bank guarantee or the held amount (its remarks start with this). */
function releaseKind(remarks: string | null): "bg" | "hold" | null {
  if (remarks?.startsWith("Bank guarantee released")) return "bg";
  if (remarks?.startsWith("Hold amount released")) return "hold";
  return null;
}

function withPendingAmount<T extends BillMoney>(bill: T) {
  const net = netPayable(bill);
  return {
    ...bill,
    netPayable: net,
    pendingAmount: round(net - n(bill.paidAmount)),
    isSettled: net - n(bill.paidAmount) < SETTLED_BELOW,
    bgHeld: round(n(bill.bankGuarantee) - n(bill.bgReleased)),
    holdHeld: round(n(bill.holdAmount) - n(bill.holdReleased)),
  };
}

function deductionValues(input: { tdsIncome?: number; tdsGst?: number; prs?: number; bankGuarantee?: number; holdAmount?: number }) {
  return {
    ...(input.tdsIncome != null ? { tdsIncome: String(round(input.tdsIncome)) } : {}),
    ...(input.tdsGst != null ? { tdsGst: String(round(input.tdsGst)) } : {}),
    ...(input.prs != null ? { prs: String(round(input.prs)) } : {}),
    ...(input.bankGuarantee != null ? { bankGuarantee: String(round(input.bankGuarantee)) } : {}),
    ...(input.holdAmount != null ? { holdAmount: String(round(input.holdAmount)) } : {}),
  };
}

/**
 * A bill's figures must add up: the deductions (TDS, PRS, bank guarantee, hold) fit in the bill
 * with tax, what was received fits in what is payable, released BG / hold fit in what was held,
 * and the due date is not before the bill date.
 */
function assertBillFigures(bill: {
  totalAmount: number;
  tax: number;
  tdsIncome: number;
  tdsGst: number;
  prs: number;
  bankGuarantee: number;
  holdAmount: number;
  bgReleased?: number;
  holdReleased?: number;
  received?: number;
  billDate?: Date | null;
  dueDate?: Date | null;
}) {
  const gross = round(bill.totalAmount + bill.tax);
  const deductions = round(bill.tdsIncome + bill.tdsGst + bill.prs + bill.bankGuarantee + bill.holdAmount);
  if (deductions > gross) throw new Error(`TDS, PRS, bank guarantee and hold (${deductions}) can't be more than the bill with tax (${gross})`);
  if ((bill.bgReleased ?? 0) > bill.bankGuarantee) throw new Error(`Bank guarantee can't be less than the ${rupees(bill.bgReleased ?? 0)} already released`);
  if ((bill.holdReleased ?? 0) > bill.holdAmount) throw new Error(`Hold amount can't be less than the ${rupees(bill.holdReleased ?? 0)} already released`);
  // Received includes released BG / hold, which come back on top of the net amount.
  const payable = round(gross - deductions + (bill.bgReleased ?? 0) + (bill.holdReleased ?? 0));
  if ((bill.received ?? 0) > payable) throw new Error(`${rupees(bill.received ?? 0)} is already received; the bill can't be less than that`);
  if (bill.billDate && bill.dueDate && bill.dueDate.getTime() < bill.billDate.getTime()) throw new Error("Due date can't be before the bill date");
}

/** Client (RA) bills are numbered per project, the others per type. */
async function assertBillNumberFree(tx: Pick<ReturnType<typeof getDb>, "select">, billNumber: string, billType: BillType, projectId: string, exceptId?: string) {
  const [taken] = await tx
    .select({ id: bills.id })
    .from(bills)
    .where(and(eq(bills.normalizedBillNumber, normalizeKey(billNumber)), eq(bills.billType, billType), billType === "client" ? eq(bills.projectId, projectId) : undefined, exceptId ? ne(bills.id, exceptId) : undefined))
    .limit(1);
  if (taken) throw new Error(`Bill number ${billNumber} already exists`);
}

async function getBillOrThrow(id: string, billingType?: BillType) {
  const db = getDb();
  const bill = await db.query.bills.findFirst({
    where: and(eq(bills.id, id), billingType ? eq(bills.billType, billingType) : undefined),
    with: { payments: true },
  });
  if (!bill) throw new Error("Bill not found");
  return bill;
}

export const billsService = {
  /** `projectIds` null = all projects; a list limits an admin to theirs. */
  async list(query: BillListQuery, projectIds: string[] | null = null) {
    const db = getDb();
    const { page, limit, offset } = parsePagination(query);
    const where = and(...listConditions(query, projectIds));

    const [rows, [{ value: total }]] = await Promise.all([
      db
        .select({ ...getTableColumns(bills), projectName: projects.name, displayStatus: BILL_STATUS_SQL })
        .from(bills)
        .leftJoin(projects, eq(bills.projectId, projects.id))
        .where(where)
        .limit(limit)
        .offset(offset)
        .orderBy(bills.billDate),
      db.select({ value: count() }).from(bills).where(where),
    ]);

    return { rows: rows.map(withPendingAmount), pagination: buildPaginationMeta(page, limit, total) };
  },

  /** Dataset-wide billing totals for the stat cards, honoring the same filters as list(). */
  async summary(query: BillListQuery, projectIds: string[] | null = null) {
    const db = getDb();
    // Drafts are not billed yet: left out of the totals unless they are what is being listed.
    const where = and(...listConditions(query, projectIds), query.status === "draft" ? undefined : ne(bills.status, "draft"));

    const [row] = await db
      .select({
        // With tax, like every other figure: billed = received + pending + TDS + PRS + bank guarantee + hold.
        billed: sql<string>`coalesce(sum(${bills.totalAmount} + ${bills.tax}), 0)`,
        received: sql<string>`coalesce(sum(${bills.paidAmount}), 0)`,
        pending: sql<string>`coalesce(sum(${PENDING_SQL}), 0)`,
        overdue: sql<string>`coalesce(sum(case when ${BILL_STATUS_SQL} = 'overdue' then ${PENDING_SQL} else 0 end), 0)`,
        tds: sql<string>`coalesce(sum(${bills.tdsIncome} + ${bills.tdsGst}), 0)`,
        prs: sql<string>`coalesce(sum(${bills.prs}), 0)`,
        bgHeld: sql<string>`coalesce(sum(${bills.bankGuarantee} - ${bills.bgReleased}), 0)`,
        holdHeld: sql<string>`coalesce(sum(${bills.holdAmount} - ${bills.holdReleased}), 0)`,
      })
      .from(bills)
      .where(where);

    return {
      billed: Number(row?.billed ?? 0),
      received: Number(row?.received ?? 0),
      pending: Number(row?.pending ?? 0),
      overdue: Number(row?.overdue ?? 0),
      tds: Number(row?.tds ?? 0),
      prs: Number(row?.prs ?? 0),
      bgHeld: Number(row?.bgHeld ?? 0),
      holdHeld: Number(row?.holdHeld ?? 0),
    };
  },

  async get(id: string, billingType: BillType = "standard") {
    const bill = await getBillOrThrow(id, billingType);
    const [row] = await getDb().select({ displayStatus: BILL_STATUS_SQL }).from(bills).where(eq(bills.id, id));
    return { ...withPendingAmount(bill), displayStatus: row?.displayStatus ?? bill.status };
  },

  async create(input: CreateBillBody, userId: string) {
    const db = getDb();
    assertBillFigures({
      totalAmount: Number(input.totalAmount),
      tax: Number(input.tax ?? 0),
      tdsIncome: Number(input.tdsIncome ?? 0),
      tdsGst: Number(input.tdsGst ?? 0),
      prs: Number(input.prs ?? 0),
      bankGuarantee: Number(input.bankGuarantee ?? 0),
      holdAmount: Number(input.holdAmount ?? 0),
      billDate: input.billDate ? new Date(input.billDate) : null,
      dueDate: input.dueDate ? new Date(input.dueDate) : null,
    });
    await assertBillNumberFree(db, input.billNumber, input.billingType ?? "standard", input.projectId);
    const [bill] = await db
      .insert(bills)
      .values({
        projectId: input.projectId,
        billNumber: input.billNumber,
        normalizedBillNumber: normalizeKey(input.billNumber),
        billType: input.billingType ?? "standard",
        billDate: input.billDate ? new Date(input.billDate) : null,
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
        totalAmount: String(round(input.totalAmount)),
        tax: String(round(input.tax ?? 0)),
        ...deductionValues(input),
        status: input.status ?? "draft",
        remarks: input.remarks || null,
        attachments: input.attachments ?? [],
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();

    if (!bill) throw new Error("Unable to create bill");
    return withPendingAmount(bill);
  },

  async update(id: string, input: UpdateBillBody, userId: string) {
    const patch = cleanObject({
      projectId: input.projectId,
      billNumber: input.billNumber,
      billDate: input.billDate ? new Date(input.billDate) : undefined,
      dueDate: input.dueDate ? new Date(input.dueDate) : undefined,
      totalAmount: input.totalAmount != null ? String(round(input.totalAmount)) : undefined,
      tax: input.tax != null ? String(round(input.tax)) : undefined,
      status: input.status,
      remarks: input.remarks,
    });

    const bill = await getDb().transaction(async (tx) => {
      const existing = await getEditableBill(tx, id, userId);
      const pick = (next: number | undefined, current: string | number | null) => (next != null ? Number(next) : Number(current ?? 0));
      assertBillFigures({
        totalAmount: pick(input.totalAmount, existing.totalAmount),
        tax: pick(input.tax, existing.tax),
        tdsIncome: pick(input.tdsIncome, existing.tdsIncome),
        tdsGst: pick(input.tdsGst, existing.tdsGst),
        prs: pick(input.prs, existing.prs),
        bankGuarantee: pick(input.bankGuarantee, existing.bankGuarantee),
        holdAmount: pick(input.holdAmount, existing.holdAmount),
        bgReleased: Number(existing.bgReleased ?? 0),
        holdReleased: Number(existing.holdReleased ?? 0),
        received: Number(existing.paidAmount ?? 0),
        billDate: input.billDate ? new Date(input.billDate) : existing.billDate,
        dueDate: input.dueDate ? new Date(input.dueDate) : existing.dueDate,
      });
      if (input.billNumber || input.projectId) await assertBillNumberFree(tx, input.billNumber || existing.billNumber, existing.billType, input.projectId ?? existing.projectId, id);
      const [updated] = await tx
        .update(bills)
        .set({
          ...patch,
          ...(input.billNumber ? { normalizedBillNumber: normalizeKey(input.billNumber) } : {}),
          ...deductionValues(input),
          // An empty list is a real value (all photos removed), so it bypasses cleanObject.
          ...(input.attachments ? { attachments: input.attachments } : {}),
          updatedBy: userId,
          updatedAt: new Date(),
        })
        .where(eq(bills.id, id))
        .returning();
      return updated;
    });

    if (!bill) throw new Error("Unable to update bill");
    return withPendingAmount(bill);
  },

  /** Lock (nobody can change or delete the bill or its payments) or unlock. */
  async setLocked(id: string, locked: boolean, userId: string) {
    await recordLockService.setLocked("bill", id, locked, userId);
    const [bill] = await getDb().select().from(bills).where(eq(bills.id, id)).limit(1);
    if (!bill) throw new Error("Bill not found");
    await auditService.log({
      userId,
      module: "Billing",
      action: locked ? "Locked Bill" : "Unlocked Bill",
      recordId: id,
      description: `${locked ? "Locked" : "Unlocked"} bill ${bill.billNumber}`,
      projectId: bill.projectId,
    });
    return withPendingAmount(bill);
  },

  /** The bill and its received payments go to the recycle bin (30 days). */
  async delete(id: string, userId: string) {
    await getDb().transaction(async (tx) => {
      await getEditableBill(tx, id, userId, "delete");
      await snapshotRecords(tx, "bill", [id], userId);
      await tx.delete(bills).where(eq(bills.id, id));
    });
  },

  async listPayments(billId: string) {
    await getBillOrThrow(billId);
    const db = getDb();
    return db
      .select()
      .from(billPayments)
      .where(eq(billPayments.billId, billId))
      .orderBy(billPayments.paymentDate);
  },

  async createPayment(billId: string, input: CreateBillPaymentBody, userId: string) {
    const db = getDb();

    return db.transaction(async (tx) => {
      const bill = await getEditableBill(tx, billId, userId);
      const newPayment = round(Number(input.amount));
      // A bounced payment brings no money, so it can't exceed anything.
      if (input.status !== "bounced") assertFits(newPayment, netPayable(bill), await committedAmount(tx, billId));

      const [payment] = await tx
        .insert(billPayments)
        .values({
          billId,
          amount: String(newPayment),
          paymentDate: new Date(input.paymentDate),
          mode: input.mode,
          referenceNumber: input.referenceNumber?.trim() || null,
          status: input.status ?? "cleared",
          receivedBy: userId,
          remarks: input.remarks || null,
        })
        .returning();

      if (!payment) throw new Error("Unable to record payment");

      await refreshReceived(tx, bill, userId);
      return payment;
    });
  },

  /**
   * The client paid out (part of) the bank guarantee or the held amount: it
   * becomes "released" and is recorded as a received payment on the bill.
   */
  async releaseAmount(
    billId: string,
    input: { kind: "bg" | "hold"; amount: number; paymentDate: string; mode: string; remarks?: string },
    userId: string,
  ) {
    const db = getDb();
    return db.transaction(async (tx) => {
      const bill = await getEditableBill(tx, billId, userId);
      const amount = round(input.amount);
      const held = round(input.kind === "bg" ? n(bill.bankGuarantee) - n(bill.bgReleased) : n(bill.holdAmount) - n(bill.holdReleased));
      const label = input.kind === "bg" ? "Bank guarantee" : "Hold amount";
      if (amount > held) throw new Error(`${label} release cannot be more than the ${held.toFixed(2)} still held`);

      const [payment] = await tx
        .insert(billPayments)
        .values({
          billId,
          amount: String(amount),
          paymentDate: new Date(input.paymentDate),
          mode: input.mode,
          status: "cleared",
          receivedBy: userId,
          remarks: [`${label} released`, input.remarks?.trim()].filter(Boolean).join(" - "),
        })
        .returning();

      await tx
        .update(bills)
        .set({
          ...(input.kind === "bg"
            ? { bgReleased: sql`${bills.bgReleased} + ${amount}` }
            : { holdReleased: sql`${bills.holdReleased} + ${amount}` }),
          paidAmount: sql`${bills.paidAmount} + ${amount}`,
          updatedBy: userId,
          updatedAt: new Date(),
        })
        .where(eq(bills.id, billId));
      return payment;
    });
  },

  /** Change a payment (only cleared payments count as received, so the bill's figures follow). */
  async updatePayment(billId: string, paymentId: string, input: UpdateBillPaymentBody, userId: string) {
    return getDb().transaction(async (tx) => {
      const bill = await getEditableBill(tx, billId, userId);
      const ofBill = and(eq(billPayments.id, paymentId), eq(billPayments.billId, billId));
      const [existing] = await tx.select().from(billPayments).where(ofBill).limit(1);
      if (!existing) throw new Error("Payment not found");

      const onlyStatus = Object.entries(input).every(([key, value]) => key === "status" || value === undefined);
      if (releaseKind(existing.remarks) && !onlyStatus) {
        throw new Error("This payment is a bank guarantee / hold release. Delete it and record the release again to change it.");
      }

      const amount = input.amount === undefined ? Number(existing.amount) : round(Number(input.amount));
      const status = input.status ?? existing.status;
      const bringsMore = existing.status === "bounced" || amount > Number(existing.amount);
      if (status !== "bounced" && bringsMore) {
        assertFits(amount, netPayable(bill), await committedAmount(tx, billId, paymentId));
      }

      const [payment] = await tx
        .update(billPayments)
        .set(
          cleanObject({
            amount: input.amount === undefined ? undefined : String(amount),
            paymentDate: input.paymentDate ? new Date(input.paymentDate) : undefined,
            mode: input.mode,
            status: input.status,
            updatedAt: new Date(),
          }),
        )
        .where(ofBill)
        .returning();
      // Text fields may be cleared, so they are set even when empty.
      if (input.referenceNumber !== undefined || input.remarks !== undefined) {
        await tx
          .update(billPayments)
          .set({
            ...(input.referenceNumber !== undefined ? { referenceNumber: input.referenceNumber.trim() || null } : {}),
            ...(input.remarks !== undefined ? { remarks: input.remarks.trim() || null } : {}),
          })
          .where(ofBill);
      }
      await refreshReceived(tx, bill, userId);
      if (!onlyStatus) {
        await auditService.log({
          userId,
          module: "Billing",
          action: "Updated Bill Payment",
          recordId: billId,
          description: `Changed a payment of ${existing.amount} on bill ${bill.billNumber}`,
          projectId: bill.projectId,
        });
      }
      return payment;
    });
  },

  /** Remove a payment; a bank guarantee / hold release goes back to "held". */
  async deletePayment(billId: string, paymentId: string, userId: string) {
    await getDb().transaction(async (tx) => {
      const bill = await getEditableBill(tx, billId, userId);
      const ofBill = and(eq(billPayments.id, paymentId), eq(billPayments.billId, billId));
      const [existing] = await tx.select().from(billPayments).where(ofBill).limit(1);
      if (!existing) throw new Error("Payment not found");

      // Kept in the recycle bin so the delete can be undone (afterBillPaymentRestored).
      await snapshotRecords(tx, "bill_payment", [paymentId], userId);
      await tx.delete(billPayments).where(ofBill);
      const kind = releaseKind(existing.remarks);
      if (kind) {
        const amount = Number(existing.amount);
        await tx
          .update(bills)
          .set(
            kind === "bg"
              ? { bgReleased: sql`greatest(${bills.bgReleased} - ${amount}, 0)` }
              : { holdReleased: sql`greatest(${bills.holdReleased} - ${amount}, 0)` },
          )
          .where(eq(bills.id, billId));
      }
      await refreshReceived(tx, bill, userId);
      await auditService.log({
        userId,
        module: "Billing",
        action: "Deleted Bill Payment",
        recordId: billId,
        description: `Deleted a payment of ${existing.amount} (${existing.mode}) from bill ${bill.billNumber}`,
        projectId: bill.projectId,
      });
    });
  },
};
