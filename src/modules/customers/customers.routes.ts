import { Elysia, t } from "elysia";
import { asc, isNull } from "drizzle-orm";
import { getDb } from "@db";
import { materials } from "@db/schema";
import { stockFromDrawing } from "./customer-stock.service";
import { auth } from "@plugins";
import { lockGuard } from "@modules/locks/lock-guard";
import type { AuthTokenPayload } from "@types";
import { errorMessage, ok, statusFromError } from "@utils";
import { meterScanService } from "./meter-scan.service";
import { gcImportBodySchema, importGcData } from "./customer-gc-import";
import { giImportBodySchema, importGiData } from "./customer-gi-import";
import { customersService } from "./customers.service";
import { fieldCustomerBodySchema } from "./customers.schema";
import { customersController, customersBulkController } from "./customers.controller";
import {
  createCustomerBodySchema,
  createCustomerDocumentBodySchema,
  createCustomerNoteBodySchema,
  createCustomerWithPipeRecordsBodySchema,
  customerFilterOptionsQuerySchema,
  customerListQuerySchema,
  saveCustomerColumnsBodySchema,
  saveIsometricDrawingBodySchema,
  setSectionCompletionBodySchema,
  updateCustomerBodySchema,
  updateCustomerWithPipeRecordsBodySchema,
  upsertLmcPipeRecordBodySchema,
} from "./customers.schema";
import { replaceTempIdsBodySchema } from "./customers.schema";
import { bulkApproveBodySchema, bulkDeleteBodySchema, bulkGcDrawingBodySchema, bulkGiDrawingBodySchema, bulkRemarkBodySchema, bulkUpdateBodySchema } from "./customers-bulk.schema";

