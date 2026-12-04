import type { SetContext } from "@modules/auth/auth.helpers";
import { accessibleProjectIds } from "@modules/projects/project-access.service";
import type { AuthTokenPayload } from "@types";
import { errorMessage, paginated, statusFromError } from "@utils";
import { documentsService } from "./documents.service";
import type { DocumentListQuery } from "./documents.types";

export const documentsController = {
  async list({ query, currentUser, set }: { query: DocumentListQuery; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const { rows, pagination } = await documentsService.list(query, await accessibleProjectIds(currentUser));
      return paginated(rows, pagination);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list documents") };
    }
  },
};
