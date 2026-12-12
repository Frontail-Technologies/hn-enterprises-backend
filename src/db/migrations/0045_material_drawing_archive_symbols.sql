-- Materials: archive instead of delete once used; how the material is drawn on the isometric sheet.
ALTER TABLE "materials" ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone;
ALTER TABLE "materials" ADD COLUMN IF NOT EXISTS "drawing" jsonb;

-- Uploaded drawing symbols (the built-in ones live in the app's code).
CREATE TABLE IF NOT EXISTS "drawing_symbols" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "file_url" text NOT NULL,
  "turns" boolean DEFAULT false NOT NULL,
  "scale" numeric(4, 2) DEFAULT 1 NOT NULL,
  "tint" text DEFAULT 'asImage' NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
