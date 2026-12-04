import { and, count, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { getDb } from "@db";
import { projects, staff, users, type userRoleEnum } from "@db/schema";
import { forgetProjectAccess, setAdminProjects } from "@modules/projects/project-access.service";
import {
  assertCanAssignRole,
  assertStrongPassword,
  buildPaginationMeta,
  cleanObject,
  EntityInUseError,
  hashPassword,
  parsePagination,
  toSearchPattern,
} from "@utils";
import { usersDeletionService } from "./users-deletion.service";
import type { CreateUserBody, ResetPasswordBody, UpdateUserBody, UserListQuery } from "./users.types";
import { forgetAuthUser } from "@plugins";

type UserRole = (typeof userRoleEnum.enumValues)[number];

function parseRoles(role?: string): UserRole[] | undefined {
  if (!role) return undefined;
  const allowed = new Set<string>(["super_admin", "admin", "supervisor", "viewer"]);
  const roles = role
    .split(",")
    .map((value) => value.trim())
    .filter((value) => allowed.has(value)) as UserRole[];

  return roles.length ? roles : undefined;
}

function sanitizeUser<T extends { passwordHash: string }>(user: T) {
  const { passwordHash: _passwordHash, ...rest } = user;
  return rest;
}

async function getUserOrThrow(id: string) {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!user) throw new Error("User not found");
  return user;
}

/** Job title from the staff row linked to this login (Site Manager etc.). */
const STAFF_DESIGNATION = sql<string | null>`(select ${staff.designation}::text from ${staff} where ${staff.userId} = ${users.id} limit 1)`;

/** Projects an admin is assigned to (empty for other roles). */
const ADMIN_PROJECT_IDS = sql<string[]>`coalesce((
  SELECT array_agg(m.project_id::text) FROM project_members m
  WHERE m.user_id = "users"."id" AND m.removed_at IS NULL AND "users"."role" = 'admin'
), '{}')`;

/** An admin sees only assigned projects, so one without any would see nothing. */
async function validAdminProjects(projectIds: string[] | undefined) {
  const ids = [...new Set(projectIds ?? [])];
  if (!ids.length) throw new Error("At least one project is required for an admin");
  const found = await getDb().select({ id: projects.id }).from(projects).where(inArray(projects.id, ids));
  if (found.length !== ids.length) throw new Error("Project not found");
  return ids;
}

