import { GC_METRE_KEYS, GI_METRE_KEYS, withTwoDecimals } from "./customer-metres";

/**
 * A customer's fittings & accessories are a free list of stock-master materials:
 * `fittingsAccessories.materials = { '1/2" GI TEE': "2", 'GI NIPPLE 3/4"x6"': "1", ... }`, keyed by
 * the material's name in the stock master (the issue slip's wording).
 *
 * Records made before carry one fixed field per fitting (`teeHalfInch`, `nipple2Inch`...); those are
 * read as the matching material (LEGACY_FITTING_NAMES) and turned into the list whenever the
 * section is written. A few keys are not materials and stay as they are (FITTING_SECTION_KEYS).
 */

/** The old fixed fields and the stock-master material each one counts. */
export const LEGACY_FITTING_NAMES: Record<string, string> = {
  clampHalfInch: '1/2" GI CLAMP',
  clampThreeQuarterInch: '3/4" GI CLAMP',
  clampOneInch: '1" GI CLAMP',
  clamp3InchToHalfInch: 'HEIGHT CLAMP 1/2"x3"',
  heightClampHalfBy4Inch: 'HEIGHT CLAMP 1/2"x4"',
  heightClampHalfBy6Inch: 'HEIGHT CLAMP 1/2"x6"',
  elbowHalfInch: '1/2" GI ELBOW',
  elbowThreeQuarterInch: '3/4" GI ELBOW',
  elbowOneInch: '1" GI ELBOW',
  mfElbowHalfInch: '1/2" M/F ELBOW',
  mfElbowThreeQuarterInch: '3/4" M/F ELBOW',
  socketHalfInch: '1/2" GI COUPLING',
  socketThreeQuarterInch: '3/4" GI COUPLING',
  socketOneInch: '1" GI COUPLING',
  teeHalfInch: '1/2" GI TEE',
  teeThreeQuarterInch: '3/4" GI TEE',
  teeOneInch: '1" GI TEE',
  unionHalfInch: '1/2" UNION',
  unionThreeQuarterInch: '3/4" UNION',
  unionOneInch: '1" UNION',
  plugHalfInch: '1/2" PLUG',
  plugThreeQuarterInch: '3/4" PLUG',
  plugOneInch: '1" PLUG',
  nipple2Inch: 'GI NIPPLE 1/2"x2"',
  nipple3Inch: 'GI NIPPLE 1/2"x3"',
  nipple4Inch: 'GI NIPPLE 1/2"x4"',
  nippleThreeQuarterBy2Inch: 'GI NIPPLE 3/4"x2"',
  nippleThreeQuarterBy3Inch: 'GI NIPPLE 3/4"x3"',
  // The MASTER SHEET's "3/4''-3''" column is the 3/4" x 3" nipple.
  threeQuarterInchTo3Inch: 'GI NIPPLE 3/4"x3"',
  nippleThreeQuarterBy4Inch: 'GI NIPPLE 3/4"x4"',
  nippleThreeQuarterBy6Inch: 'GI NIPPLE 3/4"x6"',
  nippleOneBy2Inch: 'GI NIPPLE 1"x2"',
  nippleOneBy3Inch: 'GI NIPPLE 1"x3"',
  nippleOneBy4Inch: 'GI NIPPLE 1"x4"',
  nippleOneBy5Inch: 'GI NIPPLE 1"x5"',
  nippleOneHalfBy2Inch: 'GI NIPPLE 1.5"x2"',
  reducerElbowThreeQuarterToHalfInch: '3/4" - 1/2" REDUCER ELBOW',
  reducerElbowOneToHalfInch: '1" - 1/2" REDUCER ELBOW',
  reducerTeeThreeQuarterToHalfInch: '3/4" - 1/2" REDUCER TEE',
  reducerTeeThreeQuarterToOneInch: '3/4" X 1" REDUCER TEE',
  redTeeOneByHalfInch: '1X1/2" GI RED TEE',
  redTeeOneByThreeQuarterInch: '1X3/4" GI RED TEE',
  reducerCouplerThreeQuarterToHalfInch: '3/4" - 1/2" REDUCER COUPLER',
  reducerSocketOneToThreeQuarterInch: '1" - 3/4" REDUCER SOCKET',
  reducerSocketOneToHalfInch: '1" - 1/2" REDUCER SOCKET',
  reducerSocketOneHalfToThreeQuarterInch: 'REDUCER SOCKET 1.5"-3/4"',
  meterAdapterSet: "METER ADAPTER G 1.6 (SET)",
  meterClamp: "METER CLAMP",
  gutkaHalfInch: 'GUTKA 1/2"',
  gutkaThreeQuarterInch: 'GUTKA 3/4"',
  gutkaOneInch: 'GUTKA 1"',
  regulatorBushing: "REGULATOR BRASS BUSHING G 1.6",
  regulatorAdaptor: "REGULATOR ADAPTOR 2.5 G",
  rccGuard: "RCC GUARD",
};

