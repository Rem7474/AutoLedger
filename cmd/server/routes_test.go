package main

import (
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"sort"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/go-chi/chi/v5"

	"github.com/teslacost/teslacost/internal/auth"
	"github.com/teslacost/teslacost/internal/config"
	"github.com/teslacost/teslacost/internal/handlers"
)

const testJWTSecret = "route-table-test-secret-0123456789abcdef"

// fakeTokenValidator accepts any API token, with the scope it names (ingest when empty).
type fakeTokenValidator struct{ scope string }

func (f fakeTokenValidator) ValidateAPIToken(_ context.Context, _ string) (string, string, string, error) {
	scope := f.scope
	if scope == "" {
		scope = auth.ScopeIngest
	}
	return "user-1", "user@example.com", scope, nil
}

var routeParam = regexp.MustCompile(`\{[^}]+\}`)

// The messages the authentication middleware answers with; any other response came from the route's handler.
const (
	noCredentialsMessage = "missing Authorization header"
	sessionOnlyMessage   = "only accepted on integration endpoints"
	badSessionMessage    = "Invalid or expired token"
)

func newRouteTable(t *testing.T) chi.Router { return newRouteTableFor(t, "") }

// newRouteTableFor builds the route table with API tokens that carry the given scope.
func newRouteTableFor(t *testing.T, scope string) chi.Router {
	t.Helper()
	r := chi.NewRouter()
	passThrough := func(next http.Handler) http.Handler { return next }
	registerSystemRoutes(r, nil)
	registerAPIRoutes(r, testJWTSecret, fakeTokenValidator{scope: scope}, fakeSessionChecker{}, passThrough, &apiHandlers{
		oauth: handlers.NewOAuthHandler(nil, "http://localhost"),
		mcp:   handlers.NewMCPHandler(nil, fakeTokenValidator{scope: scope}, "http://localhost", "test"),
	})
	return r
}

func probe(r chi.Router, method, pattern, bearer string) string {
	path := routeParam.ReplaceAllString(pattern, "1")
	req := httptest.NewRequest(method, path, nil)
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	func() {
		defer func() { _ = recover() }() // the handlers are nil: reaching one panics, which is what "let through" means here
		r.ServeHTTP(rec, req)
	}()
	return rec.Body.String()
}

