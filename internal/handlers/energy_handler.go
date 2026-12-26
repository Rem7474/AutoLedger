package handlers

import (
	"errors"
	"net/http"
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

// GetStats returns the consumption, charge cost and charging habits of an electric vehicle.
// A combustion vehicle has none of these figures: its fuel statistics come with the TCO summary.
func (h *EnergyHandler) GetStats(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserID(r.Context())
	vehicleID := chi.URLParam(r, "vehicleId")

	vehicle, err := h.repo.GetVehicleByID(r.Context(), vehicleID, userID)
	if err != nil {
		writeAPIError(w, http.StatusNotFound, apierror.New("vehicle.not_found", "Vehicle not found"))
		return
	}
	if !vehicle.CanCharge() {
		writeJSON(w, http.StatusOK, &services.EnergyStats{
			Months:        []services.EnergyMonth{},
			ChargeClasses: []services.ChargeClassStat{},
		})
		return
	}

	stats, err := h.service.Compute(r.Context(), vehicleID)
	if err != nil {
		writeRepoError(w, r, err, "Failed to compute energy statistics")
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

// GetPlaceStats returns the charging of the vehicle by month and by place (months=0 for the whole history).
func (h *EnergyHandler) GetPlaceStats(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserID(r.Context())
	vehicleID := chi.URLParam(r, "vehicleId")

	vehicle, err := h.repo.GetVehicleByID(r.Context(), vehicleID, userID)
	if err != nil {
		writeAPIError(w, http.StatusNotFound, apierror.New("vehicle.not_found", "Vehicle not found"))
		return
	}

	period := services.PlacePeriod{Months: 12}
	q := r.URL.Query()
	if from, to := q.Get("from"), q.Get("to"); from != "" || to != "" {
		period = services.PlacePeriod{From: from, To: to}
	} else if raw := q.Get("months"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 || n > 240 {
			writeAPIError(w, http.StatusBadRequest, apierror.New("request.invalid_months", "months must be between 0 and 240"))
			return
		}
		period = services.PlacePeriod{Months: n}
	}

	if !vehicle.CanCharge() {
		writeJSON(w, http.StatusOK, services.EmptyPlaceStats(period))
		return
	}
	now := time.Now()
	stats, err := h.service.PlaceStats(r.Context(), vehicleID, vehicle.UserID, period, now)
	if errors.Is(err, services.ErrInvalidPlacePeriod) {
		writeAPIError(w, http.StatusBadRequest, apierror.New("request.invalid_date_range", "from and to must be two days (YYYY-MM-DD), from not after to"))
		return
	}
	if err != nil {
		writeRepoError(w, r, err, "Failed to compute charging statistics")
		return
	}
	estimates, err := h.tco.EstimatedEnergyByMonth(r.Context(), vehicleID)
	if err != nil {
		writeRepoError(w, r, err, "Failed to compute charging statistics")
		return
	}
	stats.AddEstimatedEnergy(estimates, period, h.loc, now)
	writeJSON(w, http.StatusOK, stats)
}

// GetOverview returns the combined energy efficiency stats, charging place stats (for the requested period)
// and unpriced charges count in a single request for the Energy view.
func (h *EnergyHandler) GetOverview(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserID(r.Context())
	vehicleID := chi.URLParam(r, "vehicleId")

	vehicle, err := h.repo.GetVehicleByID(r.Context(), vehicleID, userID)
	if err != nil {
		writeAPIError(w, http.StatusNotFound, apierror.New("vehicle.not_found", "Vehicle not found"))
		return
	}

	period := services.PlacePeriod{Months: 12}
	q := r.URL.Query()
	if from, to := q.Get("from"), q.Get("to"); from != "" || to != "" {
		period = services.PlacePeriod{From: from, To: to}
	} else if raw := q.Get("months"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 || n > 240 {
			writeAPIError(w, http.StatusBadRequest, apierror.New("request.invalid_months", "months must be between 0 and 240"))
			return
		}
		period = services.PlacePeriod{Months: n}
	}

	if !vehicle.CanCharge() {
		writeJSON(w, http.StatusOK, map[string]any{
			"stats":                &services.EnergyStats{Months: []services.EnergyMonth{}, ChargeClasses: []services.ChargeClassStat{}},
			"place_stats":          services.EmptyPlaceStats(period),
			"charges_without_cost": 0,
		})
		return
	}

	var (
		energyStats      *services.EnergyStats
		placeStats       *services.ChargingPlaceStats
		estimates        []services.EstimatedEnergyMonth
		missingCostCount int
	)
	now := time.Now()

	g := safego.Group{Attrs: []any{"vehicle_id", vehicleID}}
	g.Go("energy_overview.stats", func() (err error) {
		energyStats, err = h.service.Compute(r.Context(), vehicleID)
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
	g.Optional("energy_overview.charges_without_cost", func() (err error) {
		missingCostCount, err = h.repo.CountChargesWithoutCost(r.Context(), vehicleID)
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
		"stats":                energyStats,
		"place_stats":          placeStats,
		"charges_without_cost": missingCostCount,
	})
}
