import { describe, expect, it } from "bun:test";
import { applyCoordinates, createEmptyNormalizedRow } from "./master-import.mapper";

function row(survey: Record<string, unknown>) {
  const r = createEmptyNormalizedRow({ rowNumber: 2, values: {} });
  r.survey = survey;
  applyCoordinates(r);
  return r;
}

describe("import latitude / longitude", () => {
  it("stores numbers from two columns", () => {
    const r = row({ latitude: "26.9124", longitude: "75.7873" });
    expect(r.survey).toEqual({ latitude: 26.9124, longitude: 75.7873 });
    expect(r.warnings).toEqual([]);
  });
  it("reads one 'lat, lng' column", () => {
    expect(row({ gpsLocation: "26.9124, 75.7873" }).survey).toEqual({ latitude: 26.9124, longitude: 75.7873 });
  });
  it("fixes swapped values", () => {
    const r = row({ latitude: "75.7873", longitude: "26.9124" });
    expect(r.survey).toEqual({ latitude: 26.9124, longitude: 75.7873 });
    expect(r.warnings[0]).toContain("swapped");
  });
  it("drops unreadable values with a warning", () => {
    const r = row({ latitude: "abc", longitude: "75.7" });
    expect(r.survey).toEqual({});
    expect(r.warnings[0]).toContain("not a valid");
  });
  it("leaves rows without a location alone", () => {
    expect(row({ siteAccessibility: "Good" }).survey).toEqual({ siteAccessibility: "Good" });
  });
});
