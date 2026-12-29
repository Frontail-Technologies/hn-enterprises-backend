import ExcelJS from "exceljs";
import { and, desc, type SQL } from "drizzle-orm";
import { getDb } from "@db";
import { customers, users } from "@db/schema";
import { buildCustomerScopeConditions } from "@modules/customers/customers.service";
import { resolveCustomerColumns } from "@modules/customers/customer-columns.service";
import type { CustomerStatus } from "@modules/customers/customers.types";
import {
  CUSTOMER_COLUMN_GETTERS,
  writeCustomerRegisterSheet,
  type ColumnContext,
  type ColType,
  type CustomerColumnGetter,
  type CustomerExportRow,
} from "./customer-register-columns";
import { buildExportFilename } from "./workbook-helpers";
import type { CustomerRegisterQuery } from "./exports.types";

/** The same filters as the customers list (search, stage, work done, column filters, TEMP IDs), so the register has what the list shows. */
function buildWhere(query: CustomerRegisterQuery, projectIds: string[] | null): SQL | undefined {
  const conditions = buildCustomerScopeConditions({ ...query, status: query.status as CustomerStatus | undefined }, { projectIds });
  return conditions.length ? and(...conditions) : undefined;
}

function customFieldGetter(key: string): CustomerColumnGetter {
  return (row) => {
    const value = row.customFields?.[key];
    return value === null || value === undefined || value === "" ? null : (value as ExcelJS.CellValue);
  };
}

export const customerExportService = {
  async build(query: CustomerRegisterQuery, currentUserId: string | null, projectIds: string[] | null) {
    const db = getDb();
    const where = buildWhere(query, projectIds);

    const [rows, userRows, resolvedColumns] = await Promise.all([
      db.query.customers.findMany({
        where,
        orderBy: (fields, { desc: d }) => [desc(fields.createdAt), d(fields.id)],
        with: { project: true, site: true, lmcPipeRecords: true, documents: true },
      }),
      db.select({ id: users.id, name: users.name }).from(users),
      resolveCustomerColumns(currentUserId),
    ]);

    const userNames = new Map(userRows.map((u) => [u.id, u.name]));
    const ctx: ColumnContext = {
      resolveUser: (id) => (id ? userNames.get(id) ?? id : null),
    };

    const visibleColumns = resolvedColumns
      .filter((column) => column.visible)
      .map((column) => ({
        key: column.key,
        header: column.label,
        type: column.type as ColType,
        get: CUSTOMER_COLUMN_GETTERS[column.key] ?? customFieldGetter(column.key),
      }));

    const valueRows = (rows as CustomerExportRow[]).map((customer, rowIndex) =>
      visibleColumns.map((col) => col.get(customer, rowIndex + 1, ctx)),
    );

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "HN Enterprises";
    const sheet = workbook.addWorksheet("Customer Register", {
      pageSetup: { orientation: "landscape", fitToPage: false },
    });
    writeCustomerRegisterSheet(
      sheet,
      visibleColumns.map((col) => ({ header: col.header, type: col.type })),
      valueRows,
    );

    const projectName = rows[0]?.project?.name ?? undefined;
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = buildExportFilename([
      "Customer-Register",
      query.projectId ? projectName : undefined,
      dateStamp,
    ]);

    return { workbook, filename };
  },
};
