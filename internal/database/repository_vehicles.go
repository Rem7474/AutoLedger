package database

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/teslacost/teslacost/internal/apierror"
	"github.com/teslacost/teslacost/internal/models"
)

// Vehicles and their shared members (multi-user access roles).

func (r *Repository) CreateVehicle(ctx context.Context, v *models.Vehicle) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to start transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	if v.Powertrain == "" {
		v.Powertrain = models.PowertrainEV
	}
	if v.Currency == "" {
		return apierror.New("currency.required", "Choose a currency")
	}
	if !v.CanLinkTeslaMate() {
		v.TeslaMateCarID = nil
		v.TeslaMateAPIURL = nil
		v.TeslaMateGrafanaURL = nil
		v.TeslaMateURL = nil
	} else if v.TeslaMateCarID == nil && v.TeslaMateAPIURL != nil && strings.TrimSpace(*v.TeslaMateAPIURL) != "" {
		var nextCarID int
		err := tx.QueryRow(ctx, `
			SELECT COALESCE(MAX((s.config->>'car_id')::int), 0) + 1
			FROM vehicle_data_sources s
			JOIN vehicles v ON v.id = s.vehicle_id
			WHERE v.user_id = $1 AND s.provider = 'TESLAMATE'
		`, v.UserID).Scan(&nextCarID)
		if err == nil && nextCarID > 0 {
			v.TeslaMateCarID = &nextCarID
		}
	}
	v.TelemetryMode = v.DerivedTelemetryMode()
	if v.TollDetection == "" {
		v.TollDetection = models.TollDetectionAuto
	}
	// The default driver is a person of the vehicle, created below once the vehicle exists.
	v.DefaultDriverID = nil
	v.DisabledModules = []string{}
	query := `
		INSERT INTO vehicles (
			user_id, name, vin, current_odometer,
			estimated_kwh_100km, estimated_price_per_kwh, currency, powertrain,
			telemetry_mode, make, model,
			default_driver_id, tariff_plan_id, is_home_charger_default, toll_detection
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
		RETURNING id, created_at, updated_at, version;
	`
	err = tx.QueryRow(ctx, query,
		v.UserID, v.Name, v.Vin, v.CurrentOdometer,
		v.EstimatedKwh100km, v.EstimatedPricePerKwh, v.Currency, v.Powertrain,
		v.TelemetryMode, v.Make, v.Model,
		v.DefaultDriverID, v.TariffPlanID, v.IsHomeChargerDefault, v.TollDetection,
	).Scan(&v.ID, &v.CreatedAt, &v.UpdatedAt, &v.Version)
	if err != nil {
		return fmt.Errorf("failed to create vehicle: %w", err)
	}
	if err := saveTeslaMateSource(ctx, tx, v); err != nil {
		return err
	}

	memberQuery := `
		INSERT INTO vehicle_members (vehicle_id, user_id, role)
		VALUES ($1, $2, 'OWNER')
		ON CONFLICT (vehicle_id, user_id) DO NOTHING;
	`
	if _, err := tx.Exec(ctx, memberQuery, v.ID, v.UserID); err != nil {
		return fmt.Errorf("failed to insert vehicle owner member: %w", err)
	}
	ownerPerson, err := ensureMemberPerson(ctx, tx, v.ID, v.UserID)
	if err != nil {
		return fmt.Errorf("failed to create the owner's driver profile: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE vehicles SET default_driver_id = $1 WHERE id = $2`, ownerPerson, v.ID); err != nil {
		return fmt.Errorf("failed to set the default driver: %w", err)
	}
	v.DefaultDriverID = &ownerPerson

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("failed to commit vehicle creation: %w", err)
	}
	v.Role = models.RoleOwner
	return nil
}

