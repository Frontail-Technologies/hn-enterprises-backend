import { and, count, eq, ilike, inArray, isNotNull, notInArray, or, sql } from "drizzle-orm";
import { getDb } from "@db";
import { customerNotes, customers, plumbers, projectSites, projects, reportBatches, users } from "@db/schema";
import { snapshotRecords } from "@modules/recycle-bin/recycle-bin.service";
import { isForeignKeyViolation, toEntityInUseError, toSearchPattern } from "@utils";
import { auditService, permissionService } from "@services";
import type { AuthTokenPayload } from "@types";
import { customersService, getStatKeyCondition } from "./customers.service";
import { assertCustomersDeletable, prepareCustomersDelete, type CustomerDeleteOptions } from "./customers-deletion.service";
import { accessibleProjectIds, ensureProjectMembers, inProjects, isProjectScoped } from "@modules/projects/project-access.service";

const MAX_BULK_TARGETS = 20000;

export type CustomerBulkFilters = {
  search?: string;
  status?: string;
  projectId?: string;
  siteId?: string;
  city?: string;
  statKey?: string;
  plumberId?: string;
  scheme?: string;
  connectionType?: string;
};

export type CustomerBulkSelection =
  | { mode: "ids"; ids: string[] }
  | { mode: "filter"; filters: CustomerBulkFilters; excludedIds?: string[] };

export type CustomerBulkChanges = {
  plumberId?: string | null;
  projectId?: string;
  siteId?: string | null;
  scheme?: string;
  connectionType?: string;
  houseType?: string;
  status?: string;
  paymentStatus?: string;
  paymentMode?: string;
  initialAmount?: string;
  jmrDone?: boolean;
  jmrSubmittedInPbg?: boolean;
  giBillDone?: boolean;
  gcBillDone?: boolean;
  conversionBillDone?: boolean;
};

import { REVIEW_SECTIONS, reviewState, type ReviewSectionKey } from "./section-review";

export type GcDrawingAction = "remove" | "restore" | "auto";

/** A customer's GC drawing is a hidden one-customer report of this kind (inputs.laneSketch), as the desktop keeps it. */
const GC_DRAWING_KIND = "gc_drawing";

const FIELD_LABELS: Record<string, string> = {
  plumberId: "Plumber",
  plumberName: "Plumber",
  projectId: "Project",
  siteId: "Site",
  scheme: "Scheme",
  connectionType: "Connection Type",
  houseType: "House Type",
  status: "Customer Status",
  paymentStatus: "Payment Status",
  paymentMode: "Payment Mode",
  initialAmount: "Initial Amount",
  jmrDone: "JMR Done",
  jmrSubmittedInPbg: "JMR Submitted in PBG",
  giBillDone: "GI Bill Done",
  gcBillDone: "GC Bill Done",
  conversionBillDone: "Conversion Bill Done",
};

