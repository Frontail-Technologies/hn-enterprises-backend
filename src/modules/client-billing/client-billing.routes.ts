import { Elysia, t } from "elysia";
import { auth } from "@plugins";
import type { AuthTokenPayload } from "@types";
import { errorMessage, ok, statusFromError } from "@utils";
import { companyBodySchema, markerBodySchema, openingBillSchema, raBillBodySchema, raBillPatchSchema, raBillSubmitSchema, sivBodySchema, sorBodySchema } from "./client-billing.schema";
import { clientBillingService as service } from "./client-billing.service";

const ADMINS: ["super_admin", "admin"] = ["super_admin", "admin"];
const id = t.Object({ id: t.String({ format: "uuid" }) });
const project = t.Object({ projectId: t.String({ format: "uuid" }) });

async function run<T>(set: { status?: number | string }, fallback: string, work: () => Promise<T>, message?: string) {
  try {
    return ok(await work(), message);
  } catch (error) {
    set.status = statusFromError(error);
    return { success: false, message: errorMessage(error, fallback) };
  }
}

/**
 * Client billing (RA bills in the client's format):
 * /client-billing/company                       contractor details on every bill
 * /client-billing/projects/:projectId/markers   route / pole markers, chambers, PE valves
 * /client-billing/projects/:projectId/sivs      material issued by the client
 * /client-billing/projects/:projectId/sor       schedule of rates (replaced whole)
 * /client-billing/projects/:projectId/bills     RA bills;  /client-billing/bills/:id (+ /data, /submit, /reopen)
 */