// TestRouteTableAuthTiers pins which routes are public, which an API token opens and which need a session, so
// that a route moved into the wrong group fails here instead of widening access.
func TestRouteTableAuthTiers(t *testing.T) {
	r := newRouteTable(t)

	session, err := auth.GenerateSessionAccessToken("user-1", "user@example.com", "session-1", testJWTSecret, 5)
	if err != nil {
		t.Fatal(err)
	}
	apiToken := auth.TokenPrefix + "route-table-test"

	var public, integration, sessionOnly []string
	err = chi.Walk(r, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		label := method + " " + route
		if strings.HasSuffix(route, "/*") {
			return nil
		}
		switch {
		case !strings.Contains(probe(r, method, route, ""), noCredentialsMessage):
			public = append(public, label)
		case !strings.Contains(probe(r, method, route, apiToken), sessionOnlyMessage):
			integration = append(integration, label)
			assertSessionOpens(t, r, method, route, session)
		default:
			sessionOnly = append(sessionOnly, label)
			assertSessionOpens(t, r, method, route, session)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	wantPublic := []string{
		"GET /api/auth/config",
		"GET /api/auth/oidc/callback",
		"GET /api/auth/oidc/login",
		"GET /api/health",
		"GET /api/version",
		"GET /healthz",
		"GET /.well-known/oauth-authorization-server",
		"GET /.well-known/oauth-authorization-server/mcp",
		"GET /.well-known/oauth-protected-resource",
		"GET /.well-known/oauth-protected-resource/mcp",
		"POST /api/auth/login",
		"POST /api/auth/logout",
		"POST /api/auth/refresh",
		"POST /api/auth/register",
		"POST /mcp", // checks its own bearer token (read scope) so that a refusal carries the WWW-Authenticate header
		"GET /mcp",
		"HEAD /mcp",
		"DELETE /mcp",
		"POST /oauth/register",
		"POST /oauth/revoke",
		"POST /oauth/token",
	}
	wantIntegration := []string{
		"GET /api/integrations/homeassistant/vehicles",
		"GET /api/integrations/homeassistant/vehicles/{vehicleId}",
		"GET /api/integrations/homeassistant/vehicles/{vehicleId}/metrics",
		"POST /api/integrations/homeassistant/event",
		"GET /api/integrations/v1/whoami",
		"GET /api/integrations/v1/reminders",
		"GET /api/integrations/v1/summary",
		"GET /api/integrations/v1/vehicles",
		"GET /api/integrations/v1/vehicles/{vehicleId}",
		"GET /api/integrations/v1/vehicles/{vehicleId}/costs",
		"GET /api/integrations/v1/vehicles/{vehicleId}/data-gaps",
		"GET /api/integrations/v1/vehicles/{vehicleId}/trips",
		"GET /api/integrations/v1/vehicles/{vehicleId}/monthly-costs",
		"GET /api/integrations/v1/vehicles/{vehicleId}/month-breakdown",
		"GET /api/integrations/v1/vehicles/{vehicleId}/reminders",
		"GET /api/integrations/v1/vehicles/{vehicleId}/ownership",
		"GET /api/integrations/v1/vehicles/{vehicleId}/energy-efficiency",
		"GET /api/integrations/v1/vehicles/{vehicleId}/expenses",
		"GET /api/integrations/v1/vehicles/{vehicleId}/tags",
		"GET /api/integrations/v1/vehicles/{vehicleId}/drive-summary",
		"GET /api/integrations/v1/vehicles/{vehicleId}/mileage-report",
		"GET /api/integrations/v1/vehicles/{vehicleId}/carpool",
		"GET /api/integrations/v1/vehicles/{vehicleId}/charging-places",
		"GET /api/integrations/v1/vehicles/{vehicleId}/trip-groups",
		"GET /api/integrations/v1/vehicles/{vehicleId}/tires",
		"GET /api/integrations/v1/vehicles/{vehicleId}/odometer",
		"GET /api/integrations/v1/vehicles/{vehicleId}/data-sources",
		"GET /api/integrations/v1/comparisons",
		"GET /api/integrations/v1/fleet",
		"GET /api/integrations/v1/tariff-plans",
		"GET /api/integrations/v1/tariff-plans/current",
		"GET /api/integrations/v1/charge-estimate",
	}
	assertSameRoutes(t, "public", public, wantPublic)
	assertSameRoutes(t, "API token", integration, wantIntegration)

	if len(sessionOnly) < 150 {
		t.Errorf("only %d session routes found, the route table lost routes", len(sessionOnly))
	}
	for _, label := range sessionOnly {
		if strings.Contains(label, "/api/integrations/") {
			t.Errorf("%s needs a session although it is an integration route", label)
		}
	}
}

// TestReadTokenCannotPushEvents pins the scope of each integration route: a read token reads the Home Assistant
// views and the read API and is refused on the route that writes, an ingest token keeps the push and the Home
// Assistant views but is refused on the read API.
func TestReadTokenCannotPushEvents(t *testing.T) {
	apiToken := auth.TokenPrefix + "route-table-test"
	const scopeRefusal = "does not have the scope"
	const push = "/api/integrations/homeassistant/event"
	const read = "/api/integrations/homeassistant/vehicles"
	const readAPI = "/api/integrations/v1/vehicles"

	readOnly := newRouteTableFor(t, auth.ScopeRead)
	if body := probe(readOnly, http.MethodPost, push, apiToken); !strings.Contains(body, scopeRefusal) {
		t.Errorf("a read token must be refused on %s, got %q", push, body)
	}
	if body := probe(readOnly, http.MethodGet, read, apiToken); strings.Contains(body, scopeRefusal) {
		t.Errorf("a read token must reach %s, got %q", read, body)
	}

	if body := probe(readOnly, http.MethodGet, readAPI, apiToken); strings.Contains(body, scopeRefusal) {
		t.Errorf("a read token must reach %s, got %q", readAPI, body)
	}

	ingest := newRouteTableFor(t, auth.ScopeIngest)
	if body := probe(ingest, http.MethodGet, readAPI, apiToken); !strings.Contains(body, scopeRefusal) {
		t.Errorf("an ingest token must be refused on %s, got %q", readAPI, body)
	}
	for _, route := range []struct{ method, path string }{{http.MethodPost, push}, {http.MethodGet, read}} {
		if body := probe(ingest, route.method, route.path, apiToken); strings.Contains(body, scopeRefusal) {
			t.Errorf("an ingest token must reach %s %s, got %q", route.method, route.path, body)
		}
	}
}

// TestHomeAssistantTokenWorksBothWays: the homeassistant scope pushes events and reads the Home Assistant views and
// the read API, which is what lets one grant serve both directions of the integration.
func TestHomeAssistantTokenWorksBothWays(t *testing.T) {
	apiToken := auth.TokenPrefix + "route-table-test"
	const scopeRefusal = "does not have the scope"
	r := newRouteTableFor(t, auth.ScopeHomeAssistant)
	for _, route := range []struct{ method, path string }{
		{http.MethodPost, "/api/integrations/homeassistant/event"},
		{http.MethodGet, "/api/integrations/homeassistant/vehicles"},
		{http.MethodGet, "/api/integrations/v1/vehicles"},
		{http.MethodGet, "/api/integrations/v1/fleet"},
	} {
		if body := probe(r, route.method, route.path, apiToken); strings.Contains(body, scopeRefusal) {
			t.Errorf("a homeassistant token must reach %s %s, got %q", route.method, route.path, body)
		}
	}
}

// TestEveryIntegrationRouteChecksTheTokenScope fails for an integration route that forgot RequireTokenScope: a token
// whose scope the route does not list must be refused on every one of them.
func TestEveryIntegrationRouteChecksTheTokenScope(t *testing.T) {
	r := newRouteTableFor(t, "no-such-scope")
	apiToken := auth.TokenPrefix + "route-table-test"
	var checked int
	err := chi.Walk(r, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if !strings.HasPrefix(route, "/api/integrations/") {
			return nil
		}
		checked++
		if body := probe(r, method, route, apiToken); !strings.Contains(body, "does not have the scope") {
			t.Errorf("%s %s accepts a token of any scope, wrap it in RequireTokenScope", method, route)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if checked == 0 {
		t.Fatal("no integration route found")
	}
}

func assertSessionOpens(t *testing.T, r chi.Router, method, route, session string) {
	t.Helper()
	body := probe(r, method, route, session)
	if strings.Contains(body, noCredentialsMessage) || strings.Contains(body, badSessionMessage) {
		t.Errorf("%s %s: a session must open the route, got %s", method, route, body)
	}
}

func assertSameRoutes(t *testing.T, tier string, got, want []string) {
	t.Helper()
	sort.Strings(got)
	sort.Strings(want)
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("%s routes differ\n got: %v\nwant: %v", tier, got, want)
	}
}

// endedSessionChecker answers that every session was revoked.
type endedSessionChecker struct{}

func (endedSessionChecker) IsSessionActive(context.Context, string, string) (bool, error) {
	return false, nil
}

// TestEveryRouteRefusesARevokedSession fails for a route that honours an access token whose session was ended: every
// route a session opens, on the session tier and on the integration tier, answers 401 to it, while the integration
// routes keep accepting an API token, which is not bound to a session.
func TestEveryRouteRefusesARevokedSession(t *testing.T) {
	r := chi.NewRouter()
	passThrough := func(next http.Handler) http.Handler { return next }
	registerAPIRoutes(r, testJWTSecret, fakeTokenValidator{}, endedSessionChecker{}, passThrough, &apiHandlers{
		oauth: handlers.NewOAuthHandler(nil, "http://localhost"),
		mcp:   handlers.NewMCPHandler(nil, fakeTokenValidator{}, "http://localhost", "test"),
	})
	session, err := auth.GenerateSessionAccessToken("user-1", "user@example.com", "session-1", testJWTSecret, 5)
	if err != nil {
		t.Fatal(err)
	}
	apiToken := auth.TokenPrefix + "route-table-test"

	var refused, tokenRoutes int
	err = chi.Walk(r, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if strings.HasSuffix(route, "/*") || !strings.Contains(probe(r, method, route, ""), noCredentialsMessage) {
			return nil // a public route
		}
		refused++
		if body := probe(r, method, route, session); !strings.Contains(body, "Session is no longer active") {
			t.Errorf("%s %s honours the access token of a revoked session: %q", method, route, body)
		}
		if strings.HasPrefix(route, "/api/integrations/") {
			tokenRoutes++
			if body := probe(r, method, route, apiToken); strings.Contains(body, "Session is no longer active") {
				t.Errorf("%s %s asks an API token for a session: %q", method, route, body)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if refused < 150 || tokenRoutes == 0 {
		t.Fatalf("only %d routes checked (%d with an API token), the route table lost routes", refused, tokenRoutes)
	}
}

// fakeSessionChecker lets every session through: these tests are about which routes need which credential.
type fakeSessionChecker struct{}

func (fakeSessionChecker) IsSessionActive(context.Context, string, string) (bool, error) {
	return true, nil
}

// TestMCPEndpointNeverFallsThroughToTheWebApp pins what a client sees when it probes the endpoint with a method the
// stateless server does not use: the authorization challenge without a token, a 405 with one, and never the
// single-page app's HTML, from which it cannot tell how the server wants to be authorized.
func TestMCPEndpointNeverFallsThroughToTheWebApp(t *testing.T) {
	r := newRouteTableFor(t, auth.ScopeRead)
	registerSPA(r)

	for _, method := range []string{http.MethodPost, http.MethodGet, http.MethodHead, http.MethodDelete} {
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(method, "/mcp", nil))
		if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Header().Get("WWW-Authenticate"), "/.well-known/oauth-protected-resource/mcp") {
			t.Errorf("%s /mcp without a token: status %d, challenge %q", method, rec.Code, rec.Header().Get("WWW-Authenticate"))
		}
	}
	for _, method := range []string{http.MethodGet, http.MethodDelete} {
		req := httptest.NewRequest(method, "/mcp", nil)
		req.Header.Set("Authorization", "Bearer "+auth.TokenPrefix+"route-table-test")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusMethodNotAllowed || strings.Contains(rec.Body.String(), "<html") {
			t.Errorf("%s /mcp with a token: status %d, want 405 from the endpoint", method, rec.Code)
		}
	}
}

func TestUnknownDiscoveryDocumentIsNotTheWebApp(t *testing.T) {
	r := newRouteTable(t)
	registerSPA(r)
	for _, path := range []string{"/.well-known/openid-configuration", "/.well-known/anything-else"} {
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusNotFound || strings.Contains(rec.Body.String(), "<html") {
			t.Errorf("%s: status %d, want a plain 404", path, rec.Code)
		}
	}
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/.well-known/oauth-authorization-server", nil))
	if rec.Code != http.StatusOK {
		t.Errorf("the OAuth metadata must still be served: status %d", rec.Code)
	}
}

// TestMCPEndpointAnswersABrowserClientsProbe covers a client that runs in a browser (the sign-in of a web connector):
// its requests carry an Origin header, and it must still get the 401 challenge and a CORS grant, not a 403 from the
// origin check, while the application's own routes keep refusing a foreign origin.
func TestMCPEndpointAnswersABrowserClientsProbe(t *testing.T) {
	cfg := &config.Config{AppBaseURL: "https://ledger.example", MCPEnabled: true}
	r := newRouter(cfg, nil)
	registerAPIRoutes(r, testJWTSecret, fakeTokenValidator{scope: auth.ScopeRead}, fakeSessionChecker{}, func(next http.Handler) http.Handler { return next },
		&apiHandlers{oauth: handlers.NewOAuthHandler(nil, cfg.AppBaseURL), mcp: handlers.NewMCPHandler(nil, fakeTokenValidator{scope: auth.ScopeRead}, cfg.AppBaseURL, "test")})

	send := func(method, path string, headers map[string]string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "https://ledger.example"+path, nil)
		req.Header.Set("Origin", "https://claude.ai")
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}

	rec := send(http.MethodPost, "/mcp", nil)
	if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Header().Get("WWW-Authenticate"), "resource_metadata=") ||
		rec.Header().Get("Access-Control-Allow-Origin") != "*" || !strings.Contains(rec.Header().Get("Access-Control-Expose-Headers"), "WWW-Authenticate") ||
		rec.Header().Get("Access-Control-Allow-Credentials") != "" {
		t.Errorf("POST /mcp from another origin (a wildcard grant never comes with credentials): status %d, headers %v", rec.Code, rec.Header())
	}
	if rec := send(http.MethodOptions, "/mcp", map[string]string{"Access-Control-Request-Method": "POST"}); rec.Code != http.StatusNoContent || rec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Errorf("preflight on /mcp: status %d, headers %v", rec.Code, rec.Header())
	}
	if rec := send(http.MethodGet, "/.well-known/oauth-authorization-server", nil); rec.Code != http.StatusOK || rec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Errorf("the authorization server metadata must be readable from a page: status %d, headers %v", rec.Code, rec.Header())
	}
	if rec := send(http.MethodPost, "/api/auth/login", nil); rec.Code != http.StatusForbidden {
		t.Errorf("the application's own routes still refuse a foreign origin: status %d", rec.Code)
	}
}

