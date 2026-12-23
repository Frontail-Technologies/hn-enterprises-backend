import { and, eq } from "drizzle-orm";
import { getDb } from "@db";
import { bills, projects } from "@db/schema";
import { normalizeDayFirstDate, normalizeKey, readSheetRows } from "@modules/master-import/master-import.mapper";
import { billsService } from "./bills.service";

/**
 * Billing → Import: many bills from one Excel sheet (our template), into the Bill or HN Billing
 * list. Each row is a bill of a project (by name or code); a "Received" amount on the row is entered
 * as a payment against it. Preview first (rows with problems can be fixed on screen), then import.
 */
export type BillType = "standard" | "hn";

export type BillImportRowData = {
  billNumber: string;
  project: string;
  billDate: string;
  dueDate: string;
  amount: string;
  tax: string;
  tdsIncome: string;
  tdsGst: string;
  prs: string;
  bankGuarantee: string;
  holdAmount: string;
  status: string;
  remarks: string;
  received: string;
  receivedDate: string;
  mode: string;
};
type BillImportRow = BillImportRowData & { rowNumber: number };

const STATUSES: Record<string, "draft" | "submitted"> = { draft: "draft", submitted: "submitted", "": "submitted" };

function cell(row: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const found = Object.keys(row).find((name) => normalizeKey(name) === key);
    const value = found ? String(row[found] ?? "").trim() : "";
    if (value) return value;
  }
  return "";
}

