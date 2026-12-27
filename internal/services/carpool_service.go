package services

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

// carpoolStore is the narrow slice of *database.Repository that CarpoolService actually
// needs. Consumer-defined so tests can supply a fake without a real database (mirrors the
// syncStore interface in sync_service.go).
type carpoolStore interface {
	GetVehicleOwnership(ctx context.Context, vehicleID string) (*models.VehicleOwnership, error)
	GetDriveByID(ctx context.Context, driveID, vehicleID string) (*models.Drive, error)
	GetDrivesByIDs(ctx context.Context, vehicleID string, driveIDs []string) ([]models.Drive, error)
	GetTripGroupDrives(ctx context.Context, vehicleID, tripGroupID string) ([]models.Drive, error)
	GetTollExpensesForDrives(ctx context.Context, vehicleID string, driveIDs []string) (map[string]money.Cents, error)
	GetCarpoolTrip(ctx context.Context, id, vehicleID string) (*models.CarpoolTripWithPassengers, error)
	UpdateCarpoolTrip(ctx context.Context, trip *models.CarpoolTrip, legs []models.CarpoolLeg, passengers []models.CarpoolPassenger) error
	UpdateCarpoolLegCosts(ctx context.Context, trip *models.CarpoolTripWithPassengers) error
	ListCarpoolTrips(ctx context.Context, vehicleID string) ([]models.CarpoolTripWithPassengers, error)
	ListOdometerAnchors(ctx context.Context, vehicleID string) ([]database.OdometerAnchor, error)
	ListFuelLogs(ctx context.Context, vehicleID string) ([]models.FuelLog, error)
	ListOdometerCheckpoints(ctx context.Context, vehicleID string) ([]models.OdometerCheckpoint, error)
	unitRateStore
}

// unitRateStore reads what the unit rates of a vehicle are computed from.
type unitRateStore interface {
	ListDriveDistances(ctx context.Context, vehicleID string) ([]database.DriveDistance, error)
	DriveDistancesOfMonths(ctx context.Context, vehicleID string, months []string) ([]database.MonthDistance, error)
	LastPricedChargesAt(ctx context.Context, vehicleID string, refs []time.Time) ([]database.ReferenceCharge, error)
	PricedChargeTotalsAt(ctx context.Context, vehicleID string, refs []time.Time) ([]database.ReferenceChargeTotal, error)
	TirePricesAt(ctx context.Context, vehicleID string, refs, days []time.Time, historical []bool) ([]database.ReferenceTires, error)
	MaintenanceTotalsAt(ctx context.Context, vehicleID string, days []time.Time) ([]database.ReferenceAmount, error)
	InsurancePremiumsAt(ctx context.Context, vehicleID string, refs []time.Time) ([]database.ReferencePremiums, error)
	AnnualizedInsuranceAt(ctx context.Context, vehicleID string, refs []time.Time) ([]database.ReferenceAmount, error)
	GetVehicleFuelBasis(ctx context.Context, vehicleID string) (powertrain string, hybridL100 *float64, err error)
}

type CarpoolService struct {
	repo carpoolStore
}

func NewCarpoolService(repo carpoolStore) *CarpoolService {
	return &CarpoolService{
		repo: repo,
	}
}

// Rate sources exposed to the UI so that estimates are never mistaken for measured costs.
const (
	RateSourceRecentCharges = "RECENT_CHARGES"
	RateSourceHistory       = "HISTORY"
	RateSourceMountedTires  = "MOUNTED_TIRES"
	// RateSourceUnknown marks a rate with no history behind it: the component is not priced, never replaced by a
	// built-in amount (which would be in one currency whatever the vehicle's).
	RateSourceUnknown       = "UNKNOWN"
	RateSourceIncluded      = "INCLUDED_IN_LEASE"
	EnergySourceMeasured    = "MEASURED"
	EnergySourceConsumption = "CONSUMPTION"
	EnergySourceDefault     = "DEFAULT"
	// EnergySourceFuel is a fuel-only vehicle's energy priced from its fill-ups; EnergySourceUnknown is one whose
	// fill-ups give no consumption or price yet.
	EnergySourceFuel    = "FUEL"
	EnergySourceUnknown = "UNKNOWN"
)

