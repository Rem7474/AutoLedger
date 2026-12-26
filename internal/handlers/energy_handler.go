package handlers

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/teslacost/teslacost/internal/apierror"
	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/middleware"
	"github.com/teslacost/teslacost/internal/safego"
	"github.com/teslacost/teslacost/internal/services"
)

type EnergyHandler struct {
	repo    *database.Repository
	service *services.EnergyStatsService
	tco     *services.TCOService
	loc     *time.Location
}

// NewEnergyHandler needs the TCO service for the energy estimated before tracking started, which the charging
// statistics report next to the recorded sessions.
func NewEnergyHandler(repo *database.Repository, service *services.EnergyStatsService, tco *services.TCOService, loc *time.Location) *EnergyHandler {
	if loc == nil {
		loc = time.UTC
	}
	return &EnergyHandler{repo: repo, service: service, tco: tco, loc: loc}
}

// GetOverview answers the overview of the Energy page in one request: the statistics over the whole history (monthly
// series, temperature, battery), the figures of the requested period and its charging by place (months=0 for the whole
// history). A combustion vehicle has none of them: its fuel statistics come with the TCO summary.
func (h *EnergyHandler) GetOverview(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserID(r.Context())
	vehicleID := chi.URLParam(r, "vehicleId")

	vehicle, err := h.repo.GetVehicleByID(r.Context(), vehicleID, userID)
	if err != nil {
		writeAPIError(w, http.StatusNotFound, apierror.New("vehicle.not_found", "Vehicle not found"))
		return
	}

	period, bad := parsePlacePeriod(r.URL.Query())
	if bad != nil {
		writeAPIError(w, http.StatusBadRequest, bad)
		return
	}

	if !vehicle.CanCharge() {
		writeJSON(w, http.StatusOK, map[string]any{
			"stats":       &services.EnergyStats{Months: []services.EnergyMonth{}, ChargeClasses: []services.ChargeClassStat{}},
			"period":      &services.PeriodEnergy{ChargeClasses: []services.ChargeClassStat{}},
			"place_stats": services.EmptyPlaceStats(period),
		})
		return
	}

	var (
		energyStats *services.EnergyStats
		inPeriod    *services.PeriodEnergy
		placeStats  *services.ChargingPlaceStats
		estimates   []services.EstimatedEnergyMonth
	)
	now := time.Now()

	g := safego.Group{Attrs: []any{"vehicle_id", vehicleID}}
	g.Go("energy_overview.stats", func() (err error) {
		energyStats, inPeriod, err = h.service.ComputeWithPeriod(r.Context(), vehicleID, period, now)
		return err
	})
	g.Go("energy_overview.places", func() (err error) {
		placeStats, err = h.service.PlaceStats(r.Context(), vehicleID, vehicle.UserID, period, now)
		return err
	})
	g.Go("energy_overview.estimates", func() (err error) {
		estimates, err = h.tco.EstimatedEnergyByMonth(r.Context(), vehicleID)
		return err
	})
	err = g.Wait()
	if errors.Is(err, services.ErrInvalidPlacePeriod) {
		writeAPIError(w, http.StatusBadRequest, apierror.New("request.invalid_date_range", "from and to must be two days (YYYY-MM-DD), from not after to"))
		return
	}
	if err != nil {
		writeRepoError(w, r, err, "Failed to compute energy statistics")
		return
	}
	placeStats.AddEstimatedEnergy(estimates, period, h.loc, now)

	writeJSON(w, http.StatusOK, map[string]any{
		"stats":       energyStats,
		"period":      inPeriod,
		"place_stats": placeStats,
	})
}

// parsePlacePeriod reads the period of the query: from and to (YYYY-MM-DD), else months, else the last 12 months.
func parsePlacePeriod(q url.Values) (services.PlacePeriod, *apierror.Error) {
	if from, to := q.Get("from"), q.Get("to"); from != "" || to != "" {
		return services.PlacePeriod{From: from, To: to}, nil
	}
	raw := q.Get("months")
	if raw == "" {
		return services.PlacePeriod{Months: 12}, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 0 || n > 240 {
		return services.PlacePeriod{}, apierror.New("request.invalid_months", "months must be between 0 and 240")
	}
	return services.PlacePeriod{Months: n}, nil
}
