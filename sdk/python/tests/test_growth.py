"""v2.4 growth (M17): request shapes of the waitlist, referral, invite campaign and funnel methods (mocked transport)."""

import asyncio

from boxmes import AsyncBoxmes, Boxmes

from test_billing import _Recorder


def test_growth_routes_offline(monkeypatch):
    rec = _Recorder()
    bx = Boxmes("bxs_session", "http://core.test:9", max_retries=0)
    monkeypatch.setattr(bx, "_send", rec)
    bx.join_waitlist("w@example.com", ref="R7KQ2MX", utm_source="x", utm_campaign="launch")
    bx.waitlist_status("wlt_abc")
    bx.my_referrals()
    bx.platform_invites()
    bx.create_platform_invite(max_uses=5, campaign="launch", channel="x")
    bx.bulk_invites(10, campaign="launch", channel="discord", expires_in_hours=72)
    bx.email_invites("a@example.com, b@example.com", campaign="partners")
    bx.email_invites(["c@example.com"])
    bx.admin_waitlist(sort="referrals")
    bx.invite_waitlist(count=5, sort="referrals")
    bx.remove_from_waitlist("w@example.com")
    bx.growth_funnel(campaign="launch", from_="2026-12-01", to="2026-12-05")
    bx.growth_campaigns(from_="2026-12-01")
    bx.growth_referrals(limit=10)
    got = [(c["method"], c["path"]) for c in rec.calls]
    assert got == [
        ("POST", "/v1/waitlist"), ("GET", "/v1/waitlist/me"), ("GET", "/v1/referrals/me"), ("GET", "/v1/admin/invites"),
        ("POST", "/v1/admin/invites"), ("POST", "/v1/admin/invites/bulk"), ("POST", "/v1/admin/invites/email"),
        ("POST", "/v1/admin/invites/email"), ("GET", "/v1/admin/waitlist"), ("POST", "/v1/admin/waitlist/invite"),
        ("DELETE", "/v1/admin/waitlist/w%40example.com"), ("GET", "/v1/admin/growth/funnel"), ("GET", "/v1/admin/growth/campaigns"),
        ("GET", "/v1/admin/growth/referrals"),
    ]
    b = [c["body"] for c in rec.calls]
    assert b[0] == {"email": "w@example.com", "ref": "R7KQ2MX", "utm_source": "x", "utm_campaign": "launch"}
    assert rec.calls[1]["query"] == {"token": "wlt_abc"}
    assert b[5] == {"count": 10, "campaign": "launch", "channel": "discord", "expires_in_hours": 72}
    assert b[6] == {"text": "a@example.com, b@example.com", "campaign": "partners"}
    assert b[7] == {"emails": ["c@example.com"]}
    assert rec.calls[8]["query"] == {"sort": "referrals"}
    assert b[9] == {"count": 5, "sort": "referrals"}
    assert rec.calls[11]["query"] == {"campaign": "launch", "from": "2026-12-01", "to": "2026-12-05"}


def test_growth_async_has_methods():
    for name in ("join_waitlist", "waitlist_status", "my_referrals", "bulk_invites", "email_invites", "growth_funnel", "growth_campaigns", "growth_referrals"):
        assert asyncio.iscoroutinefunction(getattr(AsyncBoxmes, name)) or callable(getattr(AsyncBoxmes, name))
