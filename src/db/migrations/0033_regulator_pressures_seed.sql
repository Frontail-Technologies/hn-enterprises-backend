-- Seed "Regulator Pressures": 21 mbar (to the home) and 100 mbar (service regulator). Safe to re-run.
INSERT INTO master_values (category, value, normalized_value, status)
VALUES
  ('regulator_pressures'::master_value_category, '21 mbar', '21 mbar', 'active'::master_value_status),
  ('regulator_pressures'::master_value_category, '100 mbar', '100 mbar', 'active'::master_value_status)
ON CONFLICT DO NOTHING;