/** Keys of the section that are not a material (counts for billing, photos, review stamps...). */
export const FITTING_SECTION_KEYS = new Set(["fittingsOneAndHalfInchQuantity", "fittingsTwoInchQuantity", "extraGiAbove10Metres"]);

type Section = Record<string, unknown>;
// Old apps wrote checkbox values into some quantities: false / "false" is none, true / "true" is one.
const text = (value: unknown) => {
  if (value === null || value === undefined || value === false || String(value).trim() === "false") return "";
  if (value === true || String(value).trim() === "true") return "1";
  return String(value).trim();
};
const round = (value: number) => String(Math.round(value * 1000) / 1000);
const nameKey = (name: string) => name.replace(/\s+/g, "").toLowerCase();

/** The list helpers of one section whose materials used to be fixed fields (`legacy`: field -> material). */
function materialSection(legacy: Record<string, string>) {
  /** The section's materials list (name -> qty), read from the list or from the old fixed fields. */
  function materialsOf(section: Section | null | undefined): Record<string, string> {
    const own = section?.materials;
    if (own && typeof own === "object" && !Array.isArray(own)) {
      return Object.fromEntries(Object.entries(own as Section).map(([name, qty]) => [name, text(qty)]).filter(([name, qty]) => name.trim() && qty));
    }
    return fromLegacy(section ?? {});
  }

  function fromLegacy(section: Section) {
    const out: Record<string, string> = {};
    for (const [key, name] of Object.entries(legacy)) {
      const qty = text(section[key]);
      // Blank and 0 are no fitting (older apps filled some fields with "0").
      if (!qty || Number(qty) === 0) continue;
      // Two old fields for one material (3/4" x 3" nipple) are the same count written twice: the larger.
      out[name] = out[name] && Number.isFinite(Number(qty)) && Number.isFinite(Number(out[name])) ? round(Math.max(Number(out[name]), Number(qty))) : out[name] || qty;
    }
    return out;
  }

  /**
   * The section as it is stored: old fixed fields go into the materials list and are dropped.
   * `incoming` is what the client sent: when it carries `materials` that list is the new one; an
   * older app sending fixed fields only sets those materials (blank ones are left alone, so an app
   * that can't show the list doesn't wipe it).
   */
  function normalize(merged: Section, incoming?: Section): Section {
    const out: Section = {};
    for (const [key, value] of Object.entries(merged)) if (!(key in legacy) && key !== "materials") out[key] = value;
    const hasList = !!merged.materials && typeof merged.materials === "object" && !Array.isArray(merged.materials);
    const materials =
      !incoming || "materials" in incoming || !hasList
        ? materialsOf(merged)
        : // Older client: the stored list, with the fields it filled in set.
          { ...materialsOf(merged), ...fromLegacy(incoming) };
    if (Object.keys(materials).length) out.materials = materials;
    return out;
  }

  return { materialsOf, normalize };
}

const gi = materialSection(LEGACY_FITTING_NAMES);
export const fittingMaterials = gi.materialsOf;
export const normalizeFittingsSection = gi.normalize;

