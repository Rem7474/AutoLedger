package services

import (
	"time"

	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

// depreciationSchedule is the loss of value of an owned vehicle over time: total is reached linearly over months, and
// stops growing at until, when it is set.
type depreciationSchedule struct {
	from   time.Time
	until  *time.Time
	months float64
	total  money.Cents
}

// newDepreciationSchedule spreads the loss known at now: the realized one over the time the vehicle was owned once it is
// sold, the expected one over the expected holding period before that. ok is false when neither can be computed.
func newDepreciationSchedule(base money.Cents, from time.Time, o *models.VehicleOwnership, now time.Time) (schedule depreciationSchedule, ok bool) {
	schedule = depreciationSchedule{from: from, until: o.EndDate}
	if o.EndDate != nil && !now.Before(*o.EndDate) && o.SalePrice != nil {
		schedule.months = monthsBetween(from, *o.EndDate)
		schedule.total = base - *o.SalePrice
		return schedule, true
	}
	if o.ExpectedResaleValue == nil || o.ExpectedHoldingMonths == nil || *o.ExpectedHoldingMonths <= 0 {
		return schedule, false
	}
	schedule.months = float64(*o.ExpectedHoldingMonths)
	schedule.total = max(0, base-*o.ExpectedResaleValue)
	return schedule, true
}

// at is the value lost from the purchase to t.
func (d depreciationSchedule) at(t time.Time) money.Cents {
	ended := d.until != nil && !t.Before(*d.until)
	if ended {
		t = *d.until
	}
	if d.months <= 0 {
		// Bought and sold at the same moment
		if ended {
			return d.total
		}
		return 0
	}
	return money.FromFloat(d.total.Float() * clamp01(monthsBetween(d.from, t)/d.months))
}

// covers tells whether the vehicle is owned at some moment between two dates.
func (d depreciationSchedule) covers(start, end time.Time) bool {
	return end.After(d.from) && (d.until == nil || start.Before(*d.until))
}

// ownedPhaseSchedule is the depreciation schedule of the time the vehicle is owned: since its purchase, or since the
// purchase option of a lease was exercised. owned is false for a lease, whose rents already pay the loss of value; known
// is false when the price, the resale value or the holding period is missing.
func ownedPhaseSchedule(o *models.VehicleOwnership, now time.Time) (schedule depreciationSchedule, owned, known bool) {
	switch o.AcquisitionType {
	case models.AcquisitionCash, models.AcquisitionLoan:
		if o.PurchasePrice == nil || *o.PurchasePrice <= 0 {
			return depreciationSchedule{from: o.StartDate, until: o.EndDate}, true, false
		}
		base := *o.PurchasePrice + centsOrZero(o.PurchaseFees) - centsOrZero(o.Incentives)
		schedule, known = newDepreciationSchedule(base, o.StartDate, o, now)
		return schedule, true, known
	case models.AcquisitionLOA:
		if o.OptionExercisedDate == nil || now.Before(*o.OptionExercisedDate) {
			return schedule, false, true
		}
		if o.LeasePurchaseOptionPrice == nil {
			return depreciationSchedule{from: *o.OptionExercisedDate, until: o.EndDate}, true, false
		}
		schedule, known = newDepreciationSchedule(*o.LeasePurchaseOptionPrice, *o.OptionExercisedDate, o, now)
		return schedule, true, known
	}
	return schedule, false, true
}

// addMonthlyRealCost gives each month its share of the depreciation and the real cost that includes it. The month in
// progress counts the days gone by only. It adds no month to the timeline.
func addMonthlyRealCost(months []MonthlyCost, o *models.VehicleOwnership, now time.Time, loc *time.Location) {
	var schedule depreciationSchedule
	owned, known := false, false
	if o != nil {
		schedule, owned, known = ownedPhaseSchedule(o, now)
	}
	for i := range months {
		mc := &months[i]
		mc.DepreciationKnown = known
		start, err := time.ParseInLocation("2006-01", mc.Month, loc)
		if err != nil {
			continue
		}
		end := start.AddDate(0, 1, 0)
		if owned && !schedule.covers(start, end) {
			mc.DepreciationKnown = true
		}
		if owned && known && start.Before(now) {
			if end.After(now) {
				end = now
			}
			mc.Depreciation = schedule.at(end) - schedule.at(start)
		}
		spread := mc.spreadCost() + mc.Depreciation
		mc.RealCostNet = spread - mc.CarpoolRevenue
		// As for CostPerKm, a distance without any recorded cost has an unknown cost per km
		if mc.spreadCost() != 0 || mc.CarpoolRevenue != 0 {
			mc.RealCostPerKmNet = perKm(mc.RealCostNet, mc.DistanceKm)
		}
	}
}
