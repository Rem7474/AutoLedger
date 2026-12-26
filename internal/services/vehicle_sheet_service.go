package services

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
	"github.com/teslacost/teslacost/internal/safego"
)

// hybridSheetChargeLimit matches the history window used by the dedicated hybrid-share endpoint.
const hybridSheetChargeLimit = 100000

// vehicleSheetStore is the narrow slice of *database.Repository that VehicleSheetService reads.
type vehicleSheetStore interface {
	ListMaintenanceReminders(ctx context.Context, vehicleID string, currentOdometer float64) ([]models.MaintenanceReminder, error)
	GetVehicleOwnership(ctx context.Context, vehicleID string) (*models.VehicleOwnership, error)
	ListFuelLogs(ctx context.Context, vehicleID string) ([]models.FuelLog, error)
	ListCharges(ctx context.Context, vehicleID string, onlyUnpriced bool, limit, offset int) ([]models.ChargeLog, int, error)
	ListOdometerCheckpoints(ctx context.Context, vehicleID string) ([]models.OdometerCheckpoint, error)
	ListTires(ctx context.Context, vehicleID string) ([]models.Tire, error)
}

// sheetResidualReader is the slice of *ResidualService used by the vehicle sheet.
type sheetResidualReader interface {
	BatteryHealth(ctx context.Context, vehicleID string) (*models.BatteryHealthSummary, error)
	Residual(ctx context.Context, vehicle *models.Vehicle, opts ResidualOptions) (*models.ResidualValue, error)
}

// sheetTireWearReader is the slice of *TireWearService used by the vehicle sheet.
type sheetTireWearReader interface {
	CalculateTireWear(ctx context.Context, tire *models.Tire, currentOdometer float64) (*TireWearStats, error)
}

// HybridSettingsSummary is the electric-share configuration accepted by the owner.
type HybridSettingsSummary struct {
	ElectricShare *float64 `json:"electric_share"`
	FuelL100km    *float64 `json:"fuel_l_100km"`
	BatteryKwh    *float64 `json:"battery_usable_kwh"`
}

// HybridShareSummary pairs the computed hybrid-share suggestion with the currently accepted settings.
type HybridShareSummary struct {
	HybridShareResult
	Accepted HybridSettingsSummary `json:"accepted"`
}

// FuelSheetStats carries the two fuel-consumption summary figures displayed on the Vehicle sheet.
type FuelSheetStats struct {
	ConsumptionL100  *float64 `json:"consumption_l_100km,omitempty"`
	AvgPricePerLiter float64  `json:"avg_price_per_liter"`
}

// VehicleSheet aggregates the summary figures shown on the Vehicle sheet view in a single response.
type VehicleSheet struct {
	Reminders           []models.MaintenanceReminder `json:"reminders"`
	Ownership           *models.VehicleOwnership     `json:"ownership"`
	TCO                 *TCOSummary                  `json:"tco"`
	BatteryHealthPct    *float64                     `json:"battery_health_percent"`
	ResaleValue         *money.Cents                 `json:"resale_value"`
	ConsumptionKwh100Km *float64                     `json:"consumption_kwh_100km"`
	FuelStats           *FuelSheetStats              `json:"fuel_stats,omitempty"`
	HybridShare         *HybridShareSummary          `json:"hybrid_share,omitempty"`
	Tires               []TireWearStats              `json:"tires,omitempty"`
	// Unavailable names the sections that could not be read, so an empty one is not taken for "nothing recorded".
	Unavailable []string `json:"unavailable,omitempty"`
}

// VehicleSheetService builds the aggregated summary for the Vehicle sheet screen.
type VehicleSheetService struct {
	repo     vehicleSheetStore
	tco      vehicleTCO
	energy   energyStatsReader
	residual sheetResidualReader
	tireWear sheetTireWearReader
	now      func() time.Time
}

// NewVehicleSheetService wires the vehicle sheet aggregator to its backing services.
func NewVehicleSheetService(
	repo vehicleSheetStore,
	tco vehicleTCO,
	energy energyStatsReader,
	residual sheetResidualReader,
	tireWear sheetTireWearReader,
) *VehicleSheetService {
	return &VehicleSheetService{
		repo:     repo,
		tco:      tco,
		energy:   energy,
		residual: residual,
		tireWear: tireWear,
		now:      time.Now,
	}
}

