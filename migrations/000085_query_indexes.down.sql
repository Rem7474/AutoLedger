CREATE INDEX IF NOT EXISTS idx_charges_missing_cost ON charge_logs(vehicle_id) WHERE cost IS NULL;
CREATE INDEX IF NOT EXISTS idx_drives_vehicle_start ON drives(vehicle_id, start_time DESC);
CREATE INDEX IF NOT EXISTS idx_charges_vehicle_date ON charge_logs(vehicle_id, date DESC);

DROP INDEX IF EXISTS idx_charges_cost_to_review;
