package handlers

import (
	"fmt"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

func TestListLimitGivesTheDefaultThenCapsAtTheMaximum(t *testing.T) {
	l := listLimit{byDefault: 20, max: 50}
	for asked, want := range map[int]int{-3: 20, 0: 20, 1: 1, 50: 50, 51: 50} {
		if got := l.of(asked); got != want {
			t.Errorf("limit %d: got %d, want %d", asked, got, want)
		}
	}
	for query, want := range map[string][2]int{"": {1, 20}, "?page=3&limit=10": {3, 10}, "?page=-1&limit=999": {1, 50}, "?page=x&limit=y": {1, 20}} {
		page, limit := l.pageQuery(httptest.NewRequest("GET", "/drives"+query, nil))
		if page != want[0] || limit != want[1] {
			t.Errorf("%q: got page %d and limit %d, want %v", query, page, limit, want)
		}
	}
}

// The description of a tool is what an assistant knows of its limits: it must say the ones the server applies.
func TestMCPLimitDescriptionsSayTheLimitsApplied(t *testing.T) {
	for _, c := range []struct {
		input any
		limit listLimit
	}{
		{mcpTripsInput{}, integrationTripsLimit},
		{mcpLimitInput{}, integrationTripGroupsLimit},
		{mcpCarpoolInput{}, integrationCarpoolLimit},
		{mcpTollsReportInput{}, integrationTollsLimit},
		{mcpExpensesInput{}, integrationExpensesLimit},
	} {
		typ := reflect.TypeOf(c.input)
		field, ok := typ.FieldByName("Limit")
		if !ok {
			t.Errorf("%s has no limit", typ.Name())
			continue
		}
		text := field.Tag.Get("jsonschema")
		for _, want := range []string{fmt.Sprintf("%d by default", c.limit.byDefault), fmt.Sprintf("%d at most", c.limit.max)} {
			if !strings.Contains(text, want) {
				t.Errorf("%s: %q must say %q", typ.Name(), text, want)
			}
		}
	}
}
