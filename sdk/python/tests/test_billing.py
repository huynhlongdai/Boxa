"""v2.1 billing: offline request shapes + error classes (mocked transport) and a live flow
against a local core started with BOXMES_BILLING=on and the fake payment provider
(skipped when core/bin is not built and BOXMES_TEST_BILLING_URL is not set)."""

import asyncio
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request

import pytest

from boxmes import AsyncBoxmes, Boxmes, BoxmesError, PaymentRequired, RateLimited
from boxmes import _client

from conftest import CORE_BIN, _free_port


class _Recorder:
    """Replaces Boxmes._send: records requests and answers canned JSON (a list = one answer per call)."""

    def __init__(self, answers=None):
        self.calls = []
        self.answers = answers or {}

    def __call__(self, method, url, data, headers):
        u = urllib.parse.urlparse(url)
        self.calls.append({"method": method, "path": u.path, "query": dict(urllib.parse.parse_qsl(u.query)),
                           "body": json.loads(data) if data else None, "headers": dict(headers)})
        ans = self.answers.get((method, u.path), (200, {"ok": True}))
        if isinstance(ans, list):
            ans = ans.pop(0) if len(ans) > 1 else ans[0]
        st, body = ans
        return st, "application/json", json.dumps(body).encode()


@pytest.fixture
def mocked(monkeypatch):
    rec = _Recorder()
    bx = Boxmes("bxs_session", "http://core.test:9", max_retries=0)
    monkeypatch.setattr(bx, "_send", rec)
    return bx, rec


def test_billing_routes_offline(mocked):
    bx, rec = mocked
    bx.billing()
    bx.checkout(20)
    bx.checkout(plan="pro", success_url="https://app/x?ok=1", return_url="https://app/x")
    bx.set_auto_topup(True, threshold_usd=5, amount_usd=20)
    bx.set_auto_topup(False, low_balance_usd=2)
    bx.transactions(type="usage", from_="2026-12-01", to="2026-12-02", limit=50)
    bx.invoices()
    bx.portal("https://app/billing")
    bx.portal()
    bx.grant_credits("ws_a", 10, "welcome", expires_in_days=30, idempotency_key="k1")
    bx.admin_grant_credits("ws_a", -2.5, "abuse refund", type="adjust")
    bx.create_box("base", public=True)
    got = [(c["method"], c["path"]) for c in rec.calls]
    assert got == [
        ("GET", "/v1/billing"), ("POST", "/v1/billing/checkout"), ("POST", "/v1/billing/checkout"),
        ("PUT", "/v1/billing/auto-topup"), ("PUT", "/v1/billing/auto-topup"), ("GET", "/v1/billing/transactions"),
        ("GET", "/v1/billing/invoices"), ("POST", "/v1/billing/portal"), ("POST", "/v1/billing/portal"),
        ("POST", "/v1/admin/workspaces/ws_a/credits"), ("POST", "/v1/admin/workspaces/ws_a/credits"), ("POST", "/v1/boxes"),
    ]
    b = [c["body"] for c in rec.calls]
    assert b[1] == {"pack": "20"}
    assert b[2] == {"plan": "pro", "success_url": "https://app/x?ok=1", "return_url": "https://app/x"}
    assert b[3] == {"enabled": True, "threshold_usd": 5, "amount_usd": 20}
    assert b[4] == {"enabled": False, "threshold_usd": 0, "amount_usd": 0, "low_balance_usd": 2}
    assert rec.calls[5]["query"] == {"type": "usage", "from": "2026-12-01", "to": "2026-12-02", "limit": "50"}
    assert b[7] == {"return_url": "https://app/billing"} and b[8] == {}
    assert b[9] == {"amount_usd": 10, "reason": "welcome", "expires_in_days": 30, "idempotency_key": "k1"}
    assert rec.calls[9]["headers"].get("Idempotency-Key") == "k1"
    assert b[10] == {"amount_usd": -2.5, "reason": "abuse refund", "type": "adjust"}
    assert b[11]["public"] is True and b[11]["template"] == "base"
    with pytest.raises(ValueError):
        bx.checkout()
    with pytest.raises(ValueError):
        bx.checkout(5, plan="pro")


PR = {"error": {"code": "PAYMENT_REQUIRED", "message": "workspace credit balance is $-0.01; top up to continue",
                "hint": "Top up credit (POST /v1/billing/checkout) or turn on auto top-up, then retry.",
                "details": {"balance_credits": -1, "balance_usd": -0.01, "billing_url": "https://dash/settings/billing",
                            "packs": [{"id": "5", "usd": 5, "credits": 500}]},
                "next": ["GET /v1/billing", "POST /v1/billing/checkout"]}}
RL = {"error": {"code": "RATE_LIMITED", "message": "rate limit", "hint": "wait", "retry_after_s": 0,
                "details": {"group": "write", "limit_per_minute": 600, "workspace_id": "ws_a"}}}


