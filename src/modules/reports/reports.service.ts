import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@db";
import { customers, projects, reportBatches, users, type ProjectReportSettings } from "@db/schema";
import { assertProjectAccess } from "@modules/projects/project-access.service";
import { auditService } from "@services";
import type { AuthTokenPayload } from "@types";
import { snapshotRecords } from "@modules/recycle-bin/recycle-bin.service";

const MAX_CUSTOMERS = 2000;

export type ReportBatchInput = {
  projectId: string;
  templateId: string;
  kind: string;
  name: string;
  customerIds: string[];
  inputs?: Record<string, unknown>;
};

/** Text values only, trimmed; empty ones are dropped. */
function cleanTextMap(map: Record<string, string> | undefined) {
  return Object.fromEntries(
    Object.entries(map ?? {})
      .map(([key, value]) => [key.trim(), String(value ?? "").trim()] as const)
      .filter(([key, value]) => key && value),
  );
}

async function projectOrThrow(id: string) {
  const [project] = await getDb().select({ id: projects.id, name: projects.name, reportSettings: projects.reportSettings }).from(projects).where(eq(projects.id, id)).limit(1);
  if (!project) throw new Error("Project not found");
  return project;
}

/** The customers must exist and all belong to the report's project. */
async function checkCustomers(projectId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new Error("Pick at least one customer for the report");
  if (unique.length > MAX_CUSTOMERS) throw new Error(`Too many customers (max ${MAX_CUSTOMERS})`);
  const rows = await getDb().select({ id: customers.id, projectId: customers.projectId }).from(customers).where(inArray(customers.id, unique));
  if (rows.length !== unique.length) throw new Error("Some customers were not found");
  if (rows.some((row) => row.projectId !== projectId)) throw new Error("All customers of a report must be in the same project");
  return unique;
}

async function batchOrThrow(id: string, viewer: AuthTokenPayload) {
  const [batch] = await getDb().select().from(reportBatches).where(eq(reportBatches.id, id)).limit(1);
  if (!batch) throw new Error("Report not found");
  await assertProjectAccess(viewer, batch.projectId);
  return batch;
}

export const reportsService = {
  async getSettings(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const project = await projectOrThrow(projectId);
    return project.reportSettings ?? {};
  },

  async saveSettings(projectId: string, input: ProjectReportSettings, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const project = await projectOrThrow(projectId);
    const settings: ProjectReportSettings = {
      values: cleanTextMap(input.values),
      logos: cleanTextMap(input.logos as Record<string, string>),
      templates: cleanTextMap(input.templates),
    };
    await getDb().update(projects).set({ reportSettings: settings, updatedBy: viewer.id, updatedAt: new Date() }).where(eq(projects.id, projectId));
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Updated Report Settings", recordId: projectId, projectId, description: `Updated the report settings of ${project.name}` });
    return settings;
  },

  async listBatches(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    return getDb().select().from(reportBatches).where(eq(reportBatches.projectId, projectId)).orderBy(desc(reportBatches.createdAt));
  },

  async getBatch(id: string, viewer: AuthTokenPayload) {
    return batchOrThrow(id, viewer);
  },

  async createBatch(input: ReportBatchInput, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, input.projectId);
    await projectOrThrow(input.projectId);
    const customerIds = await checkCustomers(input.projectId, input.customerIds);
    const [creator] = await getDb().select({ name: users.name }).from(users).where(eq(users.id, viewer.id)).limit(1);
    const [batch] = await getDb()
      .insert(reportBatches)
      .values({
        projectId: input.projectId,
        templateId: input.templateId,
        kind: input.kind,
        name: input.name.trim(),
        customerIds,
        inputs: input.inputs ?? {},
        createdBy: viewer.id,
        createdByName: creator?.name ?? null,
      })
      .returning();
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Created Report", recordId: batch.id, projectId: input.projectId, description: `Made "${batch.name}" (${customerIds.length} customers)` });
    return batch;
  },

  async updateBatch(id: string, input: Partial<Omit<ReportBatchInput, "projectId" | "kind">>, viewer: AuthTokenPayload) {
    const batch = await batchOrThrow(id, viewer);
    const customerIds = input.customerIds ? await checkCustomers(batch.projectId, input.customerIds) : undefined;
    const [updated] = await getDb()
      .update(reportBatches)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.templateId !== undefined ? { templateId: input.templateId } : {}),
        ...(customerIds ? { customerIds } : {}),
        ...(input.inputs !== undefined ? { inputs: input.inputs } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(reportBatches.id, id)))
      .returning();
    return updated;
  },

  async deleteBatch(id: string, viewer: AuthTokenPayload) {
    const batch = await batchOrThrow(id, viewer);
    await getDb().transaction(async (tx) => {
      // Kept in the recycle bin so the delete can be undone.
      await snapshotRecords(tx, "report_batch", [id], viewer.id);
      await tx.delete(reportBatches).where(eq(reportBatches.id, id));
    });
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Deleted Report", recordId: id, projectId: batch.projectId, description: `Deleted "${batch.name}"` });
    return { id };
  },
};
