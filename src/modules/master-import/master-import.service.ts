import { pipeStages } from "@modules/customers/lmc-pipe-stages";
import { normalizeFittingsSection, normalizeMdpeSection } from "@modules/customers/customer-fittings";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { getDb } from "@db";
import {
  customerLmcPipeRecords,
  customers,
  customFieldDefinitions,
  importBatches,
  importRows,
  masterValues,
  plumbers,
  projectSites,
  projects,
  users,
} from "@db/schema";
import {
  applyBaseValidation,
  consolidateAddress,
  mapRows,
  normalizeKey,
  normalizeText,
  readSheetRows,
  resolveCustomFieldKeys,
} from "./master-import.mapper";
import type {
  ConfirmImportResult,
  ImportPreviewProjectGroup,
  ImportPreviewSiteGroup,
  ImportPreviewSummary,
  NormalizedImportRow,
  NormalizedLmcPipeRecord,
  PersistedImportRow,
} from "./master-import.types";
import { nextProjectCode } from "@modules/projects/projects.service";
import { syncProjectMembersFromLinks } from "@modules/projects/project-members-sync.service";

type ExistingProject = Pick<typeof projects.$inferSelect, "id" | "normalizedCode" | "normalizedName" | "normalizedCity">;
type ExistingSite = Pick<typeof projectSites.$inferSelect, "id" | "projectId" | "normalizedCode" | "normalizedName">;
type ExistingCustomer = Pick<typeof customers.$inferSelect, "id" | "normalizedTrBpNumber">;
type Db = ReturnType<typeof getDb>;
type DbPipeStatus = "not_started" | "in_progress" | "laying_completed" | "testing_pending" | "testing_completed" | "purging_completed" | "not_required" | "on_hold";

const ADMIN_ROLES = ["super_admin", "admin"] as const;

function assertAdmin(role: string) {
  if (!ADMIN_ROLES.includes(role as (typeof ADMIN_ROLES)[number])) {
    throw new Error("Only admin users can import master sheets");
  }
}

async function loadActiveCustomFieldDefinitions() {
  const db = getDb();
  return db
    .select({ key: customFieldDefinitions.key, label: customFieldDefinitions.label })
    .from(customFieldDefinitions)
    .where(eq(customFieldDefinitions.status, "active"));
}

