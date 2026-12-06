import { lt } from "drizzle-orm";
import { getDb } from "@db";
import { activityEvents } from "@db/schema";

/** Recent Activity keeps this many days; older entries are deleted. (The audit log is kept.) */
export const ACTIVITY_RETENTION_DAYS = 30;
const EVERY_MS = 6 * 60 * 60 * 1000;

/** Deletes Recent Activity entries older than ACTIVITY_RETENTION_DAYS. Returns how many. */
export async function pruneOldActivity() {
  const cutoff = new Date(Date.now() - ACTIVITY_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const deleted = await getDb()
    .delete(activityEvents)
    .where(lt(activityEvents.occurredAt, cutoff))
    .returning({ id: activityEvents.id });
  return deleted.length;
}

/** Runs the clean-up a minute after start, then every 6 hours. Failures are logged, never thrown. */
export function startActivityRetention() {
  const run = async () => {
    try {
      const count = await pruneOldActivity();
      if (count) console.log(`[activity] deleted ${count} entries older than ${ACTIVITY_RETENTION_DAYS} days`);
    } catch (error) {
      console.error("[activity] clean-up failed", error);
    }
  };
  setTimeout(() => {
    void run();
    setInterval(() => void run(), EVERY_MS);
  }, 60 * 1000);
}
