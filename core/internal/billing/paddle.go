package billing

// Paddle is the planned fallback merchant of record (spec §9). Not
// implemented yet: every call returns a clear not-configured error so an
// instance set to BOXMES_BILLING_PROVIDER=paddle fails loudly instead of
// taking money it cannot credit.

import (
	"context"
	"fmt"
	"net/http"
	"time"
)

type Paddle struct{}

var errPaddle = fmt.Errorf("%w: the Paddle provider is not implemented yet (use BOXMES_BILLING_PROVIDER=polar)", ErrNotConfigured)

func (Paddle) Name() string      { return "paddle" }
func (Paddle) Configured() error { return errPaddle }
func (Paddle) CreateCheckout(context.Context, CheckoutRequest) (*Checkout, error) {
	return nil, errPaddle
}
func (Paddle) CreateSubscription(context.Context, CheckoutRequest) (*Checkout, error) {
	return nil, errPaddle
}
func (Paddle) Portal(context.Context, PortalRequest) (*PortalSession, error) { return nil, errPaddle }
func (Paddle) VerifyAndParseWebhook(http.Header, []byte, time.Time) (*Event, error) {
	return nil, errPaddle
}
