/**
 * Integration test of the 20 mm MDPE pipe stock rules (customer saves, the stock button, imports).
 * Runs ONLY on a throwaway database named hn_pipe_test (a copy of the Docker test DB):
 *
 *   createdb -T postgres hn_pipe_test   (on the Docker server; see the commit for the steps used)
 *   DATABASE_URL=postgres://.../hn_pipe_test bun --env-file=.env.docker run src/scripts/test-pipe-stock.ts
 */
const url = new URL(process.env.DATABASE_URL ?? "");
if (url.hostname !== "127.0.0.1" || url.pathname !== "/hn_pipe_test") throw new Error(`Refusing to run on ${url.hostname}${url.pathname}: only on hn_pipe_test`);

const { getDb } = await import("@db");
const { customers, materials, materialTransactions, plumbers, users, projects } = await import("@db/schema");
const { and, eq, sql } = await import("drizzle-orm");
const { customersService } = await import("@modules/customers/customers.service");
const { customersBulkService } = await import("@modules/customers/customers-bulk.service");
const { importGcData } = await import("@modules/customers/customer-gc-import");
const { stockFromDrawing } = await import("@modules/customers/customer-stock.service");

const db = getDb();
const [admin] = await db.select().from(users).where(eq(users.username, "testadmin")).limit(1);
const me = { id: admin.id, role: admin.role, sessionId: "test" } as never as Parameters<typeof customersService.update>[2];
const [pipe] = await db.select().from(materials).where(eq(materials.name, "20MM MDPE PIPE")).limit(1);
const [saddle] = await db.select().from(materials).where(sql`${materials.name} ilike 'MDPE SADDLE 63X20%'`).limit(1);
const [project] = await db.select().from(projects).limit(1);
const [plumberA, plumberB] = await db.select().from(plumbers).limit(2);

