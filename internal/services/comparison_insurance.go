package services

import (
	"context"
	"fmt"
	"time"

	"github.com/teslacost/teslacost/internal/money"
)

// annualInsurance projects current premiums by their billing or coverage period, never by mileage.
// Multiple current premiums are additive. An obsolete recurring policy must have its end date set.
// Payments without a known period use a trailing 12-month cash total, explicitly marked as an estimate.
func (s *ComparisonService) annualInsurance(ctx context.Context, vehicleID string, at time.Time) (money.Cents, bool, error) {
	annual, estimated, err := s.tco.repo.AnnualInsurance(ctx, vehicleID, at)
	if err != nil {
		return 0, false, fmt.Errorf("comparison insurance: %w", err)
	}
	return annual, estimated, nil
}
