import type {
  customerDocumentStatusEnum,
  customerStatusEnum,
  lmcPipeSizeEnum,
  lmcPipeStatusEnum,
} from "@db/schema";

export type CustomerStatus = (typeof customerStatusEnum.enumValues)[number];
export type CustomerDocumentStatus = (typeof customerDocumentStatusEnum.enumValues)[number];
export type LmcPipeSize = (typeof lmcPipeSizeEnum.enumValues)[number];
export type LmcPipeStatus = (typeof lmcPipeStatusEnum.enumValues)[number];

export type CustomerListSortField = "customerName" | "trBpNumber" | "mobileNumber" | "createdAt";

export type CustomerListQuery = {
  page?: number | string;
  limit?: number | string;
  search?: string;
  status?: CustomerStatus;
  projectId?: string;
  siteId?: string;
  statKey?: string;
  /** Furthest work stage (not_started / survey / gi / gc / commissioned / converted / billed). */
  stage?: string;
  city?: string;
  month?: number | string;
  year?: number | string;
  sortBy?: CustomerListSortField;
  sortOrder?: "asc" | "desc";
  /** Comma-separated customer IDs - used by "Export Selected" to fetch full rows for a cross-page selection, bypassing search/filters. */
  ids?: string;
  /** JSON-encoded Record<whitelisted column key, string[]> - server-side Excel column filters. Unsupported keys are ignored. */
  columnFilters?: string;
  /** "true": only customers still on an import-assigned temporary ID (TEMP-...). */
  tempIds?: string;
};

export type CustomerFilterOptionsQuery = {
  column: string;
  search?: string;
  status?: CustomerStatus;
  projectId?: string;
  siteId?: string;
  statKey?: string;
  /** Furthest work stage (not_started / survey / gi / gc / commissioned / converted / billed). */
  stage?: string;
  city?: string;
  month?: number | string;
  year?: number | string;
  columnFilters?: string;
};

export type CustomerJsonSections = {
  survey?: Record<string, unknown>;
  giMeasurements?: Record<string, unknown>;
  valvesRegulators?: Record<string, unknown>;
  fittingsAccessories?: Record<string, unknown>;
  lmcPipelineWork?: Record<string, unknown>;
  mdpeFittings?: Record<string, unknown>;
  commissioningConversion?: Record<string, unknown>;
  billingCompletion?: Record<string, unknown>;
  customFields?: Record<string, unknown>;
};

export type CreateCustomerBody = CustomerJsonSections & {
  projectId: string;
  siteId?: string;
  trBpNumber: string;
  mobileNumber?: string;
  customerName: string;
  fullAddress?: string;
  city?: string;
  connectionType?: string;
  houseType?: string;
  scheme?: string;
  plumberId: string;
  giReportNumber?: string;
  gcReportNumber?: string;
  conversionReportNumber?: string;
  status?: CustomerStatus;
  files?: File[];
};

export type UpdateCustomerBody = Partial<CreateCustomerBody> & CustomerJsonSections & { files?: File[] };

export type UpsertLmcPipeRecordBody = {
  pipeSize: LmcPipeSize;
  lengthMetres?: number | string;
  layingDate?: string;
  testingDate?: string;
  purgingDate?: string;
  layingStatus?: LmcPipeStatus;
  testingStatus?: LmcPipeStatus;
  purgingStatus?: LmcPipeStatus;
  jointFittingDetails?: string;
  remarks?: string;
  evidence?: Record<string, unknown>[];
  files?: File[];
};

export type LmcPipeRecordInput = Omit<UpsertLmcPipeRecordBody, "files">;

export type CreateCustomerWithPipeRecordsBody = CreateCustomerBody & {
  pipeRecords?: UpsertLmcPipeRecordBody[];
};

export type UpdateCustomerWithPipeRecordsBody = UpdateCustomerBody & {
  pipeRecords?: UpsertLmcPipeRecordBody[];
};

export type CreateCustomerNoteBody = {
  note: string;
};

export type CreateCustomerDocumentBody = {
  documentType: string;
  category?: string;
  referenceNumber?: string;
  issueDate?: string;
  expiryDate?: string;
  amount?: number;
  fileUrl?: string;
  fileName?: string;
  mimeType?: string;
  file?: File;
  status?: CustomerDocumentStatus;
  remarks?: string;
};

export type ResolvedCustomerDocumentInput = Omit<CreateCustomerDocumentBody, "file" | "fileUrl" | "fileName"> & {
  fileUrl: string;
  fileName: string;
};