// Fallback consumption used only when a drive has neither measured energy nor a vehicle consumption.
const (
	defaultConsumptionKwh100 = 16.5
	// Minimum distance over the insurance window for a meaningful per-km share.
	minInsuranceWindowKm = 500.0
)

type UnitRates struct {
	// FuelOnly marks a vehicle that burns fuel and cannot charge: its energy is priced from its fill-ups
	// (FuelLitresPer100 and FuelPricePerLiter, zero when the fill-ups do not give them), never from a kWh rate.
	FuelOnly bool
	// Hybrid marks a vehicle that charges and burns fuel: a drive splits between ElectricityPerKwh and the fuel rates
	// (FuelLitresPer100 is the consumption on the kilometres driven on fuel).
	Hybrid            bool
	FuelLitresPer100  float64
	FuelPricePerLiter float64
	ElectricityPerKwh float64
	ElectricitySource string
	TiresPerKm        float64
	TiresSource       string
	MaintenancePerKm  float64
	MaintenanceSource string
	// InsurancePerKm shares the insurance premiums paid over the last 12 months (or since the first premium)
	// across the kilometers actually driven over the same window.
	InsurancePerKm       float64
	InsuranceSource      string // RECORDED_EXPENSES | INCLUDED_IN_LEASE | INSUFFICIENT_DISTANCE | NONE
	InsuranceWindowCost  *money.Cents
	InsuranceWindowKm    *float64
	DailyInsuranceCost   money.Cents
	MonthlyInsuranceCost money.Cents
}

// DefaultUnitRates returns the rates of a vehicle without history: every component is unknown, not priced.
func DefaultUnitRates() *UnitRates {
	return &UnitRates{
		ElectricitySource: RateSourceUnknown,
		TiresSource:       RateSourceUnknown,
		MaintenanceSource: RateSourceUnknown,
		InsuranceSource:   InsuranceSourceNone,
	}
}

// HasUnknownRate reports whether a priced component of a drive has no rate behind it, so its cost is missing from the
// total rather than estimated.
func (r *UnitRates) HasUnknownRate() bool {
	if r.FuelOnly {
		return r.FuelCostPerKm() == 0 || r.TiresSource == RateSourceUnknown || r.MaintenanceSource == RateSourceUnknown
	}
	return r.ElectricitySource == RateSourceUnknown || r.TiresSource == RateSourceUnknown || r.MaintenanceSource == RateSourceUnknown
}

// FuelCostPerKm is the fuel cost of one kilometre of a fuel-only vehicle, 0 while its fill-ups give no consumption
// or no price.
func (r *UnitRates) FuelCostPerKm() float64 {
	if r.FuelLitresPer100 <= 0 || r.FuelPricePerLiter <= 0 {
		return 0
	}
	return r.FuelLitresPer100 / 100 * r.FuelPricePerLiter
}

// FuelLitres is the fuel a fuel-only vehicle burns over a distance, 0 while its consumption is unknown.
func (r *UnitRates) FuelLitres(distanceKm float64) float64 {
	if r.FuelLitresPer100 <= 0 {
		return 0
	}
	return distanceKm * r.FuelLitresPer100 / 100
}

// CostComponents holds the per-km/per-kWh cost components of a drive, excluding insurance and
// tolls (insurance is a fixed daily cost allocated separately via AllocateInsuranceCosts; tolls
// are direct expenses looked up per drive).
type CostComponents struct {
	// ElectricityCost and FuelCost are the two parts of the energy cost: a vehicle that charges only has the first,
	// one that burns fuel only the second (a hybrid may carry both). EnergyCost is their sum.
	ElectricityCost money.Cents
	FuelCost        money.Cents
	TiresCost       money.Cents
	MaintenanceCost money.Cents
}

// EnergyCost is the whole energy cost, whatever the energy.
func (c CostComponents) EnergyCost() money.Cents { return c.ElectricityCost + c.FuelCost }

// ComputeCostComponents applies a vehicle's unit rates to a given distance/energy, shared by the
// drive list and the carpool cost estimate so the two never drift apart.
func ComputeCostComponents(rates *UnitRates, distanceKm, kwh float64) CostComponents {
	var electricity, fuel money.Cents
	if rates.FuelOnly {
		fuel = money.FromFloat(distanceKm * rates.FuelCostPerKm())
	} else {
		electricity = money.FromFloat(kwh * rates.ElectricityPerKwh)
	}
	return CostComponents{
		ElectricityCost: electricity,
		FuelCost:        fuel,
		TiresCost:       money.FromFloat(distanceKm * rates.TiresPerKm),
		MaintenanceCost: money.FromFloat(distanceKm * rates.MaintenancePerKm),
	}
}

