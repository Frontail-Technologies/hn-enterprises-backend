import { giHalfMetres, giTotalMismatch } from "../customers/customer-gi-total";
import { and, asc, desc, eq, inArray, lt, max, ne } from "drizzle-orm";
import { getDb } from "@db";
import {
  appSettings,
  billPayments,
  bills,
  clientRaBills,
  clientSorItems,
  customerLmcPipeRecords,
  customers,
  hddShots,
  mdpeLines,
  projectMarkers,
  projects,
  projectSivs,
  type MarkerCounts,
  type RaBillOverrides,
  type SorBreakup,
} from "@db/schema";
import { normalizeKey } from "@modules/master-import/master-import.mapper";
import { assertProjectAccess } from "@modules/projects/project-access.service";
import { auditService } from "@services";
import { R2_PUBLIC_URL } from "@constants";
import { BILL_STATUS_SQL, NET_PAYABLE_SQL, PENDING_SQL } from "@modules/bills/bills.service";
import { billedShots, shotIdsOf } from "./billed-shots";
import { inventorySivs, withInventorySivs } from "./inventory-sivs";
import type { AuthTokenPayload } from "@types";

const COMPANY_KEY = "company";

export type MarkerInput = {
  date?: string;
  location: string;
  kind?: string;
  size?: string | null;
  lineId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  counts?: MarkerCounts;
  pcc?: number | null;
  remarks?: string;
};
export type SivInput = { date?: string; sivNo: string; quantities?: Record<string, number>; remarks?: string };
export type SorItemInput = {
  code: string;
  title: string;
  description?: string;
  unit?: string;
  sorQty?: number | null;
  roQty?: number | null;
  rate?: number | null;
  breakups?: SorBreakup[];
};
export type RaBillInput = {
  sequence?: number;
  raNo: string;
  periodFrom: string;
  periodTo: string;
  invoiceNo?: string;
  invoiceDate?: string;
  overrides?: RaBillOverrides;
};
export type CompanyDetails = { name?: string; address?: string; pan?: string; gstin?: string; signatory?: string };

const blank = (value: string | undefined) => (value === undefined ? undefined : value.trim() || null);

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
type BillTotalsInput = { totalExclGst: number; gst: number; totalInclGst: number; netPayable: number; incomeTaxTds?: number; gstTds?: number; retention?: number };
type OpeningBillInput = RaBillInput & { sequence: number; snapshot: Record<string, unknown>; totals: BillTotalsInput };

const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

/**
 * The bill's row in Payments (bills, type client): amount excl. GST + GST, less what the client deducts
 * (income tax TDS, GST TDS, retention as "hold"), so its pending amount is the bill's net payable.
 */
async function writeLedger(
  tx: Tx,
  bill: { projectId: string; raNo: string; invoiceNo?: string | null; invoiceDate?: string | null; periodFrom: string; periodTo: string; ledgerBillId?: string | null },
  totals: BillTotalsInput,
  viewer: AuthTokenPayload,
) {
  const billNumber = bill.invoiceNo?.trim() || bill.raNo;
  const ledger = {
    projectId: bill.projectId,
    billNumber,
    normalizedBillNumber: normalizeKey(billNumber),
    billType: "client" as const,
    billDate: bill.invoiceDate ? new Date(bill.invoiceDate) : new Date(),
    totalAmount: money(totals.totalExclGst),
    tax: money(totals.gst),
    tdsIncome: money(Math.max(0, totals.incomeTaxTds ?? 0)),
    tdsGst: money(Math.max(0, totals.gstTds ?? 0)),
    holdAmount: money(Math.max(0, totals.retention ?? 0)),
    status: "submitted" as const,
    remarks: `${bill.raNo} (${bill.periodFrom} to ${bill.periodTo})`,
    updatedBy: viewer.id,
    updatedAt: new Date(),
  };
  // The ledger row this bill made before, else one of the project with the same bill no. (an earlier import of it).
  const [existing] = bill.ledgerBillId
    ? await tx.select({ id: bills.id }).from(bills).where(eq(bills.id, bill.ledgerBillId)).limit(1)
    : await tx.select({ id: bills.id }).from(bills).where(and(eq(bills.billType, "client"), eq(bills.projectId, bill.projectId), eq(bills.normalizedBillNumber, ledger.normalizedBillNumber))).limit(1);
  if (existing) {
    await tx.update(bills).set(ledger).where(eq(bills.id, existing.id));
    return existing.id;
  }
  const [created] = await tx.insert(bills).values({ ...ledger, createdBy: viewer.id }).returning({ id: bills.id });
  return created?.id ?? null;
}

/** Replaces the project's schedule of rates. */
async function writeSor(tx: Tx, projectId: string, items: SorItemInput[]) {
  await tx.delete(clientSorItems).where(eq(clientSorItems.projectId, projectId));
  if (items.length)
    await tx.insert(clientSorItems).values(
      items.map((item, index) => ({
        projectId,
        sortOrder: index,
        code: item.code.trim(),
        title: item.title.trim(),
        description: blank(item.description) ?? null,
        unit: blank(item.unit) ?? null,
        sorQty: num(item.sorQty) ?? null,
        roQty: num(item.roQty) ?? null,
        rate: num(item.rate) ?? null,
        breakups: item.breakups ?? [],
      })),
    );
}