// updateRoutesVersioned are the routes that replace an item and refuse a save made from an out-of-date read: the body
// carries expected_version and the repository guards the UPDATE with the version column. A new PUT or PATCH goes here, in
// updateRoutesPending (to do) or in updateRoutesExempt (with its reason), so that the question is asked for each one.
var updateRoutesVersioned = []string{
	"PUT /api/comparison-scenarios/{scenarioId}",
	"PUT /api/tariffs/plans/{id}",
	"PUT /api/vehicles/{id}",
	"PUT /api/vehicles/{id}/ownership",
	"PUT /api/vehicles/{vehicleId}/carpools/{id}",
	"PUT /api/vehicles/{vehicleId}/charges/{chargeId}",
	"PUT /api/vehicles/{vehicleId}/drives/{driveId}",
	"PUT /api/vehicles/{vehicleId}/expenses/{expenseId}",
	"PUT /api/vehicles/{vehicleId}/fuel-logs/{fuelLogId}",
	"PUT /api/vehicles/{vehicleId}/maintenance/{maintenanceId}",
	"PUT /api/vehicles/{vehicleId}/odometer-checkpoints/{checkpointId}",
	"PUT /api/vehicles/{vehicleId}/reminders/{reminderId}",
	"PUT /api/vehicles/{vehicleId}/tires/{tireId}",
	"PUT /api/vehicles/{vehicleId}/tires/{tireId}/logs/{logId}",
	"PUT /api/vehicles/{vehicleId}/tires/{tireId}/sessions/{sessionId}",
	"PUT /api/vehicles/{vehicleId}/toll-invoices/{month}",
	"PUT /api/vehicles/{vehicleId}/trip-groups/{groupId}",
}

