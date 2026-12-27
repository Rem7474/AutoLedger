package database

import (
	"context"
	"time"

	"github.com/teslacost/teslacost/internal/money"
)

// What the unit rates of a vehicle are computed from, read at several reference points with one query each. Ref is the
// position of the reference in the array given, from 1.

// ReferenceCharge is one of the last priced charges before a reference.
type ReferenceCharge struct {
	Ref  int64
	Date time.Time
	Kwh  float64
	Cost money.Cents
}

// ReferenceChargeTotal sums the priced charges up to a reference.
type ReferenceChargeTotal struct {
	Ref  int64
	Cost money.Cents
	Kwh  float64
}

// ReferenceTires is the price per kilometre of the tires mounted at a reference and the price of all those bought by then.
type ReferenceTires struct {
	Ref   int64
	PerKm float64
	Total money.Cents
}

// ReferenceAmount is an amount at a reference.
type ReferenceAmount struct {
	Ref    int64
	Amount money.Cents
}

// ReferencePremiums is the insurance paid over the year before a reference. Start is the start of that window, nil
// without any premium.
type ReferencePremiums struct {
	Ref    int64
	Start  *time.Time
	Amount money.Cents
}

// LastPricedChargesAt lists the last two priced charges at each reference, the latest first. A confirmed free charge is a
// known price of zero, so only a cost still to be completed is skipped.
func (r *Repository) LastPricedChargesAt(ctx context.Context, vehicleID string, refs []time.Time) ([]ReferenceCharge, error) {
	return queryRows[ReferenceCharge](ctx, r, `
		SELECT r.i, c.date, c.kwh_added, c.cost
		FROM unnest($2::timestamptz[]) WITH ORDINALITY AS r(ref, i)
		CROSS JOIN LATERAL (
			SELECT date, kwh_added,
			       COALESCE(CASE WHEN currency = (SELECT currency FROM vehicles WHERE id = $1) THEN cost ELSE cost * fx_rate END, 0) AS cost
			FROM charge_logs
			WHERE vehicle_id = $1
			  AND deleted_upstream_at IS NULL
			  AND NOT `+ChargeCostToReviewSQL("")+`
			  AND (currency = (SELECT currency FROM vehicles WHERE id = $1) OR fx_rate IS NOT NULL)
			  AND date <= r.ref
			ORDER BY date DESC
			LIMIT 2
		) c
		ORDER BY r.i, c.date DESC`, vehicleID, refs)
}

// PricedChargeTotalsAt sums the priced charges up to each reference.
func (r *Repository) PricedChargeTotalsAt(ctx context.Context, vehicleID string, refs []time.Time) ([]ReferenceChargeTotal, error) {
	return queryRows[ReferenceChargeTotal](ctx, r, `
		SELECT r.i,
		       COALESCE(SUM(CASE WHEN c.currency = (SELECT currency FROM vehicles WHERE id = $1) THEN c.cost ELSE c.cost * c.fx_rate END), 0),
		       COALESCE(SUM(c.kwh_added), 0)
		FROM unnest($2::timestamptz[]) WITH ORDINALITY AS r(ref, i)
		LEFT JOIN charge_logs c ON c.vehicle_id = $1 AND c.deleted_upstream_at IS NULL AND NOT `+ChargeCostToReviewSQL("c")+`
		  AND c.date <= r.ref AND (c.currency = (SELECT currency FROM vehicles WHERE id = $1) OR c.fx_rate IS NOT NULL)
		GROUP BY r.i`, vehicleID, refs)
}

// TirePricesAt reads the price of the tires at each reference: with the fittings of that date when it is historical, with
// the wheels fitted today otherwise. Purchases are bounded by the day of the reference.
func (r *Repository) TirePricesAt(ctx context.Context, vehicleID string, refs []time.Time, days []time.Time, historical []bool) ([]ReferenceTires, error) {
	return queryRows[ReferenceTires](ctx, r, `
		SELECT r.i,
		       COALESCE(SUM(t.purchase_price / GREATEST(t.estimated_lifespan_km - t.initial_distance_km, 1))
		                FILTER (WHERE
		                  (NOT r.historical AND t.current_position IN ('FL', 'FR', 'RL', 'RR'))
		                  OR (r.historical AND EXISTS (
		                    SELECT 1 FROM tire_mount_sessions ms WHERE ms.tire_id = t.id
		                      AND ms.vehicle_id = $1 AND ms.position IN ('FL', 'FR', 'RL', 'RR')
		                      AND ms.mounted_date <= r.ref
		                      AND (ms.dismounted_date IS NULL OR ms.dismounted_date > r.ref)
		                  ))), 0),
		       COALESCE(SUM(t.purchase_price), 0)
		FROM unnest($2::timestamptz[], $3::date[], $4::boolean[]) WITH ORDINALITY AS r(ref, day, historical, i)
		LEFT JOIN tires t ON t.vehicle_id = $1 AND t.purchase_date <= r.day
		GROUP BY r.i`, vehicleID, refs, days, historical)
}