export const masterImportService = {
  async preview(file: File, user: { id: string; role: string }, options: { projectId?: string } = {}) {
    assertAdmin(user.role);

    const targetProject = options.projectId ? await getTargetProject(options.projectId) : null;
    const rawRows = await readSheetRows(file);
    const definitions = await loadActiveCustomFieldDefinitions();
    // One random code per upload keeps temporary IDs unique across imports.
    const tempTag = crypto.randomUUID().slice(0, 6).toUpperCase();
    const mapped = mapRows(rawRows).map((row) => {
      assignTempIdIfMissing(row, tempTag);
      return { ...row, customFields: resolveCustomFieldKeys(row.customFields, definitions) };
    });
    if (targetProject) for (const row of mapped) assignToProject(row, targetProject);
    const rows = await matchRows(mapped);
    const summary = buildSummary(file.name, rows);

    const db = getDb();
    const [batch] = await db
      .insert(importBatches)
      .values({
        fileName: file.name,
        summary,
        createdBy: user.id,
      })
      .returning({ id: importBatches.id });

    if (!batch) {
      throw new Error("Unable to create import preview batch");
    }

    let persistedRows: PersistedImportRow[] = [];

    if (rows.length) {
      const inserted = await db
        .insert(importRows)
        .values(
          rows.map((row) => ({
            batchId: batch.id,
            rowNumber: row.rowNumber,
            status: getRowStatus(row),
            rawData: row.rawData,
            normalizedData: serializeNormalizedRow(row),
            issues: [...row.issues, ...row.warnings],
            matchedProjectId: row.matchedProjectId,
            matchedSiteId: row.matchedSiteId,
            importedCustomerId: row.existingCustomerId,
          })),
        )
        .returning({ id: importRows.id, rowNumber: importRows.rowNumber });

      const idByRowNumber = new Map(inserted.map((entry) => [entry.rowNumber, entry.id]));
      persistedRows = rows.map((row) => ({
        ...row,
        id: idByRowNumber.get(row.rowNumber) ?? "",
        isRemoved: false,
      }));
    }

    return {
      ...(summary satisfies ImportPreviewSummary),
      batchId: batch.id,
      rows: persistedRows,
    };
  },

  async getBatch(batchId: string, user: { role: string }) {
    assertAdmin(user.role);

    const db = getDb();
    const [batch] = await db
      .select()
      .from(importBatches)
      .where(eq(importBatches.id, batchId))
      .limit(1);

    if (!batch) {
      throw new Error("Import batch not found");
    }

    const storedRows = await db
      .select()
      .from(importRows)
      .where(eq(importRows.batchId, batchId));

    const rows: PersistedImportRow[] = storedRows
      .sort((a, b) => a.rowNumber - b.rowNumber)
      .map((row) => ({
        ...(row.normalizedData as unknown as NormalizedImportRow),
        id: row.id,
        isRemoved: row.isRemoved,
      }));

    return {
      ...batch.summary,
      batchId: batch.id,
      status: batch.status,
      rows,
    };
  },

  async editRow(
    batchId: string,
    rowId: string,
    edits: Partial<NormalizedImportRow>,
    user: { role: string },
  ): Promise<PersistedImportRow> {
    assertAdmin(user.role);

    const db = getDb();
    const [existing] = await db
      .select()
      .from(importRows)
      .where(and(eq(importRows.batchId, batchId), eq(importRows.id, rowId)))
      .limit(1);

    if (!existing) {
      throw new Error("Import row not found");
    }

    const merged: NormalizedImportRow = {
      ...(existing.normalizedData as unknown as NormalizedImportRow),
      ...edits,
      // Keep the project chosen on the project page; otherwise re-match freely.
      matchedProjectId: (existing.normalizedData as unknown as NormalizedImportRow).targetProjectId,
      targetProjectId: (existing.normalizedData as unknown as NormalizedImportRow).targetProjectId,
      matchedSiteId: undefined,
      existingCustomerId: undefined,
      issues: [],
      warnings: [],
    };

    const revalidated = await revalidateRow(batchId, rowId, merged);
    const status = getRowStatus(revalidated);

    await db
      .update(importRows)
      .set({
        normalizedData: serializeNormalizedRow(revalidated),
        issues: [...revalidated.issues, ...revalidated.warnings],
        status,
        matchedProjectId: revalidated.matchedProjectId ?? null,
        matchedSiteId: revalidated.matchedSiteId ?? null,
        importedCustomerId: revalidated.existingCustomerId ?? null,
      })
      .where(eq(importRows.id, rowId));

    return { ...revalidated, id: rowId, isRemoved: existing.isRemoved };
  },

  async setRowRemoved(
    batchId: string,
    rowId: string,
    removed: boolean,
    user: { role: string },
  ): Promise<PersistedImportRow> {
    assertAdmin(user.role);

    const db = getDb();
    const [existing] = await db
      .select()
      .from(importRows)
      .where(and(eq(importRows.batchId, batchId), eq(importRows.id, rowId)))
      .limit(1);

    if (!existing) {
      throw new Error("Import row not found");
    }

    await db.update(importRows).set({ isRemoved: removed }).where(eq(importRows.id, rowId));

    return {
      ...(existing.normalizedData as unknown as NormalizedImportRow),
      id: rowId,
      isRemoved: removed,
    };
  },

  async confirm(batchId: string, user: { id: string; role: string }): Promise<ConfirmImportResult> {
    assertAdmin(user.role);

    const db = getDb();
    const [batch] = await db
      .select()
      .from(importBatches)
      .where(eq(importBatches.id, batchId))
      .limit(1);

    if (!batch) {
      throw new Error("Import batch not found");
    }

    if (batch.status !== "previewed") {
      throw new Error("Only previewed import batches can be confirmed");
    }

    // Claim the batch in one atomic step. Before this, a retry or second click
    // while a slow import was still running started a second copy of the same
    // import (the batch was only marked confirmed at the very end), which is
    // how duplicate projects/sites were created.
    const [claimed] = await db
      .update(importBatches)
      .set({ status: "confirmed", confirmedBy: user.id, confirmedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(importBatches.id, batchId), eq(importBatches.status, "previewed")))
      .returning({ id: importBatches.id });
    if (!claimed) {
      throw new Error("This import is already running or has finished. Refresh the Customers list to see the result.");
    }

    try {
      return await runConfirmedImport(batchId, batch, user);
    } catch (error) {
      // Unexpected failure before the import finished: let it be retried.
      await db
        .update(importBatches)
        .set({ status: "previewed", confirmedBy: null, confirmedAt: null, updatedAt: new Date() })
        .where(eq(importBatches.id, batchId))
        .catch(() => undefined);
      throw error;
    }
  },
};

