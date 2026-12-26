package services

import (
	"sort"
	"time"

	"github.com/teslacost/teslacost/internal/database"
)

// Basis of a section of the energy statistics.
const (
	BasisMeasured    = "measured"    // Read from drives or charges that report it
	BasisDerived     = "derived"     // Computed from odometer readings and charges
	BasisUnavailable = "unavailable" // Nothing to compute it from
)

// EnergyBasis tells, per section, whether its figures are measured, derived or unavailable.
type EnergyBasis struct {
	Consumption string `json:"consumption"`
	Cost        string `json:"cost"`
	Charging    string `json:"charging"`
	FullCharge  string `json:"full_charge"`
	Temperature string `json:"temperature"`
	Battery     string `json:"battery"`
}

// odometerPoint is a dated mileage reading of a vehicle.
type odometerPoint = database.EnergyOdometerPoint

// monthlyOdometerDistance spreads the distance between consecutive odometer readings over the calendar months in
// between, day by day. Nothing is extrapolated before the first or after the last reading, and a reading that
// goes backwards is ignored.
func monthlyOdometerDistance(points []odometerPoint, loc *time.Location) map[string]float64 {
	sort.SliceStable(points, func(i, j int) bool {
		if points[i].Date.Equal(points[j].Date) {
			return points[i].Odometer < points[j].Odometer
		}
		return points[i].Date.Before(points[j].Date)
	})
	out := map[string]float64{}
	var prev *odometerPoint
	for i := range points {
		p := points[i]
		if prev != nil && p.Odometer < prev.Odometer {
			continue
		}
		if prev != nil && p.Date.After(prev.Date) && p.Odometer > prev.Odometer {
			start := prev.Date.In(loc)
			end := p.Date.In(loc)
			days := end.Sub(start).Hours() / 24
			perDay := (p.Odometer - prev.Odometer) / days
			cursor := start
			for cursor.Before(end) {
				next := time.Date(cursor.Year(), cursor.Month()+1, 1, 0, 0, 0, 0, loc)
				if next.After(end) {
					next = end
				}
				out[cursor.Format("2006-01")] += perDay * next.Sub(cursor).Hours() / 24
				cursor = next
			}
		}
		prev = &p
	}
	return out
}
