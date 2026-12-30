-- A client (RA) bill's number is unique within its project: "RO-01 OF RA-01" of two projects are two
-- bills. Our own and HN bills keep one number per type. Nothing is changed in the rows.
CREATE UNIQUE INDEX IF NOT EXISTS "bills_own_type_number_idx" ON "bills" ("bill_type", "normalized_bill_number") WHERE "bill_type" <> 'client';
CREATE UNIQUE INDEX IF NOT EXISTS "bills_client_project_number_idx" ON "bills" ("project_id", "normalized_bill_number") WHERE "bill_type" = 'client';
DROP INDEX IF EXISTS "bills_type_normalized_bill_number_idx";