async function runConfirmedImport(
  batchId: string,
  batch: typeof importBatches.$inferSelect,
  user: { id: string; role: string },
): Promise<ConfirmImportResult> {
    const db = getDb();

    const storedRows = await db
      .select()
      .from(importRows)
      .where(eq(importRows.batchId, batchId));

    let projectsCreated = 0;
    let sitesCreated = 0;
    let customersCreated = 0;
    let rowsRejected = 0;
    const failed: { tempId: string; message: string }[] = [];

    // 1. Split rows: rejected up front (issues / already exists) vs to import.
    const rejectedIds: string[] = [];
    const pending: PendingImportRow[] = [];
    for (const storedRow of storedRows) {
      if (storedRow.isRemoved) continue;
      const row = storedRow.normalizedData as unknown as NormalizedImportRow;
      if (row.issues.length || row.existingCustomerId) rejectedIds.push(storedRow.id);
      else pending.push({ storedRowId: storedRow.id, row, projectId: "", siteId: "" });
    }
    rowsRejected += rejectedIds.length;
    await setImportRowStatus(rejectedIds, "rejected");

    // 2. Projects and sites: created once each (there are only a handful), then
    //    shared by every customer row that needs them.
    const projectIdByKey = new Map<string, string>();
    const siteIdByKey = new Map<string, string>();
    const resolved: PendingImportRow[] = [];
    for (const item of pending) {
      const { row } = item;
      try {
        const projectKey = getProjectKey(row);
        let projectId = row.matchedProjectId ?? projectIdByKey.get(projectKey);
        if (!projectId) {
          const project = await findOrCreateImportProject(db, row, user.id);
          projectId = project.id;
          if (project.created) projectsCreated += 1;
          projectIdByKey.set(projectKey, projectId);
        }

        // Sites are optional now: a row without a site name / code gets none.
        let siteId: string | null = null;
        if (hasImportSite(row)) {
          const siteKey = getSiteKey(projectKey, row);
          siteId = row.matchedSiteId ?? siteIdByKey.get(siteKey) ?? null;
          if (!siteId) {
            const site = await findOrCreateImportSite(db, projectId, row, user.id);
            siteId = site.id;
            if (site.created) sitesCreated += 1;
            siteIdByKey.set(siteKey, siteId);
          }
        }

        resolved.push({ ...item, projectId, siteId });
      } catch (error) {
        failed.push({ tempId: item.storedRowId, message: error instanceof Error ? error.message : "Unable to import this row" });
        await setImportRowStatus([item.storedRowId], "rejected").catch(() => undefined);
      }
    }

    const links = await loadPeopleLinks();

    // 3. Customers in chunks: one transaction and a handful of statements per
    //    chunk instead of ~6 round trips per customer. If a chunk fails (e.g. one
    //    bad row), redo just that chunk row by row so only the bad row fails.
    for (let index = 0; index < resolved.length; index += CONFIRM_CHUNK_SIZE) {
      const chunk = resolved.slice(index, index + CONFIRM_CHUNK_SIZE);
      try {
        await db.transaction((tx) => insertImportCustomers(tx, chunk, user.id, links));
        customersCreated += chunk.length;
      } catch {
        for (const item of chunk) {
          try {
            await db.transaction((tx) => insertImportCustomers(tx, [item], user.id, links));
            customersCreated += 1;
          } catch (error) {
            failed.push({ tempId: item.storedRowId, message: error instanceof Error ? error.message : "Unable to import this row" });
            await setImportRowStatus([item.storedRowId], "rejected").catch(() => undefined);
          }
        }
      }
    }

    // Plumbers/supervisors named in the sheet become members of those projects,
    // so supervisors see them in the mobile app.
    await syncProjectMembersFromLinks(resolved.map((item) => item.projectId), user.id).catch((error) =>
      console.error("[import] project member sync failed", error),
    );

    await db
      .update(importBatches)
      .set({
        updatedAt: new Date(),
        // Fold the confirm-time outcome into the batch's own summary before the
        // row-level data is deleted below, so what happened stays auditable at
        // the (lightweight) batch level even once the raw/normalized per-row
        // JSON is gone.
        summary: { ...batch.summary, projectsCreated, sitesCreated, customersCreated, rowsRejected, failed },
      })
      .where(eq(importBatches.id, batchId));

    // The row data has already been copied into projects/projectSites/customers (or
    // rejected, with the reason captured in the summary above) - keep the batch as a
    // lightweight audit record, but there's no reason to keep every row's full raw/
    // normalized JSON blob around indefinitely once confirm has actually run.
    await db.delete(importRows).where(eq(importRows.batchId, batchId));

    return {
      batchId,
      projectsCreated,
      sitesCreated,
      customersCreated,
      rowsRejected,
      imported: customersCreated,
      failed,
    };
}

/** Rows per insert/transaction at confirm time (~30 params per customer, well under Postgres' 65k limit). */
const CONFIRM_CHUNK_SIZE = 200;

type PendingImportRow = { storedRowId: string; row: NormalizedImportRow; projectId: string; siteId: string | null };

/** The sheet names a site for this row (sites are optional). */
function hasImportSite(row: NormalizedImportRow) {
  return Boolean(normalizeText(row.siteName) || normalizeText(row.siteCode));
}
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function setImportRowStatus(ids: string[], status: "imported" | "rejected", executor: Db | Tx = getDb()) {
  for (let index = 0; index < ids.length; index += 1000) {
    const slice = ids.slice(index, index + 1000);
    if (slice.length) await executor.update(importRows).set({ status }).where(inArray(importRows.id, slice));
  }
}

/**
 * Reuse an existing project when one already matches (by code, else by name +
 * city, where an empty city matches an empty city) - checked against the live
 * database, not the possibly stale preview.
 */
async function findOrCreateImportProject(db: Db, row: NormalizedImportRow, userId: string) {
  const normalizedCity = row.city ? normalizeKey(row.city) : null;
  const [existing] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      row.projectCode
        ? eq(projects.normalizedCode, normalizeKey(row.projectCode))
        : and(eq(projects.normalizedName, normalizeKey(row.projectName)), sql`${projects.normalizedCity} IS NOT DISTINCT FROM ${normalizedCity}`),
    )
    .limit(1);
  if (existing) return { id: existing.id, created: false };

  // No exact name+city match (e.g. the sheet has no city column, or spells it
  // differently): reuse the project with that name when there is exactly one.
  if (!row.projectCode) {
    const sameName = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.normalizedName, normalizeKey(row.projectName)))
      .limit(2);
    if (sameName.length === 1) return { id: sameName[0]!.id, created: false };
    if (sameName.length > 1) {
      throw new Error(`More than one project is named "${row.projectName}" - add the Project Code to this row`);
    }
  }
  return { id: await createImportProject(db, row, userId), created: true };
}

async function findOrCreateImportSite(db: Db, projectId: string, row: NormalizedImportRow, userId: string) {
  const [existing] = await db
    .select({ id: projectSites.id })
    .from(projectSites)
    .where(
      and(
        eq(projectSites.projectId, projectId),
        row.siteCode
          ? eq(projectSites.normalizedCode, normalizeKey(row.siteCode))
          : eq(projectSites.normalizedName, normalizeKey(row.siteName)),
      ),
    )
    .limit(1);
  if (existing) return { id: existing.id, created: false };
  return { id: await createImportSite(db, projectId, row, userId), created: true };
}

