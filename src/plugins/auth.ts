import type { Elysia } from "elysia";
import jwt from "@elysiajs/jwt";
import { JWT_ACCESS_SECRET } from "@constants";
import { getDb } from "@db";
import { users } from "@db/schema";
import { accessTokenFromRequest } from "@modules/auth/auth.helpers";
import { getMaintenance } from "@modules/system/maintenance.service";
import type { AuthTokenPayload, UserRole } from "@types";
import { errorMessage, statusFromError } from "@utils";
import { eq } from "drizzle-orm";
import { assertProjectAdminRoute } from "./project-admin-gate";

/**
 * Every authenticated request used to look the user up in the database (in
 * Singapore) just to confirm they are still active. Remember the answer for a
 * short time instead; any change to a user clears their entry immediately (see
 * forgetAuthUser), so the TTL only bounds changes made by another server.
 */
const USER_STATUS_TTL_MS = 30_000;
const USER_STATUS_CACHE_MAX = 5_000;
type UserState = { status: string; role: UserRole } | null;
const userStatusCache = new Map<string, { state: UserState; expiresAt: number }>();

/** Drop cached auth status and role for these users (call after any users-table change). */
export function forgetAuthUser(userIds: string | string[]) {
  for (const id of Array.isArray(userIds) ? userIds : [userIds]) userStatusCache.delete(id);
}

async function getUserState(userId: string): Promise<UserState> {
  const now = Date.now();
  const cached = userStatusCache.get(userId);
  if (cached && cached.expiresAt > now) return cached.state;

  const db = getDb();
  const [user] = await db
    .select({ status: users.status, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (userStatusCache.size >= USER_STATUS_CACHE_MAX) userStatusCache.clear();
  const state = user ?? null;
  userStatusCache.set(userId, { state, expiresAt: now + USER_STATUS_TTL_MS });
  return state;
}

/** 503 for non-admins while maintenance mode is on (the app shows its maintenance screen). */
async function maintenanceBlock(currentUser: AuthTokenPayload, set: { status?: number }) {
  if (currentUser.role === "super_admin" || currentUser.role === "admin") return;
  const state = await getMaintenance();
  if (!state.enabled) return;
  set.status = 503;
  return { success: false, message: state.message, code: "MAINTENANCE" };
}

type GuardContext = {
  currentUser: AuthTokenPayload | null;
  set: { status?: number };
  request: Request;
  route: string;
  params?: unknown;
  query?: unknown;
  body?: unknown;
};

/** Admins work only inside their projects: refuse what is outside them (see project-admin-gate.ts). */
async function projectAdminBlock({ currentUser, set, request, route, params, query, body }: GuardContext) {
  if (currentUser?.role !== "admin") return;
  try {
    await assertProjectAdminRoute(currentUser, { method: request.method, route, params, query, body });
  } catch (error) {
    set.status = statusFromError(error);
    return { success: false, message: errorMessage(error, "You do not have permission to perform this action") };
  }
}

function normalizeRoles(roles: UserRole | UserRole[]) {
  return Array.isArray(roles) ? roles : [roles];
}

export const auth = (app: Elysia) =>
  app
    .use(jwt({ name: "jwt", secret: JWT_ACCESS_SECRET }))
    .derive(async ({ jwt: jwtService, cookie, headers }) => {
      const token = accessTokenFromRequest(cookie, headers);
      const rawPayload = token
        ? await jwtService.verify(token).catch(() => false)
        : false;
      const payload =
        rawPayload && typeof rawPayload === "object"
          ? (rawPayload as Record<string, unknown>)
          : null;

      if (
        !payload ||
        typeof payload.id !== "string" ||
        typeof payload.sessionId !== "string"
      ) {
        return {
          currentUser: null,
        };
      }

      const state = await getUserState(payload.id);

      return {
        currentUser:
          state?.status === "active"
            ? // The role as it is now, not as it was when the token was made.
              { ...(payload as AuthTokenPayload), role: state.role }
            : null,
      };
    })

    .macro({
      requireAuth(enabled: boolean) {
        if (!enabled) return {};

        return {
          async beforeHandle(context: GuardContext) {
            const { currentUser, set } = context;
            if (!currentUser) {
              set.status = 401;
              return {
                success: false,
                message: "Authentication required",
              };
            }
            return (await maintenanceBlock(currentUser, set)) ?? projectAdminBlock(context);
          },
        };
      },

      requireRole(roles: UserRole | UserRole[]) {
        const allowedRoles = normalizeRoles(roles);

        return {
          async beforeHandle(context: GuardContext) {
            const { currentUser, set } = context;
            if (!currentUser) {
              set.status = 401;
              return {
                success: false,
                message: "Authentication required",
              };
            }

            if (!allowedRoles.includes(currentUser.role)) {
              set.status = 403;
              return {
                success: false,
                message: "You do not have permission to perform this action",
              };
            }
            return (await maintenanceBlock(currentUser, set)) ?? projectAdminBlock(context);
          },
        };
      },
      // Elysia's bundled .macro() overloads describe a schema-object shape
      // (expecting body/headers/query/params on the return value), but the
      // object-returning `{ beforeHandle }` shape used above is the one that
      // actually registers the hook at runtime. The two disagree only at the
      // type level, so this cast is a deliberate, narrow escape hatch - not a
      // sign the macro itself is broken.
    } as any);