// DriveCost is the cost of one drive as the drive list shows it: the vehicle's unit rates applied to the drive, its
// share of the insurance and the tolls allocated to it.
type DriveCost struct {
	// EnergyCost is the whole energy cost, the sum of its electric part (ElectricityCost, from ElectricityKwh) and its
	// fuel part (FuelCost, from FuelLitres).
	EnergyCost      money.Cents
	ElectricityCost money.Cents
	FuelCost        money.Cents
	// FuelOnly marks a drive of a vehicle that burns fuel only.
	FuelOnly       bool
	ElectricityKwh float64
	// FuelLitres is the fuel of a fuel-only vehicle's drive, derived from its fill-ups (0: unknown).
	FuelLitres      float64
	EnergySource    string
	TiresCost       money.Cents
	MaintenanceCost money.Cents
	InsuranceCost   money.Cents
	TollsCost       money.Cents
	TotalCost       money.Cents
	// HasEstimates is true when the energy or one of the rates relies on a default assumption.
	HasEstimates bool
}

// ComputeDriveCost is the single definition of a drive's cost, shared by the drive list and the per-tag totals of
// the TCO so a total by tag always adds up the drives the list shows for that tag.
func ComputeDriveCost(rates *UnitRates, d models.Drive, insurance, tolls money.Cents) DriveCost {
	if rates.FuelOnly {
		return fuelDriveCost(rates, d, insurance, tolls)
	}
	if rates.Hybrid {
		return hybridDriveCost(rates, d, insurance, tolls)
	}
	kwh, source := DriveEnergyKwh(d.Distance(), d.EnergyConsumedKwh, d.ConsumptionKwh100km)
	components := ComputeCostComponents(rates, d.Distance(), kwh)
	return DriveCost{
		EnergyCost:      components.EnergyCost(),
		ElectricityCost: components.ElectricityCost,
		FuelCost:        components.FuelCost,
		ElectricityKwh:  kwh,
		EnergySource:    source,
		TiresCost:       components.TiresCost,
		MaintenanceCost: components.MaintenanceCost,
		InsuranceCost:   insurance,
		TollsCost:       tolls,
		TotalCost:       components.EnergyCost() + components.TiresCost + components.MaintenanceCost + insurance + tolls,
		HasEstimates:    source == EnergySourceDefault || rates.HasUnknownRate(),
	}
}

// fuelDriveCost is the cost of a drive of a fuel-only vehicle: its fuel comes from the vehicle's measured consumption
// and average price, and is left unknown (not estimated from a default) while the fill-ups do not give them.
func fuelDriveCost(rates *UnitRates, d models.Drive, insurance, tolls money.Cents) DriveCost {
	components := ComputeCostComponents(rates, d.Distance(), 0)
	source := EnergySourceUnknown
	if rates.FuelCostPerKm() > 0 {
		source = EnergySourceFuel
	}
	return DriveCost{
		EnergyCost:      components.EnergyCost(),
		ElectricityCost: components.ElectricityCost,
		FuelCost:        components.FuelCost,
		FuelOnly:        true,
		FuelLitres:      rates.FuelLitres(d.Distance()),
		EnergySource:    source,
		TiresCost:       components.TiresCost,
		MaintenanceCost: components.MaintenanceCost,
		InsuranceCost:   insurance,
		TollsCost:       tolls,
		TotalCost:       components.EnergyCost() + components.TiresCost + components.MaintenanceCost + insurance + tolls,
		HasEstimates:    rates.HasUnknownRate(),
	}
}

