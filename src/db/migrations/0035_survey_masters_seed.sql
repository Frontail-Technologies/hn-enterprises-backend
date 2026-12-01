-- Seed the survey choice lists. Safe to re-run.
INSERT INTO master_values (category, value, normalized_value, status)
VALUES
  ('meter_placements'::master_value_category, 'Outside Wall', 'outside wall', 'active'::master_value_status),
  ('meter_placements'::master_value_category, 'Kitchen', 'kitchen', 'active'::master_value_status),
  ('meter_placements'::master_value_category, 'Balcony', 'balcony', 'active'::master_value_status),
  ('meter_placements'::master_value_category, 'Staircase / Lobby', 'staircase / lobby', 'active'::master_value_status),
  ('meter_placements'::master_value_category, 'Terrace', 'terrace', 'active'::master_value_status),
  ('pipeline_routes'::master_value_category, 'External Wall (Riser)', 'external wall (riser)', 'active'::master_value_status),
  ('pipeline_routes'::master_value_category, 'Along Compound Wall', 'along compound wall', 'active'::master_value_status),
  ('pipeline_routes'::master_value_category, 'Underground', 'underground', 'active'::master_value_status),
  ('pipeline_routes'::master_value_category, 'Terrace', 'terrace', 'active'::master_value_status),
  ('survey_reasons'::master_value_category, 'Customer Not Available', 'customer not available', 'active'::master_value_status),
  ('survey_reasons'::master_value_category, 'Customer Refused', 'customer refused', 'active'::master_value_status),
  ('survey_reasons'::master_value_category, 'Site Not Ready', 'site not ready', 'active'::master_value_status),
  ('survey_reasons'::master_value_category, 'NOC / Permission Pending', 'noc / permission pending', 'active'::master_value_status),
  ('survey_reasons'::master_value_category, 'Technical Issue', 'technical issue', 'active'::master_value_status)
ON CONFLICT DO NOTHING;
