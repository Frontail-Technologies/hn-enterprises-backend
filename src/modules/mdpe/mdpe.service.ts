import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@db";
import { deletedRecords, hddShots, mdpeLines, projectMarkers, projects, users, type HddRod, type HddShotParams, type HddShotPlan, type HddShotSheet, type HddShotLaying, type MdpeLineGraph, type MdpePipeSize } from "@db/schema";
import { assertProjectAccess } from "@modules/projects/project-access.service";
import { auditService } from "@services";
import type { AuthTokenPayload } from "@types";
import { lockingBill } from "@modules/client-billing/billed-shots";
import { snapshotRecords } from "@modules/recycle-bin/recycle-bin.service";

export type LineInput = {
  name: string;
  location?: string;
  area?: string;
  pipeSize?: MdpePipeSize | "";
  totalLengthMetres?: number | null;
  hddLengthMetres?: number | null;
  poNumber?: string;
  poDate?: string;
  status?: string;
  notes?: string;
  graph?: MdpeLineGraph;
};

export type ShotInput = {
  shotNo: string;
  date?: string;
  pipeSize?: MdpePipeSize | "";
  chainageFrom?: string;
  chainageTo?: string;
  entryLat?: number | null;
  entryLng?: number | null;
  exitLat?: number | null;
  exitLng?: number | null;
  rodLengthMetres?: number;
  rods?: HddRod[];
  params?: HddShotParams;
  plan?: HddShotPlan;
  sheet?: HddShotSheet;
  laying?: HddShotLaying;
};

const trimmed = (value: string | undefined) => (value === undefined ? undefined : value.trim() || null);
const numeric = (value: number | null | undefined) => (value === undefined ? undefined : value === null ? null : String(value));
const size = (value: MdpePipeSize | "" | undefined) => (value === undefined ? undefined : value || null);

async function viewerName(id: string) {
  const [row] = await getDb().select({ name: users.name }).from(users).where(eq(users.id, id)).limit(1);
  return row?.name ?? null;
}

/** [lat, lng] when both are numbers (else null). */
function gps(lat: unknown, lng: unknown): [number, number] | null {
  const a = Number(lat);
  const b = Number(lng);
  return lat != null && lng != null && Number.isFinite(a) && Number.isFinite(b) && (a !== 0 || b !== 0) ? [a, b] : null;
}

async function lineOrThrow(id: string, viewer: AuthTokenPayload) {
  const [line] = await getDb().select().from(mdpeLines).where(eq(mdpeLines.id, id)).limit(1);
  if (!line) throw new Error("MDPE line not found");
  await assertProjectAccess(viewer, line.projectId);
  return line;
}

async function shotOrThrow(id: string, viewer: AuthTokenPayload) {
  const [shot] = await getDb().select().from(hddShots).where(eq(hddShots.id, id)).limit(1);
  if (!shot) throw new Error("HDD shot not found");
  await assertProjectAccess(viewer, shot.projectId);
  return shot;
}

/** Rods in order, numbered from 1 when the numbers are missing or jumbled. */
function cleanRods(rods: HddRod[] | undefined) {
  if (!rods) return undefined;
  return rods
    .map((rod, index) => ({
      no: Number.isFinite(rod.no) && rod.no > 0 ? rod.no : index + 1,
      distance: rod.distance,
      angle: (rod.angle ?? "").trim(),
      // A rod with no depth read is kept with its depth blank (null), not dropped and not 0.
      depth: rod.depth != null && Number.isFinite(rod.depth) ? rod.depth : null,
    }));
}

function cleanPlan(plan: HddShotPlan | undefined): HddShotPlan | undefined {
  if (!plan) return undefined;
  return {
    roadName: plan.roadName?.trim() || undefined,
    roadKind: plan.roadKind,
    landmarks: plan.landmarks.map((landmark) => ({ ...landmark, label: landmark.label.trim() })).filter((landmark) => landmark.label),
    bends: plan.bends?.length ? [...plan.bends].sort((a, b) => a.atMetres - b.atMetres) : undefined,
    stations: plan.stations?.length ? [...plan.stations].sort((a, b) => a.atMetres - b.atMetres) : undefined,
    pipeSide: plan.pipeSide === "left" || plan.pipeSide === "right" ? plan.pipeSide : undefined,
    // Shots made after the "shorter offsets" rule carry it; older shots keep the rule they were drawn with.
    pipeSideRule: plan.pipeSideRule === "shorter" ? "shorter" : undefined,
    gpsFromLine: plan.gpsFromLine?.entry || plan.gpsFromLine?.exit ? { ...(plan.gpsFromLine.entry ? { entry: true } : {}), ...(plan.gpsFromLine.exit ? { exit: true } : {}) } : undefined,
    crossAtMetres: plan.crossAtMetres != null && Number.isFinite(plan.crossAtMetres) && plan.crossAtMetres > 0 ? plan.crossAtMetres : undefined,
    // The road from the map (sheet's "Road Layout (Map)" page) and its switch, kept as sent.
    route: plan.route?.points?.length ? plan.route : undefined,
    showRoadPage: plan.showRoadPage === false ? false : undefined,
  };
}

