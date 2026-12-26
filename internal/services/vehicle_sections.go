package services

import (
	"context"
	"errors"

	"github.com/teslacost/teslacost/internal/apierror"
	"github.com/teslacost/teslacost/internal/models"
	"github.com/teslacost/teslacost/internal/money"
)

// The sections that the Home dashboard and the vehicle sheet both show.

// tireLister reads the tires of a vehicle.
type tireLister interface {
	ListTires(ctx context.Context, vehicleID string) ([]models.Tire, error)
}

// batteryHealthPercent is the measured battery health of a vehicle, nil when there is no measurement.
func batteryHealthPercent(ctx context.Context, residual sheetResidualReader, vehicleID string) (*float64, error) {
	health, err := residual.BatteryHealth(ctx, vehicleID)
	if err != nil || health == nil || health.HealthPercent == nil {
		return nil, err
	}
	pct := *health.HealthPercent
	return &pct, nil
}

// estimatedResaleValue is today's resale value of a vehicle, nil when the records do not allow an estimate, which is
// an ordinary case and not a failure.
func estimatedResaleValue(ctx context.Context, residual sheetResidualReader, v *models.Vehicle) (*money.Cents, error) {
	res, err := residual.Residual(ctx, v, ResidualOptions{KmShare: 0.5, HealthWeight: 1})
	var missing *apierror.Error
	if errors.As(err, &missing) {
		return nil, nil
	}
	if err != nil || res == nil {
		return nil, err
	}
	value := res.CurrentValue
	return &value, nil
}

// mountedTireWear is the wear of the tires on the four wheels; a tire whose wear cannot be computed is left out.
func mountedTireWear(ctx context.Context, repo tireLister, wear sheetTireWearReader, v *models.Vehicle) ([]TireWearStats, error) {
	tires, err := repo.ListTires(ctx, v.ID)
	if err != nil {
		return nil, err
	}
	out := make([]TireWearStats, 0, 4)
	for i := range tires {
		switch tires[i].CurrentPosition {
		case models.TirePosFL, models.TirePosFR, models.TirePosRL, models.TirePosRR:
			stats, err := wear.CalculateTireWear(ctx, &tires[i], v.CurrentOdometer)
			if err == nil && stats != nil {
				out = append(out, *stats)
			}
		}
	}
	return out, nil
}