export const customersRoutes = new Elysia({ prefix: "/customers" })
  .use(auth)
  // AI meter scan: photo -> meter no / reading / type / regulator no, for the user to confirm.
  .post(
    "/meter-scan",
    async ({ body, currentUser, set }) => {
      try {
        const values = (body ?? {}) as Record<string, unknown>;
        if (!(values.file instanceof File)) throw new Error("Photo is required");
        const customerId = typeof values.customerId === "string" && values.customerId ? values.customerId : undefined;
        return ok(await meterScanService.scan(values.file, customerId, currentUser as AuthTokenPayload));
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Couldn't scan the meter - please type the values in") };
      }
    },
    { requireAuth: true },
  )
  .get("/", ({ query, currentUser, set }) => customersController.list({ query, currentUser, set }), {
    query: customerListQuerySchema,
    requireAuth: true,
  })
  // Static path, registered ahead of `/:id` for clarity (matches the bulk
  // routes' convention below - Elysia already prioritizes static routes).
  // The stock master's materials, for picking a customer's fittings & accessories.
  .get(
    "/fitting-materials",
    async ({ query, set }) => {
      try {
        const rows = await getDb()
          // With how each is drawn (isometric picker) and whether it is archived. Archived ones only
          // when asked (the web app's drawing needs them for old drawings; the mobile pickers don't).
          .select({ id: materials.id, name: materials.name, unit: materials.unit, category: materials.category, drawing: materials.drawing, archivedAt: materials.archivedAt })
          .from(materials)
          .where(query.includeArchived === "1" ? undefined : isNull(materials.archivedAt))
          .orderBy(asc(materials.category), asc(materials.name));
        return ok(rows);
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to load the materials") };
      }
    },
    { query: t.Object({ includeArchived: t.Optional(t.String()) }), requireAuth: true },
  )
  .get(
    "/columns",
    ({ currentUser, set }) => customersController.getColumns({ currentUser, set }),
    { requireAuth: true },
  )
  .get(
    "/filter-options",
    ({ query, currentUser, set }) => customersController.filterOptions({ query, currentUser, set }),
    { query: customerFilterOptionsQuerySchema, requireAuth: true },
  )
  // Replace import-assigned TEMP-... IDs with real BR/TR numbers (check, then apply).
  .post(
    "/temp-ids/replace",
    ({ body, currentUser, set }) => customersController.replaceTempIds({ body, currentUser, set }),
    { body: replaceTempIdsBodySchema, requireRole: ["super_admin", "admin"] },
  )
  .get(
    "/ids",
    ({ query, currentUser, set }) => customersController.listIds({ query, currentUser, set }),
    { query: customerListQuerySchema, requireAuth: true },
  )
  .put(
    "/columns",
    ({ body, currentUser, set }) => customersController.saveColumns({ body, currentUser, set }),
    { body: saveCustomerColumnsBodySchema, requireAuth: true },
  )
  .delete(
    "/columns",
    ({ currentUser, set }) => customersController.resetColumns({ currentUser, set }),
    { requireAuth: true },
  )
  // Mobile app: delete a customer you added (admins: any). Goes to the Recycle Bin.
  .delete(
    "/:id/field",
    async ({ params, currentUser, set }) => {
      try {
        return ok(await customersService.deleteFromField(params.id, currentUser as AuthTokenPayload), "Customer deleted");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to delete the customer") };
      }
    },
    { params: t.Object({ id: t.String() }), beforeHandle: lockGuard("customer", "delete"), requireRole: ["super_admin", "admin", "supervisor"] },
  )
  // Mobile app: supervisors add a customer to one of their projects.
  .post(
    "/field",
    async ({ body, currentUser, set }) => {
      try {
        const customer = await customersService.createFromField(body, currentUser as AuthTokenPayload);
        set.status = 201;
        return ok(customer, "Customer added");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to add the customer") };
      }
    },
    { body: fieldCustomerBodySchema, requireRole: ["super_admin", "admin", "supervisor"] },
  )
  .post(
    "/",
    ({ body, currentUser, set }) => customersController.create({ body, currentUser, set }),
    {
      body: createCustomerBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/with-pipe-records",
    ({ body, currentUser, set }) => customersController.createWithPipeRecords({ body, currentUser, set }),
    {
      body: createCustomerWithPipeRecordsBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .get(
    "/:id",
    ({ params, currentUser, set }) => customersController.get({ params, currentUser, set }),
    { params: t.Object({ id: t.String() }), requireAuth: true },
  )
  .patch(
    "/:id",
    ({ params, body, currentUser, set }) =>
      customersController.update({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      body: updateCustomerBodySchema,
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin", "supervisor"],
    },
  )
  .patch(
    "/:id/with-pipe-records",
    ({ params, body, currentUser, set }) =>
      customersController.updateWithPipeRecords({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      body: updateCustomerWithPipeRecordsBodySchema,
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin", "supervisor"],
    },
  )
  .get(
    "/:id/delete-impact",
    ({ params, set }) => customersController.deleteImpact({ params, set }),
    { params: t.Object({ id: t.String() }), requireRole: ["super_admin", "admin"] },
  )
  .delete(
    "/:id",
    ({ params, query, currentUser, set }) => customersController.delete({ params, query, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      // What to delete along with the customer (ticked in the delete dialog).
      query: t.Object({
        deletePlans: t.Optional(t.String()),
        deletePayments: t.Optional(t.String()),
        deleteMaterial: t.Optional(t.String()),
      }),
      beforeHandle: lockGuard("customer", "delete"),
      requireRole: ["super_admin", "admin"],
    },
  )
  .patch(
    "/:id/sections/:sectionKey/completion",
    ({ params, body, currentUser, set }) =>
      customersController.setSectionCompletion({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String(), sectionKey: t.String() }),
      body: setSectionCompletionBodySchema,
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin", "supervisor"],
    },
  )
  // An admin approves a submitted section (then it is done) or sends it back with a reason.
  .post(
    "/:id/sections/:sectionKey/review",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        const customer = await customersService.reviewSection(params.id, params.sectionKey, body.decision, body.comment, currentUser);
        return ok(customer, body.decision === "approve" ? "Approved" : "Sent back");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to review the section") };
      }
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }), sectionKey: t.String() }),
      body: t.Object({
        decision: t.Union([t.Literal("approve"), t.Literal("send_back")]),
        comment: t.Optional(t.String({ maxLength: 1000 })),
      }),
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin"],
    },
  )
  .put(
    "/:id/isometric",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        return ok(await customersService.saveIsometricDrawing(params.id, body, currentUser), "Isometric drawing saved");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to save the isometric drawing") };
      }
    },
    {
      params: t.Object({ id: t.String() }),
      body: saveIsometricDrawingBodySchema,
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/:id/stock-from-drawing",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        const result = await stockFromDrawing(params.id, body.items, body.confirm ?? false, currentUser, { plumberId: body.plumberId, supervisorId: body.supervisorId, gcPlumberId: body.gcPlumberId, gcSupervisorId: body.gcSupervisorId }, body.includePipe);
        return ok(result, body.confirm ? "Material entered in the stock sheet" : undefined);
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to enter the material in stock") };
      }
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({
        items: t.Array(t.Object({ name: t.String({ minLength: 1, maxLength: 200 }), qty: t.Number({ minimum: 0, maximum: 100000 }), unit: t.String({ maxLength: 20 }) }), { maxItems: 200 }),
        // false: only show what would be entered.
        confirm: t.Optional(t.Boolean()),
        // The plumber who took it (default: the customer's plumber); a supervisor only by name.
        plumberId: t.Optional(t.String({ maxLength: 40 })),
        supervisorId: t.Optional(t.String({ maxLength: 40 })),
        // Who did the GC ("" = the same plumber); kept on the customer when confirmed.
        gcPlumberId: t.Optional(t.String({ maxLength: 40 })),
        gcSupervisorId: t.Optional(t.String({ maxLength: 40 })),
        // The 20 mm MDPE pipe (Under + Above GC): the admin's tick; left out = yes if entered before.
        includePipe: t.Optional(t.Boolean()),
      }),
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin"],
    },
  )
  .patch(
    "/:id/material-from-drawing",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        return ok(await customersService.fillMaterialFromDrawing(params.id, body, currentUser), "Material filled from the drawing");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to fill the material") };
      }
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({
        giMeasurements: t.Optional(t.Record(t.String({ maxLength: 60 }), t.String({ maxLength: 20 }))),
        valvesRegulators: t.Optional(t.Record(t.String({ maxLength: 60 }), t.String({ maxLength: 20 }))),
        fittingsAccessories: t.Optional(t.Record(t.String({ maxLength: 60 }), t.String({ maxLength: 20 }))),
        // Typed fields the user chose to replace with the drawing's number ("section.field").
        replace: t.Optional(t.Array(t.String({ maxLength: 100 }), { maxItems: 100 })),
        // false: don't enter the material in stock now (the desktop asks first).
        stock: t.Optional(t.Boolean()),
      }),
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin"],
    },
  )
  // Project → Import GC data (the client's GC sheet): dry run, then the import.
  .post(
    "/gc-import/:projectId",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        return ok(await importGcData(params.projectId, body, currentUser), body.dryRun ? "GC data checked" : "GC data imported");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to import the GC data") };
      }
    },
    { params: t.Object({ projectId: t.String() }), body: gcImportBodySchema, requireRole: ["super_admin", "admin"] },
  )
  // Project → GI & Laying → Import (the client's INDIVIDUAL SUMMARY SHEET): dry run, then the import.
  .post(
    "/gi-import/:projectId",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        return ok(await importGiData(params.projectId, body, currentUser), body.dryRun ? "GI data checked" : "GI data imported");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to import the GI data") };
      }
    },
    { params: t.Object({ projectId: t.String() }), body: giImportBodySchema, requireRole: ["super_admin", "admin"] },
  )
  // Bulk operations (§15) - static paths, registered ahead of any future
  // dynamic collision risk even though Elysia already prioritizes static
  // routes over `/:id`-style params.
  .post(
    "/bulk/update",
    ({ body, currentUser, set }) => customersBulkController.update({ body, currentUser, set }),
    {
      body: bulkUpdateBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/bulk/remark",
    ({ body, currentUser, set }) => customersBulkController.remark({ body, currentUser, set }),
    {
      body: bulkRemarkBodySchema,
      requireRole: ["super_admin", "admin", "supervisor"],
    },
  )
  .post(
    "/bulk/approve",
    ({ body, currentUser, set }) => customersBulkController.approve({ body, currentUser, set }),
    {
      body: bulkApproveBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/bulk/gi-drawing",
    ({ body, currentUser, set }) => customersBulkController.giDrawing({ body, currentUser, set }),
    {
      body: bulkGiDrawingBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/bulk/gc-drawing",
    ({ body, currentUser, set }) => customersBulkController.gcDrawing({ body, currentUser, set }),
    {
      body: bulkGcDrawingBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/bulk/delete",
    ({ body, currentUser, set }) => customersBulkController.remove({ body, currentUser, set }),
    {
      body: bulkDeleteBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .get(
    "/:id/lmc-pipes",
    ({ params, currentUser, set }) => customersController.listLmcPipeRecords({ params, currentUser, set }),
    { params: t.Object({ id: t.String() }), requireAuth: true },
  )
  .put(
    "/:id/lmc-pipes",
    ({ params, body, currentUser, set }) =>
      customersController.upsertLmcPipeRecord({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      body: upsertLmcPipeRecordBodySchema,
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin", "supervisor"],
    },
  )
  .get(
    "/:id/documents",
    ({ params, currentUser, set }) => customersController.listDocuments({ params, currentUser, set }),
    { params: t.Object({ id: t.String() }), requireAuth: true },
  )
  .post(
    "/:id/documents",
    ({ params, body, currentUser, set }) =>
      customersController.createDocument({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      body: createCustomerDocumentBodySchema,
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin", "supervisor"],
    },
  )
  .delete(
    "/:id/documents/:documentId",
    ({ params, currentUser, set }) => customersController.deleteDocument({ params, currentUser, set }),
    {
      params: t.Object({ id: t.String(), documentId: t.String() }),
      beforeHandle: lockGuard("customer", "edit"),
      requireRole: ["super_admin", "admin"],
    },
  )
  .get(
    "/:id/notes",
    ({ params, currentUser, set }) => customersController.listNotes({ params, currentUser, set }),
    { params: t.Object({ id: t.String() }), requireAuth: true },
  )
  .post(
    "/:id/notes",
    ({ params, body, currentUser, set }) =>
      customersController.createNote({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      body: createCustomerNoteBodySchema,
      requireRole: ["super_admin", "admin", "supervisor"],
    },
  );
