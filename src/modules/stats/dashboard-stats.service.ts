import { sql } from "drizzle-orm";
import { getDb } from "@db";
import { customers } from "@db/schema";
import { inProjects } from "@modules/projects/project-access.service";
import { customerStatCondition, customerStatDateCondition } from "@modules/customers/customer-completion";

const STAT_KEYS = [
  "survey-done",
  "gi-done",
  "gc-done",
  "conversion-done",
  "jmr-done",
  "job-card-done",
  "gi-bill-done",
  "gc-bill-done",
  "conversion-bill-done",
  "total-pbg-assignment",
  "connection-remark",
  "total-connection-remark",
  "commissioning",
  "valve-chamber-done",
  "pre-commissioning-done",
  "pole-marker-done",
  "route-marker-done",
  "connection-done",
  "site-expenses-done",
  "laying-done",
  "flushing-testing-done",
  "complaint-customer",
  "customer-resolved",
] as const;

export const dashboardStatsService = {
  async getAdminCounts(
    projectId?: string,
    city?: string,
    options?: {
      siteId?: string;
      month?: number;
      year?: number;
      /** Viewer's accessible project ids (null/undefined = all). */
      projectIds?: string[] | null;
    },
  ) {
    const db = getDb();

    const scope = [];
    if (projectId) scope.push(sql`project_id = ${projectId}`);
    if (options?.siteId) scope.push(sql`site_id = ${options.siteId}`);
    if (city) scope.push(sql`city = ${city}`);
    const projectScope = inProjects(customers.projectId, options?.projectIds ?? null);
    if (projectScope) scope.push(projectScope);
    const whereClause = scope.length > 0 ? sql`WHERE ${sql.join(scope, sql` AND `)}` : sql``;

    const filters = STAT_KEYS.map((key) => {
      const alias = sql.raw(key.replace(/-/g, "_"));
      const condition = customerStatCondition(key) ?? sql`FALSE`;
      const dateCondition = customerStatDateCondition(key, options?.month, options?.year);
      const finalCondition = dateCondition ? sql`(${condition}) AND ${dateCondition}` : condition;
      return sql`COUNT(*) FILTER (WHERE ${finalCondition}) AS ${alias}`;
    });

    const result = await db.execute<Record<string, string>>(sql`
      SELECT COUNT(*) AS total_customers, ${sql.join(filters, sql`, `)}
      FROM customers
      ${whereClause}
    `);

    const row = result[0];

    const counts: Record<string, number> = { "total-customers": Number(row.total_customers) };
    for (const key of STAT_KEYS) {
      counts[key] = Number(row[key.replace(/-/g, "_")]);
    }
    return counts;
  },
};