async function createImportProject(db: Db, row: NormalizedImportRow, userId: string) {
  // Same rule as creating a project by hand: the sheet's code, else the next PRJ-####.
  const code = normalizeText(row.projectCode) || (await nextProjectCode());
  const [inserted] = await db
    .insert(projects)
    .values({
      name: row.projectName,
      normalizedName: normalizeKey(row.projectName),
      code,
      normalizedCode: normalizeKey(code),
      city: row.city || null,
      normalizedCity: row.city ? normalizeKey(row.city) : null,
      importedSource: row.rawData,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning({ id: projects.id });
  if (!inserted) throw new Error("Unable to create project during import");
  return inserted.id;
}

async function createImportSite(db: Db, projectId: string, row: NormalizedImportRow, userId: string) {
  const [inserted] = await db
    .insert(projectSites)
    .values({
      projectId,
      name: row.siteName,
      normalizedName: normalizeKey(row.siteName),
      code: row.siteCode || null,
      normalizedCode: row.siteCode ? normalizeKey(row.siteCode) : null,
      city: row.city || null,
      normalizedCity: row.city ? normalizeKey(row.city) : null,
      address: row.siteAddress || row.fullAddress || null,
      supervisorName: row.supervisorName || null,
      supervisorId: (row.supervisorName && (await loadPeopleLinksCached()).supervisorIdByName.get(normalizeKey(row.supervisorName))) || null,
      importedSource: row.rawData,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning({ id: projectSites.id });
  if (!inserted) throw new Error("Unable to create site during import");
  return inserted.id;
}

/** Insert customers (+ their LMC pipe records) for already-resolved rows, in one go. */
type PeopleLinks = { plumberIdByName: Map<string, string>; supervisorIdByName: Map<string, string> };

/**
 * Saved plumbers / supervisors by normalised name, so a name typed in the
 * sheet links to the real record (team lists, plumber pages). Supervisor
 * names are only used when exactly one active supervisor has that name.
 */
let peopleLinksCache: { at: number; links: Promise<PeopleLinks> } | null = null;
/** Sites are created one at a time; reuse one lookup for a few seconds. */
function loadPeopleLinksCached() {
  if (!peopleLinksCache || Date.now() - peopleLinksCache.at > 10_000) {
    peopleLinksCache = { at: Date.now(), links: loadPeopleLinks() };
  }
  return peopleLinksCache.links;
}

async function loadPeopleLinks(): Promise<PeopleLinks> {
  const db = getDb();
  const [plumberRows, supervisorRows] = await Promise.all([
    db.select({ id: plumbers.id, normalizedName: plumbers.normalizedName }).from(plumbers).where(and(eq(plumbers.status, "active"), eq(plumbers.category, "plumber"))),
    db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.role, "supervisor"), eq(users.status, "active"))),
  ]);
  const supervisorIdByName = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const row of supervisorRows) {
    const key = normalizeKey(row.name);
    if (supervisorIdByName.has(key)) ambiguous.add(key);
    supervisorIdByName.set(key, row.id);
  }
  for (const key of ambiguous) supervisorIdByName.delete(key);
  return { plumberIdByName: new Map(plumberRows.map((row) => [row.normalizedName, row.id])), supervisorIdByName };
}

async function insertImportCustomers(tx: Tx, items: PendingImportRow[], userId: string, links?: PeopleLinks) {
  const values = items.map(({ row, projectId, siteId }) => {
    const { giMeasurements, progressMilestones } = applyBillingCompletionSync(row, userId);
    return {
      projectId,
      siteId,
      trBpNumber: row.trBpNumber,
      normalizedTrBpNumber: normalizeKey(row.trBpNumber),
      mobileNumber: row.mobileNumber || null,
      customerName: row.customerName,
      normalizedCustomerName: normalizeKey(row.customerName),
      fullAddress: row.fullAddress || null,
      city: row.city || null,
      connectionType: row.connectionType || null,
      houseType: row.houseType || null,
      scheme: row.scheme || null,
      plumberName: row.plumberName || null,
      plumberId: (row.plumberName && links?.plumberIdByName.get(normalizeKey(row.plumberName))) || null,
      giReportNumber: row.giReportNumber || null,
      gcReportNumber: row.gcReportNumber || null,
      conversionReportNumber: row.conversionReportNumber || null,
      status: mapCustomerStatus(row.customerStatus),
      survey: emptyToNull(row.survey),
      giMeasurements,
      valvesRegulators: emptyToNull(row.valvesRegulators),
      fittingsAccessories: emptyToNull(row.fittingsAccessories ? normalizeFittingsSection(row.fittingsAccessories as Record<string, unknown>) : row.fittingsAccessories),
      lmcPipelineWork: emptyToNull(row.lmcPipelineWork),
      mdpeFittings: emptyToNull(row.mdpeFittings ? normalizeMdpeSection(row.mdpeFittings as Record<string, unknown>) : row.mdpeFittings),
      commissioningConversion: emptyToNull(row.commissioningConversion),
      billingCompletion: emptyToNull(row.billingCompletion),
      progressMilestones,
      customFields: emptyToNull(row.customFields),
      importedFields: row.rawData,
      createdBy: userId,
      updatedBy: userId,
    };
  });

  const inserted = await tx
    .insert(customers)
    .values(values)
    .returning({ id: customers.id, normalizedTrBpNumber: customers.normalizedTrBpNumber });

  // BR/TR numbers are unique, so map each new customer back to its row by it.
  const idByTrBp = new Map(inserted.map((entry) => [entry.normalizedTrBpNumber, entry.id]));
  const pipeValues = items.flatMap(({ row }, index) => {
    const customerId = idByTrBp.get(values[index]!.normalizedTrBpNumber);
    if (!customerId) throw new Error("Unable to create customer during import");
    return buildPipeRecordValues(customerId, row.lmcPipeRecords, userId);
  });

  if (pipeValues.length) await tx.insert(customerLmcPipeRecords).values(pipeValues);
  await setImportRowStatus(
    items.map((item) => item.storedRowId),
    "imported",
    tx,
  );
}

