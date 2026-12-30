import type { AuthTokenPayload } from "@types";
import type { SetContext } from "@modules/auth/auth.helpers";
import { auditService, uploadService } from "@services";
import { errorCode, errorMessage, ok, paginated, statusFromError } from "@utils";
import { accessibleProjectIds } from "@modules/projects/project-access.service";
import { customersService } from "./customers.service";
import { replaceTempIds, type TempIdReplacementInput } from "./customers-temp-ids.service";
import { customersDeletionService } from "./customers-deletion.service";
import { customersBulkService, type CustomerBulkChanges, type CustomerBulkSelection, type GcDrawingAction } from "./customers-bulk.service";
import {
  resetCustomerColumnPreferences,
  resolveCustomerColumns,
  saveCustomerColumnPreferences,
} from "./customer-columns.service";
import type { ColumnPreferenceEntry } from "@db/schema";
import type {
  CreateCustomerBody,
  CreateCustomerDocumentBody,
  CreateCustomerNoteBody,
  CreateCustomerWithPipeRecordsBody,
  CustomerFilterOptionsQuery,
  CustomerJsonSections,
  CustomerListQuery,
  UpdateCustomerBody,
  UpdateCustomerWithPipeRecordsBody,
  UpsertLmcPipeRecordBody,
} from "./customers.types";

async function mergeUploadedEvidence(
  existing: Record<string, unknown>[] | undefined,
  files: File[] | undefined,
  context: { recordId?: string; uploadedBy: string },
) {
  if (!files?.length) return existing;

  const uploaded = await Promise.all(
    files.map(async (file) => {
      const stored = await uploadService.store(file, { module: "customers", ...context });
      return { id: crypto.randomUUID(), fileName: stored.fileName, fileUrl: stored.url };
    }),
  );

  return [...(existing ?? []), ...uploaded];
}

const SECTION_EVIDENCE_FIELD: Partial<Record<keyof CustomerJsonSections, string>> = {
  survey: "evidence",
  giMeasurements: "evidence",
  valvesRegulators: "evidence",
  fittingsAccessories: "evidence",
  lmcPipelineWork: "civilEvidence",
  commissioningConversion: "evidence",
  billingCompletion: "evidence",
};

async function applyUploadedFilesToSection<T extends CustomerJsonSections & { files?: File[] }>(
  body: T,
  uploadedBy: string,
  recordId?: string,
): Promise<Omit<T, "files">> {
  const { files, ...rest } = body;
  if (!files?.length) return rest;

  for (const [key, evidenceField] of Object.entries(SECTION_EVIDENCE_FIELD) as [
    keyof CustomerJsonSections,
    string,
  ][]) {
    const section = rest[key] as Record<string, unknown> | undefined;
    if (section) {
      section[evidenceField] = await mergeUploadedEvidence(
        section[evidenceField] as Record<string, unknown>[] | undefined,
        files,
        { recordId, uploadedBy },
      );
      break;
    }
  }

  return rest;
}

async function resolvePipeRecordsEvidence(
  pipeRecords: UpsertLmcPipeRecordBody[] | undefined,
  uploadedBy: string,
  recordId: string | undefined,
) {
  if (!pipeRecords?.length) return [];

  return Promise.all(
    pipeRecords.map(async ({ files, ...rest }) => ({
      ...rest,
      evidence: await mergeUploadedEvidence(rest.evidence, files, { recordId, uploadedBy }),
    })),
  );
}

async function resolveDocumentFile(
  body: CreateCustomerDocumentBody,
  context: { recordId?: string; uploadedBy: string },
) {
  const { file, ...rest } = body;
  if (!file) return rest;

  const stored = await uploadService.store(file, { module: "customers", ...context });
  return { ...rest, fileUrl: stored.url, fileName: stored.fileName, mimeType: stored.mimeType };
}

