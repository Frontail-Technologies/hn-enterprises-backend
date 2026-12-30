import { importedValue } from "./customer-metres";
import { and, eq, inArray } from "drizzle-orm";
import { t, type Static } from "elysia";
import { getDb } from "@db";
import { customerLmcPipeRecords, customers } from "@db/schema";
import { normalizeKey } from "@modules/master-import/master-import.mapper";
import { auditService } from "@services";
import type { AuthTokenPayload } from "@types";
import { pipeStages } from "./lmc-pipe-stages";

/**
 * Project → Import GC data: the client's "GC & Laying details" sheet (or our template), one row per
 * customer found by TR / BP no. A blank cell leaves the customer's value as it is; a filled one
 * replaces it. Dry run first (what would change), then the import.
 */
const text = t.Optional(t.String({ maxLength: 500 }));
export const gcImportBodySchema = t.Object({
  dryRun: t.Optional(t.Boolean()),
  rows: t.Array(
    t.Object({
      row: t.Number(),
      bpNo: t.String({ maxLength: 100 }),
      reportNo: text,
      meterNo: text,
      mobile: text,
      installationDate: text,
      testingDate: text,
      commissioningDate: text,
      roadName: text,
      mainPipeSize: text,
      houseSide: text,
      underGc: text,
      aboveGc: text,
      pipe32: text,
      pipe63: text,
      pipe90: text,
      pipe125: text,
      tfHalfInch: text,
      tfOneInch: text,
      pcc: text,
      rcc: text,
      paver: text,
      malwa: text,
      hardRock: text,
    }),
    { maxItems: 5000 },
  ),
});
export type GcImportBody = Static<typeof gcImportBodySchema>;
type GcImportRow = GcImportBody["rows"][number];

export type GcImportResult = {
  row: number;
  bpNo: string;
  status: "update" | "no_changes" | "not_found" | "other_project" | "locked" | "duplicate";
  customerId?: string;
  customerName?: string;
  changes: string[];
};

/** lmc_pipeline_work keys and their labels. */
const LMC_FIELDS: [keyof GcImportRow, string, string][] = [
  ["roadName", "gcRoadName", "Road / lane"],
  ["mainPipeSize", "gcMainPipeSize", "Main pipe size"],
  ["houseSide", "gcHouseSide", "House side"],
  ["underGc", "fourMetresUnderGc", "4 MTR under GC"],
  ["aboveGc", "fourMetresAboveGc", "4 MTR above GC"],
  ["tfHalfInch", "tfHalfInch", 'TF 1/2"'],
  ["tfOneInch", "tfOneInch", 'TF 1"'],
  ["pcc", "pcc", "PCC"],
  ["rcc", "rccNalaCrossing", "RCC / nala crossing"],
  ["paver", "paverBlocks", "Paver blocks"],
  ["malwa", "malua", "Malwa"],
  ["hardRock", "hardRock", "Hard rock"],
];
const METER_FIELDS: [keyof GcImportRow, string, string][] = [
  ["meterNo", "meterNo", "Meter no."],
  ["installationDate", "installationDate", "Installation date"],
  ["commissioningDate", "commissioningDate", "Commissioning date"],
];
const PIPES: [keyof GcImportRow, "32_mm" | "63_mm" | "90_mm" | "125_mm"][] = [
  ["pipe32", "32_mm"],
  ["pipe63", "63_mm"],
  ["pipe90", "90_mm"],
  ["pipe125", "125_mm"],
];

