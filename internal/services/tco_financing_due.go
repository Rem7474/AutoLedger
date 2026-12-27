package services

import (
	"context"
	"time"

	"github.com/teslacost/teslacost/internal/money"
)

// financingDueLaterThisMonth sums the financing payments of the current month that are scheduled after today:
// the cost_ledger view only holds payments whose date has passed, so the month in progress would otherwise
// miss an instalment due on a later day.
func (s *TCOService) financingDueLaterThisMonth(ctx context.Context, vehicleID string, now time.Time) (string, money.Cents, error) {
	due, err := s.repo.FinancingDueLaterInMonth(ctx, vehicleID, time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC))
	return due.Month, due.Amount, err
}
