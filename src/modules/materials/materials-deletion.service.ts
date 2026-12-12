import { and, count, eq, sql } from "drizzle-orm";
import { getDb } from "@db";
import { materialTransactions, materials } from "@db/schema";
import { snapshotRecords } from "@modules/recycle-bin/recycle-bin.service";
import { auditService } from "@services";
import { EntityInUseError } from "@utils";
import { computeDeleteImpact } from "../deletion/deletion.service";
import type { DbHandle, DeleteImpactConfig, DeleteImpactResult } from "../deletion/deletion.types";

/** An entry still in effect: not an undo row, and not undone (an edit undoes the original too). As the inventory lists. */
const LIVE = sql`((${materialTransactions.linkType} IS NULL OR ${materialTransactions.linkType} <> 'reversal') AND NOT EXISTS (SELECT 1 FROM material_transactions AS undo WHERE undo.related_transaction_id = ${materialTransactions.id} AND undo.link_type = 'reversal'))`;

function countOf(db: DbHandle) {
  return db.select({ value: count() });
}

async function scalarCount(query: Promise<{ value: number }[]>) {
  const [row] = await query;
  return row?.value ?? 0;
}

function buildMaterialDeleteImpactConfig(materialId: string): DeleteImpactConfig {
  return {
    entityType: "material",
    getLabel: async (db) => {
      const [material] = await db.select({ name: materials.name }).from(materials).where(eq(materials.id, materialId)).limit(1);
      if (!material) throw new Error("Material not found");
      return material.name;
    },
    dependencies: [
      {
        // Entries still in effect (not deleted / replaced by an edit): these keep the material.
        key: "materialTransactions",
        label: "Material Transactions",
        action: "block",
        count: async (db) => scalarCount(countOf(db).from(materialTransactions).where(and(eq(materialTransactions.materialId, materialId), LIVE))),
        preview: async (db) =>
          (
            await db
              .select({ id: materialTransactions.id, type: materialTransactions.type, quantity: materialTransactions.quantity })
              .from(materialTransactions)
              .where(and(eq(materialTransactions.materialId, materialId), LIVE))
              .limit(5)
          ).map((row) => ({ id: row.id, label: `${row.type} - ${row.quantity}` })),
        blockReason: (n) =>
          `${n} entr${n === 1 ? "y" : "ies"} (purchase, PBG, issue, or consumption) still count for this material. Delete ${n === 1 ? "it" : "them"} first (they stay in its Transaction History until the material goes).`,
      },
      {
        // Customers who list it (fittings / MDPE, by name) or have it on their isometric drawing (by id).
        key: "customerUse",
        label: "Customers using it",
        action: "block",
        count: async (db) => {
          const [material] = await db.select({ name: materials.name }).from(materials).where(eq(materials.id, materialId)).limit(1);
          if (!material) return 0;
          const key = material.name.toLowerCase().replace(/\s+/g, "");
          const listed = (column: string) =>
            sql`EXISTS (SELECT 1 FROM jsonb_object_keys(CASE WHEN jsonb_typeof(c.${sql.raw(column)}->'materials') = 'object' THEN c.${sql.raw(column)}->'materials' ELSE '{}'::jsonb END) k WHERE lower(regexp_replace(k, '\\s+', '', 'g')) = ${key})`;
          const [row] = await db.execute<{ value: number }>(sql`
            SELECT count(*)::int AS value FROM customers c
            WHERE ${listed("fittings_accessories")} OR ${listed("mdpe_fittings")} OR c.isometric_drawing::text LIKE ${`%"m:${materialId}"%`}`);
          return Number(row?.value ?? 0);
        },
        blockReason: (n) => `${n} customer${n === 1 ? "" : "s"} use${n === 1 ? "s" : ""} it (fittings / MDPE list or isometric drawing). Archive it instead: it disappears from the pickers and stays right where it is used.`,
      },
      {
        // Deleted / edited entries and their undo rows: history only; go with the material (and come back with it from the Recycle Bin).
        key: "materialHistory",
        label: "Deleted / edited entries (history)",
        action: "delete",
        count: async (db) => scalarCount(countOf(db).from(materialTransactions).where(and(eq(materialTransactions.materialId, materialId), sql`NOT ${LIVE}`))),
      },
    ],
  };
}

export const materialsDeletionService = {
  async getDeleteImpact(materialId: string): Promise<DeleteImpactResult> {
    const db = getDb();
    return computeDeleteImpact(db, buildMaterialDeleteImpactConfig(materialId), materialId);
  },

  async execute(materialId: string, userId: string): Promise<{ label: string; totalAffected: number }> {
    const db = getDb();

    const result = await db.transaction(async (tx) => {
      const config = buildMaterialDeleteImpactConfig(materialId);
      const impact = await computeDeleteImpact(tx, config, materialId);

      if (!impact.canDelete) {
        throw new EntityInUseError(`"${impact.entity.label}" cannot be deleted: ${impact.blockers.map((b) => b.reason).join(" ")}`);
      }

      // The snapshot holds the material's entries too, so a restore brings its history back.
      await snapshotRecords(tx, "material", [materialId], userId);
      // Only history is left (checked above): undo rows first, then what they point at.
      await tx.update(materialTransactions).set({ relatedTransactionId: null }).where(eq(materialTransactions.materialId, materialId));
      await tx.delete(materialTransactions).where(eq(materialTransactions.materialId, materialId));
      await tx.delete(materials).where(eq(materials.id, materialId));
      return { label: impact.entity.label, totalAffected: impact.totalAffected };
    });

    await auditService.log({
      userId,
      module: "Inventory",
      action: "Deleted Material",
      recordId: materialId,
      description: `Deleted material "${result.label}" (recycle bin)`,
    });

    return result;
  },
};