export const customersController = {
  async replaceTempIds({
    body,
    currentUser,
    set,
  }: {
    body: { rows: TempIdReplacementInput[]; apply: boolean };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const result = await replaceTempIds(body.rows, body.apply, currentUser.id, await accessibleProjectIds(currentUser));
      if (body.apply && result.summary.updated) {
        await auditService.log({
          userId: currentUser.id,
          module: "customers",
          action: "temp_ids_replaced",
          recordId: undefined,
          description: `Replaced ${result.summary.updated} temporary IDs with BR/TR numbers: ${result.results
            .filter((row) => row.status === "updated")
            .map((row) => row.message)
            .join(", ")
            .slice(0, 1500)}`,
        });
      }
      return ok(result, body.apply ? `${result.summary.updated} customers updated` : "Checked");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to replace temporary IDs") };
    }
  },

  async list({ query, currentUser, set }: { query: CustomerListQuery; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const { rows, pagination } = await customersService.list(query, currentUser);
      return paginated(rows, pagination);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list customers") };
    }
  },

  async filterOptions({ query, currentUser, set }: { query: CustomerFilterOptionsQuery; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const values = await customersService.filterOptions(query, currentUser);
      return ok(values);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to load filter options") };
    }
  },

  async listIds({ query, currentUser, set }: { query: CustomerListQuery; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const result = await customersService.listIds(query, currentUser);
      return ok(result);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list matching customer ids") };
    }
  },

  async getColumns({ currentUser, set }: { currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const columns = await resolveCustomerColumns(currentUser?.id ?? null);
      return ok(columns);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to load column preferences") };
    }
  },

  async saveColumns({
    body,
    currentUser,
    set,
  }: {
    body: { columns: ColumnPreferenceEntry[] };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      await saveCustomerColumnPreferences(currentUser.id, body.columns);
      const columns = await resolveCustomerColumns(currentUser.id);
      return ok(columns, "Column preferences saved");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to save column preferences") };
    }
  },

  async resetColumns({ currentUser, set }: { currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      await resetCustomerColumnPreferences(currentUser.id);
      const columns = await resolveCustomerColumns(currentUser.id);
      return ok(columns, "Column preferences reset");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to reset column preferences") };
    }
  },

  async get({ params, currentUser, set }: { params: { id: string }; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const customer = await customersService.get(params.id, currentUser);
      return ok(customer);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to fetch customer") };
    }
  },

  async create({
    body,
    currentUser,
    set,
  }: {
    body: CreateCustomerBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const patch = await applyUploadedFilesToSection(body, currentUser.id);
      const customer = await customersService.create(patch, currentUser.id, currentUser);
      set.status = 201;
      return ok(customer, "Customer created");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to create customer") };
    }
  },

  async update({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string };
    body: UpdateCustomerBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const patch = await applyUploadedFilesToSection(body, currentUser.id, params.id);
      const customer = await customersService.update(params.id, patch, currentUser);
      return ok(customer, "Customer updated");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to update customer") };
    }
  },

  async createWithPipeRecords({
    body,
    currentUser,
    set,
  }: {
    body: CreateCustomerWithPipeRecordsBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const { pipeRecords, ...customerBody } = body;
      const patch = await applyUploadedFilesToSection(customerBody, currentUser.id);
      const resolvedPipeRecords = await resolvePipeRecordsEvidence(pipeRecords, currentUser.id, undefined);
      const customer = await customersService.createWithPipeRecords(patch, resolvedPipeRecords, currentUser.id, currentUser);
      set.status = 201;
      return ok(customer, "Customer created");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to create customer") };
    }
  },

  async updateWithPipeRecords({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string };
    body: UpdateCustomerWithPipeRecordsBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const { pipeRecords, ...customerBody } = body;
      const patch = await applyUploadedFilesToSection(customerBody, currentUser.id, params.id);
      const resolvedPipeRecords = await resolvePipeRecordsEvidence(pipeRecords, currentUser.id, params.id);
      const customer = await customersService.updateWithPipeRecords(
        params.id,
        patch,
        resolvedPipeRecords,
        currentUser,
      );
      return ok(customer, "Customer updated");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to update customer") };
    }
  },

  async setSectionCompletion({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string; sectionKey: string };
    body: { completed: boolean };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const customer = await customersService.setSectionCompletion(
        params.id,
        params.sectionKey,
        body.completed,
        currentUser,
      );
      return ok(customer, body.completed ? "Section marked complete" : "Section reopened");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to update section completion") };
    }
  },

  async delete({
    params,
    query,
    currentUser,
    set,
  }: {
    params: { id: string };
    query?: { deletePlans?: string; deletePayments?: string; deleteMaterial?: string };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      await customersService.delete(params.id, currentUser.id, {
        deletePlans: query?.deletePlans === "true",
        deletePayments: query?.deletePayments === "true",
        deleteMaterial: query?.deleteMaterial === "true",
      });
      return ok(null, "Customer deleted");
    } catch (error) {
      set.status = statusFromError(error);
      const code = errorCode(error);
      return { success: false, message: errorMessage(error, "Unable to delete customer"), ...(code ? { code } : {}) };
    }
  },

  async deleteImpact({ params, set }: { params: { id: string }; set: SetContext }) {
    try {
      const impact = await customersDeletionService.getDeleteImpact(params.id);
      return ok(impact);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to compute delete impact") };
    }
  },

  async listLmcPipeRecords({ params, currentUser, set }: { params: { id: string }; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const records = await customersService.listLmcPipeRecords(params.id, currentUser);
      return ok(records);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list LMC pipe records") };
    }
  },

  async upsertLmcPipeRecord({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string };
    body: UpsertLmcPipeRecordBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const { files, ...rest } = body;
      const evidence = await mergeUploadedEvidence(rest.evidence, files, {
        recordId: params.id,
        uploadedBy: currentUser.id,
      });
      const record = await customersService.upsertLmcPipeRecord(
        params.id,
        { ...rest, evidence },
        currentUser,
      );
      return ok(record, "LMC pipe record saved");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to save LMC pipe record") };
    }
  },

  async listDocuments({ params, currentUser, set }: { params: { id: string }; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const documents = await customersService.listDocuments(params.id, currentUser);
      return ok(documents);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list customer documents") };
    }
  },

  async createDocument({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string };
    body: CreateCustomerDocumentBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const resolved = await resolveDocumentFile(body, { recordId: params.id, uploadedBy: currentUser.id });
      if (!resolved.fileUrl || !resolved.fileName) throw new Error("A file is required");
      const document = await customersService.createDocument(
        params.id,
        { ...resolved, fileUrl: resolved.fileUrl, fileName: resolved.fileName },
        currentUser,
      );
      set.status = 201;
      return ok(document, "Customer document created");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to create customer document") };
    }
  },

  async deleteDocument({
    params,
    currentUser,
    set,
  }: {
    params: { id: string; documentId: string };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      await customersService.deleteDocument(params.id, params.documentId);
      await auditService.log({
        userId: currentUser.id,
        module: "customers",
        action: "document_deleted",
        recordId: params.id,
        description: `Deleted document ${params.documentId}`,
      });
      return ok(null, "Customer document deleted");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to delete customer document") };
    }
  },

  async listNotes({ params, currentUser, set }: { params: { id: string }; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const notes = await customersService.listNotes(params.id, currentUser);
      return ok(notes);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list customer notes") };
    }
  },

  async createNote({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string };
    body: CreateCustomerNoteBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const note = await customersService.createNote(params.id, body, currentUser);
      set.status = 201;
      return ok(note, "Note added");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to add customer note") };
    }
  },
};

