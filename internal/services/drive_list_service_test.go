package services

import (
	"context"
	"testing"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

type fakeDriveListStore struct {
	drives       []models.Drive
	tolls        map[string]money.Cents
	carpools     map[string][]models.DriveCarpoolRef
	needsQual    map[string]bool
	unqualCount  int
	qualCalled   bool
	lastFilter   database.DriveFilter
}

func (f *fakeDriveListStore) ListDrives(_ context.Context, _ string, filter database.DriveFilter, _, _ int) ([]models.Drive, int, error) {
	f.lastFilter = filter
	return f.drives, len(f.drives), nil
}
func (f *fakeDriveListStore) GetTollExpensesForDrives(_ context.Context, _ string, _ []string) (map[string]money.Cents, error) {
	return f.tolls, nil
}
func (f *fakeDriveListStore) GetCarpoolsForDrives(_ context.Context, _ string, _ []string) (map[string][]models.DriveCarpoolRef, error) {
	return f.carpools, nil
}
func (f *fakeDriveListStore) DrivesNeedingTollQualification(_ context.Context, _ string, _ []string) (map[string]bool, error) {
	f.qualCalled = true
	return f.needsQual, nil
}
func (f *fakeDriveListStore) CountUnqualifiedDrives(_ context.Context, _ string) (int, error) {
	return f.unqualCount, nil
}

type fakeDriveCostRater struct {
	rates     map[string]*UnitRates
	insurance map[string]money.Cents
}

func (f fakeDriveCostRater) DriveRates(_ context.Context, _ string, _ []models.Drive) (map[string]*UnitRates, error) {
	return f.rates, nil
}
func (f fakeDriveCostRater) AllocateInsuranceCosts(_ context.Context, _ string, _ []models.Drive, _ map[string]*UnitRates) (map[string]money.Cents, error) {
	return f.insurance, nil
}

func TestDriveListService_EnrichesDrivesAndRespectsTollDetectionFlag(t *testing.T) {
	dist := 100.0
	kwh := 15.0
	store := &fakeDriveListStore{
		drives:      []models.Drive{{ID: "d-1", DistanceKm: &dist, EnergyConsumedKwh: &kwh}},
		tolls:       map[string]money.Cents{"d-1": 450},
		needsQual:   map[string]bool{"d-1": true},
		unqualCount: 3,
	}
	rater := fakeDriveCostRater{
		rates: map[string]*UnitRates{
			"d-1": {ElectricityPerKwh: 0.20, TiresPerKm: 0.05, MaintenancePerKm: 0.03},
		},
		insurance: map[string]money.Cents{"d-1": 200},
	}
	svc := NewDriveListService(store, rater)

	// Without toll detection: qualification filter cleared and queries skipped
	page, err := svc.List(context.Background(), &models.Vehicle{ID: "v-1", TollDetectionActive: false}, database.DriveFilter{UnqualifiedOnly: true}, 1, 50)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if store.lastFilter.UnqualifiedOnly || store.qualCalled || page.UnqualifiedCount != 0 {
		t.Fatalf("expected toll qualification to be skipped when disabled")
	}
	if len(page.Drives) != 1 || page.Drives[0].Carpools == nil || page.Drives[0].Costs.TollsCost != 450 {
		t.Fatalf("unexpected enriched drive: %+v", page.Drives)
	}
	if page.Drives[0].Costs.TotalCost != money.FromFloat(3.0+5.0+3.0+2.0+4.5) {
		t.Fatalf("unexpected total cost: %v", page.Drives[0].Costs.TotalCost)
	}

	// With toll detection enabled: flags and count populated
	page2, err := svc.List(context.Background(), &models.Vehicle{ID: "v-1", TollDetectionActive: true}, database.DriveFilter{}, 1, 50)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !store.qualCalled || page2.UnqualifiedCount != 3 || !page2.Drives[0].NeedsTollQualification {
		t.Fatalf("expected toll qualification populated when enabled, got %+v", page2)
	}
}
