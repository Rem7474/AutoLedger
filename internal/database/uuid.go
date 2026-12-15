package database

// isValidUUID reports whether s is a 36-character canonical hyphenated UUID (8-4-4-4-12 hex).
// Checking before querying lets repositories compare UUID columns directly (`id = $1::uuid`)
// so PostgreSQL uses primary/foreign key B-tree indexes instead of casting `id::text`, while
// preserving ErrNotFound semantics for malformed IDs.
func isValidUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < 36; i++ {
		c := s[i]
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if c != '-' {
				return false
			}
			continue
		}
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return false
		}
	}
	return true
}