let failures = 0;
let checks = 0;
const check = (label: string, ok: boolean, detail: unknown = "") => {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `  -> ${JSON.stringify(detail)}`}`);
};
const LIVE = sql`(${materialTransactions.linkType} IS NULL OR ${materialTransactions.linkType} <> 'reversal') AND NOT EXISTS (SELECT 1 FROM material_transactions u WHERE u.related_transaction_id = ${materialTransactions.id} AND u.link_type = 'reversal')`;
const pipeEntries = (customerId: string) => db.select().from(materialTransactions).where(and(eq(materialTransactions.customerId, customerId), eq(materialTransactions.materialId, pipe.id), LIVE));
const allEntries = (customerId: string) => db.select().from(materialTransactions).where(and(eq(materialTransactions.customerId, customerId), LIVE));
const gc = (under: string, above: string) => ({ fourMetresUnderGc: under, fourMetresAboveGc: above });
type Saved = { id: string; trBpNumber: string | null; stockEntry?: Record<string, unknown> | null };
const update = (id: string, input: Record<string, unknown>) => customersService.update(id, input as never, me) as Promise<Saved>;

async function give(plumberId: string, source: "purchase" | "pbg", qty: number) {
  await db.insert(materialTransactions).values({
    materialId: pipe.id, type: "issue", quantity: String(qty), quantityDelta: String(-qty), source, plumberId, projectId: project.id,
    transactionDate: new Date("2026-12-01"), createdBy: me.id, remarks: "pipe test issue",
  });
}
async function handEntry(customerId: string, materialId: string, qty: number) {
  await db.insert(materialTransactions).values({
    materialId, type: "consumption", quantity: String(qty), quantityDelta: String(-qty), source: "pbg", plumberId: plumberA.id, projectId: project.id,
    customerId, transactionDate: new Date("2026-12-10"), createdBy: me.id, remarks: "typed by hand",
  });
}

let n = 0;
async function newCustomer(extra: Record<string, unknown> = {}) {
  n++;
  return (await customersService.create({ trBpNumber: `PIPETEST-${Date.now()}-${n}`, customerName: `Pipe Test ${n}`, mobileNumber: "9999999999", projectId: project.id, plumberId: plumberA.id, ...extra } as never, me.id, me)) as Saved;
}
/** An "old" customer: GC metres already there, no stock entry (written straight to the table, as before this change). */
async function oldCustomer(under: string, above: string, plumberId: string | null = plumberA.id) {
  const c = await newCustomer();
  await db.update(customers).set({ lmcPipelineWork: gc(under, above), plumberId }).where(eq(customers.id, c.id));
  return c;
}

await give(plumberA.id, "pbg", 100);
await give(plumberA.id, "purchase", 20);

// ---- Rules 1 and 4
{
  const c = await newCustomer({ lmcPipelineWork: gc("4", "3.5") });
  const rows = await pipeEntries(c.id);
  check("R1 new customer: one pipe entry of 7.5 m", rows.length === 1 && Number(rows[0].quantity) === 7.5, rows.map((r) => r.quantity));
  check("R1 entry is the plumber's consumption", rows[0]?.type === "consumption" && rows[0]?.plumberId === plumberA.id, rows[0]);
  check("R4 source = what the plumber holds most (PBG)", rows[0]?.source === "pbg", rows[0]?.source);
}
{
  const c = await newCustomer({ lmcPipelineWork: gc("200", "10") });
  const rows = await pipeEntries(c.id);
  check("R4 short: entry made anyway (210 m)", rows.length === 1 && Number(rows[0].quantity) === 210, rows.map((r) => r.quantity));
  check("R4 short: warning in the result", Boolean((c.stockEntry?.short as { name: string }[] | undefined)?.some((s) => s.name === pipe.name)), c.stockEntry);
}

// ---- Rule 2
{
  const c = await oldCustomer("4", "4");
  await update(c.id, { mdpeFittings: { materials: { [saddle.name]: "1" } } });
  check("R2 old customer + fitting change: no pipe entry", (await pipeEntries(c.id)).length === 0);
  check("R2 old customer + fitting change: the fitting is entered", (await allEntries(c.id)).some((e) => e.materialId === saddle.id));
}
{
  const c = await oldCustomer("4", "4");
  await update(c.id, { plumberId: plumberB.id });
  check("R2 old customer + plumber change: no pipe entry", (await pipeEntries(c.id)).length === 0);
}
{
  const c = await oldCustomer("4", "4");
  const r = await update(c.id, { mobileNumber: "8888888888" });
  check("R2 old customer + phone change: no stock entry", (await allEntries(c.id)).length === 0 && !r.stockEntry, r.stockEntry);
}

// ---- Rules 2 + 3
{
  const c = await oldCustomer("4", "4");
  await update(c.id, { lmcPipelineWork: gc("5", "4") });
  let rows = await pipeEntries(c.id);
  check("R2 old customer + Under GC changed: pipe enters (9 m)", rows.length === 1 && Number(rows[0].quantity) === 9, rows.map((r) => r.quantity));
  const firstId = rows[0]?.id;
  const firstDate = rows[0]?.transactionDate;
  await update(c.id, { mdpeFittings: { materials: { [saddle.name]: "2" } } });
  rows = await pipeEntries(c.id);
  check("R3 later fitting save: pipe entry stays as it is", rows.length === 1 && rows[0].id === firstId);
  await update(c.id, { lmcPipelineWork: gc("5", "6") });
  rows = await pipeEntries(c.id);
  check("R3 metres changed: one pipe entry, now 11 m, same date", rows.length === 1 && Number(rows[0].quantity) === 11 && String(rows[0].transactionDate) === String(firstDate), rows.map((r) => [r.quantity, r.transactionDate]));
  await update(c.id, { lmcPipelineWork: gc("", "0") });
  check("R3 metres 0: pipe entry taken back", (await pipeEntries(c.id)).length === 0);
  check("R3 metres 0: the fitting entry is untouched", (await allEntries(c.id)).some((e) => e.materialId === saddle.id && Number(e.quantity) === 2));
}

// ---- Rule 5
{
  const c = await oldCustomer("", "");
  await handEntry(c.id, pipe.id, 6);
  const r = await update(c.id, { lmcPipelineWork: gc("4", "2"), mdpeFittings: { materials: { [saddle.name]: "1" } } });
  const rows = await pipeEntries(c.id);
  check("R5 pipe by hand: no second pipe entry", rows.length === 1 && rows[0].remarks === "typed by hand", rows.map((x) => x.remarks));
  check("R5 pipe by hand: warning", r.stockEntry?.pipeByHand === pipe.name, r.stockEntry);
  check("R5 pipe by hand: the fitting still goes in", (await allEntries(c.id)).some((e) => e.materialId === saddle.id));
}

// ---- Rule 6
{
  const c = await oldCustomer("4", "4");
  await db.update(customers).set({ mdpeFittings: { materials: { [saddle.name]: "1" } } }).where(eq(customers.id, c.id));
  const preview = await stockFromDrawing(c.id, [], false, me, {});
  check("R6 preview: pipe apart, not in the rows; not ticked for an old customer", !preview.rows.some((x) => x.materialId === pipe.id) && preview.pipe?.qty === 8 && preview.pipe?.included === false, preview.pipe);
  await stockFromDrawing(c.id, [], true, me, {}, false);
  check("R6 confirm without the pipe: no pipe entry", (await pipeEntries(c.id)).length === 0);
  await stockFromDrawing(c.id, [], true, me, {}, true);
  check("R6 confirm with the pipe ticked: pipe entered", (await pipeEntries(c.id)).length === 1);
}

// ---- Rule 7
{
  const c = await oldCustomer("", "");
  await importGcData(project.id, { dryRun: false, rows: [{ row: 2, bpNo: c.trBpNumber!, underGc: "4", aboveGc: "4" }] } as never, me);
  check("R7 GC import: no stock entry", (await allEntries(c.id)).length === 0);
  await customersBulkService.bulkUpdate({ mode: "ids", ids: [c.id] } as never, { plumberId: plumberB.id } as never, me);
  check("R7 bulk edit: no stock entry", (await allEntries(c.id)).length === 0);
}

// ---- Bug 2: plumber set later on a customer saved without one -> no entry, but the warning
{
  const c = await newCustomer({ plumberId: undefined, lmcPipelineWork: gc("4", "4") });
  check("B2 saved without a plumber: no entry, 'no plumber' message", (await allEntries(c.id)).length === 0 && c.stockEntry?.state === "noPlumber", c.stockEntry);
  const r = await update(c.id, { plumberId: plumberA.id });
  check("B2 plumber set later: no pipe entry", (await pipeEntries(c.id)).length === 0);
  check("B2 plumber set later: warning to use the button", r.stockEntry?.pipeNotEntered === pipe.name, r.stockEntry);
  const r2 = await update(c.id, { plumberId: plumberB.id });
  check("B2 plumber changed again (not from empty): no warning", !r2.stockEntry?.pipeNotEntered, r2.stockEntry);
}
// ---- Bug 2: a hand-entered fitting stops the whole entry, the pipe too -> warning
{
  const c = await oldCustomer("", "");
  await handEntry(c.id, saddle.id, 1);
  const r = await update(c.id, { lmcPipelineWork: gc("3", "3"), mdpeFittings: { materials: { [saddle.name]: "1" } } });
  check("B2 fitting by hand: nothing entered", (await pipeEntries(c.id)).length === 0 && r.stockEntry?.state === "byHand", r.stockEntry);
  check("B2 fitting by hand: pipe warning too", r.stockEntry?.pipeNotEntered === pipe.name, r.stockEntry);
}

// ---- Bug 3: pipe entered, metres now 0 (by an import, no stock) -> the button must send includePipe true to take it back
{
  const c = await newCustomer({ lmcPipelineWork: gc("4", "4") });
  check("B3 setup: pipe entered", (await pipeEntries(c.id)).length === 1);
  await db.update(customers).set({ lmcPipelineWork: gc("0", "0") }).where(eq(customers.id, c.id));
  const preview = await stockFromDrawing(c.id, [], false, me, {});
  check("B3 preview: pipe at 0 m, entered", preview.pipe?.qty === 0 && preview.pipe?.entered === true, preview.pipe);
  await stockFromDrawing(c.id, [], true, me, {}, false);
  check("B3 includePipe false (the old desktop): entry left as it was", (await pipeEntries(c.id)).length === 1);
  await stockFromDrawing(c.id, [], true, me, {}, true);
  check("B3 includePipe true (the fixed desktop): entry taken back", (await pipeEntries(c.id)).length === 0);
}

// ---- The drawing save that asks first (stock:false) leaves the pipe alone.
{
  const c = await newCustomer({ lmcPipelineWork: gc("3", "3") });
  await customersService.saveIsometricDrawing(c.id, { steps: [], stock: false } as never, me);
  check("Drawing save with stock:false: pipe entry unchanged", (await pipeEntries(c.id)).length === 1);
}

// ---- GC done by another plumber: the GC pipe and fittings are theirs, the GI stays with the customer's plumber
{
  const [elbow] = await db.select().from(materials).where(sql`${materials.name} ilike '1/2" GI ELBOW'`).limit(1);
  const [sup] = await db.select().from(users).where(eq(users.role, "supervisor")).limit(1);
  const by = async (id: string) => Object.fromEntries((await allEntries(id)).map((e) => [e.materialId === pipe.id ? "pipe" : e.materialId === saddle.id ? "saddle" : "elbow", e.plumberId === plumberA.id ? "A" : "B"]));
  const gi = { fittingsAccessories: { materials: { [elbow.name]: "3" } } };
  const fittings = { mdpeFittings: { materials: { [saddle.name]: "1" } } };
  const c = await newCustomer({ ...gi, ...fittings, lmcPipelineWork: { ...gc("4", "4"), gcPlumberId: plumberB.id, gcSupervisorId: sup.id } });
  check("GC1 new customer: GI from A, pipe and saddle from B", JSON.stringify(Object.entries(await by(c.id)).sort()) === JSON.stringify([["elbow", "A"], ["pipe", "B"], ["saddle", "B"]]), await by(c.id));
  check("GC1 the GC supervisor is on the GC entries only", (await allEntries(c.id)).every((e) => (e.supervisorId === sup.id) === (e.materialId !== elbow.id)));
  check("GC1 the message names both", c.stockEntry?.plumberName === plumberA.name && c.stockEntry?.gcPlumberName === plumberB.name, c.stockEntry);
  const ids = async () => (await allEntries(c.id)).map((e) => e.id).sort().join();
  const before = await ids();
  await update(c.id, { fittingsAccessories: { materials: { [elbow.name]: "4" } } });
  check("GC2 a GI change leaves the GC entries as they are", (await allEntries(c.id)).filter((e) => e.materialId !== elbow.id).every((e) => before.includes(e.id)) && (await by(c.id)).elbow === "A");
  await update(c.id, { lmcPipelineWork: { fourMetresUnderGc: "5" } });
  check("GC3 metres changed without naming the GC plumber (mobile): still B, 9 m", (await by(c.id)).pipe === "B" && Number((await pipeEntries(c.id))[0].quantity) === 9, await by(c.id));
  await update(c.id, { lmcPipelineWork: { gcSupervisorId: "" } });
  check("GC4 supervisor cleared: off the entries", (await allEntries(c.id)).every((e) => !e.supervisorId) && (await by(c.id)).pipe === "B");
  await update(c.id, { lmcPipelineWork: { gcPlumberId: "" } });
  check("GC5 GC plumber cleared: all A, nothing twice", JSON.stringify(await by(c.id)) .match(/"B"/) === null && (await allEntries(c.id)).length === 3, await by(c.id));
  // The dialog: GC plumber picked there is kept on the customer.
  const preview = await stockFromDrawing(c.id, [], false, me, { plumberId: plumberA.id, gcPlumberId: plumberB.id });
  check("GC6 preview names whose balance, and changes nothing", preview.hasGc && preview.rows.find((r) => r.materialId === saddle.id)?.plumberName === plumberB.name && !JSON.stringify(await by(c.id)).includes("B"), preview.rows);
  await stockFromDrawing(c.id, [], true, me, { plumberId: plumberA.id, gcPlumberId: plumberB.id, gcSupervisorId: sup.id });
  const [row] = await db.select().from(customers).where(eq(customers.id, c.id));
  check("GC6 confirm: GC to B, kept on the customer with the names", (await by(c.id)).pipe === "B" && (await by(c.id)).elbow === "A" && row.lmcPipelineWork?.gcPlumberName === plumberB.name && row.lmcPipelineWork?.gcSupervisorName === sup.name && row.lmcPipelineWork?.fourMetresUnderGc === "5", row.lmcPipelineWork);
  const kept = await ids();
  await update(c.id, { mobileNumber: "7777777777" });
  await stockFromDrawing(c.id, [], true, me, { plumberId: plumberA.id });
  check("GC7 saved / entered again: nothing moves", (await ids()) === kept);
}
{
  const c = await newCustomer({ plumberId: undefined, lmcPipelineWork: { ...gc("4", "4"), gcPlumberId: plumberB.id }, mdpeFittings: { materials: { [saddle.name]: "1" } } });
  check("GC8 no customer plumber: the GC still goes to B", (await allEntries(c.id)).length === 2 && (await allEntries(c.id)).every((e) => e.plumberId === plumberB.id) && c.stockEntry?.state === "entered", c.stockEntry);
}
{
  const c = await oldCustomer("4", "4");
  const r = await update(c.id, { lmcPipelineWork: { gcPlumberId: plumberB.id } });
  check("GC9 old customer, GC plumber named: pipe not swept in, but said", (await pipeEntries(c.id)).length === 0 && r.stockEntry?.pipeNotEntered === pipe.name, r.stockEntry);
}

console.log(failures ? `\n${failures} of ${checks} FAILED` : `\nALL ${checks} PASSED`);
process.exit(failures ? 1 : 0);
