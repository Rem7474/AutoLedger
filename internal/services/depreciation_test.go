package services

import (
	"context"
	"math"
	"testing"
	"time"

	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

func bought(start time.Time, price, resale float64, holding int) *models.VehicleOwnership {
	p, r := money.FromFloat(price), money.FromFloat(resale)
	return &models.VehicleOwnership{AcquisitionType: models.AcquisitionCash, StartDate: start, PurchasePrice: &p, ExpectedResaleValue: &r, ExpectedHoldingMonths: &holding}
}

// monthsFrom is a timeline of empty months from the first one to the one of now.
func monthsFrom(first string, now time.Time) []MonthlyCost {
	return fillMonths([]MonthlyCost{{Month: first}}, now.Format("2006-01"))
}

func depreciationSum(months []MonthlyCost) (total money.Cents) {
	for _, m := range months {
		total += m.Depreciation
	}
	return total
}

func TestMonthlyDepreciationAddsUpToTheOneOfTheVehicle(t *testing.T) {
	now := time.Date(2026, 12, 26, 15, 0, 0, 0, time.UTC)
	sale := money.FromFloat(19123.45)
	sold := bought(d(2024, 3, 17), 31999.99, 12000, 60)
	soldOn := d(2026, 8, 9)
	sold.EndDate, sold.SalePrice = &soldOn, &sale
	gain := bought(d(2025, 1, 10), 20000, 15000, 48)
	gainOn, gainPrice := d(2025, 11, 10), money.FromFloat(21000)
	gain.EndDate, gain.SalePrice = &gainOn, &gainPrice
	option, optionResale, holding := money.FromFloat(23500), money.FromFloat(9000), 36
	exercised := d(2026, 2, 14)
	loa := &models.VehicleOwnership{AcquisitionType: models.AcquisitionLOA, StartDate: d(2023, 2, 14), LeasePurchaseOptionPrice: &option,
		OptionExercisedDate: &exercised, ExpectedResaleValue: &optionResale, ExpectedHoldingMonths: &holding}

	for name, c := range map[string]struct {
		o     *models.VehicleOwnership
		first string
	}{
		"bought mid-month":              {bought(d(2024, 3, 17), 31999.99, 12000, 60), "2024-03"},
		"past the holding period":       {bought(d(2020, 5, 3), 15000, 4000, 36), "2020-05"},
		"sold at a loss":                {sold, "2024-03"},
		"sold for more than its price":  {gain, "2025-01"},
		"lease, then option exercised":  {loa, "2023-02"},
		"worth more than it was bought": {bought(d(2025, 6, 1), 10000, 12000, 24), "2025-06"},
	} {
		months := monthsFrom(c.first, now)
		addMonthlyRealCost(months, c.o, now, time.UTC)
		schedule, _, known := ownedPhaseSchedule(c.o, now)
		if got, want := depreciationSum(months), schedule.at(now); got != want || !known {
			t.Errorf("%s: months add up to %s, want %s (known %v)", name, got, want, known)
		}
		if c.o.IsLease() {
			continue
		}
		if want := ComputeOwnershipCosts(c.o, now, 0).Depreciation; depreciationSum(months) != want {
			t.Errorf("%s: months add up to %s, the vehicle lost %s", name, depreciationSum(months), want)
		}
	}
}

func TestMonthlyDepreciationOfASaleIsSpreadOverTheOwnership(t *testing.T) {
	now := d(2026, 12, 26)
	o := bought(d(2025, 1, 1), 20000, 14000, 60)
	end, sale := d(2026, 1, 1), money.FromFloat(8000)
	o.EndDate, o.SalePrice = &end, &sale
	months := monthsFrom("2025-01", now)
	addMonthlyRealCost(months, o, now, time.UTC)
	for _, m := range months {
		if m.Month >= "2026-01" {
			if m.Depreciation != 0 || !m.DepreciationKnown {
				t.Errorf("%s: nothing is lost after the sale, got %+v", m.Month, m)
			}
			continue
		}
		if v := m.Depreciation.Float(); math.Abs(v-1000) > 90 {
			t.Errorf("%s: expected about 1000 of the 12000 lost, got %v", m.Month, v)
		}
	}
}

func TestMonthlyDepreciationOfALeaseIsKnownAndZero(t *testing.T) {
	now := d(2026, 12, 26)
	for _, kind := range []string{models.AcquisitionLOA, models.AcquisitionLLD} {
		months := monthsFrom("2026-01", now)
		addMonthlyRealCost(months, &models.VehicleOwnership{AcquisitionType: kind, StartDate: d(2026, 1, 1)}, now, time.UTC)
		if depreciationSum(months) != 0 || !months[5].DepreciationKnown {
			t.Errorf("%s: %+v", kind, months[5])
		}
	}
}

func TestMonthlyDepreciationSaysWhenItIsUnknown(t *testing.T) {
	now := d(2026, 12, 26)
	noResale := bought(d(2026, 3, 10), 30000, 0, 48)
	noResale.ExpectedResaleValue = nil
	exercised := d(2026, 3, 10)
	for name, o := range map[string]*models.VehicleOwnership{
		"no resale value":        noResale,
		"no price":               {AcquisitionType: models.AcquisitionLoan, StartDate: d(2026, 3, 10)},
		"option without a price": {AcquisitionType: models.AcquisitionLOA, StartDate: d(2023, 3, 10), OptionExercisedDate: &exercised},
	} {
		months := monthsFrom("2026-01", now)
		addMonthlyRealCost(months, o, now, time.UTC)
		if !months[1].DepreciationKnown || months[2].DepreciationKnown || months[11].DepreciationKnown || depreciationSum(months) != 0 {
			t.Errorf("%s: unknown from the purchase on only: %+v", name, months)
		}
	}
	months := monthsFrom("2026-01", now)
	addMonthlyRealCost(months, nil, now, time.UTC)
	if months[0].DepreciationKnown {
		t.Error("without a contract the loss of value is unknown")
	}
}

func TestMonthlyRealCostCountsTheSpreadCostTheDepreciationAndThePassengers(t *testing.T) {
	now := d(2026, 12, 26)
	o := bought(d(2026, 11, 1), 36000, 0, 36)
	full := MonthlyCost{Month: "2026-11", DistanceKm: 1000, Energy: 5000, Maintenance: 60000, MaintenanceAmortized: 1000, CarpoolRevenue: 2000}
	months := []MonthlyCost{full, {Month: "2026-12", DistanceKm: 500}, {Month: "2027-01"}}
	addMonthlyRealCost(months, o, now, time.UTC)

	nov := months[0]
	if want := money.Cents(5000+1000-2000) + nov.Depreciation; nov.Depreciation <= 0 || nov.RealCostNet != want || nov.RealCostPerKmNet == nil || math.Abs(*nov.RealCostPerKmNet-want.Float()/1000) > 0.001 {
		t.Errorf("november: %+v", nov)
	}
	if dec := months[1]; dec.Depreciation <= 0 || dec.Depreciation >= nov.Depreciation || dec.RealCostPerKmNet != nil {
		t.Errorf("the month in progress counts the days gone by, and no cost recorded leaves the cost per km unknown: %+v", dec)
	}
	if months[2].Depreciation != 0 {
		t.Errorf("nothing is lost in a month to come: %+v", months[2])
	}
}

func TestIntegrationMonthlyDepreciationMatchesTheVehicleTotal(t *testing.T) {
	_, repo := setupIntegrationDB(t, false)
	ctx := context.Background()
	v := mustVehicle(t, repo, "monthly-depreciation@example.com")
	start := time.Now().AddDate(0, -7, 0)
	o := bought(start, 41990, 18000, 48)
	o.VehicleID = v.ID
	if err := repo.SaveVehicleOwnership(ctx, o); err != nil {
		t.Fatal(err)
	}
	mustDrive(t, repo, v.ID, 1, start, 100, 80)

	sum, err := NewTCOService(repo.Pool(), "Europe/Paris").ComputeVehicleTCO(ctx, v.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got := depreciationSum(sum.MonthlyCosts); got <= 0 || got != sum.DepreciationCost {
		t.Fatalf("the months add up to %s, the vehicle lost %s", got, sum.DepreciationCost)
	}
}
