import { and, count, eq } from "drizzle-orm";
import { getDb } from "@db";
import { plumbers, wageRecords } from "@db/schema";
import { inPlumbers } from "@modules/projects/project-access.service";
import { buildPaginationMeta, cleanObject, parsePagination } from "@utils";
import type { UpsertWageBody, WageListQuery } from "./wages.types";
import { snapshotRecords } from "@modules/recycle-bin/recycle-bin.service";

function withComputed<T extends { wageRate: string; daysWorked: string; pf: string; esic: string }>(record: T) {
  const wageRate = Number(record.wageRate);
  const daysWorked = Number(record.daysWorked);
  const pf = Number(record.pf);
  const esic = Number(record.esic);
  const basic = Math.round(wageRate * daysWorked);
  const total = basic;
  const totalDeduction = pf + esic;
  const netPayment = total - totalDeduction;

  return { ...record, basic, total, totalDeduction, netPayment };
}

async function findRecord(plumberId: string, month: string) {
  const db = getDb();
  const [record] = await db
    .select()
    .from(wageRecords)
    .where(and(eq(wageRecords.plumberId, plumberId), eq(wageRecords.month, month)))
    .limit(1);

  return record ?? null;
}

export const wagesService = {
  /** `plumberScope` = plumber ids a supervisor may see (accessiblePlumberIds); null = all. */
  async list(query: WageListQuery, plumberScope: string[] | null = null) {
    const db = getDb();
    const { page, limit, offset } = parsePagination(query);

    const conditions = [
      inPlumbers(wageRecords.plumberId, plumberScope),
      query.month ? eq(wageRecords.month, query.month) : undefined,
      query.plumberId ? eq(wageRecords.plumberId, query.plumberId) : undefined,
      query.status ? eq(wageRecords.status, query.status) : undefined,
      query.category ? eq(wageRecords.category, query.category) : undefined,
    ].filter((condition): condition is NonNullable<typeof condition> => Boolean(condition));

    const where = conditions.length ? and(...conditions) : undefined;

    const [rows, [{ value: total }]] = await Promise.all([
      db.select().from(wageRecords).where(where).limit(limit).offset(offset).orderBy(wageRecords.month),
      db.select({ value: count() }).from(wageRecords).where(where),
    ]);

    return { rows: rows.map(withComputed), pagination: buildPaginationMeta(page, limit, total) };
  },

  async listForMonthWithPlumbers(month: string) {
    const db = getDb();
    const rows = await db
      .select({
        id: wageRecords.id,
        plumberId: wageRecords.plumberId,
        plumberName: plumbers.name,
        month: wageRecords.month,
        category: wageRecords.category,
        wageRate: wageRecords.wageRate,
        daysWorked: wageRecords.daysWorked,
        pf: wageRecords.pf,
        esic: wageRecords.esic,
        status: wageRecords.status,
        remarks: wageRecords.remarks,
      })
      .from(wageRecords)
      .innerJoin(plumbers, eq(wageRecords.plumberId, plumbers.id))
      .where(eq(wageRecords.month, month))
      .orderBy(plumbers.name);

    return rows.map(withComputed);
  },

  async upsert(input: UpsertWageBody, userId: string) {
    const db = getDb();
    const existing = await findRecord(input.plumberId, input.month);

    if (existing) {
      const [record] = await db
        .update(wageRecords)
        .set(
          cleanObject({
            category: input.category,
            wageRate: input.wageRate != null ? String(input.wageRate) : undefined,
            daysWorked: input.daysWorked != null ? String(input.daysWorked) : undefined,
            pf: input.pf != null ? String(input.pf) : undefined,
            esic: input.esic != null ? String(input.esic) : undefined,
            status: input.status,
            remarks: input.remarks,
            updatedBy: userId,
            updatedAt: new Date(),
          }),
        )
        .where(eq(wageRecords.id, existing.id))
        .returning();

      if (!record) throw new Error("Unable to save wage record");
      return withComputed(record);
    }

    const [record] = await db
      .insert(wageRecords)
      .values({
        plumberId: input.plumberId,
        month: input.month,
        category: input.category,
        wageRate: String(input.wageRate),
        daysWorked: String(input.daysWorked),
        pf: String(input.pf ?? 0),
        esic: String(input.esic ?? 0),
        status: input.status ?? "pending",
        remarks: input.remarks || null,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();

    if (!record) throw new Error("Unable to save wage record");
    return withComputed(record);
  },

  async delete(id: string, userId: string | null = null) {
    const db = getDb();
    const deleted = await db.transaction(async (tx) => {
      // Kept in the recycle bin so the delete can be undone.
      if (userId) await snapshotRecords(tx, "wage", [id], userId);
      const [row] = await tx.delete(wageRecords).where(eq(wageRecords.id, id)).returning();
      return row;
    });
    if (!deleted) throw new Error("Wage record not found");
  },
};
