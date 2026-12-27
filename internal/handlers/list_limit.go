package handlers

import (
	"net/http"
	"strconv"

	"github.com/teslacost/teslacost/internal/apierror"
)

// listLimit bounds how many entries a list answers with. The web API, /api/integrations/v1 and the MCP tools follow the
// same rule: no limit gives the default, a larger one than the maximum gives the maximum. A list that is cut says so in
// its answer: total or matching, truncated, or the cursor of the next page.
type listLimit struct {
	byDefault int
	max       int
}

var (
	webPageLimit     = listLimit{byDefault: 50, max: 200} // drives and charges
	carpoolPageLimit = listLimit{byDefault: 30, max: 100}

	// integrationExpensesLimit also bounds the cost entries of the web API, which share its filter.
	integrationExpensesLimit   = listLimit{byDefault: 50, max: 200}
	integrationTripsLimit      = listLimit{byDefault: 20, max: 50}
	integrationTripGroupsLimit = listLimit{byDefault: 20, max: 50}
	integrationCarpoolLimit    = listLimit{byDefault: 10, max: 30}
	integrationTollsLimit      = listLimit{byDefault: 100, max: 500}
)

// of is the number of entries to answer with when n are asked for.
func (l listLimit) of(n int) int {
	if n <= 0 {
		return l.byDefault
	}
	return min(n, l.max)
}

// pageQuery reads the page (from 1) and the limit of a web list. A value that is not a number counts as absent.
func (l listLimit) pageQuery(r *http.Request) (page, limit int) {
	q := r.URL.Query()
	return max(atoiOrZero(q.Get("page")), 1), l.of(atoiOrZero(q.Get("limit")))
}

// integrationLimitQuery reads the limit of an integration list, 0 when there is none. A limit that is not a positive
// number is refused: ok is false and the answer is written.
func integrationLimitQuery(w http.ResponseWriter, r *http.Request) (limit int, ok bool) {
	raw := r.URL.Query().Get("limit")
	if raw == "" {
		return 0, true
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		writeAPIError(w, http.StatusBadRequest, apierror.New("request.invalid_value", "Invalid value"))
		return 0, false
	}
	return n, true
}

// atoiOrZero reads a number of a query, 0 when it is absent or is not one.
func atoiOrZero(s string) int {
	n, _ := strconv.Atoi(s)
	return n
}
