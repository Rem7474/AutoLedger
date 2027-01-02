package database

import (
	"context"
	"math"
	"time"

	"github.com/teslacost/teslacost/internal/models"
)

// driverHistoryStart is the first instant of the twelve calendar months, the current one included, over which the
// distance is split between drivers.
func driverHistoryStart(now time.Time) time.Time {
	return time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location()).AddDate(0, -11, 0)
}

// ListDriverShares splits the distance of the last twelve months of a vehicle between its drivers. Months are those
// of the reporting timezone (an IANA name, UTC when unknown).
func (r *Repository) ListDriverShares(ctx context.Context, vehicleID, timezone string) ([]models.MemberKmShare, error) {
	loc, err := time.LoadLocation(timezone)
	if err != nil {
		loc = time.UTC
	}
	return r.driverKmShares(ctx, []string{vehicleID}, driverHistoryStart(time.Now().In(loc)))
}

// driverKmShares splits the distance driven since a date between the drivers of the vehicles, largest first. A drive
// counts for its driver, else for the default driver of its vehicle. The same person is one line across vehicles
// (by account when linked, else by name), under the name changed last.
func (r *Repository) driverKmShares(ctx context.Context, vehicleIDs []string, since time.Time) ([]models.MemberKmShare, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT COALESCE(MIN(p.id::text), 'other') AS person_id,
		       COALESCE((ARRAY_AGG(p.name ORDER BY p.updated_at DESC))[1], 'Other') AS driver_name,
		       COALESCE(SUM(d.distance_km), 0) AS total_km
		FROM drives d
		JOIN vehicles v ON v.id = d.vehicle_id
		LEFT JOIN vehicle_people p ON p.id = COALESCE(d.driver_id, v.default_driver_id)
		WHERE v.id::text = ANY($1)
		  AND d.deleted_upstream_at IS NULL
		  AND d.start_time >= $2
		GROUP BY COALESCE(p.user_id::text, LOWER(p.name))
		ORDER BY total_km DESC;
	`, vehicleIDs, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	shares := []models.MemberKmShare{}
	total := 0.0
	for rows.Next() {
		var s models.MemberKmShare
		if err := rows.Scan(&s.PersonID, &s.DisplayName, &s.DistanceKm); err != nil {
			return nil, err
		}
		total += s.DistanceKm
		shares = append(shares, s)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range shares {
		if total > 0 {
			shares[i].Percentage = math.Round((shares[i].DistanceKm/total)*1000) / 10.0 // 1 decimal place
		}
		shares[i].DistanceKm = math.Round(shares[i].DistanceKm*10) / 10.0
	}
	return shares, nil
}
