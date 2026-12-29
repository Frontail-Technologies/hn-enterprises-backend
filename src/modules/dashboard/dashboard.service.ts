import { and, count, desc, eq, gt, gte, inArray, lt, lte, ne, or, sql, sum } from "drizzle-orm";
import { getDb } from "@db";
import {
  attendance,
  auditLogs,
  billPayments,
  bills,
  complaints,
  customers,
  materials,
  payments,
  projectDprs,
  projectPlans,
  projects,
  workProgressUpdates,
} from "@db/schema";
import { dashboardStatsService } from "@modules/stats/dashboard-stats.service";
import { inProjects } from "@modules/projects/project-access.service";
import { projectPaymentCondition } from "@modules/payments/payments.service";
import { BILL_STATUS_SQL, netPayable } from "@modules/bills/bills.service";
import { DPR_MISSING_FOR_PLAN } from "@modules/planning/project-planning.service";
import { PENDING_SECTION_APPROVAL_SQL } from "@modules/customers/section-review";

/** Project ids the figures cover; null = all projects. */
type Scope = string[] | null;

const uuidList = (ids: string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
const scopeSql = (column: string, scope: Scope) =>
  scope === null ? sql`` : scope.length ? sql`AND ${sql.raw(column)} IN (${uuidList(scope)})` : sql`AND false`;
const paymentScope = (scope: Scope) => (scope === null ? undefined : scope.length ? or(...scope.map((id) => projectPaymentCondition(id))) : sql`false`);

export type DashboardPeriod = "today" | "this-month" | "this-year" | "custom-month" | "custom-year";

export type DashboardOverviewQuery = {
  projectId?: string;
  period?: DashboardPeriod;
  month?: number;
  year?: number;
};

type DashboardMetric = {
  id: string;
  label: string;
  value: string;
  helperText: string;
  href: string;
};

const WORKFLOW_METRIC_ITEMS: Array<{ key: string; label: string; helperText: string }> = [
  { key: "total-customers", label: "Total Customers", helperText: "Master records" },
  { key: "survey-done", label: "Survey Done", helperText: "Survey records" },
  { key: "gi-done", label: "GI Done", helperText: "Installation / report" },
  { key: "gc-done", label: "GC Done", helperText: "GC report / evidence" },
  { key: "conversion-done", label: "Conversion Done", helperText: "Customer conversion" },
  { key: "job-card-done", label: "Job Card Done", helperText: "Job card marked done" },
  { key: "jmr-done", label: "JMR Done", helperText: "Measurement records" },
  { key: "gi-bill-done", label: "GI Bill Done", helperText: "GI invoice completed" },
  { key: "gc-bill-done", label: "GC Bill Done", helperText: "GC invoice completed" },
  { key: "conversion-bill-done", label: "Conversion Bill Done", helperText: "Conversion invoice completed" },
  { key: "connection-remark", label: "Total Connection Remark", helperText: "Sent back / on hold" },
  { key: "total-pbg-assignment", label: "Total PBG Assignment", helperText: "JMR submitted in PBG" },
];

function humanize(value: string) {
  return value
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");
}

function money(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

function toDateOnly(value: Date) {
  return value.toISOString().slice(0, 10);
}

export function getPeriodRange(period: DashboardPeriod | undefined, month?: number, year?: number) {
  const now = new Date();

  if (period === "today") {
    return { from: new Date(now.getFullYear(), now.getMonth(), now.getDate()), to: now };
  }

  if (period === "custom-month" && month && year) {
    return { from: new Date(year, month - 1, 1), to: new Date(year, month, 0, 23, 59, 59) };
  }

  if (period === "custom-year" && year) {
    return { from: new Date(year, 0, 1), to: new Date(year, 11, 31, 23, 59, 59) };
  }

  if (period === "this-year") {
    return { from: new Date(now.getFullYear(), 0, 1), to: now };
  }

  return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: now };
}

async function getFilterProjects(scope: Scope) {
  const db = getDb();
  return db.select({ id: projects.id, name: projects.name }).from(projects).where(inProjects(projects.id, scope)).orderBy(projects.name);
}

async function getProjectsCount(scope: Scope) {
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(projects)
    .where(inProjects(projects.id, scope));
  return row?.value ?? 0;
}

async function getOverdueBillsCount(scope: Scope) {
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(bills)
    .where(and(eq(bills.billType, "standard"), sql`${BILL_STATUS_SQL} = 'overdue'`, inProjects(bills.projectId, scope)));
  return row?.value ?? 0;
}

async function getSubmittedBillsCount(scope: Scope) {
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(bills)
    .where(and(eq(bills.billType, "standard"), sql`${BILL_STATUS_SQL} = 'submitted'`, inProjects(bills.projectId, scope)));
  return row?.value ?? 0;
}

/**
 * A stock alert: the stock is at or under a reorder level that was set (above 0), or below 0.
 * Items with no reorder level that simply have none in store are not alerts.
 */
const STOCK_ALERT = or(and(gt(materials.reorderLevel, "0"), lte(materials.currentBalance, materials.reorderLevel)), lt(materials.currentBalance, "0"));

/** The store is company-wide, so it is left out for someone limited to some projects. */
async function getStockAlertsCount(companyWide: boolean) {
  if (!companyWide) return 0;
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(materials)
    .where(STOCK_ALERT);
  return row?.value ?? 0;
}

/** Customers with a section a supervisor submitted, waiting for an admin (section-review.ts). */
async function getPendingSurveysCount(scope: Scope) {
  const db = getDb();
  const [row] = await db.execute<{ value: string }>(sql`
    SELECT COUNT(*) as value
    FROM customers
    WHERE (${sql.raw(PENDING_SECTION_APPROVAL_SQL)})
    ${scopeSql("project_id", scope)}
  `);
  return Number(row?.value ?? 0);
}

async function getSubmittedPaymentsCount(scope: Scope) {
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(payments)
    .where(and(eq(payments.status, "submitted"), paymentScope(scope)));
  return row?.value ?? 0;
}

/** Everything still to be received on bills sent (not only bills dated in the period), as the Billing page. */
async function getBillingPendingAmount(scope: Scope) {
  const db = getDb();
  const [row] = await db.execute<{ value: string }>(sql`
    SELECT COALESCE(SUM(total_amount + tax - tds_income - tds_gst - prs - (bank_guarantee - bg_released) - (hold_amount - hold_released) - paid_amount), 0) as value
    FROM bills
    WHERE bill_type = 'standard' AND status <> 'draft'
    ${scopeSql("project_id", scope)}
  `);
  return Number(row?.value ?? 0);
}

async function getMonthlyExpensesAmount(scope: Scope, range: { from: Date; to: Date }) {
  const db = getDb();
  const [row] = await db
    .select({ value: sum(payments.amount) })
    .from(payments)
    .where(
      and(
        eq(payments.status, "approved"),
        gte(payments.paymentDate, range.from),
        lte(payments.paymentDate, range.to),
        paymentScope(scope),
      ),
    );
  return Number(row?.value ?? 0);
}

/**
 * "DPR pending" = plans filed in the period (submitted or approved, not sent
 * back) whose supervisor has not yet submitted the DPR for that project and
 * day. Planning is project-wise: one plan and one DPR per supervisor, project
 * and day.
 */
async function getDprPendingCount(scope: Scope, range: { from: Date; to: Date }) {
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(projectPlans)
    .where(
      and(
        ne(projectPlans.status, "sent_back"),
        gte(projectPlans.date, toDateOnly(range.from)),
        lte(projectPlans.date, toDateOnly(range.to)),
        inProjects(projectPlans.projectId, scope),
        DPR_MISSING_FOR_PLAN,
      ),
    );
  return row?.value ?? 0;
}

async function getFieldUpdatesCount(scope: Scope, range: { from: Date; to: Date }) {
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(workProgressUpdates)
    .leftJoin(customers, eq(workProgressUpdates.customerId, customers.id))
    .where(
      and(
        gte(workProgressUpdates.createdAt, range.from),
        lte(workProgressUpdates.createdAt, range.to),
        inProjects(customers.projectId, scope),
      ),
    );
  return row?.value ?? 0;
}

/** Complaints still waiting on the team (open or in progress), whenever they were raised. */
async function getOpenComplaintsCount(scope: Scope) {
  const [row] = await getDb()
    .select({ value: count() })
    .from(complaints)
    .innerJoin(customers, eq(complaints.customerId, customers.id))
    .where(and(inArray(complaints.status, ["open", "in_progress"]), inProjects(customers.projectId, scope)));
  return row?.value ?? 0;
}

async function getAdminMetrics(
  scope: Scope,
  projectId: string | undefined,
  range: { from: Date; to: Date },
  periodParams: { period?: DashboardPeriod; month?: number; year?: number },
  companyWide: boolean,
): Promise<DashboardMetric[]> {
  const scopeQuery = `projectId=${encodeURIComponent(projectId ?? "all")}`;
  const hrefPeriod =
    periodParams.period === "custom-month"
      ? "this-month"
      : periodParams.period === "custom-year"
        ? "this-year"
        : (periodParams.period ?? "this-month");
  const periodQuery = `${scopeQuery}&period=${encodeURIComponent(hrefPeriod)}`;

  const [
    projectsCount,
    overdueBills,
    submittedBills,
    stockAlerts,
    pendingSurveys,
    submittedPayments,
    billingPending,
    monthlyExpenses,
    dprPending,
    fieldUpdates,
    openComplaints,
  ] = await Promise.all([
    getProjectsCount(scope),
    getOverdueBillsCount(scope),
    getSubmittedBillsCount(scope),
    getStockAlertsCount(companyWide),
    getPendingSurveysCount(scope),
    getSubmittedPaymentsCount(scope),
    getBillingPendingAmount(scope),
    getMonthlyExpensesAmount(scope, range),
    getDprPendingCount(scope, range),
    getFieldUpdatesCount(scope, range),
    getOpenComplaintsCount(scope),
  ]);

  const pendingApprovals = pendingSurveys + submittedPayments + submittedBills;

  const metrics: DashboardMetric[] = [
    {
      id: "total-projects",
      label: "Total Projects",
      value: String(projectsCount),
      helperText: "Across selected scope",
      href: `/dashboard/summary/total-projects?${scopeQuery}`,
    },
    {
      id: "overdue-bills",
      label: "Overdue Bills",
      value: String(overdueBills),
      helperText: "Past due date",
      href: `/dashboard/summary/overdue-bills?${scopeQuery}`,
    },
    {
      id: "stock-alerts",
      label: "Stock Alerts",
      value: String(stockAlerts),
      helperText: "Low / out of stock",
      href: `/dashboard/summary/stock-alerts?${scopeQuery}`,
    },
    {
      id: "pending-approvals",
      label: "Pending Approvals",
      value: String(pendingApprovals),
      helperText: "Submitted / sent back",
      href: `/dashboard/summary/pending-approvals?${scopeQuery}`,
    },
    {
      id: "billing-pending",
      label: "Billing Pending",
      value: money(billingPending),
      helperText: "Receivable amount",
      href: `/dashboard/summary/billing-pending?${scopeQuery}`,
    },
    {
      id: "monthly-expenses",
      label: "Monthly Expenses",
      value: money(monthlyExpenses),
      helperText: "Approved expenses",
      href: `/dashboard/summary/monthly-expenses?${periodQuery}`,
    },
    {
      id: "dpr-pending",
      label: "DPR Pending",
      value: String(dprPending),
      helperText: "Supervisor submissions",
      href: `/dashboard/summary/dpr-pending?${periodQuery}`,
    },
    {
      id: "field-updates",
      label: "Field Updates",
      value: String(fieldUpdates),
      helperText: "Site progress logged",
      href: `/dashboard/summary/field-updates?${periodQuery}`,
    },
    {
      id: "open-complaints",
      label: "Open Complaints",
      value: String(openComplaints),
      helperText: "Open / in progress",
      href: "/complaints",
    },
  ];
  return companyWide ? metrics : metrics.filter((metric) => metric.id !== "stock-alerts");
}

async function getWorkflowMetrics(scope: Scope, projectId: string | undefined): Promise<DashboardMetric[]> {
  const counts = await dashboardStatsService.getAdminCounts(undefined, undefined, { projectIds: scope });
  const totalCustomers = counts["total-customers"] ?? 0;

  return WORKFLOW_METRIC_ITEMS.map(({ key, label, helperText }) => {
    const statValue = counts[key] ?? 0;
    const value = key === "total-customers" ? String(statValue) : `${statValue}/${totalCustomers}`;
    return {
      id: key,
      label,
      value,
      helperText,
      href: `/dashboard/stats/${key}?projectId=${encodeURIComponent(projectId ?? "all")}`,
    };
  });
}

async function getAttendanceSummary(userIds: string[] | null) {
  const db = getDb();
  const today = toDateOnly(new Date());

  const [row] = await db
    .select({
      present: sql<number>`count(*) filter (where status = 'present')`,
      late: sql<number>`count(*) filter (where status = 'late')`,
      absent: sql<number>`count(*) filter (where status = 'absent')`,
      leave: sql<number>`count(*) filter (where status = 'leave')`,
    })
    .from(attendance)
    .where(and(eq(attendance.date, today), userIds === null ? undefined : userIds.length ? inArray(attendance.userId, userIds) : sql`false`));

  return [
    { id: "present", label: "Present", value: row?.present ?? 0, helper: "Marked on site" },
    { id: "late", label: "Late", value: row?.late ?? 0, helper: "Late check-in" },
    { id: "absent", label: "Absent", value: row?.absent ?? 0, helper: "Needs review" },
    { id: "leave", label: "Leave", value: row?.leave ?? 0, helper: "Approved leave" },
  ];
}

type DashboardAlert = {
  id: string;
  title: string;
  description: string;
  tone: "warning" | "danger" | "info";
};

async function getAlerts(scope: Scope, companyWide: boolean): Promise<DashboardAlert[]> {
  const db = getDb();

  const [lowStockRows, overdueBillRows, submittedPaymentRows, sentBackRows, submittedPlanRows] = await Promise.all([
    db
      .select({
        id: materials.id,
        name: materials.name,
        currentBalance: materials.currentBalance,
        unit: materials.unit,
        reorderLevel: materials.reorderLevel,
      })
      .from(materials)
      .where(and(STOCK_ALERT, companyWide ? undefined : sql`false`))
      .limit(6),
    db
      .select({
        id: bills.id,
        billNumber: bills.billNumber,
        totalAmount: bills.totalAmount,
        tax: bills.tax,
        paidAmount: bills.paidAmount,
        tdsIncome: bills.tdsIncome,
        tdsGst: bills.tdsGst,
        prs: bills.prs,
        bankGuarantee: bills.bankGuarantee,
        bgReleased: bills.bgReleased,
        holdAmount: bills.holdAmount,
        holdReleased: bills.holdReleased,
      })
      .from(bills)
      .where(and(eq(bills.billType, "standard"), sql`${BILL_STATUS_SQL} = 'overdue'`, inProjects(bills.projectId, scope)))
      .limit(6),
    db
      .select({ id: payments.id, paidTo: payments.paidTo, amount: payments.amount, purpose: payments.purpose, category: payments.category })
      .from(payments)
      .where(and(eq(payments.status, "submitted"), paymentScope(scope)))
      .limit(6),
    db.execute<{ id: string; customer_name: string }>(sql`
      SELECT id, customer_name FROM customers
      WHERE survey->>'approvalStatus' = 'Sent Back'
      ${scopeSql("project_id", scope)}
      LIMIT 6
    `),
    // Project plans waiting for an admin's approval.
    db
      .select({ id: projectPlans.id, date: projectPlans.date, projectName: projects.name, supervisorName: projectPlans.supervisorName })
      .from(projectPlans)
      .leftJoin(projects, eq(projectPlans.projectId, projects.id))
      .where(and(eq(projectPlans.status, "submitted"), inProjects(projectPlans.projectId, scope)))
      .orderBy(desc(projectPlans.date))
      .limit(6),
  ]);

  const alerts: DashboardAlert[] = [
    ...lowStockRows.map((material) => {
      const balance = Number(material.currentBalance);
      return {
        id: `stock-${material.id}`,
        title: `${material.name} needs stock attention`,
        description: `${material.currentBalance} ${material.unit} available (reorder at ${material.reorderLevel})`,
        tone: balance <= 0 ? ("danger" as const) : ("warning" as const),
      };
    }),
    ...overdueBillRows.map((bill) => ({
      id: `bill-${bill.id}`,
      title: `${bill.billNumber} is overdue`,
      description: `${money(netPayable(bill) - Number(bill.paidAmount))} pending`,
      tone: "danger" as const,
    })),
    ...submittedPaymentRows.map((payment) => ({
      id: `payment-${payment.id}`,
      title: "Expense awaiting approval",
      description: `${payment.paidTo ?? "Unknown"} submitted ${money(Number(payment.amount))} for ${payment.purpose || humanize(payment.category)}`,
      tone: "warning" as const,
    })),
    ...sentBackRows.map((customer) => ({
      id: `survey-${customer.id}`,
      title: "Survey sent back",
      description: `${customer.customer_name} needs field correction`,
      tone: "warning" as const,
    })),
    ...submittedPlanRows.map((plan) => ({
      id: `plan-${plan.id}`,
      title: "Plan awaiting approval",
      description: `${plan.projectName ?? "Project"} · ${plan.supervisorName ?? "Supervisor"} · ${plan.date}`,
      tone: "info" as const,
    })),
  ];

  return alerts.slice(0, 6);
}

type DashboardActivityItem = {
  id: string;
  title: string;
  type: "Work" | "Survey" | "DPR" | "Billing" | "System";
  dateTime: string;
};

async function getRecentActivity(viewerProjects: Scope): Promise<DashboardActivityItem[]> {
  const db = getDb();

  const [workRows, dprRows, paymentRows, auditRows] = await Promise.all([
    db
      .select({ id: workProgressUpdates.id, stage: workProgressUpdates.stage, status: workProgressUpdates.status, createdAt: workProgressUpdates.createdAt })
      .from(workProgressUpdates)
      .leftJoin(customers, eq(workProgressUpdates.customerId, customers.id))
      .where(inProjects(customers.projectId, viewerProjects))
      .orderBy(desc(workProgressUpdates.createdAt))
      .limit(6),
    db
      .select({ id: projectDprs.id, status: projectDprs.status, date: projectDprs.date, projectName: projects.name })
      .from(projectDprs)
      .leftJoin(projects, eq(projectDprs.projectId, projects.id))
      .where(inProjects(projectDprs.projectId, viewerProjects))
      .orderBy(desc(projectDprs.date))
      .limit(6),
    db
      .select({ id: payments.id, category: payments.category, status: payments.status, paymentDate: payments.paymentDate })
      .from(payments)
      .where(inProjects(payments.projectId, viewerProjects))
      .orderBy(desc(payments.paymentDate))
      .limit(6),
    db
      .select({ id: auditLogs.id, module: auditLogs.module, action: auditLogs.action, createdAt: auditLogs.createdAt })
      .from(auditLogs)
      // Sign-ins and password events are frequent and drown out operational
      // activity on the dashboard; they stay in Audit Logs / Recent Activity.
      .where(and(ne(auditLogs.module, "auth"), inProjects(auditLogs.projectId, viewerProjects)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(6),
  ]);

  const items: DashboardActivityItem[] = [
    ...workRows.map((row) => ({
      id: `work-${row.id}`,
      title: `${humanize(row.stage)} : ${humanize(row.status)}`,
      type: (row.stage === "survey" ? "Survey" : "Work") as "Survey" | "Work",
      dateTime: row.createdAt.toISOString(),
    })),
    ...dprRows.map((row) => ({
      id: `dpr-${row.id}`,
      title: `DPR ${humanize(row.status)}${row.projectName ? ` · ${row.projectName}` : ""}`,
      type: "DPR" as const,
      dateTime: row.date,
    })),
    ...paymentRows.map((row) => ({
      id: `payment-${row.id}`,
      title: `${humanize(row.category)} ${row.status}`,
      type: "Billing" as const,
      dateTime: row.paymentDate.toISOString(),
    })),
    ...auditRows.map((row) => ({
      id: `audit-${row.id}`,
      title: `${row.module} - ${row.action}`,
      type: "System" as const,
      dateTime: row.createdAt.toISOString(),
    })),
  ];

  return items
    .sort((a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime())
    .slice(0, 6);
}


// ---------------------------------------------------------------------------
// Charts (GET /dashboard/charts) — same project/period filters as the overview.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const STAGE_KEYS = ["survey", "workable", "plumbing_gi", "gc", "commissioning", "conversion"] as const;

type ChartBucketUnit = "day" | "month";

const pad2 = (value: number) => String(value).padStart(2, "0");
const dayBucket = (date: Date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
const monthBucket = (date: Date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-01`;

function bucketKeys(from: Date, to: Date, unit: ChartBucketUnit) {
  const keys: string[] = [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), unit === "day" ? from.getDate() : 1);
  while (cursor <= to) {
    keys.push(unit === "day" ? dayBucket(cursor) : monthBucket(cursor));
    if (unit === "day") cursor.setDate(cursor.getDate() + 1);
    else cursor.setMonth(cursor.getMonth() + 1);
  }
  return keys;
}

/** Customers through each field stage — all-time, same definitions as project health. */
async function getPipeline(scope: Scope) {
  const counts = await dashboardStatsService.getAdminCounts(undefined, undefined, { projectIds: scope });
  return {
    total: counts["total-customers"] ?? 0,
    stages: [
      { key: "survey", label: "Survey", done: counts["survey-done"] ?? 0 },
      { key: "gi", label: "GI", done: counts["gi-done"] ?? 0 },
      { key: "gc", label: "GC", done: counts["gc-done"] ?? 0 },
      { key: "conversion", label: "Conversion", done: counts["conversion-done"] ?? 0 },
      { key: "jmr", label: "JMR", done: counts["jmr-done"] ?? 0 },
    ],
  };
}

/** Field updates per day (periods up to 62 days) or per month, split by stage, gaps filled with zeros. */
async function getFieldTrend(scope: Scope, range: { from: Date; to: Date }) {
  const db = getDb();
  const unit: ChartBucketUnit = range.to.getTime() - range.from.getTime() <= 62 * DAY_MS ? "day" : "month";
  const rows = await db.execute<{ bucket: string; stage: string; n: number }>(sql`
    SELECT to_char(date_trunc(${unit}::text, w.created_at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS bucket, w.stage::text AS stage, COUNT(*)::int AS n
    FROM work_progress_updates w
    JOIN customers c ON c.id = w.customer_id
    WHERE w.created_at >= ${range.from.toISOString()}::timestamptz AND w.created_at <= ${range.to.toISOString()}::timestamptz
      ${scopeSql("c.project_id", scope)}
    GROUP BY 1, 2
  `);
  const byBucket = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const entry = byBucket.get(row.bucket) ?? {};
    entry[row.stage] = Number(row.n);
    byBucket.set(row.bucket, entry);
  }
  return {
    unit,
    stages: STAGE_KEYS,
    points: bucketKeys(range.from, range.to, unit).map((bucket) => {
      const byStage = byBucket.get(bucket) ?? {};
      return { bucket, total: Object.values(byStage).reduce((total, n) => total + n, 0), byStage };
    }),
  };
}

/** Approved expenses per category within the period. */
async function getExpensesByCategory(scope: Scope, range: { from: Date; to: Date }) {
  const db = getDb();
  const rows = await db
    .select({ category: payments.category, amount: sum(payments.amount) })
    .from(payments)
    .where(
      and(
        eq(payments.status, "approved"),
        gte(payments.paymentDate, range.from),
        lte(payments.paymentDate, range.to),
        paymentScope(scope),
      ),
    )
    .groupBy(payments.category);
  return rows
    .map((row) => ({ category: row.category, amount: Number(row.amount ?? 0) }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

/** Per month of `year`: billed (bill total + tax, by bill date) vs collected (bill payments, by payment date). */
async function getBillingByMonth(scope: Scope, year: number) {
  const db = getDb();
  const from = new Date(year, 0, 1);
  const to = new Date(year, 11, 31, 23, 59, 59);
  const [billedRows, collectedRows] = await Promise.all([
    db.execute<{ m: number; amount: string }>(sql`
      SELECT EXTRACT(MONTH FROM b.bill_date AT TIME ZONE 'Asia/Kolkata')::int AS m, SUM(b.total_amount + b.tax) AS amount
      FROM bills b
      WHERE b.bill_type = 'standard' AND b.status <> 'draft' AND b.bill_date >= ${from.toISOString()}::timestamptz AND b.bill_date <= ${to.toISOString()}::timestamptz
        ${scopeSql("b.project_id", scope)}
      GROUP BY 1
    `),
    db.execute<{ m: number; amount: string }>(sql`
      SELECT EXTRACT(MONTH FROM bp.payment_date AT TIME ZONE 'Asia/Kolkata')::int AS m, SUM(bp.amount) AS amount
      FROM ${billPayments} bp
      JOIN bills b ON b.id = bp.bill_id
      WHERE b.bill_type = 'standard' AND b.status <> 'draft' AND bp.status = 'cleared' AND bp.payment_date >= ${from.toISOString()}::timestamptz AND bp.payment_date <= ${to.toISOString()}::timestamptz
        ${scopeSql("b.project_id", scope)}
      GROUP BY 1
    `),
  ]);
  const billed = new Map(billedRows.map((row) => [Number(row.m), Number(row.amount ?? 0)]));
  const collected = new Map(collectedRows.map((row) => [Number(row.m), Number(row.amount ?? 0)]));
  return {
    year,
    months: Array.from({ length: 12 }, (_, index) => ({
      month: index + 1,
      billed: billed.get(index + 1) ?? 0,
      collected: collected.get(index + 1) ?? 0,
    })),
  };
}

/** Who is looking: project ids and people they may see (null = everything). */
export type DashboardViewer = { projectIds: Scope; userIds: string[] | null };
const EVERYTHING: DashboardViewer = { projectIds: null, userIds: null };

/** The chosen project, within what the viewer may see; "all" = everything they may see. */
function resolveScope(projectId: string | undefined, viewer: DashboardViewer): Scope {
  if (!projectId) return viewer.projectIds;
  return viewer.projectIds === null || viewer.projectIds.includes(projectId) ? [projectId] : [];
}

export const dashboardService = {
  async getCharts(query: DashboardOverviewQuery, viewer: DashboardViewer = EVERYTHING) {
    const scope = resolveScope(query.projectId && query.projectId !== "all" ? query.projectId : undefined, viewer);
    const range = getPeriodRange(query.period, query.month, query.year);
    // Billing is always shown per month for one year: the selected year, else the period's year.
    const year = query.year && (query.period === "custom-month" || query.period === "custom-year") ? query.year : range.from.getFullYear();
    const [pipeline, fieldTrend, expensesByCategory, billing] = await Promise.all([
      getPipeline(scope),
      getFieldTrend(scope, range),
      getExpensesByCategory(scope, range),
      getBillingByMonth(scope, year),
    ]);
    return { period: { from: range.from.toISOString(), to: range.to.toISOString() }, pipeline, fieldTrend, expensesByCategory, billing };
  },

  async getOverview(query: DashboardOverviewQuery, viewer: DashboardViewer = EVERYTHING) {
    const projectId = query.projectId && query.projectId !== "all" ? query.projectId : undefined;
    const scope = resolveScope(projectId, viewer);
    const companyWide = viewer.projectIds === null;
    const range = getPeriodRange(query.period, query.month, query.year);

    const [filterProjects, adminMetrics, workflowMetrics, attendanceSummary, alerts, recentActivity] = await Promise.all([
      getFilterProjects(viewer.projectIds),
      getAdminMetrics(scope, projectId, range, { period: query.period, month: query.month, year: query.year }, companyWide),
      getWorkflowMetrics(scope, projectId),
      getAttendanceSummary(viewer.userIds),
      getAlerts(scope, companyWide),
      getRecentActivity(viewer.projectIds),
    ]);

    return {
      filters: { projects: filterProjects },
      metrics: [...adminMetrics, ...workflowMetrics],
      attendance: attendanceSummary,
      alerts,
      recentActivity,
    };
  },
};
