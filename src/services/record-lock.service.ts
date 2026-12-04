import { eq } from "drizzle-orm";
import { getDb } from "@db";
import { users } from "@db/schema";

/** Refuse a change to a locked bill / expense - for everyone, admins included. */
export function assertUnlocked(record: { lockedAt: Date | null }, label: string) {
  if (record.lockedAt) throw new Error(`This ${label} is locked. An admin must unlock it before it can be changed.`);
}

/** Column values that lock or unlock a record (the name is kept as text, so it survives the user's deletion). */
export async function lockValues(locked: boolean, userId: string) {
  if (!locked) return { lockedAt: null, lockedByName: null };
  const [user] = await getDb().select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  return { lockedAt: new Date(), lockedByName: user?.name ?? null };
}
