import type { AuthTokenPayload } from "@types";
import type { SetContext } from "@modules/auth/auth.helpers";
import { errorMessage, ok, paginated, statusFromError } from "@utils";
import { accessibleProjectIds } from "@modules/projects/project-access.service";
import { billsService } from "./bills.service";
import type {
  BillListQuery,
  BillType,
  CreateBillBody,
  CreateBillPaymentBody,
  UpdateBillBody,
  UpdateBillPaymentBody,
} from "./bills.types";

export const billsController = {
  async list({ query, currentUser, set }: { query: BillListQuery; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      const { rows, pagination } = await billsService.list(query, await accessibleProjectIds(currentUser));
      return paginated(rows, pagination);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list bills") };
    }
  },

  async summary({ query, currentUser, set }: { query: BillListQuery; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      return ok(await billsService.summary(query, await accessibleProjectIds(currentUser)));
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to load billing summary") };
    }
  },

  async get({ params, query, set }: { params: { id: string }; query: { billingType?: BillType }; set: SetContext }) {
    try {
      const bill = await billsService.get(params.id, query.billingType ?? "standard");
      return ok(bill);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to fetch bill") };
    }
  },

  async create({
    body,
    currentUser,
    set,
  }: {
    body: CreateBillBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const bill = await billsService.create(body, currentUser.id);
      set.status = 201;
      return ok(bill, "Bill created");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to create bill") };
    }
  },

  async update({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string };
    body: UpdateBillBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const bill = await billsService.update(params.id, body, currentUser.id);
      return ok(bill, "Bill updated");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to update bill") };
    }
  },

  async listPayments({ params, set }: { params: { id: string }; set: SetContext }) {
    try {
      const payments = await billsService.listPayments(params.id);
      return ok(payments);
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to list bill payments") };
    }
  },

  async createPayment({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string };
    body: CreateBillPaymentBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const payment = await billsService.createPayment(params.id, body, currentUser.id);
      set.status = 201;
      return ok(payment, "Payment recorded");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to record payment") };
    }
  },

  async updatePaymentStatus({
    params,
    body,
    currentUser,
    set,
  }: {
    params: { id: string; paymentId: string };
    body: UpdateBillPaymentBody;
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      const payment = await billsService.updatePayment(params.id, params.paymentId, body, currentUser.id);
      return ok(payment, "Payment updated");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to update the payment") };
    }
  },

  async deletePayment({
    params,
    currentUser,
    set,
  }: {
    params: { id: string; paymentId: string };
    currentUser: AuthTokenPayload | null;
    set: SetContext;
  }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      await billsService.deletePayment(params.id, params.paymentId, currentUser.id);
      return ok(null, "Payment deleted");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to delete the payment") };
    }
  },

  async delete({ params, currentUser, set }: { params: { id: string }; currentUser: AuthTokenPayload | null; set: SetContext }) {
    try {
      if (!currentUser) throw new Error("Authentication required");
      await billsService.delete(params.id, currentUser.id);
      return ok(null, "Bill deleted");
    } catch (error) {
      set.status = statusFromError(error);
      return { success: false, message: errorMessage(error, "Unable to delete bill") };
    }
  },
};
