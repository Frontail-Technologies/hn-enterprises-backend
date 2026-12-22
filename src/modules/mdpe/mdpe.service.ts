import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@db";
import { hddShots, mdpeLines, projects, users, type HddRod, type HddShotParams, type HddShotPlan, type HddShotSheet, type HddShotLaying, type MdpeLineGraph, type MdpePipeSize } from "@db/schema";
import { assertProjectAccess } from "@modules/projects/project-access.service";
import { auditService } from "@services";
import type { AuthTokenPayload } from "@types";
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
    .filter((rod) => Number.isFinite(rod.depth))
    .map((rod, index) => ({ no: Number.isFinite(rod.no) && rod.no > 0 ? rod.no : index + 1, distance: rod.distance, angle: rod.angle.trim(), depth: rod.depth }));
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
    crossAtMetres: plan.crossAtMetres != null && Number.isFinite(plan.crossAtMetres) && plan.crossAtMetres > 0 ? plan.crossAtMetres : undefined,
  };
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

/** Station marks that show on the network map (and count on the client's marker sheet). */
const MAP_MARKS = new Set(["valve", "stoneMarker", "poleMarker", "chamber600", "chamber1000"]);

export const mdpeService = {
  async listLines(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const lines = await getDb().select().from(mdpeLines).where(eq(mdpeLines.projectId, projectId)).orderBy(desc(mdpeLines.createdAt));
    const shots = await getDb()
      .select({ id: hddShots.id, lineId: hddShots.lineId, shotNo: hddShots.shotNo, pipeSize: hddShots.pipeSize, rods: hddShots.rods, rodLengthMetres: hddShots.rodLengthMetres, entryLat: hddShots.entryLat, entryLng: hddShots.entryLng, exitLat: hddShots.exitLat, exitLng: hddShots.exitLng, plan: hddShots.plan })
      .from(hddShots)
      .where(eq(hddShots.projectId, projectId));
    return lines.map((line) => {
      const own = shots.filter((shot) => shot.lineId === line.id);
      const drilled = own.reduce((acc, shot) => acc + shot.rods.length * Number(shot.rodLengthMetres), 0);
      // For the network map: each shot's entry / exit pit GPS (when typed), its length and the marks of
      // its AS GRAPH stations (valves, markers, chambers) with their distance from the entry pit.
      const pits = own
        .map((shot) => ({
          shotId: shot.id,
          shotNo: shot.shotNo,
          pipeSize: shot.pipeSize,
          entry: gps(shot.entryLat, shot.entryLng),
          exit: gps(shot.exitLat, shot.exitLng),
          lengthMetres: Math.round(shot.rods.length * Number(shot.rodLengthMetres) * 100) / 100,
          marks: ((shot.plan as { stations?: { mark?: string; markSize?: string; atMetres?: number }[] } | null)?.stations ?? [])
            .filter((station) => station.mark && MAP_MARKS.has(station.mark))
            .map((station) => ({ mark: station.mark as string, size: station.markSize?.trim() ?? "", atMetres: Number(station.atMetres) || 0 })),
        }))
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
    const [line] = await getDb().update(mdpeLines).set({ ...values, updatedAt: new Date() }).where(eq(mdpeLines.id, id)).returning();
    return line;
  },

  async deleteLine(id: string, viewer: AuthTokenPayload) {
    const line = await lineOrThrow(id, viewer);
    await getDb().transaction(async (tx) => {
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
    const [shot] = await getDb()
      .update(hddShots)
      .set({ ...shotValues(input), updatedBy: viewer.id, updatedByName: await viewerName(viewer.id), updatedAt: new Date() })
      .where(and(eq(hddShots.id, id)))
      .returning();
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Updated HDD Shot", recordId: id, projectId: existing.projectId, description: `Updated HDD shot ${shot.shotNo}` });
    return shot;
  },

  async deleteShot(id: string, viewer: AuthTokenPayload) {
    const shot = await shotOrThrow(id, viewer);
    await getDb().transaction(async (tx) => {
      await snapshotRecords(tx, "hdd_shot", [id], viewer.id);
      await tx.delete(hddShots).where(eq(hddShots.id, id));
    });
    await auditService.log({ userId: viewer.id, module: "Projects", action: "Deleted HDD Shot", recordId: id, projectId: shot.projectId, description: `Deleted HDD shot ${shot.shotNo}` });
    return { id };
  },
};
