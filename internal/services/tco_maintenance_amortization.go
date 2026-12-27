package services

import (
	"context"
	"math"
	"sort"
	"time"

	"github.com/teslacost/teslacost/internal/money"
)

// computeMonthlyMaintenanceAmortization computes month-by-month amortized maintenance costs.
// For expenses with amortization_mode != 'NONE':
//   - DISTANCE: amortized by km driven up to coverage_km (default 50,000 km)
//   - DURATION: amortized evenly across coverage_months (default 24 months)
//   - HYBRID: amortized at the faster of the two paces (au premier des deux termes échu)
//   - Closes: if a subsequent expense has closes_maintenance_id pointing to this expense,
//     amortization for this expense ceases starting at that closing month.
//
// For expenses with amortization_mode == 'NONE', the full amount is recognized in the expense month.
func (s *TCOService) computeMonthlyMaintenanceAmortization(ctx context.Context, vehicleID string, monthlyDistances map[string]float64, now time.Time) (map[string]money.Cents, error) {
	coverages, err := s.repo.ListMaintenanceCoverages(ctx, vehicleID, s.timezone)
	if err != nil {
		return nil, err
	}
	items := make([]*MaintenanceAmortItem, 0, len(coverages))
	for _, c := range coverages {
		item := MaintenanceAmortItem{
			ID: c.ID, Date: c.Date, Month: c.Month, AmountEur: c.Amount, Mode: c.Mode,
			CoverageKm: c.CoverageKm, CoverageMonths: c.CoverageMonths, ClosesMaintenanceID: c.ClosesMaintenanceID,
		}
		if item.CoverageKm <= 0 {
			item.CoverageKm = 50000
		}
		if item.CoverageMonths <= 0 {
			item.CoverageMonths = 24
		}
		items = append(items, &item)
	}

	return calculateMaintenanceAmortization(items, monthlyDistances, now.Format("2006-01")), nil
}

// MaintenanceAmortItem represents an expense line input for maintenance amortization.
type MaintenanceAmortItem struct {
	ID                  string
	Date                time.Time
	Month               string
	AmountEur           money.Cents
	Mode                string
	CoverageKm          float64
	CoverageMonths      int
	ClosesMaintenanceID *string
}

// calculateMaintenanceAmortization prorates maintenance expenses across months without modifying past history.
func calculateMaintenanceAmortization(items []*MaintenanceAmortItem, monthlyDistances map[string]float64, nowMonth string) map[string]money.Cents {
	if len(items) == 0 {
		return nil
	}

	// Map of which expense is closed by which other expense and at which month
	closedAtMonth := make(map[string]string)
	for _, item := range items {
		if item.ClosesMaintenanceID != nil && *item.ClosesMaintenanceID != "" {
			closedAtMonth[*item.ClosesMaintenanceID] = item.Month
		}
	}

	// Collect and sort all relevant months
	allMonthsMap := make(map[string]bool)
	for m := range monthlyDistances {
		allMonthsMap[m] = true
	}
	for _, item := range items {
		allMonthsMap[item.Month] = true
	}
	if nowMonth != "" {
		allMonthsMap[nowMonth] = true
	}

	sortedMonths := make([]string, 0, len(allMonthsMap))
	for m := range allMonthsMap {
		sortedMonths = append(sortedMonths, m)
	}
	sort.Strings(sortedMonths)
	// Time-based coverage continues during months with no recorded mileage or expense.
	if len(sortedMonths) > 0 {
		first, firstErr := time.Parse("2006-01", sortedMonths[0])
		last, lastErr := time.Parse("2006-01", sortedMonths[len(sortedMonths)-1])
		if firstErr == nil && lastErr == nil {
			sortedMonths = nil
			for month := first; !month.After(last); month = month.AddDate(0, 1, 0) {
				sortedMonths = append(sortedMonths, month.Format("2006-01"))
			}
		}
	}

	result := make(map[string]money.Cents)

	for _, item := range items {
		if item.Mode == "NONE" || item.Mode == "" {
			result[item.Month] += item.AmountEur
			continue
		}

		cutoffMonth := closedAtMonth[item.ID]
		var cumAmortized money.Cents
		var cumKm float64
		startMonthIdx := -1

		for idx, m := range sortedMonths {
			if m < item.Month {
				continue
			}
			if cutoffMonth != "" && m >= cutoffMonth {
				break
			}
			if cumAmortized >= item.AmountEur {
				break
			}

			if startMonthIdx == -1 {
				startMonthIdx = idx
			}
			monthElapsed := idx - startMonthIdx

			kmInMonth := monthlyDistances[m]
			cumKm += kmInMonth

			var monthShare money.Cents
			switch item.Mode {
			case "DISTANCE":
				covKm := item.CoverageKm
				if covKm <= 0 {
					covKm = 50000
				}
				rate := float64(item.AmountEur) / covKm
				targetCum := money.Cents(math.Round(math.Min(cumKm, covKm) * rate))
				if targetCum > item.AmountEur {
					targetCum = item.AmountEur
				}
				if delta := targetCum - cumAmortized; delta > 0 {
					monthShare = delta
				}
			case "DURATION":
				monthsCount := item.CoverageMonths
				if monthsCount <= 0 {
					monthsCount = 24
				}
				if monthElapsed < monthsCount {
					if monthElapsed == monthsCount-1 {
						monthShare = item.AmountEur - cumAmortized
					} else {
						monthShare = money.Cents(math.Round(float64(item.AmountEur) / float64(monthsCount)))
					}
				}
			case "HYBRID":
				covKm := item.CoverageKm
				if covKm <= 0 {
					covKm = 50000
				}
				monthsCount := item.CoverageMonths
				if monthsCount <= 0 {
					monthsCount = 24
				}
				fracDist := math.Min(1.0, cumKm/covKm)
				fracTime := math.Min(1.0, float64(monthElapsed+1)/float64(monthsCount))
				fraction := math.Max(fracDist, fracTime)
				targetCum := money.Cents(math.Round(float64(item.AmountEur) * fraction))
				if targetCum > item.AmountEur {
					targetCum = item.AmountEur
				}
				if delta := targetCum - cumAmortized; delta > 0 {
					monthShare = delta
				}
			}

			if monthShare > 0 {
				if cumAmortized+monthShare > item.AmountEur {
					monthShare = item.AmountEur - cumAmortized
				}
				result[m] += monthShare
				cumAmortized += monthShare
			}
		}
	}

	return result
}
