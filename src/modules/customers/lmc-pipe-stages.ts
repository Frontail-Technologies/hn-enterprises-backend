import type { lmcPipeStatusEnum } from "@db/schema";

type PipeStatus = (typeof lmcPipeStatusEnum.enumValues)[number];

/**
 * A LMC pipe goes laying -> testing -> purging. Each stage has its own statuses (the
 * columns share one Postgres enum, so this is where they are kept apart):
 *   laying:  not_started, in_progress, laying_completed, not_required, on_hold
 *   testing: testing_pending (or not_started), in_progress, testing_completed (passed),
 *            testing_failed, not_required, on_hold
 *   purging: not_started, in_progress, purging_completed, not_required, on_hold
 * A date marks its stage done (unless the test failed); a stage can only move on once
 * the one before it is done (or not required).
 */
const LAYING = new Set<PipeStatus>(["not_started", "in_progress", "laying_completed", "not_required", "on_hold"]);
const TESTING = new Set<PipeStatus>(["not_started", "testing_pending", "in_progress", "testing_completed", "testing_failed", "not_required", "on_hold"]);
const PURGING = new Set<PipeStatus>(["not_started", "in_progress", "purging_completed", "not_required", "on_hold"]);
const NOT_YET = new Set<PipeStatus>(["not_started", "testing_pending", "in_progress"]);

const SIZE_LABEL = (size: string) => (size === "other" ? "Other" : size.replace("_mm", " mm"));

export function pipeStages(record: {
  pipeSize: string;
  layingDate?: string | null;
  testingDate?: string | null;
  purgingDate?: string | null;
  layingStatus?: PipeStatus | null;
  testingStatus?: PipeStatus | null;
  purgingStatus?: PipeStatus | null;
}) {
  let layingStatus: PipeStatus = record.layingStatus ?? "not_started";
  let testingStatus: PipeStatus = record.testingStatus ?? "not_started";
  let purgingStatus: PipeStatus = record.purgingStatus ?? "not_started";
  const pipe = `${SIZE_LABEL(record.pipeSize)} pipe`;

  if (!LAYING.has(layingStatus)) throw new Error(`${pipe}: "${layingStatus}" is not a laying status`);
  if (!TESTING.has(testingStatus)) throw new Error(`${pipe}: "${testingStatus}" is not a testing status`);
  if (!PURGING.has(purgingStatus)) throw new Error(`${pipe}: "${purgingStatus}" is not a purging status`);

  // A date means that stage is done.
  if (record.layingDate && NOT_YET.has(layingStatus)) layingStatus = "laying_completed";
  if (record.testingDate && NOT_YET.has(testingStatus)) testingStatus = "testing_completed";
  if (record.purgingDate && NOT_YET.has(purgingStatus)) purgingStatus = "purging_completed";

  const layingDone = layingStatus === "laying_completed" || layingStatus === "not_required";
  const testingDone = testingStatus === "testing_completed" || testingStatus === "not_required";
  if (["in_progress", "testing_completed", "testing_failed"].includes(testingStatus) && !layingDone) {
    throw new Error(`${pipe}: testing can start only after laying is completed`);
  }
  if (["in_progress", "purging_completed"].includes(purgingStatus) && !testingDone) {
    throw new Error(`${pipe}: purging can start only after testing has passed`);
  }
  return { layingStatus, testingStatus, purgingStatus };
}
