-- "Regulator Pressures" master list (Masters screen), used by the customer
-- Regulator Pressure selector. Run this file first, then 0033 (a new enum
-- value can only be used after it is committed).
ALTER TYPE "master_value_category" ADD VALUE IF NOT EXISTS 'regulator_pressures';
