import { expect, test } from "bun:test";
import { normalizeListSection } from "./customer-fittings";
import { importedValue, twoDecimals } from "./customer-metres";

test("lengths have at most two decimals; anything else stays as typed", () => {
  expect(["11.649999999999999", "11.333", 7.125, "14.50", "12", "", "N/A", "1.2.345", null].map(twoDecimals)).toEqual(["11.65", "11.33", "7.13", "14.50", "12", "", "N/A", "1.2.345", null]);
  expect(normalizeListSection("giMeasurements", { totalGiPipeHalfInch: "11.649999999999999", giTestPressure1: "1.125" })).toEqual({ totalGiPipeHalfInch: "11.65", giTestPressure1: "1.125" });
  expect([importedValue("inlet", "2.3456"), importedValue("meterReading", "2.345")]).toEqual(["2.35", "2.345"]);
});
