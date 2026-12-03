package api

// v2.2 (M18 gap): the caller's real IP behind proxies, without trusting a
// spoofable X-Forwarded-For.
//
// BOXMES_TRUSTED_PROXIES lists the proxies whose forwarding headers core may
// believe, as CIDRs or bare IPs, comma separated. Two shortcuts:
//
//	private     loopback + RFC 1918 + RFC 4193 + link-local (compose, Render,
//	            Fly, k8s ingress: the hop in front of core is a private IP)
//	cloudflare  Cloudflare's published edge ranges (also trusts Cf-Connecting-Ip)
//
// When it is set, the client is found by walking X-Forwarded-For from the
// right (the hop nearest core) and skipping trusted hops; the first untrusted
// address is the client. A request whose direct peer (RemoteAddr) is not
// trusted gets RemoteAddr, whatever its headers say. Cf-Connecting-Ip is read
// only when the direct peer is a Cloudflare address.
//
// When it is empty, core keeps the pre-v2.2 behaviour (first X-Forwarded-For
// entry, then Cf-Connecting-Ip, then RemoteAddr) so existing installs do not
// change, and logs a warning at start when trust & safety is on.

import (
	"net"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"sync"
)

var privatePrefixes = []string{
	"127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
	"100.64.0.0/10", "169.254.0.0/16", "::1/128", "fc00::/7", "fe80::/10",
}

// cloudflarePrefixes: https://www.cloudflare.com/ips-v4 and /ips-v6
// (2026-12). Refresh when Cloudflare announces a change.
var cloudflarePrefixes = []string{
	"173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
	"141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
	"197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
	"104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
	"2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
	"2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
}

// TrustedProxies decides which forwarding headers to believe.
type TrustedProxies struct {
	set        bool
	prefixes   []netip.Prefix
	cloudflare []netip.Prefix // non-empty when "cloudflare" was listed
}

func mustPrefixes(list []string) []netip.Prefix {
	out := make([]netip.Prefix, 0, len(list))
	for _, s := range list {
		if p, err := netip.ParsePrefix(s); err == nil {
			out = append(out, p)
		}
	}
	return out
}

// ParseTrustedProxies reads a BOXMES_TRUSTED_PROXIES value. Unknown entries
// are returned in bad (callers log them) and ignored.
func ParseTrustedProxies(v string) (t TrustedProxies, bad []string) {
	for _, f := range strings.Split(v, ",") {
		f = strings.TrimSpace(f)
		if f == "" {
			continue
		}
		t.set = true
		switch strings.ToLower(f) {
		case "private":
			t.prefixes = append(t.prefixes, mustPrefixes(privatePrefixes)...)
			continue
		case "cloudflare":
			cf := mustPrefixes(cloudflarePrefixes)
			t.prefixes = append(t.prefixes, cf...)
			t.cloudflare = append(t.cloudflare, cf...)
			continue
		}
		if p, err := netip.ParsePrefix(f); err == nil {
			t.prefixes = append(t.prefixes, p.Masked())
			continue
		}
		if a, err := netip.ParseAddr(f); err == nil {
			t.prefixes = append(t.prefixes, netip.PrefixFrom(a.Unmap(), a.Unmap().BitLen()))
			continue
		}
		bad = append(bad, f)
	}
	return t, bad
}

// Set reports whether any trusted proxy is configured.
func (t TrustedProxies) Set() bool { return t.set }

func parseIP(s string) (netip.Addr, bool) {
	s = strings.TrimSpace(s)
	if h, _, err := net.SplitHostPort(s); err == nil {
		s = h
	}
	s = strings.Trim(s, "[]")
	a, err := netip.ParseAddr(s)
	if err != nil {
		return netip.Addr{}, false
	}
	return a.Unmap().WithZone(""), true
}

func inAny(a netip.Addr, ps []netip.Prefix) bool {
	for _, p := range ps {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

func (t TrustedProxies) trusted(a netip.Addr) bool { return inAny(a, t.prefixes) }

// ClientIP returns the caller's IP for r.
func (t TrustedProxies) ClientIP(r *http.Request) string {
	if !t.set {
		return legacyClientIP(r)
	}
	peer, ok := parseIP(r.RemoteAddr)
	if !ok {
		return hostOnly(r.RemoteAddr)
	}
	if !t.trusted(peer) {
		return peer.String()
	}
	if len(t.cloudflare) > 0 && inAny(peer, t.cloudflare) {
		if a, ok := parseIP(r.Header.Get("Cf-Connecting-Ip")); ok {
			return a.String()
		}
	}
	// Walk every X-Forwarded-For header, rightmost hop first.
	var hops []string
	for _, h := range r.Header.Values("X-Forwarded-For") {
		hops = append(hops, strings.Split(h, ",")...)
	}
	client := peer
	for i := len(hops) - 1; i >= 0; i-- {
		a, ok := parseIP(hops[i])
		if !ok {
			break // garbage: stop at the last address we could verify
		}
		client = a
		if !t.trusted(a) {
			break
		}
	}
	return client.String()
}

// legacyClientIP is the pre-v2.2 rule (first X-Forwarded-For entry).
func legacyClientIP(r *http.Request) string {
	if f := r.Header.Get("X-Forwarded-For"); f != "" {
		if i := strings.Index(f, ","); i >= 0 {
			f = f[:i]
		}
		return strings.TrimSpace(f)
	}
	if c := r.Header.Get("Cf-Connecting-Ip"); c != "" {
		return strings.TrimSpace(c)
	}
	return hostOnly(r.RemoteAddr)
}

var (
	envProxiesOnce sync.Once
	envProxies     TrustedProxies
	envProxiesBad  []string
)

// EnvTrustedProxies parses BOXMES_TRUSTED_PROXIES once.
func EnvTrustedProxies() (TrustedProxies, []string) {
	envProxiesOnce.Do(func() {
		envProxies, envProxiesBad = ParseTrustedProxies(os.Getenv("BOXMES_TRUSTED_PROXIES"))
	})
	return envProxies, envProxiesBad
}
