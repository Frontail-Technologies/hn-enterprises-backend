import { and, count, eq, gte, ne, sql } from "drizzle-orm";
import { getDb } from "@db";
import { projectDprs, projectPlans, projects, projectSites, staff, users } from "@db/schema";
import { DPR_MISSING_FOR_PLAN } from "@modules/planning/project-planning.service";
import { projectPaymentCondition } from "@modules/payments/payments.service";
import { dashboardStatsService } from "@modules/stats/dashboard-stats.service";


async function getCustomerHealth(projectId: string) {
  const counts = await dashboardStatsService.getAdminCounts(projectId);
  return {
    total: counts["total-customers"],
    surveyDone: counts["survey-done"],
    giDone: counts["gi-done"],
    gcDone: counts["gc-done"],
    conversionDone: counts["conversion-done"],
    jmrDone: counts["jmr-done"],
    jmrSubmittedInPbg: counts["total-pbg-assignment"],
    giBillDone: counts["gi-bill-done"],
    gcBillDone: counts["gc-bill-done"],
    conversionBillDone: counts["conversion-bill-done"],
    connectionRemark: counts["connection-remark"],
    /** Every field stage count (dashboard stat keys), for the Work tab. */
    stages: FIELD_STAGE_KEYS.reduce<Record<string, number>>((all, key) => ({ ...all, [key]: Number(counts[key] ?? 0) }), {}),
  };
}

/** Field stages shown on the project Work tab (same keys as the dashboard stat pages). */
const FIELD_STAGE_KEYS = [
  "survey-done",
  "laying-done",
  "flushing-testing-done",
  "pre-commissioning-done",
  "gi-done",
  "gc-done",
  "valve-chamber-done",
  "route-marker-done",
  "pole-marker-done",
  "commissioning",
  "conversion-done",
  "jmr-done",
] as const;

/** Per site: customers, key stages and metres laid (Work tab). */
async function getSiteProgress(projectId: string) {
  const db = getDb();
  const sites = await db.execute<{ id: string; name: string; customers: number; lmcMetres: string; giMetres: string }>(sql`
    SELECT ps.id, ps.name,
           (SELECT count(*)::int FROM customers c WHERE c.site_id = ps.id) AS customers,
           (SELECT coalesce(sum(r.length_metres), 0) FROM customer_lmc_pipe_records r JOIN customers c ON c.id = r.customer_id WHERE c.site_id = ps.id) AS "lmcMetres",
           (SELECT ${giHalfInchMetres} + ${giMetres("giPipeThreeQuarterInch")} + ${giMetres("giPipeOneInch")} + ${giMetres("giPipeOneAndHalfInch")} + ${giMetres("giPipeTwoInch")}
              FROM customers c WHERE c.site_id = ps.id) AS "giMetres"
    FROM project_sites ps
    WHERE ps.project_id = ${projectId}
    ORDER BY ps.name
    LIMIT 60
  `);
  const stageCounts = await Promise.all(
    sites.map((site) => dashboardStatsService.getAdminCounts(projectId, undefined, { siteId: site.id })),
  );
  return sites.map((site, index) => {
    const counts = stageCounts[index] ?? {};
    return {
      id: site.id,
      name: site.name,
      customers: site.customers,
      surveyDone: Number(counts["survey-done"] ?? 0),
      giDone: Number(counts["gi-done"] ?? 0),
      gcDone: Number(counts["gc-done"] ?? 0),
      conversionDone: Number(counts["conversion-done"] ?? 0),
      lmcMetres: Number(site.lmcMetres),
      giMetres: Number(site.giMetres),
    };
  });
}

async function getSites(projectId: string) {
  const db = getDb();
  const rows = await db.execute<{
    id: string;
    name: string;
    status: string;
    supervisor_name: string | null;
    planned_connections: number | null;
    customer_count: string;
  }>(sql`
    SELECT ps.id, ps.name, ps.status, ps.supervisor_name, ps.planned_connections,
      COUNT(c.id) as customer_count
    FROM project_sites ps
    LEFT JOIN customers c ON c.site_id = ps.id
    WHERE ps.project_id = ${projectId}
    GROUP BY ps.id, ps.name, ps.status, ps.supervisor_name, ps.planned_connections
    ORDER BY ps.name
  `);

  const list = rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    supervisorName: row.supervisor_name,
    plannedConnections: row.planned_connections,
    customerCount: Number(row.customer_count),
  }));

  return {
    total: list.length,
    active: list.filter((site) => site.status === "active" || site.status === "in_progress").length,
    list,
  };
}

