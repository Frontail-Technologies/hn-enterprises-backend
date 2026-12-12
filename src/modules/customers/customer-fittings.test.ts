import { describe, expect, it } from "bun:test";
import { fittingMaterials, fittingQty, mdpeQty, mdpeSignature, normalizeFittingsSection, normalizeMdpeSection } from "./customer-fittings";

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

describe("MDPE fittings list", () => {
  it("reads old fixed fields as materials and drops them", () => {
    const old = { saddle63To32Mm: "1", tee20Mm: "0", coupler32Mm: "2", completion: { completedAt: "x" } };
    expect(normalizeMdpeSection(old)).toEqual({ completion: { completedAt: "x" }, materials: { "SADDLE 63X32 MM": "1", "COUPLER 32 MM": "2" } });
  });

  it("knows a fitting by kind and size whatever its stock name", () => {
    expect(mdpeSignature("MDPE SADDLE 63MM X 32MM PE100 SDR11")).toBe("saddle:63x32");
    expect(mdpeSignature("Saddle 32-63 mm")).toBe("saddle:63x32");
    expect(mdpeSignature("REDUCER COUPLER 32X20 MM")).toBe("reducer:32x20");
    expect(mdpeSignature("MDPE COUPLER 20MM")).toBe("coupler:20");
    expect(mdpeSignature("TEE 32 X 20 MM")).toBe("tee:32x20");
    expect(mdpeSignature("END CAP 90MM")).toBe("endcap:90");
    expect(mdpeQty({ materials: { "MDPE SADDLE 63MM X 32MM": "2", "SADDLE 63X32 MM": "1" } }, "SADDLE 63X32 MM")).toBe(3);
    expect(mdpeQty({ saddle32To20Mm: "4" }, "Saddle 32x20")).toBe(4);
  });
});

describe("checkbox values from old apps", () => {
  it("true is one, false is none", () => {
    expect(fittingMaterials({ materials: { '1/2" M/F ELBOW': "true", '1/2" GI TEE': "false", "RCC GUARD": "2" } })).toEqual({ '1/2" M/F ELBOW': "1", "RCC GUARD": "2" });
  });
});