// updateRoutesPending are the routes whose item still gets overwritten by the last save. The list shrinks as the items
// are versioned; it must not grow.
var updateRoutesPending = []string{}

// updateRoutesExempt are the routes that need no version, and why.
var updateRoutesExempt = map[string]string{
	"PATCH /api/vehicles/{vehicleId}/drives/{driveId}/tags":          "replaces one field of a drive; advances its version so an open editor is refused",
	"PATCH /api/vehicles/{vehicleId}/drives/{driveId}/toll-review":   "flags one field of a drive; advances its version so an open editor is refused",
	"PATCH /api/vehicles/{vehicleId}/charges/{chargeId}/cost-review": "flags one field of a charge; advances its version so an open editor is refused",
	"PUT /api/vehicles/{id}/estimated-energy":                        "sets two fields of a vehicle; advances its version so an open editor is refused",
	"PUT /api/vehicles/{id}/modules":                                 "display setting the vehicle form does not carry; the last choice wins",
	"PUT /api/vehicles/{vehicleId}/drives/driver":                    "sets one field on several drives; advances their version",
	"PUT /api/vehicles/{vehicleId}/drives/{driveId}/driver":          "sets one field of a drive; advances its version",
	"PUT /api/auth/distance-unit":                                    "personal setting, a single editor",
	"PUT /api/auth/language":                                         "personal setting, a single editor",
	"PUT /api/auth/volume-unit":                                      "personal setting, a single editor",
	"PUT /api/fleet/budget":                                          "personal setting, a single editor",
	"PUT /api/vehicles/{vehicleId}/charging-places/aliases":          "replaces a whole mapping, not an item",
	"PUT /api/vehicles/{vehicleId}/webhook":                          "single setting per vehicle, not an item",
	"PUT /api/vehicles/{vehicleId}/hybrid-share":                     "the owner's decision on one setting per vehicle (share, fuel consumption, capacity), replaced as sent, not an item",
	"PATCH /api/vehicles/{vehicleId}/tires/batch":                    "applies the same few fields to several tires; advances their version so an open editor is refused",
	"PUT /api/vehicles/{id}/members/{memberId}":                      "sets the role of a member, one field",
	"PUT /api/vehicles/{id}/people/{personId}":                       "renames a person, one field",
	"PUT /api/vehicles/{id}/people/{personId}/default":               "sets which person is the default driver, one field",
	"PUT /api/vehicles/{id}/people/{personId}/link":                  "links a person to a member, one field",
	"PUT /api/vehicles/{vehicleId}/charging-places/{placeId}":        "renames a place or changes its category, two fields with nothing to lose",
}

