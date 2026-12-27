package database

import (
	"context"
	"time"

	"github.com/teslacost/teslacost/internal/money"
)

// LedgerMonthSum is the ledger total of a category in a month.
type LedgerMonthSum struct {
	Month    string
	Category string
	Amount   money.Cents
}

// MonthAmount is an amount of a month ("2006-01").
type MonthAmount struct {
	Month  string
	Amount money.Cents
}

// MonthDistance is a distance of a month ("2006-01").
type MonthDistance struct {
	Month string
	Km    float64
}

// DriveDistance is the start and the distance of a drive. A drive typed by hand is not synced.
type DriveDistance struct {
	Start  time.Time
	Km     float64
	Synced bool
}

// LedgerContribution is a ledger line with what names it.
type LedgerContribution struct {
	Date           time.Time
	SourceTable    string
	SourceID       string
	Amount         money.Cents
	Label          string
	Recurring      bool
	IntervalMonths int
}

// MaintenanceCoverage is a maintenance or repair expense and how its cost is spread.
type MaintenanceCoverage struct {
	ID                  string
	Date                time.Time
	Month               string
	Amount              money.Cents
	Mode                string
	CoverageKm          float64
	CoverageMonths      int
	ClosesMaintenanceID *string
}

// LedgerMonthSums totals the cost ledger of a vehicle by month and category, the acquisition excluded.
func (r *Repository) LedgerMonthSums(ctx context.Context, vehicleID, timezone string) ([]LedgerMonthSum, error) {
	return queryRows[LedgerMonthSum](ctx, r, `
		SELECT TO_CHAR(entry_date AT TIME ZONE $2, 'YYYY-MM') AS m, category, SUM(amount_eur)
		FROM cost_ledger
		WHERE vehicle_id = $1 AND category <> 'ACQUISITION'
		GROUP BY m, category;
	`, vehicleID, timezone)
}

// CarpoolRevenueMonths sums what the passengers paid by month.
func (r *Repository) CarpoolRevenueMonths(ctx context.Context, vehicleID, timezone string) ([]MonthAmount, error) {
	return queryRows[MonthAmount](ctx, r, `
		SELECT TO_CHAR(date AT TIME ZONE $2, 'YYYY-MM') AS m, COALESCE(SUM(total_revenue), 0)
		FROM carpool_trips WHERE vehicle_id = $1 GROUP BY m;
	`, vehicleID, timezone)
}

// DriveDistanceMonths sums the distance of the drives by month.
func (r *Repository) DriveDistanceMonths(ctx context.Context, vehicleID, timezone string) ([]MonthDistance, error) {
	return queryRows[MonthDistance](ctx, r, `
		SELECT TO_CHAR(start_time AT TIME ZONE $2, 'YYYY-MM') AS m, COALESCE(SUM(distance_km), 0)
		FROM drives WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL GROUP BY m;
	`, vehicleID, timezone)
}

// ListDriveDistances lists the distance of every drive that is not deleted upstream, oldest first.
func (r *Repository) ListDriveDistances(ctx context.Context, vehicleID string) ([]DriveDistance, error) {
	return queryRows[DriveDistance](ctx, r, `
		SELECT start_time, COALESCE(distance_km, 0), COALESCE(is_manual = FALSE, FALSE)
		FROM drives
		WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL
		ORDER BY start_time;
	`, vehicleID)
}

// FirstSyncedDrive is the start of the first synchronized drive that carries an odometer, and this odometer.
func (r *Repository) FirstSyncedDrive(ctx context.Context, vehicleID string) (start *time.Time, odometer *float64, err error) {
	err = r.pool.QueryRow(ctx, `
		SELECT start_time, start_odometer
		FROM drives
		WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL AND start_odometer > 0 AND is_manual = FALSE
		ORDER BY start_time ASC LIMIT 1;
	`, vehicleID).Scan(&start, &odometer)
	return start, odometer, err
}

// FirstSyncedChargeDate is the date of the first charge that was not typed by hand, nil without any.
func (r *Repository) FirstSyncedChargeDate(ctx context.Context, vehicleID string) (*time.Time, error) {
	var date *time.Time
	err := r.pool.QueryRow(ctx, `
		SELECT MIN(date)
		FROM charge_logs
		WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL AND (cost_source = 'TESLAMATE' OR is_manual = FALSE);
	`, vehicleID).Scan(&date)
	return date, err
}

// FirstChargeDate is the date of the first charge, nil without any.
func (r *Repository) FirstChargeDate(ctx context.Context, vehicleID string) (*time.Time, error) {
	var date *time.Time
	err := r.pool.QueryRow(ctx, `
			SELECT MIN(date) FROM charge_logs WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL;
		`, vehicleID).Scan(&date)
	return date, err
}

