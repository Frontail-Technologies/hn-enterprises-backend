import { normalizeFittingsSection, fittingMaterials, normalizeListSection } from "./customer-fittings";
import { and, asc, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { getDb } from "@db";
import { complaints, customerDocuments, customerLmcPipeRecords, customerNotes, customers, plumbers, users, workProgressUpdates, workStageEnum } from "@db/schema";
import { normalizeKey } from "@modules/master-import/master-import.mapper";
import { buildPaginationMeta, cleanObject, parsePagination, toSearchPattern } from "@utils";
import { auditService, notificationService, permissionService } from "@services";
import { activityService } from "@modules/activity/activity.service";
import {
  accessibleProjectIds,
  assertCustomerAccess,
  assertPlumberAccess,
  assertProjectAccess,
  ensureProjectMembers,
  inProjects,
  isProjectScoped,
} from "@modules/projects/project-access.service";
import {
  buildCustomerCompletionAudit,
  customerStatCondition,
  customerStatDateCondition,
  evaluateCustomerCompletion,
  PROGRESS_MILESTONE_KEYS,
  type ProgressMilestoneKey,
} from "./customer-completion";
import { customersDeletionService, type CustomerDeleteOptions } from "./customers-deletion.service";
import { stockAfterSave } from "./customer-stock.service";
import { pipeStages } from "./lmc-pipe-stages";
import {
  checkSupervisorSectionChange,
  isReviewSection,
  keepReviewFields,
  REVIEW_SECTIONS,
  reviewValue,
} from "./section-review";
import {
  customerFilterColumnInArray,
  customerFilterColumnValue,
  isCustomerFilterColumnKey,
  type CustomerFilterColumnKey,
} from "./customer-filter-columns";
import type { AuthTokenPayload } from "@types";
import type { CustomerIsometricDrawing } from "@db/schema";
import type { FieldCustomerBody } from "./customers.schema";
import type {
  CreateCustomerBody,
  CreateCustomerNoteBody,
  CustomerFilterOptionsQuery,
  CustomerJsonSections,
  CustomerListQuery,
  LmcPipeRecordInput,
  ResolvedCustomerDocumentInput,
  UpdateCustomerBody,
  UpsertLmcPipeRecordBody,
} from "./customers.types";

/** Parses the JSON-encoded columnFilters query param, silently dropping anything not in the whitelist. */
function parseCustomerColumnFilters(raw: string | undefined): Partial<Record<CustomerFilterColumnKey, string[]>> {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object") return {};

  const result: Partial<Record<CustomerFilterColumnKey, string[]>> = {};
  for (const [key, values] of Object.entries(parsed as Record<string, unknown>)) {
    if (!isCustomerFilterColumnKey(key) || !Array.isArray(values)) continue;
    const clean = values.filter((value): value is string => typeof value === "string" && value.length > 0);
    if (clean.length) result[key] = clean;
  }
  return result;
}

/** Builds one inArray() condition per active column filter, optionally excluding a column (its own filter, when computing that column's distinct options). */
function buildCustomerColumnFilterConditions(
  columnFilters: Partial<Record<CustomerFilterColumnKey, string[]>>,
  excludeKey?: CustomerFilterColumnKey,
) {
  return Object.entries(columnFilters)
    .filter(([key]) => key !== excludeKey)
    .map(([key, values]) => customerFilterColumnInArray(key as CustomerFilterColumnKey, values as string[]));
}

const JSON_SECTION_KEYS = [
  "survey",
  "giMeasurements",
  "valvesRegulators",
  "fittingsAccessories",
  "lmcPipelineWork",
  "mdpeFittings",
  "commissioningConversion",
  "billingCompletion",
  "customFields",
] as const satisfies readonly (keyof CustomerJsonSections)[];

const EXPLICIT_COMPLETION_SECTIONS: Record<string, true> = {
  giMeasurements: true,
  valvesRegulators: true,
  fittingsAccessories: true,
  mdpeFittings: true,
  lmcPipelineWork: true,
};

const PROGRESS_MILESTONE_SECTIONS: Record<string, true> = Object.fromEntries(
  PROGRESS_MILESTONE_KEYS.map((key) => [key, true]),
);

const REOPEN_BLOCKED_BY_BILL: Partial<Record<string, { billField: string; label: string }>> = {
  giMeasurements: { billField: "giBillDone", label: "GI Bill Done" },
  gc: { billField: "gcBillDone", label: "GC Bill Done" },
};

/** Human labels for the customer JSON sections, for Recent Activity titles like "Survey updated". */
const CUSTOMER_SECTION_LABELS: Record<string, string> = {
  survey: "Survey",
  giMeasurements: "GI measurements",
  valvesRegulators: "Valves & regulators",
  fittingsAccessories: "Fittings & accessories",
  lmcPipelineWork: "LMC work",
  mdpeFittings: "MDPE fittings",
  commissioningConversion: "Commissioning/Conversion",
  billingCompletion: "Billing",
  progressMilestones: "Progress milestones",
  customFields: "Custom fields",
};

/**
 * Emits an operational activity event for a customer action. Runs alongside
 * (not instead of) auditService.log() - the two feeds serve different
 * consumers. Best-effort: activityService.record swallows its own errors.
 * A fresh random sourceId is used so repeated real edits are distinct rows.
 */
async function recordCustomerActivity(
  customer: { id: string; customerName: string; trBpNumber: string; projectId: string },
  input: { actorId: string; action: string; title: string; description: string; metadata?: Record<string, unknown> },
) {
  await activityService.record({
    type: "customer",
    action: input.action,
    actorId: input.actorId,
    customerId: customer.id,
    projectId: customer.projectId,
    entityType: "customer",
    entityId: customer.id,
    sourceType: "customer",
    sourceId: crypto.randomUUID(),
    title: input.title,
    description: input.description,
    metadata: input.metadata,
  });
}

/** Work-progress stage logged when a section is approved or sent back. */
const REVIEW_STAGE: Partial<Record<string, (typeof workStageEnum.enumValues)[number]>> = {
  survey: "survey",
  giMeasurements: "plumbing_gi",
  lmcPipelineWork: "workable",
  commissioningConversion: "commissioning",
  billingCompletion: "conversion",
};

async function userName(id: string) {
  const [row] = await getDb().select({ name: users.name }).from(users).where(eq(users.id, id)).limit(1);
  return row?.name ?? null;
}

async function getPlumberNameOrThrow(plumberId: string) {
  const db = getDb();
  const [plumber] = await db.select({ name: plumbers.name, category: plumbers.category }).from(plumbers).where(eq(plumbers.id, plumberId)).limit(1);
  if (!plumber) throw new Error("Plumber not found");
  if (plumber.category !== "plumber") throw new Error("Only a plumber can be set as the customer's plumber, not labour");
  return plumber.name;
}

type CustomerViewer = Pick<AuthTokenPayload, "id" | "role"> | null | undefined;

/**
 * Furthest stage a customer has reached, in work order, for colour-coding
 * lists: converted > commissioned > gc > gi > survey > not_started. (No "billed" stage: bills are no
 * longer marked on the customer.)
 */
export const CUSTOMER_STAGES = ["converted", "commissioned", "gc", "gi", "survey"] as const;
const STAGE_CONDITION_KEYS: Record<(typeof CUSTOMER_STAGES)[number], string[]> = {
  converted: ["conversion-done"],
  commissioned: ["commissioning"],
  gc: ["gc-done", "laying-done"],
  gi: ["gi-done"],
  survey: ["survey-done"],
};
function customerStageSql() {
  const whens = CUSTOMER_STAGES.map((stage) => {
    const conditions = STAGE_CONDITION_KEYS[stage]
      .map((key) => customerStatCondition(key))
      .filter((condition): condition is NonNullable<typeof condition> => Boolean(condition));
    return sql`WHEN ${sql.join(conditions, sql` OR `)} THEN ${stage}`;
  });
  return sql<string>`CASE ${sql.join(whens, sql` `)} ELSE 'not_started' END`;
}

/** A free temporary BP / TR for a customer added in the app without one: TEMP-APP-7F3A2C. */
async function newTempTrBp() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `TEMP-APP-${crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const [taken] = await getDb()
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.normalizedTrBpNumber, normalizeKey(candidate)))
      .limit(1);
    if (!taken) return candidate;
  }
  throw new Error("Couldn't create a temporary ID - please try again");
}

/**
 * Supervisor guard for a customer write that may set plumberId/projectId:
 * the plumber must be on one of their projects (only checked when it actually
 * changes, so re-sending the current value from a full form still works) and
 * the customer may not be moved onto a project they are not a member of.
 */
async function assertScopedCustomerPatch(
  currentUser: CustomerViewer,
  existing: { plumberId: string | null; projectId: string },
  input: { plumberId?: string | null; projectId?: string | null },
) {
  if (!isProjectScoped(currentUser)) return;
  if (input.plumberId && input.plumberId !== existing.plumberId) {
    await assertPlumberAccess(currentUser, input.plumberId);
  }
  if (input.projectId && input.projectId !== existing.projectId) {
    await assertProjectAccess(currentUser, input.projectId);
  }
}

/**
 * Admin assignment: when a customer's plumber is newly set/changed (or the
 * customer moves to another project), that plumber becomes a member of the
 * customer's project. Re-saving an unchanged plumber does NOT re-add them, so
 * a plumber an admin removed from the project's team stays removed.
 */
async function syncCustomerPlumberMembership(
  currentUser: CustomerViewer,
  customer: { projectId: string; plumberId: string | null },
  previous?: { projectId: string; plumberId: string | null },
) {
  if (isProjectScoped(currentUser) || !customer.plumberId) return;
  if (previous && previous.plumberId === customer.plumberId && previous.projectId === customer.projectId) return;
  await ensureProjectMembers(customer.projectId, { plumberIds: [customer.plumberId] }, currentUser?.id ?? null);
}

/** The sections filled in on a new customer (GI, fittings, survey...), as an edit stores them. */
function newCustomerSections(input: CustomerJsonSections) {
  const sections: Record<string, Record<string, unknown>> = {};
  for (const key of JSON_SECTION_KEYS) {
    const section = input[key] as Record<string, unknown> | undefined;
    if (section) sections[key] = normalizeListSection(key, section);
  }
  return sections;
}

async function getCustomerOrThrow(id: string) {
  const db = getDb();
  const customer = await db.query.customers.findFirst({
    where: eq(customers.id, id),
    with: {
      lmcPipeRecords: true,
      documents: true,
      project: true,
      site: true,
    },
  });

  if (!customer) throw new Error("Customer not found");
  return customer;
}

async function buildCompletionAuditFor(customer: Parameters<typeof buildCustomerCompletionAudit>[0]) {
  const db = getDb();
  const userRows = await db.select({ id: users.id, name: users.name }).from(users);
  const userNames = new Map(userRows.map((u) => [u.id, u.name]));
  // Falls back to a readable label (never the raw UUID) once the user is hard-deleted - see safe-hard-delete brief §7.
  const resolveUserName = (userId: string | null | undefined) => (userId ? (userNames.get(userId) ?? "Deleted user") : null);
  return buildCustomerCompletionAudit(customer, resolveUserName);
}

export function getStatKeyCondition(statKey: string) {
  return customerStatCondition(statKey);
}

type CustomerScopeQuery = Pick<
  CustomerListQuery,
  "ids" | "projectId" | "siteId" | "status" | "city" | "search" | "statKey" | "stage" | "month" | "year" | "columnFilters" | "tempIds"
>;

/**
 * The full set of scope conditions shared by list(), filterOptions() and
 * listIds() - search/project/site/status/city/statKey plus every active
 * Excel column filter. Kept in one place so all three stay in sync; a filter
 * added to one but not the others is exactly the kind of silent page-local/
 * dataset-wide mismatch this batch exists to close.
 */
export function buildCustomerScopeConditions(
  query: CustomerScopeQuery,
  options: { excludeColumnFilter?: CustomerFilterColumnKey; projectIds?: string[] | null } = {},
) {
  const searchPattern = toSearchPattern(query.search);
  const idList = query.ids ? query.ids.split(",").map((id) => id.trim()).filter(Boolean) : undefined;
  const columnFilters = parseCustomerColumnFilters(query.columnFilters);

  return [
    idList && idList.length ? inArray(customers.id, idList) : undefined,
    // Supervisor project boundary (null = unscoped); any projectId filter still applies on top.
    inProjects(customers.projectId, options.projectIds ?? null),
    query.projectId ? eq(customers.projectId, query.projectId) : undefined,
    query.siteId ? eq(customers.siteId, query.siteId) : undefined,
    query.status ? eq(customers.status, query.status) : undefined,
    query.city ? eq(customers.city, query.city) : undefined,
    searchPattern
      ? or(
          ilike(customers.customerName, searchPattern),
          ilike(customers.trBpNumber, searchPattern),
          ilike(customers.mobileNumber, searchPattern),
          // The meter number too (commissioning section).
          sql`${customers.commissioningConversion}->>'meterNo' ILIKE ${searchPattern}`,
        )
      : undefined,
    query.tempIds === "true" ? sql`${customers.normalizedTrBpNumber} LIKE 'temp-%'` : undefined,
    query.statKey ? getStatKeyCondition(query.statKey) : undefined,
    query.stage ? sql`(${customerStageSql()}) = ${query.stage}` : undefined,
    query.statKey
      ? customerStatDateCondition(query.statKey, Number(query.month) || undefined, Number(query.year) || undefined)
      : undefined,
    ...buildCustomerColumnFilterConditions(columnFilters, options.excludeColumnFilter),
  ].filter((condition): condition is NonNullable<typeof condition> => Boolean(condition));
}

// "Select all matching" IDs are capped at the same 10,000 ceiling the app
// already treats as "practically all customers" (parsePagination's
// maxLimit for limit=-1 elsewhere) - large enough for any real filtered
// view, small enough that returning ids (not full rows) never risks
// freezing the browser.
const SELECT_ALL_MATCHING_ID_CAP = 10000;

export const customersService = {
  async list(query: CustomerListQuery, currentUser?: CustomerViewer) {
    const db = getDb();
    const { page, limit, offset } = parsePagination(query, 10000);
    const conditions = buildCustomerScopeConditions(query, { projectIds: await accessibleProjectIds(currentUser) });
    const where = conditions.length ? and(...conditions) : undefined;

    // Whitelisted sort - sortBy is a closed union at the type/schema level, so this
    // can never receive an arbitrary column name. Defaults to the original
    // (createdAt desc, id desc) behavior when no sort is requested.
    const sortColumnMap = {
      customerName: customers.customerName,
      trBpNumber: customers.trBpNumber,
      mobileNumber: customers.mobileNumber,
      createdAt: customers.createdAt,
    } as const;
    const requestedSortColumn = query.sortBy ? sortColumnMap[query.sortBy] : undefined;
    const sortDirection = query.sortOrder === "asc" ? asc : desc;

    const [rows, [{ value: total }], userRows] = await Promise.all([
      db.query.customers.findMany({
        where,
        limit,
        offset,
        orderBy: (fields, { desc: orderDesc }) =>
          requestedSortColumn
            ? [sortDirection(requestedSortColumn), orderDesc(fields.id)]
            : [orderDesc(fields.createdAt), orderDesc(fields.id)],
        // The raw spreadsheet row kept from imports (importedFields /
        // importedSource) is unused by every client but was sent three times
        // per customer (customer, project, site) - the bulk of a 100-row page.
        columns: { importedFields: false },
        // Furthest work stage, for the coloured rows in both apps.
        extras: { stage: customerStageSql().as("stage") },
        with: {
          project: { columns: { importedSource: false } },
          site: { columns: { importedSource: false } },
          lmcPipeRecords: true,
          documents: true,
        },
      }),
      db.select({ value: count() }).from(customers).where(where),
      db.select({ id: users.id, name: users.name }).from(users),
    ]);

    const userNames = new Map(userRows.map((u) => [u.id, u.name]));
    // Falls back to a readable label (never the raw UUID) once the user is hard-deleted - see safe-hard-delete brief §7.
    const resolveUserName = (id: string | null | undefined) => (id ? (userNames.get(id) ?? "Deleted user") : null);
    const rowsWithCompletionAudit = rows.map((row) => ({
      ...row,
      createdByName: resolveUserName(row.createdBy),
      completionAudit: buildCustomerCompletionAudit(row, resolveUserName),
    }));

    if (query.statKey === "complaint-customer" || query.statKey === "customer-resolved") {
      const ids = rowsWithCompletionAudit.map((row) => row.id);
      const complaintRows = ids.length
        ? await db
            .select({
              customerId: complaints.customerId,
              status: complaints.status,
              createdAt: complaints.createdAt,
              resolvedAt: complaints.resolvedAt,
              supervisorRemark: complaints.supervisorRemark,
            })
            .from(complaints)
            .where(inArray(complaints.customerId, ids))
            .orderBy(desc(complaints.createdAt))
        : [];
      const latestByCustomer = new Map<string, (typeof complaintRows)[number]>();
      for (const complaint of complaintRows) {
        if (!latestByCustomer.has(complaint.customerId)) latestByCustomer.set(complaint.customerId, complaint);
      }
      return {
        rows: rowsWithCompletionAudit.map((row) => ({ ...row, latestComplaint: latestByCustomer.get(row.id) ?? null })),
        pagination: buildPaginationMeta(page, limit, total),
      };
    }

    return { rows: rowsWithCompletionAudit, pagination: buildPaginationMeta(page, limit, total) };
  },

  /**
   * Distinct values for one Excel-style column filter dropdown, scoped by the
   * same search/project/site/status/city/statKey filters as list() plus every
   * OTHER currently-active column filter (excluding the target column's own
   * filter, so selecting a value never removes its sibling options). Capped at
   * 500 distinct values - a dropdown with more than that is already unusable
   * UX, and it protects against a free-text column (address, plumber name)
   * blowing up into an unbounded result set.
   */
  async filterOptions(query: CustomerFilterOptionsQuery, currentUser?: CustomerViewer) {
    if (!isCustomerFilterColumnKey(query.column)) {
      throw new Error(`Invalid filter column: ${query.column}`);
    }

    const db = getDb();
    const conditions = buildCustomerScopeConditions(query, {
      excludeColumnFilter: query.column,
      projectIds: await accessibleProjectIds(currentUser),
    });
    const where = conditions.length ? and(...conditions) : undefined;
    const columnExpr = customerFilterColumnValue(query.column);

    const rows = await db
      .selectDistinct({ value: columnExpr })
      .from(customers)
      .where(where)
      .orderBy(columnExpr)
      .limit(500);

    return rows.map((row) => row.value).filter((value): value is string => Boolean(value && value.trim()));
  },

  /**
   * All customer IDs matching the current search/project/status/city/statKey
   * scope AND every active Excel column filter - powers "Select all matching"
   * without ever downloading full Customer objects. Capped at
   * SELECT_ALL_MATCHING_ID_CAP; `truncated` tells the caller when the real
   * matching set is bigger than what was returned, so the UI can say so
   * instead of silently acting as if it selected everything.
   */
  async listIds(query: CustomerListQuery, currentUser?: CustomerViewer) {
    const db = getDb();
    const conditions = buildCustomerScopeConditions(query, { projectIds: await accessibleProjectIds(currentUser) });
    const where = conditions.length ? and(...conditions) : undefined;

    const [rows, [{ value: total }]] = await Promise.all([
      db
        .select({ id: customers.id })
        .from(customers)
        .where(where)
        .orderBy(desc(customers.createdAt), desc(customers.id))
        .limit(SELECT_ALL_MATCHING_ID_CAP),
      db.select({ value: count() }).from(customers).where(where),
    ]);

    return {
      ids: rows.map((row) => row.id),
      total,
      truncated: total > SELECT_ALL_MATCHING_ID_CAP,
    };
  },

  async get(id: string, currentUser?: CustomerViewer) {
    await assertCustomerAccess(currentUser, id);
    const customer = await getCustomerOrThrow(id);
    const [creator] = customer.createdBy
      ? await getDb()
          .select({ name: users.name, role: users.role })
          .from(users)
          .where(eq(users.id, customer.createdBy))
          .limit(1)
      : [];
    return {
      ...customer,
      createdByName: customer.createdBy ? (creator?.name ?? "Deleted user") : null,
      createdByRole: creator?.role ?? null,
      sectionCompletion: evaluateCustomerCompletion(customer, customer.lmcPipeRecords),
      completionAudit: await buildCompletionAuditFor(customer),
    };
  },

  /** Replace the customer's isometric drawing (admins only; the route checks the role). */
  async saveIsometricDrawing(
    id: string,
    { stock = true, ...drawing }: Omit<CustomerIsometricDrawing, "updatedAt" | "updatedByName"> & { stock?: boolean },
    currentUser: AuthTokenPayload,
  ) {
    await assertCustomerAccess(currentUser, id);
    const existing = await getCustomerOrThrow(id);
    const [editor] = await getDb().select({ name: users.name }).from(users).where(eq(users.id, currentUser.id)).limit(1);
    const value: CustomerIsometricDrawing = {
      ...drawing,
      updatedAt: new Date().toISOString(),
      updatedByName: editor?.name ?? null,
    };
    const [customer] = await getDb()
      .update(customers)
      .set({ isometricDrawing: value, updatedBy: currentUser.id, updatedAt: new Date() })
      .where(eq(customers.id, id))
      .returning({ isometricDrawing: customers.isometricDrawing });
    await auditService.log({
      userId: currentUser.id,
      module: "Customers",
      action: existing.isometricDrawing ? "Updated Isometric Drawing" : "Created Isometric Drawing",
      recordId: id,
      description: `${existing.isometricDrawing ? "Updated" : "Created"} the isometric drawing of ${existing.customerName ?? "a customer"}`,
      projectId: existing.projectId,
    });
    await recordCustomerActivity(existing, {
      actorId: currentUser.id,
      action: existing.isometricDrawing ? "customer.isometric_updated" : "customer.isometric_created",
      title: existing.isometricDrawing ? "Isometric drawing updated" : "Isometric drawing created",
      description: `${drawing.steps.length} step${drawing.steps.length === 1 ? "" : "s"} in the drawing`,
    });
    // stock false: the desktop asks whether to enter it, and enters it with the stock button.
    const stockEntry = stock ? await stockAfterSave(existing, { ...existing, isometricDrawing: value }, currentUser) : null;
    return { ...(customer?.isometricDrawing ?? value), stockEntry };
  },

  /**
   * Material counted from the isometric drawing, put into the customer's GI / valves / fittings
   * sections: into blank fields, and into typed ones only where the user ticked them
   * (`replace`: "section.field"). Returns what was filled, with the old value where one was replaced.
   */
  async fillMaterialFromDrawing(
    id: string,
    input: Partial<Record<"giMeasurements" | "valvesRegulators" | "fittingsAccessories", Record<string, string>>> & { replace?: string[]; stock?: boolean },
    currentUser: AuthTokenPayload,
  ) {
    const replace = new Set(input.replace ?? []);
    await assertCustomerAccess(currentUser, id);
    const existing = await getCustomerOrThrow(id);
    const filled: { section: string; field: string; value: string; was?: string }[] = [];
    const blank = (value: unknown) => String(value ?? "").trim() === "";
    const merge = (section: "giMeasurements" | "valvesRegulators") => {
      const current = { ...((existing[section] as Record<string, unknown> | null) ?? {}) };
      for (const [field, raw] of Object.entries(input[section] ?? {})) {
        const value = String(raw ?? "").trim();
        if (!value || !Number.isFinite(Number(value))) continue;
        const typed = !blank(current[field]);
        if (typed && !replace.has(`${section}.${field}`)) continue;
        if (typed && String(current[field] ?? "").trim() === value) continue;
        const was = typed ? String(current[field] ?? "").trim() : undefined;
        current[field] = value;
        filled.push({ section, field, value, ...(was ? { was } : {}) });
      }
      return current;
    };
    // Fittings: a list of stock materials by name (old fixed fields read as their material).
    const mergeFittings = () => {
      const section = normalizeFittingsSection({ ...((existing.fittingsAccessories as Record<string, unknown> | null) ?? {}) });
      const materials = { ...fittingMaterials(section) };
      const keyOf = (name: string) => name.replace(/\s+/g, "").toLowerCase();
      const incoming = input.fittingsAccessories ?? {};
      const storedKey = (name: string) => Object.keys(materials).find((key) => keyOf(key) === keyOf(name));
      // GI elbows typed as M/F elbows (the drawing counting no M/F elbow of that size) count as typed.
      const twinOf = (name: string) => {
        const twin = name.replace(/GI\s*ELBOW/i, "M/F ELBOW");
        return twin !== name && !Object.keys(incoming).some((key) => keyOf(key) === keyOf(twin)) ? storedKey(twin) : undefined;
      };
      for (const [name, raw] of Object.entries(incoming)) {
        const value = String(raw ?? "").trim();
        if (!name.trim() || !value || !Number.isFinite(Number(value))) continue;
        const stored = storedKey(name);
        const twin = twinOf(name);
        const was = [stored ? materials[stored] : "", twin ? materials[twin] : ""].filter(Boolean).join(" + ");
        if (was && !replace.has(`fittingsAccessories.${name}`)) continue;
        if (stored && materials[stored] === value && !twin) continue;
        if (stored) delete materials[stored];
        // Replacing: the drawing's count is the total, so the M/F part goes.
        if (twin) delete materials[twin];
        materials[stored ?? name] = value;
        filled.push({ section: "fittingsAccessories", field: name, value, ...(was ? { was } : {}) });
      }
      return { ...section, materials };
    };
    const sections = {
      giMeasurements: merge("giMeasurements"),
      valvesRegulators: merge("valvesRegulators"),
      fittingsAccessories: mergeFittings(),
    };
    if (!filled.length) return { filled, stockEntry: null };
    await getDb()
      .update(customers)
      .set({
        giMeasurements: sections.giMeasurements as typeof existing.giMeasurements,
        valvesRegulators: sections.valvesRegulators as typeof existing.valvesRegulators,
        fittingsAccessories: sections.fittingsAccessories as typeof existing.fittingsAccessories,
        updatedBy: currentUser.id,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, id));
    await auditService.log({
      userId: currentUser.id,
      module: "Customers",
      action: "Filled Material From Drawing",
      recordId: id,
      description: `Filled ${filled.length} material field${filled.length === 1 ? "" : "s"} of ${existing.customerName ?? "a customer"} from the isometric drawing${filled.some((item) => item.was) ? ` (${filled.filter((item) => item.was).map((item) => `${item.field} ${item.was} -> ${item.value}`).join(", ")})` : ""}`,
      projectId: existing.projectId,
    });
    await recordCustomerActivity(existing, {
      actorId: currentUser.id,
      action: "customer.material_from_drawing",
      title: "Material filled from the isometric drawing",
      description: filled.map((item) => `${item.field} ${item.value}`).join(", "),
    });
    const stockEntry = input.stock === false ? null : await stockAfterSave(existing, { ...existing, ...sections }, currentUser);
    return { filled, stockEntry };
  },

  async setSectionCompletion(
    id: string,
    sectionKey: string,
    completed: boolean,
    currentUser: AuthTokenPayload,
  ) {
    const isJsonSection = sectionKey in EXPLICIT_COMPLETION_SECTIONS;
    const isMilestone = sectionKey in PROGRESS_MILESTONE_SECTIONS;
    if (!isJsonSection && !isMilestone) {
      throw new Error("This section does not support explicit completion");
    }

    const db = getDb();
    await assertCustomerAccess(currentUser, id);
    const existing = await getCustomerOrThrow(id);

    if (!permissionService.canModifyCustomer(currentUser)) {
      throw new Error("Not authorized to update this customer");
    }

    if (!completed) {
      const guard = REOPEN_BLOCKED_BY_BILL[sectionKey];
      const billing = (existing.billingCompletion ?? {}) as Record<string, unknown>;
      if (guard && billing[guard.billField] === true) {
        throw new Error(`${guard.label} is already marked - correct the billing status before reopening this section.`);
      }
    }

    const completion = completed
      ? { completedAt: new Date().toISOString(), completedBy: currentUser.id }
      : null;

    const [customer] = await db
      .update(customers)
      .set(
        isJsonSection
          ? {
              [sectionKey]: {
                ...((existing[sectionKey as keyof typeof existing] as Record<string, unknown> | null) ?? {}),
                completion,
              },
              updatedBy: currentUser.id,
              updatedAt: new Date(),
            }
          : {
              progressMilestones: {
                ...(existing.progressMilestones ?? {}),
                [sectionKey as ProgressMilestoneKey]: completion,
              },
              updatedBy: currentUser.id,
              updatedAt: new Date(),
            },
      )
      .where(eq(customers.id, id))
      .returning();

    if (!customer) throw new Error("Unable to update section completion");

    await auditService.log({
      userId: currentUser.id,
      module: "Customers",
      action: completed ? "Marked Section Complete" : "Reopened Section",
      recordId: id,
      projectId: customer.projectId,
      description: `${completed ? "Completed" : "Reopened"} ${sectionKey} for ${customer.customerName}`,
    });

    await recordCustomerActivity(customer, {
      actorId: currentUser.id,
      action: completed ? "customer.section_completed" : "customer.section_reopened",
      title: completed ? "Section completed" : "Section reopened",
      description: `${completed ? "Completed" : "Reopened"} ${sectionKey} for ${customer.customerName}`,
      metadata: { section: sectionKey, completed },
    });

    const refreshed = await getCustomerOrThrow(id);
    return {
      ...refreshed,
      sectionCompletion: evaluateCustomerCompletion(refreshed, refreshed.lmcPipeRecords),
      completionAudit: await buildCompletionAuditFor(refreshed),
    };
  },

  /**
   * An admin approves a submitted section (it is then marked done) or sends it back with a
   * reason (the supervisor can change it and submit again). The supervisor who submitted it
   * is told either way.
   */
  async reviewSection(
    id: string,
    sectionKey: string,
    decision: "approve" | "send_back",
    comment: string | undefined,
    currentUser: AuthTokenPayload,
  ) {
    if (!isReviewSection(sectionKey)) throw new Error("This section has no approval");
    if (!permissionService.canManage(currentUser)) throw new Error("Only admins can approve or send back a section");
    await assertCustomerAccess(currentUser, id);
    const existing = await getCustomerOrThrow(id);
    const label = REVIEW_SECTIONS[sectionKey];
    const reason = comment?.trim() ?? "";
    if (decision === "send_back" && !reason) throw new Error("Write why it is being sent back");
    if (decision === "send_back") {
      const guard = REOPEN_BLOCKED_BY_BILL[sectionKey];
      const billing = (existing.billingCompletion ?? {}) as Record<string, unknown>;
      if (guard && billing[guard.billField] === true) {
        throw new Error(`${guard.label} is already marked - correct the billing status before sending this section back.`);
      }
    }

    const old = ((existing[sectionKey as keyof typeof existing] as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
    const now = new Date();
    const approve = decision === "approve";
    const next: Record<string, unknown> = {
      ...old,
      approvalStatus: reviewValue(sectionKey, approve ? "approved" : "sent_back"),
      approvalComments: reason,
      reviewedAt: now.toISOString(),
      reviewedByName: await userName(currentUser.id),
    };
    // Approved = done; sent back = open again.
    if (sectionKey in EXPLICIT_COMPLETION_SECTIONS) {
      next.completion = approve ? { completedAt: now.toISOString(), completedBy: currentUser.id } : null;
    }

    const [customer] = await getDb()
      .update(customers)
      .set({ [sectionKey]: next, updatedBy: currentUser.id, updatedAt: now })
      .where(eq(customers.id, id))
      .returning();
    if (!customer) throw new Error("Unable to update the section");

    const stage = REVIEW_STAGE[sectionKey];
    if (stage) {
      await getDb().insert(workProgressUpdates).values({
        customerId: id,
        supervisorId: currentUser.id,
        stage,
        status: approve ? "completed" : "sent_back",
        remarks: reason || `${label} approved`,
      });
    }

    const what = approve ? "Approved" : "Sent back";
    await auditService.log({
      userId: currentUser.id,
      module: "Customers",
      action: approve ? "Approved Section" : "Sent Back Section",
      recordId: id,
      projectId: customer.projectId,
      description: `${what} ${label} of ${customer.customerName}${reason ? `: ${reason}` : ""}`,
    });
    await recordCustomerActivity(customer, {
      actorId: currentUser.id,
      action: approve ? "customer.section_approved" : "customer.section_sent_back",
      title: `${label} ${approve ? "approved" : "sent back"}`,
      description: reason || `${label} approved for ${customer.customerName}`,
      metadata: { section: sectionKey, decision },
    });

    const submitterId = typeof old.submittedById === "string" ? old.submittedById : null;
    if (submitterId && submitterId !== currentUser.id) {
      await notificationService.queue({
        userIds: [submitterId],
        title: `${label} ${approve ? "approved" : "sent back"}`,
        message: approve
          ? `${customer.customerName} (${customer.trBpNumber}): ${label} is approved.`
          : `${customer.customerName} (${customer.trBpNumber}): ${reason}`,
        category: "work",
        sourceType: "customer",
        sourceId: id,
        route: { pathname: "/customers/[id]", params: { id } },
      });
    }

    const refreshed = await getCustomerOrThrow(id);
    return {
      ...refreshed,
      sectionCompletion: evaluateCustomerCompletion(refreshed, refreshed.lmcPipeRecords),
      completionAudit: await buildCompletionAuditFor(refreshed),
    };
  },

  async create(input: CreateCustomerBody, userId: string, currentUser?: CustomerViewer) {
    const db = getDb();
    const plumberName = input.plumberId ? await getPlumberNameOrThrow(input.plumberId) : null;

    const jsonSections = newCustomerSections(input);

    const [customer] = await db
      .insert(customers)
      .values({
        trBpNumber: input.trBpNumber,
        normalizedTrBpNumber: normalizeKey(input.trBpNumber),
        mobileNumber: input.mobileNumber,
        customerName: input.customerName,
        normalizedCustomerName: normalizeKey(input.customerName),
        fullAddress: input.fullAddress,
        city: input.city,
        connectionType: input.connectionType,
        houseType: input.houseType,
        scheme: input.scheme,
        plumberId: input.plumberId || null,
        plumberName,
        giReportNumber: input.giReportNumber || null,
        gcReportNumber: input.gcReportNumber || null,
        conversionReportNumber: input.conversionReportNumber || null,
        status: input.status ?? "active",
        projectId: input.projectId,
        siteId: input.siteId || null,
        ...jsonSections,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();

    if (!customer) throw new Error("Unable to create customer");

    await auditService.log({
      userId,
      module: "Customers",
      action: "Created Customer",
      recordId: customer.id,
      projectId: customer.projectId,
      description: `Created customer ${customer.customerName} (${customer.trBpNumber})`,
    });

    await recordCustomerActivity(customer, {
      actorId: userId,
      action: "customer.created",
      title: "Customer created",
      description: `Created customer ${customer.customerName} (${customer.trBpNumber})`,
    });

    // Create routes are admin-only; default to the creator as an unscoped actor.
    await syncCustomerPlumberMembership(currentUser ?? { id: userId, role: "admin" }, customer);

    return { ...customer, stockEntry: await stockAfterSave(null, customer, (currentUser ?? { id: userId, role: "admin" }) as AuthTokenPayload) };
  },

  /**
   * Add a customer from the mobile app. Supervisors may add only to a project
   * they are a member of; the creator is recorded (shown to admins as "Added by").
   */
  async createFromField(input: FieldCustomerBody, currentUser: AuthTokenPayload) {
    if (!permissionService.canModifyCustomer(currentUser)) throw new Error("Not authorized to add customers");
    if (isProjectScoped(currentUser)) await assertProjectAccess(currentUser, input.projectId);
    if (input.plumberId && isProjectScoped(currentUser)) await assertPlumberAccess(currentUser, input.plumberId);

    const customerName = input.customerName.trim();
    if (!customerName) throw new Error("Customer name is required");
    // No BP / TR yet: a temporary ID, like imports give (replaced later from the admin panel).
    const trBpNumber = input.trBpNumber?.trim() || (await newTempTrBp());
    const [existing] = await getDb()
      .select({ id: customers.id, name: customers.customerName })
      .from(customers)
      .where(eq(customers.normalizedTrBpNumber, normalizeKey(trBpNumber)))
      .limit(1);
    if (existing) throw new Error(`A customer with BP / TR ${trBpNumber} already exists (${existing.name})`);

    const survey =
      input.latitude != null && input.longitude != null ? { latitude: input.latitude, longitude: input.longitude } : undefined;
    return this.create(
      {
        projectId: input.projectId,
        trBpNumber,
        customerName,
        mobileNumber: input.mobileNumber?.trim() || undefined,
        fullAddress: input.fullAddress?.trim() || undefined,
        connectionType: input.connectionType || undefined,
        houseType: input.houseType || undefined,
        scheme: input.scheme || undefined,
        plumberId: input.plumberId || "",
        ...(survey ? { survey } : {}),
      } as CreateCustomerBody,
      currentUser.id,
      currentUser,
    );
  },

  async update(id: string, input: UpdateCustomerBody, currentUser: AuthTokenPayload) {
    const userId = currentUser.id;
    await assertCustomerAccess(currentUser, id);
    const existing = await getCustomerOrThrow(id);

    if (!permissionService.canModifyCustomer(currentUser)) {
      throw new Error("Not authorized to update this customer");
    }
    await assertScopedCustomerPatch(currentUser, existing, input);

    const db = getDb();
    const plumberName = input.plumberId ? await getPlumberNameOrThrow(input.plumberId) : undefined;
    const submitterName = permissionService.canManage(currentUser) ? null : await userName(currentUser.id);

    const patch = cleanObject({
      trBpNumber: input.trBpNumber,
      mobileNumber: input.mobileNumber,
      customerName: input.customerName,
      fullAddress: input.fullAddress,
      city: input.city,
      connectionType: input.connectionType,
      houseType: input.houseType,
      scheme: input.scheme,
      plumberId: input.plumberId,
      plumberName,
      giReportNumber: input.giReportNumber,
      gcReportNumber: input.gcReportNumber,
      conversionReportNumber: input.conversionReportNumber,
      status: input.status,
      projectId: input.projectId,
      siteId: input.siteId,
    });
    // Moving to another project drops the old project's site (sites are no longer picked).
    if (!input.siteId && input.projectId && input.projectId !== existing.projectId) {
      (patch as Record<string, unknown>).siteId = null;
    }

    const jsonPatch: Record<string, Record<string, unknown>> = {};
    const workProgressInserts: any[] = [];

    for (const key of JSON_SECTION_KEYS) {
      const section = input[key] as Record<string, unknown> | undefined;
      if (section) {
        const oldSection = existing[key as keyof typeof existing] as Record<string, unknown> | null;
        const oldStatus = oldSection?.approvalStatus;
        const newStatus = section.approvalStatus;

        // Supervisors: a section waits for an admin once submitted (see section-review.ts).
        let reviewStamps: Record<string, unknown> = {};
        if (isReviewSection(key) && !permissionService.canManage(currentUser)) {
          reviewStamps = checkSupervisorSectionChange(key, oldSection, section, {
            id: currentUser.id,
            name: submitterName ?? null,
          });
        } else if (isReviewSection(key)) {
          // Admins approve or send back only through /sections/:key/review; an edit keeps the approval as it is.
          reviewStamps = keepReviewFields(oldSection);
        }

        if (oldStatus === "approved" && !permissionService.canManage(currentUser)) {
          throw new Error(`Cannot modify ${key} because it is already approved. Contact an admin.`);
        }

        const isApprovalTransition =
          (newStatus === "approved" || newStatus === "rejected") && newStatus !== oldStatus;
        if (isApprovalTransition && !permissionService.canManage(currentUser)) {
          throw new Error(`Only admins can approve or reject ${key}`);
        }

        jsonPatch[key] = { ...oldSection, ...section, ...reviewStamps };
        jsonPatch[key] = normalizeListSection(key, jsonPatch[key], section);

        if (Object.prototype.hasOwnProperty.call(section, "completion")) {
          const incoming = (section as { completion?: unknown }).completion;
          if (incoming && typeof incoming === "object") {
            const completedAt = (incoming as { completedAt?: unknown }).completedAt;
            jsonPatch[key].completion = {
              completedAt: typeof completedAt === "string" && completedAt ? completedAt : new Date().toISOString(),
              completedBy: currentUser.id,
            };
          } else {
            jsonPatch[key].completion = null;
          }
        }

        if (newStatus && newStatus !== oldStatus) {
          let stage = null;
          if (key === "survey") stage = "survey";
          else if (key === "giMeasurements") stage = "plumbing_gi";
          else if (key === "lmcPipelineWork") stage = "workable";
          else if (key === "commissioningConversion") stage = "commissioning";
          else if (key === "billingCompletion") stage = "conversion";

          let workStatus = "pending";
          if (newStatus === "approved") workStatus = "completed";
          else if (newStatus === "rejected") workStatus = "sent_back";
          else if (newStatus === "on_hold") workStatus = "on_hold";
          else if (newStatus === "submitted") workStatus = "pending";

          if (stage) {
            workProgressInserts.push({
              customerId: id,
              supervisorId: currentUser.id,
              stage,
              status: workStatus,
              remarks: section.approvalComments || `Status updated to ${newStatus} via web dashboard`,
            });
          }
        }
      }
    }

    const billingPatch = jsonPatch.billingCompletion;
    if (billingPatch) {
      if (billingPatch.giBillDone === true) {
        const currentGi = (jsonPatch.giMeasurements ?? existing.giMeasurements ?? {}) as Record<string, unknown>;
        const currentCompletion = (currentGi.completion ?? {}) as { completedAt?: string | null };
        if (!currentCompletion.completedAt) {
          jsonPatch.giMeasurements = {
            ...currentGi,
            completion: { completedAt: new Date().toISOString(), completedBy: userId },
          };
        }
      }
      if (billingPatch.gcBillDone === true) {
        const currentMilestones = (jsonPatch.progressMilestones ?? existing.progressMilestones ?? {}) as Record<string, unknown>;
        const currentGc = (currentMilestones.gc ?? {}) as { completedAt?: string | null };
        if (!currentGc.completedAt) {
          jsonPatch.progressMilestones = {
            ...currentMilestones,
            gc: { completedAt: new Date().toISOString(), completedBy: userId },
          };
        }
      }
    }

    const [customer] = await db
      .update(customers)
      .set({
        ...patch,
        ...jsonPatch,
        ...(input.trBpNumber ? { normalizedTrBpNumber: normalizeKey(input.trBpNumber) } : {}),
        ...(input.customerName ? { normalizedCustomerName: normalizeKey(input.customerName) } : {}),
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, id))
      .returning();

    if (!customer) throw new Error("Unable to update customer");

    if (workProgressInserts.length > 0) {
      await db.insert(workProgressUpdates).values(workProgressInserts);
    }

    await auditService.log({
      userId,
      module: "Customers",
      action: "Updated Customer",
      recordId: customer.id,
      projectId: customer.projectId,
      description: `Updated customer ${customer.customerName} (${customer.trBpNumber})`,
    });

    const changedSections = Object.keys(jsonPatch).filter((key) => CUSTOMER_SECTION_LABELS[key]);
    const singleSection = changedSections.length === 1 ? changedSections[0] : undefined;
    await recordCustomerActivity(customer, {
      actorId: userId,
      action: singleSection ? `customer.${singleSection}_updated` : "customer.updated",
      title: singleSection ? `${CUSTOMER_SECTION_LABELS[singleSection]} updated` : "Customer details updated",
      description: singleSection
        ? `${CUSTOMER_SECTION_LABELS[singleSection]} updated for ${customer.customerName} (${customer.trBpNumber})`
        : `Updated customer ${customer.customerName} (${customer.trBpNumber})`,
      metadata: changedSections.length ? { sections: changedSections } : undefined,
    });

    await syncCustomerPlumberMembership(currentUser, customer, existing);

    return { ...customer, stockEntry: await stockAfterSave(existing, customer, currentUser) };
  },

  async createWithPipeRecords(
    input: CreateCustomerBody,
    pipeRecords: LmcPipeRecordInput[],
    userId: string,
    currentUser?: CustomerViewer,
  ) {
    const db = getDb();
    const plumberName = await getPlumberNameOrThrow(input.plumberId);

    const customer = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(customers)
        .values({
          trBpNumber: input.trBpNumber,
          normalizedTrBpNumber: normalizeKey(input.trBpNumber),
          mobileNumber: input.mobileNumber,
          customerName: input.customerName,
          normalizedCustomerName: normalizeKey(input.customerName),
          fullAddress: input.fullAddress,
          city: input.city,
          connectionType: input.connectionType,
          houseType: input.houseType,
          scheme: input.scheme,
          plumberId: input.plumberId || null,
          plumberName,
          giReportNumber: input.giReportNumber || null,
          gcReportNumber: input.gcReportNumber || null,
          conversionReportNumber: input.conversionReportNumber || null,
          status: input.status ?? "active",
          projectId: input.projectId,
          siteId: input.siteId || null,
          ...newCustomerSections(input),
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();

      if (!created) throw new Error("Unable to create customer");

      for (const record of pipeRecords) {
        const values = {
          customerId: created.id,
          pipeSize: record.pipeSize,
          lengthMetres: record.lengthMetres != null ? String(record.lengthMetres) : null,
          layingDate: record.layingDate ? new Date(record.layingDate) : null,
          testingDate: record.testingDate ? new Date(record.testingDate) : null,
          purgingDate: record.purgingDate ? new Date(record.purgingDate) : null,
          ...pipeStages(record),
          jointFittingDetails: record.jointFittingDetails || null,
          remarks: record.remarks || null,
          evidence: record.evidence,
          updatedBy: userId,
          updatedAt: new Date(),
        };

        await tx
          .insert(customerLmcPipeRecords)
          .values(values)
          .onConflictDoUpdate({
            target: [customerLmcPipeRecords.customerId, customerLmcPipeRecords.pipeSize],
            set: values,
          });
      }

      return created;
    });

    await auditService.log({
      userId,
      module: "Customers",
      action: "Created Customer",
      recordId: customer.id,
      projectId: customer.projectId,
      description: `Created customer ${customer.customerName} (${customer.trBpNumber})`,
    });

    await recordCustomerActivity(customer, {
      actorId: userId,
      action: "customer.created",
      title: "Customer created",
      description: `Created customer ${customer.customerName} (${customer.trBpNumber})`,
    });

    // Create routes are admin-only; default to the creator as an unscoped actor.
    await syncCustomerPlumberMembership(currentUser ?? { id: userId, role: "admin" }, customer);

    return { ...customer, stockEntry: await stockAfterSave(null, customer, (currentUser ?? { id: userId, role: "admin" }) as AuthTokenPayload) };
  },

  async updateWithPipeRecords(
    id: string,
    input: UpdateCustomerBody,
    pipeRecords: LmcPipeRecordInput[],
    currentUser: AuthTokenPayload,
  ) {
    const userId = currentUser.id;
    await assertCustomerAccess(currentUser, id);
    const existing = await getCustomerOrThrow(id);

    if (!permissionService.canModifyCustomer(currentUser)) {
      throw new Error("Not authorized to update this customer");
    }
    await assertScopedCustomerPatch(currentUser, existing, input);

    const db = getDb();
    const plumberName = input.plumberId ? await getPlumberNameOrThrow(input.plumberId) : undefined;
    const submitterName = permissionService.canManage(currentUser) ? null : await userName(currentUser.id);

    const patch = cleanObject({
      trBpNumber: input.trBpNumber,
      mobileNumber: input.mobileNumber,
      customerName: input.customerName,
      fullAddress: input.fullAddress,
      city: input.city,
      connectionType: input.connectionType,
      houseType: input.houseType,
      scheme: input.scheme,
      plumberId: input.plumberId,
      plumberName,
      giReportNumber: input.giReportNumber,
      gcReportNumber: input.gcReportNumber,
      conversionReportNumber: input.conversionReportNumber,
      status: input.status,
      projectId: input.projectId,
      siteId: input.siteId,
    });
    // Moving to another project drops the old project's site (sites are no longer picked).
    if (!input.siteId && input.projectId && input.projectId !== existing.projectId) {
      (patch as Record<string, unknown>).siteId = null;
    }

    const jsonPatch: Record<string, Record<string, unknown>> = {};
    const workProgressInserts: any[] = [];

    for (const key of JSON_SECTION_KEYS) {
      const section = input[key] as Record<string, unknown> | undefined;
      if (section) {
        const oldSection = existing[key as keyof typeof existing] as Record<string, unknown> | null;
        const oldStatus = oldSection?.approvalStatus;
        const newStatus = section.approvalStatus;

        // Supervisors: a section waits for an admin once submitted (see section-review.ts).
        let reviewStamps: Record<string, unknown> = {};
        if (isReviewSection(key) && !permissionService.canManage(currentUser)) {
          reviewStamps = checkSupervisorSectionChange(key, oldSection, section, {
            id: currentUser.id,
            name: submitterName ?? null,
          });
        } else if (isReviewSection(key)) {
          // Admins approve or send back only through /sections/:key/review; an edit keeps the approval as it is.
          reviewStamps = keepReviewFields(oldSection);
        }

        if (oldStatus === "approved" && !permissionService.canManage(currentUser)) {
          throw new Error(`Cannot modify ${key} because it is already approved. Contact an admin.`);
        }

        const isApprovalTransition =
          (newStatus === "approved" || newStatus === "rejected") && newStatus !== oldStatus;
        if (isApprovalTransition && !permissionService.canManage(currentUser)) {
          throw new Error(`Only admins can approve or reject ${key}`);
        }

        jsonPatch[key] = { ...oldSection, ...section, ...reviewStamps };
        jsonPatch[key] = normalizeListSection(key, jsonPatch[key], section);

        if (Object.prototype.hasOwnProperty.call(section, "completion")) {
          const incoming = (section as { completion?: unknown }).completion;
          if (incoming && typeof incoming === "object") {
            const completedAt = (incoming as { completedAt?: unknown }).completedAt;
            jsonPatch[key].completion = {
              completedAt: typeof completedAt === "string" && completedAt ? completedAt : new Date().toISOString(),
              completedBy: currentUser.id,
            };
          } else {
            jsonPatch[key].completion = null;
          }
        }

        if (newStatus && newStatus !== oldStatus) {
          let stage = null;
          if (key === "survey") stage = "survey";
          else if (key === "giMeasurements") stage = "plumbing_gi";
          else if (key === "lmcPipelineWork") stage = "workable";
          else if (key === "commissioningConversion") stage = "commissioning";
          else if (key === "billingCompletion") stage = "conversion";

          let workStatus = "pending";
          if (newStatus === "approved") workStatus = "completed";
          else if (newStatus === "rejected") workStatus = "sent_back";
          else if (newStatus === "on_hold") workStatus = "on_hold";
          else if (newStatus === "submitted") workStatus = "pending";

          if (stage) {
            workProgressInserts.push({
              customerId: id,
              supervisorId: currentUser.id,
              stage,
              status: workStatus,
              remarks: section.approvalComments || `Status updated to ${newStatus} via web dashboard`,
            });
          }
        }
      }
    }

    const billingPatch = jsonPatch.billingCompletion;
    if (billingPatch) {
      if (billingPatch.giBillDone === true) {
        const currentGi = (jsonPatch.giMeasurements ?? existing.giMeasurements ?? {}) as Record<string, unknown>;
        const currentCompletion = (currentGi.completion ?? {}) as { completedAt?: string | null };
        if (!currentCompletion.completedAt) {
          jsonPatch.giMeasurements = {
            ...currentGi,
            completion: { completedAt: new Date().toISOString(), completedBy: userId },
          };
        }
      }
      if (billingPatch.gcBillDone === true) {
        const currentMilestones = (jsonPatch.progressMilestones ?? existing.progressMilestones ?? {}) as Record<string, unknown>;
        const currentGc = (currentMilestones.gc ?? {}) as { completedAt?: string | null };
        if (!currentGc.completedAt) {
          jsonPatch.progressMilestones = {
            ...currentMilestones,
            gc: { completedAt: new Date().toISOString(), completedBy: userId },
          };
        }
      }
    }

    const customer = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(customers)
        .set({
          ...patch,
          ...jsonPatch,
          ...(input.trBpNumber ? { normalizedTrBpNumber: normalizeKey(input.trBpNumber) } : {}),
          ...(input.customerName ? { normalizedCustomerName: normalizeKey(input.customerName) } : {}),
          updatedBy: userId,
          updatedAt: new Date(),
        })
        .where(eq(customers.id, id))
        .returning();

      if (!updated) throw new Error("Unable to update customer");

      if (workProgressInserts.length > 0) {
        await tx.insert(workProgressUpdates).values(workProgressInserts);
      }

      for (const record of pipeRecords) {
        const values = {
          customerId: id,
          pipeSize: record.pipeSize,
          lengthMetres: record.lengthMetres != null ? String(record.lengthMetres) : null,
          layingDate: record.layingDate ? new Date(record.layingDate) : null,
          testingDate: record.testingDate ? new Date(record.testingDate) : null,
          purgingDate: record.purgingDate ? new Date(record.purgingDate) : null,
          ...pipeStages(record),
          jointFittingDetails: record.jointFittingDetails || null,
          remarks: record.remarks || null,
          evidence: record.evidence,
          updatedBy: userId,
          updatedAt: new Date(),
        };

        await tx
          .insert(customerLmcPipeRecords)
          .values(values)
          .onConflictDoUpdate({
            target: [customerLmcPipeRecords.customerId, customerLmcPipeRecords.pipeSize],
            set: values,
          });
      }

      return updated;
    });

    await auditService.log({
      userId,
      module: "Customers",
      action: "Updated Customer",
      recordId: customer.id,
      projectId: customer.projectId,
      description: `Updated customer ${customer.customerName} (${customer.trBpNumber})`,
    });

    await recordCustomerActivity(customer, {
      actorId: userId,
      action: "customer.updated",
      title: "Customer details updated",
      description: `Updated customer ${customer.customerName} (${customer.trBpNumber})`,
    });

    await syncCustomerPlumberMembership(currentUser, customer, existing);

    return { ...customer, stockEntry: await stockAfterSave(existing, customer, currentUser) };
  },

  async delete(id: string, userId: string, options: CustomerDeleteOptions = {}) {
    return customersDeletionService.execute(id, userId, options);
  },

  /**
   * Delete from the app: a supervisor may delete only a customer they added
   * themselves (admins any). It goes to the Recycle Bin like an admin delete;
   * expenses and material entries are kept.
   */
  async deleteFromField(id: string, currentUser: AuthTokenPayload) {
    await assertCustomerAccess(currentUser, id);
    const [row] = await getDb()
      .select({ createdBy: customers.createdBy })
      .from(customers)
      .where(eq(customers.id, id))
      .limit(1);
    if (!row) throw new Error("Customer not found");
    const isAdmin = currentUser.role === "admin" || currentUser.role === "super_admin";
    if (!isAdmin && row.createdBy !== currentUser.id) {
      throw new Error("You can only delete customers you added - ask the office to delete this one");
    }
    return customersDeletionService.execute(id, currentUser.id, {});
  },

  async listLmcPipeRecords(customerId: string, currentUser?: CustomerViewer) {
    await assertCustomerAccess(currentUser, customerId);
    await getCustomerOrThrow(customerId);
    const db = getDb();
    return db
      .select()
      .from(customerLmcPipeRecords)
      .where(eq(customerLmcPipeRecords.customerId, customerId))
      .orderBy(customerLmcPipeRecords.pipeSize);
  },

  async upsertLmcPipeRecord(customerId: string, input: UpsertLmcPipeRecordBody, currentUser: AuthTokenPayload) {
    await assertCustomerAccess(currentUser, customerId);
    const customer = await getCustomerOrThrow(customerId);
    if (!permissionService.canModifyCustomer(currentUser)) {
      throw new Error("Not authorized to update this customer");
    }

    const db = getDb();

    const values = {
      customerId,
      pipeSize: input.pipeSize,
      lengthMetres: input.lengthMetres != null ? String(input.lengthMetres) : null,
      layingDate: input.layingDate ? new Date(input.layingDate) : null,
      testingDate: input.testingDate ? new Date(input.testingDate) : null,
      purgingDate: input.purgingDate ? new Date(input.purgingDate) : null,
      ...pipeStages(input),
      jointFittingDetails: input.jointFittingDetails || null,
      remarks: input.remarks || null,
      evidence: input.evidence,
      updatedBy: currentUser.id,
      updatedAt: new Date(),
    };

    const [record] = await db
      .insert(customerLmcPipeRecords)
      .values(values)
      .onConflictDoUpdate({
        target: [customerLmcPipeRecords.customerId, customerLmcPipeRecords.pipeSize],
        set: values,
      })
      .returning();

    if (!record) throw new Error("Unable to save LMC pipe record");
    return record;
  },

  async listDocuments(customerId: string, currentUser?: CustomerViewer) {
    await assertCustomerAccess(currentUser, customerId);
    await getCustomerOrThrow(customerId);
    const db = getDb();
    return db
      .select()
      .from(customerDocuments)
      .where(eq(customerDocuments.customerId, customerId))
      .orderBy(customerDocuments.uploadedAt);
  },

  async createDocument(customerId: string, input: ResolvedCustomerDocumentInput, currentUser: AuthTokenPayload) {
    await assertCustomerAccess(currentUser, customerId);
    const customer = await getCustomerOrThrow(customerId);
    if (!permissionService.canModifyCustomer(currentUser)) {
      throw new Error("Not authorized to update this customer");
    }

    const db = getDb();
    // Immutable uploader snapshot (safe-hard-delete brief §5) - survives a hard-deleted uploader.
    const [uploader] = await db.select({ name: users.name }).from(users).where(eq(users.id, currentUser.id)).limit(1);

    const [document] = await db
      .insert(customerDocuments)
      .values({
        customerId,
        projectId: customer.projectId,
        siteId: customer.siteId,
        documentType: input.documentType,
        category: input.category || null,
        referenceNumber: input.referenceNumber || null,
        issueDate: input.issueDate ? new Date(input.issueDate) : null,
        expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
        amount: input.amount?.toString(),
        fileUrl: input.fileUrl,
        fileName: input.fileName,
        mimeType: input.mimeType || null,
        status: input.status ?? "submitted",
        remarks: input.remarks || null,
        uploadedBy: currentUser.id,
        uploadedByName: uploader?.name ?? null,
      })
      .returning();

    if (!document) throw new Error("Unable to create customer document");
    return document;
  },

  async deleteDocument(customerId: string, documentId: string) {
    await getCustomerOrThrow(customerId);
    const db = getDb();

    const [document] = await db
      .select({ id: customerDocuments.id })
      .from(customerDocuments)
      .where(and(eq(customerDocuments.id, documentId), eq(customerDocuments.customerId, customerId)))
      .limit(1);

    if (!document) throw new Error("Customer document not found");
    await db.delete(customerDocuments).where(eq(customerDocuments.id, documentId));
  },

  async listNotes(customerId: string, currentUser?: CustomerViewer) {
    await assertCustomerAccess(currentUser, customerId);
    await getCustomerOrThrow(customerId);
    const db = getDb();
    return db.query.customerNotes.findMany({
      where: eq(customerNotes.customerId, customerId),
      with: { author: { columns: { id: true, name: true } } },
      orderBy: desc(customerNotes.createdAt),
    });
  },

  async createNote(customerId: string, input: CreateCustomerNoteBody, currentUser: AuthTokenPayload) {
    await assertCustomerAccess(currentUser, customerId);
    const customer = await getCustomerOrThrow(customerId);
    if (!permissionService.canModifyCustomer(currentUser)) {
      throw new Error("Not authorized to update this customer");
    }

    const db = getDb();
    // Immutable author snapshot (safe-hard-delete brief §5) - survives a hard-deleted author.
    const [author] = await db.select({ name: users.name }).from(users).where(eq(users.id, currentUser.id)).limit(1);

    const [note] = await db
      .insert(customerNotes)
      .values({
        customerId,
        authorId: currentUser.id,
        authorName: author?.name ?? null,
        note: input.note,
      })
      .returning();

    if (!note) throw new Error("Unable to create customer note");
    return note;
  },
};
