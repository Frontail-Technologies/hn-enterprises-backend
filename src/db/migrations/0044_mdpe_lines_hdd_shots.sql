-- MDPE lines (roads / sections of the network) and their HDD shots (bore plan sheets).
CREATE TABLE IF NOT EXISTS "mdpe_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "location" text,
  "area" text,
  "pipe_size" text,
  "total_length_metres" numeric(12, 2),
  "hdd_length_metres" numeric(12, 2),
  "po_number" text,
  "po_date" text,
  "status" text DEFAULT 'in_progress' NOT NULL,
  "notes" text,
  "graph" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "mdpe_lines_project_idx" ON "mdpe_lines" ("project_id", "created_at");

CREATE TABLE IF NOT EXISTS "hdd_shots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "line_id" uuid NOT NULL REFERENCES "mdpe_lines"("id") ON DELETE cascade,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "shot_no" text NOT NULL,
  "date" text,
  "pipe_size" text,
  "chainage_from" text,
  "chainage_to" text,
  "entry_lat" numeric(10, 6),
  "entry_lng" numeric(10, 6),
  "exit_lat" numeric(10, 6),
  "exit_lng" numeric(10, 6),
  "rod_length_metres" numeric(6, 2) DEFAULT 3 NOT NULL,
  "rods" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "params" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "plan" jsonb DEFAULT '{"landmarks":[]}'::jsonb NOT NULL,
  "sheet" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_by_name" text,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "updated_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "hdd_shots_line_idx" ON "hdd_shots" ("line_id", "created_at");
CREATE INDEX IF NOT EXISTS "hdd_shots_project_idx" ON "hdd_shots" ("project_id");

-- (Added before 0044 went live: the line's AS GRAPH details; harmless where the table already has it.)
ALTER TABLE "mdpe_lines" ADD COLUMN IF NOT EXISTS "graph" jsonb DEFAULT '{}'::jsonb NOT NULL;
