-- Client billing (RA bills in the client's SAP BILL format).
-- A project's contract details for the bill header (LOA / RO, client PAN / GSTIN, GST / TDS %).
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "contract" jsonb;
-- An HDD shot's laying report row: report no, open cut, fittings, PCC, commissioning date.
ALTER TABLE "hdd_shots" ADD COLUMN IF NOT EXISTS "laying" jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Route / pole markers, valve chambers and PE valves put in (MARKER SUMMARY sheet).
CREATE TABLE IF NOT EXISTS "project_markers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "date" text,
  "location" text NOT NULL,
  "latitude" numeric(10, 6),
  "longitude" numeric(10, 6),
  "counts" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "pcc" numeric(12, 2),
  "remarks" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "project_markers_project_idx" ON "project_markers" ("project_id", "date");

-- Material issued by the client (SIV SUMMARY sheet).
CREATE TABLE IF NOT EXISTS "project_sivs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "date" text,
  "siv_no" text NOT NULL,
  "quantities" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "remarks" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "project_sivs_project_idx" ON "project_sivs" ("project_id", "date");

-- The contract's schedule of rates (AOM / AOP items with their stage break-ups).
CREATE TABLE IF NOT EXISTS "client_sor_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "sort_order" integer NOT NULL DEFAULT 0,
  "code" text NOT NULL DEFAULT '',
  "title" text NOT NULL DEFAULT '',
  "description" text,
  "unit" text,
  "sor_qty" numeric(14, 3),
  "ro_qty" numeric(14, 3),
  "rate" numeric(14, 2),
  "breakups" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "client_sor_items_project_idx" ON "client_sor_items" ("project_id", "sort_order");

-- RA bills raised to the client.
CREATE TABLE IF NOT EXISTS "client_ra_bills" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "sequence" integer NOT NULL,
  "ra_no" text NOT NULL,
  "period_from" text NOT NULL,
  "period_to" text NOT NULL,
  "invoice_no" text,
  "invoice_date" text,
  "status" text NOT NULL DEFAULT 'draft',
  "overrides" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "snapshot" jsonb,
  "total_excl_gst" numeric(16, 2),
  "gst" numeric(16, 2),
  "total_incl_gst" numeric(16, 2),
  "net_payable" numeric(16, 2),
  "ledger_bill_id" uuid REFERENCES "bills"("id") ON DELETE SET NULL,
  "submitted_at" timestamp with time zone,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "client_ra_bills_project_seq_idx" ON "client_ra_bills" ("project_id", "sequence");