export const usersService = {
  /** `supervisorIds` (project admins): only these supervisor accounts are listed. */
  async list(query: UserListQuery, supervisorIds: string[] | null = null) {
    const db = getDb();
    const roles = parseRoles(query.role);
    const searchPattern = toSearchPattern(query.search);

    const conditions = [
      roles ? inArray(users.role, roles) : undefined,
      supervisorIds ? (supervisorIds.length ? inArray(users.id, supervisorIds) : sql`false`) : undefined,
      query.status ? eq(users.status, query.status) : undefined,
      searchPattern
        ? or(ilike(users.name, searchPattern), ilike(users.username, searchPattern), ilike(users.email, searchPattern))
        : undefined,
    ].filter((condition): condition is NonNullable<typeof condition> => Boolean(condition));

    const where = conditions.length ? and(...conditions) : undefined;

    if (query.page == null && query.limit == null) {
      return db
        .select({
          id: users.id,
          name: users.name,
          username: users.username,
          email: users.email,
          mobile: users.mobile,
          avatarUrl: users.avatarUrl,
          role: users.role,
          designation: STAFF_DESIGNATION,
          status: users.status,
          lastLoginAt: users.lastLoginAt,
          projectIds: ADMIN_PROJECT_IDS,
        })
        .from(users)
        .where(where)
        .orderBy(users.name);
    }

    const { page, limit, offset } = parsePagination(query);
    const [rows, [{ value: total }]] = await Promise.all([
      db
        .select({
          id: users.id,
          name: users.name,
          username: users.username,
          email: users.email,
          mobile: users.mobile,
          avatarUrl: users.avatarUrl,
          role: users.role,
          designation: STAFF_DESIGNATION,
          status: users.status,
          lastLoginAt: users.lastLoginAt,
          projectIds: ADMIN_PROJECT_IDS,
        })
        .from(users)
        .where(where)
        .limit(limit)
        .offset(offset)
        .orderBy(users.name),
      db.select({ value: count() }).from(users).where(where),
    ]);

    return { rows, pagination: buildPaginationMeta(page, limit, total) };
  },

  async get(id: string) {
    const user = await getUserOrThrow(id);
    return sanitizeUser(user);
  },

  async create(input: CreateUserBody, actor: { id: string; role: UserRole }) {
    assertCanAssignRole(actor.role, input.role);
    assertStrongPassword(input.password);
    const projectIds = input.role === "admin" ? await validAdminProjects(input.projectIds) : null;
    const db = getDb();
    const email = input.email.toLowerCase().trim();
    const username = input.username.toLowerCase().trim();

    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.email, email), eq(users.username, username)))
      .limit(1);
    if (existing) throw new Error("A user with this email or username already exists");

    const passwordHash = await hashPassword(input.password);
    const user = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          name: input.name,
          username,
          email,
          mobile: input.mobile || null,
          passwordHash,
          role: input.role,
          status: input.status ?? "active",
          passwordChangedAt: new Date(),
        })
        .returning();
      if (!created) throw new Error("Unable to create user");
      if (projectIds) await setAdminProjects(tx, created.id, projectIds, actor.id);
      return created;
    });
    forgetProjectAccess();
    return sanitizeUser(user);
  },

  async update(id: string, input: UpdateUserBody, actor: { id: string; role: UserRole }) {
    if (input.role) assertCanAssignRole(actor.role, input.role);
    const existing = await getUserOrThrow(id);
    const db = getDb();
    const role = input.role ?? existing.role;
    // Becoming an admin needs projects; an admin who becomes something else loses the assigned ones.
    const projectIds =
      role === "admin" && (input.projectIds !== undefined || existing.role !== "admin")
        ? await validAdminProjects(input.projectIds)
        : role !== "admin" && existing.role === "admin"
          ? []
          : null;

    const patch = {
      ...cleanObject({
        name: input.name,
        mobile: input.mobile,
        role: input.role,
        status: input.status,
      }),
      // cleanObject drops "" and null, so the photo is handled explicitly: "" removes it.
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl || null } : {}),
    };

    const user = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(users)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(users.id, id))
        .returning();
      if (!updated) throw new Error("Unable to update user");
      if (projectIds) await setAdminProjects(tx, id, projectIds, actor.id);
      return updated;
    });
    forgetAuthUser(id);
    forgetProjectAccess();
    return sanitizeUser(user);
  },

  async resetPassword(id: string, input: ResetPasswordBody) {
    assertStrongPassword(input.password);
    await getUserOrThrow(id);
    const db = getDb();

    const [user] = await db
      .update(users)
      .set({
        passwordHash: await hashPassword(input.password),
        passwordChangedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();

    if (!user) throw new Error("Unable to reset password");
    return sanitizeUser(user);
  },

  async delete(id: string, currentUserId: string) {
    return usersDeletionService.execute(id, currentUserId);
  },

  async bulkDelete(ids: string[], currentUserId: string) {
    const db = getDb();
    const uniqueIds = Array.from(new Set(ids));
    const skippedSelf = uniqueIds.includes(currentUserId);
    const targetIds = uniqueIds.filter((id) => id !== currentUserId);
    if (!targetIds.length) return { count: 0, skippedSelf };

    const existing = await db.select({ id: users.id }).from(users).where(inArray(users.id, targetIds));
    if (!existing.length) return { count: 0, skippedSelf };

    const resolvedIds = existing.map((row) => row.id);
    await db.transaction(async (tx) => {
      // Same canonical per-user steps as usersDeletionService.execute() (safe-hard-delete brief §11) - bulk delete must never skip snapshot/FK/assignment handling.
      for (const id of resolvedIds) {
        const impact = await usersDeletionService.getDeleteImpactWithHandle(tx, id);
        if (!impact.canDelete) {
          throw new EntityInUseError(
            `Some selected users cannot be deleted: "${impact.entity.label}" ${impact.blockers.map((b) => b.reason).join(" ")} Please deactivate them instead.`,
          );
        }
        await usersDeletionService.clearActiveSiteAssignments(tx, id);
      }
      await tx.delete(users).where(inArray(users.id, resolvedIds));
    });
    forgetAuthUser(resolvedIds);

    return { count: resolvedIds.length, skippedSelf };
  },
};
