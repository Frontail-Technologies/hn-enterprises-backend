import { and, eq, inArray } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { getDb } from "@db";
import { bills, complaints, customers, dprRecords, materialTransactions, payments, projectDprs, projectPlans, projectSites, sitePlans } from "@db/schema";
import {
  accessibleSupervisorIds,
  assertCustomerAccess,
  assertPlumberAccess,
  assertProjectAccess,
} from "@modules/projects/project-access.service";
import type { AuthTokenPayload } from "@types";

/**
 * What an "admin" (project admin) may call. They work only inside the projects
 * a super admin assigned to them, so this is an allow list: a route that is not
 * here is refused for them, including every new one until it is added.
 *
 * - `open`: the service behind the route already limits what it returns or
 *   accepts to the viewer's projects (accessibleProjectIds), or it is their own
 *   data / shared reference lists (Masters).
 * - everything else checks the record in the address and the links in the body
 *   before the handler runs.
 */

type Fields = Record<string, unknown>;
type Context = { user: AuthTokenPayload; params: Fields; query: Fields; body: Fields };
type Check = (context: Context) => Promise<void> | void;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const open: Check = () => {};
const all =
  (...checks: Check[]): Check =>
  async (context) => {
    for (const check of checks) await check(context);
  };

/** The record `params[param]` of `table` must belong to one of their projects. */
const record =
  (table: PgTable & { id: AnyPgColumn; projectId: AnyPgColumn }, label: string, param = "id"): Check =>
  async ({ user, params }) => {
    const id = text(params[param]);
    const [row] = UUID.test(id) ? await getDb().select({ projectId: table.projectId }).from(table).where(eq(table.id, id)).limit(1) : [];
    if (!row) throw new Error(`${label} not found`);
    await assertProjectAccess(user, row.projectId as string | null);
  };

/** Every id in `body.ids` must belong to one of their projects. */
const records =
  (table: PgTable & { id: AnyPgColumn; projectId: AnyPgColumn }): Check =>
  async ({ user, body }) => {
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(text))].filter((id) => UUID.test(id)) : [];
    if (!ids.length) return;
    const rows = await getDb().selectDistinct({ projectId: table.projectId }).from(table).where(inArray(table.id, ids));
    for (const row of rows) await assertProjectAccess(user, row.projectId as string | null);
  };

const projectParam: Check = ({ user, params }) => assertProjectAccess(user, text(params.id));

const customerParam: Check = async ({ user, params }) => {
  const id = text(params.id);
  if (!UUID.test(id)) throw new Error("Customer not found");
  await assertCustomerAccess(user, id);
};

const complaintParam: Check = async ({ user, params }) => {
  const id = text(params.id);
  const [row] = UUID.test(id) ? await getDb().select({ customerId: complaints.customerId }).from(complaints).where(eq(complaints.id, id)).limit(1) : [];
  if (!row) throw new Error("Complaint not found");
  await assertCustomerAccess(user, row.customerId);
};

async function checkLinks(user: AuthTokenPayload, fields: Fields) {
  if (text(fields.projectId)) await assertProjectAccess(user, text(fields.projectId));
  if (text(fields.customerId)) await assertCustomerAccess(user, text(fields.customerId));
  if (text(fields.plumberId)) await assertPlumberAccess(user, text(fields.plumberId));
  if (text(fields.supervisorId)) {
    const ids = await accessibleSupervisorIds(user);
    if (ids !== null && !ids.includes(text(fields.supervisorId))) {
      throw new Error("You do not have permission to use this supervisor - they are not on your project");
    }
  }
  if (text(fields.siteId)) {
    const [site] = await getDb().select({ projectId: projectSites.projectId }).from(projectSites).where(eq(projectSites.id, text(fields.siteId))).limit(1);
    await assertProjectAccess(user, site?.projectId);
  }
}

