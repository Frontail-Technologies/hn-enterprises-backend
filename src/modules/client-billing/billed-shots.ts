import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@db";
import { clientRaBills, type HddShotLaying } from "@db/schema";

type Reader = Pick<ReturnType<typeof getDb>, "select">;
type FrozenRow = { shotId?: string; reportNo?: string };
type Frozen = {
  imported?: boolean;
  view?: { laying?: { rows?: FrozenRow[] }[]; commissioning?: { rows?: FrozenRow[] }[]; markers?: { rows?: { id?: string }[] } };
  sheetRows?: { laying?: Record<string, FrozenRow[]>; commissioning?: Record<string, FrozenRow[]> };
};
type BillLike = { raNo: string; overrides: { shotIds?: string[] } | null; snapshot: Record<string, unknown> | null };

/** "PKG/LAY/63/37" however it is spaced or cased; blank = no number. */
export const layingNo = (value: string | null | undefined) => String(value ?? "").replace(/\s+/g, "").toUpperCase();

/** The shots of the app a submitted bill was made of (chosen on it, or on its frozen sheets for older bills). */
export function shotIdsOf(bill: BillLike): string[] {
  const snapshot = (bill.snapshot ?? {}) as Frozen;
  if (snapshot.imported) return [];
  const view = snapshot.view;
  const frozen = [...(view?.laying ?? []), ...(view?.commissioning ?? [])].flatMap((sheet) => (sheet.rows ?? []).map((row) => row.shotId));
  const marked = (view?.markers?.rows ?? []).map((row) => row.id);
  return [...new Set([...(bill.overrides?.shotIds ?? []), ...frozen, ...marked].filter((id): id is string => Boolean(id)))];
}

/** Laying report nos on a bill imported from Excel: the app's shots with these are billed already. */
function importedLayingNos(bill: BillLike): string[] {
  const snapshot = (bill.snapshot ?? {}) as Frozen;
  if (!snapshot.imported) return [];
  return Object.values(snapshot.sheetRows?.laying ?? {}).flatMap((rows) => rows.map((row) => layingNo(row.reportNo))).filter(Boolean);
}

/** The project's submitted bills, latest first. */
async function submittedBills(projectId: string, db: Reader) {
  return db
    .select({ id: clientRaBills.id, raNo: clientRaBills.raNo, sequence: clientRaBills.sequence, overrides: clientRaBills.overrides, snapshot: clientRaBills.snapshot })
    .from(clientRaBills)
    .where(and(eq(clientRaBills.projectId, projectId), eq(clientRaBills.status, "submitted")))
    .orderBy(desc(clientRaBills.sequence));
}

/** Which of these shots are on a submitted bill (other than `exceptBillId`): shot id -> RA bill no. */
export async function billedShots(projectId: string, shots: { id: string; laying: HddShotLaying | null }[], exceptBillId?: string, db: Reader = getDb()) {
  const byId = new Map<string, string>();
  const byNo = new Map<string, string>();
  for (const bill of await submittedBills(projectId, db)) {
    if (bill.id === exceptBillId) continue;
    for (const id of shotIdsOf(bill)) byId.set(id, bill.raNo);
    for (const no of importedLayingNos(bill)) byNo.set(no, bill.raNo);
  }
  return Object.fromEntries(shots.flatMap((shot) => {
    const raNo = byId.get(shot.id) ?? byNo.get(layingNo(shot.laying?.reportNo));
    return raNo ? [[shot.id, raNo]] : [];
  })) as Record<string, string>;
}

/** The submitted bill (made in the app) that one of these shots is on, else null. */
export async function lockingBill(projectId: string, shotIds: string[], db: Reader = getDb()) {
  if (!shotIds.length) return null;
  const wanted = new Set(shotIds);
  for (const bill of await submittedBills(projectId, db)) {
    const own = shotIdsOf(bill).filter((id) => wanted.has(id));
    if (own.length) return { raNo: bill.raNo, shotIds: own };
  }
  return null;
}