/** Customers with no BR/TR number in the sheet get a clearly marked temporary ID. */
export const TEMP_ID_PREFIX = "TEMP-";
const MISSING_TR_BP_ISSUE = "BP/TR number is required";

export function assignTempIdIfMissing(row: NormalizedImportRow, tag: string) {
  if (normalizeText(row.trBpNumber)) return;
  row.trBpNumber = `${TEMP_ID_PREFIX}${tag}-${String(row.rowNumber).padStart(4, "0")}`;
  row.issues = row.issues.filter((issue) => issue !== MISSING_TR_BP_ISSUE);
  row.warnings.push(
    `No BR/TR number in the sheet - temporary ID ${row.trBpNumber} assigned. Edit the customer later to enter the real number.`,
  );
}

type TargetProject = { id: string; name: string; code: string | null; city: string | null };

async function getTargetProject(projectId: string): Promise<TargetProject> {
  const db = getDb();
  const [project] = await db
    .select({ id: projects.id, name: projects.name, code: projects.code, city: projects.city })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) throw new Error("Project not found");
  return project;
}

/** Point a sheet row at the chosen project, noting when the sheet named another one. */
function assignToProject(row: NormalizedImportRow, project: TargetProject) {
  const sheetCode = normalizeKey(row.projectCode);
  if (sheetCode && sheetCode !== normalizeKey(project.code ?? "")) {
    row.warnings.push(`Sheet project code "${row.projectCode}" ignored - importing into ${project.name}`);
  }
  row.projectName = project.name;
  row.projectCode = project.code ?? "";
  row.city = row.city || project.city || "";
  row.matchedProjectId = project.id;
  row.targetProjectId = project.id;
}

async function revalidateRow(batchId: string, rowId: string, row: NormalizedImportRow): Promise<NormalizedImportRow> {
  const db = getDb();

  consolidateAddress(row);
  applyBaseValidation(row);
  assignTempIdIfMissing(row, batchId.slice(0, 6).toUpperCase());

  const trBpKey = normalizeKey(row.trBpNumber);
  if (trBpKey) {
    const siblings = await db
      .select({ rowNumber: importRows.rowNumber, normalizedData: importRows.normalizedData })
      .from(importRows)
      .where(and(eq(importRows.batchId, batchId), eq(importRows.isRemoved, false), ne(importRows.id, rowId)));

    const duplicate = siblings.find((sibling) => {
      const siblingRow = sibling.normalizedData as unknown as NormalizedImportRow;
      return normalizeKey(siblingRow.trBpNumber) === trBpKey;
    });

    if (duplicate) row.issues.push(`Duplicate BP/TR number in row ${duplicate.rowNumber}`);
  }

  const definitions = await loadActiveCustomFieldDefinitions();
  row.customFields = resolveCustomFieldKeys(row.customFields, definitions);

  const [matched] = await matchRows([row]);
  return matched ?? row;
}

