-- Marks placed on the Network Map (ball valves, notes, chambers, markers): what it is, its size and line.
ALTER TABLE "project_markers" ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'marker';
ALTER TABLE "project_markers" ADD COLUMN IF NOT EXISTS "size" text;
ALTER TABLE "project_markers" ADD COLUMN IF NOT EXISTS "line_id" uuid REFERENCES "mdpe_lines"("id") ON DELETE SET NULL;
ALTER TABLE "project_markers" ALTER COLUMN "location" SET DEFAULT '';
