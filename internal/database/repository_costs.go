package database

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/teslacost/teslacost/internal/money"
)

// The figures the total cost of a vehicle starts from. Every method takes the id of a vehicle the caller has already
// checked the access to.

// queryRows runs a query and reads each row into a T, whose fields follow the order of the selected columns.
func queryRows[T any](ctx context.Context, r *Repository, query string, args ...any) ([]T, error) {
	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[T])
}

// CostVehicle is the columns of the vehicle row the costs start from.
type CostVehicle struct {
	CurrentOdometer                         float64
	EstimatedKwh100km, EstimatedPricePerKwh *float64
	Powertrain, TelemetryMode               string
}

// CostDistances is the distance covered by the drives of a vehicle.
type CostDistances struct {
	TrackedKm    float64
	OdometerSpan float64
	// SinceStartKm is the tracked distance from the date asked for.
	SinceStartKm float64
}

// LedgerCategorySum is the ledger total of a category, with the part that comes from the fill-ups.
type LedgerCategorySum struct {
	Category string
	Amount   money.Cents
	Fuel     money.Cents
}

// ChargeTotals sums the charges of a vehicle and what their costs are missing.
type ChargeTotals struct {
	Count          int
	KwhAdded       float64
	KwhPriced      float64
	WithoutCost    int
	KwhWithoutCost float64
	// Unconverted counts the costs in another currency without a rate.
	Unconverted int
}

// ExpenseCounts is what the completeness of the costs needs to know of the other expenses.
type ExpenseCounts struct {
	// Unconverted counts the expenses in another currency without a rate.
	Unconverted    int
	Insurance      int
	CarpoolRevenue money.Cents
}

// DriveQualityCounts counts the drives that say how complete the records are.
type DriveQualityCounts struct {
	Unqualified   int
	Highway       int
	WithOdometer  int
	LedgerEntries int
}

// GetCostVehicle reads the figures of the vehicle row the costs start from.
func (r *Repository) GetCostVehicle(ctx context.Context, vehicleID string) (CostVehicle, error) {
	var v CostVehicle
	err := r.pool.QueryRow(ctx, `SELECT current_odometer, estimated_kwh_100km, estimated_price_per_kwh, powertrain, telemetry_mode FROM vehicles WHERE id = $1;`, vehicleID).Scan(&v.CurrentOdometer, &v.EstimatedKwh100km, &v.EstimatedPricePerKwh, &v.Powertrain, &v.TelemetryMode)
	return v, err
}

// GetCostDistances sums the drives of a vehicle, and those started from since (nil: all of them).
func (r *Repository) GetCostDistances(ctx context.Context, vehicleID string, since *time.Time) (CostDistances, error) {
	var d CostDistances
	err := r.pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(distance_km), 0),
		       COALESCE(MAX(end_odometer) FILTER (WHERE end_odometer > 0) - MIN(start_odometer) FILTER (WHERE start_odometer > 0), 0),
		       COALESCE(SUM(distance_km) FILTER (WHERE $2::timestamptz IS NULL OR start_time >= $2), 0)
		FROM drives
		WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL;
	`, vehicleID, since).Scan(&d.TrackedKm, &d.OdometerSpan, &d.SinceStartKm)
	return d, err
}

// LedgerCategorySums totals the cost ledger of a vehicle by category.
func (r *Repository) LedgerCategorySums(ctx context.Context, vehicleID string) ([]LedgerCategorySum, error) {
	return queryRows[LedgerCategorySum](ctx, r, `
		SELECT category, COALESCE(SUM(amount_eur), 0),
		       COALESCE(SUM(amount_eur) FILTER (WHERE source_table = 'fuel_logs'), 0)
		FROM cost_ledger WHERE vehicle_id = $1 GROUP BY category;
	`, vehicleID)
}

// GetChargeTotals sums the energy charged and counts the charges whose cost is missing.
func (r *Repository) GetChargeTotals(ctx context.Context, vehicleID string) (ChargeTotals, error) {
	var c ChargeTotals
	err := r.pool.QueryRow(ctx, `
		SELECT COUNT(*), COALESCE(SUM(kwh_added), 0),
		       COALESCE(SUM(kwh_added) FILTER (WHERE NOT `+ChargeCostToReviewSQL("")+` AND (currency = (SELECT currency FROM vehicles WHERE id = $1) OR fx_rate IS NOT NULL)), 0),
		       COUNT(*) FILTER (WHERE `+ChargeCostToReviewSQL("")+`),
		       COALESCE(SUM(kwh_added) FILTER (WHERE `+ChargeCostToReviewSQL("")+`), 0),
		       COUNT(*) FILTER (WHERE cost IS NOT NULL AND currency <> (SELECT currency FROM vehicles WHERE id = $1) AND fx_rate IS NULL)
		FROM charge_logs
		WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL;
	`, vehicleID).Scan(&c.Count, &c.KwhAdded, &c.KwhPriced, &c.WithoutCost, &c.KwhWithoutCost, &c.Unconverted)
	return c, err
}

// GetExpenseCounts counts the expenses left out of the totals and the insurance premiums, and sums the carpool revenue.
func (r *Repository) GetExpenseCounts(ctx context.Context, vehicleID string) (ExpenseCounts, error) {
	var c ExpenseCounts
	err := r.pool.QueryRow(ctx, `
		SELECT (SELECT COUNT(*) FROM drive_expenses WHERE vehicle_id = $1 AND currency <> (SELECT currency FROM vehicles WHERE id = $1) AND fx_rate IS NULL)
		     + (SELECT COUNT(*) FROM maintenance_expenses WHERE vehicle_id = $1 AND currency <> (SELECT currency FROM vehicles WHERE id = $1) AND fx_rate IS NULL),
		       (SELECT COUNT(*) FROM maintenance_expenses WHERE vehicle_id = $1 AND category = 'INSURANCE'),
		       (SELECT COALESCE(SUM(total_revenue), 0) FROM carpool_trips WHERE vehicle_id = $1);
	`, vehicleID).Scan(&c.Unconverted, &c.Insurance, &c.CarpoolRevenue)
	return c, err
}

// TiresWornCost is the part of the price of the tires that is used up, by the distance driven on each.
func (r *Repository) TiresWornCost(ctx context.Context, vehicleID string) (money.Cents, error) {
	var cost money.Cents
	err := r.pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(
		           CASE
		               WHEN t.current_position = 'DISPOSED' OR t.is_archived THEN t.purchase_price
		               WHEN t.current_position NOT IN ('FL', 'FR', 'RL', 'RR') AND t.accumulated_distance_km - t.initial_distance_km <= 0
		                    AND NOT EXISTS (SELECT 1 FROM tire_mount_sessions s WHERE s.tire_id = t.id) THEN t.purchase_price
		               ELSE t.purchase_price * LEAST(1.0, GREATEST(0,
		                   (t.accumulated_distance_km - t.initial_distance_km
		                    + CASE WHEN t.current_position IN ('FL', 'FR', 'RL', 'RR') AND t.mounted_odometer IS NOT NULL
		                           THEN GREATEST(v.current_odometer - t.mounted_odometer, 0) ELSE 0 END)
		                   / GREATEST(t.estimated_lifespan_km - t.initial_distance_km, 1)))
		           END
		       ), 0)
		FROM tires t
		JOIN vehicles v ON v.id = t.vehicle_id
		WHERE t.vehicle_id = $1;
	`, vehicleID).Scan(&cost)
	return cost, err
}

