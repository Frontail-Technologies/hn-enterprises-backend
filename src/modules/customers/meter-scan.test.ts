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
  regulatorPressure: "",
  notes: "",
  ...over,
});

describe("meter scan result cleaning", () => {
  it("joins the serial, keeps reading digits, maps the type to the master value", () => {
    const result = cleanMeterRead(read({ reading: "0043 9" }), { meterTypes: ["G1.6", "G2.5", "G4"], pressures: [] });
    expect(result.meterNo).toBe("7ELS2539812099");
    expect(result.reading).toBe("00439037");
    expect(cleanMeterRead(read({ reading: "00439", readingRed: "" }), { meterTypes: [], pressures: [] }).reading).toBe("00439000");
    expect(cleanMeterRead(read({ reading: "", readingRed: "12" }), { meterTypes: [], pressures: [] }).reading).toBe("");
    expect(result.meterType).toBe("G4");
    expect(result.confidence.regulatorNo).toBe("low");
  });

  it("drops a type that isn't in the masters", () => {
    expect(cleanMeterRead(read({ meterType: "G10" }), { meterTypes: ["G4"], pressures: [] }).meterType).toBe("");
    expect(cleanMeterRead(read({ meterType: "G10" }), { meterTypes: [], pressures: [] }).meterType).toBe("G10");
  });

  it("maps the regulator pressure to the master value", () => {
    const lists = { meterTypes: [], pressures: ["21 mbar", "100 mbar"] };
    expect(cleanMeterRead(read({ regulatorPressure: "21mbar" }), lists).regulatorPressure).toBe("21 mbar");
    expect(cleanMeterRead(read({ regulatorPressure: "6 bar" }), lists).regulatorPressure).toBe("");
    expect(cleanMeterRead(read(), lists).regulatorPressure).toBe("");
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
