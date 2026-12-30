import { importedValue } from "./customer-metres";
import { and, eq, inArray } from "drizzle-orm";
import { t, type Static } from "elysia";
import { getDb } from "@db";
import { customers } from "@db/schema";
import { normalizeKey } from "@modules/master-import/master-import.mapper";
import { auditService } from "@services";
import type { AuthTokenPayload } from "@types";

/**
 * Project → GI & Laying → Import: the client's INDIVIDUAL SUMMARY SHEET (summary of laying & GI) or
 * our template, one row per customer found by TR / BP no. A blank cell leaves the customer's value
 * as it is; a filled one replaces it. Dry run first (what would change), then the import.
 */
const text = t.Optional(t.String({ maxLength: 500 }));
export const giImportBodySchema = t.Object({
  dryRun: t.Optional(t.Boolean()),
  rows: t.Array(
    t.Object({
      row: t.Number(),
      bpNo: t.String({ maxLength: 100 }),
      reportNo: text,
      meterNo: text,
      installationDate: text,
      commissioningDate: text,
      giHalf: text,
      giThreeQuarter: text,
      giOne: text,
      isolationHalf: text,
      isolationThreeQuarter: text,
      isolationOne: text,
      applianceHalf: text,
      reg6to100: text,
      reg6to21: text,
      reg100to21: text,
      warningPlate: text,
    }),
    { maxItems: 5000 },
  ),
});
export type GiImportBody = Static<typeof giImportBodySchema>;
type GiImportRow = GiImportBody["rows"][number];

export type GiImportResult = {
  row: number;
  bpNo: string;
  status: "update" | "no_changes" | "not_found" | "other_project" | "locked" | "duplicate";
  customerId?: string;
  customerName?: string;
  changes: string[];
};

/** Row field → key in the customer's JSON and its label. */
const GI_FIELDS: [keyof GiImportRow, string, string][] = [
  ["giHalf", "totalGiPipeHalfInch", 'GI pipe 1/2"'],
  ["giThreeQuarter", "giPipeThreeQuarterInch", 'GI pipe 3/4"'],
  ["giOne", "giPipeOneInch", 'GI pipe 1"'],
];
const VALVE_FIELDS: [keyof GiImportRow, string, string][] = [
  ["isolationHalf", "isolationValveHalfInch", 'Isolation valve 1/2"'],
  ["isolationThreeQuarter", "isolationValveThreeQuarterInch", 'Isolation valve 3/4"'],
  ["isolationOne", "isolationValveOneInch", 'Isolation valve 1"'],
  ["applianceHalf", "applianceValveHalfInch", 'Appliance valve 1/2"'],
  ["reg6to100", "regulator6BarTo100Mbar", "Regulator 6bar-100mbar"],
  ["reg6to21", "regulator6BarTo21Mbar", "Regulator 6bar-21mbar"],
  ["reg100to21", "regulator100MbarTo21Mbar", "Regulator 100mbar-21mbar"],
  ["warningPlate", "warningPlate", "Warning plate"],
];
const METER_FIELDS: [keyof GiImportRow, string, string][] = [
  ["meterNo", "meterNo", "Meter no."],
  ["installationDate", "installationDate", "Installation date"],
  ["commissioningDate", "commissioningDate", "Commissioning date"],
];

const clean = (value: unknown) => String(value ?? "").trim();
const sameNumber = (a: unknown, b: unknown) => {
  const x = Number(clean(a));
  const y = Number(clean(b));
  return clean(a) === clean(b) || (clean(a) !== "" && clean(b) !== "" && Number.isFinite(x) && x === y);
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Writes the filled cells into one JSON object; returns the labels that changed. */
function merge(target: Record<string, unknown>, row: GiImportRow, fields: [keyof GiImportRow, string, string][], changes: string[]) {
  let changed = false;
  for (const [from, to, label] of fields) {
    const value = importedValue(to, clean(row[from]));
    if (!value || sameNumber(value, target[to])) continue;
    target[to] = value;
    changed = true;
    changes.push(label);
  }
  return changed;
}

export async function importGiData(projectId: string, body: GiImportBody, currentUser: AuthTokenPayload) {
  const db = getDb();
  const keys = [...new Set(body.rows.map((row) => normalizeKey(row.bpNo)).filter(Boolean))];
  const found = keys.length ? await db.select().from(customers).where(inArray(customers.normalizedTrBpNumber, keys)) : [];
  const byKey = new Map(found.map((customer) => [customer.normalizedTrBpNumber, customer]));
  const seen = new Set<string>();
  const results: GiImportResult[] = [];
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
    if (clean(row.reportNo) && clean(row.reportNo) !== clean(customer.giReportNumber)) {
      patch.giReportNumber = clean(row.reportNo);
      changes.push("GI report no.");
    }
    const gi = { ...((customer.giMeasurements ?? {}) as Record<string, unknown>) };
    if (merge(gi, row, GI_FIELDS, changes)) patch.giMeasurements = gi as typeof customer.giMeasurements;
    const valves = { ...((customer.valvesRegulators ?? {}) as Record<string, unknown>) };
    if (merge(valves, row, VALVE_FIELDS, changes)) patch.valvesRegulators = valves as typeof customer.valvesRegulators;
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

    if (!changes.length) {
      results.push({ ...base, ...who, status: "no_changes" });
      continue;
    }
    results.push({ ...base, ...who, status: "update", changes });
    if (body.dryRun) continue;
    await db
      .update(customers)
      .set({ ...patch, updatedBy: currentUser.id, updatedAt: new Date() })
      .where(and(eq(customers.id, customer.id), eq(customers.projectId, projectId)));
    applied += 1;
  }

  if (!body.dryRun && applied) {
    await auditService.log({
      userId: currentUser.id,
      module: "Customers",
      action: "Imported GI Data",
      recordId: projectId,
      description: `Imported GI data for ${applied} customer${applied === 1 ? "" : "s"}`,
      projectId,
    });
  }
  return { applied, rows: results };
}