export const clientBillingRoutes = new Elysia({ prefix: "/client-billing" })
  .use(auth)
  .get("/company", ({ set }) => run(set, "Unable to load the company details", () => service.company()), { requireRole: ADMINS })
  .put("/company", ({ body, currentUser, set }) => run(set, "Unable to save the company details", () => service.saveCompany(body, currentUser as AuthTokenPayload), "Company details saved"), {
    body: companyBodySchema,
    requireRole: ADMINS,
  })
  .group("/projects/:projectId", (app) =>
    app
      .get("/gi-summary", ({ params, query, currentUser, set }) => run(set, "Unable to load the GI summary", () => service.giSummary(params.projectId, currentUser as AuthTokenPayload, query.from, query.to)), {
        params: project,
        query: t.Object({ from: t.Optional(t.String({ maxLength: 10 })), to: t.Optional(t.String({ maxLength: 10 })) }),
        requireRole: ADMINS,
      })
      .get("/gc-summary", ({ params, query, currentUser, set }) => run(set, "Unable to load the GC summary", () => service.gcSummary(params.projectId, currentUser as AuthTokenPayload, query.from, query.to)), {
        params: project,
        query: t.Object({ from: t.Optional(t.String({ maxLength: 10 })), to: t.Optional(t.String({ maxLength: 10 })) }),
        requireRole: ADMINS,
      })
      .get("/mdpe-laying", ({ params, currentUser, set }) => run(set, "Unable to load the MDPE laying", () => service.mdpeLaying(params.projectId, currentUser as AuthTokenPayload)), { params: project, requireRole: ADMINS })
      .get(
        "/bill-template",
        async ({ params, currentUser, set }) => {
          try {
            const bytes = await service.billTemplate(params.projectId, currentUser as AuthTokenPayload);
            return new Response(bytes, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Cache-Control": "private, max-age=300" } });
          } catch (error) {
            set.status = statusFromError(error);
            return { success: false, message: errorMessage(error, "Unable to load the bill template") };
          }
        },
        { params: project, requireRole: ADMINS },
      )
      .get("/markers", ({ params, currentUser, set }) => run(set, "Unable to load the markers", () => service.listMarkers(params.projectId, currentUser as AuthTokenPayload)), { params: project, requireRole: ADMINS })
      .post("/markers", ({ params, body, currentUser, set }) => run(set, "Unable to add the marker", () => service.createMarker(params.projectId, body, currentUser as AuthTokenPayload), "Marker added"), {
        params: project,
        body: markerBodySchema,
        requireRole: ADMINS,
      })
      .get("/sivs", ({ params, currentUser, set }) => run(set, "Unable to load the SIVs", () => service.listSivs(params.projectId, currentUser as AuthTokenPayload)), { params: project, requireRole: ADMINS })
      .post("/sivs", ({ params, body, currentUser, set }) => run(set, "Unable to add the SIV", () => service.createSiv(params.projectId, body, currentUser as AuthTokenPayload), "SIV added"), {
        params: project,
        body: sivBodySchema,
        requireRole: ADMINS,
      })
      .get("/sor", ({ params, currentUser, set }) => run(set, "Unable to load the schedule of rates", () => service.sor(params.projectId, currentUser as AuthTokenPayload)), { params: project, requireRole: ADMINS })
      .put("/sor", ({ params, body, currentUser, set }) => run(set, "Unable to save the schedule of rates", () => service.saveSor(params.projectId, body.items, currentUser as AuthTokenPayload), "Schedule of rates saved"), {
        params: project,
        body: sorBodySchema,
        requireRole: ADMINS,
      })
      .get("/bills", ({ params, currentUser, set }) => run(set, "Unable to load the RA bills", () => service.listBills(params.projectId, currentUser as AuthTokenPayload)), { params: project, requireRole: ADMINS })
      .post("/bills/opening", ({ params, body, currentUser, set }) => run(set, "Unable to save the opening bill", () => service.saveOpeningBill(params.projectId, body, currentUser as AuthTokenPayload), "Opening bill saved"), {
        params: project,
        body: openingBillSchema,
        requireRole: ADMINS,
      })
      .post("/bills/import", ({ params, body, currentUser, set }) => run(set, "Unable to import the Excel bill", () => service.importBill(params.projectId, body, currentUser as AuthTokenPayload), "Excel bill imported"), {
        params: project,
        body: t.Object({ items: sorBodySchema.properties.items, sivs: t.Optional(t.Array(sivBodySchema, { maxItems: 500 })), opening: openingBillSchema }),
        requireRole: ADMINS,
      })
      .post("/bills", ({ params, body, currentUser, set }) => run(set, "Unable to create the RA bill", () => service.createBill(params.projectId, body, currentUser as AuthTokenPayload), "RA bill created"), {
        params: project,
        body: raBillBodySchema,
        requireRole: ADMINS,
      }),
  )
  .patch("/markers/:id", ({ params, body, currentUser, set }) => run(set, "Unable to save the marker", () => service.updateMarker(params.id, body, currentUser as AuthTokenPayload), "Marker saved"), {
    params: id,
    body: t.Partial(markerBodySchema),
    requireRole: ADMINS,
  })
  .delete("/markers/:id", ({ params, currentUser, set }) => run(set, "Unable to delete the marker", () => service.deleteMarker(params.id, currentUser as AuthTokenPayload), "Marker deleted"), { params: id, requireRole: ADMINS })
  .patch("/sivs/:id", ({ params, body, currentUser, set }) => run(set, "Unable to save the SIV", () => service.updateSiv(params.id, body, currentUser as AuthTokenPayload), "SIV saved"), {
    params: id,
    body: t.Partial(sivBodySchema),
    requireRole: ADMINS,
  })
  .delete("/sivs/:id", ({ params, currentUser, set }) => run(set, "Unable to delete the SIV", () => service.deleteSiv(params.id, currentUser as AuthTokenPayload), "SIV deleted"), { params: id, requireRole: ADMINS })
  .get("/bills/:id/data", ({ params, currentUser, set }) => run(set, "Unable to load the RA bill", () => service.billData(params.id, currentUser as AuthTokenPayload)), { params: id, requireRole: ADMINS })
  .patch("/bills/:id", ({ params, body, currentUser, set }) => run(set, "Unable to save the RA bill", () => service.updateBill(params.id, body, currentUser as AuthTokenPayload), "RA bill saved"), {
    params: id,
    body: raBillPatchSchema,
    requireRole: ADMINS,
  })
  .delete("/bills/:id", ({ params, currentUser, set }) => run(set, "Unable to delete the RA bill", () => service.deleteBill(params.id, currentUser as AuthTokenPayload), "RA bill deleted"), { params: id, requireRole: ADMINS })
  .post("/bills/:id/submit", ({ params, body, currentUser, set }) => run(set, "Unable to submit the RA bill", () => service.submitBill(params.id, body, currentUser as AuthTokenPayload), "RA bill submitted"), {
    params: id,
    body: raBillSubmitSchema,
    requireRole: ADMINS,
  })
  .post("/bills/:id/reopen", ({ params, currentUser, set }) => run(set, "Unable to reopen the RA bill", () => service.reopenBill(params.id, currentUser as AuthTokenPayload), "RA bill reopened"), { params: id, requireRole: ADMINS });
