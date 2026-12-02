package manager

import "testing"

func TestDisposableEmail(t *testing.T) {
	m := &Manager{Cfg: Config{Trust: TrustConfig{ExtraDisposable: []string{"junk.test"}, AllowDomains: []string{"mail.tm"}}}}
	for e, want := range map[string]bool{
		"a@mailinator.com": true, "a@x.yopmail.com": true, "a@junk.test": true, "a@sub.junk.test": true,
		"a@example.com": false, "a@gmail.com": false, "a@mail.tm": false, "bad": false,
	} {
		if got := m.IsDisposableEmail(e); got != want {
			t.Errorf("%s: %v", e, got)
		}
	}
}

func TestParsePorts(t *testing.T) {
	if p := parsePorts(" 587, 25,x,0,70000"); len(p) != 2 || p[0] != 25 || p[1] != 587 {
		t.Fatal(p)
	}
	if p := parsePorts("none"); len(p) != 0 {
		t.Fatal(p)
	}
}