// MaintenanceTotalsAt sums the maintenance and repairs of the cost ledger up to each day.
func (r *Repository) MaintenanceTotalsAt(ctx context.Context, vehicleID string, days []time.Time) ([]ReferenceAmount, error) {
	return queryRows[ReferenceAmount](ctx, r, `
		SELECT r.i, COALESCE(SUM(l.amount_eur), 0)
		FROM unnest($2::date[]) WITH ORDINALITY AS r(day, i)
		LEFT JOIN cost_ledger l ON l.vehicle_id = $1 AND l.category IN ('MAINTENANCE', 'REPAIR') AND l.entry_date <= r.day
		GROUP BY r.i`, vehicleID, days)
}

// InsurancePremiumsAt sums the premiums paid over the year before each reference. The ledger is a view: the premiums are
// read once, not once per reference.
func (r *Repository) InsurancePremiumsAt(ctx context.Context, vehicleID string, refs []time.Time) ([]ReferencePremiums, error) {
	return queryRows[ReferencePremiums](ctx, r, `
		WITH premiums AS MATERIALIZED (
			SELECT entry_date, amount_eur FROM cost_ledger WHERE vehicle_id = $1 AND category = 'INSURANCE'
		)
		SELECT r.i, w.start,
		       COALESCE((SELECT SUM(amount_eur) FROM premiums WHERE entry_date <= r.ref AND entry_date >= w.start), 0)
		FROM unnest($2::timestamptz[]) WITH ORDINALITY AS r(ref, i)
		CROSS JOIN LATERAL (
			SELECT GREATEST(r.ref - INTERVAL '365 days', MIN(entry_date)) AS start FROM premiums
			WHERE entry_date <= r.ref
		) w`, vehicleID, refs)
}

// AnnualizedInsuranceAt sums the insurance expenses in force at each reference, a recurring one over a year.
func (r *Repository) AnnualizedInsuranceAt(ctx context.Context, vehicleID string, refs []time.Time) ([]ReferenceAmount, error) {
	return queryRows[ReferenceAmount](ctx, r, `
		SELECT r.i, COALESCE(SUM(
			CASE
				WHEN m.is_recurring AND COALESCE(m.recurrence_interval_months, 0) > 0
				THEN ROUND((CASE WHEN m.currency = (SELECT currency FROM vehicles WHERE id = $1) THEN m.amount ELSE m.amount * m.fx_rate END) * 12.0 / m.recurrence_interval_months, 2)
				ELSE CASE WHEN m.currency = (SELECT currency FROM vehicles WHERE id = $1) THEN m.amount ELSE m.amount * m.fx_rate END
			END
		), 0)
		FROM unnest($2::timestamptz[]) WITH ORDINALITY AS r(ref, i)
		LEFT JOIN maintenance_expenses m ON m.vehicle_id = $1 AND m.category = 'INSURANCE'
		  AND (m.currency = (SELECT currency FROM vehicles WHERE id = $1) OR m.fx_rate IS NOT NULL)
		  AND m.date <= r.ref
		  AND (m.recurrence_end_date IS NULL OR m.recurrence_end_date >= r.ref)
		GROUP BY r.i`, vehicleID, refs)
}

// GetVehicleFuelBasis reads the powertrain of a vehicle and, for a hybrid, the consumption accepted for its fuel part.
func (r *Repository) GetVehicleFuelBasis(ctx context.Context, vehicleID string) (powertrain string, hybridL100 *float64, err error) {
	err = r.pool.QueryRow(ctx, `SELECT powertrain, hybrid_fuel_l_100km::float8 FROM vehicles WHERE id = $1`, vehicleID).Scan(&powertrain, &hybridL100)
	return powertrain, hybridL100, err
}

// DriveDistancesOfMonths sums the distance of the drives of the months asked for ("2006-01", UTC).
func (r *Repository) DriveDistancesOfMonths(ctx context.Context, vehicleID string, months []string) ([]MonthDistance, error) {
	return queryRows[MonthDistance](ctx, r, `
		SELECT to_char(start_time AT TIME ZONE 'UTC', 'YYYY-MM'),
		       COALESCE(SUM(distance_km), 0)
		FROM drives
		WHERE vehicle_id = $1
		  AND deleted_upstream_at IS NULL
		  AND to_char(start_time AT TIME ZONE 'UTC', 'YYYY-MM') = ANY($2)
		GROUP BY 1;
	`, vehicleID, months)
}
