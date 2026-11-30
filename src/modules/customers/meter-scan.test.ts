import { describe, expect, it } from "bun:test";
import { cleanMeterRead, MeterReadSchema, needsCarefulRead, type MeterRead } from "./meter-scan.service";

const read = (over: Partial<MeterRead> = {}): MeterRead => ({
  isGasMeter: true,
  meterNo: "7 ELS25 3981 2099",
  meterNoConfidence: "high",
  reading: "43922",
  readingRed: "037",
  readingConfidence: "high",
  meterType: "g4",
  regulatorNo: "",
  regulatorNoConfidence: "low",
  notes: "",
  ...over,
});

describe("meter scan result cleaning", () => {
  it("joins the serial, keeps reading digits, maps the type to the master value", () => {
    const result = cleanMeterRead(read({ reading: "0043 9" }), ["G1.6", "G2.5", "G4"]);
    expect(result.meterNo).toBe("7ELS2539812099");
    expect(result.reading).toBe("00439037");
    expect(cleanMeterRead(read({ reading: "00439", readingRed: "" }), []).reading).toBe("00439000");
    expect(cleanMeterRead(read({ reading: "", readingRed: "12" }), []).reading).toBe("");
    expect(result.meterType).toBe("G4");
    expect(result.confidence.regulatorNo).toBe("low");
  });

  it("drops a type that isn't in the masters", () => {
    expect(cleanMeterRead(read({ meterType: "G10" }), ["G4"]).meterType).toBe("");
    expect(cleanMeterRead(read({ meterType: "G10" }), []).meterType).toBe("G10");
  });

  it("asks the careful model only when unsure of meter no / reading", () => {
    expect(needsCarefulRead(read())).toBe(false);
    expect(needsCarefulRead(read({ meterNoConfidence: "medium" }))).toBe(true);
    expect(needsCarefulRead(read({ reading: "" }))).toBe(true);
    expect(needsCarefulRead(read({ isGasMeter: false, meterNo: "" }))).toBe(false);
  });

  it("schema accepts a model reply", () => {
    expect(MeterReadSchema.safeParse(read()).success).toBe(true);
  });
});
