"""v2.2 customer webhooks (M19) + audit (M20): offline request shapes and the
signature helper (fixed vectors shared with core's manager.SignWebhook)."""

import hashlib
import hmac
import time

import pytest

from boxmes import AsyncBoxmes, Boxmes, verify_webhook

from test_billing import _Recorder


@pytest.fixture
def mocked(monkeypatch):
    rec = _Recorder()
    bx = Boxmes("bxs_session", "http://core.test:9", max_retries=0)
    monkeypatch.setattr(bx, "_send", rec)
    return bx, rec


def test_webhook_routes_offline(mocked):
    bx, rec = mocked
    bx.webhook_event_types()
    bx.list_webhooks()
    bx.create_webhook("https://hooks.example.com/x", ["box.*", "quota.exceeded"], description="ci")
    bx.get_webhook("whk_1")
    bx.update_webhook("whk_1", enabled=False)
    bx.update_webhook("whk_1", events=("box.running",))
    bx.rotate_webhook_secret("whk_1")
    bx.test_webhook("whk_1")
    bx.test_webhook("whk_1", "box.failed")
    bx.webhook_deliveries("whk_1", status="failed", limit=5)
    bx.webhook_delivery("whd_1")
    bx.redeliver_webhook("whd_1")
    bx.delete_webhook("whk_1")
    got = [(c["method"], c["path"], c["body"], c["query"]) for c in rec.calls]
    assert got == [
        ("GET", "/v1/webhooks/event-types", None, {}),
        ("GET", "/v1/webhooks", None, {}),
        ("POST", "/v1/webhooks", {"url": "https://hooks.example.com/x", "events": ["box.*", "quota.exceeded"], "description": "ci"}, {}),
        ("GET", "/v1/webhooks/whk_1", None, {}),
        ("PATCH", "/v1/webhooks/whk_1", {"enabled": False}, {}),
        ("PATCH", "/v1/webhooks/whk_1", {"events": ["box.running"]}, {}),
        ("POST", "/v1/webhooks/whk_1/rotate-secret", None, {}),
        ("POST", "/v1/webhooks/whk_1/test", {}, {}),
        ("POST", "/v1/webhooks/whk_1/test", {"event": "box.failed"}, {}),
        ("GET", "/v1/webhooks/whk_1/deliveries", None, {"status": "failed", "limit": "5"}),
        ("GET", "/v1/webhooks/deliveries/whd_1", None, {}),
        ("POST", "/v1/webhooks/deliveries/whd_1/redeliver", None, {}),
        ("DELETE", "/v1/webhooks/whk_1", None, {}),
    ]


def test_audit_offline(mocked):
    bx, rec = mocked
    bx.workspace_audit(actor_kind="user", types=["webhook.created", "box.running"], from_="2026-12-01", before="evt_9", limit=50)
    rec.answers[("GET", "/v1/workspaces/current/audit/export")] = (200, {"x": 1})
    bx.export_audit("json", type="box.", to="2026-12-02")
    a, b = rec.calls
    assert a["path"] == "/v1/workspaces/current/audit"
    assert a["query"] == {"actor_kind": "user", "types": "webhook.created,box.running", "from": "2026-12-01", "before": "evt_9", "limit": "50"}
    assert b["path"] == "/v1/workspaces/current/audit/export" and b["query"] == {"type": "box.", "to": "2026-12-02", "format": "json"}


def test_verify_webhook():
    body = b'{"id":"evt_1","type":"box.running"}'
    secret, ts = "whsec_test", int(time.time())
    sig = hmac.new(secret.encode(), f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    hdr = f"t={ts},v1={sig}"
    assert verify_webhook(secret, hdr, body)
    assert verify_webhook(secret, hdr, body.decode())
    assert not verify_webhook("whsec_other", hdr, body)
    assert not verify_webhook(secret, hdr, body + b" ")
    assert not verify_webhook(secret, f"t={ts - 1000},v1={sig}", body)
    assert verify_webhook(secret, f"t={ts - 1000},v1={sig}", body, tolerance=0) is False  # signature covers t
    old = hmac.new(b"whsec_old", f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    assert verify_webhook("whsec_old", f"t={ts},v1={sig},v1={old}", body)
    assert not verify_webhook(secret, "garbage", body)


def test_async_has_webhook_methods():
    ab = AsyncBoxmes("k", "http://core.test:9")
    for name in ("list_webhooks", "create_webhook", "test_webhook", "redeliver_webhook", "export_audit"):
        assert callable(getattr(ab, name))
