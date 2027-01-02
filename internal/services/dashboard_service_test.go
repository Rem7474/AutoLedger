package services

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
	"github.com/teslacost/teslacost/internal/safego"
)

type fakeDashboardStore struct {
	reminders    []models.MaintenanceReminder
	remindersErr error
	carpool      *models.CarpoolSummary
	carpoolErr   error
	tires        []models.Tire
	tiresErr     error
	shares       []models.MemberKmShare
	sharesErr    error
}

func (f *fakeDashboardStore) ListDriverShares(_ context.Context, _, _ string) ([]models.MemberKmShare, error) {
	return f.shares, f.sharesErr
}

func (f *fakeDashboardStore) ListMaintenanceReminders(_ context.Context, _ string, _ float64) ([]models.MaintenanceReminder, error) {
	return f.reminders, f.remindersErr
}
func (f *fakeDashboardStore) GetCarpoolSummary(_ context.Context, _ string, _ database.CarpoolFilter) (*models.CarpoolSummary, error) {
	return f.carpool, f.carpoolErr
}
func (f *fakeDashboardStore) ListTires(_ context.Context, _ string) ([]models.Tire, error) {
	return f.tires, f.tiresErr
}

type fakeDashboardTCO struct {
	tco       *TCOSummary
	tcoErr    error
	alerts    []DataAlert
	alertsErr error
}

func (f *fakeDashboardTCO) ComputeVehicleTCO(_ context.Context, _ string) (*TCOSummary, error) {
	return f.tco, f.tcoErr
}
func (f *fakeDashboardTCO) DataAlerts(_ context.Context, _ string) ([]DataAlert, error) {
	return f.alerts, f.alertsErr
}

func TestDashboardServiceGetDashboardEV(t *testing.T) {
	healthPct := 93.5
	resale := money.Cents(2850000)
	store := &fakeDashboardStore{
		reminders: []models.MaintenanceReminder{{ID: "r1", Title: "Cabin filter"}},
		carpool:   &models.CarpoolSummary{TotalTrips: 3},
		tires: []models.Tire{
			{ID: "t1", CurrentPosition: models.TirePosFL},
			{ID: "t2", CurrentPosition: models.TirePosFR},
			{ID: "t3", CurrentPosition: "STORAGE"},
		},
	}
	tco := &fakeDashboardTCO{
		tco:    &TCOSummary{CurrentMonth: "2026-12"},
		alerts: []DataAlert{{Kind: "amount_outlier", Category: "TOLL"}},
	}
	store.shares = []models.MemberKmShare{{DisplayName: "Léa", DistanceKm: 10, Percentage: 100}}
	res := fakeSheetResidual{
		health:   &models.BatteryHealthSummary{HealthPercent: &healthPct},
		residual: &models.ResidualValue{CurrentValue: resale},
	}
	svc := NewDashboardService(store, tco, res, fakeSheetTireWear{})
	v := &models.Vehicle{ID: "v1", Powertrain: models.PowertrainEV, CurrentOdometer: 42000}

	out, err := svc.GetDashboard(context.Background(), v, true, true)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if out.TCO == nil || out.TCO.CurrentMonth != "2026-12" {
		t.Fatalf("expected TCO summary, got %+v", out.TCO)
	}
	if len(out.Reminders) != 1 || len(out.DataAlerts) != 1 {
		t.Fatalf("expected 1 reminder and 1 alert, got %d / %d", len(out.Reminders), len(out.DataAlerts))
	}
	if out.BatteryHealthPct == nil || *out.BatteryHealthPct != 93.5 {
		t.Fatalf("expected battery 93.5, got %v", out.BatteryHealthPct)
	}
	if out.ResaleValue == nil || *out.ResaleValue != resale {
		t.Fatalf("expected resale %d, got %v", resale, out.ResaleValue)
	}
	if out.CarpoolSummary == nil || out.CarpoolSummary.TotalTrips != 3 {
		t.Fatalf("expected carpool summary, got %+v", out.CarpoolSummary)
	}
	if len(out.DriverShares) != 1 || out.DriverShares[0].DisplayName != "Léa" {
		t.Fatalf("expected the driver shares, got %+v", out.DriverShares)
	}
	if len(out.Tires) != 2 {
		t.Fatalf("expected 2 mounted tires (ignoring STORAGE), got %d", len(out.Tires))
	}
}

