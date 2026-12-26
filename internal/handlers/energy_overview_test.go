package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/teslacost/teslacost/internal/middleware"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
	"github.com/teslacost/teslacost/internal/services"
)

func TestEnergyHandlerGetOverviewAndFilteredCharges(t *testing.T) {
	repo := authTestRepo(t)
	ctx := context.Background()
	owner, err := repo.CreateUser(ctx, "energy-ov@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	other, err := repo.CreateUser(ctx, "energy-other@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	ev := &models.Vehicle{UserID: owner.ID, Name: "EV", Currency: "EUR", Powertrain: models.PowertrainEV, TeslaMateAuthType: models.AuthModeNone}
	if err := repo.CreateVehicle(ctx, ev); err != nil {
		t.Fatal(err)
	}
	ice := &models.Vehicle{UserID: owner.ID, Name: "ICE", Currency: "EUR", Powertrain: models.PowertrainICE, TeslaMateAuthType: models.AuthModeNone}
	if err := repo.CreateVehicle(ctx, ice); err != nil {
		t.Fatal(err)
	}

	cost := money.Cents(1250)
	if err := repo.CreateManualCharge(ctx, &models.ChargeLog{
		VehicleID: ev.ID,
		Date:      time.Date(2026, 6, 15, 10, 0, 0, 0, time.UTC),
		KwhAdded:  40,
		Cost:      &cost,
		Currency:  "EUR",
	}); err != nil {
		t.Fatal(err)
	}

	energySvc := services.NewEnergyStatsService(repo.Pool(), "UTC")
	tcoSvc := services.NewTCOService(repo.Pool(), "UTC")
	eh := NewEnergyHandler(repo, energySvc, tcoSvc, time.UTC)
	exh := NewExpenseHandler(repo, nil)

	router := chi.NewRouter()
	router.Get("/{vehicleId}/energy-overview", eh.GetOverview)
	router.Get("/{vehicleId}/charges", exh.ListCharges)

	call := func(userID, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req.WithContext(context.WithValue(req.Context(), middleware.UserIDKey, userID)))
		return rec
	}

	if rec := call(other.ID, "/"+ev.ID+"/energy-overview"); rec.Code != http.StatusNotFound {
		t.Fatalf("other user: got %d, want 404", rec.Code)
	}
	if rec := call(owner.ID, "/"+ev.ID+"/energy-overview?months=999"); rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid months: got %d, want 400", rec.Code)
	}
	if rec := call(owner.ID, "/"+ev.ID+"/energy-overview?from=2026-10-01&to=2026-01-01"); rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid date range: got %d, want 400", rec.Code)
	}

	rec := call(owner.ID, "/"+ev.ID+"/energy-overview?months=12")
	if rec.Code != http.StatusOK {
		t.Fatalf("ev overview: got %d (%s), want 200", rec.Code, rec.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["stats"] == nil || body["period"] == nil || body["place_stats"] == nil {
		t.Fatalf("expected stats, period and place_stats, got %v", body)
	}

	rec = call(owner.ID, "/"+ice.ID+"/energy-overview?from=2026-01-01&to=2026-12-31")
	if rec.Code != http.StatusOK {
		t.Fatalf("ice overview: got %d, want 200", rec.Code)
	}

	// Filtered charges by date range and invalid place_id
	rec = call(owner.ID, "/"+ev.ID+"/charges?from=2026-06-01&to=2026-07-01")
	if rec.Code != http.StatusOK {
		t.Fatalf("charges range: got %d (%s), want 200", rec.Code, rec.Body.String())
	}
	var listResp struct {
		Total int `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listResp); err != nil || listResp.Total != 1 {
		t.Fatalf("expected 1 charge in June 2026, got total=%d err=%v", listResp.Total, err)
	}

	rec = call(owner.ID, "/"+ev.ID+"/charges?place_id=not-a-uuid")
	if rec.Code != http.StatusOK {
		t.Fatalf("charges invalid place_id: got %d, want 200", rec.Code)
	}
}