// GetSheet gathers the sections needed by the Vehicle sheet concurrently. Individual optional sections
// degrade gracefully to nil/empty on error so one missing contract or empty history never blocks the view.
func (s *VehicleSheetService) GetSheet(ctx context.Context, v *models.Vehicle, includeTires bool) *VehicleSheet {
	sheet := &VehicleSheet{
		Reminders: []models.MaintenanceReminder{},
	}
	if v == nil {
		return sheet
	}

	canCharge := v.CanCharge()
	canRefuel := v.CanRefuel()
	isHybrid := canCharge && canRefuel
	isOwner := v.Role == models.RoleOwner

	g := safego.Group{Attrs: []any{"vehicle_id", v.ID}}

	g.Optional("vehicle_sheet.reminders", func() error {
		reminders, err := s.repo.ListMaintenanceReminders(ctx, v.ID, v.CurrentOdometer)
		if reminders != nil && err == nil {
			sheet.Reminders = reminders
		}
		return err
	})

	if isOwner {
		g.Optional("vehicle_sheet.ownership", func() error {
			own, err := s.repo.GetVehicleOwnership(ctx, v.ID)
			if errors.Is(err, database.ErrNotFound) {
				return nil
			}
			if err != nil {
				return err
			}
			sheet.Ownership = own
			return nil
		})
	}

	if s.tco != nil {
		g.Optional("vehicle_sheet.tco", func() error {
			tco, err := s.tco.ComputeVehicleTCO(ctx, v.ID)
			if err != nil {
				return err
			}
			sheet.TCO = tco
			return nil
		})
	}

	if canCharge && s.residual != nil {
		g.Optional("vehicle_sheet.battery_health", func() (err error) {
			sheet.BatteryHealthPct, err = batteryHealthPercent(ctx, s.residual, v.ID)
			return err
		})
	}

	if s.residual != nil {
		g.Optional("vehicle_sheet.resale_value", func() (err error) {
			sheet.ResaleValue, err = estimatedResaleValue(ctx, s.residual, v)
			return err
		})
	}

	if canCharge && s.energy != nil {
		g.Optional("vehicle_sheet.consumption", func() error {
			stats, err := s.energy.Compute(ctx, v.ID)
			if err != nil || stats == nil || stats.Summary.ConsumptionKwh100km == nil {
				return err
			}
			if *stats.Summary.ConsumptionKwh100km > 0 {
				val := *stats.Summary.ConsumptionKwh100km
				sheet.ConsumptionKwh100Km = &val
			}
			return nil
		})
	}

	if !canCharge && canRefuel {
		g.Optional("vehicle_sheet.fuel", func() (err error) {
			sheet.FuelStats, err = s.computeFuelStats(ctx, v)
			return err
		})
	}

	if isHybrid {
		g.Optional("vehicle_sheet.hybrid_share", func() (err error) {
			sheet.HybridShare, err = s.computeHybridShare(ctx, v)
			return err
		})
	}

	if includeTires && s.tireWear != nil {
		g.Optional("vehicle_sheet.tires", func() (err error) {
			sheet.Tires, err = mountedTireWear(ctx, s.repo, s.tireWear, v)
			return err
		})
	}

	// Every section is optional: there is no error to report, only the sections left out
	_ = g.Wait()
	sheet.Unavailable = g.LeftOut()
	return sheet
}

func (s *VehicleSheetService) loadFuelAndOdometerRefs(ctx context.Context, vehicleID string) ([]models.FuelLog, []OdometerRef, error) {
	logs, err := s.repo.ListFuelLogs(ctx, vehicleID)
	if err != nil {
		return nil, nil, fmt.Errorf("fuel logs unavailable: %w", err)
	}
	readings, err := s.repo.ListOdometerCheckpoints(ctx, vehicleID)
	if err != nil {
		return nil, nil, fmt.Errorf("odometer checkpoints unavailable: %w", err)
	}
	ownership, err := s.repo.GetVehicleOwnership(ctx, vehicleID)
	if err != nil && !errors.Is(err, database.ErrNotFound) {
		return nil, nil, fmt.Errorf("ownership unavailable for refs: %w", err)
	}
	return logs, BuildOdometerRefs(readings, ownership), nil
}

func (s *VehicleSheetService) computeFuelStats(ctx context.Context, v *models.Vehicle) (*FuelSheetStats, error) {
	logs, refs, err := s.loadFuelAndOdometerRefs(ctx, v.ID)
	if err != nil {
		return nil, err
	}
	stats := ComputeFuelStats(logs, refs)
	return &FuelSheetStats{
		ConsumptionL100:  stats.ConsumptionL100,
		AvgPricePerLiter: stats.AvgPricePerLiter,
	}, nil
}

func (s *VehicleSheetService) computeHybridShare(ctx context.Context, v *models.Vehicle) (*HybridShareSummary, error) {
	fuel, refs, err := s.loadFuelAndOdometerRefs(ctx, v.ID)
	if err != nil {
		return nil, err
	}
	charges, _, err := s.repo.ListCharges(ctx, v.ID, false, hybridSheetChargeLimit, 0)
	if err != nil {
		return nil, fmt.Errorf("hybrid charges unavailable: %w", err)
	}
	result := ComputeHybridShare(HybridShareInput{
		Fuel:            fuel,
		Charges:         charges,
		Refs:            refs,
		ReferenceKwh100: v.EstimatedKwh100km,
		BatteryKwh:      v.BatteryUsableKwh,
		Now:             s.now(),
	})
	return &HybridShareSummary{
		HybridShareResult: result,
		Accepted: HybridSettingsSummary{
			ElectricShare: v.HybridElectricShare,
			FuelL100km:    v.HybridFuelL100km,
			BatteryKwh:    v.BatteryUsableKwh,
		},
	}, nil
}
