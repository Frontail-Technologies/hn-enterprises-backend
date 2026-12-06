import { randomInt } from "node:crypto";
import { and, desc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { getDb } from "@db";
import { bills, customers, payments, projects, recordLockPins, recordLocks, recordUnlockGrants, users, type LockableType } from "@db/schema";
import { hashPassword, verifyPassword } from "@utils";

/**
 * Admin locks on customers, projects, bills and expenses. A locked record can't be
 * changed by anyone. An admin generates a one-time PIN (record_lock_pins) when a
 * supervisor needs to edit it: the PIN works once, within PIN_VALID_MINUTES, and
 * opens the record for that supervisor for the lock's time (record_unlock_grants).
 * Deleting a locked record always needs an admin to unlock it first.
 */

const TABLES = { customer: customers, project: projects, bill: bills, expense: payments } as const;
const LABELS: Record<LockableType, string> = { customer: "customer", project: "project", bill: "bill", expense: "expense" };

/** How long a correct PIN can open a record (minutes); the admin picks one when locking. */
export const EDIT_MINUTE_CHOICES = [5, 15, 30, 60, 120] as const;
const MAX_ATTEMPTS = 5;
const BLOCK_MINUTES = 15;
/** A generated PIN not used within this time stops working. */
export const PIN_VALID_MINUTES = 30;
const PIN_PATTERN = /^\d{6}$/;

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

async function lockState(type: LockableType, id: string) {
  const table = TABLES[type];
  const [row] = await getDb()
    .select({ lockedAt: table.lockedAt, lockedByName: table.lockedByName })
    .from(table)
    .where(eq(table.id, id))
    .limit(1);
  if (!row) throw new Error(`${capitalize(LABELS[type])} not found`);
  return row;
}

/** Until when this user may edit the locked record (opened with its PIN), or null. */
export async function openUntil(type: LockableType, id: string, userId: string) {
  const [grant] = await getDb()
    .select({ expiresAt: recordUnlockGrants.expiresAt })
    .from(recordUnlockGrants)
    .where(
      and(
        eq(recordUnlockGrants.recordType, type),
        eq(recordUnlockGrants.recordId, id),
        eq(recordUnlockGrants.userId, userId),
        gt(recordUnlockGrants.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(recordUnlockGrants.expiresAt))
    .limit(1);
  return grant?.expiresAt ?? null;
}

function lockedMessage(type: LockableType, lockedByName: string | null) {
  return `This ${LABELS[type]} is locked${lockedByName ? ` by ${lockedByName}` : ""}. Ask an admin for a PIN to edit it, or to unlock it.`;
}

/**
 * Refuses a change to a locked record unless this user opened it with its PIN.
 * Pass the record when it is already loaded. Returns true when the record is
 * locked but open for this user (callers that also guard their UPDATE with
 * "locked_at IS NULL" drop that guard then).
 */
export async function assertEditable(
  type: LockableType,
  id: string,
  userId: string,
  record?: { lockedAt: Date | null; lockedByName?: string | null },
) {
  const state = record ?? (await lockState(type, id));
  if (!state.lockedAt) return false;
  if (await openUntil(type, id, userId)) return true;
  throw new Error(lockedMessage(type, state.lockedByName ?? null));
}

/** Deleting needs the record unlocked by an admin; a PIN only opens it for editing. */
export function assertUnlocked(record: { lockedAt: Date | null; lockedByName?: string | null }, label: string) {
  if (record.lockedAt) throw new Error(`This ${label} is locked. An admin must unlock it before it can be deleted or changed this way.`);
}

/** Column values that lock or unlock a record (the name is kept as text, so it survives the user's deletion). */
export async function lockValues(locked: boolean, userId: string) {
  if (!locked) return { lockedAt: null, lockedByName: null };
  const [user] = await getDb().select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  return { lockedAt: new Date(), lockedByName: user?.name ?? null };
}

export type LockOptions = { editMinutes?: number };

export const recordLockService = {
  /** Lock (a PIN will open it for `editMinutes`) or unlock. Admins only (the routes check the role). */
  async setLocked(type: LockableType, id: string, locked: boolean, userId: string, options: LockOptions = {}) {
    const editMinutes = options.editMinutes ?? 15;
    if (locked && !(EDIT_MINUTE_CHOICES as readonly number[]).includes(editMinutes)) {
      throw new Error(`The time must be one of ${EDIT_MINUTE_CHOICES.join(", ")} minutes`);
    }
    const table = TABLES[type];
    const values = await lockValues(locked, userId);

    return getDb().transaction(async (tx) => {
      const [row] = await tx.update(table).set(values).where(eq(table.id, id)).returning({ id: table.id });
      if (!row) throw new Error(`${capitalize(LABELS[type])} not found`);
      // A new lock (or an unlock) ends every open edit and every PIN not used yet.
      await tx.delete(recordUnlockGrants).where(and(eq(recordUnlockGrants.recordType, type), eq(recordUnlockGrants.recordId, id)));
      await tx.delete(recordLockPins).where(and(eq(recordLockPins.recordType, type), eq(recordLockPins.recordId, id)));
      await tx.delete(recordLocks).where(and(eq(recordLocks.recordType, type), eq(recordLocks.recordId, id)));
      if (locked) await tx.insert(recordLocks).values({ recordType: type, recordId: id, editMinutes, createdBy: userId });
      return { locked, lockedAt: values.lockedAt, lockedByName: values.lockedByName, editMinutes: locked ? editMinutes : null };
    });
  },

  /**
   * Lock or unlock many records at once (the list's checkboxes). Records already in that
   * state are left alone. Returns the ids changed, with each one's project (for the
   * activity feed). PINs stay per record. Access is checked by the route.
   */
  async setLockedMany(type: LockableType, ids: string[], locked: boolean, userId: string, options: LockOptions = {}) {
    const editMinutes = options.editMinutes ?? 15;
    if (locked && !(EDIT_MINUTE_CHOICES as readonly number[]).includes(editMinutes)) {
      throw new Error(`The time must be one of ${EDIT_MINUTE_CHOICES.join(", ")} minutes`);
    }
    const table = TABLES[type];
    const values = await lockValues(locked, userId);
    const changed: string[] = [];
    const db = getDb();
    for (let start = 0; start < ids.length; start += 1000) {
      const chunk = ids.slice(start, start + 1000);
      await db.transaction(async (tx) => {
        const rows = await tx
          .update(table)
          .set(values)
          .where(and(inArray(table.id, chunk), locked ? isNull(table.lockedAt) : isNotNull(table.lockedAt)))
          .returning({ id: table.id });
        const done = rows.map((row) => row.id);
        if (!done.length) return;
        const ofThese = <T extends typeof recordUnlockGrants | typeof recordLockPins | typeof recordLocks>(t: T) =>
          and(eq(t.recordType, type), inArray(t.recordId, done));
        await tx.delete(recordUnlockGrants).where(ofThese(recordUnlockGrants));
        await tx.delete(recordLockPins).where(ofThese(recordLockPins));
        await tx.delete(recordLocks).where(ofThese(recordLocks));
        if (locked) {
          await tx.insert(recordLocks).values(done.map((recordId) => ({ recordType: type, recordId, editMinutes, createdBy: userId })));
        }
        changed.push(...done);
      });
    }
    return { changed, editMinutes: locked ? editMinutes : null };
  },

  /**
   * A new one-time PIN for a locked record (admins). It works once, within PIN_VALID_MINUTES,
   * and only for `forUserId` when given. The PIN itself is returned only here; it is stored hashed.
   */
  async generatePin(type: LockableType, id: string, adminId: string, forUserId?: string | null) {
    const state = await lockState(type, id);
    if (!state.lockedAt) throw new Error(`This ${LABELS[type]} isn't locked`);
    let forUserName: string | null = null;
    if (forUserId) {
      const [person] = await getDb().select({ name: users.name, role: users.role }).from(users).where(eq(users.id, forUserId)).limit(1);
      if (!person) throw new Error("That person was not found");
      forUserName = person.name;
    }
    const pin = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expiresAt = new Date(Date.now() + PIN_VALID_MINUTES * 60000);
    await getDb()
      .insert(recordLockPins)
      .values({ recordType: type, recordId: id, pinHash: await hashPassword(pin), forUserId: forUserId || null, expiresAt, createdBy: adminId });
    return { pin, expiresAt, forUserName };
  },

  /** A supervisor opens a locked record with a one-time PIN: they may edit it for the lock's time. */
  async openWithPin(type: LockableType, id: string, pin: string, userId: string) {
    const state = await lockState(type, id);
    if (!state.lockedAt) return { openUntil: null as Date | null, alreadyUnlocked: true };
    const db = getDb();
    const ofRecord = and(eq(recordLocks.recordType, type), eq(recordLocks.recordId, id));
    let [lock] = await db.select().from(recordLocks).where(ofRecord).limit(1);
    if (!lock) {
      // Locked before PINs existed: give it the default settings.
      [lock] = await db.insert(recordLocks).values({ recordType: type, recordId: id }).returning();
    }

    const now = new Date();
    if (lock.blockedUntil && lock.blockedUntil > now) {
      const minutes = Math.max(1, Math.ceil((lock.blockedUntil.getTime() - now.getTime()) / 60000));
      throw new Error(`Too many wrong PINs. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`);
    }

    // PINs still open to this user: not used, not expired, for anyone or for them.
    const candidates = PIN_PATTERN.test(pin)
      ? await db
          .select({ id: recordLockPins.id, pinHash: recordLockPins.pinHash })
          .from(recordLockPins)
          .where(
            and(
              eq(recordLockPins.recordType, type),
              eq(recordLockPins.recordId, id),
              isNull(recordLockPins.usedAt),
              gt(recordLockPins.expiresAt, now),
              or(isNull(recordLockPins.forUserId), eq(recordLockPins.forUserId, userId)),
            ),
          )
      : [];
    let matched: string | null = null;
    for (const candidate of candidates) {
      if (await verifyPassword(pin, candidate.pinHash)) {
        matched = candidate.id;
        break;
      }
    }

    if (!matched) {
      const attempts = lock.failedAttempts + 1;
      const blocked = attempts >= MAX_ATTEMPTS;
      await db
        .update(recordLocks)
        .set({ failedAttempts: blocked ? 0 : attempts, blockedUntil: blocked ? new Date(now.getTime() + BLOCK_MINUTES * 60000) : lock.blockedUntil })
        .where(ofRecord);
      throw new Error(
        blocked
          ? `Wrong PIN. Too many wrong tries - PIN entry is blocked for ${BLOCK_MINUTES} minutes.`
          : `Wrong or used PIN. ${MAX_ATTEMPTS - attempts} ${MAX_ATTEMPTS - attempts === 1 ? "try" : "tries"} left.`,
      );
    }

    // Used once: a second person (or a second time) needs a new PIN.
    const claimed = await db
      .update(recordLockPins)
      .set({ usedAt: now, usedBy: userId })
      .where(and(eq(recordLockPins.id, matched), isNull(recordLockPins.usedAt)))
      .returning({ id: recordLockPins.id });
    if (!claimed.length) throw new Error("That PIN was just used. Ask an admin for a new one.");

    const expiresAt = new Date(now.getTime() + lock.editMinutes * 60000);
    await db.update(recordLocks).set({ failedAttempts: 0, blockedUntil: null }).where(ofRecord);
    await db.insert(recordUnlockGrants).values({ recordType: type, recordId: id, userId, expiresAt });
    return { openUntil: expiresAt, alreadyUnlocked: false };
  },

  /** What the apps show: locked or not, by whom, how long a PIN opens it, and until when it is open for this user. */
  async status(type: LockableType, id: string, userId: string) {
    const state = await lockState(type, id);
    if (!state.lockedAt) return { locked: false, lockedAt: null, lockedByName: null, editMinutes: null, openUntil: null };
    const [lock] = await getDb()
      .select({ editMinutes: recordLocks.editMinutes })
      .from(recordLocks)
      .where(and(eq(recordLocks.recordType, type), eq(recordLocks.recordId, id)))
      .limit(1);
    return {
      locked: true,
      lockedAt: state.lockedAt,
      lockedByName: state.lockedByName,
      editMinutes: lock?.editMinutes ?? 15,
      openUntil: await openUntil(type, id, userId),
    };
  },
};