// hybridDriveCost is the cost of a drive of a hybrid: the electric part of the distance from its kWh, the rest from the
// fuel burnt on the kilometres driven on fuel. The split is the share frozen with the drive. A manual drive without a
// share has no split and no typed energy: its energy cost stays empty (unknown), never replaced by a default. A drive
// synchronized from a source (no share) keeps the energy it measured, all of it electric.
func hybridDriveCost(rates *UnitRates, d models.Drive, insurance, tolls money.Cents) DriveCost {
	km := d.Distance()
	var kwh float64
	var source string
	switch {
	case d.EnergyConsumedKwh != nil && (*d.EnergyConsumedKwh > 0 || d.ElectricShare != nil):
		kwh, source = *d.EnergyConsumedKwh, EnergySourceMeasured
		if d.EnergyEstimated {
			source = EnergySourceConsumption
		}
	case d.ElectricShare == nil && d.IsManual:
		source = EnergySourceUnknown
	default:
		kwh, source = DriveEnergyKwh(km, d.EnergyConsumedKwh, d.ConsumptionKwh100km)
	}
	var litres float64
	fuelKnown := true
	if d.ElectricShare != nil && *d.ElectricShare < 1 {
		fuelKnown = rates.FuelLitresPer100 > 0 && rates.FuelPricePerLiter > 0
		if rates.FuelLitresPer100 > 0 {
			litres = km * (1 - *d.ElectricShare) * rates.FuelLitresPer100 / 100
		}
	}
	electricity := money.FromFloat(kwh * rates.ElectricityPerKwh)
	fuel := money.FromFloat(litres * rates.FuelPricePerLiter)
	tires := money.FromFloat(km * rates.TiresPerKm)
	maintenance := money.FromFloat(km * rates.MaintenancePerKm)
	energy := electricity + fuel
	return DriveCost{
		EnergyCost:      energy,
		ElectricityCost: electricity,
		FuelCost:        fuel,
		ElectricityKwh:  kwh,
		FuelLitres:      litres,
		EnergySource:    source,
		TiresCost:       tires,
		MaintenanceCost: maintenance,
		InsuranceCost:   insurance,
		TollsCost:       tolls,
		TotalCost:       energy + tires + maintenance + insurance + tolls,
		HasEstimates:    source == EnergySourceDefault || source == EnergySourceUnknown || !fuelKnown || rates.HasUnknownRate(),
	}
}

// DriveEnergyKwh returns the energy of a drive and how it was obtained.
func DriveEnergyKwh(distanceKm float64, energyKwh, consumptionKwh100km *float64) (float64, string) {
	switch {
	case energyKwh != nil && *energyKwh > 0:
		return *energyKwh, EnergySourceMeasured
	case consumptionKwh100km != nil && *consumptionKwh100km > 0:
		return distanceKm * *consumptionKwh100km / 100.0, EnergySourceConsumption
	case distanceKm > 0:
		return distanceKm * defaultConsumptionKwh100 / 100.0, EnergySourceDefault
	}
	return 0, EnergySourceMeasured
}