/** Project / customer / plumber / supervisor / site named in the body must be theirs. */
const bodyLinks: Check = ({ user, body }) => checkLinks(user, body);

/** New records need a project of theirs (a customer brings its own). */
const bodyProject: Check = async ({ user, body }) => {
  if (!text(body.projectId) && !text(body.customerId)) throw new Error("You do not have permission to save this without one of your projects");
  await checkLinks(user, body);
};

/** An edit may not move a record out of their projects ("" = no project). */
const keepsProject: Check = ({ body }) => {
  if (body.projectId !== undefined && !text(body.projectId) && !text(body.customerId)) {
    throw new Error("You do not have permission to save this without one of your projects");
  }
};

const attendanceUser: Check = ({ user, body }) => checkLinks(user, { supervisorId: text(body.userId) || "-" });

const bill = record(bills, "Bill");
const expense = record(payments, "Expense");
const transaction = record(materialTransactions, "Transaction");

export const PROJECT_ADMIN_ROUTES: Record<string, Check> = {
  // Projects: view and edit the assigned ones. Creating, deleting and the team stay with the super admin.
  "GET /projects": open,
  "GET /projects/sites": open,
  "GET /projects/:id": projectParam,
  "GET /projects/:id/summary": projectParam,
  "GET /projects/:id/team": projectParam,
  "GET /projects/:id/members": projectParam,
  "PATCH /projects/:id": projectParam,
  "GET /projects/:id/sites": projectParam,
  "POST /projects/:id/sites": all(projectParam, bodyLinks),
  "PATCH /projects/:id/sites/:siteId": all(projectParam, bodyLinks),
  "DELETE /projects/:id/sites/:siteId": projectParam,
  "GET /projects/:id/documents": projectParam,
  "POST /projects/:id/documents": projectParam,
  "DELETE /projects/:id/documents/:documentId": projectParam,

  // Customers (no Excel import: a sheet can name any project).
  "GET /customers": open,
  "GET /customers/ids": open,
  "GET /customers/filter-options": open,
  "GET /customers/columns": open,
  "GET /customers/fitting-materials": open,
  "PUT /customers/columns": open,
  "DELETE /customers/columns": open,
  "POST /customers/meter-scan": bodyLinks,
  "POST /customers/temp-ids/replace": open,
  "POST /customers": bodyProject,
  "POST /customers/with-pipe-records": bodyProject,
  "POST /customers/field": bodyProject,
  "POST /customers/bulk/update": ({ user, body }) => checkLinks(user, (body.changes ?? {}) as Fields),
  "POST /customers/bulk/remark": open,
  "POST /customers/bulk/approve": open,
  "POST /customers/bulk/gc-drawing": open,
  "POST /customers/bulk/gi-drawing": open,
  "POST /customers/bulk/delete": open,
  "GET /customers/:id": customerParam,
  "PATCH /customers/:id": all(customerParam, bodyLinksExceptUnchangedPlumber()),
  "PATCH /customers/:id/with-pipe-records": all(customerParam, bodyLinksExceptUnchangedPlumber()),
  "GET /customers/:id/delete-impact": customerParam,
  "DELETE /customers/:id": customerParam,
  "DELETE /customers/:id/field": customerParam,
  "PATCH /customers/:id/sections/:sectionKey/completion": customerParam,
  "POST /customers/:id/sections/:sectionKey/review": customerParam,
  "PUT /customers/:id/isometric": customerParam,
  "PATCH /customers/:id/material-from-drawing": customerParam,
  "POST /customers/:id/stock-from-drawing": customerParam,
  // Locks (modules/locks): the route itself checks the record's project.
  "GET /locks/:type/:id": open,
  "POST /locks/bulk/:type": open,
  "POST /locks/:type/:id": open,
  "POST /locks/:type/:id/open": open,
  "POST /locks/:type/:id/pin": open,
  "GET /locks/:type/:id/supervisors": open,
  "GET /customers/:id/lmc-pipes": customerParam,
  "PUT /customers/:id/lmc-pipes": customerParam,
  "GET /customers/:id/documents": customerParam,
  "POST /customers/:id/documents": customerParam,
  "DELETE /customers/:id/documents/:documentId": customerParam,
  "GET /customers/:id/notes": customerParam,
  "POST /customers/:id/notes": customerParam,

  // Bills
  "GET /bills": open,
  "GET /bills/summary": open,
  "POST /bills": bodyProject,
  "GET /bills/:id": bill,
  "PATCH /bills/:id": all(bill, keepsProject, bodyLinks),
  "DELETE /bills/:id": bill,
  "POST /bills/:id/lock": bill,
  "POST /bills/:id/release": bill,
  "GET /bills/:id/payments": bill,
  "POST /bills/:id/payments": bill,
  "PATCH /bills/:id/payments/:paymentId": bill,
  "DELETE /bills/:id/payments/:paymentId": bill,

  // Expenses
  "GET /payments": open,
  "GET /payments/summary": open,
  "GET /payments/filter-values": open,
  "POST /payments": bodyProject,
  "GET /payments/:id": expense,
  "PATCH /payments/:id": all(expense, keepsProject, bodyLinks),
  "DELETE /payments/:id": expense,
  "POST /payments/:id/lock": expense,

  // Complaints
  "GET /complaints": open,
  "GET /complaints/status-counts": open,
  "POST /complaints": bodyProject,
  "PATCH /complaints/:id": all(complaintParam, bodyLinks),
  "DELETE /complaints/:id": complaintParam,
  "POST /complaints/:id/push": complaintParam,

  // Planning / DPR
  "GET /planning/project-plans": open,
  "PUT /planning/project-plans": bodyProject,
  "POST /planning/project-plans/review": records(projectPlans),
  "PATCH /planning/project-plans/:id": record(projectPlans, "Plan"),
  "DELETE /planning/project-plans/:id": record(projectPlans, "Plan"),
  "GET /planning/project-dprs": open,
  "PUT /planning/project-dprs": bodyProject,
  "PATCH /planning/project-dprs/:id": record(projectDprs, "DPR"),
  "DELETE /planning/project-dprs/:id": record(projectDprs, "DPR"),
  "GET /planning/project-overview": open,
  "GET /planning/customers": open,
  "GET /planning/project-customers": open,
  "GET /planning/site-plans": open,
  "GET /planning/site-plans/overview": open,
  "GET /planning/dpr-records": open,
  "GET /planning/dpr-records/overview": open,
  "GET /planning/site-customers": open,
  "PATCH /planning/site-plans/:id": record(sitePlans, "Plan"),
  "DELETE /planning/site-plans/:id": record(sitePlans, "Plan"),
  "POST /planning/site-plans/review": records(sitePlans),
  "PATCH /planning/dpr-records/:id": record(dprRecords, "DPR"),
  "DELETE /planning/dpr-records/:id": record(dprRecords, "DPR"),

  // Material of their projects (the item list itself is shared; only the super admin changes it).
  "GET /inventory/overview": open,
  "GET /materials": open,
  "GET /materials/transactions": open,
  "POST /materials/transactions": bodyLinks,
  "GET /materials/plumber-balances": open,
  "GET /materials/total-issue": open,
  "GET /materials/project-usage": open,
  "GET /materials/stock-balances": open,
  "POST /materials/transactions/:id/reverse": transaction,
  "POST /materials/transactions/:id/undo": transaction,
  // Only puts back what this same user deleted a moment ago.
  "POST /recycle-bin/undo": open,
  // Shared reference list (symbols for the isometric drawing).
  "GET /drawing-symbols": open,
  "POST /materials/transactions/:id/correct": all(transaction, keepsProject, bodyLinks),
  "GET /materials/:id": open,
  "GET /materials/:id/overview": open,
  "GET /materials/:id/transactions": open,

  // People: only those on their projects, to look at and pick from.
  "GET /plumbers": open,
  "GET /plumbers/:id": open,
  "GET /users": open,
  "GET /attendance": open,
  "PUT /attendance": attendanceUser,
  "POST /attendance/check-in": open,
  "POST /attendance/check-out": open,
  "GET /attendance/me": open,
  "GET /attendance/me/:date": open,

  // Dashboard, progress, activity
  "GET /dashboard/overview": open,
  "GET /dashboard/charts": open,
  "GET /dashboard/customer-map": open,
  "GET /stats/summary": open,
  "GET /stats/admin-summary": open,
  "GET /stats/:type/details": open,
  "GET /work-progress": open,
  "GET /work-progress/queue": open,
  "GET /work-progress/queue/summary": open,
  "POST /work-progress": bodyLinks,
  "GET /documents": open,
  "GET /activity": open,
  "GET /exports/customers": open,

  // Their own things and shared reference lists
  "GET /masters/values": open,
  "GET /masters/custom-fields": open,
  "GET /masters/custom-fields/groups": open,
  "GET /masters/holidays": open,
  "GET /report-templates": open,
  // The reports service checks the project of every settings / batch call.
  "GET /reports/settings/:projectId": open,
  "PUT /reports/settings/:projectId": open,
  "GET /reports/batches": open,
  "GET /reports/batches/:id": open,
  "POST /reports/batches": open,
  "PATCH /reports/batches/:id": open,
  "DELETE /reports/batches/:id": open,
  // The mdpe service checks the project of every line / shot call.
  "GET /mdpe-lines": open,
  "POST /mdpe-lines": open,
  "GET /mdpe-lines/:id": open,
  "PATCH /mdpe-lines/:id": open,
  "DELETE /mdpe-lines/:id": open,
  "POST /mdpe-lines/:id/move": open,
  "POST /mdpe-lines/:id/shots": open,
  "POST /hdd-shots/import": open,
  "GET /hdd-shots/:id": open,
  "PATCH /hdd-shots/:id": open,
  "DELETE /hdd-shots/:id": open,
  "GET /notifications": open,
  "PATCH /notifications/:id/read": open,
  "POST /notifications/mark-all-read": open,
  "DELETE /notifications/:id": open,
  "POST /push-tokens": open,
  "DELETE /push-tokens": open,
  "POST /uploads": open,
};