/** Project-wise plans and DPRs (one per supervisor, project and day). */
async function getDprCounts(projectId: string) {
  const db = getDb();
  const startOfMonth = new Date();
  startOfMonth.setUTCDate(1);
  const startOfMonthDate = startOfMonth.toISOString().slice(0, 10);

  const [[plans], [dprs], [pending]] = await Promise.all([
    db
      .select({
        awaitingApproval: sql<number>`count(*) FILTER (WHERE ${projectPlans.status} = 'submitted')::int`,
        approved: sql<number>`count(*) FILTER (WHERE ${projectPlans.status} = 'approved')::int`,
        sentBack: sql<number>`count(*) FILTER (WHERE ${projectPlans.status} = 'sent_back')::int`,
      })
      .from(projectPlans)
      .where(eq(projectPlans.projectId, projectId)),
    db
      .select({
        submittedThisMonth: sql<number>`count(*) FILTER (WHERE ${projectDprs.status} <> 'draft' AND ${projectDprs.date} >= ${startOfMonthDate})::int`,
        drafts: sql<number>`count(*) FILTER (WHERE ${projectDprs.status} = 'draft')::int`,
      })
      .from(projectDprs)
      .where(eq(projectDprs.projectId, projectId)),
    // Plans (not sent back) whose supervisor hasn't submitted that day's DPR yet.
    db
      .select({ value: count() })
      .from(projectPlans)
      .where(and(eq(projectPlans.projectId, projectId), ne(projectPlans.status, "sent_back"), DPR_MISSING_FOR_PLAN)),
  ]);

  return {
    pending: pending?.value ?? 0,
    submittedThisMonth: dprs?.submittedThisMonth ?? 0,
    /** Plans (what admins approve): waiting, approved, sent back to the supervisor. */
    plans: { awaitingApproval: plans?.awaitingApproval ?? 0, approved: plans?.approved ?? 0, sentBack: plans?.sentBack ?? 0 },
    /** Kept for older admin builds: DPRs are no longer reviewed, so these mirror the plans. */
    awaitingApproval: plans?.awaitingApproval ?? 0,
    approved: plans?.approved ?? 0,
    drafts: dprs?.drafts ?? 0,
    sentBack: plans?.sentBack ?? 0,
  };
}

async function getExpenseTotal(projectId: string) {
  const db = getDb();
  const [row] = await db.execute<{ total: string }>(sql`
    SELECT COALESCE(SUM(amount), 0) as total
    FROM payments
    WHERE status = 'approved' AND (${projectPaymentCondition(projectId)})
  `);

  return { total: Number(row?.total ?? 0) };
}

/** First number in a free-text measurement ("12.5", "12.5 m", "1,250.5", ".5"); 0 when none. */
const giNumber = (key: string) => `COALESCE(NULLIF(substring(replace(COALESCE(c.gi_measurements->>'${key}', ''), ',', '') from '[0-9]*[.]?[0-9]+'), '')::numeric, 0)`;

/** Metres of one GI size over the customers. */
export const giMetres = (key: string) => sql.raw(`COALESCE(SUM(${giNumber(key)}), 0)`);

/** The 1/2" metres: as typed, else TF + inlet + outlet less the other sizes (giHalfMetres in customer-gi-total.ts). */
export const giHalfInchMetres = sql.raw(`COALESCE(SUM(CASE WHEN btrim(COALESCE(c.gi_measurements->>'totalGiPipeHalfInch', '')) <> '' THEN ${giNumber("totalGiPipeHalfInch")}
  ELSE GREATEST(${["tfToRegulator", "inlet", "outlet"].map(giNumber).join(" + ")} - (${["giPipeThreeQuarterInch", "giPipeOneInch", "giPipeOneAndHalfInch", "giPipeTwoInch"].map(giNumber).join(" + ")}), 0) END), 0)`);

