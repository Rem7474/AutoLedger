// Package safego runs functions in goroutines without letting a panic end the process. The HTTP server only recovers
// the panics of the goroutine that serves the request, not of the ones a handler starts.
package safego

import (
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"sort"
	"strings"
	"sync"
)

// ErrPanic is what a recovered panic is reported as; the cause and its stack are only logged.
var ErrPanic = errors.New("unexpected internal error")

// Protect runs fn and turns a panic into an error wrapping ErrPanic. tag names the work in the log and in the error.
func Protect(tag string, fn func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			slog.Error("recovered panic", "component", tag, "panic", r, "stack", string(debug.Stack()))
			err = fmt.Errorf("%s: %w", tag, ErrPanic)
		}
	}()
	return fn()
}

// Background starts fn in its own goroutine, for work nothing waits for.
func Background(tag string, fn func()) {
	go func() {
		_ = Protect(tag, func() error {
			fn()
			return nil
		})
	}()
}

// Group runs the parts of one answer concurrently. The zero value is ready to use.
type Group struct {
	// Attrs are added to the log of an optional part that failed, to say what the answer was about.
	Attrs []any

	wg   sync.WaitGroup
	mu   sync.Mutex
	errs []error
	left []string
}

// Go runs a part the answer cannot do without: its error, or its panic, is returned by Wait.
func (g *Group) Go(tag string, fn func() error) {
	g.wg.Add(1)
	go func() {
		defer g.wg.Done()
		if err := Protect(tag, fn); err != nil {
			g.mu.Lock()
			g.errs = append(g.errs, err)
			g.mu.Unlock()
		}
	}()
}

// Optional runs a part the answer can be sent without: a failure is logged and leaves it out, and LeftOut names it.
func (g *Group) Optional(tag string, fn func() error) {
	g.wg.Add(1)
	go func() {
		defer g.wg.Done()
		err := Protect(tag, fn)
		if err == nil {
			return
		}
		if !errors.Is(err, ErrPanic) {
			slog.Warn("optional section unavailable", append([]any{"component", tag, "error", err}, g.Attrs...)...)
		}
		g.mu.Lock()
		g.left = append(g.left, tag[strings.LastIndex(tag, ".")+1:])
		g.mu.Unlock()
	}()
}

// LeftOut names the optional parts that failed, sorted, by what follows the last dot of their tag. Call it after Wait.
func (g *Group) LeftOut() []string {
	sort.Strings(g.left)
	return g.left
}

// Wait returns once every part is done, with the errors of the required ones joined.
func (g *Group) Wait() error {
	g.wg.Wait()
	return errors.Join(g.errs...)
}

// ForEach runs fn for every index below n, at most limit at a time, and returns the joined errors once all are done.
// fn must only write to the slot of its own index.
func ForEach(tag string, n, limit int, fn func(i int) error) error {
	var g Group
	slots := make(chan struct{}, limit)
	for i := 0; i < n; i++ {
		slots <- struct{}{}
		g.Go(tag, func() error {
			defer func() { <-slots }()
			return fn(i)
		})
	}
	return g.Wait()
}
