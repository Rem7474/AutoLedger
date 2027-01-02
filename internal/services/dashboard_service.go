package services

import (
	"context"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
	"github.com/teslacost/teslacost/internal/safego"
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
	// DriverShares splits the distance of the last twelve months between the people who drove the vehicle.
	DriverShares []models.MemberKmShare `json:"driver_shares"`
	// Unavailable names the sections that could not be read, so an empty one is not taken for "nothing recorded".
	Unavailable []string `json:"unavailable,omitempty"`
}

// dashboardStore is the narrow slice of *database.Repository that DashboardService reads.
type dashboardStore interface {
	ListMaintenanceReminders(ctx context.Context, vehicleID string, currentOdometer float64) ([]models.MaintenanceReminder, error)
	GetCarpoolSummary(ctx context.Context, vehicleID string, filter database.CarpoolFilter) (*models.CarpoolSummary, error)
	ListTires(ctx context.Context, vehicleID string) ([]models.Tire, error)
	ListDriverShares(ctx context.Context, vehicleID, timezone string) ([]models.MemberKmShare, error)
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
	// timezone is the reporting timezone, UTC when empty: its calendar months bound the driver shares.
	timezone string
}

// WithTimezone sets the reporting timezone.
func (s *DashboardService) WithTimezone(timezone string) *DashboardService {
	s.timezone = timezone
	return s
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
		Reminders:    []models.MaintenanceReminder{},
		DataAlerts:   []DataAlert{},
		DriverShares: []models.MemberKmShare{},
	}
	if v == nil {
		return out, nil
	}

	g := safego.Group{Attrs: []any{"vehicle_id", v.ID}}

	g.Go("dashboard.tco", func() (err error) {
		out.TCO, err = s.tco.ComputeVehicleTCO(ctx, v.ID)
		return err
	})

	g.Optional("dashboard.reminders", func() error {
		reminders, err := s.repo.ListMaintenanceReminders(ctx, v.ID, v.CurrentOdometer)
		if reminders != nil && err == nil {
			out.Reminders = reminders
		}
		return err
	})

	g.Optional("dashboard.data_alerts", func() error {
		alerts, err := s.tco.DataAlerts(ctx, v.ID)
		if alerts != nil && err == nil {
			out.DataAlerts = alerts
		}
		return err
	})

	g.Optional("dashboard.driver_shares", func() error {
		shares, err := s.repo.ListDriverShares(ctx, v.ID, s.timezone)
		if shares != nil && err == nil {
			out.DriverShares = shares
		}
		return err
	})

	if v.CanCharge() && s.residual != nil {
		g.Optional("dashboard.battery_health", func() (err error) {
			out.BatteryHealthPct, err = batteryHealthPercent(ctx, s.residual, v.ID)
			return err
		})
	}

	if s.residual != nil {
		g.Optional("dashboard.resale_value", func() (err error) {
			out.ResaleValue, err = estimatedResaleValue(ctx, s.residual, v)
			return err
		})
	}

	if includeCarpools {
		g.Optional("dashboard.carpools", func() error {
			summary, err := s.repo.GetCarpoolSummary(ctx, v.ID, database.CarpoolFilter{})
			if err != nil {
				return err
			}
			out.CarpoolSummary = summary
			return nil
		})
	}

	if includeTires && s.tireWear != nil {
		g.Optional("dashboard.tires", func() (err error) {
			out.Tires, err = mountedTireWear(ctx, s.repo, s.tireWear, v)
			return err
		})
	}

	if err := g.Wait(); err != nil {
		return nil, err
	}
	out.Unavailable = g.LeftOut()
	return out, nil
}
