ALTER TABLE "bill_payments"
  ADD COLUMN IF NOT EXISTS "reference_number" text;
