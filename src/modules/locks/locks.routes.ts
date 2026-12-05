import { Elysia, t } from "elysia";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb } from "@db";
import { bills, customers, LOCKABLE_TYPES, payments, projectMembers, users, type LockableType } from "@db/schema";
import { auth } from "@plugins";
import { auditService, EDIT_MINUTE_CHOICES, PIN_VALID_MINUTES, recordLockService } from "@services";
import type { AuthTokenPayload } from "@types";
import { errorMessage, ok, statusFromError } from "@utils";
import { activityService } from "@modules/activity/activity.service";
import { assertCustomerAccess, assertProjectAccess } from "@modules/projects/project-access.service";

const AUDIT_MODULE: Record<LockableType, string> = { customer: "Customers", project: "Projects", bill: "Billing", expense: "Payments" };
const LABEL: Record<LockableType, string> = { customer: "Customer", project: "Project", bill: "Bill", expense: "Expense" };

function lockType(value: string): LockableType {
  if (!(LOCKABLE_TYPES as readonly string[]).includes(value)) throw new Error("Not found");
  return value as LockableType;
}

/** The record's project (for access checks and the audit log), after checking this user may reach it. */
export async function assertLockAccess(user: AuthTokenPayload, type: LockableType, id: string): Promise<string | null> {
  if (type === "customer") {
    await assertCustomerAccess(user, id);
    const [row] = await getDb().select({ projectId: customers.projectId }).from(customers).where(eq(customers.id, id)).limit(1);
    return row?.projectId ?? null;
  }
  if (type === "project") {
    await assertProjectAccess(user, id);
    return id;
  }
  const table = type === "bill" ? bills : payments;
  const [row] = await getDb().select({ projectId: table.projectId }).from(table).where(eq(table.id, id)).limit(1);
  if (!row) throw new Error(`${LABEL[type]} not found`);
  await assertProjectAccess(user, row.projectId);
  return row.projectId;
}

/** Also into the Recent Activity feed (a customer's shows on its page). Never fails the request. */
async function recordLockActivity(
  type: LockableType,
  id: string,
  projectId: string | null,
  actorId: string,
  input: { action: string; title: string; description: string },
) {
  await activityService.record({
    type: "lock",
    action: `${type}.${input.action}`,
    actorId,
    customerId: type === "customer" ? id : null,
    projectId,
    entityType: type,
    entityId: id,
    sourceType: "lock",
    sourceId: crypto.randomUUID(),
    title: input.title,
    description: input.description,
  });
}

const params = t.Object({ type: t.String(), id: t.String({ format: "uuid" }) });

/**
 * Locks with a PIN on customers, projects, bills and expenses:
 * GET   /locks/:type/:id       - state, and until when it is open for me
 * POST  /locks/:type/:id              - admin: lock (with the minutes a PIN opens it for) or unlock
 * POST  /locks/:type/:id/pin          - admin: a one-time PIN (optionally for one supervisor)
 * GET   /locks/:type/:id/supervisors  - admin: who a PIN can be made for (the record's project)
 * POST  /locks/:type/:id/open         - supervisor / admin: open a locked record with a PIN
 */
