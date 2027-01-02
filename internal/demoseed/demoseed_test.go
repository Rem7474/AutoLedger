package demoseed

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/teslacost/teslacost/internal/demodata"
	"github.com/teslacost/teslacost/internal/handlers"
)

func TestSeedSendsTheReminderDueDateTheAPIReads(t *testing.T) {
	var got []handlers.ReminderPayload
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/reminders") {
			body, _ := io.ReadAll(r.Body)
			dec := json.NewDecoder(strings.NewReader(string(body)))
			dec.DisallowUnknownFields()
			var p handlers.ReminderPayload
			if err := dec.Decode(&p); err != nil {
				t.Errorf("reminder payload %s: %v", body, err)
			}
			got = append(got, p)
		}
		_, _ = io.WriteString(w, `{"id":"v1"}`)
	}))
	defer srv.Close()

	ds := demodata.Dataset{Reminders: []demodata.Reminder{{Title: "Brake fluid", Due: time.Date(2026, 3, 9, 0, 0, 0, 0, time.UTC)}}}
	if err := New(srv.URL).Seed(ds, ""); err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].ScheduledDate == nil || *got[0].ScheduledDate != "2026-03-09" {
		t.Fatalf("expected one reminder due on 2026-03-09, got %+v", got)
	}
}