export const customersBulkController = {
  async update({
    body,
    currentUser,
    set,
  }: {
    body: { selection: CustomerBulkSelection; changes: CustomerBulkChanges };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const result = await customersBulkService.bulkUpdate(body.selection, body.changes, currentUser);
      return ok(result, `${result.count} customer${result.count === 1 ? "" : "s"} updated`);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to bulk update customers") };
    }
  },

  async remark({
    body,
    currentUser,
    set,
  }: {
    body: { selection: CustomerBulkSelection; note: string };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const result = await customersBulkService.bulkRemark(body.selection, body.note, currentUser);
      return ok(result, `Remark added to ${result.count} customer${result.count === 1 ? "" : "s"}`);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to add bulk remark") };
    }
  },

  async approve({ body, currentUser, set }: { body: { ids: string[] }; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      return ok(await customersBulkService.bulkApprove(body.ids, currentUser), "Approved");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to approve") };
    }
  },

  async giDrawing({
    body,
    currentUser,
    set,
  }: {
    body: { selection: CustomerBulkSelection; action: "remove" | "restore" };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      return ok(await customersBulkService.bulkGiDrawing(body.selection, body.action, currentUser), "GI drawings updated");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to change the GI drawings") };
    }
  },

  async gcDrawing({
    body,
    currentUser,
    set,
  }: {
    body: { selection: CustomerBulkSelection; action: GcDrawingAction };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      return ok(await customersBulkService.bulkGcDrawing(body.selection, body.action, currentUser), "GC drawings updated");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to change the GC drawings") };
    }
  },

  async remove({
    body,
    currentUser,
    set,
  }: {
    body: { selection: CustomerBulkSelection; deletePlans?: boolean; deletePayments?: boolean; deleteMaterial?: boolean };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const result = await customersBulkService.bulkDelete(body.selection, currentUser, {
        deletePlans: body.deletePlans,
        deletePayments: body.deletePayments,
        deleteMaterial: body.deleteMaterial,
      });
      return ok(result, `${result.count} customer${result.count === 1 ? "" : "s"} deleted`);
    } catch (error) {
      set.status = statusFromError(error);
      const code = errorCode(error);
      return { success: false, message: errorMessage(error, "Unable to bulk delete customers"), ...(code ? { code } : {}) };
    }
  },
};
