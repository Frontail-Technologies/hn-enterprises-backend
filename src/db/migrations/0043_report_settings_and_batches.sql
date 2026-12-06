-- Reports: per-project paperwork settings, and reports made for a group of customers.
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "report_settings" jsonb;

CREATE TABLE IF NOT EXISTS "report_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "template_id" text NOT NULL,
  "kind" text NOT NULL,
  "name" text NOT NULL,
  "customer_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "inputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "report_batches_project_idx" ON "report_batches" ("project_id", "created_at");
