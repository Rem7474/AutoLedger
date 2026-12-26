package services

import (
	"context"
	"errors"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/teslacost/teslacost/internal/apierror"
	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
)

type fakeSheetStore struct {
	reminders     []models.MaintenanceReminder
	ownership     *models.VehicleOwnership
	ownershipErr  error
	fuelLogs      []models.FuelLog
	charges       []models.ChargeLog
	checkpoints   []models.OdometerCheckpoint
	tires         []models.Tire
	tiresCalled   atomic.Int32
	fuelCalled    atomic.Int32
	ownershipHits atomic.Int32
}

func (f *fakeSheetStore) ListMaintenanceReminders(_ context.Context, _ string, _ float64) ([]models.MaintenanceReminder, error) {
	return f.reminders, nil
}
func (f *fakeSheetStore) GetVehicleOwnership(_ context.Context, _ string) (*models.VehicleOwnership, error) {
	f.ownershipHits.Add(1)
	if f.ownershipErr != nil {
		return nil, f.ownershipErr
	}
	return f.ownership, nil
}
func (f *fakeSheetStore) ListFuelLogs(_ context.Context, _ string) ([]models.FuelLog, error) {
	f.fuelCalled.Add(1)
	return f.fuelLogs, nil
}
func (f *fakeSheetStore) ListCharges(_ context.Context, _ string, _ bool, _, _ int) ([]models.ChargeLog, int, error) {
	return f.charges, len(f.charges), nil
}
func (f *fakeSheetStore) ListOdometerCheckpoints(_ context.Context, _ string) ([]models.OdometerCheckpoint, error) {
	return f.checkpoints, nil
}
func (f *fakeSheetStore) ListTires(_ context.Context, _ string) ([]models.Tire, error) {
	f.tiresCalled.Add(1)
	return f.tires, nil
}

type fakeSheetTCO struct {
	summary *TCOSummary
	err     error
}

func (f fakeSheetTCO) ComputeVehicleTCO(_ context.Context, _ string) (*TCOSummary, error) {
	return f.summary, f.err
}

type fakeSheetEnergy struct {
	stats  *EnergyStats
	err    error
	called *atomic.Int32
}

func (f fakeSheetEnergy) Compute(_ context.Context, _ string) (*EnergyStats, error) {
	if f.called != nil {
		f.called.Add(1)
	}
	return f.stats, f.err
}

type fakeSheetResidual struct {
	health        *models.BatteryHealthSummary
	healthErr     error
	residual      *models.ResidualValue
	residualErr   error
	healthCalled  *atomic.Int32
	residualCalls *atomic.Int32
}

func (f fakeSheetResidual) BatteryHealth(_ context.Context, _ string) (*models.BatteryHealthSummary, error) {
	if f.healthCalled != nil {
		f.healthCalled.Add(1)
	}
	return f.health, f.healthErr
}
func (f fakeSheetResidual) Residual(_ context.Context, _ *models.Vehicle, _ ResidualOptions) (*models.ResidualValue, error) {
	if f.residualCalls != nil {
		f.residualCalls.Add(1)
	}
	return f.residual, f.residualErr
}

type fakeSheetTireWear struct{}

func (fakeSheetTireWear) CalculateTireWear(_ context.Context, tire *models.Tire, _ float64) (*TireWearStats, error) {
	return &TireWearStats{Tire: *tire}, nil
}

func TestVehicleSheetService_ElectricOwner(t *testing.T) {
	kwh := 16.4
	healthPct := 93.5
	store := &fakeSheetStore{
		reminders: []models.MaintenanceReminder{{ID: "rem-1", Title: "Brake check"}},
		ownership: &models.VehicleOwnership{VehicleID: "veh-1"},
		tires: []models.Tire{
			{ID: "t-fl", CurrentPosition: models.TirePosFL},
			{ID: "t-st", CurrentPosition: models.TirePosStorage},
			{ID: "t-ds", CurrentPosition: models.TirePosDisposed},
		},
	}
	svc := NewVehicleSheetService(
		store,
		fakeSheetTCO{summary: &TCOSummary{TotalCost: 1200}},
		fakeSheetEnergy{stats: &EnergyStats{Summary: EnergySummary{ConsumptionKwh100km: &kwh}}},
		fakeSheetResidual{
			health:   &models.BatteryHealthSummary{HealthPercent: &healthPct},
			residual: &models.ResidualValue{CurrentValue: 28500},
		},
		fakeSheetTireWear{},
	)

	v := &models.Vehicle{
		ID:         "veh-1",
		Powertrain: models.PowertrainEV,
		Role:       models.RoleOwner,
	}
	sheet := svc.GetSheet(context.Background(), v, true)

	if len(sheet.Reminders) != 1 || sheet.Reminders[0].ID != "rem-1" {
		t.Fatalf("expected 1 reminder, got %+v", sheet.Reminders)
	}
	if sheet.Ownership == nil || sheet.Ownership.VehicleID != "veh-1" {
		t.Fatalf("expected ownership for owner, got %+v", sheet.Ownership)
	}
	if sheet.TCO == nil || sheet.TCO.TotalCost != 1200 {
		t.Fatalf("expected TCO summary, got %+v", sheet.TCO)
	}
	if sheet.BatteryHealthPct == nil || *sheet.BatteryHealthPct != 93.5 {
		t.Fatalf("expected battery health 93.5, got %v", sheet.BatteryHealthPct)
	}
	if sheet.ResaleValue == nil || *sheet.ResaleValue != 28500 {
		t.Fatalf("expected resale value 28500, got %v", sheet.ResaleValue)
	}
	if sheet.ConsumptionKwh100Km == nil || *sheet.ConsumptionKwh100Km != 16.4 {
		t.Fatalf("expected consumption 16.4, got %v", sheet.ConsumptionKwh100Km)
	}
	if len(sheet.Tires) != 1 || sheet.Tires[0].Tire.ID != "t-fl" {
		t.Fatalf("expected only mounted tires (FL), got %+v", sheet.Tires)
	}
	if store.fuelCalled.Load() != 0 {
		t.Fatalf("expected fuel logs not to be queried for electric vehicle")
	}
	if sheet.HybridShare != nil {
		t.Fatalf("expected no hybrid share for pure electric vehicle")
	}
}

