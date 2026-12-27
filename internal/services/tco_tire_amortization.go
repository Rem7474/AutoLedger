package services

import (
	"context"
	"math"
	"sort"
	"time"

	"github.com/teslacost/teslacost/internal/money"
)

// computeMonthlyTireAmortization prorates each tire's purchase price across the months it was
// actually driven on, mirroring the lifetime formula used for TiresAmortizedCost (km used /
// estimated lifespan) but as a month-by-month delta of the cumulative amortized amount.
// Kilometers from TeslaMate drives as well as manual odometer checkpoints (smoothedByMonth)
// and session distances are attributed to mounted tires.
// For disposed tires with recorded distance, the purchase price is smoothly prorated across their
// actual operational months without artificial spikes at disposal.
func (s *TCOService) computeMonthlyTireAmortization(ctx context.Context, vehicleID string, now time.Time, smoothedByMonth map[string]float64) (map[string]money.Cents, error) {
	type tireInfo struct {
		purchasePrice     money.Cents
		lifespanKm        float64
		disposed          bool
		lastDismountMonth string
		purchaseMonth     string
		neverUsed         bool
	}
	tires := make(map[string]*tireInfo)

	wear, err := s.repo.ListTireWear(ctx, vehicleID, s.timezone)
	if err != nil {
		return nil, err
	}
	for _, w := range wear {
		tires[w.ID] = &tireInfo{purchasePrice: w.PurchasePrice, lifespanKm: w.LifespanKm, disposed: w.Disposed, purchaseMonth: w.PurchaseMonth, neverUsed: w.NeverUsed}
	}
	if len(tires) == 0 {
		return nil, nil
	}

	kmByTireMonth := make(map[string]map[string]float64)
	months := map[string]bool{}

	// 1. Km driven by the vehicle in TeslaMate drives while each tire was mounted
	driven, err := s.repo.TireMonthDistances(ctx, vehicleID, now, s.timezone)
	if err != nil {
		return nil, err
	}
	for _, d := range driven {
		if kmByTireMonth[d.TireID] == nil {
			kmByTireMonth[d.TireID] = map[string]float64{}
		}
		kmByTireMonth[d.TireID][d.Month] += d.Km
		months[d.Month] = true
	}

	// 2. Fetch all mount sessions to incorporate smoothed mileage and manual session distances.
	// A finished session recorded without a wheel (position STORAGE) was still driven on.
	sessions, err := s.repo.ListTireSessionSpans(ctx, vehicleID, now)
	if err != nil {
		return nil, err
	}

	// Attribute vehicle smoothed kilometers (odometer checkpoints) to mounted tires
	loc, err := time.LoadLocation(s.timezone)
	if err != nil {
		loc = time.UTC
	}
	for m, smoothedKm := range smoothedByMonth {
		if smoothedKm <= 0 {
			continue
		}
		startMonth, err := time.ParseInLocation("2006-01", m, loc)
		if err != nil {
			continue
		}
		endMonth := startMonth.AddDate(0, 1, 0)
		monthHours := endMonth.Sub(startMonth).Hours()
		if monthHours <= 0 {
			continue
		}

		for _, sess := range sessions {
			if sess.MountedAt.Before(endMonth) && sess.DismountedAt.After(startMonth) {
				overlapStart := sess.MountedAt
				if overlapStart.Before(startMonth) {
					overlapStart = startMonth
				}
				overlapEnd := sess.DismountedAt
				if overlapEnd.After(endMonth) {
					overlapEnd = endMonth
				}
				overlapHours := overlapEnd.Sub(overlapStart).Hours()
				if overlapHours > 0 {
					ratio := overlapHours / monthHours
					if ratio > 1.0 {
						ratio = 1.0
					}
					if kmByTireMonth[sess.TireID] == nil {
						kmByTireMonth[sess.TireID] = map[string]float64{}
					}
					kmByTireMonth[sess.TireID][m] += smoothedKm * ratio
					months[m] = true
				}
			}
		}
	}

	// Ensure manual session distance_km is not lost if drives/smoothing did not cover it
	for _, sess := range sessions {
		if sess.DistanceKm <= 0 || !sess.DismountedAt.After(sess.MountedAt) {
			continue
		}
		// Count current km in kmByTireMonth during this session
		var curSessionKm float64
		sessMonths := allocateMissingKmByMonth(sess.MountedAt, sess.DismountedAt, sess.DistanceKm)
		for sm := range sessMonths {
			curSessionKm += kmByTireMonth[sess.TireID][sm]
		}
		if sess.DistanceKm > curSessionKm+1.0 {
			missing := sess.DistanceKm - curSessionKm
			missingByMonth := allocateMissingKmByMonth(sess.MountedAt, sess.DismountedAt, missing)
			for sm, km := range missingByMonth {
				if kmByTireMonth[sess.TireID] == nil {
					kmByTireMonth[sess.TireID] = map[string]float64{}
				}
				kmByTireMonth[sess.TireID][sm] += km
				months[sm] = true
			}
		}
	}

	// Last dismount month per tire, to book an unmounted disposed tire's balance if it drove 0 km
	dismounts, err := s.repo.LastTireDismountMonths(ctx, vehicleID, s.timezone)
	if err != nil {
		return nil, err
	}
	for _, d := range dismounts {
		if info, ok := tires[d.TireID]; ok {
			info.lastDismountMonth = d.Month
		}
	}

	sortedMonths := make([]string, 0, len(months))
	for m := range months {
		sortedMonths = append(sortedMonths, m)
	}
	sort.Strings(sortedMonths)

	result := make(map[string]money.Cents)
	for tireID, info := range tires {
		var totalKm float64
		for _, m := range sortedMonths {
			totalKm += kmByTireMonth[tireID][m]
		}

		// For disposed tires that have actually driven, amortize over their actual total km
		// so that their full cost is smoothed across their real service life without end-of-life spikes.
		effectiveLifespan := info.lifespanKm
		if info.disposed && totalKm > 0 {
			effectiveLifespan = totalKm
		}

		var cumKm float64
		var cumAmortized money.Cents
		for _, m := range sortedMonths {
			km := kmByTireMonth[tireID][m]
			if km <= 0 {
				continue
			}
			cumKm += km
			fraction := math.Min(1.0, cumKm/effectiveLifespan)
			newCum := money.Cents(math.Round(float64(info.purchasePrice) * fraction))
			if delta := newCum - cumAmortized; delta > 0 {
				result[m] += delta
				cumAmortized = newCum
			}
		}

		// A tire bought and paid for but never mounted has no wear to spread: it counts when it was bought,
		// until a mount session says where it was driven.
		if info.neverUsed && !info.disposed && info.purchaseMonth != "" {
			result[info.purchaseMonth] += info.purchasePrice
			continue
		}

		// If a tire was disposed with 0 km driven, book purchase price to dismount/disposal month
		if info.disposed && cumAmortized < info.purchasePrice {
			month := info.lastDismountMonth
			if month == "" {
				month = now.Format("2006-01")
			}
			result[month] += info.purchasePrice - cumAmortized
		}
	}
	return result, nil
}
