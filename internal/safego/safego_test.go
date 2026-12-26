package safego

import (
	"errors"
	"slices"
	"sync/atomic"
	"testing"
	"time"
)

func TestProtectTurnsAPanicIntoAnError(t *testing.T) {
	err := Protect("part", func() error { panic("secret detail") })
	if !errors.Is(err, ErrPanic) || err.Error() != "part: unexpected internal error" {
		t.Fatalf("expected a panic error without its cause, got %v", err)
	}
	cause := errors.New("down")
	if err := Protect("part", func() error { return cause }); err != cause {
		t.Fatalf("an ordinary error must be returned as it is, got %v", err)
	}
}

func TestGroupReportsOnlyTheFailuresOfRequiredParts(t *testing.T) {
	first, second := errors.New("first"), errors.New("second")
	var done atomic.Int32
	var g Group
	g.Go("ok", func() error { done.Add(1); return nil })
	g.Go("a", func() error { return first })
	g.Go("b", func() error { return second })
	g.Go("c", func() error { panic("boom") })
	g.Optional("part.e", func() error { panic("left out") })
	g.Optional("part.d", func() error { return errors.New("left out") })
	g.Optional("part.f", func() error { return nil })
	err := g.Wait()
	if !errors.Is(err, first) || !errors.Is(err, second) || !errors.Is(err, ErrPanic) || done.Load() != 1 {
		t.Fatalf("unexpected result: %v", err)
	}
	if left := g.LeftOut(); !slices.Equal(left, []string{"d", "e"}) {
		t.Fatalf("the optional parts that failed, a panic included, must be named: %v", left)
	}

	var optional Group
	optional.Optional("d", func() error { return errors.New("left out") })
	optional.Optional("e", func() error { panic("left out") })
	if err := optional.Wait(); err != nil {
		t.Fatalf("an optional part must not fail the group, got %v", err)
	}
}

func TestForEachBoundsTheConcurrencyAndSurvivesAPanic(t *testing.T) {
	var running, peak, done atomic.Int32
	err := ForEach("item", 12, 3, func(i int) error {
		now := running.Add(1)
		defer running.Add(-1)
		for p := peak.Load(); now > p && !peak.CompareAndSwap(p, now); p = peak.Load() {
		}
		time.Sleep(time.Millisecond)
		if i%4 == 0 {
			panic(i)
		}
		done.Add(1)
		return nil
	})
	if !errors.Is(err, ErrPanic) || done.Load() != 9 || peak.Load() > 3 {
		t.Fatalf("err=%v done=%d peak=%d", err, done.Load(), peak.Load())
	}
}

func TestBackgroundSurvivesAPanic(t *testing.T) {
	finished := make(chan struct{})
	Background("job", func() {
		defer close(finished)
		panic("boom")
	})
	<-finished
}
