import { t } from "elysia";
import { paymentCategoryEnum, paymentStatusEnum } from "@db/schema";

const paymentCategorySchema = t.Union(paymentCategoryEnum.enumValues.map((value) => t.Literal(value)));
const paymentStatusSchema = t.Union(paymentStatusEnum.enumValues.map((value) => t.Literal(value)));

export const paymentListQuerySchema = t.Object({
  page: t.Optional(t.String()),
  limit: t.Optional(t.String()),
  search: t.Optional(t.String()),
  category: t.Optional(paymentCategorySchema),
  status: t.Optional(t.String()),
  siteId: t.Optional(t.String()),
  plumberId: t.Optional(t.String()),
  projectId: t.Optional(t.String()),
  city: t.Optional(t.String()),
  from: t.Optional(t.String()),
  to: t.Optional(t.String()),
  paidTo: t.Optional(t.String()),
  purpose: t.Optional(t.String()),
  address: t.Optional(t.String()),
  amount: t.Optional(t.String()),
  date: t.Optional(t.String()),
});

export const paymentSummaryQuerySchema = t.Object({
  search: t.Optional(t.String()),
  category: t.Optional(paymentCategorySchema),
  status: t.Optional(t.String()),
  siteId: t.Optional(t.String()),
  plumberId: t.Optional(t.String()),
  projectId: t.Optional(t.String()),
  city: t.Optional(t.String()),
  from: t.Optional(t.String()),
  to: t.Optional(t.String()),
  paidTo: t.Optional(t.String()),
  purpose: t.Optional(t.String()),
  address: t.Optional(t.String()),
  amount: t.Optional(t.String()),
  date: t.Optional(t.String()),
  totalsOnly: t.Optional(t.String()),
});

export const paymentFilterValuesQuerySchema = t.Object({
  column: t.Union(
    ["paidTo", "purpose", "address", "amount", "date", "status", "category"].map((value) => t.Literal(value)),
  ),
});

export const createPaymentBodySchema = t.Object({
  category: paymentCategorySchema,
  plumberId: t.Optional(t.String()),
  paidTo: t.Optional(t.String()),
  address: t.Optional(t.String()),
  // Not used any more (expenses have no customer); still accepted from older apps and ignored.
  customerId: t.Optional(t.String()),
  projectId: t.Optional(t.String()),
  supervisorId: t.Optional(t.String()),
  amount: t.Numeric(),
  paymentDate: t.String({ minLength: 1 }),
  mode: t.String({ minLength: 1 }),
  status: t.Optional(paymentStatusSchema),
  purpose: t.Optional(t.String()),
  remarks: t.Optional(t.String()),
  evidence: t.Optional(t.Array(t.Record(t.String(), t.Unknown()))),
  files: t.Optional(t.Files()),
});

export const updatePaymentBodySchema = t.Partial(createPaymentBodySchema);
