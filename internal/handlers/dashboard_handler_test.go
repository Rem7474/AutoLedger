package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/teslacost/teslacost/internal/middleware"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/services"
)

func TestDashboardHandlerGetDashboard(t *testing.T) {
	repo := authTestRepo(t)
	ctx := context.Background()
	owner, err := repo.CreateUser(ctx, "dash-owner@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	other, err := repo.CreateUser(ctx, "dash-other@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	v := &models.Vehicle{UserID: owner.ID, Name: "Daily", Currency: "EUR", Powertrain: models.PowertrainEV, TeslaMateAuthType: models.AuthModeNone}
	if err := repo.CreateVehicle(ctx, v); err != nil {
		t.Fatal(err)
	}

	tcoSvc := services.NewTCOService(repo.Pool(), "UTC")
	energySvc := services.NewEnergyStatsService(repo.Pool(), "UTC")
	residualSvc := services.NewResidualService(repo, energySvc)
	tireSvc := services.NewTireWearService(repo)
	dashSvc := services.NewDashboardService(repo, tcoSvc, residualSvc, tireSvc)
	h := NewDashboardHandler(repo, dashSvc)

	router := chi.NewRouter()
	router.Get("/{id}/dashboard", h.GetDashboard)

	call := func(userID, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req.WithContext(context.WithValue(req.Context(), middleware.UserIDKey, userID)))
		return rec
	}

	if rec := call(other.ID, "/"+v.ID+"/dashboard"); rec.Code != http.StatusNotFound {
		t.Fatalf("other user: got %d, want 404", rec.Code)
	}

	rec := call(owner.ID, "/"+v.ID+"/dashboard?include_tires=false&include_carpools=false")
	if rec.Code != http.StatusOK {
		t.Fatalf("owner: got %d (%s), want 200", rec.Code, rec.Body.String())
	}
	var payload map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if payload["tco"] == nil {
		t.Fatalf("expected tco in payload, got %v", payload)
	}
}
