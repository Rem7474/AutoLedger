package handlers

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/teslacost/teslacost/internal/apierror"
	"github.com/teslacost/teslacost/internal/database"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/services"
)

type DriveCostBreakdown = services.DriveCostBreakdown

type EnrichedDrive = services.EnrichedDrive

type DriveHandler struct {
	repo                 *database.Repository
	carpoolService       *services.CarpoolService
	driveListService     *services.DriveListService
	tollDetectionService *services.TollDetectionService
	geocoder             Geocoder
	backfills            addressBackfills
}

func NewDriveHandler(repo *database.Repository, carpoolService *services.CarpoolService, tollDetectionService *services.TollDetectionService) *DriveHandler {
	return &DriveHandler{
		repo:                 repo,
		carpoolService:       carpoolService,
		driveListService:     services.NewDriveListService(repo, carpoolService),
		tollDetectionService: tollDetectionService,
	}
}

func (h *DriveHandler) List(w http.ResponseWriter, r *http.Request) {
	vehicleID := chi.URLParam(r, "vehicleId")

	// Ensure vehicle belongs to user with at least VIEWER role
	vehicle := requireVehicleAccess(w, r, h.repo, vehicleID, models.RoleViewer)
	if vehicle == nil {
		return
	}

	filter := parseDriveFilter(r)
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page <= 0 {
		page = 1
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 200 {
		limit = 50
	}

	result, err := h.driveListService.List(r.Context(), vehicle, filter, page, limit)
	if err != nil {
		writeRepoError(w, r, err, "Failed to list drives")
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (h *DriveHandler) GetDriveExpenses(w http.ResponseWriter, r *http.Request) {
	vehicleID := chi.URLParam(r, "vehicleId")
	driveID := chi.URLParam(r, "driveId")

	if v := requireVehicleAccess(w, r, h.repo, vehicleID, models.RoleViewer); v == nil {
		return
	}

	expenses, err := h.repo.GetDriveExpensesByDriveID(r.Context(), vehicleID, driveID, requestLanguage(r, h.repo))
	if err != nil {
		writeRepoError(w, r, err, "Failed to load drive expenses")
		return
	}
	if expenses == nil {
		expenses = []models.DriveExpense{}
	}

	writeJSON(w, http.StatusOK, expenses)
}

type UpdateTagsRequest struct {
	Tags []string `json:"tags"`
}

func (h *DriveHandler) UpdateTags(w http.ResponseWriter, r *http.Request) {
	vehicleID := chi.URLParam(r, "vehicleId")
	driveID := chi.URLParam(r, "driveId")

	if v := requireVehicleAccess(w, r, h.repo, vehicleID, models.RoleEditor); v == nil {
		return
	}

	var req UpdateTagsRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeAPIError(w, http.StatusBadRequest, apierror.New("request.invalid_body", "Invalid request body"))
		return
	}

	if req.Tags == nil {
		req.Tags = []string{}
	}

	if err := h.repo.UpdateDriveTags(r.Context(), driveID, vehicleID, req.Tags); err != nil {
		writeRepoError(w, r, err, "Failed to update tags")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"success": true,
		"tags":    req.Tags,
	})
}

// parseCarpoolFilter keeps the two values the drive filter knows; anything else means no filter.
func parseCarpoolFilter(v string) string {
	if v == database.CarpoolOnly || v == database.CarpoolNone {
		return v
	}
	return ""
}

// parseTimeRange reads the optional `from` and `to` query values, RFC 3339 or a plain date. A plain `to` date covers
// the whole day; an unreadable value means no bound.
func parseTimeRange(r *http.Request) (from, to *time.Time) {
	if fromStr := r.URL.Query().Get("from"); fromStr != "" {
		if t, err := time.Parse(time.RFC3339, fromStr); err == nil {
			from = &t
		} else if t, err := time.Parse("2006-01-02", fromStr); err == nil {
			from = &t
		}
	}
	if toStr := r.URL.Query().Get("to"); toStr != "" {
		if t, err := time.Parse(time.RFC3339, toStr); err == nil {
			to = &t
		} else if t, err := time.Parse("2006-01-02", toStr); err == nil {
			tEnd := t.Add(23*time.Hour + 59*time.Minute + 59*time.Second)
			to = &tEnd
		}
	}
	return from, to
}

func parseDriveFilter(r *http.Request) database.DriveFilter {
	filter := database.DriveFilter{
		Tag:             r.URL.Query().Get("tag"),
		UnqualifiedOnly: r.URL.Query().Get("unqualified") == "true",
		HasToll:         r.URL.Query().Get("has_toll") == "true",
		TripGroupID:     r.URL.Query().Get("trip_group_id"),
		Carpool:         parseCarpoolFilter(r.URL.Query().Get("carpool")),
		DriveID:         r.URL.Query().Get("drive_id"),
		Query:           strings.TrimSpace(r.URL.Query().Get("q")),
	}

	switch src := r.URL.Query().Get("toll_source"); src {
	case models.ExpenseSourceManual, models.ExpenseSourceAutoToll:
		filter.TollSource = src
		filter.HasToll = true
	}

	filter.From, filter.To = parseTimeRange(r)
	return filter
}