/** Work done and billed on the project: LMC metres by pipe size, GI metres, bill amounts. */
async function getWorkTotals(projectId: string) {
  const db = getDb();
  const [lmcRows, [gi], [billing]] = await Promise.all([
    db.execute<{ pipeSize: string; metres: string; customers: number }>(sql`
      SELECT r.pipe_size AS "pipeSize", COALESCE(SUM(r.length_metres), 0) AS metres, COUNT(DISTINCT r.customer_id)::int AS customers
      FROM customer_lmc_pipe_records r
      JOIN customers c ON c.id = r.customer_id
      WHERE c.project_id = ${projectId}
      GROUP BY r.pipe_size
      ORDER BY r.pipe_size
    `),
    db.execute<{ halfInch: string; threeQuarterInch: string; oneInch: string; oneAndHalfInch: string; twoInch: string }>(sql`
      SELECT ${giHalfInchMetres} AS "halfInch",
             ${giMetres("giPipeThreeQuarterInch")} AS "threeQuarterInch",
             ${giMetres("giPipeOneInch")} AS "oneInch",
             ${giMetres("giPipeOneAndHalfInch")} AS "oneAndHalfInch",
             ${giMetres("giPipeTwoInch")} AS "twoInch"
      FROM customers c
      WHERE c.project_id = ${projectId}
    `),
    db.execute<{ bills: number; billed: string; paid: string; net: string; tds: string; bgHeld: string; holdHeld: string }>(sql`
      SELECT COUNT(*)::int AS bills,
             COALESCE(SUM(total_amount + tax), 0) AS billed,
             COALESCE(SUM(paid_amount), 0) AS paid,
             COALESCE(SUM(total_amount + tax - tds_income - tds_gst - prs - (bank_guarantee - bg_released) - (hold_amount - hold_released)), 0) AS net,
             COALESCE(SUM(tds_income + tds_gst), 0) AS tds,
             COALESCE(SUM(bank_guarantee - bg_released), 0) AS "bgHeld",
             COALESCE(SUM(hold_amount - hold_released), 0) AS "holdHeld"
      FROM bills
      WHERE bill_type = 'standard' AND project_id = ${projectId} AND status <> 'draft'
    `),
  ]);

  const giSizes = {
    halfInch: Number(gi?.halfInch ?? 0),
    threeQuarterInch: Number(gi?.threeQuarterInch ?? 0),
    oneInch: Number(gi?.oneInch ?? 0),
    oneAndHalfInch: Number(gi?.oneAndHalfInch ?? 0),
    twoInch: Number(gi?.twoInch ?? 0),
  };
  const lmc = lmcRows.map((row) => ({ pipeSize: row.pipeSize, metres: Number(row.metres), customers: row.customers }));
  const billed = Number(billing?.billed ?? 0);
  const paid = Number(billing?.paid ?? 0);

  return {
    lmc: { bySize: lmc, totalMetres: lmc.reduce((sum, row) => sum + row.metres, 0) },
    gi: { ...giSizes, totalMetres: Object.values(giSizes).reduce((sum, value) => sum + value, 0) },
    billing: {
      bills: billing?.bills ?? 0,
      billed,
      paid,
      // Net of TDS, PRS and amounts the client still holds (BG, hold).
      outstanding: Math.max(Number(billing?.net ?? billed) - paid, 0),
      tds: Number(billing?.tds ?? 0),
      bgHeld: Number(billing?.bgHeld ?? 0),
      holdHeld: Number(billing?.holdHeld ?? 0),
    },
  };
}

async function getLowStockAlertCount(projectId: string) {
  const db = getDb();
  const [row] = await db.execute<{ value: string }>(sql`
    SELECT COUNT(DISTINCT m.id) as value
    FROM materials m
    WHERE m.current_balance <= m.reorder_level
    AND EXISTS (
      SELECT 1 FROM material_transactions mt
      JOIN project_sites ps ON ps.id = mt.site_id
      WHERE mt.material_id = m.id AND ps.project_id = ${projectId}
    )
  `);

  return Number(row?.value ?? 0);
}

async function getTeamCounts(projectId: string) {
  const db = getDb();

  const [[supervisorRow], [plumberRow], [staffCount]] = await Promise.all([
    db.execute<{ value: string }>(sql`
      SELECT COUNT(DISTINCT distinct_supervisors.supervisor_id) as value FROM (
        SELECT ${projectSites.supervisorId} as supervisor_id FROM ${projectSites}
        WHERE ${projectSites.projectId} = ${projectId} AND ${projectSites.supervisorId} IS NOT NULL
        UNION
        SELECT ${staff.userId} as supervisor_id FROM ${staff}
        INNER JOIN ${users} ON ${staff.userId} = ${users.id}
        WHERE ${staff.assignedProjectId} = ${projectId}
          AND ${users.role} = 'supervisor' AND ${users.status} = 'active'
      ) distinct_supervisors
      INNER JOIN ${users} ON ${users.id} = distinct_supervisors.supervisor_id
      WHERE ${users.status} = 'active'
    `),
    db.execute<{ value: string }>(sql`
      SELECT COUNT(DISTINCT plumber_id) as value
      FROM customers
      WHERE project_id = ${projectId} AND plumber_id IS NOT NULL AND status != 'archived'
    `),
    db
      .select({ value: count() })
      .from(staff)
      .innerJoin(users, eq(staff.userId, users.id))
      .where(and(eq(staff.assignedProjectId, projectId), eq(users.status, "active"))),
  ]);

  return {
    supervisors: Number(supervisorRow?.value ?? 0),
    plumbers: Number(plumberRow?.value ?? 0),
    staff: staffCount.value,
  };
}

export const projectsSummaryService = {
  async getSummary(projectId: string) {
    const db = getDb();
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!project) throw new Error("Project not found");

    const [customers, sites, dpr, expenses, lowStockAlerts, team, work, siteProgress] = await Promise.all([
      getCustomerHealth(projectId),
      getSites(projectId),
      getDprCounts(projectId),
      getExpenseTotal(projectId),
      getLowStockAlertCount(projectId),
      getTeamCounts(projectId),
      getWorkTotals(projectId),
      getSiteProgress(projectId),
    ]);

    return {
      project,
      customers,
      sites,
      dpr,
      expenses,
      materials: { lowStockAlerts },
      team,
      work: { ...work, bySite: siteProgress },
    };
  },
};
