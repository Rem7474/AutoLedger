package database

import (
	"context"
	"fmt"
	"time"

	"github.com/teslacost/teslacost/internal/apierror"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

// GetFleetSummary aggregates multi-vehicle household metrics. Months are calendar months of the reporting timezone
// (an IANA name, UTC when unknown), the same boundaries as the vehicle TCO.
func (r *Repository) GetFleetSummary(ctx context.Context, userID, timezone string) (*models.FleetSummaryResponse, error) {
	vehicles, err := r.ListVehiclesByUserID(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to fetch household vehicles: %w", err)
	}

	// Without a vehicle there is no currency to name: the summary carries none rather than a guessed one.
	baseCurrency := ""
	if len(vehicles) > 0 {
		baseCurrency = vehicles[0].Currency
	}

	res := &models.FleetSummaryResponse{
		TotalVehicles:  len(vehicles),
		Currency:       baseCurrency,
		Totals:         []models.FleetCurrencyTotal{},
		MonthlyCosts:   []models.FleetMonthlyCost{},
		Vehicles:       []models.VehicleFleetMetric{},
		MemberKmShares: []models.MemberKmShare{},
	}

	if err := r.pool.QueryRow(ctx, `SELECT fleet_monthly_budget, fleet_monthly_budget_currency FROM users WHERE id = $1`, userID).Scan(&res.MonthlyBudget, &res.BudgetCurrency); err != nil {
		return nil, fmt.Errorf("failed to read the fleet budget: %w", err)
	}

	if len(vehicles) == 0 {
		return res, nil
	}

	vehicleIDs := make([]string, len(vehicles))
	vehicleMap := make(map[string]models.Vehicle, len(vehicles))
	for i, v := range vehicles {
		vehicleIDs[i] = v.ID
		vehicleMap[v.ID] = v
	}

	loc, err := time.LoadLocation(timezone)
	if err != nil {
		loc = time.UTC
		timezone = "UTC"
	}
	now := time.Now().In(loc)
	startOfMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, loc)
	startOfHistory := driverHistoryStart(now)
	res.CurrentMonth = now.Format("2006-01")

	// 1. Per-vehicle current month distance
	monthlyDistQuery := `
		SELECT vehicle_id, COALESCE(SUM(distance_km), 0)
		FROM drives
		WHERE vehicle_id::text = ANY($1)
		  AND start_time >= $2
		  AND deleted_upstream_at IS NULL
		GROUP BY vehicle_id;
	`
	monthDistByVeh := make(map[string]float64)
	rows, err := r.pool.Query(ctx, monthlyDistQuery, vehicleIDs, startOfMonth)
	if err == nil {
		for rows.Next() {
			var vid string
			var km float64
			if err := rows.Scan(&vid, &km); err == nil {
				monthDistByVeh[vid] = km
			}
		}
		rows.Close()
	}

	// 2. Per-vehicle current month energy kWh
	monthlyEnergyQuery := `
		SELECT vehicle_id, COALESCE(SUM(kwh_added), 0)
		FROM charge_logs
		WHERE vehicle_id::text = ANY($1)
		  AND date >= $2
		  AND deleted_upstream_at IS NULL
		GROUP BY vehicle_id;
	`
	monthEnergyByVeh := make(map[string]float64)
	rows, err = r.pool.Query(ctx, monthlyEnergyQuery, vehicleIDs, startOfMonth)
	if err == nil {
		for rows.Next() {
			var vid string
			var kwh float64
			if err := rows.Scan(&vid, &kwh); err == nil {
				monthEnergyByVeh[vid] = kwh
			}
		}
		rows.Close()
	}

	// 3. Current month costs from cost_ledger
	monthCostByVeh := make(map[string]money.Cents)
	ledgerMonthQuery := `
		SELECT vehicle_id, COALESCE(SUM(amount_eur), 0)
		FROM cost_ledger
		WHERE vehicle_id::text = ANY($1) AND entry_date >= $2
		GROUP BY vehicle_id;
	`
	rows, err = r.pool.Query(ctx, ledgerMonthQuery, vehicleIDs, startOfMonth)
	if err == nil {
		for rows.Next() {
			var vid string
			var costEur float64
			if err := rows.Scan(&vid, &costEur); err == nil {
				monthCostByVeh[vid] = money.FromFloat(costEur)
			}
		}
		rows.Close()
	}

	for _, v := range vehicles {
		mDist := monthDistByVeh[v.ID]
		mCost := monthCostByVeh[v.ID]
		mKwh := monthEnergyByVeh[v.ID]

		if v.Currency == baseCurrency {
			res.CurrentMonthCost += mCost
		}
		res.CurrentMonthDistanceKm += mDist
		res.CurrentMonthEnergyKwh += mKwh

		res.Vehicles = append(res.Vehicles, models.VehicleFleetMetric{
			VehicleID:       v.ID,
			Name:            v.Name,
			Make:            v.Make,
			Model:           v.Model,
			Currency:        v.Currency,
			CurrentOdometer: v.CurrentOdometer,
			MonthDistanceKm: mDist,
			MonthCost:       mCost,
		})
	}

	res.Totals = models.FleetCurrencyTotals(res.Vehicles)

	// 4. Monthly fleet history (last 12 months)
	historyQuery := `
		SELECT TO_CHAR(entry_date AT TIME ZONE $3, 'YYYY-MM') as month_str,
		       vehicle_id,
		       category,
		       COALESCE(SUM(amount_eur), 0) as total_eur
		FROM cost_ledger
		WHERE vehicle_id::text = ANY($1) AND entry_date >= $2
		GROUP BY month_str, vehicle_id, category
		ORDER BY month_str ASC;
	`
	type monthBucket struct {
		totalCost  money.Cents
		energyCost money.Cents
		otherCost  money.Cents
		byVeh      map[string]money.Cents
	}
	buckets := make(map[string]*monthBucket)

	rows, err = r.pool.Query(ctx, historyQuery, vehicleIDs, startOfHistory, timezone)
	if err == nil {
		for rows.Next() {
			var mStr, vid, cat string
			var eur float64
			if err := rows.Scan(&mStr, &vid, &cat, &eur); err == nil {
				if vehicleMap[vid].Currency != baseCurrency {
					continue
				}
				b, ok := buckets[mStr]
				if !ok {
					b = &monthBucket{byVeh: make(map[string]money.Cents)}
					buckets[mStr] = b
				}
				cents := money.FromFloat(eur)
				b.totalCost += cents
				if cat == "ENERGY" {
					b.energyCost += cents
				} else {
					b.otherCost += cents
				}
				b.byVeh[vid] += cents
			}
		}
		rows.Close()
	}

	// Distance per month for history
	distHistoryQuery := `
		SELECT TO_CHAR(start_time AT TIME ZONE $3, 'YYYY-MM') as month_str,
		       COALESCE(SUM(distance_km), 0)
		FROM drives
		WHERE vehicle_id::text = ANY($1) AND start_time >= $2 AND deleted_upstream_at IS NULL
		GROUP BY month_str;
	`
	distByMonth := make(map[string]float64)
	rows, err = r.pool.Query(ctx, distHistoryQuery, vehicleIDs, startOfHistory, timezone)
	if err == nil {
		for rows.Next() {
			var mStr string
			var km float64
			if err := rows.Scan(&mStr, &km); err == nil {
				distByMonth[mStr] = km
			}
		}
		rows.Close()
	}

	// Generate ordered month list
	for i := 0; i < 12; i++ {
		mDate := startOfHistory.AddDate(0, i, 0)
		mStr := mDate.Format("2006-01")
		b := buckets[mStr]
		if b == nil {
			b = &monthBucket{byVeh: make(map[string]money.Cents)}
		}
		res.MonthlyCosts = append(res.MonthlyCosts, models.FleetMonthlyCost{
			Month:      mStr,
			TotalCost:  b.totalCost,
			EnergyCost: b.energyCost,
			OtherCost:  b.otherCost,
			DistanceKm: distByMonth[mStr],
			ByVehicle:  b.byVeh,
		})
	}

	// 5. Member Km Shares
	// A split that cannot be read leaves the list empty, the rest of the summary stands
	if shares, err := r.driverKmShares(ctx, vehicleIDs, startOfHistory); err == nil {
		res.MemberKmShares = shares
	}

	return res, nil
}

// SetFleetMonthlyBudget stores the household monthly budget in the currency of the first vehicle and returns that
// currency; nil removes the budget. A budget needs a vehicle to name its currency.
func (r *Repository) SetFleetMonthlyBudget(ctx context.Context, userID string, budget *money.Cents) (*string, error) {
	var currency *string
	if budget != nil {
		vehicles, err := r.ListVehiclesByUserID(ctx, userID)
		if err != nil {
			return nil, fmt.Errorf("failed to fetch household vehicles: %w", err)
		}
		if len(vehicles) == 0 {
			return nil, apierror.New("fleet.no_vehicle", "Add a vehicle before setting a budget: the budget is in the currency of the first one")
		}
		currency = &vehicles[0].Currency
	}
	tag, err := r.pool.Exec(ctx, `UPDATE users SET fleet_monthly_budget = $2, fleet_monthly_budget_currency = $3, updated_at = NOW() WHERE id = $1`, userID, budget, currency)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, ErrNotFound
	}
	return currency, nil
}