function humanizeEnumValue(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function buildFilterConditions(filters: CustomerBulkFilters) {
  const searchPattern = toSearchPattern(filters.search);
  return [
    filters.projectId ? eq(customers.projectId, filters.projectId) : undefined,
    filters.siteId ? eq(customers.siteId, filters.siteId) : undefined,
    filters.status ? eq(customers.status, filters.status as (typeof customers.status.enumValues)[number]) : undefined,
    filters.city ? eq(customers.city, filters.city) : undefined,
    filters.plumberId ? eq(customers.plumberId, filters.plumberId) : undefined,
    filters.scheme ? eq(customers.scheme, filters.scheme) : undefined,
    filters.connectionType ? eq(customers.connectionType, filters.connectionType) : undefined,
    searchPattern
      ? or(
          ilike(customers.customerName, searchPattern),
          ilike(customers.trBpNumber, searchPattern),
          ilike(customers.mobileNumber, searchPattern),
        )
      : undefined,
    filters.statKey ? getStatKeyCondition(filters.statKey) : undefined,
  ].filter((condition): condition is NonNullable<typeof condition> => Boolean(condition));
}

async function resolveSelectionIds(
  selection: CustomerBulkSelection,
  currentUser?: Pick<AuthTokenPayload, "id" | "role"> | null,
): Promise<string[]> {
  const db = getDb();
  // Supervisor project boundary; null (admins) = unscoped.
  const projectIds = await accessibleProjectIds(currentUser);

  if (selection.mode === "ids") {
    const unique = Array.from(new Set(selection.ids));
    if (!unique.length) return [];
    if (unique.length > MAX_BULK_TARGETS) {
      throw new Error(`Too many customers selected (max ${MAX_BULK_TARGETS}).`);
    }
    const rows = await db
      .select({ id: customers.id, projectId: customers.projectId })
      .from(customers)
      .where(inArray(customers.id, unique));
    if (projectIds !== null && rows.some((row) => !projectIds.includes(row.projectId))) {
      throw new Error("You do not have permission to access one or more of the selected customers");
    }
    return rows.map((row) => row.id);
  }

  const conditions = buildFilterConditions(selection.filters);
  const excluded = Array.from(new Set(selection.excludedIds ?? []));
  const where = and(
    ...conditions,
    inProjects(customers.projectId, projectIds),
    excluded.length ? notInArray(customers.id, excluded) : undefined,
  );
  const rows = await db.select({ id: customers.id }).from(customers).where(where);
  if (rows.length > MAX_BULK_TARGETS) {
    throw new Error(`Too many customers matched (max ${MAX_BULK_TARGETS}).`);
  }
  return rows.map((row) => row.id);
}

/** Bulk changes and deletes stop when a selected customer is locked by an admin. */
async function assertNoneLocked(ids: string[]) {
  const [row] = await getDb()
    .select({ value: count() })
    .from(customers)
    .where(and(inArray(customers.id, ids), isNotNull(customers.lockedAt)));
  const locked = Number(row?.value ?? 0);
  if (locked) {
    throw new Error(`${locked} of the selected customers ${locked === 1 ? "is" : "are"} locked. An admin must unlock ${locked === 1 ? "it" : "them"} first.`);
  }
}

async function getPlumberNameOrThrow(plumberId: string) {
  const db = getDb();
  const [plumber] = await db.select({ name: plumbers.name, category: plumbers.category }).from(plumbers).where(eq(plumbers.id, plumberId)).limit(1);
  if (!plumber) throw new Error("Selected plumber was not found.");
  if (plumber.category !== "plumber") throw new Error("Only a plumber can be set as the customer's plumber, not labour");
  return plumber.name;
}

function isSet(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isBoolSet(value: boolean | undefined): value is boolean {
  return typeof value === "boolean";
}

async function resolveSharedProjectId(ids: string[]): Promise<string | undefined> {
  if (!ids.length) return undefined;
  const db = getDb();
  const rows = await db
    .selectDistinct({ projectId: customers.projectId })
    .from(customers)
    .where(inArray(customers.id, ids));
  return rows.length === 1 ? rows[0].projectId : undefined;
}

export const customersBulkService = {
  async bulkUpdate(
    selection: CustomerBulkSelection,
    changes: CustomerBulkChanges,
    currentUser: AuthTokenPayload,
  ) {
    const db = getDb();
    const ids = await resolveSelectionIds(selection, currentUser);
    if (!ids.length) return { count: 0 };
    await assertNoneLocked(ids);

    // Pre-write plumber/project per row, so memberships are only added for
    // rows whose plumber (or project) actually changes.
    const touchesAssignment = "plumberId" in changes || isSet(changes.projectId);
    const before = touchesAssignment
      ? await db
          .select({ id: customers.id, plumberId: customers.plumberId, projectId: customers.projectId })
          .from(customers)
          .where(inArray(customers.id, ids))
      : [];

    const columnPatch: Record<string, unknown> = {};
    const changeSummary: string[] = [];

    if ("plumberId" in changes) {
      if (isSet(changes.plumberId)) {
        const plumberName = await getPlumberNameOrThrow(changes.plumberId);
        columnPatch.plumberId = changes.plumberId;
        columnPatch.plumberName = plumberName;
        changeSummary.push(`${FIELD_LABELS.plumberId} → ${plumberName}`);
      } else {
        columnPatch.plumberId = null;
        columnPatch.plumberName = null;
        changeSummary.push(`${FIELD_LABELS.plumberId} → Cleared`);
      }
    }
    if (isSet(changes.projectId)) {
      const [project] = await db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, changes.projectId)).limit(1);
      if (!project) throw new Error("Selected project was not found.");
      columnPatch.projectId = changes.projectId;
      changeSummary.push(`${FIELD_LABELS.projectId} → ${project.name}`);
      // Sites are no longer picked; the old project's site can't stay on a moved customer.
      if (!("siteId" in changes)) columnPatch.siteId = null;
    }
    if ("siteId" in changes) {
      if (isSet(changes.siteId)) {
        const [site] = await db
          .select({ id: projectSites.id, name: projectSites.name, projectId: projectSites.projectId })
          .from(projectSites)
          .where(eq(projectSites.id, changes.siteId))
          .limit(1);
        if (!site) throw new Error("Selected site was not found.");
        if (isSet(changes.projectId) && site.projectId !== changes.projectId) {
          throw new Error("Selected site does not belong to the selected project.");
        }
        columnPatch.siteId = changes.siteId;
        changeSummary.push(`${FIELD_LABELS.siteId} → ${site.name}`);
      } else {
        columnPatch.siteId = null;
        changeSummary.push(`${FIELD_LABELS.siteId} → Cleared`);
      }
    }
    if (isSet(changes.scheme)) {
      columnPatch.scheme = changes.scheme;
      changeSummary.push(`${FIELD_LABELS.scheme} → ${changes.scheme}`);
    }
    if (isSet(changes.connectionType)) {
      columnPatch.connectionType = changes.connectionType;
      changeSummary.push(`${FIELD_LABELS.connectionType} → ${changes.connectionType}`);
    }
    if (isSet(changes.houseType)) {
      columnPatch.houseType = changes.houseType;
      changeSummary.push(`${FIELD_LABELS.houseType} → ${changes.houseType}`);
    }
    if (isSet(changes.status)) {
      columnPatch.status = changes.status;
      changeSummary.push(`${FIELD_LABELS.status} → ${humanizeEnumValue(changes.status)}`);
    }

    const jsonMerge: Record<string, unknown> = {};
    if (isSet(changes.paymentStatus)) {
      jsonMerge.paymentStatus = changes.paymentStatus;
      changeSummary.push(`${FIELD_LABELS.paymentStatus} → ${changes.paymentStatus}`);
    }
    if (isSet(changes.paymentMode)) {
      jsonMerge.paymentMode = changes.paymentMode;
      changeSummary.push(`${FIELD_LABELS.paymentMode} → ${changes.paymentMode}`);
    }
    if (isSet(changes.initialAmount)) {
      jsonMerge.initialAmount = changes.initialAmount;
      changeSummary.push(`${FIELD_LABELS.initialAmount} → ${changes.initialAmount}`);
    }
    if (isBoolSet(changes.jmrDone)) {
      jsonMerge.jmrDone = changes.jmrDone;
      changeSummary.push(`${FIELD_LABELS.jmrDone} → ${changes.jmrDone ? "Yes" : "No"}`);
    }
    if (isBoolSet(changes.jmrSubmittedInPbg)) {
      jsonMerge.jmrSubmittedInPbg = changes.jmrSubmittedInPbg;
      changeSummary.push(`${FIELD_LABELS.jmrSubmittedInPbg} → ${changes.jmrSubmittedInPbg ? "Yes" : "No"}`);
    }
    if (isBoolSet(changes.giBillDone)) {
      jsonMerge.giBillDone = changes.giBillDone;
      changeSummary.push(`${FIELD_LABELS.giBillDone} → ${changes.giBillDone ? "Yes" : "No"}`);
    }
    if (isBoolSet(changes.gcBillDone)) {
      jsonMerge.gcBillDone = changes.gcBillDone;
      changeSummary.push(`${FIELD_LABELS.gcBillDone} → ${changes.gcBillDone ? "Yes" : "No"}`);
    }
    if (isBoolSet(changes.conversionBillDone)) {
      jsonMerge.conversionBillDone = changes.conversionBillDone;
      changeSummary.push(`${FIELD_LABELS.conversionBillDone} → ${changes.conversionBillDone ? "Yes" : "No"}`);
    }

    const hasColumnChanges = Object.keys(columnPatch).length > 0;
    const hasJsonChanges = Object.keys(jsonMerge).length > 0;
    if (!hasColumnChanges && !hasJsonChanges) {
      throw new Error("No editable fields were provided.");
    }

    const giCompletionSync =
      changes.giBillDone === true
        ? sql`CASE WHEN (coalesce(${customers.giMeasurements}, '{}'::jsonb)->'completion'->>'completedAt') IS NULL
            THEN coalesce(${customers.giMeasurements}, '{}'::jsonb) || jsonb_build_object('completion', jsonb_build_object('completedAt', now(), 'completedBy', ${currentUser.id}::text))
            ELSE ${customers.giMeasurements} END`
        : undefined;
    const gcCompletionSync =
      changes.gcBillDone === true
        ? sql`CASE WHEN (coalesce(${customers.progressMilestones}, '{}'::jsonb)->'gc'->>'completedAt') IS NULL
            THEN coalesce(${customers.progressMilestones}, '{}'::jsonb) || jsonb_build_object('gc', jsonb_build_object('completedAt', now(), 'completedBy', ${currentUser.id}::text))
            ELSE ${customers.progressMilestones} END`
        : undefined;

    await db.transaction(async (tx) => {
      await tx
        .update(customers)
        .set({
          ...columnPatch,
          ...(hasJsonChanges
            ? {
                billingCompletion: sql`coalesce(${customers.billingCompletion}, '{}'::jsonb) || ${JSON.stringify(jsonMerge)}::jsonb`,
              }
            : {}),
          ...(giCompletionSync ? { giMeasurements: giCompletionSync } : {}),
          ...(gcCompletionSync ? { progressMilestones: gcCompletionSync } : {}),
          updatedBy: currentUser.id,
          updatedAt: new Date(),
        })
        .where(inArray(customers.id, ids));
    });

    if (touchesAssignment && !isProjectScoped(currentUser)) {
      const plumbersByProject = new Map<string, Set<string>>();
      for (const row of before) {
        const nextPlumberId = "plumberId" in changes ? (columnPatch.plumberId as string | null) : row.plumberId;
        const nextProjectId = isSet(changes.projectId) ? changes.projectId : row.projectId;
        if (!nextPlumberId) continue;
        if (nextPlumberId === row.plumberId && nextProjectId === row.projectId) continue;
        const bucket = plumbersByProject.get(nextProjectId) ?? new Set<string>();
        bucket.add(nextPlumberId);
        plumbersByProject.set(nextProjectId, bucket);
      }
      for (const [projectId, plumberIds] of plumbersByProject) {
        await ensureProjectMembers(projectId, { plumberIds: [...plumberIds] }, currentUser.id);
      }
    }

    const changedFields = [
      ...Object.keys(columnPatch).filter((k) => k !== "plumberName"),
      ...Object.keys(jsonMerge),
    ];
    const projectId = await resolveSharedProjectId(ids);
    await auditService.log({
      userId: currentUser.id,
      module: "Customers",
      action: "Bulk Updated Customers",
      recordId: ids.length === 1 ? ids[0] : `${ids.length} customers`,
      projectId,
      description: `Bulk updated ${ids.length} customer${ids.length === 1 ? "" : "s"}. Changed: ${changeSummary.join(", ")}`,
      metadata: { count: ids.length, mode: selection.mode, changedFields, changeSummary, changes },
    });

    return { count: ids.length };
  },

  async bulkRemark(selection: CustomerBulkSelection, note: string, currentUser: AuthTokenPayload) {
    const db = getDb();
    const ids = await resolveSelectionIds(selection, currentUser);
    if (!ids.length) return { count: 0 };

    if (!permissionService.canModifyCustomer(currentUser)) {
      throw new Error("Not authorized to update these customers");
    }

    await db.transaction(async (tx) => {
      await tx.insert(customerNotes).values(
        ids.map((customerId) => ({ customerId, authorId: currentUser.id, note })),
      );
    });

    const projectId = await resolveSharedProjectId(ids);
    await auditService.log({
      userId: currentUser.id,
      module: "Customers",
      action: "Bulk Added Remark",
      recordId: ids.length === 1 ? ids[0] : `${ids.length} customers`,
      projectId,
      description: `Added a remark to ${ids.length} customer${ids.length === 1 ? "" : "s"}`,
      metadata: { count: ids.length, mode: selection.mode },
    });

    return { count: ids.length };
  },

  /**
   * The customers' GC drawings (the sketch on the GC report). Removing keeps what was drawn, so
   * `restore` brings it back; `auto` drops hand changes (kept in the recycle bin). Group reports of
   * several customers have a drawing of their own and are not touched.
   */
  async bulkGcDrawing(selection: CustomerBulkSelection, action: GcDrawingAction, currentUser: AuthTokenPayload) {
    const db = getDb();
    const ids = await resolveSelectionIds(selection, currentUser);
    if (!ids.length) return { count: 0 };
    await assertNoneLocked(ids);

    const done = await db.transaction(async (tx) => {
      const people = await tx.select({ id: customers.id, name: customers.customerName, projectId: customers.projectId }).from(customers).where(inArray(customers.id, ids));
      const projectOf = new Map(people.map((row) => [row.id, row.projectId]));
      const stored = (
        await tx
          .select()
          .from(reportBatches)
          .where(and(eq(reportBatches.kind, GC_DRAWING_KIND), inArray(reportBatches.projectId, [...new Set(projectOf.values())])))
      ).filter((row) => projectOf.get(row.customerIds[0] ?? "") === row.projectId);

      if (action === "auto") {
        const drop = stored.map((row) => row.id);
        if (drop.length) {
          await snapshotRecords(tx, "report_batch", drop, currentUser.id);
          await tx.delete(reportBatches).where(inArray(reportBatches.id, drop));
        }
        return new Set(stored.map((row) => row.customerIds[0])).size;
      }

      const changed = new Set<string>();
      for (const row of stored) {
        const sketch = (row.inputs?.laneSketch ?? {}) as { mode?: string; objects?: unknown[] };
        if ((sketch.mode === "none") === (action === "remove")) continue;
        const mode = action === "remove" ? "none" : sketch.objects?.length ? "edited" : "auto";
        await tx.update(reportBatches).set({ inputs: { ...row.inputs, laneSketch: { ...sketch, mode } }, updatedAt: new Date() }).where(eq(reportBatches.id, row.id));
        changed.add(row.customerIds[0]);
      }
      if (action === "remove") {
        const has = new Set(stored.map((row) => row.customerIds[0]));
        const [creator] = await tx.select({ name: users.name }).from(users).where(eq(users.id, currentUser.id)).limit(1);
        const add = people.filter((row) => !has.has(row.id));
        for (let index = 0; index < add.length; index += 500) {
          await tx.insert(reportBatches).values(
            add.slice(index, index + 500).map((row) => ({
              projectId: row.projectId,
              templateId: "gc-report",
              kind: GC_DRAWING_KIND,
              name: row.name || "GC drawing",
              customerIds: [row.id],
              inputs: { laneSketch: { mode: "none" } },
              createdBy: currentUser.id,
              createdByName: creator?.name ?? null,
            })),
          );
        }
        for (const row of add) changed.add(row.id);
      }
      return changed.size;
    });

    if (done) {
      const what = action === "remove" ? "Removed" : action === "restore" ? "Brought back" : "Reset to automatic";
      await auditService.log({
        userId: currentUser.id,
        module: "Customers",
        action: "Bulk Changed GC Drawing",
        recordId: ids.length === 1 ? ids[0] : `${ids.length} customers`,
        projectId: await resolveSharedProjectId(ids),
        description: `${what}: the GC drawing of ${done} customer${done === 1 ? "" : "s"}`,
        metadata: { count: done, mode: selection.mode, action },
      });
    }
    return { count: done };
  },

  /**
   * Approves every section of these customers that waits for approval, as Approve on the customer
   * page does (marked done, history, the supervisor told). Drafts and sent-back sections are not
   * touched; locked customers are left out and counted.
   */
  async bulkApprove(customerIds: string[], currentUser: AuthTokenPayload) {
    const ids = await resolveSelectionIds({ mode: "ids", ids: customerIds }, currentUser);
    const rows = ids.length ? await getDb().select().from(customers).where(inArray(customers.id, ids)) : [];
    let sections = 0;
    let approved = 0;
    let locked = 0;
    for (const row of rows) {
      const waiting = (Object.keys(REVIEW_SECTIONS) as ReviewSectionKey[]).filter((key) => reviewState(row[key]) === "submitted");
      if (!waiting.length) continue;
      if (row.lockedAt) {
        locked += 1;
        continue;
      }
      for (const key of waiting) {
        await customersService.reviewSection(row.id, key, "approve", undefined, currentUser);
        sections += 1;
      }
      approved += 1;
    }
    return { customers: approved, sections, locked };
  },

  /**
   * The customers' GI (isometric) drawings on or off the reports. The drawing itself stays, and so
   * does the material counted from it: the pipe was used, whether or not the drawing is printed.
   */
  async bulkGiDrawing(selection: CustomerBulkSelection, action: "remove" | "restore", currentUser: AuthTokenPayload) {
    const ids = await resolveSelectionIds(selection, currentUser);
    if (!ids.length) return { count: 0 };
    await assertNoneLocked(ids);

    const hidden = sql`coalesce(${customers.isometricDrawing}->>'hidden', 'false') = 'true'`;
    const changed = await getDb()
      .update(customers)
      .set({
        isometricDrawing: action === "remove" ? sql`${customers.isometricDrawing} || '{"hidden": true}'::jsonb` : sql`${customers.isometricDrawing} - 'hidden'`,
        updatedBy: currentUser.id,
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(customers.id, ids),
          sql`jsonb_typeof(${customers.isometricDrawing}->'steps') = 'array' AND ${customers.isometricDrawing}->'steps' <> '[]'::jsonb`,
          action === "remove" ? sql`NOT (${hidden})` : hidden,
        ),
      )
      .returning({ id: customers.id });

    if (changed.length) {
      await auditService.log({
        userId: currentUser.id,
        module: "Customers",
        action: "Bulk Changed GI Drawing",
        recordId: ids.length === 1 ? ids[0] : `${ids.length} customers`,
        projectId: await resolveSharedProjectId(ids),
        description: `${action === "remove" ? "Took the GI drawing off the reports" : "Brought back the GI drawing"} of ${changed.length} customer${changed.length === 1 ? "" : "s"}`,
        metadata: { count: changed.length, mode: selection.mode, action },
      });
    }
    return { count: changed.length };
  },

  async bulkDelete(selection: CustomerBulkSelection, currentUser: AuthTokenPayload, options: CustomerDeleteOptions = {}) {
    const db = getDb();
    const ids = await resolveSelectionIds(selection, currentUser);
    if (!ids.length) return { count: 0 };
    await assertNoneLocked(ids);

    const projectId = await resolveSharedProjectId(ids);

    try {
      await db.transaction(async (tx) => {
        await assertCustomersDeletable(tx, ids, options);
        // Keep restorable copies for 30 days (recycle bin), remove what was ticked, then delete.
        await prepareCustomersDelete(tx, ids, currentUser.id, options);
        await tx.delete(customers).where(inArray(customers.id, ids));
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw toEntityInUseError(
          error,
          "Some selected customers have associated records and cannot be deleted. Remove those records first.",
        );
      }
      throw error;
    }

    await auditService.log({
      userId: currentUser.id,
      module: "Customers",
      action: "Bulk Deleted Customers",
      recordId: `${ids.length} customers`,
      projectId,
      description: `Bulk deleted ${ids.length} customer${ids.length === 1 ? "" : "s"}`,
      metadata: { count: ids.length, mode: selection.mode, customerIds: ids },
    });

    return { count: ids.length };
  },
};