def test_payment_required_and_rate_limited_offline(monkeypatch):
    bx = Boxmes("bx_ws_x", "http://core.test:9", max_retries=2)
    rec = _Recorder({("POST", "/v1/boxes"): (402, PR), ("POST", "/v1/boxes/box_1/wake"): (402, PR),
                     ("GET", "/v1/billing"): [(429, RL), (429, RL), (200, {"enabled": True, "balance_usd": 1.5})],
                     ("GET", "/v1/billing/invoices"): (429, RL)})
    monkeypatch.setattr(bx, "_send", rec)
    monkeypatch.setattr(_client.time, "sleep", lambda s: None)
    with pytest.raises(PaymentRequired) as ei:
        bx.create_box("base")
    e = ei.value
    assert isinstance(e, BoxmesError) and e.status == 402 and e.code == "PAYMENT_REQUIRED" and not e.retryable
    assert e.balance_usd == -0.01 and e.billing_url == "https://dash/settings/billing" and e.details["packs"][0]["id"] == "5"
    assert len(rec.calls) == 1  # 402 is never retried
    with pytest.raises(PaymentRequired):
        bx.wake("box_1")
    # 429 is retried (after retry_after_s) and succeeds on the third try
    assert bx.billing()["balance_usd"] == 1.5
    assert [c["path"] for c in rec.calls].count("/v1/billing") == 3
    # retries exhausted → RateLimited with retry_after + details
    with pytest.raises(RateLimited) as ei:
        bx.invoices()
    r = ei.value
    assert r.status == 429 and r.retryable and r.retry_after == 0.0 and r.details["group"] == "write"
    assert [c["path"] for c in rec.calls].count("/v1/billing/invoices") == 3


def test_async_billing_offline(monkeypatch):
    monkeypatch.setattr(_client, "httpx", None)  # AsyncBoxmes falls back to a sync client in a thread
    rec = _Recorder({("GET", "/v1/billing"): (200, {"enabled": True, "billable": True, "balance_credits": 500}),
                     ("POST", "/v1/boxes"): (402, PR)})

    async def main():
        abx = AsyncBoxmes("bxs_s", "http://core.test:9", max_retries=0)
        monkeypatch.setattr(abx._sync, "_send", rec)
        assert (await abx.billing())["balance_credits"] == 500
        await abx.checkout("100")
        await abx.set_auto_topup(True, threshold_usd=1, amount_usd=10)
        await abx.transactions(limit=5)
        await abx.invoices()
        await abx.portal()
        await abx.grant_credits("ws_a", 1, "x")
        with pytest.raises(PaymentRequired):
            await abx.create_box("base", public=True)

    asyncio.run(main())
    assert [c["path"] for c in rec.calls] == ["/v1/billing", "/v1/billing/checkout", "/v1/billing/auto-topup",
                                              "/v1/billing/transactions", "/v1/billing/invoices", "/v1/billing/portal",
                                              "/v1/admin/workspaces/ws_a/credits", "/v1/boxes"]
    assert rec.calls[1]["body"] == {"pack": "100"}


# ---------------------------------------------------------------- live -------

@pytest.fixture(scope="module")
def billing_core():
    """A core with BOXMES_BILLING=on + fake provider (no boxd: billing checks run before placement)."""
    url, admin = os.environ.get("BOXMES_TEST_BILLING_URL"), os.environ.get("BOXMES_TEST_ADMIN_KEY")
    if url:
        yield {"url": url, "admin": admin}
        return
    if not (CORE_BIN / "boxmes-core").exists():
        pytest.skip("no local core: build core/bin or set BOXMES_TEST_BILLING_URL")
    work = tempfile.mkdtemp(prefix="boxmes-sdk-py-bill-")
    port, admin = _free_port(), "bx_admin_sdk_bill"
    url = f"http://127.0.0.1:{port}"
    env = dict(os.environ, BOXMES_DATA_DIR=f"{work}/data", BOXMES_ADMIN_KEY=admin, BOXMES_BOOTSTRAP_TOKEN="boot-bill",
               BOXMES_ADDR=f"127.0.0.1:{port}", BOXMES_PRICE_FEED="off", BOXMES_BILLING="on", BOXMES_BILLING_PROVIDER="fake")
    p = subprocess.Popen([str(CORE_BIN / "boxmes-core")], env=env, stdout=open(f"{work}/core.log", "w"), stderr=subprocess.STDOUT)
    try:
        for _ in range(100):
            try:
                urllib.request.urlopen(url + "/v1/health", timeout=1)
                break
            except Exception:
                time.sleep(0.1)
        yield {"url": url, "admin": admin}
    finally:
        p.terminate()
        p.wait(timeout=10)
        shutil.rmtree(work, ignore_errors=True)