func (r *Repository) listVehicles(ctx context.Context, where string, args ...any) ([]models.Vehicle, error) {
	rows, err := r.pool.Query(ctx, `SELECT `+vehicleColumns+` FROM vehicles WHERE `+where+` ORDER BY created_at ASC;`, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to list vehicles: %w", err)
	}
	defer rows.Close()

	var list []models.Vehicle
	for rows.Next() {
		var v models.Vehicle
		if err := scanVehicle(rows, &v); err != nil {
			return nil, err
		}
		v.Role = models.RoleOwner
		list = append(list, v)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return list, r.loadSourcesInto(ctx, list)
}

// loadSourcesInto reads the TeslaMate source of every vehicle of the slice.
func (r *Repository) loadSourcesInto(ctx context.Context, list []models.Vehicle) error {
	ptrs := make([]*models.Vehicle, len(list))
	for i := range list {
		ptrs[i] = &list[i]
	}
	return r.loadTeslaMateSources(ctx, ptrs)
}

func (r *Repository) ListVehiclesByUserID(ctx context.Context, userID string) ([]models.Vehicle, error) {
	if !isValidUUID(userID) {
		return nil, nil
	}
	query := `
		SELECT v.id, v.user_id, v.name, v.vin, v.current_odometer,
		       v.estimated_kwh_100km, v.estimated_price_per_kwh, v.currency, v.powertrain,
		       v.telemetry_mode, v.make, v.model,
		       v.default_driver_id, v.tariff_plan_id, v.is_home_charger_default, v.toll_detection,
		       v.hybrid_electric_share, v.hybrid_fuel_l_100km, v.battery_usable_kwh, v.disabled_modules,
		       v.created_at, v.updated_at, v.version,
		       vm.role
		FROM vehicles v
		JOIN vehicle_members vm ON v.id = vm.vehicle_id AND vm.user_id = $1::uuid
		WHERE vm.user_id = $1::uuid
		ORDER BY v.created_at ASC;
	`
	rows, err := r.pool.Query(ctx, query, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to list vehicles: %w", err)
	}
	defer rows.Close()

	var list []models.Vehicle
	for rows.Next() {
		var v models.Vehicle
		var role string
		if err := rows.Scan(
			&v.ID, &v.UserID, &v.Name, &v.Vin, &v.CurrentOdometer,
			&v.EstimatedKwh100km, &v.EstimatedPricePerKwh, &v.Currency, &v.Powertrain,
			&v.TelemetryMode, &v.Make, &v.Model,
			&v.DefaultDriverID, &v.TariffPlanID, &v.IsHomeChargerDefault, &v.TollDetection,
			&v.HybridElectricShare, &v.HybridFuelL100km, &v.BatteryUsableKwh, &v.DisabledModules,
			&v.CreatedAt, &v.UpdatedAt, &v.Version, &role,
		); err != nil {
			return nil, err
		}
		v.Role = models.VehicleRole(role)
		list = append(list, v)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := r.loadSourcesInto(ctx, list); err != nil {
		return nil, err
	}
	ptrs := make([]*models.Vehicle, len(list))
	for i := range list {
		if err := r.fillTollDetectionActive(ctx, &list[i]); err != nil {
			return nil, err
		}
		ptrs[i] = &list[i]
	}
	if err := r.FillVehicleCapabilities(ctx, ptrs...); err != nil {
		return nil, err
	}
	for i := range list {
		sanitizeVehicleForRole(&list[i])
	}
	return list, nil
}

func (r *Repository) ListAllVehiclesWithTeslaMate(ctx context.Context) ([]models.Vehicle, error) {
	return r.listVehicles(ctx, `id IN (
		SELECT vehicle_id FROM vehicle_data_sources
		WHERE provider = 'TESLAMATE' AND COALESCE(config->>'api_url', '') <> '')`)
}

func (r *Repository) GetVehicleByID(ctx context.Context, id, userID string) (*models.Vehicle, error) {
	if !isValidUUID(id) || !isValidUUID(userID) {
		return nil, ErrNotFound
	}
	var v models.Vehicle
	query := `
		SELECT v.id, v.user_id, v.name, v.vin, v.current_odometer,
		       v.estimated_kwh_100km, v.estimated_price_per_kwh, v.currency, v.powertrain,
		       v.telemetry_mode, v.make, v.model,
		       v.default_driver_id, v.tariff_plan_id, v.is_home_charger_default, v.toll_detection,
		       v.hybrid_electric_share, v.hybrid_fuel_l_100km, v.battery_usable_kwh, v.disabled_modules,
		       v.created_at, v.updated_at, v.version,
		       vm.role
		FROM vehicles v
		JOIN vehicle_members vm ON v.id = vm.vehicle_id AND vm.user_id = $2::uuid
		WHERE v.id = $1::uuid;
	`
	var role string
	err := r.pool.QueryRow(ctx, query, id, userID).Scan(
		&v.ID, &v.UserID, &v.Name, &v.Vin, &v.CurrentOdometer,
		&v.EstimatedKwh100km, &v.EstimatedPricePerKwh, &v.Currency, &v.Powertrain,
		&v.TelemetryMode, &v.Make, &v.Model,
		&v.DefaultDriverID, &v.TariffPlanID, &v.IsHomeChargerDefault, &v.TollDetection,
		&v.HybridElectricShare, &v.HybridFuelL100km, &v.BatteryUsableKwh, &v.DisabledModules,
		&v.CreatedAt, &v.UpdatedAt, &v.Version, &role,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to get vehicle: %w", err)
	}
	v.Role = models.VehicleRole(role)
	if err := r.loadTeslaMateSources(ctx, []*models.Vehicle{&v}); err != nil {
		return nil, err
	}
	if err := r.fillTollDetectionActive(ctx, &v); err != nil {
		return nil, err
	}
	if err := r.FillVehicleCapabilities(ctx, &v); err != nil {
		return nil, err
	}
	sanitizeVehicleForRole(&v)
	return &v, nil
}

// GetVehicleByIDInternal returns vehicle without authentication or role filtering (used by background sync).
func (r *Repository) GetVehicleByIDInternal(ctx context.Context, id string) (*models.Vehicle, error) {
	if !isValidUUID(id) {
		return nil, ErrNotFound
	}
	var v models.Vehicle
	err := scanVehicle(r.pool.QueryRow(ctx, `SELECT `+vehicleColumns+` FROM vehicles WHERE id = $1::uuid;`, id), &v)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to get vehicle: %w", err)
	}
	v.Role = models.RoleOwner
	if err := r.loadTeslaMateSources(ctx, []*models.Vehicle{&v}); err != nil {
		return nil, err
	}
	return &v, nil
}

func (r *Repository) UpdateVehicle(ctx context.Context, v *models.Vehicle) error {
	query := `
		UPDATE vehicles
		SET name = $1, vin = $2, current_odometer = $3,
		    estimated_kwh_100km = $4, estimated_price_per_kwh = $5,
		    powertrain = $6, telemetry_mode = $7, make = $8, model = $9,
		    default_driver_id = $10, tariff_plan_id = $11,
		    is_home_charger_default = $12, toll_detection = $13,
		    updated_at = NOW(), version = version + 1
		WHERE id = $14 AND ($15::bigint IS NULL OR version = $15::bigint)
		RETURNING version;
	`
	v.TelemetryMode = v.DerivedTelemetryMode()
	if v.TollDetection == "" {
		v.TollDetection = models.TollDetectionAuto
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to start transaction: %w", err)
	}
	defer tx.Rollback(ctx)
	err = tx.QueryRow(ctx, query,
		v.Name, v.Vin, v.CurrentOdometer,
		v.EstimatedKwh100km, v.EstimatedPricePerKwh, v.Powertrain,
		v.TelemetryMode, v.Make, v.Model,
		v.DefaultDriverID, v.TariffPlanID, v.IsHomeChargerDefault, v.TollDetection,
		v.ID, v.ExpectedVersion,
	).Scan(&v.Version)
	if errors.Is(err, pgx.ErrNoRows) {
		return staleOrNotFound(ctx, tx, "vehicles", v.ID, v.ID, v.ExpectedVersion)
	}
	if err != nil {
		return fmt.Errorf("failed to update vehicle: %w", err)
	}
	if err := saveTeslaMateSource(ctx, tx, v); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("failed to commit vehicle update: %w", err)
	}
	return nil
}