// EstimateCosts calculates suggested cost components for a trip.
func (s *CarpoolService) EstimateCosts(ctx context.Context, vehicleID string, driveID, tripGroupID *string, driveIDs []string, manualDistanceKm float64) (*models.CarpoolCostEstimate, error) {
	var drives []models.Drive
	var err error
	switch {
	case driveID != nil && *driveID != "":
		d, err := s.repo.GetDriveByID(ctx, *driveID, vehicleID)
		if err != nil {
			return nil, err
		}
		drives = []models.Drive{*d}
	case tripGroupID != nil && *tripGroupID != "":
		if drives, err = s.repo.GetTripGroupDrives(ctx, vehicleID, *tripGroupID); err != nil {
			return nil, err
		}
		if len(drives) == 0 {
			return nil, database.ErrNotFound
		}
	case len(driveIDs) > 0:
		fetched, err := s.repo.GetDrivesByIDs(ctx, vehicleID, driveIDs)
		if err != nil {
			return nil, err
		}
		byID := make(map[string]models.Drive, len(fetched))
		for _, d := range fetched {
			byID[d.ID] = d
		}
		for _, did := range driveIDs {
			d, ok := byID[did]
			if !ok {
				return nil, database.ErrNotFound
			}
			drives = append(drives, d)
		}
	}

	// One leg per drive, in chronological order
	sort.Slice(drives, func(i, j int) bool { return drives[i].StartTime.Before(drives[j].StartTime) })

	// Each drive is priced at the rates in force when it ended, as in the drive list; the rates of the estimate are
	// those of the last drive. A manual distance has no drive: it is priced at today's rates.
	var driveRates map[string]*UnitRates
	var rates *UnitRates
	if len(drives) > 0 {
		if driveRates, err = s.DriveRates(ctx, vehicleID, drives); err != nil {
			return nil, err
		}
		rates = driveRates[drives[len(drives)-1].ID]
	} else if rates, err = s.GetVehicleUnitRatesAt(ctx, vehicleID, nil); err != nil {
		return nil, err
	}
	legs := make([]models.CarpoolLeg, 0, len(drives))
	energySource := EnergySourceMeasured
	costLeg := func(rates *UnitRates, distance, kwh float64) models.CarpoolLeg {
		c := ComputeCostComponents(rates, distance, kwh)
		leg := models.CarpoolLeg{
			DistanceKm:      math.Round(distance*100) / 100,
			EnergyCost:      c.EnergyCost(),
			FuelCost:        c.FuelCost,
			TiresCost:       c.TiresCost,
			MaintenanceCost: c.MaintenanceCost,
			InsuranceCost:   money.FromFloat(distance * rates.InsurancePerKm),
		}
		leg.SyncElectricity()
		return leg
	}

	if len(drives) > 0 {
		ids := make([]string, len(drives))
		for i, d := range drives {
			ids[i] = d.ID
		}

		insuranceCosts, err := s.AllocateInsuranceCosts(ctx, vehicleID, drives, driveRates)
		if err != nil {
			return nil, err
		}

		// Tolls allocated to each drive (a trip group toll is split by distance)
		tolls, err := s.repo.GetTollExpensesForDrives(ctx, vehicleID, ids)
		if err != nil {
			return nil, err
		}
		for _, d := range drives {
			cost := ComputeDriveCost(driveRates[d.ID], d, insuranceCosts[d.ID], tolls[d.ID])
			if cost.EnergySource != EnergySourceMeasured {
				energySource = cost.EnergySource
			}
			driveID := d.ID
			leg := models.CarpoolLeg{
				DriveID:    &driveID,
				StartLabel: placeLabel(d.StartAddress),
				EndLabel:   placeLabel(d.EndAddress),
				DistanceKm: math.Round(d.Distance()*100) / 100,
			}
			leg.SetCosts(legCosts(cost))
			legs = append(legs, leg)
		}
	} else {
		kwh, src := DriveEnergyKwh(manualDistanceKm, nil, nil)
		if rates.FuelOnly {
			kwh, src = 0, EnergySourceUnknown
			if rates.FuelCostPerKm() > 0 {
				src = EnergySourceFuel
			}
		}
		energySource = src
		legs = append(legs, costLeg(rates, manualDistanceKm, kwh))
	}

	est := &models.CarpoolCostEstimate{
		FuelOnly:              rates.FuelOnly,
		FuelRatePerLiter:      rates.FuelPricePerLiter,
		ElectricityRatePerKwh: rates.ElectricityPerKwh,
		TiresRatePerKm:        rates.TiresPerKm,
		MaintenanceRatePerKm:  rates.MaintenancePerKm,
		InsuranceRatePerKm:    rates.InsurancePerKm,
		DailyInsuranceCost:    &rates.DailyInsuranceCost,
		MonthlyInsuranceCost:  &rates.MonthlyInsuranceCost,
		InsuranceSource:       rates.InsuranceSource,
		InsuranceWindowCost:   rates.InsuranceWindowCost,
		InsuranceWindowKm:     rates.InsuranceWindowKm,
		EnergySource:          energySource,
		ElectricityRateSource: rates.ElectricitySource,
		TiresRateSource:       rates.TiresSource,
		MaintenanceRateSource: rates.MaintenanceSource,
		Legs:                  legs,
	}
	if len(drives) > 0 {
		est.StartDate = &drives[0].StartTime
	}
	for i := range legs {
		legs[i].OrderIndex = i
		legs[i].TotalCost = legs[i].Total()
		est.DistanceKm += legs[i].DistanceKm
		est.EnergyCost += legs[i].EnergyCost
		est.FuelCost += legs[i].FuelCost
		est.TollsCost += legs[i].TollsCost
		est.TiresCost += legs[i].TiresCost
		est.MaintenanceCost += legs[i].MaintenanceCost
		est.InsuranceCost += legs[i].InsuranceCost
	}
	est.DistanceKm = round1(est.DistanceKm)
	if len(drives) > 0 && est.DistanceKm > 0 && (rates.MonthlyInsuranceCost > 0 || rates.DailyInsuranceCost > 0) {
		est.InsuranceRatePerKm = round3(est.InsuranceCost.Float() / est.DistanceKm)
	}
	est.ElectricityCost = est.EnergyCost - est.FuelCost
	est.TotalCost = est.EnergyCost + est.TollsCost + est.TiresCost + est.MaintenanceCost + est.InsuranceCost
	return est, nil
}