/** The pipe-side rule stays the one the shot was made with, whatever an editor sends back. */
function keptSideRule(input: Partial<ShotInput>, existing: { plan: HddShotPlan | null }) {
  const plan = input.plan !== undefined ? cleanPlan(input.plan) : undefined;
  if (!plan) return {};
  return { plan: { ...plan, pipeSideRule: existing.plan?.pipeSideRule === "shorter" ? ("shorter" as const) : undefined } };
}

/** What a client bill is worked out from: these can't change while the shot is on a submitted RA bill. */
function billedFigures(shot: Pick<typeof hddShots.$inferSelect, "date" | "pipeSize" | "rodLengthMetres" | "rods" | "params" | "laying" | "plan">) {
  const laying = Object.fromEntries(Object.entries(shot.laying ?? {}).filter(([, value]) => value !== undefined && value !== null && value !== "" && value !== 0).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify([
    shot.date?.slice(0, 10) ?? "",
    shot.pipeSize ?? "",
    Number(shot.rodLengthMetres),
    (shot.rods ?? []).map((rod) => rod.distance),
    String(shot.params?.drillingLength ?? "").trim(),
    shot.params?.method === "open_cut",
    laying,
    (shot.plan?.stations ?? []).filter((station) => station.mark).map((station) => `${station.mark}|${station.markSize?.trim() ?? ""}`).sort(),
  ]);
}

function lineValues(input: Partial<LineInput>) {
  return {
    ...(input.name !== undefined ? { name: input.name.trim() } : {}),
    ...(input.location !== undefined ? { location: trimmed(input.location) } : {}),
    ...(input.area !== undefined ? { area: trimmed(input.area) } : {}),
    ...(input.pipeSize !== undefined ? { pipeSize: size(input.pipeSize) } : {}),
    ...(input.totalLengthMetres !== undefined ? { totalLengthMetres: numeric(input.totalLengthMetres) } : {}),
    ...(input.hddLengthMetres !== undefined ? { hddLengthMetres: numeric(input.hddLengthMetres) } : {}),
    ...(input.poNumber !== undefined ? { poNumber: trimmed(input.poNumber) } : {}),
    ...(input.poDate !== undefined ? { poDate: trimmed(input.poDate) } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.notes !== undefined ? { notes: trimmed(input.notes) } : {}),
    ...(input.graph !== undefined ? { graph: { ...input.graph, notes: input.graph.notes?.map((note) => note.trim()).filter(Boolean) } } : {}),
  };
}

function shotValues(input: Partial<ShotInput>) {
  return {
    ...(input.shotNo !== undefined ? { shotNo: input.shotNo.trim() } : {}),
    ...(input.date !== undefined ? { date: trimmed(input.date) } : {}),
    ...(input.pipeSize !== undefined ? { pipeSize: size(input.pipeSize) } : {}),
    ...(input.chainageFrom !== undefined ? { chainageFrom: trimmed(input.chainageFrom) } : {}),
    ...(input.chainageTo !== undefined ? { chainageTo: trimmed(input.chainageTo) } : {}),
    ...(input.entryLat !== undefined ? { entryLat: numeric(input.entryLat) } : {}),
    ...(input.entryLng !== undefined ? { entryLng: numeric(input.entryLng) } : {}),
    ...(input.exitLat !== undefined ? { exitLat: numeric(input.exitLat) } : {}),
    ...(input.exitLng !== undefined ? { exitLng: numeric(input.exitLng) } : {}),
    ...(input.rodLengthMetres !== undefined ? { rodLengthMetres: String(input.rodLengthMetres) } : {}),
    ...(input.rods !== undefined ? { rods: cleanRods(input.rods) } : {}),
    ...(input.params !== undefined ? { params: input.params } : {}),
    ...(input.plan !== undefined ? { plan: cleanPlan(input.plan) } : {}),
    ...(input.sheet !== undefined ? { sheet: input.sheet } : {}),
    ...(input.laying !== undefined ? { laying: input.laying } : {}),
  };
}

export const mdpeService = {
  async listLines(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const lines = await getDb().select().from(mdpeLines).where(eq(mdpeLines.projectId, projectId)).orderBy(desc(mdpeLines.createdAt));
    const shots = await getDb()
      .select({ lineId: hddShots.lineId, shotNo: hddShots.shotNo, rods: hddShots.rods, rodLengthMetres: hddShots.rodLengthMetres, entryLat: hddShots.entryLat, entryLng: hddShots.entryLng, exitLat: hddShots.exitLat, exitLng: hddShots.exitLng })
      .from(hddShots)
      .where(eq(hddShots.projectId, projectId));
    return lines.map((line) => {
      const own = shots.filter((shot) => shot.lineId === line.id);
      const drilled = own.reduce((acc, shot) => acc + shot.rods.length * Number(shot.rodLengthMetres), 0);
      // For the network map: each shot's entry / exit pit GPS (when typed).
      const pits = own
        .map((shot) => ({ shotNo: shot.shotNo, entry: gps(shot.entryLat, shot.entryLng), exit: gps(shot.exitLat, shot.exitLng) }))
        .filter((shot) => shot.entry || shot.exit);
      return { ...line, shotCount: own.length, drilledMetres: Math.round(drilled * 100) / 100, pits };
    });
  },

  async getLine(id: string, viewer: AuthTokenPayload) {
    const line = await lineOrThrow(id, viewer);
    const shots = await getDb().select().from(hddShots).where(eq(hddShots.lineId, id)).orderBy(desc(hddShots.createdAt));
    return { ...line, shots };
  },

  async createLine(projectId: string, input: LineInput, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const [project] = await getDb().select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!project) throw new Error("Project not found");
    const [line] = await getDb()
      .insert(mdpeLines)
      .values({ projectId, name: input.name.trim(), ...lineValues(input), createdBy: viewer.id, createdByName: await viewerName(viewer.id) })
      .returning();
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Created MDPE Line", recordId: line.id, projectId, description: `Added MDPE line "${line.name}" to ${project.name}` });
    return line;
  },

  async updateLine(id: string, input: Partial<LineInput>, viewer: AuthTokenPayload) {
    const existing = await lineOrThrow(id, viewer);
    const values = lineValues(input);
    // The graph is merged: the AS GRAPH page and the network map each send only their own parts.
    if (values.graph) values.graph = { ...(existing.graph ?? {}), ...values.graph };
    // A shot without a size of its own is billed at the line's.
    if (values.pipeSize !== undefined && values.pipeSize !== existing.pipeSize) {
      const shots = await getDb().select({ id: hddShots.id, pipeSize: hddShots.pipeSize }).from(hddShots).where(eq(hddShots.lineId, id));
      const billed = await lockingBill(existing.projectId, shots.filter((shot) => !shot.pipeSize).map((shot) => shot.id));
      if (billed) throw new Error(`Shots of this line are billed at its pipe size on ${billed.raNo}. Reopen that bill to change the size`);
    }
    const [line] = await getDb().update(mdpeLines).set({ ...values, updatedAt: new Date() }).where(eq(mdpeLines.id, id)).returning();
    return line;
  },

  /**
   * Moves a line added under the wrong project, with its shots and the map marks on it. Refused when
   * any of its shots is on a submitted RA bill of the old project: it would be billed again in the new one.
   */
  async moveLine(id: string, projectId: string, viewer: AuthTokenPayload) {
    const line = await lineOrThrow(id, viewer);
    await assertProjectAccess(viewer, projectId);
    if (line.projectId === projectId) throw new Error("The line is already in this project");
    const names = await getDb().select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, [line.projectId, projectId]));
    const nameOf = (project: string) => names.find((row) => row.id === project)?.name;
    const target = nameOf(projectId);
    if (!target) throw new Error("Project not found");

    const moved = await getDb().transaction(async (tx) => {
      const shots = await tx.select({ id: hddShots.id }).from(hddShots).where(eq(hddShots.lineId, id));
      const billed = await lockingBill(line.projectId, shots.map((shot) => shot.id), tx);
      if (billed) throw new Error(`This line is in the submitted RA bill ${billed.raNo}. Reopen that bill first, then move the line`);

      const updatedAt = new Date();
      const [row] = await tx.update(mdpeLines).set({ projectId, updatedAt }).where(eq(mdpeLines.id, id)).returning();
      await tx.update(hddShots).set({ projectId, updatedAt }).where(eq(hddShots.lineId, id));
      await tx.update(projectMarkers).set({ projectId, updatedAt }).where(eq(projectMarkers.lineId, id));
      // Its deleted shots still in the recycle bin come back in the new project too.
      await tx
        .update(deletedRecords)
        .set({ data: sql`jsonb_set(${deletedRecords.data}, '{row,project_id}', to_jsonb(${projectId}::text))` })
        .where(and(eq(deletedRecords.entityType, "hdd_shot"), sql`${deletedRecords.data}->'row'->>'line_id' = ${id}`));
      return row;
    });
    const description = `Moved MDPE line "${line.name}" with its HDD shots from ${nameOf(line.projectId) ?? "another project"} to ${target}`;
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Moved MDPE Line", recordId: id, projectId, description });
    return moved;
  },

  async deleteLine(id: string, viewer: AuthTokenPayload) {
    const line = await lineOrThrow(id, viewer);
    await getDb().transaction(async (tx) => {
      const shots = await tx.select({ id: hddShots.id }).from(hddShots).where(eq(hddShots.lineId, id));
      const billed = await lockingBill(line.projectId, shots.map((shot) => shot.id), tx);
      if (billed) throw new Error(`Shots of this line are on the submitted RA bill ${billed.raNo}. Reopen that bill to delete the line`);
      // Kept (with its shots) in the recycle bin so the delete can be undone.
      await snapshotRecords(tx, "mdpe_line", [id], viewer.id);
      await tx.delete(mdpeLines).where(eq(mdpeLines.id, id));
    });
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Deleted MDPE Line", recordId: id, projectId: line.projectId, description: `Deleted MDPE line "${line.name}" and its HDD shots` });
    return { id };
  },

  async getShot(id: string, viewer: AuthTokenPayload) {
    const shot = await shotOrThrow(id, viewer);
    const [line] = await getDb().select().from(mdpeLines).where(eq(mdpeLines.id, shot.lineId)).limit(1);
    return { ...shot, line };
  },

  async createShot(lineId: string, input: ShotInput, viewer: AuthTokenPayload) {
    const line = await lineOrThrow(lineId, viewer);
    const name = await viewerName(viewer.id);
    const [shot] = await getDb()
      .insert(hddShots)
      .values({
        lineId,
        projectId: line.projectId,
        shotNo: input.shotNo.trim(),
        ...shotValues(input),
        // Every new shot takes the pipe's side by the shorter offsets.
        plan: { ...(cleanPlan(input.plan) ?? { landmarks: [] }), pipeSideRule: "shorter" },
        createdBy: viewer.id,
        createdByName: name,
        updatedBy: viewer.id,
        updatedByName: name,
      })
      .returning();
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Created HDD Shot", recordId: shot.id, projectId: line.projectId, description: `Added HDD shot ${shot.shotNo} on "${line.name}"` });
    return shot;
  },

  async updateShot(id: string, input: Partial<ShotInput>, viewer: AuthTokenPayload) {
    const existing = await shotOrThrow(id, viewer);
    const values = { ...shotValues(input), ...keptSideRule(input, existing) };
    if (billedFigures(existing) !== billedFigures({ ...existing, ...values })) {
      const billed = await lockingBill(existing.projectId, [id]);
      if (billed) throw new Error(`Shot ${existing.shotNo} is on the submitted RA bill ${billed.raNo}: its date, size, lengths and fittings can't change. Reopen that bill first`);
    }
    const [shot] = await getDb()
      .update(hddShots)
      .set({ ...values, updatedBy: viewer.id, updatedByName: await viewerName(viewer.id), updatedAt: new Date() })
      .where(and(eq(hddShots.id, id)))
      .returning();
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Updated HDD Shot", recordId: id, projectId: existing.projectId, description: `Updated HDD shot ${shot.shotNo}` });
    return shot;
  },

  async deleteShot(id: string, viewer: AuthTokenPayload) {
    const shot = await shotOrThrow(id, viewer);
    const billed = await lockingBill(shot.projectId, [id]);
    if (billed) throw new Error(`Shot ${shot.shotNo} is on the submitted RA bill ${billed.raNo}. Reopen that bill to delete it`);
    await getDb().transaction(async (tx) => {
      await snapshotRecords(tx, "hdd_shot", [id], viewer.id);
      await tx.delete(hddShots).where(eq(hddShots.id, id));
    });
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Deleted HDD Shot", recordId: id, projectId: shot.projectId, description: `Deleted HDD shot ${shot.shotNo}` });
    return { id };
  },
};
