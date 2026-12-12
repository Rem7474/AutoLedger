package services

import (
	"context"
	"testing"

	"github.com/teslacost/teslacost/internal/models"
)

type fakeCarpoolBatchStore struct {
	carpoolStore
	batchCalls int
	lastIDs    []string
	drives     []models.Drive
}

func (f *fakeCarpoolBatchStore) GetDriveByID(context.Context, string, string) (*models.Drive, error) {
	panic("unexpected N+1 GetDriveByID call")
}
func (f *fakeCarpoolBatchStore) GetDrivesByIDs(_ context.Context, _ string, driveIDs []string) ([]models.Drive, error) {
	f.batchCalls++
	f.lastIDs = append([]string(nil), driveIDs...)
	return f.drives, nil
}

func TestCarpoolService_LinkedDrivesBatchesUniqueIDs(t *testing.T) {
	id1, id2, empty := "d-1", "d-2", ""
	store := &fakeCarpoolBatchStore{
		drives: []models.Drive{{ID: "d-1"}, {ID: "d-2"}},
	}
	svc := &CarpoolService{repo: store}

	got, err := svc.linkedDrives(context.Background(), "veh-1", [][]models.CarpoolLeg{
		{{DriveID: &id1}, {DriveID: &empty}, {DriveID: nil}},
		{{DriveID: &id2}, {DriveID: &id1}},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if store.batchCalls != 1 {
		t.Fatalf("expected 1 batch call, got %d", store.batchCalls)
	}
	if len(store.lastIDs) != 2 || store.lastIDs[0] != "d-1" || store.lastIDs[1] != "d-2" {
		t.Fatalf("expected deduplicated IDs [d-1 d-2], got %v", store.lastIDs)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 drives, got %d", len(got))
	}
}
