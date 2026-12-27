package database

import (
	"context"
	"time"

	"github.com/teslacost/teslacost/internal/money"
)

// RecentExpense is an expense compared with the others of its category.
type RecentExpense struct {
	Category string
	SourceID string
	Date     time.Time
	Amount   money.Cents
}

// RecentUnitPrice is the price of a kWh or of a litre: Group is "CHARGE", or "FUEL" followed by the fuel type.
type RecentUnitPrice struct {
	Group    string
	SourceID string
	Date     time.Time
	Price    float64
}

// ListRecentTravelExpenses lists the tolls, parking and other travel expenses since a date. The expense of a trip group
// is left out: a whole trip is not comparable with a single drive.
func (r *Repository) ListRecentTravelExpenses(ctx context.Context, vehicleID string, since time.Time) ([]RecentExpense, error) {
	return queryRows[RecentExpense](ctx, r, `
		SELECT l.category, l.source_id::text, l.entry_date, l.amount_eur
		FROM cost_ledger l
		LEFT JOIN drive_expenses e ON l.source_table = 'drive_expenses' AND e.id = l.source_id
		WHERE l.vehicle_id = $1 AND l.category IN ('TOLL', 'PARKING', 'TRAVEL_OTHER')
		  AND l.entry_date >= $2 AND l.amount_eur > 0 AND e.trip_group_id IS NULL;
	`, vehicleID, since)
}

// ListRecentUnitPrices lists the prices of the charges, in the vehicle's currency only, and of the fill-ups since a date.
func (r *Repository) ListRecentUnitPrices(ctx context.Context, vehicleID string, since time.Time) ([]RecentUnitPrice, error) {
	return queryRows[RecentUnitPrice](ctx, r, `
		SELECT 'CHARGE', c.id::text, c.date, c.cost / c.kwh_added
		FROM charge_logs c JOIN vehicles v ON v.id = c.vehicle_id
		WHERE c.vehicle_id = $1 AND c.date >= $2 AND c.deleted_upstream_at IS NULL
		  AND c.currency = v.currency AND c.cost > 0 AND c.kwh_added > 0
		UNION ALL
		SELECT 'FUEL' || COALESCE(f.fuel_type, ''), f.id::text, f.date, f.amount / f.liters
		FROM fuel_logs f
		WHERE f.vehicle_id = $1 AND f.date >= $2 AND f.liters > 0;
	`, vehicleID, since)
}
