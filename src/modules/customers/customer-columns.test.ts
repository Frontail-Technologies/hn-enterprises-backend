import { expect, test } from "bun:test";
import { CLIENT_SHEET_ORDER, CUSTOMER_COLUMN_CATALOG, inClientSheetOrder } from "./customer-columns.catalog";

const column = (key: string, label: string, custom = false, visible = true) => ({ key, label, group: "", type: "text" as const, width: 1, visible, defaultVisible: visible, custom, filterable: false });

test("the client's sheet names real columns, each once", () => {
  const keys = CLIENT_SHEET_ORDER.filter((place): place is string => typeof place === "string");
  const known = new Set(CUSTOMER_COLUMN_CATALOG.map((entry) => entry.key));
  expect(keys.filter((key) => !known.has(key))).toEqual([]);
  expect(new Set(keys).size).toBe(keys.length);
});

test("sheet columns first and shown, dynamic fields at their place, nothing lost", () => {
  const all = [
    ...CUSTOMER_COLUMN_CATALOG.map((entry) => column(entry.key, entry.label, false, entry.defaultVisible ?? true)),
    column("cf_other", "Some other field", true),
    column("cf_person", "Registration Person", true),
  ];
  const ordered = inClientSheetOrder(all);
  expect(ordered.slice(0, 5).map((entry) => entry.key)).toEqual(["cf_person", "reportNoGi", "reportNoGc", "reportNoConversion", "installationDate"]);
  expect(ordered.find((entry) => entry.key === "rfcVisitDate")?.visible).toBe(true);
  expect(ordered.find((entry) => entry.key === "surveyId")?.visible).toBe(false);
  expect(ordered.map((entry) => entry.key).sort()).toEqual(all.map((entry) => entry.key).sort());
  expect(ordered.at(-1)?.key).toBe("cf_other");
});
