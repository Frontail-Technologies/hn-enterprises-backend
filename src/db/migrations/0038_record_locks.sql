-- Row lock on bills and expenses: a locked record can't be edited or deleted until an admin unlocks it.
ALTER TABLE "bills" ADD COLUMN IF NOT EXISTS "locked_at" timestamp with time zone;
ALTER TABLE "bills" ADD COLUMN IF NOT EXISTS "locked_by_name" text;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "locked_at" timestamp with time zone;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "locked_by_name" text;
