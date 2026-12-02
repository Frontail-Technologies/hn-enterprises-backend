DO $$ BEGIN
  CREATE TYPE "public"."bill_type" AS ENUM ('standard', 'hn');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "bills"
  ADD COLUMN IF NOT EXISTS "bill_type" "bill_type" DEFAULT 'standard' NOT NULL;

DROP INDEX IF EXISTS "bills_normalized_bill_number_idx";

CREATE UNIQUE INDEX IF NOT EXISTS "bills_type_normalized_bill_number_idx"
  ON "bills" USING btree ("bill_type", "normalized_bill_number");

CREATE INDEX IF NOT EXISTS "bills_type_idx"
  ON "bills" USING btree ("bill_type");