function parseDate(value: string): Date | null {
  if (!value) return null;
  // "05-11-2026" is 5 November (day first), not 11 May.
  const parsed = new Date(normalizeDayFirstDate(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
const amountOf = (value: string) => (value ? Number(value.replace(/,/g, "")) : 0);
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

function assertAdmin(role: string) {
  if (!["super_admin", "admin"].includes(role)) throw new Error("Only admin users can import bills");
}

async function projectIndex() {
  const rows = await getDb().select({ id: projects.id, name: projects.name, code: projects.code }).from(projects);
  const byKey = new Map<string, string>();
  for (const project of rows) {
    byKey.set(normalizeKey(project.name), project.id);
    if (project.code) byKey.set(normalizeKey(project.code), project.id);
  }
  return byKey;
}

/** What is wrong with a row (nothing: it can be imported). */
async function check(data: BillImportRowData, billType: BillType, projectsByKey: Map<string, string>): Promise<string | undefined> {
  if (!data.billNumber) return "Bill no. is missing";
  if (!projectsByKey.get(normalizeKey(data.project))) return data.project ? `Project "${data.project}" not found` : "Project is missing";
  const amount = amountOf(data.amount);
  if (!Number.isFinite(amount) || amount <= 0) return "Amount must be a number above 0";
  for (const [label, value] of [
    ["Tax", data.tax],
    ["TDS", data.tdsIncome],
    [billType === "hn" ? "Royalty" : "TDS (GST)", data.tdsGst],
    ["PRS", data.prs],
    ["Bank guarantee", data.bankGuarantee],
    ["Hold amount", data.holdAmount],
    ["Received", data.received],
  ] as const) {
    const number = amountOf(value);
    if (!Number.isFinite(number) || number < 0) return `${label} must be a number (0 or more)`;
  }
  if (data.billDate && !parseDate(data.billDate)) return "Bill date is unreadable (use dd.mm.yyyy)";
  if (data.dueDate && !parseDate(data.dueDate)) return "Due date is unreadable (use dd.mm.yyyy)";
  if (amountOf(data.received) > 0 && !parseDate(data.receivedDate || data.billDate)) return "Received date is missing or unreadable";
  if (!(normalizeKey(data.status) in STATUSES)) return "Status must be Draft or Submitted";
  const [taken] = await getDb()
    .select({ id: bills.id })
    .from(bills)
    .where(and(eq(bills.billType, billType), eq(bills.normalizedBillNumber, normalizeKey(data.billNumber))))
    .limit(1);
  if (taken) return `Bill ${data.billNumber} already exists`;
  return undefined;
}

export const billsImportService = {
  async preview(file: File, billType: BillType, user: { role: string }) {
    assertAdmin(user.role);
    const raw = await readSheetRows(file);
    const projectsByKey = await projectIndex();
    const seen = new Set<string>();
    const validRows: BillImportRow[] = [];
    const invalidRows: (BillImportRow & { error: string })[] = [];
    for (const row of raw) {
      const data: BillImportRow = {
        rowNumber: row.rowNumber,
        billNumber: cell(row.values, "bill no", "bill number", "bill no.", "invoice no"),
        project: cell(row.values, "project", "project name"),
        billDate: cell(row.values, "bill date", "date"),
        dueDate: cell(row.values, "due date"),
        amount: cell(row.values, "amount", "bill amount", "amount excl. gst", "amount excl gst"),
        tax: cell(row.values, "tax", "gst"),
        tdsIncome: cell(row.values, "tds", "tds income", "income tax tds"),
        tdsGst: cell(row.values, "tds (gst)", "tds gst", "gst tds", "royalty"),
        prs: cell(row.values, "prs"),
        bankGuarantee: cell(row.values, "bank guarantee", "bg"),
        holdAmount: cell(row.values, "hold amount", "hold"),
        status: cell(row.values, "status"),
        remarks: cell(row.values, "remarks"),
        received: cell(row.values, "received", "received amount", "paid"),
        receivedDate: cell(row.values, "received date", "payment date"),
        mode: cell(row.values, "mode", "payment mode"),
      };
      if (!Object.entries(data).some(([key, value]) => key !== "rowNumber" && value)) continue;
      let error = await check(data, billType, projectsByKey);
      const key = normalizeKey(data.billNumber);
      if (!error && seen.has(key)) error = `Bill ${data.billNumber} is twice in the file`;
      seen.add(key);
      if (error) invalidRows.push({ ...data, error });
      else validRows.push(data);
    }
    return { fileName: file.name, validRows, invalidRows };
  },

  async validateRow(data: BillImportRowData, billType: BillType, user: { role: string }) {
    assertAdmin(user.role);
    return { error: await check(data, billType, await projectIndex()) };
  },

  async confirm(rows: BillImportRow[], billType: BillType, user: { id: string; role: string }) {
    assertAdmin(user.role);
    const projectsByKey = await projectIndex();
    const failed: { tempId: string; message: string }[] = [];
    let imported = 0;
    for (const row of rows) {
      const tempId = String(row.rowNumber);
      try {
        const error = await check(row, billType, projectsByKey);
        if (error) throw new Error(error);
        const billDate = parseDate(row.billDate);
        const dueDate = parseDate(row.dueDate);
        const bill = await billsService.create(
          {
            projectId: projectsByKey.get(normalizeKey(row.project))!,
            billNumber: row.billNumber.trim(),
            billDate: billDate ? isoDay(billDate) : undefined,
            dueDate: dueDate ? isoDay(dueDate) : undefined,
            totalAmount: amountOf(row.amount),
            tax: amountOf(row.tax),
            tdsIncome: amountOf(row.tdsIncome),
            tdsGst: amountOf(row.tdsGst),
            prs: amountOf(row.prs),
            bankGuarantee: amountOf(row.bankGuarantee),
            holdAmount: amountOf(row.holdAmount),
            status: STATUSES[normalizeKey(row.status)],
            remarks: row.remarks || undefined,
            billingType: billType,
          },
          user.id,
        );
        const received = amountOf(row.received);
        if (received > 0) {
          const date = parseDate(row.receivedDate || row.billDate)!;
          await billsService.createPayment(bill.id, { amount: received, paymentDate: isoDay(date), mode: row.mode || "Bank Transfer", status: "cleared", remarks: "Imported" }, user.id);
        }
        imported += 1;
      } catch (error) {
        failed.push({ tempId, message: error instanceof Error ? error.message : "Unable to import this row" });
      }
    }
    return { imported, insertedCount: imported, failed };
  },
};
