package api

import (
	"net/http/httptest"
	"testing"
)

func TestClientIPTrustedProxies(t *testing.T) {
	cases := []struct {
		name, trusted, remote, xff, cf, want string
	}{
		{"legacy first xff", "", "10.0.0.5:1234", "6.6.6.6, 1.2.3.4", "", "6.6.6.6"},
		{"legacy remote", "", "9.9.9.9:1", "", "", "9.9.9.9"},
		{"untrusted peer ignores headers", "private", "9.9.9.9:1", "6.6.6.6", "7.7.7.7", "9.9.9.9"},
		{"spoofed left entry skipped", "private", "10.0.0.5:1", "6.6.6.6, 1.2.3.4", "", "1.2.3.4"},
		{"chain of trusted hops", "private", "10.0.0.5:1", "1.2.3.4, 10.1.1.1, 192.168.0.2", "", "1.2.3.4"},
		{"no xff behind trusted", "private", "127.0.0.1:1", "", "", "127.0.0.1"},
		{"garbage stops walk", "private", "10.0.0.5:1", "1.2.3.4, junk", "", "10.0.0.5"},
		{"cf header from cf edge", "cloudflare", "173.245.48.10:1", "6.6.6.6", "5.5.5.5", "5.5.5.5"},
		{"cf header not from cf", "private", "10.0.0.5:1", "4.4.4.4", "5.5.5.5", "4.4.4.4"},
		{"explicit cidr + ip", "203.0.113.0/24, 198.51.100.7", "198.51.100.7:1", "8.8.8.8, 203.0.113.9", "", "8.8.8.8"},
		{"ipv6 peer", "private", "[::1]:1", "2001:db8::1", "", "2001:db8::1"},
		{"mapped v4", "private", "[::ffff:10.0.0.5]:1", "1.2.3.4", "", "1.2.3.4"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			tp, bad := ParseTrustedProxies(c.trusted)
			if len(bad) > 0 {
				t.Fatalf("bad %v", bad)
			}
			r := httptest.NewRequest("GET", "/", nil)
			r.RemoteAddr = c.remote
			if c.xff != "" {
				r.Header.Set("X-Forwarded-For", c.xff)
			}
			if c.cf != "" {
				r.Header.Set("Cf-Connecting-Ip", c.cf)
			}
			if got := tp.ClientIP(r); got != c.want {
				t.Fatalf("got %q want %q", got, c.want)
			}
		})
	}
	if _, bad := ParseTrustedProxies("private, nope"); len(bad) != 1 || bad[0] != "nope" {
		t.Fatalf("bad = %v", bad)
	}
}