const clean = (value: unknown) => String(value ?? "").trim();
const sameNumber = (a: unknown, b: unknown) => {
  const x = Number(clean(a));
  const y = Number(clean(b));
  return clean(a) === clean(b) || (clean(a) !== "" && clean(b) !== "" && Number.isFinite(x) && x === y);
};
const isoDay = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : "");
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function importGcData(projectId: string, body: GcImportBody, currentUser: AuthTokenPayload) {
  const db = getDb();
  const keys = [...new Set(body.rows.map((row) => normalizeKey(row.bpNo)).filter(Boolean))];
  const found = keys.length ? await db.select().from(customers).where(inArray(customers.normalizedTrBpNumber, keys)) : [];
  const byKey = new Map(found.map((customer) => [customer.normalizedTrBpNumber, customer]));
  const pipes = found.length
    ? await db
        .select()
        .from(customerLmcPipeRecords)
        .where(inArray(customerLmcPipeRecords.customerId, found.map((customer) => customer.id)))
    : [];
  const seen = new Set<string>();
  const results: GcImportResult[] = [];
  let applied = 0;

  for (const row of body.rows) {
    const key = normalizeKey(row.bpNo);
    const customer = key ? byKey.get(key) : undefined;
    const base = { row: row.row, bpNo: clean(row.bpNo), changes: [] as string[] };
    if (!customer) {
      results.push({ ...base, status: "not_found" });
      continue;
    }
    const who = { customerId: customer.id, customerName: customer.customerName };
    if (customer.projectId !== projectId) {
      results.push({ ...base, ...who, status: "other_project" });
      continue;
    }
    if (seen.has(customer.id)) {
      results.push({ ...base, ...who, status: "duplicate" });
      continue;
    }
    seen.add(customer.id);
    if (customer.lockedAt) {
      results.push({ ...base, ...who, status: "locked" });
      continue;
    }

    const changes: string[] = [];
    const patch: Partial<typeof customers.$inferInsert> = {};
    if (clean(row.reportNo) && clean(row.reportNo) !== clean(customer.gcReportNumber)) {
      patch.gcReportNumber = clean(row.reportNo);
      changes.push("GC report no.");
    }
    if (clean(row.mobile) && !clean(customer.mobileNumber)) {
      patch.mobileNumber = clean(row.mobile);
      changes.push("Mobile no.");
    }
    const lmc = { ...((customer.lmcPipelineWork ?? {}) as Record<string, unknown>) };
    let lmcChanged = false;
    for (const [from, to, label] of LMC_FIELDS) {
      const value = importedValue(to, clean(row[from]));
      if (value && !sameNumber(value, lmc[to])) {
        lmc[to] = value;
        lmcChanged = true;
        changes.push(label);
      }
    }
    if (lmcChanged) patch.lmcPipelineWork = lmc as typeof customer.lmcPipelineWork;
    const meter = { ...((customer.commissioningConversion ?? {}) as Record<string, unknown>) };
    let meterChanged = false;
    for (const [from, to, label] of METER_FIELDS) {
      const value = clean(row[from]);
      const current = from === "meterNo" ? clean(meter[to]) : clean(meter[to]).slice(0, 10);
      if (value && (from === "meterNo" || DATE.test(value)) && value !== current) {
        meter[to] = value;
        meterChanged = true;
        changes.push(label);
      }
    }
    if (meterChanged) patch.commissioningConversion = meter as typeof customer.commissioningConversion;

    // GC pipeline: 32 / 63 / 90 / 125 mm lengths; the testing / purging date goes on every size laid.
    const testing = DATE.test(clean(row.testingDate)) ? clean(row.testingDate) : "";
    const own = pipes.filter((record) => record.customerId === customer.id);
    const pipeWrites: { size: (typeof PIPES)[number][1]; length: string | null; date: string }[] = [];
    for (const [from, size] of PIPES) {
      const record = own.find((item) => item.pipeSize === size);
      const length = clean(row[from]);
      const hasLength = length !== "" && Number(length) > 0;
      const currentLength = record?.lengthMetres ?? null;
      if (!hasLength && !(testing && currentLength && Number(currentLength) > 0)) continue;
      const nextLength = hasLength ? length : currentLength;
      const date = testing || isoDay(record?.testingDate ?? record?.purgingDate ?? record?.layingDate);
      const lengthChanged = hasLength && !sameNumber(length, currentLength);
      const dateChanged = Boolean(testing) && (testing !== isoDay(record?.testingDate) || testing !== isoDay(record?.purgingDate) || testing !== isoDay(record?.layingDate));
      if (!lengthChanged && !dateChanged) continue;
      pipeWrites.push({ size, length: nextLength, date });
      changes.push(`${size.replace("_mm", "")} mm${lengthChanged ? ` ${length} m` : " date"}`);
    }

    if (!changes.length) {
      results.push({ ...base, ...who, status: "no_changes" });
      continue;
    }
    results.push({ ...base, ...who, status: "update", changes });
    if (body.dryRun) continue;

    await db.transaction(async (tx) => {
      if (Object.keys(patch).length) {
        await tx
          .update(customers)
          .set({ ...patch, updatedBy: currentUser.id, updatedAt: new Date() })
          .where(and(eq(customers.id, customer.id), eq(customers.projectId, projectId)));
      }
      for (const write of pipeWrites) {
        const dated = write.date ? new Date(write.date) : null;
        const stages = pipeStages({ pipeSize: write.size, layingDate: write.date || null, testingDate: write.date || null, purgingDate: write.date || null });
        const values = {
          customerId: customer.id,
          pipeSize: write.size,
          lengthMetres: write.length,
          layingDate: dated,
          testingDate: dated,
          purgingDate: dated,
          ...stages,
          updatedBy: currentUser.id,
          updatedAt: new Date(),
        };
        await tx
          .insert(customerLmcPipeRecords)
          .values(values)
          .onConflictDoUpdate({ target: [customerLmcPipeRecords.customerId, customerLmcPipeRecords.pipeSize], set: values });
      }
    });
    applied += 1;
  }

  if (!body.dryRun && applied) {
    await auditService.log({
      userId: currentUser.id,
      module: "Customers",
      action: "Imported GC Data",
      recordId: projectId,
      description: `Imported GC data for ${applied} customer${applied === 1 ? "" : "s"}`,
      projectId,
    });
  }
  return { applied, rows: results };
}
