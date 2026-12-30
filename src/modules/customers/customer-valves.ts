/**
 * Valves, regulators and the warning plate are stock materials that count in a field of their own
 * (`valvesRegulators.*`). Which material a field is: same table as the desktop's fittings/valves.ts.
 */
const RULES: { field: string; name: string; test: (upper: string) => boolean }[] = [
  { field: "isolationValveHalfInch", name: '1/2" BALL VALVE', test: (u) => /BALL VALVE|ISOLATION VALVE/.test(u) && /(^|[^\d/])1\/2"/.test(u) },
  { field: "isolationValveThreeQuarterInch", name: '3/4" BALL VALVE', test: (u) => /BALL VALVE|ISOLATION VALVE/.test(u) && /3\/4"/.test(u) },
  { field: "isolationValveOneAndHalfInch", name: '1.5" BALL VALVE', test: (u) => /BALL VALVE|ISOLATION VALVE/.test(u) && /1\.5"|1 1\/2"|1-1\/2"/.test(u) },
  { field: "isolationValveTwoInch", name: '2" BALL VALVE', test: (u) => /BALL VALVE|ISOLATION VALVE/.test(u) && /(^|[^\d./])2"/.test(u) },
  { field: "isolationValveOneInch", name: '1" BALL VALVE', test: (u) => /BALL VALVE|ISOLATION VALVE/.test(u) && /(^|[^\d./ -])1"/.test(u) },
  { field: "applianceValveHalfInch", name: '1/2" GAS TAP (APPLIANCE VALVE)', test: (u) => /GAS TAP|APPLIANCE VALVE/.test(u) },
  { field: "regulator6BarTo21Mbar", name: "REGULATOR R 2.5G (H.P) 6KG-21MBAR", test: (u) => /REGULATOR/.test(u) && /(6 ?KG|6 ?BAR).{0,3}21 ?MBAR|\(H\.?P\)/.test(u) },
  { field: "regulator6BarTo100Mbar", name: "B 10 REGULATOR 6KG-100MBAR", test: (u) => /REGULATOR/.test(u) && /(6 ?KG|6 ?BAR).{0,3}100 ?MBAR/.test(u) },
  { field: "regulator100MbarTo21Mbar", name: "REGULATOR R 1.6G (L.P)", test: (u) => /REGULATOR/.test(u) && /100 ?MBAR.{0,3}21 ?MBAR|\(L\.?P\)/.test(u) },
  { field: "warningPlate", name: "WARNING PLATE 3MM", test: (u) => /WARNING PLATE/.test(u) },
];

/** The valves field a material counts in (not for MDPE valves, regulator bushings / adaptors). */
export function valveFieldOf(name: string): string | undefined {
  const upper = name.toUpperCase();
  if (/MDPE|BUSHING|ADAPTOR|ADAPTER/.test(upper)) return undefined;
  return RULES.find((rule) => rule.test(upper))?.field;
}

/** The filled valves of a section: field, usual material name, how many ("true" / "yes" = 1; a typed 0 stays 0). */
export function valveQuantities(section: Record<string, unknown> | null | undefined) {
  return RULES.flatMap((rule) => {
    const text = String(section?.[rule.field] ?? "").trim();
    if (!text || /^(false|no)$/i.test(text)) return [];
    const qty = /^(true|yes)$/i.test(text) ? 1 : Number(text);
    return Number.isFinite(qty) && qty >= 0 ? [{ field: rule.field, name: rule.name, qty }] : [];
  });
}
