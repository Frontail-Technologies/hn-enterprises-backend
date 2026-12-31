/**
 * TOTAL GI PIPE 1/2" is a typed field, next to the lengths it is made of (TF to regulator + inlet +
 * outlet). Same rules as the desktop's utils/gi-total.ts.
 */
type Gi = Record<string, unknown>;
const PARTS = ["tfToRegulator", "inlet", "outlet"];
/** The drawing counts inlet / outlet over every pipe size, so these can be inside the parts. */
const OTHER_SIZES = ["giPipeThreeQuarterInch", "giPipeOneInch", "giPipeOneAndHalfInch", "giPipeTwoInch"];

const blank = (value: unknown) => String(value ?? "").trim() === "";
const num = (value: unknown) => {
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};
const round = (value: number) => Math.round(value * 100) / 100;
const add = (gi: Gi, keys: string[]) => round(keys.reduce((total, key) => total + num(gi[key]), 0));
const same = (a: number, b: number) => Math.abs(a - b) < 0.011;

/** The 1/2" metres the parts give (less the other sizes); null when they give none. */
function giHalfFromParts(gi: Gi): number | null {
  const left = round(add(gi, PARTS) - add(gi, OTHER_SIZES));
  return left > 0 ? left : null;
}

/** The 1/2" metres to bill: as typed, else from the parts. */
export const giHalfMetres = (gi: Gi) => round(blank(gi.totalGiPipeHalfInch) ? (giHalfFromParts(gi) ?? 0) : num(gi.totalGiPipeHalfInch));

/** What the total should be when it is typed, both inlet and outlet are, and they don't agree; else null. */
export function giTotalMismatch(gi: Gi): number | null {
  if (blank(gi.totalGiPipeHalfInch) || !num(gi.inlet) || !num(gi.outlet)) return null;
  const total = num(gi.totalGiPipeHalfInch);
  const parts = add(gi, PARTS);
  if (same(total, parts) || same(total + add(gi, OTHER_SIZES), parts)) return null;
  return giHalfFromParts(gi);
}
