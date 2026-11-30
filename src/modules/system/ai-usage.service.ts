import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { getDb } from "@db";
import { aiScanLogs, appSettings, customers, users } from "@db/schema";
import { auditService } from "@services";

/**
 * AI meter scan usage for the admin dashboard: who scanned how much, what it
 * cost, and an estimate of the Anthropic credit left. Anthropic has no API for
 * the prepaid balance, so the admin enters the balance shown in the Anthropic
 * Console (and when), and we subtract what our own scans cost since then.
 */

const CREDIT_KEY = "ai_credit";

export type AiCredit = { balanceUsd: number; asOf: string; updatedAt: string | null } | null;

export async function getAiCredit(): Promise<AiCredit> {
  const [row] = await getDb().select().from(appSettings).where(eq(appSettings.key, CREDIT_KEY)).limit(1);
  if (!row) return null;
  const value = row.value as { balanceUsd?: number; asOf?: string };
  if (typeof value.balanceUsd !== "number" || !value.asOf) return null;
  return { balanceUsd: value.balanceUsd, asOf: value.asOf, updatedAt: row.updatedAt.toISOString() };
}

export async function setAiCredit(input: { balanceUsd: number; asOf?: string }, actorId: string) {
  const value = { balanceUsd: Math.round(input.balanceUsd * 100) / 100, asOf: input.asOf ?? new Date().toISOString() };
  await getDb()
    .insert(appSettings)
    .values({ key: CREDIT_KEY, value, updatedBy: actorId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
  await auditService.log({
    userId: actorId,
    module: "System",
    action: "AI Credit Updated",
    description: `AI credit balance set to $${value.balanceUsd.toFixed(2)}`,
  });
  return getAiCredit();
}

const money = sql<string>`coalesce(sum(${aiScanLogs.costUsd}), 0)`;

export async function getAiUsage(range: { from: Date; to: Date }) {
  const db = getDb();
  const inRange = and(gte(aiScanLogs.createdAt, range.from), lt(aiScanLogs.createdAt, range.to));

  const [totals] = await db
    .select({
      scans: sql<number>`count(*)::int`,
      failed: sql<number>`count(*) filter (where ${aiScanLogs.status} = 'failed')::int`,
      careful: sql<number>`count(*) filter (where ${aiScanLogs.models} like '%+%')::int`,
      inputTokens: sql<number>`coalesce(sum(${aiScanLogs.inputTokens}), 0)::int`,
      outputTokens: sql<number>`coalesce(sum(${aiScanLogs.outputTokens}), 0)::int`,
      costUsd: money,
    })
    .from(aiScanLogs)
    .where(inRange);

  const byUser = await db
    .select({
      userId: aiScanLogs.userId,
      name: users.name,
      role: users.role,
      scans: sql<number>`count(*)::int`,
      failed: sql<number>`count(*) filter (where ${aiScanLogs.status} = 'failed')::int`,
      costUsd: money,
      lastScanAt: sql<string>`max(${aiScanLogs.createdAt})`,
    })
    .from(aiScanLogs)
    .leftJoin(users, eq(users.id, aiScanLogs.userId))
    .where(inRange)
    .groupBy(aiScanLogs.userId, users.name, users.role)
    .orderBy(desc(sql`count(*)`));

  const daily = await db
    .select({
      day: sql<string>`to_char(${aiScanLogs.createdAt} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`,
      scans: sql<number>`count(*)::int`,
      costUsd: money,
    })
    .from(aiScanLogs)
    .where(inRange)
    .groupBy(sql`1`)
    .orderBy(sql`1`);

  const recent = await db
    .select({
      id: aiScanLogs.id,
      createdAt: aiScanLogs.createdAt,
      status: aiScanLogs.status,
      models: aiScanLogs.models,
      costUsd: aiScanLogs.costUsd,
      result: aiScanLogs.result,
      error: aiScanLogs.error,
      userName: users.name,
      customerId: aiScanLogs.customerId,
      customerName: customers.customerName,
      trBpNumber: customers.trBpNumber,
    })
    .from(aiScanLogs)
    .leftJoin(users, eq(users.id, aiScanLogs.userId))
    .leftJoin(customers, eq(customers.id, aiScanLogs.customerId))
    .where(inRange)
    .orderBy(desc(aiScanLogs.createdAt))
    .limit(100);

  const credit = await getAiCredit();
  let creditSummary = null;
  if (credit) {
    const [spent] = await db.select({ costUsd: money }).from(aiScanLogs).where(gte(aiScanLogs.createdAt, new Date(credit.asOf)));
    const usedUsd = Number(spent?.costUsd ?? 0);
    creditSummary = { ...credit, usedSinceUsd: usedUsd, remainingUsd: Math.max(credit.balanceUsd - usedUsd, 0) };
  }

  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    totals: { ...totals!, costUsd: Number(totals?.costUsd ?? 0) },
    byUser: byUser.map((row) => ({ ...row, name: row.name ?? "Deleted user", costUsd: Number(row.costUsd) })),
    daily: daily.map((row) => ({ ...row, costUsd: Number(row.costUsd) })),
    recent: recent.map((row) => ({ ...row, costUsd: Number(row.costUsd) })),
    credit: creditSummary,
  };
}
