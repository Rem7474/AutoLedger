package services

import (
	"context"
	"log/slog"
	"sync"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

// VehicleDashboard aggregates the Home screen data for a single vehicle in one concurrent request.
type VehicleDashboard struct {
	TCO              *TCOSummary                  `json:"tco"`
	Reminders        []models.MaintenanceReminder `json:"reminders"`
	Tires            []TireWearStats              `json:"tires,omitempty"`
	BatteryHealthPct *float64                     `json:"battery_health_percent"`
	ResaleValue      *money.Cents                 `json:"resale_value"`
	CarpoolSummary   *models.CarpoolSummary       `json:"carpool_summary,omitempty"`
	DataAlerts       []DataAlert                  `json:"data_alerts"`
}

// dashboardStore is the narrow slice of *database.Repository that DashboardService reads.
type dashboardStore interface {
	ListMaintenanceReminders(ctx context.Context, vehicleID string, currentOdometer float64) ([]models.MaintenanceReminder, error)
	GetCarpoolSummary(ctx context.Context, vehicleID string, filter database.CarpoolFilter) (*models.CarpoolSummary, error)
	ListTires(ctx context.Context, vehicleID string) ([]models.Tire, error)
}

// dashboardTCO is the narrow slice of *TCOService used by DashboardService.
type dashboardTCO interface {
	ComputeVehicleTCO(ctx context.Context, vehicleID string) (*TCOSummary, error)
	DataAlerts(ctx context.Context, vehicleID string) ([]DataAlert, error)
}

// DashboardService builds the aggregated Home dashboard payload.
type DashboardService struct {
	repo     dashboardStore
	tco      dashboardTCO
	residual sheetResidualReader
	tireWear sheetTireWearReader
}

// NewDashboardService wires the Home dashboard aggregator to its backing services.
func NewDashboardService(repo dashboardStore, tco dashboardTCO, residual sheetResidualReader, tireWear sheetTireWearReader) *DashboardService {
	return &DashboardService{
		repo:     repo,
		tco:      tco,
		residual: residual,
		tireWear: tireWear,
	}
}

// GetDashboard gathers the Home screen sections concurrently. Optional sections degrade gracefully on error.
func (s *DashboardService) GetDashboard(ctx context.Context, v *models.Vehicle, includeTires, includeCarpools bool) (*VehicleDashboard, error) {
	out := &VehicleDashboard{
		Reminders:  []models.MaintenanceReminder{},
		DataAlerts: []DataAlert{},
	}
	if v == nil {
		return out, nil
	}

	var (
		wg     sync.WaitGroup
		tcoErr error
	)

	wg.Add(1)
	go func() {
		defer wg.Done()
		tco, err := s.tco.ComputeVehicleTCO(ctx, v.ID)
		if err != nil {
			tcoErr = err
			return
		}
		out.TCO = tco
	}()

	wg.Add(1)
	go func() {
		defer wg.Done()
		reminders, err := s.repo.ListMaintenanceReminders(ctx, v.ID, v.CurrentOdometer)
		if err != nil {
			slog.Warn("dashboard: reminders unavailable", "vehicle_id", v.ID, "error", err)
			return
		}
		if reminders != nil {
			out.Reminders = reminders
		}
	}()

	wg.Add(1)
	go func() {
		defer wg.Done()
		alerts, err := s.tco.DataAlerts(ctx, v.ID)
		if err != nil {
			slog.Warn("dashboard: data alerts unavailable", "vehicle_id", v.ID, "error", err)
			return
		}
		if alerts != nil {
			out.DataAlerts = alerts
		}
	}()

	if v.CanCharge() && s.residual != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			health, err := s.residual.BatteryHealth(ctx, v.ID)
			if err != nil || health == nil || health.HealthPercent == nil {
				return
			}
			pct := *health.HealthPercent
			out.BatteryHealthPct = &pct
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
			out.ResaleValue = &val
		}()
	}

	if includeCarpools {
		wg.Add(1)
		go func() {
			defer wg.Done()
			summary, err := s.repo.GetCarpoolSummary(ctx, v.ID, database.CarpoolFilter{})
			if err != nil {
				return
			}
			out.CarpoolSummary = summary
		}()
	}

	if includeTires && s.tireWear != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			tires, err := s.repo.ListTires(ctx, v.ID)
			if err != nil {
				return
			}
			mounted := make([]TireWearStats, 0, 4)
			for i := range tires {
				switch tires[i].CurrentPosition {
				case models.TirePosFL, models.TirePosFR, models.TirePosRL, models.TirePosRR:
					stats, err := s.tireWear.CalculateTireWear(ctx, &tires[i], v.CurrentOdometer)
					if err == nil && stats != nil {
						mounted = append(mounted, *stats)
					}
				}
			}
			out.Tires = mounted
		}()
	}

	wg.Wait()
	if tcoErr != nil {
		return nil, tcoErr
	}
	return out, nil
}