def _signup(url, email, password="password123", **extra):
    return Boxmes(None, url)._call("POST", "/auth/signup", {"email": email, "password": password, **extra})


def test_billing_live(billing_core):
    url, admin = billing_core["url"], billing_core["admin"]
    adm = Boxmes(admin, url, max_retries=0)
    tag = str(int(time.time() * 1000))
    try:  # the first account becomes platform admin; make sure it is not ours
        _signup(url, f"root-{tag}@example.com", "rootrootroot")
    except BoxmesError:
        pass
    # the operator's own workspace is never billed
    own = adm.billing()
    assert own["enabled"] is True and own["billable"] is False

    code = adm._call("POST", "/admin/invites", {"max_uses": 1})["code"]
    a = _signup(url, f"bill-{tag}@example.com", invite_code=code, workspace="SDK Billing")
    A = Boxmes(a["token"], url, max_retries=0)
    ws = A.me()["workspace"]["id"]
    assert "billing:write" in A.me()["permissions"]

    b = A.billing()
    assert b["enabled"] and b["billable"] and b["provider"] == "fake" and b["provider_ready"]
    assert b["balance_credits"] == 500 and b["free_credit_credits"] == 500 and not b["payment_required"]
    assert [p["id"] for p in b["packs"]] == ["5", "20", "50", "100", "500"]
    assert {p["plan"] for p in b["plans"]} == {"pro", "team"}
    assert b["tier"]["unlocked"] is False and b["tier"]["unlock_at_usd"] == 10

    # free plan, nothing topped up yet: public boxes are refused by the quota
    with pytest.raises(BoxmesError) as ei:
        A.create_box("base", public=True)
    assert ei.value.status == 403 and ei.value.code == "QUOTA_EXCEEDED" and ei.value.details.get("quota") == "public_url"

    # fake provider: the checkout is credited at once (through the webhook path)
    ck = A.checkout(5)
    assert ck["status"] == "succeeded" and ck["kind"] == "pack" and ck["credits"] == 500 and ck["url"]
    ck = A.checkout("5")
    assert A.billing()["balance_credits"] == 1500
    t = A.billing()["tier"]
    assert t["unlocked"] is True and t["public_url"] is True
    assert A.workspace_usage()["quota"]["public_url"] is True

    txs = A.transactions()["items"]
    assert [x["type"] for x in txs][:2] == ["topup", "topup"] and txs[-1]["type"] == "grant"
    assert A.transactions(type="grant")["items"][0]["amount_credits"] == 500
    assert len(A.invoices()["items"]) == 2

    # auto top-up
    v = A.set_auto_topup(True, threshold_usd=2, amount_usd=20)
    assert v["auto_topup"]["enabled"] and v["auto_topup"]["amount_credits"] == 2000 and v["auto_topup"]["threshold_credits"] == 200
    with pytest.raises(BoxmesError) as ei:
        A.set_auto_topup(True, threshold_usd=2, amount_usd=1)
    assert ei.value.status == 400
    A.set_auto_topup(False)
    assert A.portal("https://dash.example/settings/billing")["url"]

    # scopes: billing:read can look but not buy; billing:write can buy
    ro = Boxmes(A.create_key(None, "ro", ["billing:read"])["key"], url, max_retries=0)
    assert ro.billing()["workspace_id"] == ws
    with pytest.raises(BoxmesError) as ei:
        ro.checkout(5)
    assert ei.value.status in (401, 403)
    rw = Boxmes(A.create_key(None, "rw", ["billing:write"])["key"], url, max_retries=0)
    assert rw.set_auto_topup(False)["auto_topup"]["enabled"] is False

    # admin: grant (idempotent) then drain the wallet → PAYMENT_REQUIRED on create
    g1 = adm.grant_credits(ws, 1, "sdk test", expires_in_days=3, idempotency_key=f"sdk-{tag}")
    g2 = adm.grant_credits(ws, 1, "sdk test", expires_in_days=3, idempotency_key=f"sdk-{tag}")
    assert g1["id"] == g2["id"] and g1["type"] == "grant" and g1["amount_credits"] == 100 and g1["expires_at"]
    bal = A.billing()["balance_credits"]
    assert bal == 1600
    d = adm.grant_credits(ws, -bal / 100, "drain")
    assert d["type"] == "adjust" and d["balance_after"] == 0
    assert A.billing()["payment_required"] is True
    with pytest.raises(PaymentRequired) as ei:
        A.create_box("base")
    e = ei.value
    assert e.status == 402 and e.balance_usd == 0 and len(e.details["packs"]) == 5 and "GET /v1/billing" in (e.body.get("next") or [])
    with pytest.raises(BoxmesError):
        A.grant_credits(ws, 5, "not an admin")
    # a top-up lifts it at once
    A.checkout(20)
    assert A.billing()["payment_required"] is False
