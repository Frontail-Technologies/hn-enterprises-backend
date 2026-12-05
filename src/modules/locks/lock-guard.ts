import { eq } from "drizzle-orm";
import { getDb } from "@db";
import { customers, projects, type LockableType } from "@db/schema";
import { assertEditable, assertUnlocked } from "@services";
import type { AuthTokenPayload } from "@types";
import { errorMessage, statusFromError } from "@utils";

type GuardContext = {
  params: Record<string, string | undefined>;
  currentUser?: AuthTokenPayload | null;
  set: { status?: number | string };
};

const TABLE = { customer: customers, project: projects } as const;

/**
 * Route guard (beforeHandle) for a customer's or project's routes, the record id in :id.
 * "edit": refused while locked, unless this user opened it with the lock's PIN.
 * "delete": refused while locked (a PIN only opens it for editing).
 */
export function lockGuard(type: Extract<LockableType, "customer" | "project">, mode: "edit" | "delete") {
  return async ({ params, currentUser, set }: GuardContext) => {
    const id = params.id;
    if (!currentUser || !id) return;
    try {
      if (mode === "edit") {
        await assertEditable(type, id, currentUser.id);
      } else {
        const table = TABLE[type];
        const [row] = await getDb().select({ lockedAt: table.lockedAt }).from(table).where(eq(table.id, id)).limit(1);
        if (row) assertUnlocked(row, type);
      }
    } catch (error) {
      // Unknown ids are left to the route itself ("not found").
      if (error instanceof Error && error.message.toLowerCase().includes("not found")) return;
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, `This ${type} is locked`) };
    }
  };
}