func TestEveryUpdateRouteIsVersionedOrListed(t *testing.T) {
	r := newRouteTable(t)
	var found []string
	err := chi.Walk(r, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if (method == http.MethodPut || method == http.MethodPatch) && !strings.HasPrefix(route, "/api/integrations/") && !strings.HasSuffix(route, "/*") {
			found = append(found, method+" "+route)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	listed := map[string]string{}
	add := func(label, list string) {
		if prev, dup := listed[label]; dup {
			t.Errorf("%s is in %s and in %s", label, prev, list)
		}
		listed[label] = list
	}
	for _, l := range updateRoutesVersioned {
		add(l, "updateRoutesVersioned")
	}
	for _, l := range updateRoutesPending {
		add(l, "updateRoutesPending")
	}
	for l, why := range updateRoutesExempt {
		if strings.TrimSpace(why) == "" {
			t.Errorf("%s is exempt without a reason", l)
		}
		add(l, "updateRoutesExempt")
	}
	seen := map[string]bool{}
	for _, l := range found {
		seen[l] = true
		if _, ok := listed[l]; !ok {
			t.Errorf("%s replaces an item: version it (expected_version, see docs/dev/reference.md), or list it in updateRoutesPending or updateRoutesExempt", l)
		}
	}
	for l := range listed {
		if !seen[l] {
			t.Errorf("%s is listed but is not a route any more: remove it", l)
		}
	}
}

func TestRouterCompressesJSONResponses(t *testing.T) {
	r := newRouter(&config.Config{AppBaseURL: "http://localhost:8080"}, nil)
	registerSystemRoutes(r, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/version", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("expected Content-Encoding: gzip, got %q", got)
	}
	gz, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatalf("failed to open gzip reader: %v", err)
	}
	defer gz.Close()
	body, err := io.ReadAll(gz)
	if err != nil {
		t.Fatalf("failed to read gzip body: %v", err)
	}
	if !strings.Contains(string(body), `"version"`) {
		t.Fatalf("unexpected uncompressed JSON body: %s", string(body))
	}
}

func TestRouterCompressesTheWebApp(t *testing.T) {
	text := strings.Repeat("the same words again ", 200)
	r := newRouter(&config.Config{AppBaseURL: "http://localhost:8080"}, nil)
	r.Handle("/*", handlers.NewSPAServer(fstest.MapFS{
		"index.html":      {Data: []byte("<html>" + text)},
		"assets/app.js":   {Data: []byte(text)},
		"assets/app.css":  {Data: []byte(text)},
		"icons/icon.svg":  {Data: []byte(text)},
		"icons/apple.png": {Data: []byte(text)},
	}))

	get := func(path, acceptEncoding, byteRange string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		if acceptEncoding != "" {
			req.Header.Set("Accept-Encoding", acceptEncoding)
		}
		if byteRange != "" {
			req.Header.Set("Range", byteRange)
		}
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}

	tests := []struct {
		name, path, acceptEncoding, byteRange string
		compressed                            bool
	}{
		{"page", "/costs", "gzip", "", true},
		{"script", "/assets/app.js", "gzip", "", true},
		{"style", "/assets/app.css", "gzip", "", true},
		{"drawing", "/icons/icon.svg", "gzip", "", true},
		{"picture", "/icons/apple.png", "gzip", "", false},
		{"client without gzip", "/assets/app.js", "", "", false},
		{"part of a file", "/assets/app.js", "gzip", "bytes=0-9", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := get(tt.path, tt.acceptEncoding, tt.byteRange)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", rec.Code)
			}
			body := io.Reader(rec.Body)
			if tt.compressed {
				if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
					t.Fatalf("Content-Encoding = %q, want gzip", got)
				}
				if got := rec.Header().Values("Vary"); !strings.Contains(strings.Join(got, ","), "Accept-Encoding") {
					t.Errorf("Vary = %q, want Accept-Encoding: a shared cache must keep the two versions apart", got)
				}
				gz, err := gzip.NewReader(rec.Body)
				if err != nil {
					t.Fatal(err)
				}
				body = gz
			} else if got := rec.Header().Get("Content-Encoding"); got != "" {
				t.Fatalf("Content-Encoding = %q, want none", got)
			}
			content, err := io.ReadAll(body)
			if err != nil {
				t.Fatal(err)
			}
			if !strings.HasSuffix(string(content), text) {
				t.Errorf("the file did not come back whole: %d bytes", len(content))
			}
		})
	}
}
