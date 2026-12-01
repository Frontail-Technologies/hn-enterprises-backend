-- Survey choice lists in Masters (Meter Placement, Pipeline Route, Reason).
-- Run this file first, then 0035 (a new enum value can only be used after it is committed).
ALTER TYPE "master_value_category" ADD VALUE IF NOT EXISTS 'meter_placements';
ALTER TYPE "master_value_category" ADD VALUE IF NOT EXISTS 'pipeline_routes';
ALTER TYPE "master_value_category" ADD VALUE IF NOT EXISTS 'survey_reasons';
