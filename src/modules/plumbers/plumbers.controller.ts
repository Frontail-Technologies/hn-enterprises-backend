import type { AuthTokenPayload } from "@types";
import type { SetContext } from "@modules/auth/auth.helpers";
import { errorCode, errorMessage, ok, paginated, statusFromError } from "@utils";
import { accessiblePlumberIds, accessibleProjectIds, assertPlumberAccess } from "@modules/projects/project-access.service";
import { plumbersService } from "./plumbers.service";
import { plumbersDeletionService } from "./plumbers-deletion.service";
import { plumbersImportService } from "./plumbers.import.service";
import type { CreatePlumberBody, PlumberListQuery, UpdatePlumberBody } from "./plumbers.types";

export const plumbersController = {
  async list({ query, currentUser, set }: { query: PlumberListQuery; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const { rows, pagination } = await plumbersService.list(
        query,
        await accessiblePlumberIds(currentUser),
        await accessibleProjectIds(currentUser),
      );
      return paginated(rows, pagination);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list plumbers") };
    }
  },

  async get({ params, currentUser, set }: { params: { id: string }; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      await assertPlumberAccess(currentUser, params.id);
      const plumber = await plumbersService.get(params.id);
      return ok(plumber);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to fetch plumber") };
    }
  },

  async create({
    body,
    currentUser,
    set,
  }: {
    body: CreatePlumberBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const plumber = await plumbersService.create(body, currentUser.id);
      set.status = 201;
      return ok(plumber, "Plumber created");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to create plumber") };
    }
  },

  async update({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string };
    body: UpdatePlumberBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const plumber = await plumbersService.update(params.id, body, currentUser.id);
      return ok(plumber, "Plumber updated");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to update plumber") };
    }
  },

  async remove({ params, currentUser, set }: { params: { id: string }; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      await plumbersService.remove(params.id, currentUser.id);
      return ok(null, "Plumber deleted");
    } catch (error) {
      set.status = statusFromError(error);
      const code = errorCode(error);
      return { success: false, message: errorMessage(error, "Unable to delete plumber"), ...(code ? { code } : {}) };
    }
  },

  async deleteImpact({ params, set }: { params: { id: string }; set: SetContext }) {
    try {
      const impact = await plumbersDeletionService.getDeleteImpact(params.id);
      return ok(impact);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to compute delete impact") };
    }
  },

  async bulkRemove({ body, currentUser, set }: { body: { ids: string[] }; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const result = await plumbersService.bulkRemove(body.ids, currentUser.id);
      return ok(result, `${result.count} plumber${result.count === 1 ? "" : "s"} deleted`);
    } catch (error) {
      set.status = statusFromError(error);
      const code = errorCode(error);
      return { success: false, message: errorMessage(error, "Unable to delete plumbers"), ...(code ? { code } : {}) };
    }
  },
};

export const plumbersImportController = {
  async preview({
    body,
    currentUser,
    set,
  }: {
    body: unknown;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const file = getUploadFile(body);
      return ok(await plumbersImportService.preview(file, currentUser));
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to preview import") };
    }
  },

  async confirm({
    body,
    currentUser,
    set,
  }: {
    body: { validRows: { rowNumber: number; name: string; category?: string; type: string; contactNumber: string; remarks: string }[] };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      return ok(await plumbersImportService.confirm(body.validRows, currentUser), "Import successful");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to confirm import") };
    }
  },

  async validateRow({
    body,
    currentUser,
    set,
  }: {
    body: { data: { name: string; category?: string; type: string; contactNumber: string; remarks: string } };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      return ok(await plumbersImportService.validateRow(body.data, currentUser));
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to validate row") };
    }
  },
};

function getUploadFile(body: unknown): File {
  const file = body && typeof body === "object" ? (body as Record<string, unknown>).file : null;

  if (!(file instanceof File)) {
    throw new Error("Import file is required");
  }

  return file;
}
