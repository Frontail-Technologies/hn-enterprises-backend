import { describe, expect, it } from "bun:test";
import { createEmptyNormalizedRow } from "./master-import.mapper";
import { applyValueChecks, type MasterLists } from "./master-import.service";

const masters: MasterLists = new Map([
  ["connection_types", new Map([["domestic", "Domestic"]])],
  ["house_types", new Map()],
  ["schemes", new Map()],
  ["meter_types", new Map([["g4", "G4"]])],
  ["payment_types", new Map([["cash", "Cash"]])],
  ["regulator_pressures", new Map([["21mbar", "21 mbar"]])],
]);

function row() {
  return createEmptyNormalizedRow({ rowNumber: 2, values: {} });
}

describe("import value checks", () => {
  it("fixes case to the master / list value", () => {
    const r = row();
    r.connectionType = "domestic";
    r.commissioningConversion = { meterType: "g4", regulatorPressure: "21MBAR" };
    r.billingCompletion = { paymentMode: "CASH", paymentStatus: "in review" };
    r.survey = { workableStatus: "partially-workable" };
    applyValueChecks(r, masters);
    expect(r.connectionType).toBe("Domestic");
    expect(r.commissioningConversion.meterType).toBe("G4");
    expect(r.commissioningConversion.regulatorPressure).toBe("21 mbar");
    expect(r.billingCompletion.paymentMode).toBe("Cash");
    expect(r.billingCompletion.paymentStatus).toBe("In Review");
    expect(r.survey.workableStatus).toBe("Partially Workable");
    expect(r.warnings).toEqual([]);
  });

  it("warns on values outside the list instead of guessing", () => {
    const r = row();
    r.connectionType = "Domestc";
    r.houseType = "Flat"; // no house types in Masters: not checked
    r.customerStatus = "Complted";
    r.billingCompletion = { jmrDone: "maybe", paymentStatus: "Paid" };
    r.lmcPipeRecords = [{ pipeSize: "20_mm", layingStatus: "Laying Completed", testingStatus: "tested ok" }];
    applyValueChecks(r, masters);
    expect(r.warnings).toEqual([
      'Connection Type "Domestc" is not in Masters - saved as typed',
      'Payment Status "Paid" is not one of: Pending, In Review, Approved, Rejected, Completed - saved as typed',
      'JMR Done "maybe" is not Yes / No - left empty',
      'Customer Status "Complted" not recognised - saved as Active',
      '20 mm Testing Status "tested ok" not recognised - saved as Not Started',
    ]);
    expect(r.billingCompletion.jmrDone).toBeUndefined();
  });

  it("accepts On Hold / In Progress with spaces", () => {
    const r = row();
    r.customerStatus = "On Hold";
    r.lmcPipeRecords = [{ pipeSize: "32_mm", layingStatus: "In Progress", purgingStatus: "Not Required" }];
    applyValueChecks(r, masters);
    expect(r.warnings).toEqual([]);
  });
});
