package services

import (
	"context"
	"math"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

// driveListStore is the narrow slice of *database.Repository used to list and enrich drives.
type driveListStore interface {
	ListDrives(ctx context.Context, vehicleID string, filter database.DriveFilter, limit, offset int) ([]models.Drive, int, error)
	GetTollExpensesForDrives(ctx context.Context, vehicleID string, driveIDs []string) (map[string]money.Cents, error)
	GetCarpoolsForDrives(ctx context.Context, vehicleID string, driveIDs []string) (map[string][]models.DriveCarpoolRef, error)
	DrivesNeedingTollQualification(ctx context.Context, vehicleID string, driveIDs []string) (map[string]bool, error)
	CountUnqualifiedDrives(ctx context.Context, vehicleID string) (int, error)
}

// driveCostRater is the slice of *CarpoolService used to rate and allocate costs on a page of drives.
type driveCostRater interface {
	DriveRates(ctx context.Context, vehicleID string, drives []models.Drive) (map[string]*UnitRates, error)
	AllocateInsuranceCosts(ctx context.Context, vehicleID string, drives []models.Drive, rates map[string]*UnitRates) (map[string]money.Cents, error)
}

// DriveCostBreakdown is the per-drive cost detail returned by the drives list endpoint.
type DriveCostBreakdown struct {
	// EnergyCost is the whole energy cost of the drive, whatever the energy: the sum of its electric part
	// (ElectricityCost, from ElectricityKwh) and its fuel part (FuelCost, from FuelLiters). A vehicle that charges only
	// has no fuel part, one that burns fuel only has no electric part. electricity_cost is the electric part alone,
	// and is deprecated as a name for the energy: read energy_cost.
	EnergyCost      money.Cents `json:"energy_cost"`
	ElectricityCost money.Cents `json:"electricity_cost"`
	FuelCost        money.Cents `json:"fuel_cost"`
	ElectricityKwh  float64     `json:"electricity_kwh"`
	ElectricityRate float64     `json:"electricity_rate"`
	EnergySource    string      `json:"energy_source"` // MEASURED | CONSUMPTION | DEFAULT; FUEL | UNKNOWN for a fuel-only vehicle
	// FuelOnly marks a vehicle that burns fuel only: its energy is its fuel (FuelCost, FuelLiters, null while its
	// fill-ups give no consumption) and FuelRatePerLiter the average price per litre of its fill-ups before the drive (0
	// while unknown).
	FuelOnly              bool        `json:"fuel_only"`
	FuelLiters            *float64    `json:"fuel_liters"`
	FuelRatePerLiter      float64     `json:"fuel_rate_per_liter"`
	ElectricityRateSource string      `json:"electricity_rate_source"` // HISTORY | DEFAULT
	TiresCost             money.Cents `json:"tires_cost"`
	TiresRate             float64     `json:"tires_rate"`
	TiresRateSource       string      `json:"tires_rate_source"`
	MaintenanceCost       money.Cents `json:"maintenance_cost"`
	MaintenanceRate       float64     `json:"maintenance_rate"`
	MaintenanceRateSource string      `json:"maintenance_rate_source"`
	InsuranceCost         money.Cents `json:"insurance_cost"`
	InsuranceRate         float64     `json:"insurance_rate"`
	InsuranceSource       string      `json:"insurance_source"`
	TollsCost             money.Cents `json:"tolls_cost"` // Direct expenses + share of trip group expenses
	TotalCost             money.Cents `json:"total_cost"`
	CostPerKm             float64     `json:"cost_per_km"`
	// HasEstimates is true when at least one component relies on a default assumption.
	HasEstimates bool `json:"has_estimates"`
}

// EnrichedDrive pairs a drive with its computed cost breakdown, toll-qualification flag, and linked carpools.
type EnrichedDrive struct {
	models.Drive
	Costs DriveCostBreakdown `json:"costs"`
	// NeedsTollQualification is true for a highway-like drive (speed heuristic or a toll found by the GPS
	// detection) with no toll attached and no "no toll" review: the drives of the "to qualify" queue.
	NeedsTollQualification bool `json:"needs_toll_qualification"`
	// Carpools are the carpools the drive is a leg of, newest first.
	Carpools []models.DriveCarpoolRef `json:"carpools"`
}

// DriveListPage is the paginated result of DriveListService.List.
type DriveListPage struct {
	Drives           []EnrichedDrive `json:"drives"`
	Total            int             `json:"total"`
	Page             int             `json:"page"`
	Limit            int             `json:"limit"`
	UnqualifiedCount int             `json:"unqualified_count"`
}

// DriveListService loads a page of drives and enriches each drive with its costs, tolls, and carpools.
type DriveListService struct {
	repo  driveListStore
	rater driveCostRater
}

// NewDriveListService wires the drive list enrichment service.
func NewDriveListService(repo driveListStore, rater driveCostRater) *DriveListService {
	return &DriveListService{repo: repo, rater: rater}
}

// List loads a page of drives for vehicle and attaches per-drive cost breakdowns, toll qualification flags, and carpools.
func (s *DriveListService) List(ctx context.Context, vehicle *models.Vehicle, filter database.DriveFilter, page, limit int) (*DriveListPage, error) {
	vehicleID := vehicle.ID
	tollActive := vehicle.TollDetectionActive
	// The qualification filter means nothing without toll detection.
	filter.UnqualifiedOnly = filter.UnqualifiedOnly && tollActive

	offset := (page - 1) * limit
	drives, total, err := s.repo.ListDrives(ctx, vehicleID, filter, limit, offset)
	if err != nil {
		return nil, err
	}
	if drives == nil {
		drives = []models.Drive{}
	}

	// Each drive is costed with the rates in force when it ended, the same ones the tag totals and the carpool
	// estimate use, so the three always agree.
	rates, err := s.rater.DriveRates(ctx, vehicleID, drives)
	if err != nil {
		return nil, err
	}

	driveIDs := make([]string, len(drives))
	for i, d := range drives {
		driveIDs[i] = d.ID
	}
	tollsMap, err := s.repo.GetTollExpensesForDrives(ctx, vehicleID, driveIDs)
	if err != nil {
		return nil, err
	}
	carpoolsByDrive, err := s.repo.GetCarpoolsForDrives(ctx, vehicleID, driveIDs)
	if err != nil {
		return nil, err
	}

	// Without toll detection there is nothing to qualify: no drive is flagged and none is counted.
	needsQualification := map[string]bool{}
	unqualifiedCount := 0
	if tollActive {
		if needsQualification, err = s.repo.DrivesNeedingTollQualification(ctx, vehicleID, driveIDs); err != nil {
			return nil, err
		}
		if unqualifiedCount, err = s.repo.CountUnqualifiedDrives(ctx, vehicleID); err != nil {
			return nil, err
		}
	}

	// Insurance is a fixed daily/monthly cost, not a per-km one: allocate each day's flat
	// insurance cost across that day's drives in proportion to distance.
	insuranceCosts, err := s.rater.AllocateInsuranceCosts(ctx, vehicleID, drives, rates)
	if err != nil {
		return nil, err
	}

	enriched := make([]EnrichedDrive, len(drives))
	for i, d := range drives {
		dr := rates[d.ID]
		cost := ComputeDriveCost(dr, d, insuranceCosts[d.ID], tollsMap[d.ID])
		kwh, energySource, hasEstimates := cost.ElectricityKwh, cost.EnergySource, cost.HasEstimates
		elecCost, tiresCost, maintCost := cost.ElectricityCost, cost.TiresCost, cost.MaintenanceCost
		insCost, tollsCost, totalCost := cost.InsuranceCost, cost.TollsCost, cost.TotalCost

		costPerKm := 0.0
		// The insurance rate actually applied to this drive, which may differ from the vehicle's
		// flat rates.InsurancePerKm since insurance is allocated per day, not per km.
		insRate := dr.InsurancePerKm
		if km := d.Distance(); km > 0 {
			costPerKm = math.Round((totalCost.Float()/km)*1000) / 1000
			insRate = math.Round((insCost.Float()/km)*1000) / 1000
		}

		enriched[i] = EnrichedDrive{
			Drive:                  d,
			NeedsTollQualification: needsQualification[d.ID],
			Carpools:               carpoolsOrEmpty(carpoolsByDrive[d.ID]),
			Costs: DriveCostBreakdown{
				EnergyCost:            cost.EnergyCost,
				ElectricityCost:       elecCost,
				FuelCost:              cost.FuelCost,
				ElectricityKwh:        math.Round(kwh*10) / 10,
				ElectricityRate:       dr.ElectricityPerKwh,
				EnergySource:          energySource,
				FuelOnly:              dr.FuelOnly,
				FuelLiters:            driveFuelLiters(dr, cost),
				FuelRatePerLiter:      dr.FuelPricePerLiter,
				ElectricityRateSource: dr.ElectricitySource,
				TiresCost:             tiresCost,
				TiresRate:             dr.TiresPerKm,
				TiresRateSource:       dr.TiresSource,
				MaintenanceCost:       maintCost,
				MaintenanceRate:       dr.MaintenancePerKm,
				MaintenanceRateSource: dr.MaintenanceSource,
				InsuranceCost:         insCost,
				InsuranceRate:         insRate,
				InsuranceSource:       dr.InsuranceSource,
				TollsCost:             tollsCost,
				TotalCost:             totalCost,
				CostPerKm:             costPerKm,
				HasEstimates:          hasEstimates,
			},
		}
	}

	return &DriveListPage{
		Drives:           enriched,
		Total:            total,
		Page:             page,
		Limit:            limit,
		UnqualifiedCount: unqualifiedCount,
	}, nil
}

// carpoolsOrEmpty makes the carpools of a drive an empty list, not null, in the JSON.
func carpoolsOrEmpty(c []models.DriveCarpoolRef) []models.DriveCarpoolRef {
	if c == nil {
		return []models.DriveCarpoolRef{}
	}
	return c
}

// driveFuelLiters is the fuel of a drive of a fuel-only vehicle or the fuel part of a hybrid's, nil when the vehicle burns
// no fuel on that drive or its consumption is unknown.
func driveFuelLiters(rates *UnitRates, cost DriveCost) *float64 {
	if !(rates.FuelOnly || rates.Hybrid) || cost.FuelLitres <= 0 {
		return nil
	}
	v := math.Round(cost.FuelLitres*10) / 10
	return &v
}
