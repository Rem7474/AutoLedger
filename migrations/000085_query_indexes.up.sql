-- Align the partial index on charge_logs with ChargeCostToReviewSQL (migration 79 added
-- cost_reviewed_at for unconfirmed zero-cost TeslaMate charges) and drop two legacy non-partial
-- indexes superseded by idx_drives_active_vehicle_start and idx_charges_active_vehicle_date.

CREATE INDEX IF NOT EXISTS idx_charges_cost_to_review
    ON charge_logs (vehicle_id, date DESC)
    WHERE deleted_upstream_at IS NULL
      AND (cost IS NULL OR (origin = 'TESLAMATE' AND cost_source = 'TESLAMATE' AND cost = 0 AND cost_reviewed_at IS NULL));

DROP INDEX IF EXISTS idx_charges_missing_cost;
DROP INDEX IF EXISTS idx_drives_vehicle_start;
DROP INDEX IF EXISTS idx_charges_vehicle_date;