func TestDashboardServiceHandlesNilICEAndOptionalErrors(t *testing.T) {
	svcNil := NewDashboardService(&fakeDashboardStore{}, &fakeDashboardTCO{}, nil, nil)
	out, err := svcNil.GetDashboard(context.Background(), nil, true, true)
	if err != nil || out == nil || len(out.Reminders) != 0 {
		t.Fatalf("nil vehicle: got %+v, err %v", out, err)
	}

	boom := errors.New("boom")
	store := &fakeDashboardStore{remindersErr: boom, carpoolErr: boom, tiresErr: boom, sharesErr: boom}
	tco := &fakeDashboardTCO{tco: &TCOSummary{}, alertsErr: boom}
	res := fakeSheetResidual{healthErr: boom, residualErr: boom}
	svc := NewDashboardService(store, tco, res, fakeSheetTireWear{})
	ice := &models.Vehicle{ID: "v2", Powertrain: models.PowertrainICE}

	out, err = svc.GetDashboard(context.Background(), ice, true, true)
	if err != nil {
		t.Fatalf("optional errors should degrade gracefully, got %v", err)
	}
	if out.BatteryHealthPct != nil || out.ResaleValue != nil || out.CarpoolSummary != nil || len(out.Tires) != 0 {
		t.Fatalf("expected empty optional fields, got %+v", out)
	}
	if want := []string{"carpools", "data_alerts", "driver_shares", "reminders", "resale_value", "tires"}; !slices.Equal(out.Unavailable, want) {
		t.Fatalf("unavailable sections: got %v, want %v", out.Unavailable, want)
	}

	// TCO error must propagate
	svcFail := NewDashboardService(store, &fakeDashboardTCO{tcoErr: boom}, nil, nil)
	if _, err := svcFail.GetDashboard(context.Background(), ice, false, false); !errors.Is(err, boom) {
		t.Fatalf("expected TCO error to propagate, got %v", err)
	}
}

// panickingTireWear stands for a defect in the computation of one section.
type panickingTireWear struct{}

func (panickingTireWear) CalculateTireWear(context.Context, *models.Tire, float64) (*TireWearStats, error) {
	panic("tire wear")
}

type panickingDashboardTCO struct{ fakeDashboardTCO }

func (panickingDashboardTCO) ComputeVehicleTCO(context.Context, string) (*TCOSummary, error) {
	panic("tco")
}

func TestAPanicInOneSectionDoesNotEndTheProcess(t *testing.T) {
	v := &models.Vehicle{ID: "v1", Powertrain: models.PowertrainICE}
	tires := []models.Tire{{ID: "t1", CurrentPosition: models.TirePosFL}}
	store := &fakeDashboardStore{reminders: []models.MaintenanceReminder{{ID: "r1"}}, tires: tires}

	out, err := NewDashboardService(store, &fakeDashboardTCO{tco: &TCOSummary{}}, nil, panickingTireWear{}).GetDashboard(context.Background(), v, true, false)
	if err != nil || out.Tires != nil || len(out.Reminders) != 1 {
		t.Fatalf("an optional section must only be left out: %+v, err %v", out, err)
	}
	if _, err := NewDashboardService(store, &panickingDashboardTCO{}, nil, nil).GetDashboard(context.Background(), v, false, false); !errors.Is(err, safego.ErrPanic) {
		t.Fatalf("a dashboard without its costs is an error, got %v", err)
	}
}
