import type { SetContext } from "@modules/auth/auth.helpers";
import type { AuthTokenPayload } from "@types";
import { errorMessage, ok, paginated, statusFromError } from "@utils";
import { statsService } from "./stats.service";
import { dashboardStatsService } from "./dashboard-stats.service";
import { accessibleProjectIds } from "@modules/projects/project-access.service";

export const statsController = {
  async getSummary({
    query,
    currentUser,
    set,
  }: {
    query?: { projectId?: string };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      return ok(await statsService.getSummary(currentUser, query?.projectId || undefined));
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to load stats summary") };
    }
  },

  async getAdminSummary({
    query,
    currentUser,
    set,
  }: {
    query: { projectId?: string; city?: string; siteId?: string; month?: string; year?: string };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      // Supervisors are limited to their projects; admins get all (null).
      const projectIds = await accessibleProjectIds(currentUser);
      return ok(
        await dashboardStatsService.getAdminCounts(query.projectId, query.city, {
          siteId: query.siteId,
          month: query.month ? Number(query.month) : undefined,
          year: query.year ? Number(query.year) : undefined,
          projectIds,
        }),
      );
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to load admin stats summary") };
    }
  },

  async getDetails({
    params,
    query,
    currentUser,
    set,
  }: {
    params: { type: string };
    query: { page?: string; limit?: string; projectId?: string };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      const { rows, pagination } = await statsService.getDetails(params.type, query, currentUser);
      return paginated(rows, pagination);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to load stat details") };
    }
  },
};
