import type { AuthTokenPayload } from "@types";
import type { SetContext } from "@modules/auth/auth.helpers";
import { errorMessage, ok, paginated, statusFromError } from "@utils";
import { complaintsService } from "./complaints.service";
import type {
  ComplaintListQuery,
  ComplaintStatusCountsQuery,
  CreateComplaintBody,
  UpdateComplaintBody,
} from "./complaints.types";

export const complaintsController = {
  async list({
    query,
    currentUser,
    set,
  }: {
    query: ComplaintListQuery;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      const { rows, pagination } = await complaintsService.list(query, currentUser);
      return paginated(rows, pagination);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list complaints") };
    }
  },

  async statusCounts({
    currentUser,
    set,
  }: {
    query: ComplaintStatusCountsQuery;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      const counts = await complaintsService.statusCounts(currentUser);
      return ok(counts);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to load complaint status counts") };
    }
  },

  async create({
    body,
    currentUser,
    set,
  }: {
    body: CreateComplaintBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const complaint = await complaintsService.create(body, currentUser.id);
      set.status = 201;
      return ok(complaint, "Complaint created");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to create complaint") };
    }
  },

  async update({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string };
    body: UpdateComplaintBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const complaint = await complaintsService.update(params.id, body, currentUser);
      return ok(complaint, "Complaint updated");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to update complaint") };
    }
  },

  async delete({ params, set, userId }: { params: { id: string }; set: SetContext; userId: string | null }) {
    try {
      await complaintsService.delete(params.id, userId);
      return ok(null, "Complaint deleted");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to delete complaint") };
    }
  },

  async push({
    params,
    currentUser,
    set,
  }: {
    params: { id: string };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const result = await complaintsService.push(params.id, currentUser);
      return ok(result, result.message);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to send complaint notification") };
    }
  },
};
