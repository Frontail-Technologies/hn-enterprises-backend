import { describe, expect, it } from "bun:test";
import { fittingMaterials, fittingQty, normalizeFittingsSection } from "./customer-fittings";

describe("customer fittings list", () => {
  it("reads old fixed fields as stock materials", () => {
    const old = { teeHalfInch: "2", nipple3Inch: "1", nippleThreeQuarterBy3Inch: "1", threeQuarterInchTo3Inch: "2", evidence: [] };
    expect(fittingMaterials(old)).toEqual({ '1/2" GI TEE': "2", 'GI NIPPLE 1/2"x3"': "1", 'GI NIPPLE 3/4"x3"': "2" });
  });

  it("stores the list and drops the old fields", () => {
    const merged = { teeHalfInch: "2", extraGiAbove10Metres: "4", materials: { "RCC GUARD": "1", "": "3", "1/2\" UNION": "" } };
    expect(normalizeFittingsSection(merged, { materials: merged.materials })).toEqual({ extraGiAbove10Metres: "4", materials: { "RCC GUARD": "1" } });
  });

  it("an older app's fixed fields set materials without wiping the list", () => {
    const stored = { materials: { "RCC GUARD": "1", '1/2" GI TEE': "1" } };
    const incoming = { teeHalfInch: "3", elbowHalfInch: "" };
    expect(normalizeFittingsSection({ ...stored, ...incoming }, incoming)).toEqual({ materials: { "RCC GUARD": "1", '1/2" GI TEE': "3" } });
  });

  it("an older app's zeros are no fitting", () => {
    const incoming = { teeHalfInch: "0", clampHalfInch: "2" };
    expect(normalizeFittingsSection({ materials: { "RCC GUARD": "1" }, ...incoming }, incoming)).toEqual({ materials: { "RCC GUARD": "1", '1/2" GI CLAMP': "2" } });
  });

  it("counts by name ignoring case and spaces", () => {
    expect(fittingQty({ materials: { '1/2"  gi tee': "2" } }, '1/2" GI TEE')).toBe(2);
  });
});