/** How many of a material the section has (by name, case and spacing ignored); 0 when none. */
export function fittingQty(section: Section | null | undefined, name: string) {
  const key = nameKey(name);
  let total = 0;
  for (const [material, qty] of Object.entries(fittingMaterials(section))) {
    if (nameKey(material) === key) total += Number(qty) || 0;
  }
  return total;
}

/**
 * MDPE fittings (the service line from the main to the TF) work the same way:
 * `mdpeFittings.materials`, stock-master names. The old fixed fields read as these names.
 */
export const LEGACY_MDPE_NAMES: Record<string, string> = {
  saddle90To32Mm: "SADDLE 90X32 MM",
  saddle90Mm: "SADDLE 90 MM",
  saddle63To32Mm: "SADDLE 63X32 MM",
  saddle32To20Mm: "SADDLE 32X20 MM",
  tee90Mm: "TEE 90 MM",
  tee32Mm: "TEE 32 MM",
  tee20Mm: "TEE 20 MM",
  reducerCoupler90To63Mm: "REDUCER COUPLER 90X63 MM",
  reducerCoupler63To32Mm: "REDUCER COUPLER 63X32 MM",
  reducerCoupler32To20Mm: "REDUCER COUPLER 32X20 MM",
  coupler90Mm: "COUPLER 90 MM",
  coupler32Mm: "COUPLER 32 MM",
  coupler20Mm: "COUPLER 20 MM",
  endCap90Mm: "END CAP 90 MM",
};

const mdpe = materialSection(LEGACY_MDPE_NAMES);
export const mdpeMaterials = mdpe.materialsOf;
export const normalizeMdpeSection = mdpe.normalize;

/**
 * What an MDPE fitting is, whatever the stock master calls it: kind + sizes, big first
 * ("MDPE SADDLE 63MM X 32MM", "Saddle 63-32 mm" -> "saddle:63x32"). Null: not an MDPE fitting.
 */
export function mdpeSignature(name: string) {
  const upper = name.toUpperCase();
  const kind = /SADDLE/.test(upper)
    ? "saddle"
    : /END\s*CAP/.test(upper)
      ? "endcap"
      : /REDUC/.test(upper) && /COUPL|SOCKET/.test(upper)
        ? "reducer"
        : /TEE/.test(upper)
          ? "tee"
          : /ELBOW|BEND/.test(upper)
            ? "elbow"
            : /COUPL|SOCKET/.test(upper)
              ? "coupler"
              : /VALVE/.test(upper)
                ? "valve"
                : null;
  if (!kind) return null;
  // Grade / pressure class are not sizes (PE100, SDR 11, PN 10).
  const bare = upper.replace(/\b(?:PE|SDR|PN)\s*-?\s*\d+(?:\.\d+)?/g, " ");
  const sizes = [...new Set((bare.match(/\d+(?:\.\d+)?/g) ?? []).map(Number))].sort((a, b) => b - a);
  if (!sizes.length) return null;
  // A coupler between two sizes is a reducer coupler, whatever the name says.
  return `${kind === "coupler" && sizes.length > 1 ? "reducer" : kind}:${sizes.join("x")}`;
}

/** How many MDPE fittings of one kind and size the section has (any stock name); 0 when none. */
export function mdpeQty(section: Section | null | undefined, name: string) {
  const want = mdpeSignature(name) ?? nameKey(name);
  let total = 0;
  for (const [material, qty] of Object.entries(mdpeMaterials(section))) {
    if ((mdpeSignature(material) ?? nameKey(material)) === want) total += Number(qty) || 0;
  }
  return total;
}

/** A customer JSON section as it is stored: a materials list, or lengths at two decimals. */
export function normalizeListSection(key: string, merged: Section, incoming?: Section): Section {
  if (key === "fittingsAccessories") return normalizeFittingsSection(merged, incoming);
  if (key === "mdpeFittings") return normalizeMdpeSection(merged, incoming);
  if (key === "giMeasurements") return withTwoDecimals(merged, GI_METRE_KEYS);
  if (key === "lmcPipelineWork") return withTwoDecimals(merged, GC_METRE_KEYS);
  return merged;
}