// legCosts is the cost of a drive as the categories of a carpool leg (a drive has no "other" cost).
func legCosts(c DriveCost) models.CarpoolLegCosts {
	return models.CarpoolLegCosts{
		EnergyCost: c.EnergyCost, FuelCost: c.FuelCost, ElectricityCost: c.ElectricityCost, TollsCost: c.TollsCost, TiresCost: c.TiresCost,
		MaintenanceCost: c.MaintenanceCost, InsuranceCost: c.InsuranceCost,
	}
}

// driveCosts prices drives as the drive list does: each at the rates in force when it ended, with its share of the
// insurance and the tolls allocated to it.
func (s *CarpoolService) driveCosts(ctx context.Context, vehicleID string, drives []models.Drive) (map[string]DriveCost, error) {
	costs := make(map[string]DriveCost, len(drives))
	if len(drives) == 0 {
		return costs, nil
	}
	rates, err := s.DriveRates(ctx, vehicleID, drives)
	if err != nil {
		return nil, err
	}
	insurance, err := s.AllocateInsuranceCosts(ctx, vehicleID, drives, rates)
	if err != nil {
		return nil, err
	}
	ids := make([]string, len(drives))
	for i, d := range drives {
		ids[i] = d.ID
	}
	tolls, err := s.repo.GetTollExpensesForDrives(ctx, vehicleID, ids)
	if err != nil {
		return nil, err
	}
	for _, d := range drives {
		costs[d.ID] = ComputeDriveCost(rates[d.ID], d, insurance[d.ID], tolls[d.ID])
	}
	return costs, nil
}

