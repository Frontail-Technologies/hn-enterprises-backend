import { describe, expect, it } from "bun:test";
import { layingNo, shotIdsOf } from "./billed-shots";

describe("shots of a submitted RA bill", () => {
  it("are the ticked ones and those on its frozen sheets, once each", () => {
    const snapshot = { view: { laying: [{ rows: [{ shotId: "a" }, { shotId: "b" }] }], commissioning: [{ rows: [{ shotId: "c" }] }], markers: { rows: [{ id: "d" }] } } };
    expect(shotIdsOf({ raNo: "RA-1", overrides: { shotIds: ["a", "e"] }, snapshot }).sort()).toEqual(["a", "b", "c", "d", "e"]);
  });
  it("are none on a bill imported from Excel", () => {
    expect(shotIdsOf({ raNo: "RA-1", overrides: {}, snapshot: { imported: true, sheetRows: { laying: { "63": [{ reportNo: "PKG/LAY/63/37" }] } } } })).toEqual([]);
  });
  it("matches laying report nos whatever their spacing and case", () => {
    expect(layingNo(" pkg/lay/63/ 37 ")).toBe("PKG/LAY/63/37");
    expect(layingNo(null)).toBe("");
  });
});
