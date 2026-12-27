package database

import (
	"context"
	"time"

	"github.com/teslacost/teslacost/internal/money"
)

// TireWear is a tire whose price is spread over the distance driven on it.
type TireWear struct {
	ID            string
	PurchasePrice money.Cents
	LifespanKm    float64
	Disposed      bool
	PurchaseMonth string
	NeverUsed     bool
}

// TireMonthDistance is the distance driven in a month while a tire was mounted.
type TireMonthDistance struct {
	TireID string
	Month  string
	Km     float64
}

// TireSessionSpan is a mounting of a tire, up to now while it lasts.
type TireSessionSpan struct {
	TireID       string
	MountedAt    time.Time
	DismountedAt time.Time
	DistanceKm   float64
}

// TireMonth is a month ("2006-01") of a tire.
type TireMonth struct {
	TireID string
	Month  string
}

// ListTireWear lists the tires of a vehicle that have a price.
func (r *Repository) ListTireWear(ctx context.Context, vehicleID, timezone string) ([]TireWear, error) {
	return queryRows[TireWear](ctx, r, `
		SELECT id::text, purchase_price, GREATEST(estimated_lifespan_km - initial_distance_km, 1),
		       (current_position = 'DISPOSED' OR is_archived),
		       TO_CHAR(purchase_date AT TIME ZONE $2, 'YYYY-MM'),
		       (current_position NOT IN ('FL', 'FR', 'RL', 'RR') AND accumulated_distance_km - initial_distance_km <= 0
		        AND NOT EXISTS (SELECT 1 FROM tire_mount_sessions s WHERE s.tire_id = tires.id))
		FROM tires
		WHERE vehicle_id = $1 AND purchase_price > 0;
	`, vehicleID, timezone)
}

// TireMonthDistances sums, by tire and month, the drives made while the tire was mounted.
func (r *Repository) TireMonthDistances(ctx context.Context, vehicleID string, now time.Time, timezone string) ([]TireMonthDistance, error) {
	return queryRows[TireMonthDistance](ctx, r, `
		SELECT s.tire_id::text, TO_CHAR(d.start_time AT TIME ZONE $3, 'YYYY-MM') AS m, SUM(d.distance_km)
		FROM tire_mount_sessions s
		JOIN drives d ON d.vehicle_id = s.vehicle_id
		    AND d.deleted_upstream_at IS NULL
		    AND d.start_time >= s.mounted_date
		    AND d.start_time < COALESCE(s.dismounted_date, $2)
		WHERE s.vehicle_id = $1
		GROUP BY s.tire_id, m;
	`, vehicleID, now, timezone)
}

// ListTireSessionSpans lists the mountings of the tires. A finished one recorded without a wheel (position STORAGE) was
// still driven on.
func (r *Repository) ListTireSessionSpans(ctx context.Context, vehicleID string, now time.Time) ([]TireSessionSpan, error) {
	return queryRows[TireSessionSpan](ctx, r, `
		SELECT s.tire_id::text, s.mounted_date, COALESCE(s.dismounted_date, $2), s.distance_km
		FROM tire_mount_sessions s
		WHERE s.vehicle_id = $1 AND (s.position IN ('FL', 'FR', 'RL', 'RR') OR s.dismounted_date IS NOT NULL);
	`, vehicleID, now)
}

// LastTireDismountMonths is the month each tire was last taken off.
func (r *Repository) LastTireDismountMonths(ctx context.Context, vehicleID, timezone string) ([]TireMonth, error) {
	return queryRows[TireMonth](ctx, r, `
		SELECT tire_id::text, TO_CHAR(MAX(dismounted_date) AT TIME ZONE $2, 'YYYY-MM')
		FROM tire_mount_sessions
		WHERE vehicle_id = $1 AND dismounted_date IS NOT NULL
		GROUP BY tire_id;
	`, vehicleID, timezone)
}
