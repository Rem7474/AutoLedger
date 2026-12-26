package database

import (
	"context"
	"time"

	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

// EnergyDriveMonth is the drives of a month, aggregated by the database.
type EnergyDriveMonth struct {
	Month      string
	DistanceKm float64
	// MeasuredKm is the distance of the drives that report their energy consumption.
	MeasuredKm float64
	Kwh        float64
}

// EnergyCharge is one charging session.
type EnergyCharge struct {
	Month    string
	Start    time.Time
	End      *time.Time
	KwhAdded float64
	KwhUsed  *float64 // Energy drawn from the grid
	Cost     *money.Cents
	// State of charge (%) at both ends of the session, nil when unknown.
	StartSoc *int
	EndSoc   *int
	// GridSide marks an energy read upstream of the charger (a wallbox meter pushed by an integration): it
	// includes the charging losses, so it says nothing about what the battery stored.
	GridSide bool
}

// EnergyTemperatureBin is the drives of a temperature bin, aggregated by the database.
type EnergyTemperatureBin struct {
	MinC       int
	Drives     int
	DistanceKm float64
	Kwh        float64
}

// EnergyOdometerPoint is a dated mileage reading of a vehicle.
type EnergyOdometerPoint struct {
	Date     time.Time
	Odometer float64
}

// EnergyPlaceRow is one (month, place) aggregate read from the database.
type EnergyPlaceRow struct {
	Month           string
	Key             string
	Name            string
	Category        string
	Sessions        int
	KwhAdded        float64
	Cost            money.Cents
	PricedKwh       float64
	FreeSessions    int
	UnknownSessions int
	UnknownKwh      float64
	ZeroKwhSessions int
}

// EnergyDriveMonths reads the drives of a vehicle started in [since, until), aggregated by month; a nil bound is open.
func (r *Repository) EnergyDriveMonths(ctx context.Context, vehicleID, timezone string, since, until *time.Time) ([]EnergyDriveMonth, error) {
	driveRows, err := r.pool.Query(ctx, `
		SELECT TO_CHAR(start_time AT TIME ZONE $2, 'YYYY-MM') AS m,
		       COALESCE(SUM(distance_km), 0)::float8,
		       COALESCE(SUM(distance_km) FILTER (WHERE energy_consumed_kwh > 0 AND NOT energy_estimated), 0)::float8,
		       COALESCE(SUM(energy_consumed_kwh) FILTER (WHERE energy_consumed_kwh > 0 AND NOT energy_estimated), 0)::float8
		FROM drives
		WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL
		  AND ($3::timestamptz IS NULL OR start_time >= $3)
		  AND ($4::timestamptz IS NULL OR start_time < $4)
		GROUP BY m;
	`, vehicleID, timezone, since, until)
	if err != nil {
		return nil, err
	}
	defer driveRows.Close()
	var drives []EnergyDriveMonth
	for driveRows.Next() {
		var d EnergyDriveMonth
		if err := driveRows.Scan(&d.Month, &d.DistanceKm, &d.MeasuredKm, &d.Kwh); err != nil {
			return nil, err
		}
		drives = append(drives, d)
	}
	return drives, driveRows.Err()
}

// EnergyCharges lists the charging sessions of a vehicle, oldest first. The cost is converted to the vehicle's currency
// the same way as in the cost ledger; a foreign cost without rate stays unknown.
func (r *Repository) EnergyCharges(ctx context.Context, vehicleID, timezone string) ([]EnergyCharge, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT TO_CHAR(date AT TIME ZONE $2, 'YYYY-MM') AS m, date, end_date, kwh_added::float8, kwh_used::float8,
		       start_battery_level, end_battery_level,
		       origin = 'WEBHOOK' AND kwh_used IS NULL AS grid_side,
		       CASE WHEN `+ChargeCostToReviewSQL("")+` THEN NULL
		            WHEN currency = (SELECT currency FROM vehicles WHERE id = $1) THEN ROUND(cost, 2)
		            WHEN fx_rate IS NOT NULL THEN ROUND(cost * fx_rate, 2) END AS cost_eur
		FROM charge_logs
		WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL
		ORDER BY date;
	`, vehicleID, timezone)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var charges []EnergyCharge
	for rows.Next() {
		var c EnergyCharge
		if err := rows.Scan(&c.Month, &c.Start, &c.End, &c.KwhAdded, &c.KwhUsed, &c.StartSoc, &c.EndSoc, &c.GridSide, &c.Cost); err != nil {
			return nil, err
		}
		charges = append(charges, c)
	}
	return charges, rows.Err()
}

// EnergyTemperatureBins aggregates the drives that report both their energy and the outside temperature, by bin of binWidthC degrees;
// shorter drives than minDistanceKm are left out.
func (r *Repository) EnergyTemperatureBins(ctx context.Context, vehicleID string, binWidthC int, minDistanceKm float64) ([]EnergyTemperatureBin, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT (FLOOR(outside_temp_c / $2) * $2)::int AS bin_min, COUNT(*),
		       SUM(distance_km)::float8, SUM(energy_consumed_kwh)::float8
		FROM drives
		WHERE vehicle_id = $1 AND deleted_upstream_at IS NULL
		  AND outside_temp_c IS NOT NULL AND energy_consumed_kwh > 0 AND distance_km >= $3
		GROUP BY bin_min;
	`, vehicleID, binWidthC, minDistanceKm)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var bins []EnergyTemperatureBin
	for rows.Next() {
		var b EnergyTemperatureBin
		if err := rows.Scan(&b.MinC, &b.Drives, &b.DistanceKm, &b.Kwh); err != nil {
			return nil, err
		}
		bins = append(bins, b)
	}
	return bins, rows.Err()
}

