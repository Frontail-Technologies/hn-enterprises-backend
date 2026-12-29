export type AttendanceExportQuery = {
  month: string;
  year: string;
  projectId?: string;
  /** One supervisor only (the Attendance page's supervisor filter). */
  userId?: string;
};

export type WageExportQuery = {
  month: string;
  year: string;
};

export type CustomerRegisterQuery = {
  projectId?: string;
  siteId?: string;
  status?: string;
  city?: string;
  search?: string;
  statKey?: string;
  stage?: string;
  month?: string;
  year?: string;
  /** JSON of { column: values[] }, as the customers list sends it. */
  columnFilters?: string;
  tempIds?: string;
};

export type InventoryStockExportQuery = {
  projectId?: string;
  source?: "purchase" | "pbg";
  /** The list's search box. */
  search?: string;
  /** "true": archived materials too (the list's "Show archived"). */
  includeArchived?: string;
};

export type InventoryPurchaseExportQuery = {
  projectId?: string;
  /** Same Source filter as the on-screen list. */
  source?: "purchase" | "pbg";
  from?: string;
  to?: string;
};

export type InventoryPbgIssueExportQuery = {
  projectId?: string;
  /** Same Source filter as the on-screen list. */
  source?: "purchase" | "pbg";
  from?: string;
  to?: string;
};

export type InventoryStoreIssueExportQuery = {
  projectId?: string;
  source?: "purchase" | "pbg";
  plumberId?: string;
  from?: string;
  to?: string;
};

export type InventoryConsumptionExportQuery = {
  projectId?: string;
  source?: "purchase" | "pbg";
  plumberId?: string;
  from?: string;
  to?: string;
};

export type InventoryPbgConsumptionExportQuery = {
  projectId?: string;
  /** Same Source filter as the on-screen list. */
  source?: "purchase" | "pbg";
  plumberId?: string;
  materialId?: string;
  from?: string;
  to?: string;
};

export type InventoryTotalIssueExportQuery = {
  projectId?: string;
  source?: "purchase" | "pbg";
  from?: string;
  to?: string;
  search?: string;
};

export type InventoryPlumberBalanceExportQuery = {
  projectId?: string;
  source?: "purchase" | "pbg";
  plumberId?: string;
  materialId?: string;
  search?: string;
};


export type UserRegisterQuery = {
  role?: string;
  status?: string;
  search?: string;
};

export type MasterValuesExportQuery = {
  category: string;
  search?: string;
};

export type HolidaysExportQuery = {
  search?: string;
};