func TestVehicleSheetService_NonOwnerHidesOwnershipAndSkipsTiresWhenDisabled(t *testing.T) {
	store := &fakeSheetStore{
		ownership: &models.VehicleOwnership{VehicleID: "veh-2"},
		tires:     []models.Tire{{ID: "t-fl", CurrentPosition: models.TirePosFL}},
	}
	svc := NewVehicleSheetService(store, fakeSheetTCO{}, fakeSheetEnergy{}, fakeSheetResidual{}, fakeSheetTireWear{})
	v := &models.Vehicle{
		ID:         "veh-2",
		Powertrain: models.PowertrainEV,
		Role:       models.RoleViewer,
	}

	sheet := svc.GetSheet(context.Background(), v, false)
	if sheet.Ownership != nil {
		t.Fatalf("viewer must not receive ownership contract")
	}
	if store.ownershipHits.Load() != 0 {
		t.Fatalf("viewer must not trigger ownership read")
	}
	if store.tiresCalled.Load() != 0 {
		t.Fatalf("includeTires=false must not read tires")
	}
}

func TestVehicleSheetService_CombustionAndHybrid(t *testing.T) {
	var energyCalls, healthCalls atomic.Int32
	liters := 40.0
	odo1 := 10000.0
	odo2 := 10500.0
	store := &fakeSheetStore{
		fuelLogs: []models.FuelLog{
			{ID: "f-1", Date: time.Date(2026, 5, 1, 0, 0, 0, 0, time.UTC), Odometer: &odo1, Liters: &liters, Amount: 7200, IsFullTank: true},
			{ID: "f-2", Date: time.Date(2026, 5, 15, 0, 0, 0, 0, time.UTC), Odometer: &odo2, Liters: &liters, Amount: 7200, IsFullTank: true},
		},
		ownershipErr: database.ErrNotFound,
	}
	svc := NewVehicleSheetService(
		store,
		fakeSheetTCO{err: errors.New("tco unavailable")},
		fakeSheetEnergy{called: &energyCalls},
		fakeSheetResidual{healthCalled: &healthCalls, residualErr: apierror.New("residual.missing_inputs", "missing inputs")},
		fakeSheetTireWear{},
	)
	svc.now = func() time.Time { return time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC) }

	ice := &models.Vehicle{
		ID:         "veh-ice",
		Powertrain: models.PowertrainICE,
		Role:       models.RoleOwner,
	}
	iceSheet := svc.GetSheet(context.Background(), ice, false)
	if iceSheet.FuelStats == nil || iceSheet.FuelStats.ConsumptionL100 == nil || *iceSheet.FuelStats.ConsumptionL100 != 8 {
		t.Fatalf("expected fuel stats 8 L/100km for combustion vehicle, got %+v", iceSheet.FuelStats)
	}
	if energyCalls.Load() != 0 || healthCalls.Load() != 0 {
		t.Fatalf("combustion vehicle must not call energy or battery health")
	}
	if iceSheet.TCO != nil || iceSheet.ResaleValue != nil {
		t.Fatalf("failed sections should degrade to nil")
	}
	// A resale value that the records do not allow is not a failure
	if !slices.Equal(iceSheet.Unavailable, []string{"tco"}) {
		t.Fatalf("unavailable sections: got %v, want only the costs", iceSheet.Unavailable)
	}

	share := 0.65
	phev := &models.Vehicle{
		ID:                  "veh-phev",
		Powertrain:          models.PowertrainPHEV,
		Role:                models.RoleOwner,
		HybridElectricShare: &share,
	}
	phevSheet := svc.GetSheet(context.Background(), phev, false)
	if phevSheet.HybridShare == nil || phevSheet.HybridShare.Accepted.ElectricShare == nil || *phevSheet.HybridShare.Accepted.ElectricShare != 0.65 {
		t.Fatalf("expected hybrid share with accepted 0.65, got %+v", phevSheet.HybridShare)
	}
	if phevSheet.FuelStats != nil {
		t.Fatalf("hybrid uses energy consumption + hybrid share, not standalone fuel_stats")
	}
}

func TestVehicleSheetService_NamesTheSectionsItCouldNotRead(t *testing.T) {
	boom := errors.New("boom")
	svc := NewVehicleSheetService(&fakeSheetStore{ownershipErr: boom}, fakeSheetTCO{summary: &TCOSummary{}}, nil, nil, nil)
	owner := func(p string) *models.Vehicle { return &models.Vehicle{ID: "v", Powertrain: p, Role: models.RoleOwner} }

	if got := svc.GetSheet(context.Background(), owner(models.PowertrainICE), false).Unavailable; !slices.Equal(got, []string{"fuel", "ownership"}) {
		t.Errorf("combustion: got %v", got)
	}
	if got := svc.GetSheet(context.Background(), owner(models.PowertrainPHEV), false).Unavailable; !slices.Equal(got, []string{"hybrid_share", "ownership"}) {
		t.Errorf("hybrid: got %v", got)
	}
}
