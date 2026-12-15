package handlers

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/services"
)

// DashboardHandler serves the aggregated Home dashboard endpoint for a single vehicle.
type DashboardHandler struct {
	repo      *database.Repository
	dashboard *services.DashboardService
}

func NewDashboardHandler(repo *database.Repository, dashboard *services.DashboardService) *DashboardHandler {
	return &DashboardHandler{repo: repo, dashboard: dashboard}
}

func (h *DashboardHandler) GetDashboard(w http.ResponseWriter, r *http.Request) {
	vehicleID := chi.URLParam(r, "id")
	v := requireVehicleAccess(w, r, h.repo, vehicleID, models.RoleViewer)
	if v == nil {
		return
	}
	q := r.URL.Query()
	includeTires := strings.ToLower(strings.TrimSpace(q.Get("include_tires"))) != "false"
	includeCarpools := strings.ToLower(strings.TrimSpace(q.Get("include_carpools"))) != "false"
	out, err := h.dashboard.GetDashboard(r.Context(), v, includeTires, includeCarpools)
	if err != nil {
		writeRepoError(w, r, err, "Failed to load vehicle dashboard")
		return
	}
	writeJSON(w, http.StatusOK, out)
}
