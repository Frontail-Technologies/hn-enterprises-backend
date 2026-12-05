-- The customer's GI isometric drawing (pipe runs and items as steps; drawn as an SVG sheet in the panel).
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "isometric_drawing" jsonb;
