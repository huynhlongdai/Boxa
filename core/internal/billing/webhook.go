package billing

// Standard Webhooks (https://www.standardwebhooks.com/) signature check, as
// used by Polar: headers webhook-id, webhook-timestamp, webhook-signature;
// the signature is "v1,<base64 HMAC-SHA256(key, id.timestamp.body)>" and
// the header may carry several space-separated signatures (key rotation).
//
// Key: Polar secrets look like "whsec_<…>". Secrets generated on or after
// 2026-09-08 follow Standard Webhooks (key = base64-decoded part after
// "whsec_"); older Polar secrets use the UTF-8 bytes of the whole string.
// Both keys are tried, like Polar's own SDKs do.

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// WebhookTolerance is the allowed clock skew of webhook-timestamp.
const WebhookTolerance = 5 * time.Minute

func webhookKeys(secret string) [][]byte {
	var keys [][]byte
	raw := strings.TrimPrefix(secret, "whsec_")
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding} {
		if k, err := enc.DecodeString(raw); err == nil && len(k) > 0 {
			keys = append(keys, k)
			break
		}
	}
	return append(keys, []byte(secret))
}

func sign(key []byte, id, ts string, body []byte) string {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(id + "." + ts + "."))
	h.Write(body)
	return base64.StdEncoding.EncodeToString(h.Sum(nil))
}

// VerifyStandardWebhook checks the Standard Webhooks headers of a delivery.
func VerifyStandardWebhook(secret string, h http.Header, body []byte, now time.Time) (id string, err error) {
	if secret == "" {
		return "", fmt.Errorf("%w: no webhook secret configured", ErrBadSignature)
	}
	id, ts, sigs := h.Get("webhook-id"), h.Get("webhook-timestamp"), h.Get("webhook-signature")
	if id == "" || ts == "" || sigs == "" {
		return "", fmt.Errorf("%w: missing webhook-id / webhook-timestamp / webhook-signature", ErrBadSignature)
	}
	sec, err := strconv.ParseInt(ts, 10, 64)
	if err != nil {
		return "", fmt.Errorf("%w: bad webhook-timestamp", ErrBadSignature)
	}
	if d := now.Sub(time.Unix(sec, 0)); d > WebhookTolerance || d < -WebhookTolerance {
		return "", fmt.Errorf("%w: webhook-timestamp outside ±5 min", ErrBadSignature)
	}
	for _, key := range webhookKeys(secret) {
		want := sign(key, id, ts, body)
		for _, s := range strings.Fields(sigs) {
			v, sig, ok := strings.Cut(s, ",")
			if ok && v == "v1" && hmac.Equal([]byte(sig), []byte(want)) {
				return id, nil
			}
		}
	}
	return "", ErrBadSignature
}

// SignStandardWebhook returns the headers of a signed delivery (fake
// provider, tests). The Standard Webhooks key is used when the secret has
// a base64 part, else the raw string.
func SignStandardWebhook(secret, id string, now time.Time, body []byte) http.Header {
	ts := strconv.FormatInt(now.Unix(), 10)
	key := webhookKeys(secret)[0]
	h := http.Header{}
	h.Set("webhook-id", id)
	h.Set("webhook-timestamp", ts)
	h.Set("webhook-signature", "v1,"+sign(key, id, ts, body))
	h.Set("Content-Type", "application/json")
	return h
}
