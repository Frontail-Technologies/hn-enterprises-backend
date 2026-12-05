-- Admin locks opened by one-time PINs: customers and projects can be locked like bills and expenses.
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "locked_at" timestamp with time zone;
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "locked_by_name" text;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "locked_at" timestamp with time zone;
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "locked_by_name" text;

-- A lock's settings: how long a PIN opens the record, and the wrong-PIN counter.
CREATE TABLE IF NOT EXISTS "record_locks" (
  "record_type" text NOT NULL,
  "record_id" uuid NOT NULL,
  "edit_minutes" integer DEFAULT 15 NOT NULL,
  "failed_attempts" integer DEFAULT 0 NOT NULL,
  "blocked_until" timestamp with time zone,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("record_type", "record_id")
);

-- One-time PINs an admin generates (hashed): each works once, before it expires, optionally for one supervisor.
CREATE TABLE IF NOT EXISTS "record_lock_pins" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "record_type" text NOT NULL,
  "record_id" uuid NOT NULL,
  "pin_hash" text NOT NULL,
  "for_user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "used_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "record_lock_pins_record_idx" ON "record_lock_pins" ("record_type", "record_id");

-- Who opened a locked record with its PIN, and until when they may edit it.
CREATE TABLE IF NOT EXISTS "record_unlock_grants" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "record_type" text NOT NULL,
  "record_id" uuid NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "record_unlock_grants_record_user_idx" ON "record_unlock_grants" ("record_type", "record_id", "user_id");