export async function matchRows(rows: NormalizedImportRow[]) {
  const db = getDb();
  const [existingProjects, existingSites, existingCustomers] = await Promise.all([
    db
      .select({ id: projects.id, normalizedCode: projects.normalizedCode, normalizedName: projects.normalizedName, normalizedCity: projects.normalizedCity })
      .from(projects),
    db
      .select({ id: projectSites.id, projectId: projectSites.projectId, normalizedCode: projectSites.normalizedCode, normalizedName: projectSites.normalizedName })
      .from(projectSites),
    // Only the BR/TR key is needed to spot existing customers - never the full
    // record (its JSON columns make this the slowest query of the preview).
    db.select({ id: customers.id, normalizedTrBpNumber: customers.normalizedTrBpNumber }).from(customers),
  ]);
  const masterLists = await loadImportMasterLists(db);

  const projectsByCode = new Map<string, ExistingProject>();
  const projectsByNameCity = new Map<string, ExistingProject>();
  const projectsByName = new Map<string, ExistingProject[]>();
  const projectsById = new Map<string, ExistingProject>();
  const sitesByProjectCode = new Map<string, ExistingSite>();
  const sitesByProjectName = new Map<string, ExistingSite>();
  const customersByTrBp = new Map<string, ExistingCustomer>();

  for (const project of existingProjects) {
    if (project.normalizedCode) projectsByCode.set(project.normalizedCode, project);
    projectsByNameCity.set(`${project.normalizedName}::${project.normalizedCity ?? ""}`, project);
    projectsByName.set(project.normalizedName, [...(projectsByName.get(project.normalizedName) ?? []), project]);
    projectsById.set(project.id, project);
  }

  for (const site of existingSites) {
    if (site.normalizedCode) sitesByProjectCode.set(`${site.projectId}::${site.normalizedCode}`, site);
    sitesByProjectName.set(`${site.projectId}::${site.normalizedName}`, site);
  }

  for (const customer of existingCustomers) {
    customersByTrBp.set(customer.normalizedTrBpNumber, customer);
  }

  return rows.map((row) => {
    const sameName = projectsByName.get(normalizeKey(row.projectName));
    // Imported from a project page: that project, whatever the sheet says.
    const project = row.matchedProjectId
      ? projectsById.get(row.matchedProjectId)
      : row.projectCode
      ? projectsByCode.get(normalizeKey(row.projectCode))
      : (projectsByNameCity.get(`${normalizeKey(row.projectName)}::${normalizeKey(row.city)}`) ??
        // Sheet city missing or spelled differently: the one project with that name.
        (sameName?.length === 1 ? sameName[0] : undefined));

    // Several projects share this name (e.g. same work, different contractors):
    // never guess, and never create yet another one - ask for the code.
    if (!project && !row.projectCode && (sameName?.length ?? 0) > 1) {
      const message = `More than one project is named "${row.projectName}" - add a Project Code column (e.g. ${sameName!.map((p) => p.normalizedCode?.toUpperCase()).filter(Boolean).join(" / ") || "PRJ-0001"})`;
      if (!row.issues.includes(message)) row.issues.push(message);
    }

    // A new project is only created when the sheet names it; never a nameless one.
    if (!project && !normalizeText(row.projectName)) {
      const message = row.projectCode
        ? `No project has code "${row.projectCode}" - check the code (e.g. PRJ-0001)`
        : "Project Code is missing - add the project's code (e.g. PRJ-0001) or import from the project page";
      if (!row.issues.includes(message)) row.issues.push(message);
    } else if (!project && row.projectCode) {
      const message = `No project has code "${row.projectCode}" - a new project will be created`;
      if (!row.warnings.includes(message)) row.warnings.push(message);
    }

    if (project) {
      row.matchedProjectId = project.id;
      const site = !hasImportSite(row)
        ? undefined
        : row.siteCode
        ? sitesByProjectCode.get(`${project.id}::${normalizeKey(row.siteCode)}`)
        : sitesByProjectName.get(`${project.id}::${normalizeKey(row.siteName)}`);

      if (site) row.matchedSiteId = site.id;
    }

    const customer = row.trBpNumber ? customersByTrBp.get(normalizeKey(row.trBpNumber)) : null;
    if (customer) {
      row.existingCustomerId = customer.id;
      row.issues.push("Customer already exists with this BP/TR number");
    }

    applyValueChecks(row, masterLists);
    return row;
  });
}

type MasterCategory = "connection_types" | "house_types" | "schemes" | "meter_types" | "payment_types" | "regulator_pressures";
export type MasterLists = Map<MasterCategory, Map<string, string>>;

/** Active master values (key: lower-case value) for the dropdown columns of the sheet. */
async function loadImportMasterLists(db: Db): Promise<MasterLists> {
  const categories: MasterCategory[] = ["connection_types", "house_types", "schemes", "meter_types", "payment_types", "regulator_pressures"];
  const rows = await db
    .select({ category: masterValues.category, value: masterValues.value })
    .from(masterValues)
    // Compared as text: works before a newer category (regulator_pressures) is migrated.
    .where(and(inArray(sql<string>`${masterValues.category}::text`, categories), eq(masterValues.status, "active")));
  const lists: MasterLists = new Map(categories.map((category) => [category, new Map<string, string>()]));
  for (const row of rows) lists.get(row.category as MasterCategory)?.set(masterKey(row.value), row.value);
  return lists;
}

/** Master values match ignoring case and spaces ("21MBAR" = "21 mbar"). */
const masterKey = (value: unknown) => normalizeKey(value).replace(/\s/g, "");

/** Letters and digits only: "On Hold", "on-hold" and "ONHOLD" are the same status. */
const statusKey = (value: unknown) => normalizeKey(value).replace(/[^a-z0-9]/g, "");

const PAYMENT_STATUSES = ["Pending", "In Review", "Approved", "Rejected", "Completed"];
const WORKABLE_STATUSES = ["Workable", "Partially Workable", "Not Workable"];
const YES_NO_FIELDS: Array<[string, string]> = [
  ["jobCardDone", "Job Card Done"],
  ["jmrDone", "JMR Done"],
  ["jmrSubmittedInPbg", "JMR Submitted in PBG"],
  ["giBillDone", "GI Bill Done"],
  ["gcBillDone", "GC Bill Done"],
  ["conversionBillDone", "Conversion Bill Done"],
];

function addWarning(row: NormalizedImportRow, message: string) {
  if (!row.warnings.includes(message)) row.warnings.push(message);
}

/**
 * Values that should come from a list: fix the spelling / case to the list's
 * value, or warn - never turn an unknown value into a default without saying so.
 */
