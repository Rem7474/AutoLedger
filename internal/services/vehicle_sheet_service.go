package services

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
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

	var wg sync.WaitGroup

	wg.Add(1)
	go func() {
		defer wg.Done()
		reminders, err := s.repo.ListMaintenanceReminders(ctx, v.ID, v.CurrentOdometer)
		if err != nil {
			slog.Warn("vehicle sheet: reminders unavailable", "vehicle_id", v.ID, "error", err)
			return
		}
		if reminders != nil {
			sheet.Reminders = reminders
		}
	}()

	if isOwner {
		wg.Add(1)
		go func() {
			defer wg.Done()
			own, err := s.repo.GetVehicleOwnership(ctx, v.ID)
			if err != nil {
				if !errors.Is(err, database.ErrNotFound) {
					slog.Warn("vehicle sheet: ownership unavailable", "vehicle_id", v.ID, "error", err)
				}
				return
			}
			sheet.Ownership = own
		}()
	}

	if s.tco != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			tco, err := s.tco.ComputeVehicleTCO(ctx, v.ID)
			if err != nil {
				slog.Warn("vehicle sheet: tco unavailable", "vehicle_id", v.ID, "error", err)
				return
			}
			sheet.TCO = tco
		}()
	}

	if canCharge && s.residual != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			health, err := s.residual.BatteryHealth(ctx, v.ID)
			if err != nil {
				slog.Warn("vehicle sheet: battery health unavailable", "vehicle_id", v.ID, "error", err)
				return
			}
			if health != nil && health.HealthPercent != nil {
				pct := *health.HealthPercent
				sheet.BatteryHealthPct = &pct
			}
		}()
	}

	if s.residual != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res, err := s.residual.Residual(ctx, v, ResidualOptions{KmShare: 0.5, HealthWeight: 1})
			if err != nil || res == nil {
				return
			}
			val := res.CurrentValue
			sheet.ResaleValue = &val
		}()
	}

	if canCharge && s.energy != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			stats, err := s.energy.Compute(ctx, v.ID)
			if err != nil || stats == nil || stats.Summary.ConsumptionKwh100km == nil {
				return
			}
			if *stats.Summary.ConsumptionKwh100km > 0 {
				val := *stats.Summary.ConsumptionKwh100km
				sheet.ConsumptionKwh100Km = &val
			}
		}()
	}

	if !canCharge && canRefuel {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sheet.FuelStats = s.computeFuelStats(ctx, v)
		}()
	}

	if isHybrid {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sheet.HybridShare = s.computeHybridShare(ctx, v)
		}()
	}

	if includeTires && s.tireWear != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sheet.Tires = s.loadMountedTires(ctx, v)
		}()
	}

	wg.Wait()
	return sheet
}

func (s *VehicleSheetService) computeFuelStats(ctx context.Context, v *models.Vehicle) *FuelSheetStats {
	logs, err := s.repo.ListFuelLogs(ctx, v.ID)
	if err != nil {
		slog.Warn("vehicle sheet: fuel logs unavailable", "vehicle_id", v.ID, "error", err)
		return nil
	}
	readings, err := s.repo.ListOdometerCheckpoints(ctx, v.ID)
	if err != nil {
		slog.Warn("vehicle sheet: fuel odometer checkpoints unavailable", "vehicle_id", v.ID, "error", err)
		return nil
	}
	ownership, err := s.repo.GetVehicleOwnership(ctx, v.ID)
	if err != nil && !errors.Is(err, database.ErrNotFound) {
		slog.Warn("vehicle sheet: fuel ownership unavailable", "vehicle_id", v.ID, "error", err)
		return nil
	}
	stats := ComputeFuelStats(logs, BuildOdometerRefs(readings, ownership))
	return &FuelSheetStats{
		ConsumptionL100:  stats.ConsumptionL100,
		AvgPricePerLiter: stats.AvgPricePerLiter,
	}
}

func (s *VehicleSheetService) computeHybridShare(ctx context.Context, v *models.Vehicle) *HybridShareSummary {
	fuel, err := s.repo.ListFuelLogs(ctx, v.ID)
	if err != nil {
		slog.Warn("vehicle sheet: hybrid fuel logs unavailable", "vehicle_id", v.ID, "error", err)
		return nil
	}
	charges, _, err := s.repo.ListCharges(ctx, v.ID, false, hybridSheetChargeLimit, 0)
	if err != nil {
		slog.Warn("vehicle sheet: hybrid charges unavailable", "vehicle_id", v.ID, "error", err)
		return nil
	}
	readings, err := s.repo.ListOdometerCheckpoints(ctx, v.ID)
	if err != nil {
		slog.Warn("vehicle sheet: hybrid odometer checkpoints unavailable", "vehicle_id", v.ID, "error", err)
		return nil
	}
	ownership, err := s.repo.GetVehicleOwnership(ctx, v.ID)
	if err != nil && !errors.Is(err, database.ErrNotFound) {
		slog.Warn("vehicle sheet: hybrid ownership unavailable", "vehicle_id", v.ID, "error", err)
		return nil
	}
	result := ComputeHybridShare(HybridShareInput{
		Fuel:            fuel,
		Charges:         charges,
		Refs:            BuildOdometerRefs(readings, ownership),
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
	}
}

func (s *VehicleSheetService) loadMountedTires(ctx context.Context, v *models.Vehicle) []TireWearStats {
	tires, err := s.repo.ListTires(ctx, v.ID)
	if err != nil {
		slog.Warn("vehicle sheet: tires unavailable", "vehicle_id", v.ID, "error", err)
		return nil
	}
	out := make([]TireWearStats, 0, 4)
	for i := range tires {
		switch tires[i].CurrentPosition {
		case models.TirePosFL, models.TirePosFR, models.TirePosRL, models.TirePosRR:
			stats, err := s.tireWear.CalculateTireWear(ctx, &tires[i], v.CurrentOdometer)
			if err == nil && stats != nil {
				out = append(out, *stats)
			}
		}
	}
	return out
}
