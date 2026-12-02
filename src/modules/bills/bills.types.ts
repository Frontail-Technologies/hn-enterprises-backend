import type { BillAttachment, billPaymentStatusEnum, billStatusEnum, billTypeEnum } from "@db/schema";

export type BillStatus = (typeof billStatusEnum.enumValues)[number];
export type BillType = (typeof billTypeEnum.enumValues)[number];
export type PaymentMode = string;
export type BillPaymentStatus = (typeof billPaymentStatusEnum.enumValues)[number];

export type BillListQuery = {
  page?: number | string;
  limit?: number | string;
  search?: string;
  projectId?: string;
  status?: BillStatus;
  billingType?: BillType;
};

export type CreateBillBody = {
  projectId: string;
  billNumber: string;
  billDate?: string;
  dueDate?: string;
  totalAmount: number;
  tax?: number;
  tdsIncome?: number;
  tdsGst?: number;
  prs?: number;
  bankGuarantee?: number;
  holdAmount?: number;
  status?: BillStatus;
  remarks?: string;
  attachments?: BillAttachment[];
  billingType?: BillType;
};

export type UpdateBillBody = Partial<CreateBillBody>;

export type CreateBillPaymentBody = {
  amount: number;
  paymentDate: string;
  mode: PaymentMode;
  referenceNumber?: string;
  status?: BillPaymentStatus;
  remarks?: string;
};

export type UpdateBillPaymentBody = {
  status: BillPaymentStatus;
};