// EnergyOdometerPoints lists the dated mileage readings of a vehicle: manual and integration readings and the
// odometer at the start of the ownership, and fill-ups carrying an odometer.
func (r *Repository) EnergyOdometerPoints(ctx context.Context, vehicleID string) ([]EnergyOdometerPoint, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT date::timestamptz, odometer::float8 FROM odometer_checkpoints WHERE vehicle_id = $1
		UNION ALL
        SELECT date, odometer::float8 FROM fuel_logs WHERE vehicle_id = $1 AND odometer IS NOT NULL
        UNION ALL
		SELECT start_date::timestamptz, start_odometer::float8 FROM vehicle_ownership
		WHERE vehicle_id = $1 AND start_odometer IS NOT NULL;
	`, vehicleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var points []EnergyOdometerPoint
	for rows.Next() {
		var p EnergyOdometerPoint
		if err := rows.Scan(&p.Date, &p.Odometer); err != nil {
			return nil, err
		}
		points = append(points, p)
	}
	return points, rows.Err()
}

// EnergyPlaceRows groups the charging sessions of a vehicle started in [since, until) by month and place; a nil bound is
// open. ownerID is the vehicle's owner, whose places classify the charges.
func (r *Repository) EnergyPlaceRows(ctx context.Context, vehicleID, ownerID, timezone string, since, until *time.Time) ([]EnergyPlaceRow, error) {
	rows, err := r.pool.Query(ctx, `
		WITH has_home AS (
			SELECT EXISTS (SELECT 1 FROM charging_places WHERE user_id = $2 AND category = 'HOME') AS yes
		), resolved AS (
			SELECT c.id, c.date, c.kwh_added, p.name AS place_name, p.category AS place_category,
			       COALESCE(c.place_id, a.place_id)::text AS place_id,
			       (COALESCE(c.place_id, a.place_id) IS NULL AND btrim(COALESCE(c.address, '')) <> '' AND h.yes) AS outside,
			       `+ChargeUnconfirmedZeroSQL("c")+` AS unconfirmed_zero
			FROM charge_logs c
			CROSS JOIN has_home h
			LEFT JOIN charging_place_aliases a
			       ON a.user_id = $2 AND a.alias = lower(regexp_replace(btrim(COALESCE(c.address, '')), '\s+', ' ', 'g'))
			LEFT JOIN charging_places p ON p.id = COALESCE(c.place_id, a.place_id) AND p.user_id = $2
			WHERE c.vehicle_id = $1 AND c.deleted_upstream_at IS NULL
			  AND ($4::timestamptz IS NULL OR c.date >= $4)
			  AND ($5::timestamptz IS NULL OR c.date < $5)
		)
		SELECT TO_CHAR(r.date AT TIME ZONE $3, 'YYYY-MM') AS m,
		       CASE WHEN r.outside THEN $6::text ELSE COALESCE(r.place_id, '') END AS k,
		       COALESCE(r.place_name, ''),
		       CASE WHEN r.outside THEN $7::text ELSE COALESCE(r.place_category, '') END AS cat,
		       COUNT(*) FILTER (WHERE r.kwh_added > 0),
		       COALESCE(SUM(r.kwh_added) FILTER (WHERE r.kwh_added > 0), 0)::float8,
		       COALESCE(SUM(l.amount_eur) FILTER (WHERE r.kwh_added > 0), 0),
		       COALESCE(SUM(r.kwh_added) FILTER (WHERE r.kwh_added > 0 AND l.source_id IS NOT NULL AND NOT r.unconfirmed_zero), 0)::float8,
		       COUNT(*) FILTER (WHERE r.kwh_added > 0 AND l.source_id IS NOT NULL AND l.amount_eur = 0 AND NOT r.unconfirmed_zero),
		       COUNT(*) FILTER (WHERE r.kwh_added > 0 AND (l.source_id IS NULL OR r.unconfirmed_zero)),
		       COALESCE(SUM(r.kwh_added) FILTER (WHERE r.kwh_added > 0 AND (l.source_id IS NULL OR r.unconfirmed_zero)), 0)::float8,
		       COUNT(*) FILTER (WHERE r.kwh_added <= 0)
		FROM resolved r
		LEFT JOIN cost_ledger l ON l.source_table = 'charge_logs' AND l.source_id = r.id
		GROUP BY m, k, r.place_name, cat
		ORDER BY m;
	`, vehicleID, ownerID, timezone, since, until, models.PlaceOutsideKey, models.PlaceOutside)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var data []EnergyPlaceRow
	for rows.Next() {
		var p EnergyPlaceRow
		if err := rows.Scan(&p.Month, &p.Key, &p.Name, &p.Category, &p.Sessions, &p.KwhAdded, &p.Cost, &p.PricedKwh,
			&p.FreeSessions, &p.UnknownSessions, &p.UnknownKwh, &p.ZeroKwhSessions); err != nil {
			return nil, err
		}
		data = append(data, p)
	}
	return data, rows.Err()
}
