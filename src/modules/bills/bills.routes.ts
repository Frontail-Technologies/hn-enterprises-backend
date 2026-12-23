import { Elysia, t } from "elysia";
import { auth } from "@plugins";
import { errorMessage, ok, statusFromError } from "@utils";
import { billsController } from "./bills.controller";
import { billsService } from "./bills.service";
import { billsImportService } from "./bills.import.service";
import {
  billListQuerySchema,
  createBillBodySchema,
  createBillPaymentBodySchema,
  lockBodySchema,
  releaseBillAmountBodySchema,
  updateBillBodySchema,
  updateBillPaymentBodySchema,
} from "./bills.schema";

const importRow = t.Object({
  billNumber: t.String(), project: t.String(), billDate: t.String(), dueDate: t.String(), amount: t.String(), tax: t.String(),
  tdsIncome: t.String(), tdsGst: t.String(), prs: t.String(), bankGuarantee: t.String(), holdAmount: t.String(), status: t.String(),
  remarks: t.String(), received: t.String(), receivedDate: t.String(), mode: t.String(),
});
const importQuery = t.Object({ billingType: t.Optional(t.Union([t.Literal("standard"), t.Literal("hn")])) });

export const billsRoutes = new Elysia({ prefix: "/bills" })
  .use(auth)
  .get("/", ({ query, currentUser, set }) => billsController.list({ query, currentUser, set }), {
    query: billListQuerySchema,
    requireAuth: true,
  })
  .get("/summary", ({ query, currentUser, set }) => billsController.summary({ query, currentUser, set }), {
    query: billListQuerySchema,
    requireAuth: true,
  })
  // Billing → Import (Bill or HN Billing list): preview, fix a row, then import.
  .post(
    "/import/preview",
    async ({ body, query, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        return ok(await billsImportService.preview(body.file, query.billingType ?? "standard", currentUser));
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to read the bills file") };
      }
    },
    { body: t.Object({ file: t.File() }), query: importQuery, requireRole: ["super_admin", "admin"] },
  )
  .post(
    "/import/validate-row",
    async ({ body, query, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        return ok(await billsImportService.validateRow(body.data, query.billingType ?? "standard", currentUser));
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to check the row") };
      }
    },
    { body: t.Object({ data: importRow }), query: importQuery, requireRole: ["super_admin", "admin"] },
  )
  .post(
    "/import/confirm",
    async ({ body, query, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        return ok(await billsImportService.confirm(body.validRows, query.billingType ?? "standard", currentUser), "Bills imported");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to import the bills") };
      }
    },
    { body: t.Object({ validRows: t.Array(t.Composite([t.Object({ rowNumber: t.Number() }), importRow]), { maxItems: 2000 }) }), query: importQuery, requireRole: ["super_admin", "admin"] },
  )
  .post(
    "/",
    ({ body, currentUser, set }) => billsController.create({ body, currentUser, set }),
    { body: createBillBodySchema, requireRole: ["super_admin", "admin"] },
  )
  .get(
    "/:id",
    ({ params, query, set }) => billsController.get({ params, query, set }),
    {
      params: t.Object({ id: t.String() }),
      query: t.Object({ billingType: t.Optional(t.Union([t.Literal("standard"), t.Literal("hn"), t.Literal("client")])) }),
      requireAuth: true,
    },
  )
  .patch(
    "/:id",
    ({ params, body, currentUser, set }) => billsController.update({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      body: updateBillBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .delete(
    "/:id",
    ({ params, currentUser, set }) => billsController.delete({ params, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      requireRole: ["super_admin", "admin"],
    },
  )
  .get(
    "/:id/payments",
    ({ params, set }) => billsController.listPayments({ params, set }),
    { params: t.Object({ id: t.String() }), requireAuth: true },
  )
  .post(
    "/:id/lock",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        return ok(await billsService.setLocked(params.id, body.locked, currentUser.id), body.locked ? "Bill locked" : "Bill unlocked");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to change the lock") };
      }
    },
    { params: t.Object({ id: t.String() }), body: lockBodySchema, requireRole: ["super_admin", "admin"] },
  )
  .post(
    "/:id/release",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        return ok(await billsService.releaseAmount(params.id, body, currentUser.id), "Released amount recorded");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to record the release") };
      }
    },
    { params: t.Object({ id: t.String() }), body: releaseBillAmountBodySchema, requireRole: ["super_admin", "admin"] },
  )
  .post(
    "/:id/payments",
    ({ params, body, currentUser, set }) =>
      billsController.createPayment({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      body: createBillPaymentBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .patch(
    "/:id/payments/:paymentId",
    ({ params, body, currentUser, set }) => billsController.updatePaymentStatus({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String(), paymentId: t.String() }),
      body: updateBillPaymentBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .delete(
    "/:id/payments/:paymentId",
    ({ params, currentUser, set }) => billsController.deletePayment({ params, currentUser, set }),
    {
      params: t.Object({ id: t.String(), paymentId: t.String() }),
      requireRole: ["super_admin", "admin"],
    },
  );