export function applyValueChecks(row: NormalizedImportRow, masters: MasterLists) {
  const fromMaster = (label: string, category: MasterCategory, value: unknown, set: (value: string) => void) => {
    const text = normalizeText(value);
    if (!text) return;
    const list = masters.get(category);
    if (!list?.size) return; // nothing set up in Masters yet
    const match = list.get(masterKey(text));
    if (match) set(match);
    else addWarning(row, `${label} "${text}" is not in Masters - saved as typed`);
  };
  const fromList = (label: string, options: string[], value: unknown, set: (value: string) => void) => {
    const text = normalizeText(value);
    if (!text) return;
    const match = options.find((option) => statusKey(option) === statusKey(text));
    if (match) set(match);
    else addWarning(row, `${label} "${text}" is not one of: ${options.join(", ")} - saved as typed`);
  };

  fromMaster("Connection Type", "connection_types", row.connectionType, (value) => (row.connectionType = value));
  fromMaster("House Type", "house_types", row.houseType, (value) => (row.houseType = value));
  fromMaster("Scheme", "schemes", row.scheme, (value) => (row.scheme = value));
  const commissioning = row.commissioningConversion as Record<string, unknown>;
  fromMaster("Meter Type", "meter_types", commissioning.meterType, (value) => (commissioning.meterType = value));
  fromMaster("Regulator Pressure", "regulator_pressures", commissioning.regulatorPressure, (value) => (commissioning.regulatorPressure = value));
  const billing = row.billingCompletion as Record<string, unknown>;
  fromMaster("Payment Mode", "payment_types", billing.paymentMode, (value) => (billing.paymentMode = value));
  fromList("Payment Status", PAYMENT_STATUSES, billing.paymentStatus, (value) => (billing.paymentStatus = value));
  const survey = row.survey as Record<string, unknown>;
  fromList("Workable Status", WORKABLE_STATUSES, survey.workableStatus, (value) => (survey.workableStatus = value));

  for (const [key, label] of YES_NO_FIELDS) {
    const value = billing[key];
    if (typeof value === "string" && value.trim()) {
      addWarning(row, `${label} "${value}" is not Yes / No - left empty`);
      delete billing[key];
    }
  }

  if (row.customerStatus && !CUSTOMER_STATUS_KEYS.has(statusKey(row.customerStatus))) {
    addWarning(row, `Customer Status "${row.customerStatus}" not recognised - saved as Active`);
  }
  for (const record of row.lmcPipeRecords) {
    for (const [field, label] of [["layingStatus", "Laying"], ["testingStatus", "Testing"], ["purgingStatus", "Purging"]] as const) {
      const value = record[field];
      if (value && !PIPE_STATUS_KEYS.has(statusKey(value))) {
        addWarning(row, `${record.pipeSize.replace("_", " ")} ${label} Status "${value}" not recognised - saved as Not Started`);
      }
    }
  }
}

function buildSummary(fileName: string, rows: NormalizedImportRow[]): ImportPreviewSummary {
  const groups = new Map<string, ImportPreviewProjectGroup>();
  let duplicateCustomers = 0;

  for (const row of rows) {
    if (row.existingCustomerId) duplicateCustomers += 1;

    const projectKey = getProjectKey(row);
    const projectGroup = getOrCreateProjectGroup(groups, projectKey, row);
    const siteKey = getSiteKey(projectKey, row);
    const siteGroup = getOrCreateSiteGroup(projectGroup, siteKey, row);

    projectGroup.customerCount += 1;
    siteGroup.customerCount += 1;

    if (!row.issues.length) {
      projectGroup.validCustomerCount += 1;
      siteGroup.validCustomerCount += 1;
    } else {
      projectGroup.issueCount += 1;
      siteGroup.issueCount += 1;
    }
  }

  const projectGroups = Array.from(groups.values()).map((group) => ({
    ...group,
    siteCount: group.sites.length,
  }));
  const siteGroups = projectGroups.flatMap((group) => group.sites);

  return {
    fileName,
    totals: {
      rows: rows.length,
      validRows: rows.filter((row) => !row.issues.length && !row.warnings.length).length,
      warningRows: rows.filter((row) => !row.issues.length && row.warnings.length).length,
      invalidRows: rows.filter((row) => row.issues.length).length,
      projects: projectGroups.length,
      newProjects: projectGroups.filter((group) => group.status === "new").length,
      matchedProjects: projectGroups.filter((group) => group.status === "matched").length,
      sites: siteGroups.length,
      newSites: siteGroups.filter((group) => group.status === "new").length,
      matchedSites: siteGroups.filter((group) => group.status === "matched").length,
      customers: rows.length,
      duplicateCustomers,
    },
    groups: projectGroups,
    issues: rows
      .filter((row) => row.issues.length || row.warnings.length)
      .map((row) => ({
        rowNumber: row.rowNumber,
        customerName: row.customerName,
        trBpNumber: row.trBpNumber,
        projectName: row.projectName,
        siteName: row.siteName,
        issues: row.issues,
        warnings: row.warnings,
      })),
  };
}

function getOrCreateProjectGroup(
  groups: Map<string, ImportPreviewProjectGroup>,
  key: string,
  row: NormalizedImportRow,
) {
  const existing = groups.get(key);
  if (existing) return existing;

  const group: ImportPreviewProjectGroup = {
    key,
    projectName: row.projectName || "-",
    projectCode: row.projectCode,
    city: row.city,
    status: row.matchedProjectId ? "matched" : "new",
    matchedProjectId: row.matchedProjectId,
    siteCount: 0,
    customerCount: 0,
    validCustomerCount: 0,
    issueCount: 0,
    sites: [],
  };

  groups.set(key, group);
  return group;
}

function getOrCreateSiteGroup(
  projectGroup: ImportPreviewProjectGroup,
  key: string,
  row: NormalizedImportRow,
) {
  const existing = projectGroup.sites.find((site) => site.key === key);
  if (existing) return existing;

  const site: ImportPreviewSiteGroup = {
    key,
    siteName: row.siteName || "-",
    siteCode: row.siteCode,
    city: row.city,
    status: row.matchedSiteId ? "matched" : "new",
    matchedSiteId: row.matchedSiteId,
    customerCount: 0,
    validCustomerCount: 0,
    issueCount: 0,
  };

  projectGroup.sites.push(site);
  return site;
}