func (r *Repository) UpdateVehicleEstimatedEnergy(ctx context.Context, vehicleID, userID string, kwh100km, eurPerKwh *float64) error {
	query := `
		UPDATE vehicles
		SET estimated_kwh_100km = $1, estimated_price_per_kwh = $2, updated_at = NOW(), version = version + 1
		WHERE id::text = $3 AND EXISTS (
			SELECT 1 FROM vehicle_members vm WHERE vm.vehicle_id = vehicles.id AND vm.user_id::text = $4 AND vm.role IN ('OWNER', 'EDITOR')
		);
	`
	tag, err := r.pool.Exec(ctx, query, kwh100km, eurPerKwh, vehicleID, userID)
	if err != nil {
		return fmt.Errorf("failed to update estimated energy: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// SetVehicleDisabledModules replaces the optional modules hidden for a vehicle. The vehicle form does not carry them,
// so the version it checks stays as it is. The caller checks the role.
func (r *Repository) SetVehicleDisabledModules(ctx context.Context, vehicleID string, modules []string) error {
	tag, err := r.pool.Exec(ctx, `UPDATE vehicles SET disabled_modules = $1, updated_at = NOW() WHERE id = $2::uuid`, modules, vehicleID)
	if err != nil {
		return fmt.Errorf("failed to update the modules of the vehicle: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *Repository) UpdateVehicleOdometer(ctx context.Context, vehicleID string, odometer float64) error {
	query := `
		UPDATE vehicles
		SET current_odometer = $1, updated_at = NOW()
		WHERE id = $2;
	`
	_, err := r.pool.Exec(ctx, query, odometer, vehicleID)
	return err
}

func (r *Repository) DeleteVehicle(ctx context.Context, id, userID string) error {
	query := `
		DELETE FROM vehicles 
		WHERE id::text = $1 AND EXISTS (
			SELECT 1 FROM vehicle_members vm WHERE vm.vehicle_id = vehicles.id AND vm.user_id::text = $2 AND vm.role = 'OWNER'
		);
	`
	tag, err := r.pool.Exec(ctx, query, id, userID)
	if err != nil {
		return fmt.Errorf("failed to delete vehicle: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// ListVehicleMembers returns all members who have access to the vehicle.
func (r *Repository) ListVehicleMembers(ctx context.Context, vehicleID string) ([]models.VehicleMember, error) {
	query := `
		SELECT vm.vehicle_id, vm.user_id, vm.role, u.email, u.display_name, vm.created_at, vm.updated_at
		FROM vehicle_members vm
		JOIN users u ON vm.user_id = u.id
		WHERE vm.vehicle_id::text = $1
		ORDER BY 
			CASE vm.role WHEN 'OWNER' THEN 1 WHEN 'EDITOR' THEN 2 ELSE 3 END,
			vm.created_at ASC;
	`
	rows, err := r.pool.Query(ctx, query, vehicleID)
	if err != nil {
		return nil, fmt.Errorf("failed to list vehicle members: %w", err)
	}
	defer rows.Close()

	var members []models.VehicleMember
	for rows.Next() {
		var m models.VehicleMember
		var role string
		if err := rows.Scan(&m.VehicleID, &m.UserID, &role, &m.UserEmail, &m.DisplayName, &m.CreatedAt, &m.UpdatedAt); err != nil {
			return nil, err
		}
		m.Role = models.VehicleRole(role)
		members = append(members, m)
	}
	return members, rows.Err()
}

// AddVehicleMember associates an existing user to a vehicle by email with a specified role.
func (r *Repository) AddVehicleMember(ctx context.Context, vehicleID, userEmail string, role models.VehicleRole, personID *string) (*models.VehicleMember, error) {
	if !role.IsValid() {
		return nil, apierror.Newf("member.invalid_role", "Invalid role: %s", role)
	}
	var targetUser models.User
	err := r.pool.QueryRow(ctx, `SELECT id, email, display_name FROM users WHERE LOWER(email) = LOWER($1);`, userEmail).
		Scan(&targetUser.ID, &targetUser.Email, &targetUser.DisplayName)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to find user by email: %w", err)
	}

	query := `
		INSERT INTO vehicle_members (vehicle_id, user_id, role)
		VALUES ($1, $2, $3)
		RETURNING created_at, updated_at;
	`
	var createdAt, updatedAt time.Time
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	err = tx.QueryRow(ctx, query, vehicleID, targetUser.ID, string(role)).Scan(&createdAt, &updatedAt)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") || strings.Contains(err.Error(), "vehicle_members_pkey") {
			return nil, apierror.New("member.already_member", "This user already has access to this vehicle")
		}
		return nil, fmt.Errorf("failed to add vehicle member: %w", err)
	}
	if personID != nil && *personID != "" {
		if err := attachAccountToPerson(ctx, tx, vehicleID, *personID, targetUser.ID); err != nil {
			return nil, err
		}
	} else if _, err := ensureMemberPerson(ctx, tx, vehicleID, targetUser.ID); err != nil {
		return nil, fmt.Errorf("failed to create the member's driver profile: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	return &models.VehicleMember{
		VehicleID:   vehicleID,
		UserID:      targetUser.ID,
		Role:        role,
		UserEmail:   targetUser.Email,
		DisplayName: targetUser.DisplayName,
		CreatedAt:   createdAt,
		UpdatedAt:   updatedAt,
	}, nil
}

// UpdateVehicleMemberRole updates the role of a vehicle member, preventing demotion of the last owner.
func (r *Repository) UpdateVehicleMemberRole(ctx context.Context, vehicleID, targetUserID string, newRole models.VehicleRole) error {
	if !newRole.IsValid() {
		return apierror.Newf("member.invalid_role", "Invalid role: %s", newRole)
	}

	var currentRole string
	err := r.pool.QueryRow(ctx, `SELECT role FROM vehicle_members WHERE vehicle_id::text = $1 AND user_id::text = $2;`, vehicleID, targetUserID).Scan(&currentRole)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}

	if models.VehicleRole(currentRole) == models.RoleOwner && newRole != models.RoleOwner {
		var ownerCount int
		if err := r.pool.QueryRow(ctx, `SELECT COUNT(*) FROM vehicle_members WHERE vehicle_id::text = $1 AND role = 'OWNER';`, vehicleID).Scan(&ownerCount); err != nil {
			return err
		}
		if ownerCount <= 1 {
			return apierror.New("member.last_owner_demote", "The only owner of the vehicle cannot be demoted")
		}
	}

	query := `
		UPDATE vehicle_members
		SET role = $1, updated_at = NOW()
		WHERE vehicle_id::text = $2 AND user_id::text = $3;
	`
	tag, err := r.pool.Exec(ctx, query, string(newRole), vehicleID, targetUserID)
	if err != nil {
		return fmt.Errorf("failed to update vehicle member role: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// RemoveVehicleMember removes a member's access to a vehicle, preventing removal of the last owner.
func (r *Repository) RemoveVehicleMember(ctx context.Context, vehicleID, targetUserID string) error {
	var currentRole string
	err := r.pool.QueryRow(ctx, `SELECT role FROM vehicle_members WHERE vehicle_id::text = $1 AND user_id::text = $2;`, vehicleID, targetUserID).Scan(&currentRole)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}

	if models.VehicleRole(currentRole) == models.RoleOwner {
		var ownerCount int
		if err := r.pool.QueryRow(ctx, `SELECT COUNT(*) FROM vehicle_members WHERE vehicle_id::text = $1 AND role = 'OWNER';`, vehicleID).Scan(&ownerCount); err != nil {
			return err
		}
		if ownerCount <= 1 {
			return apierror.New("member.last_owner_remove", "The only owner of the vehicle cannot be removed")
		}
	}

	// The person (and the history attached to it) stays, without an account.
	if _, err := r.pool.Exec(ctx, `UPDATE vehicle_people SET user_id = NULL, updated_at = NOW() WHERE vehicle_id::text = $1 AND user_id::text = $2;`, vehicleID, targetUserID); err != nil {
		return err
	}
	tag, err := r.pool.Exec(ctx, `DELETE FROM vehicle_members WHERE vehicle_id::text = $1 AND user_id::text = $2;`, vehicleID, targetUserID)
	if err != nil {
		return fmt.Errorf("failed to remove vehicle member: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// GetVehicleMemberRole returns the role of a user on a vehicle.
func (r *Repository) GetVehicleMemberRole(ctx context.Context, vehicleID, userID string) (models.VehicleRole, error) {
	var role string
	query := `
		SELECT vm.role
		FROM vehicles v
		JOIN vehicle_members vm ON v.id = vm.vehicle_id AND vm.user_id::text = $2
		WHERE v.id::text = $1;
	`
	err := r.pool.QueryRow(ctx, query, vehicleID, userID).Scan(&role)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrNotFound
		}
		return "", err
	}
	return models.VehicleRole(role), nil
}

// ============================================================================
// Drives & Trip Groups
// ============================================================================

// tollDetectionActiveSQL tells whether the toll detection and the qualification of the motorway drives apply to a
// vehicle. 'on' and 'off' are explicit. 'auto' follows the evidence of driving in France: a GPS detection that found a
// toll station, an automatic toll expense, a drive whose address names France, or the French interface of the owner
// (the stored addresses carry no country when they were entered by hand, and the detection only runs once shown).
const tollDetectionActiveSQL = `
	SELECT v.toll_detection = 'on' OR (v.toll_detection = 'auto' AND (
	       u.language = 'fr'
	    OR EXISTS (SELECT 1 FROM toll_detections td WHERE td.vehicle_id = v.id
	               AND CASE WHEN jsonb_typeof(td.segments) = 'array' THEN jsonb_array_length(td.segments) ELSE 0 END > 0)
	    OR EXISTS (SELECT 1 FROM drive_expenses de WHERE de.vehicle_id = v.id AND de.source = 'AUTO_TOLL')
	    OR EXISTS (SELECT 1 FROM drives d WHERE d.vehicle_id = v.id
	               AND (d.start_address ILIKE '%france%' OR d.end_address ILIKE '%france%'))))
	FROM vehicles v JOIN users u ON u.id = v.user_id
	WHERE v.id::text = $1`

// TollDetectionActive reports whether the toll detection applies to a vehicle (see tollDetectionActiveSQL).
func (r *Repository) TollDetectionActive(ctx context.Context, vehicleID string) (bool, error) {
	var active bool
	if err := r.pool.QueryRow(ctx, tollDetectionActiveSQL, vehicleID).Scan(&active); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, ErrNotFound
		}
		return false, fmt.Errorf("failed to resolve toll detection: %w", err)
	}
	return active, nil
}

func (r *Repository) fillTollDetectionActive(ctx context.Context, v *models.Vehicle) error {
	active, err := r.TollDetectionActive(ctx, v.ID)
	if err != nil {
		return err
	}
	v.TollDetectionActive = active
	return nil
}

// HybridSettings is what an owner accepted for a plug-in hybrid: nil clears a value.
type HybridSettings struct {
	ElectricShare *float64
	FuelL100km    *float64
	BatteryKwh    *float64
}

// SetHybridSettings stores the accepted electric share, the fuel consumption on the fuel part and the optional
// battery capacity of a vehicle. The vehicle version is not advanced: they are not part of the vehicle form.
func (r *Repository) SetHybridSettings(ctx context.Context, vehicleID string, s HybridSettings) error {
	tag, err := r.pool.Exec(ctx, `
		UPDATE vehicles
		SET hybrid_electric_share = $1, hybrid_fuel_l_100km = $2, battery_usable_kwh = $3, updated_at = NOW()
		WHERE id::text = $4;`, s.ElectricShare, s.FuelL100km, s.BatteryKwh, vehicleID)
	if err != nil {
		return fmt.Errorf("failed to save hybrid settings: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