export const locksRoutes = new Elysia({ prefix: "/locks" })
  .use(auth)
  .get(
    "/:type/:id",
    async ({ params, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        const type = lockType(params.type);
        await assertLockAccess(currentUser, type, params.id);
        return ok(await recordLockService.status(type, params.id, currentUser.id));
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to read the lock") };
      }
    },
    { params, requireAuth: true },
  )
  .post(
    "/:type/:id",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        const type = lockType(params.type);
        const projectId = await assertLockAccess(currentUser, type, params.id);
        const result = await recordLockService.setLocked(type, params.id, body.locked, currentUser.id, {
          editMinutes: body.editMinutes,
        });
        await auditService.log({
          userId: currentUser.id,
          module: AUDIT_MODULE[type],
          action: `${body.locked ? "Locked" : "Unlocked"} ${LABEL[type]}`,
          recordId: params.id,
          description: body.locked
            ? `Locked the ${type} (a PIN opens it for ${body.editMinutes ?? 15} minutes)`
            : `Unlocked the ${type}`,
          projectId,
        });
        await recordLockActivity(type, params.id, projectId, currentUser.id, {
          action: body.locked ? "locked" : "unlocked",
          title: `${LABEL[type]} ${body.locked ? "locked" : "unlocked"}`,
          description: body.locked
            ? `Locked - a one-time PIN opens it for ${body.editMinutes ?? 15} minutes`
            : "Unlocked - anyone allowed can edit it again",
        });
        return ok(result, body.locked ? `${LABEL[type]} locked` : `${LABEL[type]} unlocked`);
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to change the lock") };
      }
    },
    {
      params,
      body: t.Object({
        locked: t.Boolean(),
        editMinutes: t.Optional(t.Union(EDIT_MINUTE_CHOICES.map((value) => t.Literal(value)))),
      }),
      requireRole: ["super_admin", "admin"],
    },
  )
  .get(
    "/:type/:id/supervisors",
    async ({ params, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        const type = lockType(params.type);
        const projectId = await assertLockAccess(currentUser, type, params.id);
        if (!projectId) return ok([]);
        const rows = await getDb()
          .select({ id: users.id, name: users.name })
          .from(projectMembers)
          .innerJoin(users, eq(projectMembers.userId, users.id))
          .where(
            and(
              eq(projectMembers.projectId, projectId),
              eq(projectMembers.memberType, "supervisor"),
              isNull(projectMembers.removedAt),
              eq(users.status, "active"),
            ),
          )
          .orderBy(asc(users.name));
        return ok(rows);
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to list the supervisors") };
      }
    },
    { params, requireRole: ["super_admin", "admin"] },
  )
  .post(
    "/:type/:id/pin",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        const type = lockType(params.type);
        const projectId = await assertLockAccess(currentUser, type, params.id);
        const result = await recordLockService.generatePin(type, params.id, currentUser.id, body.forUserId);
        await auditService.log({
          userId: currentUser.id,
          module: AUDIT_MODULE[type],
          action: `Made a PIN for a Locked ${LABEL[type]}`,
          recordId: params.id,
          description: `One-time PIN for the locked ${type}${result.forUserName ? ` (only for ${result.forUserName})` : ""}, valid ${PIN_VALID_MINUTES} minutes`,
          projectId,
        });
        await recordLockActivity(type, params.id, projectId, currentUser.id, {
          action: "pin_made",
          title: "Unlock PIN made",
          description: `One-time PIN ${result.forUserName ? `for ${result.forUserName}` : "for any supervisor of the project"}, valid ${PIN_VALID_MINUTES} minutes`,
        });
        return ok(result, "PIN ready");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to make a PIN") };
      }
    },
    {
      params,
      body: t.Object({ forUserId: t.Optional(t.Union([t.String({ format: "uuid" }), t.Null()])) }),
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/:type/:id/open",
    async ({ params, body, currentUser, set }) => {
      try {
        if (!currentUser) throw new Error("Authentication required");
        const type = lockType(params.type);
        const projectId = await assertLockAccess(currentUser, type, params.id);
        const result = await recordLockService.openWithPin(type, params.id, body.pin, currentUser.id);
        if (!result.alreadyUnlocked) {
          await auditService.log({
            userId: currentUser.id,
            module: AUDIT_MODULE[type],
            action: `Opened Locked ${LABEL[type]}`,
            recordId: params.id,
            description: `Opened the locked ${type} with a one-time PIN, until ${result.openUntil?.toISOString()}`,
            projectId,
          });
          const minutes = result.openUntil ? Math.round((result.openUntil.getTime() - Date.now()) / 60000) : null;
          await recordLockActivity(type, params.id, projectId, currentUser.id, {
            action: "opened_with_pin",
            title: `${LABEL[type]} opened with PIN`,
            description: `Opened the locked ${type} with a one-time PIN${minutes ? ` for ${minutes} minutes` : ""}`,
          });
        }
        return ok(result, "Opened for editing");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to open the lock") };
      }
    },
    {
      params,
      body: t.Object({ pin: t.String({ maxLength: 6 }) }),
      requireRole: ["super_admin", "admin", "supervisor"],
    },
  );
