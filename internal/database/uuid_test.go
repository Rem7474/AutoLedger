package database

import "testing"

func TestIsValidUUID(t *testing.T) {
	cases := []struct {
		in   string
		want bool
	}{
		{"550e8400-e29b-41d4-a716-446655440000", true},
		{"550E8400-E29B-41D4-A716-446655440000", true},
		{"", false},
		{"not-a-uuid", false},
		{"550e8400e29b41d4a716446655440000", false},
		{"550e8400-e29b-41d4-a716-44665544000g", false},
	}
	for _, tc := range cases {
		if got := isValidUUID(tc.in); got != tc.want {
			t.Errorf("isValidUUID(%q) = %v, want %v", tc.in, got, tc.want)
		}
	}
}
