package database

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

// Charging session ingestion and manual charge entries.
// UpsertTeslaMateCharge inserts or refreshes a TeslaMate charge. A cost entered manually is never overwritten.
func (r *Repository) UpsertTeslaMateCharge(ctx context.Context, c *models.ChargeLog) (bool, error) {
	query := `
		INSERT INTO charge_logs (
			vehicle_id, teslamate_charge_id, date, end_date,
			address, kwh_added, kwh_used, cost, cost_source, currency, odometer, is_manual,
			start_battery_level, end_battery_level, outside_temp_c, origin, external_id
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'TESLAMATE', $9, $10, FALSE, $11, $12, $13, 'TESLAMATE', ($2::int)::text)
		ON CONFLICT (vehicle_id, teslamate_charge_id) DO UPDATE
		SET date = EXCLUDED.date,
		    end_date = EXCLUDED.end_date,
		    address = EXCLUDED.address,
		    kwh_added = EXCLUDED.kwh_added,
		    kwh_used = EXCLUDED.kwh_used,
		    cost = CASE WHEN charge_logs.cost_source = 'MANUAL' THEN charge_logs.cost ELSE EXCLUDED.cost END,
		    currency = CASE WHEN charge_logs.cost_source = 'MANUAL' THEN charge_logs.currency ELSE EXCLUDED.currency END,
		    odometer = EXCLUDED.odometer,
		    start_battery_level = EXCLUDED.start_battery_level,
		    end_battery_level = EXCLUDED.end_battery_level,
		    outside_temp_c = EXCLUDED.outside_temp_c,
		    deleted_upstream_at = NULL
		RETURNING id, (xmax = 0) AS is_inserted;
	`
	var isInserted bool
	err := r.pool.QueryRow(ctx, query,
		c.VehicleID, c.TeslaMateChargeID, c.Date, c.EndDate,
		c.Address, c.KwhAdded, c.KwhUsed, c.Cost, c.Currency, c.Odometer,
		c.StartBatteryLevel, c.EndBatteryLevel, c.OutsideTempC,
	).Scan(&c.ID, &isInserted)
	return isInserted, err
}

func (r *Repository) GetLatestTeslaMateChargeDate(ctx context.Context, vehicleID string) (*time.Time, error) {
	query := `
		SELECT date
		FROM charge_logs
		WHERE vehicle_id = $1 AND teslamate_charge_id IS NOT NULL AND deleted_upstream_at IS NULL
		ORDER BY date DESC
		LIMIT 1;
	`
	var t time.Time
	err := r.pool.QueryRow(ctx, query, vehicleID).Scan(&t)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	return &t, nil
}

var chargeSelectColumns = `
	c.id, c.vehicle_id, c.teslamate_charge_id, c.date, c.end_date,
	c.address, c.kwh_added, c.kwh_used, c.cost, c.cost_source, c.currency, c.fx_rate, c.odometer, c.is_manual, c.notes,
	c.document_id, doc.filename, c.created_at, c.origin, c.place_id::text, c.version,
	(` + ChargeCostToReviewSQL("c") + `) AS cost_to_review, c.cost_reviewed_at,
	c.start_battery_level, c.end_battery_level
`

func scanCharge(row pgx.Row, c *models.ChargeLog) error {
	return row.Scan(
		&c.ID, &c.VehicleID, &c.TeslaMateChargeID, &c.Date, &c.EndDate,
		&c.Address, &c.KwhAdded, &c.KwhUsed, &c.Cost, &c.CostSource, &c.Currency, &c.FxRate, &c.Odometer,
		&c.IsManual, &c.Notes,
		&c.DocumentID, &c.DocumentFilename,
		&c.CreatedAt, &c.Origin, &c.PlaceID, &c.Version, &c.CostToReview, &c.CostReviewedAt,
		&c.StartBatteryLevel, &c.EndBatteryLevel,
	)
}

// ChargeUnconfirmedZeroSQL is true for a synchronised charge priced 0 that the owner did not confirm as free.
// TeslaMate reports a cost it does not know as 0, like a charge that really was free; a 0 typed in AutoLedger,
// imported or sent by a webhook is deliberate. The alias is the one of charge_logs in the query, empty for none.
func ChargeUnconfirmedZeroSQL(alias string) string {
	p := alias
	if p != "" {
		p += "."
	}
	return "(" + p + "origin = 'TESLAMATE' AND " + p + "cost_source = 'TESLAMATE' AND " + p + "cost = 0 AND " + p + "cost_reviewed_at IS NULL)"
}

// ChargeCostToReviewSQL is true for a charge whose cost is still to be completed: unknown, or a 0 nobody confirmed.
func ChargeCostToReviewSQL(alias string) string {
	p := alias
	if p != "" {
		p += "."
	}
	return "(" + p + "cost IS NULL OR " + ChargeUnconfirmedZeroSQL(alias) + ")"
}

