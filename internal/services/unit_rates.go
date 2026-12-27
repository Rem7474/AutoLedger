package services

import (
	"context"
	"errors"
	"math"
	"sort"
	"time"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

// GetVehicleUnitRates calculates real cost rates based on vehicle history as of now, with flagged fallbacks.
// Insurance follows the same source priority as the TCO: recorded expenses first, then vehicle settings.
func (s *CarpoolService) GetVehicleUnitRates(ctx context.Context, vehicleID string) (*UnitRates, error) {
	return s.GetVehicleUnitRatesAt(ctx, vehicleID, nil)
}

// GetVehicleUnitRatesAt calculates real cost rates referencing a specific point in time (e.g. trip date).
// Electricity is estimated using the weighted average of the last 2 charges prior to ref if spaced by <= 5 days (or the single last charge),
// falling back to the vehicle's historical average if no recent charges exist.
func (s *CarpoolService) GetVehicleUnitRatesAt(ctx context.Context, vehicleID string, refTime *time.Time) (*UnitRates, error) {
	rates, err := s.GetVehicleUnitRatesAtMany(ctx, vehicleID, []*time.Time{refTime})
	if err != nil {
		return nil, err
	}
	return rates[0], nil
}

// DriveRates returns the unit rates in force when each drive ended (when it started, for a drive with no end),
// by drive id. A drive's cost is its distance and energy priced at these rates, so that the drive list, the cost
// by tag and a carpool leg all give a drive the same cost, and a cost entered afterwards (a charge, a tire, an
// expense dated before the drive) reaches it while a later one does not.
func (s *CarpoolService) DriveRates(ctx context.Context, vehicleID string, drives []models.Drive) (map[string]*UnitRates, error) {
	byDrive := make(map[string]*UnitRates, len(drives))
	if len(drives) == 0 {
		return byDrive, nil
	}
	refs := make([]*time.Time, len(drives))
	for i := range drives {
		t := driveReference(drives[i])
		refs[i] = &t
	}
	rates, err := s.GetVehicleUnitRatesAtMany(ctx, vehicleID, refs)
	if err != nil {
		return nil, err
	}
	for i, d := range drives {
		byDrive[d.ID] = rates[i]
	}
	return byDrive, nil
}

// driveReference is the instant a drive is priced at: its end, or its start when it has none.
func driveReference(d models.Drive) time.Time {
	if !d.EndTime.IsZero() {
		return d.EndTime
	}
	return d.StartTime
}

// unitRateInputs is what the rates of one reference point are computed from.
type unitRateInputs struct {
	totalDistance   float64
	recent          []chargeSample
	pricedCost      money.Cents
	pricedKwh       float64
	mountedTireRate float64
	totalTiresCost  money.Cents
	totalMaintCost  money.Cents
	windowStart     *time.Time
	insuranceCost   money.Cents
	windowKm        float64
	annualizedMaint money.Cents
}

type chargeSample struct {
	date time.Time
	kwh  float64
	cost money.Cents
}

// GetVehicleUnitRatesAtMany computes the rates at several reference points with one round trip per kind of input,
// whatever their number: the same queries as for a single point, run for each point of an array. A nil reference
// is now, priced on the wheels fitted today.
func (s *CarpoolService) GetVehicleUnitRatesAtMany(ctx context.Context, vehicleID string, refTimes []*time.Time) ([]*UnitRates, error) {
	n := len(refTimes)
	refs := make([]time.Time, n)
	days := make([]time.Time, n)
	historical := make([]bool, n)
	for i, rt := range refTimes {
		ref := time.Now()
		if rt != nil && !rt.IsZero() {
			ref, historical[i] = *rt, true
		}
		refs[i] = ref
		// Columns of type date (purchases, ledger entries) are bounded by the calendar day of the reference, in its
		// own location, so that every date clause agrees; instants (drive starts, fittings) keep the time of day.
		days[i] = time.Date(ref.Year(), ref.Month(), ref.Day(), 0, 0, 0, 0, time.UTC)
	}
	in := make([]unitRateInputs, n)

	// Distance driven up to each reference. The drives are read once and summed by prefix, so the work does not grow
	// with the number of references times the number of drives.
	odometer, err := s.driveDistances(ctx, vehicleID)
	if err != nil {
		return nil, err
	}
	// The drives only count the trips the vehicle was fed, so a cost accumulated over the years is spread over the
	// distance the odometer shows when that is larger.
	curve := NewOdometerCurve(s.odometerAnchors(ctx, vehicleID))
	// The rates of a past date are read with the readings of that date only, so a reading entered later does not move them
	curveAt := func(i int) OdometerCurve {
		if historical[i] {
			return curve.Until(refs[i])
		}
		return curve
	}
	for i, ref := range refs {
		in[i].totalDistance = coveredDistanceKm(odometer.between(nil, ref), curveAt(i), time.Time{}, ref)
	}

	// 1. Electricity rate (vehicle currency/kWh): try the last 2 priced charges prior to or at ref. A confirmed free charge is a
	// known price of zero, so only a cost still to be completed is skipped.
	charges, err := s.repo.LastPricedChargesAt(ctx, vehicleID, refs)
	if err != nil {
		return nil, err
	}
	for _, r := range charges {
		if r.Kwh > 0 {
			in[r.Ref-1].recent = append(in[r.Ref-1].recent, chargeSample{date: r.Date, kwh: r.Kwh, cost: r.Cost})
		}
	}

	// 2. Fallback to all priced charges history if no recent charge was found
	priced, err := s.repo.PricedChargeTotalsAt(ctx, vehicleID, refs)
	if err != nil {
		return nil, err
	}
	for _, r := range priced {
		in[r.Ref-1].pricedCost, in[r.Ref-1].pricedKwh = r.Cost, r.Kwh
	}

	// Tires rate: use the fittings at the trip date for a historical estimate, not the wheels fitted today.
	tires, err := s.repo.TirePricesAt(ctx, vehicleID, refs, days, historical)
	if err != nil {
		return nil, err
	}
	for _, r := range tires {
		in[r.Ref-1].mountedTireRate, in[r.Ref-1].totalTiresCost = r.PerKm, r.Total
	}

	// Maintenance and repairs from the cost ledger
	maintenance, err := s.repo.MaintenanceTotalsAt(ctx, vehicleID, days)
	if err != nil {
		return nil, err
	}
	for _, r := range maintenance {
		in[r.Ref-1].totalMaintCost = r.Amount
	}

	// Insurance: premiums paid over the window divided by the kilometers driven over the same window
	premiums, err := s.repo.InsurancePremiumsAt(ctx, vehicleID, refs)
	if err != nil {
		return nil, err
	}
	for _, r := range premiums {
		i := int(r.Ref - 1)
		in[i].windowStart, in[i].insuranceCost = r.Start, r.Amount
		if r.Start != nil {
			in[i].windowKm = coveredDistanceKm(odometer.between(r.Start, refs[i]), curveAt(i), *r.Start, refs[i])
		}
	}

	// Insurance recorded as maintenance expenses, annualised
	annualized, err := s.repo.AnnualizedInsuranceAt(ctx, vehicleID, refs)
	if err != nil {
		return nil, err
	}
	for _, r := range annualized {
		in[r.Ref-1].annualizedMaint = r.Amount
	}

	ownership, err := s.repo.GetVehicleOwnership(ctx, vehicleID)
	if err != nil && !errors.Is(err, database.ErrNotFound) {
		return nil, err
	}

	out := make([]*UnitRates, n)
	for i := range refs {
		out[i] = ratesFromInputs(&in[i], refs[i], ownership)
	}
	if err := s.applyFuelRates(ctx, vehicleID, ownership, out, refs, historical); err != nil {
		return nil, err
	}
	return out, nil
}

// applyFuelRates switches the rates of a fuel-only vehicle to its fuel (a hybrid gets the fuel rates of its fuel part
// next to its electricity rate): the consumption measured between full tanks
// and the average price per litre of its fill-ups, as of each reference like the electricity rate: a fill-up or a
// reading dated after a drive does not move the rates of that drive. A reference that is now (not historical) sees
// the whole history. Without a consumption or a price the energy stays unknown, never replaced by a default.
func (s *CarpoolService) applyFuelRates(ctx context.Context, vehicleID string, ownership *models.VehicleOwnership, rates []*UnitRates, refs []time.Time, historical []bool) error {
	powertrain, hybridL100, err := s.repo.GetVehicleFuelBasis(ctx, vehicleID)
	if err != nil {
		return err
	}
	hybrid := models.PowertrainIsHybrid(powertrain)
	if !hybrid && !models.PowertrainIsFuelOnly(powertrain) {
		return nil
	}
	logs, err := s.repo.ListFuelLogs(ctx, vehicleID)
	if err != nil {
		return err
	}
	readings, err := s.repo.ListOdometerCheckpoints(ctx, vehicleID)
	if err != nil {
		return err
	}
	odoRefs := BuildOdometerRefs(readings, ownership)
	for i, r := range rates {
		stats := ComputeFuelStats(fuelLogsUntil(logs, refs[i], historical[i]), odometerRefsUntil(odoRefs, refs[i], historical[i]))
		r.FuelPricePerLiter = stats.AvgPricePerLiter
		if hybrid {
			// A hybrid keeps its electricity rate; its fuel part is the accepted consumption on the kilometres driven
			// on fuel, at the price of the fill-ups as of the drive. The fill-up consumption is not used: it mixes
			// the electric kilometres in.
			r.Hybrid = true
			if hybridL100 != nil {
				r.FuelLitresPer100 = *hybridL100
			}
			continue
		}
		r.FuelOnly = true
		if stats.ConsumptionL100 != nil {
			r.FuelLitresPer100 = *stats.ConsumptionL100
		}
	}
	return nil
}

func fuelLogsUntil(logs []models.FuelLog, ref time.Time, historical bool) []models.FuelLog {
	if !historical {
		return logs
	}
	out := make([]models.FuelLog, 0, len(logs))
	for _, l := range logs {
		if !l.Date.After(ref) {
			out = append(out, l)
		}
	}
	return out
}

func odometerRefsUntil(refs []OdometerRef, ref time.Time, historical bool) []OdometerRef {
	if !historical {
		return refs
	}
	out := make([]OdometerRef, 0, len(refs))
	for _, r := range refs {
		if !r.Date.After(ref) {
			out = append(out, r)
		}
	}
	return out
}

// driveOdometer is the distance of a vehicle's drives by start time, as running totals.
type driveOdometer struct {
	starts []time.Time
	total  []float64 // total[i] is the distance of the drives starting at or before starts[i]
}

func (s *CarpoolService) driveDistances(ctx context.Context, vehicleID string) (*driveOdometer, error) {
	drives, err := s.repo.ListDriveDistances(ctx, vehicleID)
	if err != nil {
		return nil, err
	}
	o := &driveOdometer{}
	var sum float64
	for _, d := range drives {
		sum += d.Km
		o.starts, o.total = append(o.starts, d.Start), append(o.total, sum)
	}
	return o, nil
}

// upTo is the distance of the drives that started at or before t.
func (o *driveOdometer) upTo(t time.Time) float64 {
	n := sort.Search(len(o.starts), func(i int) bool { return o.starts[i].After(t) })
	if n == 0 {
		return 0
	}
	return o.total[n-1]
}

// between is the distance of the drives that started within [from, to], from the beginning when from is nil.
func (o *driveOdometer) between(from *time.Time, to time.Time) float64 {
	km := o.upTo(to)
	if from != nil {
		n := sort.Search(len(o.starts), func(i int) bool { return !o.starts[i].Before(*from) })
		if n > 0 {
			km -= o.total[n-1]
		}
	}
	return math.Max(0, math.Round(km*1e6)/1e6)
}

// ratesFromInputs turns the inputs of one reference point into its unit rates.
func ratesFromInputs(in *unitRateInputs, ref time.Time, ownership *models.VehicleOwnership) *UnitRates {
	rates := DefaultUnitRates()

	const maxChargeAge = 30 * 24 * time.Hour
	const maxChargeInterval = 5 * 24 * time.Hour
	if recent := in.recent; len(recent) > 0 && ref.Sub(recent[0].date) <= maxChargeAge {
		if len(recent) >= 2 && recent[0].date.Sub(recent[1].date) <= maxChargeInterval {
			totalCost := recent[0].cost + recent[1].cost
			totalKwh := recent[0].kwh + recent[1].kwh
			if totalKwh > 0 {
				rates.ElectricityPerKwh = totalCost.Float() / totalKwh
				rates.ElectricitySource = RateSourceRecentCharges
			}
		} else {
			rates.ElectricityPerKwh = recent[0].cost.Float() / recent[0].kwh
			rates.ElectricitySource = RateSourceRecentCharges
		}
	}

	// Fallback to all priced charges history if no recent charge was found
	if rates.ElectricitySource == RateSourceUnknown && in.pricedKwh > 0 {
		rates.ElectricityPerKwh = in.pricedCost.Float() / in.pricedKwh
		rates.ElectricitySource = RateSourceHistory
	}

	if in.mountedTireRate > 0 {
		rates.TiresPerKm = in.mountedTireRate
		rates.TiresSource = RateSourceMountedTires
	} else if in.totalDistance > 500 && in.totalTiresCost > 0 {
		rates.TiresPerKm = in.totalTiresCost.Float() / in.totalDistance
		rates.TiresSource = RateSourceHistory
	}

	if in.totalDistance > 500 && in.totalMaintCost > 0 {
		rates.MaintenancePerKm = in.totalMaintCost.Float() / in.totalDistance
		rates.MaintenanceSource = RateSourceHistory
	}

	annualInsurance := in.annualizedMaint
	if in.insuranceCost > annualInsurance {
		annualInsurance = in.insuranceCost
	}
	if annualInsurance > 0 {
		rates.DailyInsuranceCost = money.FromFloat(annualInsurance.Float() / 365.25)
		rates.MonthlyInsuranceCost = money.FromFloat(annualInsurance.Float() / 12.0)
	}

	// Services included in a running lease contract
	if ownership != nil && ownership.InLeasePhase(ref) {
		if ownership.LeaseIncludesMaintenance {
			rates.MaintenancePerKm, rates.MaintenanceSource = 0, RateSourceIncluded
		}
		if ownership.LeaseIncludesTires {
			rates.TiresPerKm, rates.TiresSource = 0, RateSourceIncluded
		}
	}

	if ownership != nil && ownership.InLeasePhase(ref) && ownership.LeaseIncludesInsurance {
		rates.InsuranceSource = InsuranceSourceIncluded
		rates.InsurancePerKm = 0
		rates.DailyInsuranceCost = 0
		rates.MonthlyInsuranceCost = 0
	} else {
		windowCost, windowKm := in.insuranceCost, in.windowKm
		switch {
		case in.windowStart != nil && windowCost > 0 && windowKm >= minInsuranceWindowKm:
			rates.InsurancePerKm = windowCost.Float() / windowKm
			rates.InsuranceSource = InsuranceSourceRecordedExpenses
			rates.InsuranceWindowCost = &windowCost
			rates.InsuranceWindowKm = &windowKm
		case (in.windowStart != nil && windowCost > 0) || annualInsurance > 0:
			rates.InsuranceSource = InsuranceSourceInsufficientKm
			if windowCost > 0 {
				rates.InsuranceWindowCost = &windowCost
				rates.InsuranceWindowKm = &windowKm
			}
		}
	}

	rates.ElectricityPerKwh = round3(rates.ElectricityPerKwh)
	rates.TiresPerKm = round3(rates.TiresPerKm)
	rates.MaintenancePerKm = round3(rates.MaintenancePerKm)
	rates.InsurancePerKm = round3(rates.InsurancePerKm)
	return rates
}
