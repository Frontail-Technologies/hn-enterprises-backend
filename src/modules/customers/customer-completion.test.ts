import { expect, test } from "bun:test";
import { evaluateCustomerCompletion } from "./customer-completion";

const of = (customer: Parameters<typeof evaluateCustomerCompletion>[0]) => evaluateCustomerCompletion(customer, []);

test("GI, GC and pre-commissioning are done by the dashboard's rule, not only when marked", () => {
  expect(of({ giMeasurements: { totalGiPipeHalfInch: "4.3" } }).giMeasurements).toMatchObject({ status: "DONE", byData: true });
  expect(of({ giMeasurements: { inlet: "2" } }).giMeasurements.status).toBe("IN_PROGRESS");
  expect(of({ giMeasurements: { totalGiPipeHalfInch: "0" } }).giMeasurements.status).toBe("IN_PROGRESS");
  expect(of({ giMeasurements: { completion: { completedAt: "2026-12-30" } } }).giMeasurements).toEqual({ status: "DONE", requiredFields: [], missingRequiredFields: [] });
  expect(of({ billingCompletion: { giBillDone: true, gcBillDone: true } }).giMeasurements.status).toBe("DONE");
  expect(of({ lmcPipelineWork: { fourMetresAboveGc: "3.5" } }).gc).toMatchObject({ status: "DONE", byData: true });
  expect(of({ lmcPipelineWork: { fourMetresUnderGc: "", fourMetresAboveGc: "0" } }).gc.status).toBe("NOT_STARTED");
  expect(of({ commissioningConversion: { meterNo: "1", installationDate: "2026-12-01" } }).preCommissioning.status).toBe("DONE");
  expect(of({ commissioningConversion: { meterNo: "1" } }).preCommissioning.status).toBe("NOT_STARTED");
});
