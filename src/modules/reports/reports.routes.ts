import { Elysia, t } from "elysia";
import { auth } from "@plugins";
import type { AuthTokenPayload } from "@types";
import { errorMessage, ok, statusFromError } from "@utils";
import { reportsService } from "./reports.service";

const ADMINS: ["super_admin", "admin"] = ["super_admin", "admin"];
const textMap = t.Optional(t.Record(t.String({ maxLength: 80 }), t.String({ maxLength: 2000 })));

async function run<T>(set: { status?: number | string }, fallback: string, work: () => Promise<T>, message?: string) {
  try {
    return ok(await work(), message);
  } catch (error) {
    set.status = statusFromError(error);
    return { success: false, message: errorMessage(error, fallback) };
  }
}

/**
 * Report paperwork:
 * GET/PUT /reports/settings/:projectId  - the project's logos, RO, standard values, templates
 * /reports/batches                      - reports made for a group of customers (lane / section / area)
 */
export const reportsRoutes = new Elysia({ prefix: "/reports" })
  .use(auth)
  .get(
    "/settings/:projectId",
    ({ params, currentUser, set }) => run(set, "Unable to load the report settings", () => reportsService.getSettings(params.projectId, currentUser as AuthTokenPayload)),
    { params: t.Object({ projectId: t.String({ format: "uuid" }) }), requireRole: ADMINS },
  )
  .put(
    "/settings/:projectId",
    ({ params, body, currentUser, set }) =>
      run(set, "Unable to save the report settings", () => reportsService.saveSettings(params.projectId, body, currentUser as AuthTokenPayload), "Report settings saved"),
    {
      params: t.Object({ projectId: t.String({ format: "uuid" }) }),
      // Logos are small pictures kept as data URLs (shrunk in the browser).
      body: t.Object({ values: textMap, logos: t.Optional(t.Record(t.String({ maxLength: 40 }), t.String({ maxLength: 400_000 }))), templates: textMap }),
      requireRole: ADMINS,
    },
  )
  .get(
    "/batches",
    ({ query, currentUser, set }) => run(set, "Unable to load the reports", () => reportsService.listBatches(query.projectId, currentUser as AuthTokenPayload)),
    { query: t.Object({ projectId: t.String({ format: "uuid" }) }), requireRole: ADMINS },
  )
  .get(
    "/batches/:id",
    ({ params, currentUser, set }) => run(set, "Unable to load the report", () => reportsService.getBatch(params.id, currentUser as AuthTokenPayload)),
    { params: t.Object({ id: t.String({ format: "uuid" }) }), requireRole: ADMINS },
  )
  .post(
    "/batches",
    ({ body, currentUser, set }) => run(set, "Unable to make the report", () => reportsService.createBatch(body, currentUser as AuthTokenPayload), "Report made"),
    {
      body: t.Object({
        projectId: t.String({ format: "uuid" }),
        templateId: t.String({ minLength: 1, maxLength: 80 }),
        kind: t.String({ minLength: 1, maxLength: 40 }),
        name: t.String({ minLength: 1, maxLength: 200 }),
        customerIds: t.Array(t.String({ format: "uuid" }), { minItems: 1, maxItems: 2000 }),
        inputs: t.Optional(t.Record(t.String({ maxLength: 80 }), t.Unknown())),
      }),
      requireRole: ADMINS,
    },
  )
  .patch(
    "/batches/:id",
    ({ params, body, currentUser, set }) => run(set, "Unable to save the report", () => reportsService.updateBatch(params.id, body, currentUser as AuthTokenPayload), "Report saved"),
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        templateId: t.Optional(t.String({ minLength: 1, maxLength: 80 })),
        name: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
        customerIds: t.Optional(t.Array(t.String({ format: "uuid" }), { minItems: 1, maxItems: 2000 })),
        inputs: t.Optional(t.Record(t.String({ maxLength: 80 }), t.Unknown())),
      }),
      requireRole: ADMINS,
    },
  )
  .delete(
    "/batches/:id",
    ({ params, currentUser, set }) => run(set, "Unable to delete the report", () => reportsService.deleteBatch(params.id, currentUser as AuthTokenPayload), "Report deleted"),
    { params: t.Object({ id: t.String({ format: "uuid" }) }), requireRole: ADMINS },
  );