// linkedDrives loads the drives the legs refer to in a single query; a drive that is gone is left out.
func (s *CarpoolService) linkedDrives(ctx context.Context, vehicleID string, legs [][]models.CarpoolLeg) ([]models.Drive, error) {
	seen := map[string]bool{}
	var ids []string
	for _, trip := range legs {
		for _, l := range trip {
			if l.DriveID == nil || *l.DriveID == "" || seen[*l.DriveID] {
				continue
			}
			seen[*l.DriveID] = true
			ids = append(ids, *l.DriveID)
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	return s.repo.GetDrivesByIDs(ctx, vehicleID, ids)
}

// followDrive sets what a leg made from a drive shows: the drive's distance and costs, with the leg's overrides on
// top. DriveCost keeps what the drive costs on its own.
func followDrive(l *models.CarpoolLeg, d models.Drive, cost DriveCost) {
	drive := legCosts(cost)
	l.DriveCost = &drive
	l.DistanceKm = math.Round(d.Distance()*100) / 100
	l.SetCosts(drive.With(l.Overrides))
}

// ResolveLegsForSave prices the legs of a carpool about to be saved: a leg made from a drive takes the cost of that
// drive, with its overrides on top, whatever amounts came with it. The legs of a frozen carpool are saved as given.
func (s *CarpoolService) ResolveLegsForSave(ctx context.Context, vehicleID string, legs []models.CarpoolLeg) error {
	drives, err := s.linkedDrives(ctx, vehicleID, [][]models.CarpoolLeg{legs})
	if err != nil || len(drives) == 0 {
		return err
	}
	costs, err := s.driveCosts(ctx, vehicleID, drives)
	if err != nil {
		return err
	}
	byID := make(map[string]models.Drive, len(drives))
	for _, d := range drives {
		byID[d.ID] = d
	}
	for i := range legs {
		if legs[i].DriveID == nil {
			continue
		}
		if d, ok := byID[*legs[i].DriveID]; ok {
			followDrive(&legs[i], d, costs[d.ID])
		}
	}
	return nil
}

// RefreshLinkedCosts brings the legs made from drives up to date, in the trips given: a leg shows what its drive
// costs now (DriveCost), and, unless the carpool is frozen, takes that cost (with its overrides) as its own. The new
// amounts and the totals of the trip are stored, so what other readers see matches the carpool page.
func (s *CarpoolService) RefreshLinkedCosts(ctx context.Context, vehicleID string, trips []models.CarpoolTripWithPassengers) error {
	legs := make([][]models.CarpoolLeg, len(trips))
	for i := range trips {
		legs[i] = trips[i].Legs
	}
	drives, err := s.linkedDrives(ctx, vehicleID, legs)
	if err != nil || len(drives) == 0 {
		return err
	}
	costs, err := s.driveCosts(ctx, vehicleID, drives)
	if err != nil {
		return err
	}
	byID := make(map[string]models.Drive, len(drives))
	for _, d := range drives {
		byID[d.ID] = d
	}
	for i := range trips {
		trip := &trips[i]
		changed := false
		for j := range trip.Legs {
			l := &trip.Legs[j]
			if l.DriveID == nil {
				continue
			}
			d, ok := byID[*l.DriveID]
			if !ok {
				continue
			}
			if trip.CostsFrozenAt != nil {
				drive := legCosts(costs[d.ID])
				l.DriveCost = &drive
				continue
			}
			before, distance := l.Costs(), l.DistanceKm
			followDrive(l, d, costs[d.ID])
			changed = changed || before != l.Costs() || distance != l.DistanceKm
		}
		if !changed {
			continue
		}
		trip.SumLegs(trip.Legs)
		if err := s.repo.UpdateCarpoolLegCosts(ctx, trip); err != nil {
			return err
		}
	}
	return nil
}

// insuranceMonthlyCost is the fixed monthly insurance cost behind a set of rates, 0 when there is none to share
// (no premium, or insurance included in a lease).
func insuranceMonthlyCost(r *UnitRates) money.Cents {
	if r.InsuranceSource == InsuranceSourceIncluded {
		return 0
	}
	if r.MonthlyInsuranceCost > 0 {
		return r.MonthlyInsuranceCost
	}
	if r.DailyInsuranceCost > 0 {
		return money.FromFloat(r.DailyInsuranceCost.Float() * (365.25 / 12.0))
	}
	return 0
}

// AllocateInsuranceCosts shares the vehicle's insurance cost across drives, each with the rates in force when it
// ended (DriveRates). For past completed months, the fixed monthly insurance cost is allocated across all kilometers
// driven in that month, ensuring 100% of the month's premium is accounted for regardless of inactive days.
// For the current (ongoing) month, to prevent artificial cost spikes when monthly mileage is still accumulating, each
// drive uses the stable per-km reference rate (InsurancePerKm).
func (s *CarpoolService) AllocateInsuranceCosts(ctx context.Context, vehicleID string, drives []models.Drive, rates map[string]*UnitRates) (map[string]money.Cents, error) {
	costs := make(map[string]money.Cents, len(drives))
	if len(drives) == 0 {
		return costs, nil
	}

	currentMonthKey := time.Now().UTC().Format("2006-01")

	monthSet := make(map[string]struct{}, len(drives))
	drivesInMonthKm := make(map[string]float64, len(drives))
	for _, d := range drives {
		mStr := d.StartTime.UTC().Format("2006-01")
		monthSet[mStr] = struct{}{}
		drivesInMonthKm[mStr] += d.Distance()
	}

	months := make([]string, 0, len(monthSet))
	for mStr := range monthSet {
		if mStr < currentMonthKey {
			months = append(months, mStr)
		}
	}

	monthlyKmMap, err := s.getMonthlyDistances(ctx, vehicleID, months)
	if err != nil {
		return nil, err
	}

	for _, d := range drives {
		r := rates[d.ID]
		mStr := d.StartTime.UTC().Format("2006-01")
		monthlyCost := insuranceMonthlyCost(r)
		if monthlyCost <= 0 || mStr >= currentMonthKey {
			costs[d.ID] = money.FromFloat(d.Distance() * r.InsurancePerKm)
			continue
		}
		// Past completed month: consolidate on actual monthly kilometers
		totalMonthKm := math.Max(monthlyKmMap[mStr], drivesInMonthKm[mStr])
		if totalMonthKm >= 1.0 {
			costs[d.ID] = money.FromFloat(monthlyCost.Float() * (d.Distance() / totalMonthKm))
		} else {
			costs[d.ID] = money.FromFloat(d.Distance() * r.InsurancePerKm)
		}
	}
	return costs, nil
}

// getMonthlyDistances returns a map of month string "YYYY-MM" (UTC) to total km driven by the vehicle in that month.
func (s *CarpoolService) getMonthlyDistances(ctx context.Context, vehicleID string, months []string) (map[string]float64, error) {
	if len(months) == 0 {
		return make(map[string]float64), nil
	}
	distances, err := s.repo.DriveDistancesOfMonths(ctx, vehicleID, months)
	if err != nil {
		return nil, err
	}
	res := make(map[string]float64, len(distances))
	for _, d := range distances {
		res[d.Month] = d.Km
	}
	return res, nil
}

// placeLabel shortens a TeslaMate address to its first part (place or street) for stop names.
func placeLabel(address *string) *string {
	if address == nil {
		return nil
	}
	label := strings.TrimSpace(strings.Split(*address, ",")[0])
	if label == "" {
		return nil
	}
	if r := []rune(label); len(r) > 150 {
		label = string(r[:150])
	}
	return &label
}

// RecalculateTrip recalculates the costs of a carpool trip. A trip with legs made from drives follows them on its own
// (RefreshLinkedCosts, unless it is frozen), so this only re-prices a trip entered by distance, at the latest rates.
func (s *CarpoolService) RecalculateTrip(ctx context.Context, vehicleID string, tripID string) (*models.CarpoolTripWithPassengers, error) {
	trip, err := s.repo.GetCarpoolTrip(ctx, tripID, vehicleID)
	if err != nil {
		return nil, err
	}

	linked := false
	for _, l := range trip.Legs {
		linked = linked || (l.DriveID != nil && *l.DriveID != "")
	}
	if linked {
		trips := []models.CarpoolTripWithPassengers{*trip}
		if err := s.RefreshLinkedCosts(ctx, vehicleID, trips); err != nil {
			return nil, err
		}
		trip = &trips[0]
		trip.DriverCostShare, trip.PassengersCostShare = AllocateCarpoolCosts(trip.Legs, trip.Passengers)
		return trip, nil
	}

	if trip.DistanceKm > 0 && len(trip.Legs) == 1 {
		est, err := s.EstimateCosts(ctx, vehicleID, nil, nil, nil, trip.DistanceKm)
		if err != nil {
			return nil, err
		}
		trip.Legs[0].EnergyCost, trip.Legs[0].FuelCost = est.Legs[0].EnergyCost, est.Legs[0].FuelCost
		trip.Legs[0].SyncElectricity()
		trip.Legs[0].TiresCost = est.Legs[0].TiresCost
		trip.Legs[0].MaintenanceCost = est.Legs[0].MaintenanceCost
		trip.Legs[0].InsuranceCost = est.Legs[0].InsuranceCost
	}

	if err := s.repo.UpdateCarpoolTrip(ctx, &trip.CarpoolTrip, trip.Legs, trip.Passengers); err != nil {
		return nil, err
	}

	trip.DriverCostShare, trip.PassengersCostShare = AllocateCarpoolCosts(trip.Legs, trip.Passengers)
	return trip, nil
}

// RecalculateTrips recalculates multiple carpool trips for a vehicle. If tripIDs is empty, all trips are recalculated.
func (s *CarpoolService) RecalculateTrips(ctx context.Context, vehicleID string, tripIDs []string) ([]models.CarpoolTripWithPassengers, error) {
	if len(tripIDs) == 0 {
		allTrips, err := s.repo.ListCarpoolTrips(ctx, vehicleID)
		if err != nil {
			return nil, err
		}
		tripIDs = make([]string, len(allTrips))
		for i, t := range allTrips {
			tripIDs[i] = t.ID
		}
	}

	results := make([]models.CarpoolTripWithPassengers, 0, len(tripIDs))
	for _, id := range tripIDs {
		t, err := s.RecalculateTrip(ctx, vehicleID, id)
		if err != nil {
			return nil, fmt.Errorf("trip %s: %w", id, err)
		}
		results = append(results, *t)
	}
	return results, nil
}
