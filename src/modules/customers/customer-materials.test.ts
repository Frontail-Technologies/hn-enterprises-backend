import { describe, expect, test } from "bun:test";
import { customerMaterials, materialsChanged, stockItemOf } from "./customer-materials";

const qty = (rows: { name: string; qty: number }[]) => Object.fromEntries(rows.map((row) => [row.name, row.qty]));

describe("customer materials for the stock", () => {
  test("a material in both the lists and the drawing counts once, by the list", () => {
    const rows = customerMaterials({
      fittingsAccessories: { materials: { '1/2" GI TEE': "3", '1/2" UNION': "0" } },
      valvesRegulators: { isolationValveHalfInch: "true", warningPlate: "1" },
      mdpeFittings: { materials: { "SADDLE 63X32 MM": "1" } },
      isometricDrawing: {
        steps: [{}],
        materials: [
          { name: '1/2" GI PIPE', qty: 12.5, unit: "MTR" },
          { name: '1/2"  gi tee', qty: 2, unit: "NOS" },
          { name: '1/2" UNION', qty: 1, unit: "NOS" },
          { name: '1/2" BALL VALVE (ISI)', qty: 1, unit: "NOS" },
        ],
      },
    });
    expect(qty(rows)).toEqual({ '1/2" GI TEE': 3, '1/2" BALL VALVE (ISI)': 1, "WARNING PLATE 3MM": 1, "SADDLE 63X32 MM": 1, '1/2" GI PIPE': 12.5 });
  });

  test("the drawing's GI elbows typed as M/F elbows are the same elbows", () => {
    const drawn = { steps: [{}], materials: [{ name: '1/2" GI ELBOW', qty: 5, unit: "NOS" }] };
    expect(qty(customerMaterials({ fittingsAccessories: { materials: { '1/2" M/F ELBOW': "5" } }, isometricDrawing: drawn }))).toEqual({ '1/2" M/F ELBOW': 5 });
  });

  test("stock item by name, valve by its field, GC fitting by kind and size", () => {
    const stock = [
      { id: "a", name: "MDPE SADDLE 63MM X 32MM", unit: "Nos" },
      { id: "b", name: '1/2" BALL VALVE ISI', unit: "Nos" },
      { id: "c", name: '1/2" gi  tee', unit: "Nos" },
    ];
    expect(stockItemOf({ name: "SADDLE 63X32 MM", qty: 1, unit: "Nos", mdpe: true }, stock)?.id).toBe("a");
    expect(stockItemOf({ name: '1/2" BALL VALVE', qty: 1, unit: "Nos", valveField: "isolationValveHalfInch" }, stock)?.id).toBe("b");
    expect(stockItemOf({ name: '1/2" GI TEE', qty: 1, unit: "Nos" }, stock)?.id).toBe("c");
    expect(stockItemOf({ name: "SADDLE 90X32 MM", qty: 1, unit: "Nos", mdpe: true }, stock)).toBeUndefined();
  });

  test("only a change of material or plumber touches the stock", () => {
    const row = { plumberId: "p", fittingsAccessories: { materials: { TEE: "1", UNION: "2" } } };
    expect(materialsChanged(row, { ...row, fittingsAccessories: { materials: { UNION: "2.0", TEE: "1" }, completion: {} } })).toBe(false);
    expect(materialsChanged(row, { ...row, plumberId: "q" })).toBe(true);
    expect(materialsChanged(row, { ...row, fittingsAccessories: { materials: { TEE: "1" } } })).toBe(true);
    expect(materialsChanged(null, { plumberId: "p" })).toBe(false);
  });
});