// GetDriveQualityCounts counts the drives to qualify, the motorway drives and those with an odometer, and the ledger lines.
func (r *Repository) GetDriveQualityCounts(ctx context.Context, vehicleID string) (DriveQualityCounts, error) {
	var c DriveQualityCounts
	err := r.pool.QueryRow(ctx, `
		SELECT COUNT(*) FILTER (WHERE `+UnqualifiedDrivePredicate+`),
		       COUNT(*) FILTER (WHERE `+HighwayDrivePredicate+`),
		       COUNT(*) FILTER (WHERE start_odometer > 0 AND end_odometer > 0),
		       (SELECT COUNT(*) FROM cost_ledger WHERE vehicle_id = $1)
		FROM drives
		WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL;
	`, vehicleID).Scan(&c.Unqualified, &c.Highway, &c.WithOdometer, &c.LedgerEntries)
	return c, err
}

// OdometerCheckpointAge counts the odometer readings of a vehicle and the days since the last one (999 without any).
func (r *Repository) OdometerCheckpointAge(ctx context.Context, vehicleID string) (count, days int, err error) {
	err = r.pool.QueryRow(ctx, `
		SELECT COUNT(*), COALESCE(EXTRACT(DAY FROM (NOW() - MAX(date)))::int, 999)
		FROM odometer_checkpoints
		WHERE vehicle_id = $1;
	`, vehicleID).Scan(&count, &days)
	return count, days, err
}

// AnnualInsurance projects the premiums in force at a date over a year; estimated is true when one of them has no known
// period.
func (r *Repository) AnnualInsurance(ctx context.Context, vehicleID string, at time.Time) (annual money.Cents, estimated bool, err error) {
	err = r.pool.QueryRow(ctx, `
		WITH premiums AS (
			SELECT CASE WHEN m.currency = v.currency THEN m.amount ELSE m.amount * m.fx_rate END AS amount,
			       CASE
			         WHEN m.is_recurring AND COALESCE(m.recurrence_interval_months, 0) > 0 THEN m.recurrence_interval_months
			         WHEN COALESCE(m.coverage_months, 0) > 0 THEN m.coverage_months
			         ELSE NULL
			       END AS months
			FROM maintenance_expenses m JOIN vehicles v ON v.id = m.vehicle_id
			WHERE m.vehicle_id = $1 AND m.category = 'INSURANCE'
			  AND (m.currency = v.currency OR m.fx_rate IS NOT NULL)
			  AND m.date <= $2::date
			  AND (m.recurrence_end_date IS NULL OR m.recurrence_end_date >= $2::date)
			  AND (
			    (m.is_recurring AND COALESCE(m.recurrence_interval_months, 0) > 0)
			    OR (COALESCE(m.coverage_months, 0) > 0 AND m.date + make_interval(months => m.coverage_months) > $2::date)
			    OR (NOT (m.is_recurring AND COALESCE(m.recurrence_interval_months, 0) > 0)
			        AND COALESCE(m.coverage_months, 0) <= 0 AND m.date > $2::date - INTERVAL '12 months')
			  )
		)
		SELECT COALESCE(SUM(ROUND(CASE WHEN months IS NOT NULL THEN amount * 12.0 / months ELSE amount END, 2)), 0),
		       COALESCE(BOOL_OR(months IS NULL), false)
		FROM premiums;
	`, vehicleID, at).Scan(&annual, &estimated)
	return annual, estimated, err
}