/**
 * A customer form re-sends every field. Its current plumber may have left the
 * project's team since, so an unchanged plumber is not checked again.
 */
function bodyLinksExceptUnchangedPlumber(): Check {
  return async ({ user, params, body }) => {
    const plumberId = text(body.plumberId);
    const [same] = plumberId
      ? await getDb()
          .select({ id: customers.id })
          .from(customers)
          .where(and(eq(customers.id, text(params.id)), eq(customers.plumberId, plumberId)))
          .limit(1)
      : [];
    await checkLinks(user, same ? { ...body, plumberId: undefined } : body);
  };
}

/** "GET /api/bills/" and "GET /bills" are the same rule. */
export function projectAdminRuleKey(method: string, route: string) {
  return `${method} ${route.replace(/^\/api(?=\/|$)/, "").replace(/\/+$/, "") || "/"}`;
}

const asFields = (value: unknown) => (value && typeof value === "object" ? (value as Fields) : {});

/** Throws when a project admin may not make this call. */
export async function assertProjectAdminRoute(
  user: AuthTokenPayload,
  request: { method: string; route: string; params?: unknown; query?: unknown; body?: unknown },
) {
  const check = PROJECT_ADMIN_ROUTES[projectAdminRuleKey(request.method, request.route)];
  if (!check) throw new Error("You do not have permission to perform this action");
  await check({ user, params: asFields(request.params), query: asFields(request.query), body: asFields(request.body) });
}
