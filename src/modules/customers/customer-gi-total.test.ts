import { expect, test } from "bun:test";
import { giHalfMetres, giTotalMismatch } from "./customer-gi-total";

test("the 1/2 inch total: typed as it is, blank from TF + inlet + outlet less the other sizes", () => {
  expect(giHalfMetres({ inlet: "2.1", outlet: "2.2", totalGiPipeHalfInch: "3.35" })).toBe(3.35);
  expect(giHalfMetres({ inlet: "2.1", outlet: "2.2", totalGiPipeHalfInch: "" })).toBe(4.3);
  expect(giHalfMetres({ tfToRegulator: "1.5", inlet: "2", outlet: "2.5", giPipeThreeQuarterInch: "2" })).toBe(4);
  expect(giHalfMetres({ inlet: "2.1", outlet: "2.2", totalGiPipeHalfInch: "0" })).toBe(0);
  expect(giHalfMetres({})).toBe(0);
});

test("a typed total that isn't its parts is flagged, with what it should be", () => {
  expect(giTotalMismatch({ inlet: "2.1", outlet: "2.2", totalGiPipeHalfInch: "3.35" })).toBe(4.3);
  expect(giTotalMismatch({ inlet: "2.1", outlet: "2.2", totalGiPipeHalfInch: "4.30" })).toBeNull();
  // 3/4" pipe inside the inlet, or on top of it: both are fine.
  expect(giTotalMismatch({ inlet: "4", outlet: "2", giPipeThreeQuarterInch: "2", totalGiPipeHalfInch: "4" })).toBeNull();
  expect(giTotalMismatch({ inlet: "4", outlet: "2", giPipeThreeQuarterInch: "2", totalGiPipeHalfInch: "6" })).toBeNull();
  // Not enough filled to tell.
  expect(giTotalMismatch({ inlet: "2.1", totalGiPipeHalfInch: "3.35" })).toBeNull();
  expect(giTotalMismatch({ inlet: "2.1", outlet: "2.2" })).toBeNull();
});