// SetChargeCostReviewed confirms (or reopens) a 0 cost as the right one.
func (r *Repository) SetChargeCostReviewed(ctx context.Context, chargeID, vehicleID string, reviewed bool) error {
	if !isValidUUID(chargeID) || !isValidUUID(vehicleID) {
		return ErrNotFound
	}
	tag, err := r.pool.Exec(ctx, `
		UPDATE charge_logs
		SET cost_reviewed_at = CASE WHEN $1 THEN NOW() ELSE NULL END, version = version + 1
		WHERE id = $2::uuid AND vehicle_id = $3::uuid AND deleted_upstream_at IS NULL;
	`, reviewed, chargeID, vehicleID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// ChargeFilter filters a vehicle's charging sessions.
type ChargeFilter struct {
	MissingCostOnly bool
	From, To        *time.Time // From inclusive, To exclusive
	PlaceID         string
	Limit, Offset   int
}

// ListCharges lists charges; missingCostOnly restricts to charges whose cost is still unknown.
func (r *Repository) ListCharges(ctx context.Context, vehicleID string, missingCostOnly bool, limit, offset int) ([]models.ChargeLog, int, error) {
	return r.ListChargesFiltered(ctx, vehicleID, ChargeFilter{
		MissingCostOnly: missingCostOnly,
		Limit:           limit,
		Offset:          offset,
	})
}

// ListChargesFiltered lists charges matching the optional period, place and missing-cost filters.
func (r *Repository) ListChargesFiltered(ctx context.Context, vehicleID string, f ChargeFilter) ([]models.ChargeLog, int, error) {
	var placeUUID *string
	if f.PlaceID != "" {
		if !isValidUUID(f.PlaceID) {
			return []models.ChargeLog{}, 0, nil
		}
		placeUUID = &f.PlaceID
	}
	whereCount := `vehicle_id = $1 AND deleted_upstream_at IS NULL
		AND (NOT $2 OR ` + ChargeCostToReviewSQL("") + `)
		AND ($3::timestamptz IS NULL OR date >= $3)
		AND ($4::timestamptz IS NULL OR date < $4)
		AND ($5::uuid IS NULL OR place_id = $5::uuid)`
	var total int
	if err := r.pool.QueryRow(ctx, `SELECT COUNT(*) FROM charge_logs WHERE `+whereCount,
		vehicleID, f.MissingCostOnly, f.From, f.To, placeUUID).Scan(&total); err != nil {
		return nil, 0, err
	}

	whereSelect := `c.vehicle_id = $1 AND c.deleted_upstream_at IS NULL
		AND (NOT $2 OR ` + ChargeCostToReviewSQL("c") + `)
		AND ($3::timestamptz IS NULL OR c.date >= $3)
		AND ($4::timestamptz IS NULL OR c.date < $4)
		AND ($5::uuid IS NULL OR c.place_id = $5::uuid)`
	rows, err := r.pool.Query(ctx, `
		SELECT `+chargeSelectColumns+`
		FROM charge_logs c
		LEFT JOIN expense_documents doc ON c.document_id = doc.id
		WHERE `+whereSelect+`
		ORDER BY c.date DESC
		LIMIT $6 OFFSET $7;
	`, vehicleID, f.MissingCostOnly, f.From, f.To, placeUUID, f.Limit, f.Offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var list []models.ChargeLog
	for rows.Next() {
		var c models.ChargeLog
		if err := scanCharge(rows, &c); err != nil {
			return nil, 0, err
		}
		list = append(list, c)
	}
	return list, total, rows.Err()
}

// GetCharge reads one charge of the vehicle; ErrNotFound when it is not one of its (a charge deleted upstream is not).
func (r *Repository) GetCharge(ctx context.Context, vehicleID, id string) (*models.ChargeLog, error) {
	if !isValidUUID(vehicleID) || !isValidUUID(id) {
		return nil, ErrNotFound
	}
	var c models.ChargeLog
	err := scanCharge(r.pool.QueryRow(ctx, `
		SELECT `+chargeSelectColumns+`
		FROM charge_logs c
		LEFT JOIN expense_documents doc ON c.document_id = doc.id
		WHERE c.vehicle_id = $1::uuid AND c.id = $2::uuid AND c.deleted_upstream_at IS NULL;
	`, vehicleID, id), &c)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &c, err
}

// CountChargesWithoutCost counts the charges whose cost is still to be completed (see ChargeCostToReviewSQL).
func (r *Repository) CountChargesWithoutCost(ctx context.Context, vehicleID string) (int, error) {
	var count int
	err := r.pool.QueryRow(ctx, `SELECT COUNT(*) FROM charge_logs WHERE vehicle_id = $1 AND `+ChargeCostToReviewSQL("")+` AND deleted_upstream_at IS NULL;`, vehicleID).Scan(&count)
	return count, err
}

// CreateManualCharge records a charge that TeslaMate did not capture.
func (r *Repository) CreateManualCharge(ctx context.Context, c *models.ChargeLog) error {
	c.IsManual = true
	c.CostSource = "MANUAL"
	err := r.pool.QueryRow(ctx, `
		INSERT INTO charge_logs (
			vehicle_id, date, end_date, address, kwh_added, cost, cost_source,
			currency, fx_rate, odometer, is_manual, notes, document_id, origin, source_batch_id, place_id,
			start_battery_level, end_battery_level
		) VALUES ($1, $2, $3, $4, $5, $6, 'MANUAL', $7, $8, $9, TRUE, $10, $11, COALESCE(NULLIF($12, ''), 'MANUAL'), $13, $14::uuid, $15, $16)
		RETURNING id, created_at, version;
	`,
		c.VehicleID, c.Date, c.EndDate, c.Address, c.KwhAdded, c.Cost,
		c.Currency, c.FxRate, c.Odometer, c.Notes, c.DocumentID, c.Origin, c.SourceBatchID, c.PlaceID,
		c.StartBatteryLevel, c.EndBatteryLevel,
	).Scan(&c.ID, &c.CreatedAt, &c.Version)
	if err != nil {
		return err
	}

	if c.DocumentID != nil {
		_ = r.pool.QueryRow(ctx, `SELECT filename FROM expense_documents WHERE id = $1;`, *c.DocumentID).Scan(&c.DocumentFilename)
	}

	return nil
}

// UpdateCharge updates a charge. TeslaMate charges only accept cost corrections (protected from resyncs);
// manual charges are fully editable.
func (r *Repository) UpdateCharge(ctx context.Context, c *models.ChargeLog) error {
	if !isValidUUID(c.ID) || !isValidUUID(c.VehicleID) {
		return ErrNotFound
	}
	var existing models.ChargeLog
	err := scanCharge(r.pool.QueryRow(ctx, `
		SELECT `+chargeSelectColumns+`
		FROM charge_logs c
		LEFT JOIN expense_documents doc ON c.document_id = doc.id
		WHERE c.id = $1::uuid AND c.vehicle_id = $2::uuid;
	`, c.ID, c.VehicleID), &existing)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}

	if !existing.IsManual {
		c.Date, c.EndDate, c.Address = existing.Date, existing.EndDate, existing.Address
		c.KwhAdded, c.Odometer = existing.KwhAdded, existing.Odometer
		c.StartBatteryLevel, c.EndBatteryLevel = existing.StartBatteryLevel, existing.EndBatteryLevel
	}

	// The cost of a synchronised charge belongs to TeslaMate until it is changed here: saving the notes, the place or
	// the receipt leaves it to the synchronisation, which keeps reading what is typed in TeslaMate.
	keepsSyncedCost := existing.Origin == "TESLAMATE" && existing.CostSource == "TESLAMATE" && sameCost(existing.Cost, c.Cost) && existing.Currency == c.Currency
	var ignored int64
	err = r.pool.QueryRow(ctx, `
		UPDATE charge_logs
		SET date = $1, end_date = $2, address = $3, kwh_added = $4, odometer = $5,
		    cost = $6, cost_source = CASE WHEN $15 THEN cost_source ELSE 'MANUAL' END, currency = $7, fx_rate = $8, notes = $9,
		    document_id = $10, place_id = $11::uuid, start_battery_level = $16, end_battery_level = $17, version = version + 1
		WHERE id = $12::uuid AND vehicle_id = $13::uuid AND ($14::bigint IS NULL OR version = $14::bigint)
		RETURNING version;
	`,
		c.Date, c.EndDate, c.Address, c.KwhAdded, c.Odometer,
		c.Cost, c.Currency, c.FxRate, c.Notes, c.DocumentID, c.PlaceID,
		c.ID, c.VehicleID, c.ExpectedVersion, keepsSyncedCost, c.StartBatteryLevel, c.EndBatteryLevel,
	).Scan(&ignored)
	if errors.Is(err, pgx.ErrNoRows) {
		return staleOrNotFound(ctx, r.pool, "charge_logs", c.ID, c.VehicleID, c.ExpectedVersion)
	}
	if err != nil {
		return err
	}

	return scanCharge(r.pool.QueryRow(ctx, `
		SELECT `+chargeSelectColumns+`
		FROM charge_logs c
		LEFT JOIN expense_documents doc ON c.document_id = doc.id
		WHERE c.id = $1::uuid AND c.vehicle_id = $2::uuid;
	`, c.ID, c.VehicleID), c)
}

func sameCost(a, b *money.Cents) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

// DeleteManualCharge deletes a manually entered charge (TeslaMate charges would come back on next sync).
func (r *Repository) DeleteManualCharge(ctx context.Context, vehicleID, chargeID string) error {
	if !isValidUUID(vehicleID) || !isValidUUID(chargeID) {
		return ErrNotFound
	}
	tag, err := r.pool.Exec(ctx, `DELETE FROM charge_logs WHERE id = $1::uuid AND vehicle_id = $2::uuid AND is_manual = TRUE;`, chargeID, vehicleID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// ============================================================================
// Sync State
// ============================================================================
