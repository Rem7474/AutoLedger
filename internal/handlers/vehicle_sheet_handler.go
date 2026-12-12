package handlers

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/services"
)

// VehicleSheetHandler serves the aggregated Vehicle sheet endpoint.
type VehicleSheetHandler struct {
	repo  *database.Repository
	sheet *services.VehicleSheetService
}

// NewVehicleSheetHandler wires the vehicle sheet HTTP handler.
func NewVehicleSheetHandler(repo *database.Repository, sheet *services.VehicleSheetService) *VehicleSheetHandler {
	return &VehicleSheetHandler{repo: repo, sheet: sheet}
}

// GetSheet returns the summary figures needed to render the Vehicle sheet in one request.
func (h *VehicleSheetHandler) GetSheet(w http.ResponseWriter, r *http.Request) {
	vehicleID := chi.URLParam(r, "id")
	v := requireVehicleAccess(w, r, h.repo, vehicleID, models.RoleViewer)
	if v == nil {
		return
	}
	raw := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("include_tires")))
	includeTires := raw != "false" && raw != "0"
	writeJSON(w, http.StatusOK, h.sheet.GetSheet(r.Context(), v, includeTires))
}