function getProjectKey(row: NormalizedImportRow) {
  return row.projectCode
    ? `code:${normalizeKey(row.projectCode)}`
    : `name:${normalizeKey(row.projectName)}::${normalizeKey(row.city)}`;
}

function getSiteKey(projectKey: string, row: NormalizedImportRow) {
  return row.siteCode
    ? `${projectKey}::code:${normalizeKey(row.siteCode)}`
    : `${projectKey}::name:${normalizeKey(row.siteName)}`;
}

function getRowStatus(row: NormalizedImportRow): "valid" | "warning" | "invalid" {
  if (row.issues.length) return "invalid";
  if (row.warnings.length) return "warning";
  return "valid";
}

function serializeNormalizedRow(row: NormalizedImportRow): Record<string, unknown> {
  return {
    ...row,
    rawData: row.rawData,
  };
}

const CUSTOMER_STATUS_KEYS = new Set(["draft", "pending", "active", "inactive", "onhold", "hold", "completed", "complete", "archived"]);

function mapCustomerStatus(
  status: string,
): "draft" | "pending" | "active" | "inactive" | "on_hold" | "completed" | "archived" {
  const normalized = statusKey(status);
  if (normalized === "draft") return "draft";
  if (normalized === "pending") return "pending";
  if (normalized === "inactive") return "inactive";
  if (normalized === "onhold" || normalized === "hold") return "on_hold";
  if (normalized === "completed" || normalized === "complete") return "completed";
  if (normalized === "archived") return "archived";
  return "active";
}

function emptyToNull<T extends Record<string, unknown>>(value: T) {
  return Object.keys(value).length ? value : null;
}

function applyBillingCompletionSync(row: NormalizedImportRow, userId: string) {
  const giMeasurements = emptyToNull(row.giMeasurements) as Record<string, unknown> | null;
  const billingCompletion = row.billingCompletion as Record<string, unknown>;

  let giMeasurementsResult = giMeasurements;
  let progressMilestones: Record<string, unknown> | null = null;

  if (billingCompletion.giBillDone === true) {
    giMeasurementsResult = {
      ...(giMeasurements ?? {}),
      completion: { completedAt: new Date().toISOString(), completedBy: userId },
    };
  }

  if (billingCompletion.gcBillDone === true) {
    progressMilestones = {
      gc: { completedAt: new Date().toISOString(), completedBy: userId },
    };
  }

  return { giMeasurements: giMeasurementsResult, progressMilestones };
}

/** The stages as the sheet names them; a sheet with dates only gets them from the dates, as in the app. */
function importPipeStages(record: NormalizedLmcPipeRecord) {
  const typed = {
    layingStatus: mapPipeStatus(record.layingStatus),
    testingStatus: mapPipeStatus(record.testingStatus),
    purgingStatus: mapPipeStatus(record.purgingStatus),
  };
  if (record.layingStatus || record.testingStatus || record.purgingStatus) return typed;
  const day = (value: string | undefined) => (parseDate(value) ? value : null);
  try {
    return pipeStages({ pipeSize: record.pipeSize, layingDate: day(record.layingDate), testingDate: day(record.testingDate), purgingDate: day(record.purgingDate) });
  } catch {
    // e.g. a testing date without a laying date: kept, for someone to complete in the app.
    return typed;
  }
}

function buildPipeRecordValues(
  customerId: string,
  pipeRecords: NormalizedLmcPipeRecord[],
  userId: string,
) {
  const validPipeRecords = pipeRecords.filter((record) =>
    Object.entries(record).some(([key, value]) => key !== "pipeSize" && normalizeText(value)),
  );

  return validPipeRecords.map((record) => ({
      customerId,
      pipeSize: record.pipeSize,
      lengthMetres: record.lengthMetres || null,
      layingDate: parseDate(record.layingDate),
      testingDate: parseDate(record.testingDate),
      purgingDate: parseDate(record.purgingDate),
      ...importPipeStages(record),
      jointFittingDetails: record.jointFittingDetails || null,
      remarks: record.remarks || null,
      updatedBy: userId,
  }));
}

const PIPE_STATUS_KEYS = new Set([
  "notstarted", "inprogress", "layingcompleted", "layingdone", "completed", "testingpending", "testingcompleted",
  "testingdone", "passed", "purgingcompleted", "purgingdone", "notrequired", "na", "onhold", "hold",
]);

function mapPipeStatus(status?: string): DbPipeStatus {
  const normalized = statusKey(status);
  if (normalized === "inprogress") return "in_progress";
  if (normalized === "layingcompleted" || normalized === "layingdone" || normalized === "completed") {
    return "laying_completed";
  }
  if (normalized === "testingpending") return "testing_pending";
  if (normalized === "testingcompleted" || normalized === "testingdone" || normalized === "passed") {
    return "testing_completed";
  }
  if (normalized === "purgingcompleted" || normalized === "purgingdone") return "purging_completed";
  if (normalized === "notrequired" || normalized === "na") return "not_required";
  if (normalized === "onhold" || normalized === "hold") return "on_hold";
  return "not_started";
}

function parseDate(value?: string) {
  if (!value) return null;
  // Day-first (05-11-2026 = 5 Nov) before JavaScript's own parser, which reads it as 11 May.
  const dayFirst = value.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  const direct = dayFirst ? new Date(Number.NaN) : new Date(value);
  if (!Number.isNaN(direct.getTime())) return direct;

  const match = value.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (!match) return null;

  const [, day, month, rawYear] = match;
  const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  return Number.isNaN(date.getTime()) ? null : date;
}