/**
 * The last Excel bill as a submitted bill (its cumulative figures are the next bill's "previous"). An
 * earlier import of the same number is replaced; a bill made in the app with that number is kept.
 */
async function writeOpeningBill(tx: Tx, projectId: string, input: OpeningBillInput, viewer: AuthTokenPayload) {
  const [taken] = await tx.select({ id: clientRaBills.id, status: clientRaBills.status, snapshot: clientRaBills.snapshot, ledgerBillId: clientRaBills.ledgerBillId }).from(clientRaBills).where(and(eq(clientRaBills.projectId, projectId), eq(clientRaBills.sequence, input.sequence))).limit(1);
  if (taken && !(taken.snapshot as { imported?: boolean } | null)?.imported) throw new Error(`RA bill no. ${input.sequence} already exists in the app (${taken.status}); delete it first or import a later bill`);
  if (taken) await assertUnlocked({ ledgerBillId: taken.ledgerBillId, raNo: input.raNo }, tx);
  const values = {
    projectId,
    sequence: input.sequence,
    raNo: input.raNo.trim(),
    periodFrom: input.periodFrom,
    periodTo: input.periodTo,
    invoiceNo: blank(input.invoiceNo) ?? null,
    invoiceDate: blank(input.invoiceDate) ?? null,
    status: "submitted" as const,
    snapshot: input.snapshot,
    totalExclGst: money(input.totals.totalExclGst),
    gst: money(input.totals.gst),
    totalInclGst: money(input.totals.totalInclGst),
    netPayable: money(input.totals.netPayable),
    submittedAt: new Date(),
    updatedAt: new Date(),
  };
  // Its row in Payments, so what the client pays against it can be entered there.
  const ledgerBillId = await writeLedger(tx, { projectId, raNo: values.raNo, invoiceNo: values.invoiceNo, invoiceDate: values.invoiceDate, periodFrom: values.periodFrom, periodTo: values.periodTo, ledgerBillId: taken?.ledgerBillId }, input.totals, viewer);
  const [row] = taken
    ? await tx.update(clientRaBills).set({ ...values, ledgerBillId }).where(eq(clientRaBills.id, taken.id)).returning()
    : await tx.insert(clientRaBills).values({ ...values, ledgerBillId, createdBy: viewer.id }).returning();
  return row;
}
const num = (value: number | null | undefined) => (value === undefined ? undefined : value === null ? null : String(value));
/** Only whole numbers above 0 are kept in counts / quantities. */
const positive = (record: Record<string, number> | undefined) =>
  record === undefined ? undefined : Object.fromEntries(Object.entries(record).filter(([, value]) => Number.isFinite(value) && value > 0));

async function owned<T extends { projectId: string }>(row: T | undefined, viewer: AuthTokenPayload, what: string) {
  if (!row) throw new Error(`${what} not found`);
  await assertProjectAccess(viewer, row.projectId);
  return row;
}

async function billOrThrow(id: string, viewer: AuthTokenPayload) {
  const [bill] = await getDb().select().from(clientRaBills).where(eq(clientRaBills.id, id)).limit(1);
  return owned(bill, viewer, "RA bill");
}

function assertDraft(bill: { status: string }) {
  if (bill.status !== "draft") throw new Error("This RA bill is submitted. Reopen it to change it.");
}

/** A submitted RA bill is locked through its Payments row (Lock on the bill): then nothing about it can change. */
async function assertUnlocked(bill: { ledgerBillId: string | null; raNo: string }, tx: Pick<ReturnType<typeof getDb>, "select"> = getDb()) {
  if (!bill.ledgerBillId) return;
  const [ledger] = await tx.select({ lockedAt: bills.lockedAt, lockedByName: bills.lockedByName }).from(bills).where(eq(bills.id, bill.ledgerBillId)).limit(1);
  if (ledger?.lockedAt) throw new Error(`${bill.raNo} is locked${ledger.lockedByName ? ` by ${ledger.lockedByName}` : ""}. Unlock it to change it.`);
}

