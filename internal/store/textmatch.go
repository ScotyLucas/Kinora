package store

import (
	"database/sql"
	"strings"
	"unicode"
	"unicode/utf8"

	sqlite3 "github.com/mattn/go-sqlite3"
)

// SQLite's own LIKE only folds ASCII case: "élet" does not match "Élet", and accents have to be typed exactly.
// The driver registered here adds functions that compare folded text (lower case, accents removed) instead.
const driverName = "sqlite3_kinora"

func init() {
	sql.Register(driverName, &sqlite3.SQLiteDriver{ConnectHook: func(c *sqlite3.SQLiteConn) error {
		// kwords(folded words, text...): every word occurs in at least one of the texts
		if err := c.RegisterFunc("kwords", func(q string, texts ...any) bool {
			return matchWords(strings.Fields(q), texts)
		}, true); err != nil {
			return err
		}
		// kfind(folded text, text): where it occurs, 1 = at the start, 0 = nowhere (as instr, with the arguments the other way)
		return c.RegisterFunc("kfind", func(q string, text any) int {
			s, _ := text.(string)
			return strings.Index(foldText(s), q) + 1
		}, true)
	}})
}

func matchWords(words []string, texts []any) bool {
	left := len(words)
	if left == 0 {
		return false
	}
	found := make([]bool, len(words))
	for _, t := range texts {
		s, _ := t.(string) // NULL is nil
		if s == "" {
			continue
		}
		s = foldText(s)
		for i, w := range words {
			if !found[i] && strings.Contains(s, w) {
				found[i] = true
				left--
			}
		}
		if left == 0 {
			return true
		}
	}
	return false
}

// FoldText is foldText for queries built elsewhere (kwords and kfind take folded text).
func FoldText(s string) string { return foldText(s) }

// foldText lower-cases s and removes its accents: "Élet és Halál" → "elet es halal".
func foldText(s string) string {
	plain := true
	for i := 0; i < len(s); i++ {
		if c := s[i]; c >= utf8.RuneSelf || 'A' <= c && c <= 'Z' {
			plain = false
			break
		}
	}
	if plain {
		return s
	}
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch {
		case 'A' <= r && r <= 'Z':
			b.WriteByte(byte(r) + 'a' - 'A')
		case r < utf8.RuneSelf:
			b.WriteByte(byte(r))
		case r >= 0x300 && r <= 0x36f: // a combining accent: decomposed names, as macOS writes them
		default:
			if r < rune(len(foldLatin)) && foldLatin[r] != "" { // nearly every accented letter; the map is slower
				b.WriteString(foldLatin[r])
				continue
			}
			r = unicode.ToLower(r)
			if f, ok := folds[r]; ok {
				b.WriteString(f)
			} else {
				b.WriteRune(r)
			}
		}
	}
	return b.String()
}

// folds maps the accented lower-case Latin letters to their base letters.
var folds = func() map[rune]string {
	m := map[rune]string{'ß': "ss", 'æ': "ae", 'œ': "oe", 'þ': "th", 'ð': "d", '’': "'", '‘': "'", '–': "-", '—': "-"}
	for base, letters := range map[string]string{
		"a": "àáâãäåāăąǎ", "c": "çćĉċč", "d": "ďđ", "e": "èéêëēĕėęěẽ", "g": "ĝğġģ", "h": "ĥħ", "i": "ìíîïĩīĭįıǐ",
		"j": "ĵ", "k": "ķ", "l": "ĺļľŀł", "n": "ñńņňŉ", "o": "òóôõöøōŏőǒ", "r": "ŕŗř", "s": "śŝşšș", "t": "ţťŧț",
		"u": "ùúûüũūŭůűųǔ", "w": "ŵẁẃẅ", "y": "ýÿŷỳ", "z": "źżž",
	} {
		for _, r := range letters {
			m[r] = base
		}
	}
	return m
}()

var foldLatin = func() (t [0x250]string) {
	for r := range t {
		t[r] = folds[unicode.ToLower(rune(r))]
	}
	return
}()