// ListLedgerContributions lists the ledger lines of a category in a month, oldest first.
func (r *Repository) ListLedgerContributions(ctx context.Context, vehicleID, category, timezone, month string) ([]LedgerContribution, error) {
	return queryRows[LedgerContribution](ctx, r, `
		SELECT l.entry_date, l.source_table, l.source_id::text, l.amount_eur,
		       COALESCE(m.description, c.address, ''),
		       COALESCE(m.is_recurring, FALSE),
		       COALESCE(m.recurrence_interval_months, 0)
		FROM cost_ledger l
		LEFT JOIN maintenance_expenses m ON l.source_table = 'maintenance_expenses' AND m.id = l.source_id
		LEFT JOIN charge_logs c ON l.source_table = 'charge_logs' AND c.id = l.source_id
		WHERE l.vehicle_id = $1
		  AND l.category = $2
		  AND TO_CHAR(l.entry_date AT TIME ZONE $3, 'YYYY-MM') = $4
		ORDER BY l.entry_date, l.source_id;
	`, vehicleID, category, timezone, month)
}

// ListMaintenanceCoverages lists the maintenance and repair expenses with the way their cost is spread, oldest first.
func (r *Repository) ListMaintenanceCoverages(ctx context.Context, vehicleID, timezone string) ([]MaintenanceCoverage, error) {
	return queryRows[MaintenanceCoverage](ctx, r, `
		SELECT id::text, date, TO_CHAR(date AT TIME ZONE $2, 'YYYY-MM') AS m,
		       ROUND((CASE WHEN currency = (SELECT currency FROM vehicles WHERE id = $1) THEN amount ELSE amount * COALESCE(fx_rate, 1.0) END) * 100, 0)::bigint,
		       COALESCE(amortization_mode, 'NONE'),
		       COALESCE(coverage_km, 50000),
		       COALESCE(coverage_months, 24),
		       closes_maintenance_id::text
		FROM maintenance_expenses
		WHERE vehicle_id = $1 AND amount > 0
		  AND category IN ('MAINTENANCE', 'REPAIR')
		ORDER BY date ASC, created_at ASC;
	`, vehicleID, timezone)
}

// FinancingDueLaterInMonth sums the financing payments of the month of today that are scheduled after it: the cost_ledger
// view only holds payments whose date has passed. The conditions mirror the financing branches of that view (migration 34).
func (r *Repository) FinancingDueLaterInMonth(ctx context.Context, vehicleID string, today time.Time) (MonthAmount, error) {
	var due MonthAmount
	err := r.pool.QueryRow(ctx, `
		WITH bounds AS (
			SELECT $2::date AS today,
			       (date_trunc('month', $2::date) + interval '1 month')::date AS next_month
		)
		SELECT TO_CHAR(b.today, 'YYYY-MM'), COALESCE(SUM(due.amount), 0)
		FROM bounds b
		LEFT JOIN LATERAL (
			SELECT CASE WHEN o.acquisition_type = 'LOAN' THEN COALESCE(o.loan_fees, 0)
			            ELSE COALESCE(o.lease_down_payment, 0) + COALESCE(o.lease_fees, 0) END AS amount
			FROM vehicle_ownership o
			WHERE o.vehicle_id = $1 AND o.start_date > b.today AND o.start_date < b.next_month
			  AND ((o.acquisition_type = 'LOAN' AND o.loan_fees > 0)
			    OR (o.acquisition_type IN ('LOA', 'LLD') AND COALESCE(o.lease_down_payment, 0) + COALESCE(o.lease_fees, 0) > 0))
			UNION ALL
			SELECT ROUND(
			           CASE WHEN COALESCE(o.loan_rate_pct, 0) = 0 THEN 0
			                ELSE (o.loan_amount * power(1 + o.loan_rate_pct / 1200, k - 1)
			                      - (o.loan_amount * (o.loan_rate_pct / 1200) / (1 - power(1 + o.loan_rate_pct / 1200, -o.loan_duration_months)))
			                        * (power(1 + o.loan_rate_pct / 1200, k - 1) - 1) / (o.loan_rate_pct / 1200))
			                     * (o.loan_rate_pct / 1200)
			           END + COALESCE(o.loan_insurance_monthly, 0), 2)
			FROM vehicle_ownership o
			CROSS JOIN LATERAL generate_series(1, o.loan_duration_months) AS k
			WHERE o.vehicle_id = $1 AND o.acquisition_type = 'LOAN'
			  AND o.loan_amount > 0 AND o.loan_duration_months > 0
			  AND o.start_date + make_interval(months => k) > b.today
			  AND o.start_date + make_interval(months => k) < b.next_month
			  AND o.start_date + make_interval(months => k) <= COALESCE(o.end_date, 'infinity'::date)
			UNION ALL
			SELECT o.lease_monthly_rent
			FROM vehicle_ownership o
			CROSS JOIN LATERAL generate_series(0, o.lease_duration_months - 1) AS k
			WHERE o.vehicle_id = $1 AND o.acquisition_type IN ('LOA', 'LLD')
			  AND o.lease_monthly_rent > 0 AND o.lease_duration_months > 0
			  AND o.start_date + make_interval(months => k) > b.today
			  AND o.start_date + make_interval(months => k)
			      < LEAST(b.next_month, COALESCE(o.end_date, 'infinity'::date), COALESCE(o.option_exercised_date, 'infinity'::date))
		) due ON true
		GROUP BY b.today
	`, vehicleID, today).Scan(&due.Month, &due.Amount)
	return due, err
}