export const clientBillingService = {
  // ---- Company details (contractor) on every bill ----
  async company(): Promise<CompanyDetails> {
    const [row] = await getDb().select().from(appSettings).where(eq(appSettings.key, COMPANY_KEY)).limit(1);
    return (row?.value as CompanyDetails | undefined) ?? {};
  },
  async saveCompany(input: CompanyDetails, viewer: AuthTokenPayload) {
    const value = Object.fromEntries(Object.entries(input).map(([key, item]) => [key, (item ?? "").trim()]));
    await getDb()
      .insert(appSettings)
      .values({ key: COMPANY_KEY, value, updatedBy: viewer.id })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: viewer.id, updatedAt: new Date() } });
    return value as CompanyDetails;
  },

  // ---- GI & Laying (INDIVIDUAL SUMMARY SHEET): one row per customer whose GI is measured ----
  async giSummary(projectId: string, viewer: AuthTokenPayload, from?: string, to?: string) {
    await assertProjectAccess(viewer, projectId);
    const rows = await getDb()
      .select({
        id: customers.id,
        reportNo: customers.giReportNumber,
        trNo: customers.trBpNumber,
        name: customers.customerName,
        locality: customers.fullAddress,
        gi: customers.giMeasurements,
        valves: customers.valvesRegulators,
        meter: customers.commissioningConversion,
      })
      .from(customers)
      .where(eq(customers.projectId, projectId))
      .orderBy(asc(customers.giReportNumber), asc(customers.customerName));
    const num = (value: unknown) => {
      if (value === true || value === "true" || value === "Yes" || value === "yes") return 1;
      const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    return rows
      .map((row) => {
        const gi = (row.gi ?? {}) as Record<string, unknown>;
        const valves = (row.valves ?? {}) as Record<string, unknown>;
        const meter = (row.meter ?? {}) as Record<string, unknown>;
        return {
          id: row.id,
          reportNo: row.reportNo ?? "",
          trNo: row.trNo,
          name: row.name,
          locality: row.locality ?? "",
          meterNo: text(meter.meterNo),
          installationDate: text(meter.installationDate).slice(0, 10),
          commissioningDate: text(meter.commissioningDate).slice(0, 10),
          giHalf: giHalfMetres(gi),
          giExpected: giTotalMismatch(gi),
          giThreeQuarter: Math.round(num(gi.giPipeThreeQuarterInch) * 100) / 100,
          giOne: Math.round(num(gi.giPipeOneInch) * 100) / 100,
          isolationHalf: num(valves.isolationValveHalfInch),
          isolationThreeQuarter: num(valves.isolationValveThreeQuarterInch),
          isolationOne: num(valves.isolationValveOneInch),
          applianceHalf: num(valves.applianceValveHalfInch),
          reg6to100: num(valves.regulator6BarTo100Mbar),
          reg6to21: num(valves.regulator6BarTo21Mbar),
          reg100to21: num(valves.regulator100MbarTo21Mbar),
          warningPlate: num(valves.warningPlate),
        };
      })
      .filter((row) => row.giHalf > 0 || row.giThreeQuarter > 0 || row.giOne > 0)
      .filter((row) => (!from || (row.installationDate && row.installationDate >= from)) && (!to || (row.installationDate && row.installationDate <= to)));
  },

  // ---- GC & Laying details: one row per customer whose 20 mm service is laid ----
  async gcSummary(projectId: string, viewer: AuthTokenPayload, from?: string, to?: string) {
    await assertProjectAccess(viewer, projectId);
    const db = getDb();
    const rows = await db
      .select({
        id: customers.id,
        reportNo: customers.gcReportNumber,
        trNo: customers.trBpNumber,
        name: customers.customerName,
        locality: customers.fullAddress,
        lmc: customers.lmcPipelineWork,
        meter: customers.commissioningConversion,
      })
      .from(customers)
      .where(eq(customers.projectId, projectId));
    const pipes = await db
      .select({ customerId: customerLmcPipeRecords.customerId, size: customerLmcPipeRecords.pipeSize, length: customerLmcPipeRecords.lengthMetres, testing: customerLmcPipeRecords.testingDate, purging: customerLmcPipeRecords.purgingDate, laying: customerLmcPipeRecords.layingDate })
      .from(customerLmcPipeRecords)
      .innerJoin(customers, eq(customers.id, customerLmcPipeRecords.customerId))
      .where(eq(customers.projectId, projectId));
    const byCustomer = new Map<string, typeof pipes>();
    for (const pipe of pipes) byCustomer.set(pipe.customerId, [...(byCustomer.get(pipe.customerId) ?? []), pipe]);
    const num = (value: unknown) => {
      // Older sheet imports kept a quantity of 1 as true (and 0 as false).
      if (value === true || value === "true") return 1;
      const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
      return Number.isFinite(parsed) ? parsed : 0;
    };
    /** A typed number, or null when the field is blank (the sheet's formula fills it). */
    const typed = (value: unknown) => (String(value ?? "").trim() === "" ? null : num(value));
    const day = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : "");
    const round = (value: number) => Math.round(value * 100) / 100;
    return rows
      .map((row) => {
        const lmc = (row.lmc ?? {}) as Record<string, unknown>;
        const meter = (row.meter ?? {}) as Record<string, unknown>;
        const records = byCustomer.get(row.id) ?? [];
        const length = (size: string) => round(records.filter((record) => record.size === size).reduce((sum, record) => sum + num(record.length), 0));
        const dates = (pick: (record: (typeof records)[number]) => Date | string | null) => records.map((record) => day(pick(record))).filter(Boolean).sort();
        return {
          id: row.id,
          reportNo: row.reportNo ?? "",
          trNo: row.trNo,
          name: row.name,
          locality: row.locality ?? "",
          installationDate: String(meter.installationDate ?? "").slice(0, 10) || (dates((record) => record.laying)[0] ?? ""),
          testingDate: dates((record) => record.purging ?? record.testing).at(-1) ?? "",
          underGc: round(num(lmc.fourMetresUnderGc)),
          aboveGc: round(num(lmc.fourMetresAboveGc)),
          pipe32: length("32_mm"),
          tf: round(num(lmc.tfHalfInch) + num(lmc.tfOneInch)),
          pcc: typed(lmc.pcc),
          rcc: typed(lmc.rccNalaCrossing),
          paver: typed(lmc.paverBlocks),
          hardRock: typed(lmc.hardRock),
        };
      })
      .filter((row) => row.underGc > 0 || row.aboveGc > 0)
      .filter((row) => (!from || (row.installationDate && row.installationDate >= from)) && (!to || (row.installationDate && row.installationDate <= to)));
  },

  // ---- MDPE laying / commissioning sheets: the project's HDD shots with their line and laying row ----
  async mdpeLaying(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const shots = await getDb()
      .select({
        id: hddShots.id,
        lineId: hddShots.lineId,
        lineName: mdpeLines.name,
        lineArea: mdpeLines.area,
        linePipeSize: mdpeLines.pipeSize,
        shotNo: hddShots.shotNo,
        date: hddShots.date,
        pipeSize: hddShots.pipeSize,
        rodLengthMetres: hddShots.rodLengthMetres,
        rods: hddShots.rods,
        params: hddShots.params,
        plan: hddShots.plan,
        laying: hddShots.laying,
        entryLat: hddShots.entryLat,
        entryLng: hddShots.entryLng,
      })
      .from(hddShots)
      .innerJoin(mdpeLines, eq(mdpeLines.id, hddShots.lineId))
      .where(eq(hddShots.projectId, projectId))
      .orderBy(asc(hddShots.date), asc(hddShots.shotNo));
    // Only what the sheet needs from the plan: the fittings marked along the shot.
    return shots.map(({ plan, ...shot }) => {
      const stations = ((plan as { stations?: { mark?: string; markSize?: string }[] } | null)?.stations ?? []).filter((station) => station.mark);
      return {
        ...shot,
        fittingMarks: stations.map((station) => station.mark as string),
        // Marks with their size (a valve marked "63" on a 90 mm shot is a 63 mm valve).
        marks: stations.map((station) => ({ mark: station.mark as string, size: station.markSize?.trim() ?? "" })),
      };
    });
  },

  // ---- Markers ----
  /**
   * The project's bill template (the client's Excel saved at import), read here so the browser can
   * load it (the file host sends no CORS headers). Only files on our own storage are read.
   */
  async billTemplate(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const [project] = await getDb().select({ contract: projects.contract }).from(projects).where(eq(projects.id, projectId)).limit(1);
    const url = (project?.contract as { billTemplate?: { url?: string } } | null)?.billTemplate?.url;
    if (!url) throw new Error("Bill template not found");
    const base = R2_PUBLIC_URL?.replace(/\/$/, "");
    if (!base || !url.startsWith(`${base}/`)) throw new Error("The bill template is not on the app's file storage");
    const response = await fetch(url);
    if (!response.ok) throw new Error("Couldn't read the bill template");
    return new Uint8Array(await response.arrayBuffer());
  },
  async listMarkers(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    return getDb().select().from(projectMarkers).where(eq(projectMarkers.projectId, projectId)).orderBy(asc(projectMarkers.date), asc(projectMarkers.createdAt));
  },
  async createMarker(projectId: string, input: MarkerInput, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const [row] = await getDb()
      .insert(projectMarkers)
      .values({
        projectId,
        date: blank(input.date) ?? null,
        location: input.location.trim(),
        kind: input.kind ?? "marker",
        size: input.size?.trim() || null,
        lineId: input.lineId ?? null,
        latitude: num(input.latitude) ?? null,
        longitude: num(input.longitude) ?? null,
        counts: positive(input.counts) ?? {},
        pcc: num(input.pcc) ?? null,
        remarks: blank(input.remarks) ?? null,
        createdBy: viewer.id,
      })
      .returning();
    return row;
  },
  async updateMarker(id: string, input: Partial<MarkerInput>, viewer: AuthTokenPayload) {
    const [current] = await getDb().select().from(projectMarkers).where(eq(projectMarkers.id, id)).limit(1);
    await owned(current, viewer, "Marker");
    const [row] = await getDb()
      .update(projectMarkers)
      .set({
        ...(input.date !== undefined ? { date: blank(input.date) } : {}),
        ...(input.location !== undefined ? { location: input.location.trim() } : {}),
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        ...(input.size !== undefined ? { size: input.size?.trim() || null } : {}),
        ...(input.lineId !== undefined ? { lineId: input.lineId } : {}),
        ...(input.latitude !== undefined ? { latitude: num(input.latitude) } : {}),
        ...(input.longitude !== undefined ? { longitude: num(input.longitude) } : {}),
        ...(input.counts !== undefined ? { counts: positive(input.counts) } : {}),
        ...(input.pcc !== undefined ? { pcc: num(input.pcc) } : {}),
        ...(input.remarks !== undefined ? { remarks: blank(input.remarks) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(projectMarkers.id, id))
      .returning();
    return row;
  },
  async deleteMarker(id: string, viewer: AuthTokenPayload) {
    const [current] = await getDb().select().from(projectMarkers).where(eq(projectMarkers.id, id)).limit(1);
    await owned(current, viewer, "Marker");
    await getDb().delete(projectMarkers).where(eq(projectMarkers.id, id));
    return { id };
  },

  // ---- SIVs ----
  async listSivs(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const [typed, inventory] = await Promise.all([
      getDb().select().from(projectSivs).where(eq(projectSivs.projectId, projectId)).orderBy(asc(projectSivs.date), asc(projectSivs.createdAt)),
      inventorySivs(projectId),
    ]);
    return withInventorySivs(typed, inventory);
  },
  async createSiv(projectId: string, input: SivInput, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const [row] = await getDb()
      .insert(projectSivs)
      .values({ projectId, date: blank(input.date) ?? null, sivNo: input.sivNo.trim(), quantities: positive(input.quantities) ?? {}, remarks: blank(input.remarks) ?? null, createdBy: viewer.id })
      .returning();
    return row;
  },
  async updateSiv(id: string, input: Partial<SivInput>, viewer: AuthTokenPayload) {
    const [current] = await getDb().select().from(projectSivs).where(eq(projectSivs.id, id)).limit(1);
    await owned(current, viewer, "SIV");
    const [row] = await getDb()
      .update(projectSivs)
      .set({
        ...(input.date !== undefined ? { date: blank(input.date) } : {}),
        ...(input.sivNo !== undefined ? { sivNo: input.sivNo.trim() } : {}),
        ...(input.quantities !== undefined ? { quantities: positive(input.quantities) } : {}),
        ...(input.remarks !== undefined ? { remarks: blank(input.remarks) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(projectSivs.id, id))
      .returning();
    return row;
  },
  async deleteSiv(id: string, viewer: AuthTokenPayload) {
    const [current] = await getDb().select().from(projectSivs).where(eq(projectSivs.id, id)).limit(1);
    await owned(current, viewer, "SIV");
    await getDb().delete(projectSivs).where(eq(projectSivs.id, id));
    return { id };
  },

  // ---- Schedule of rates ----
  async sor(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    return getDb().select().from(clientSorItems).where(eq(clientSorItems.projectId, projectId)).orderBy(asc(clientSorItems.sortOrder));
  },
  /** Replaces the whole schedule (the editor's save, or an import of the last Excel bill). */
  async saveSor(projectId: string, items: SorItemInput[], viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    await getDb().transaction((tx) => writeSor(tx, projectId, items));
    await auditService.log({ userId: viewer.id, module: "Client Billing", action: "Saved SOR", recordId: projectId, projectId, description: `Schedule of rates saved (${items.length} items)` });
    return this.sor(projectId, viewer);
  },

  /**
   * Import of the last Excel bill: its schedule of rates and the bill itself as the opening bill, in
   * one transaction (nothing is replaced when the bill can't be saved, e.g. its number is taken).
   */
  async importBill(projectId: string, input: { items: SorItemInput[]; sivs?: SivInput[]; opening: OpeningBillInput }, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    let sivsAdded = 0;
    const row = await getDb().transaction(async (tx) => {
      await writeSor(tx, projectId, input.items);
      // The client's SIV rows: added unless the same voucher (no, date, quantities) is there already.
      if (input.sivs?.length) {
        const existing = await tx.select({ sivNo: projectSivs.sivNo, date: projectSivs.date, quantities: projectSivs.quantities }).from(projectSivs).where(eq(projectSivs.projectId, projectId));
        const seen = new Set(existing.map((siv) => `${siv.sivNo.trim()}|${siv.date ?? ""}|${JSON.stringify(siv.quantities ?? {})}`));
        const fresh = input.sivs.filter((siv) => {
          const key = `${siv.sivNo.trim()}|${blank(siv.date) ?? ""}|${JSON.stringify(positive(siv.quantities) ?? {})}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        if (fresh.length) await tx.insert(projectSivs).values(fresh.map((siv) => ({ projectId, date: blank(siv.date) ?? null, sivNo: siv.sivNo.trim(), quantities: positive(siv.quantities) ?? {}, remarks: blank(siv.remarks) ?? null, createdBy: viewer.id })));
        sivsAdded = fresh.length;
      }
      return writeOpeningBill(tx, projectId, input.opening, viewer);
    });
    await auditService.log({ userId: viewer.id, module: "Client Billing", action: "Imported Excel bill", recordId: row?.id, projectId, description: `Schedule of rates (${input.items.length} items), ${sivsAdded} SIVs and opening bill ${input.opening.raNo} imported from Excel` });
    return row;
  },

  // ---- RA bills ----
  async listBills(projectId: string, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    // Each bill with its Payments figures (received, still to receive, status), so payments are kept on the RA bill.
    const rows = await getDb()
      .select({
        bill: clientRaBills,
        received: bills.paidAmount,
        netReceivable: NET_PAYABLE_SQL,
        pending: PENDING_SQL,
        paymentStatus: BILL_STATUS_SQL,
        ledgerLocked: bills.lockedAt,
        ledgerLockedBy: bills.lockedByName,
      })
      .from(clientRaBills)
      .leftJoin(bills, eq(bills.id, clientRaBills.ledgerBillId))
      .where(eq(clientRaBills.projectId, projectId))
      .orderBy(desc(clientRaBills.sequence));
    return rows.map(({ bill, received, netReceivable, pending, paymentStatus, ledgerLocked, ledgerLockedBy }) => ({
      ...bill,
      payment: bill.ledgerBillId
        ? { received: Number(received ?? 0), netReceivable: Number(netReceivable ?? 0), pending: Number(pending ?? 0), status: paymentStatus, locked: Boolean(ledgerLocked), lockedByName: ledgerLockedBy ?? "" }
        : null,
    }));
  },
  async createBill(projectId: string, input: RaBillInput, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const [{ last } = { last: 0 }] = await getDb().select({ last: max(clientRaBills.sequence) }).from(clientRaBills).where(eq(clientRaBills.projectId, projectId));
    const sequence = input.sequence ?? (last ?? 0) + 1;
    const [row] = await getDb()
      .insert(clientRaBills)
      .values({
        projectId,
        sequence,
        raNo: input.raNo.trim(),
        periodFrom: input.periodFrom,
        periodTo: input.periodTo,
        invoiceNo: blank(input.invoiceNo) ?? null,
        invoiceDate: blank(input.invoiceDate) ?? null,
        overrides: input.overrides ?? {},
        createdBy: viewer.id,
      })
      .returning();
    await auditService.log({ userId: viewer.id, module: "Client Billing", action: "Created RA bill", recordId: row?.id, projectId, description: `RA bill ${input.raNo}` });
    return row;
  },
  async updateBill(id: string, input: Partial<RaBillInput>, viewer: AuthTokenPayload) {
    const bill = await billOrThrow(id, viewer);
    if (bill.status === "draft") {
      const [row] = await getDb()
        .update(clientRaBills)
        .set({
          ...(input.sequence !== undefined ? { sequence: input.sequence } : {}),
          ...(input.raNo !== undefined ? { raNo: input.raNo.trim() } : {}),
          ...(input.periodFrom !== undefined ? { periodFrom: input.periodFrom } : {}),
          ...(input.periodTo !== undefined ? { periodTo: input.periodTo } : {}),
          ...(input.invoiceNo !== undefined ? { invoiceNo: blank(input.invoiceNo) } : {}),
          ...(input.invoiceDate !== undefined ? { invoiceDate: blank(input.invoiceDate) } : {}),
          ...(input.overrides !== undefined ? { overrides: input.overrides } : {}),
          updatedAt: new Date(),
        })
        .where(eq(clientRaBills.id, id))
        .returning();
      return row;
    }
    // A submitted / imported bill: only its details (no., period, invoice) can be corrected - not its figures -
    // unless it is locked. Its Payments row and its frozen sheets get the new details too.
    if (input.overrides !== undefined || input.sequence !== undefined) throw new Error("This RA bill is submitted. Reopen it to change its figures.");
    await assertUnlocked(bill);
    const next = {
      raNo: input.raNo !== undefined ? input.raNo.trim() : bill.raNo,
      periodFrom: input.periodFrom ?? bill.periodFrom,
      periodTo: input.periodTo ?? bill.periodTo,
      invoiceNo: input.invoiceNo !== undefined ? (blank(input.invoiceNo) ?? null) : bill.invoiceNo,
      invoiceDate: input.invoiceDate !== undefined ? (blank(input.invoiceDate) ?? null) : bill.invoiceDate,
    };
    if (!next.raNo) throw new Error("RA bill no. is required");
    const dotted = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join(".") : "");
    const snapshot = { ...((bill.snapshot ?? {}) as Record<string, unknown>) };
    const view = snapshot.view as { header?: Record<string, unknown> } | undefined;
    if (view?.header)
      snapshot.view = {
        ...view,
        header: { ...view.header, raNo: next.raNo, invoiceNo: next.invoiceNo ?? "", invoiceDate: dotted(next.invoiceDate), periodText: `${dotted(next.periodFrom)} TO ${dotted(next.periodTo)}` },
      };
    return getDb().transaction(async (tx) => {
      if (bill.ledgerBillId) {
        const billNumber = next.invoiceNo?.trim() || next.raNo;
        const [clash] = await tx
          .select({ id: bills.id })
          .from(bills)
          .where(and(eq(bills.billType, "client"), eq(bills.projectId, bill.projectId), eq(bills.normalizedBillNumber, normalizeKey(billNumber))))
          .limit(1);
        if (clash && clash.id !== bill.ledgerBillId) throw new Error(`Client bill ${billNumber} already exists`);
        await tx
          .update(bills)
          .set({
            billNumber,
            normalizedBillNumber: normalizeKey(billNumber),
            billDate: next.invoiceDate ? new Date(next.invoiceDate) : undefined,
            remarks: `${next.raNo} (${next.periodFrom} to ${next.periodTo})`,
            updatedBy: viewer.id,
            updatedAt: new Date(),
          })
          .where(eq(bills.id, bill.ledgerBillId));
      }
      const [row] = await tx
        .update(clientRaBills)
        .set({ ...next, snapshot, updatedAt: new Date() })
        .where(eq(clientRaBills.id, id))
        .returning();
      await auditService.log({ userId: viewer.id, module: "Client Billing", action: "Edited RA bill", recordId: id, projectId: bill.projectId, description: `RA bill ${next.raNo}: details corrected` });
      return row;
    });
  },
  async deleteBill(id: string, viewer: AuthTokenPayload) {
    const bill = await billOrThrow(id, viewer);
    await assertUnlocked(bill);
    // An imported opening bill can go (import again); a submitted app bill must be reopened first.
    if (!(bill.snapshot as { imported?: boolean } | null)?.imported) assertDraft(bill);
    await getDb().transaction(async (tx) => {
      // A reopened bill already has its ledger row: it goes too, unless payments were entered on it.
      if (bill.ledgerBillId) {
        const [payment] = await tx.select({ id: billPayments.id }).from(billPayments).where(eq(billPayments.billId, bill.ledgerBillId)).limit(1);
        if (payment) throw new Error("Payments are entered on this bill in Client Billing; delete them first");
      }
      await tx.delete(clientRaBills).where(eq(clientRaBills.id, id));
      if (bill.ledgerBillId) await tx.delete(bills).where(eq(bills.id, bill.ledgerBillId));
    });
    return { id };
  },

  /**
   * Everything a bill is worked out from: the bill, its project (contract), company, schedule of rates,
   * the previous submitted bill (its frozen lines = this bill's "previous"), the project's HDD shots
   * (with their line and laying row), markers and SIVs. The tabs are built from these in the browser.
   */
  async billData(id: string, viewer: AuthTokenPayload) {
    const bill = await billOrThrow(id, viewer);
    const db = getDb();
    const [project] = await db.select().from(projects).where(eq(projects.id, bill.projectId)).limit(1);
    const [previous] = await db
      .select()
      .from(clientRaBills)
      .where(and(eq(clientRaBills.projectId, bill.projectId), eq(clientRaBills.status, "submitted"), lt(clientRaBills.sequence, bill.sequence)))
      .orderBy(desc(clientRaBills.sequence))
      .limit(1);
    const shots = await db
      .select({
        id: hddShots.id,
        lineId: hddShots.lineId,
        lineName: mdpeLines.name,
        lineLocation: mdpeLines.location,
        lineArea: mdpeLines.area,
        linePipeSize: mdpeLines.pipeSize,
        shotNo: hddShots.shotNo,
        date: hddShots.date,
        pipeSize: hddShots.pipeSize,
        rodLengthMetres: hddShots.rodLengthMetres,
        rods: hddShots.rods,
        params: hddShots.params,
        laying: hddShots.laying,
        plan: hddShots.plan,
        entryLat: hddShots.entryLat,
        entryLng: hddShots.entryLng,
      })
      .from(hddShots)
      .innerJoin(mdpeLines, eq(mdpeLines.id, hddShots.lineId))
      .where(eq(hddShots.projectId, bill.projectId))
      .orderBy(asc(hddShots.date), asc(hddShots.shotNo));
    const [sor, markers, typedSivs, inventory, company] = await Promise.all([
      db.select().from(clientSorItems).where(eq(clientSorItems.projectId, bill.projectId)).orderBy(asc(clientSorItems.sortOrder)),
      db.select().from(projectMarkers).where(eq(projectMarkers.projectId, bill.projectId)).orderBy(asc(projectMarkers.date)),
      db.select().from(projectSivs).where(eq(projectSivs.projectId, bill.projectId)).orderBy(asc(projectSivs.date)),
      inventorySivs(bill.projectId),
      this.company(),
    ]);
    // The shots' station marks (markers, chambers, valves) instead of their whole plan.
    const withMarks = shots.map(({ plan, ...shot }) => ({
      ...shot,
      marks: ((plan as { stations?: { mark?: string; markSize?: string }[] } | null)?.stations ?? []).filter((station) => station.mark).map((station) => ({ mark: station.mark as string, size: station.markSize?.trim() ?? "" })),
    }));
    const sivs = withInventorySivs(typedSivs, inventory);
    // Locked through its Payments row (the bills ledger's lock).
    const [ledger] = bill.ledgerBillId ? await db.select({ lockedAt: bills.lockedAt, lockedByName: bills.lockedByName }).from(bills).where(eq(bills.id, bill.ledgerBillId)).limit(1) : [];
    const lock = { isLocked: Boolean(ledger?.lockedAt), lockedByName: ledger?.lockedByName ?? "" };
    // Shots on another submitted bill: not offered on this one.
    const billed = await billedShots(bill.projectId, shots, bill.id);
    return { bill, project, company, previous: previous ?? null, sor, shots: withMarks, billed, markers, sivs, lock };
  },

  /** Freezes the bill (its tabs and cumulative lines) and puts it in the Client Billing ledger. */
  async submitBill(id: string, input: { snapshot: Record<string, unknown>; totals: BillTotalsInput }, viewer: AuthTokenPayload) {
    const bill = await billOrThrow(id, viewer);
    assertDraft(bill);
    const db = getDb();
    return db.transaction(async (tx) => {
      const billNumber = bill.invoiceNo?.trim() || bill.raNo;
      const [clash] = await tx
        .select({ id: bills.id })
        .from(bills)
        .where(and(eq(bills.billType, "client"), eq(bills.projectId, bill.projectId), eq(bills.normalizedBillNumber, normalizeKey(billNumber)), bill.ledgerBillId ? ne(bills.id, bill.ledgerBillId) : undefined))
        .limit(1);
      if (clash) throw new Error(`Client bill ${billNumber} already exists in Client Billing`);
      // "Upto previous bill" is the last submitted bill's: bills go in order.
      const others = await tx.select({ raNo: clientRaBills.raNo, sequence: clientRaBills.sequence, status: clientRaBills.status }).from(clientRaBills).where(eq(clientRaBills.projectId, bill.projectId));
      const before = others.find((other) => other.sequence < bill.sequence && other.status === "draft");
      if (before) throw new Error(`Submit ${before.raNo} first: this bill carries on from it`);
      const after = others.find((other) => other.sequence > bill.sequence && other.status === "submitted");
      if (after) throw new Error(`${after.raNo} is already submitted after this bill. Reopen it first`);
      // A shot is billed once.
      const chosen = shotIdsOf({ raNo: bill.raNo, overrides: bill.overrides, snapshot: input.snapshot });
      const shots = chosen.length ? await tx.select({ id: hddShots.id, shotNo: hddShots.shotNo, laying: hddShots.laying, projectId: hddShots.projectId }).from(hddShots).where(inArray(hddShots.id, chosen)) : [];
      if (shots.length !== chosen.length || shots.some((shot) => shot.projectId !== bill.projectId)) throw new Error("A chosen shot was deleted or moved to another project. Reload the bill and check its shots");
      const billed = await billedShots(bill.projectId, shots, bill.id, tx);
      const again = shots.find((shot) => billed[shot.id]);
      if (again) throw new Error(`Shot ${again.shotNo}${again.laying?.reportNo ? ` (${again.laying.reportNo})` : ""} is already billed on ${billed[again.id]}`);
      const ledgerBillId = await writeLedger(tx, bill, input.totals, viewer);
      const [row] = await tx
        .update(clientRaBills)
        .set({
          status: "submitted",
          snapshot: input.snapshot,
          // What was ticked, kept with the bill (also when the period's shots were taken as they were).
          overrides: { ...(bill.overrides ?? {}), shotIds: chosen },
          totalExclGst: money(input.totals.totalExclGst),
          gst: money(input.totals.gst),
          totalInclGst: money(input.totals.totalInclGst),
          netPayable: money(input.totals.netPayable),
          ledgerBillId,
          submittedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(clientRaBills.id, id))
        .returning();
      await auditService.log({ userId: viewer.id, module: "Client Billing", action: "Submitted RA bill", recordId: id, projectId: bill.projectId, description: `RA bill ${bill.raNo} submitted (${money(input.totals.totalInclGst)} incl. GST)` });
      return row;
    });
  },

  /** Saves the last Excel bill (imported) as a submitted bill (the opening balances), with its row in Payments. */
  async saveOpeningBill(projectId: string, input: OpeningBillInput, viewer: AuthTokenPayload) {
    await assertProjectAccess(viewer, projectId);
    const row = await getDb().transaction((tx) => writeOpeningBill(tx, projectId, input, viewer));
    await auditService.log({ userId: viewer.id, module: "Client Billing", action: "Imported opening bill", recordId: row?.id, projectId, description: `Opening bill ${input.raNo} imported from Excel` });
    return row;
  },

  /** Opens a submitted bill again (only the latest one, so later bills' "previous" stays right). */
  async reopenBill(id: string, viewer: AuthTokenPayload) {
    const bill = await billOrThrow(id, viewer);
    if (bill.status !== "submitted") throw new Error("This RA bill is not submitted");
    await assertUnlocked(bill);
    if ((bill.snapshot as { imported?: boolean } | null)?.imported) throw new Error("This is the opening bill imported from Excel; import it again to change it");
    const [later] = await getDb()
      .select({ id: clientRaBills.id, raNo: clientRaBills.raNo })
      .from(clientRaBills)
      .where(and(eq(clientRaBills.projectId, bill.projectId), eq(clientRaBills.status, "submitted")))
      .orderBy(desc(clientRaBills.sequence))
      .limit(1);
    if (later && later.id !== bill.id) throw new Error(`Reopen ${later.raNo} first: it is built on this bill`);
    const [row] = await getDb().update(clientRaBills).set({ status: "draft", submittedAt: null, updatedAt: new Date() }).where(eq(clientRaBills.id, id)).returning();
    await auditService.log({ userId: viewer.id, module: "Client Billing", action: "Reopened RA bill", recordId: id, projectId: bill.projectId, description: `RA bill ${bill.raNo} reopened` });
    return row;
  },
};
