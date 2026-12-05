"""Boxmes clients (sync ``Boxmes`` and async ``AsyncBoxmes``).

Uses httpx when installed; falls back to the standard library (urllib) so the
SDK works with zero dependencies. Both clients expose the same methods; the
async ones return awaitables.
"""

from __future__ import annotations

import asyncio
import json as _json
import os
import inspect
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import TYPE_CHECKING, Any, Dict, Iterable, List, Mapping, Optional, Tuple, Union

from .types import (
    Agent, AgentKind, ApiKey, BatchCommand, BatchResult, Box, Event, ExecResult, Job, JobRef, Quote,
    Snapshot, Snippet, Template, InvitePreview, LocationsView, Me, Member, Usage, Workspace, WorkspaceInvite,
    BillingView, Checkout, CreditTx, Invoice, Portal,
)

try:  # optional dependency
    import httpx  # type: ignore
except Exception:  # pragma: no cover - exercised when httpx is absent
    httpx = None  # type: ignore

__all__ = ["Boxmes", "AsyncBoxmes", "BoxmesError", "PaymentRequired", "RateLimited", "EmailUnverified"]

def _env(name: str) -> "str | None":
    """BOXMES_<name>, falling back to the pre-rename BOXAZ_<name>, then BOXA_<name> (both deprecated)."""
    v = os.environ.get("BOXMES_" + name)
    if v:
        return v
    for prefix in ("BOXAZ_", "BOXA_"):  # newest legacy name wins
        old = os.environ.get(prefix + name)
        if old:
            import warnings

            warnings.warn(f"{prefix}{name} is deprecated; rename it to BOXMES_{name}", DeprecationWarning, stacklevel=3)
            return old
    return None


DEFAULT_URL = "http://localhost:8080"
RETRYABLE = {"NO_CAPACITY", "PROVIDER_FAILED", "RATE_LIMITED", "INTERNAL"}


class BoxmesError(Exception):
    """Error envelope from the API: ``{"error": {code, message, hint, retry_after_s?, docs_url?}}``.

    ``code`` is stable across languages; ``message``/``hint`` follow the
    client's ``lang`` (Accept-Language).
    """

    def __init__(self, status: int, code: str, message: str, hint: str = "",
                 retry_after_s: Optional[int] = None, docs_url: Optional[str] = None, body: Any = None):
        self.status, self.code, self.message, self.hint = status, code, message, hint
        self.retry_after_s, self.docs_url, self.body = retry_after_s, docs_url, body
        super().__init__(f"{code}: {message}" + (f" (hint: {hint})" if hint else ""))

    @property
    def retryable(self) -> bool:
        return self.code in RETRYABLE

    @property
    def details(self) -> Dict[str, Any]:
        """Machine-readable context (v2.0), e.g. QUOTA_EXCEEDED ``{quota, limit, used, plan, upgrade_url}``."""
        d = self.body.get("details") if isinstance(self.body, dict) else None
        return d if isinstance(d, dict) else {}


class PaymentRequired(BoxmesError):
    """v2.1: HTTP 402 ``PAYMENT_REQUIRED`` — the workspace's credit wallet is empty (box create / fork /
    clone / restore / wake). ``details`` has ``balance_credits``, ``balance_usd``, ``billing_url`` and ``packs``;
    top up with :meth:`Boxmes.checkout` or turn on :meth:`Boxmes.set_auto_topup`. Never retried."""

    @property
    def balance_usd(self) -> Optional[float]:
        v = self.details.get("balance_usd")
        return float(v) if isinstance(v, (int, float)) else None

    @property
    def billing_url(self) -> Optional[str]:
        v = self.details.get("billing_url")
        return v if isinstance(v, str) else None


class EmailUnverified(BoxmesError):
    """v2.2: HTTP 403 ``EMAIL_UNVERIFIED`` — the workspace owner has not verified the email address yet, so
    new boxes are refused (instances with ``BOXMES_TRUST=on``). ``details``: ``{reason, email}``. Never retried."""


class RateLimited(BoxmesError):
    """HTTP 429 ``RATE_LIMITED`` (v2.1: one bucket per workspace × endpoint group). Retried automatically
    up to ``max_retries`` after ``retry_after`` seconds; raised when the retries run out.
    ``details``: ``{group, limit_per_minute, workspace_id}``."""

    @property
    def retry_after(self) -> Optional[float]:
        return float(self.retry_after_s) if self.retry_after_s is not None else None


def _error_class(status: int, code: str) -> type:
    if code == "PAYMENT_REQUIRED" or status == 402:
        return PaymentRequired
    if code == "RATE_LIMITED" or status == 429:
        return RateLimited
    if code == "EMAIL_UNVERIFIED":
        return EmailUnverified
    return BoxmesError


def _error_from(status: int, body: bytes) -> BoxmesError:
    try:
        env = _json.loads(body.decode() or "{}").get("error") or {}
    except Exception:
        env = {}
    if not env.get("code"):
        return _error_class(status, "")(status, str(status), body.decode(errors="replace").strip()[:500])
    return _error_class(status, env.get("code", ""))(status, env.get("code", ""), env.get("message", ""), env.get("hint", ""),
                                                     env.get("retry_after_s"), env.get("docs_url"), env)


def _clean(d: Mapping[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in d.items() if v is not None}


def _box_body(template: Optional[str], lifecycle: Optional[str], cpu: Optional[float], ram_mb: Optional[int],
              disk_gb: Optional[int], extra: Mapping[str, Any]) -> Dict[str, Any]:
    if extra.get("yaml"):
        return _clean({"yaml": extra["yaml"], "agent_id": extra.get("agent_id")})
    spec = _clean({"cpu": cpu, "ram_mb": ram_mb, "disk_gb": disk_gb})
    body = _clean({"template": template, "lifecycle": lifecycle, "spec": spec or None})
    body.update(_clean(dict(extra)))
    return body


def _q(v: str) -> str:
    return urllib.parse.quote(v, safe="")


class _Base:
    """Request building shared by both clients. Methods return whatever
    ``self._call`` returns (a value for Boxmes, an awaitable for AsyncBoxmes)."""

    def __init__(self, api_key: Optional[str] = None, base_url: Optional[str] = None, *, lang: Optional[str] = None,
                 timeout: float = 600.0, max_retries: int = 2, user_agent: str = "boxmes-python/1.1"):
        self.api_key = api_key if api_key is not None else _env("API_KEY") or ""
        url = (base_url or _env("URL") or DEFAULT_URL).rstrip("/")
        if url.endswith("/v1"):
            url = url[:-3]
        self.base_url = url
        self.lang = lang or _env("LANG") or None
        self.timeout = timeout
        self.max_retries = max_retries
        self.user_agent = user_agent
        host = (urllib.parse.urlparse(self.base_url).hostname or "").lower()
        # Never send loopback traffic through HTTP(S)_PROXY.
        self._loopback = host in ("localhost", "::1") or host.startswith("127.")

    # -- plumbing ---------------------------------------------------------
    def _headers(self, extra: Optional[Mapping[str, str]] = None) -> Dict[str, str]:
        h = {"User-Agent": self.user_agent, "Accept": "application/json"}
        if self.api_key:
            h["Authorization"] = f"Bearer {self.api_key}"
        if self.lang:
            h["Accept-Language"] = self.lang
        if extra:
            h.update(extra)
        return h

    def _url(self, path: str, params: Optional[Mapping[str, Any]] = None) -> str:
        p = path if path.startswith("/") and not path.startswith("/v1/") and path in (
            "/llms.txt", "/llms-full.txt", "/.well-known/mcp.json", "/.well-known/agent.json", "/mcp") else "/v1" + path
        u = self.base_url + p
        if params:
            q = {k: ("true" if v is True else "false" if v is False else v) for k, v in params.items() if v is not None}
            if q:
                u += "?" + urllib.parse.urlencode(q)
        return u

    def _call(self, method: str, path: str, body: Any = None, params: Optional[Mapping[str, Any]] = None,
              headers: Optional[Mapping[str, str]] = None, raw: bool = False) -> Any:  # pragma: no cover
        raise NotImplementedError

    # -- discovery (no auth) ---------------------------------------------
    def health(self) -> Dict[str, Any]:
        return self._call("GET", "/health")

    def tools(self, format: str = "openai") -> Any:
        """Tool schemas (single source of truth with the MCP server)."""
        return self._call("GET", "/tools", params={"format": format})

    def agent_kinds(self) -> Dict[str, List[AgentKind]]:
        return self._call("GET", "/agent-kinds")

    def openapi(self) -> Dict[str, Any]:
        return self._call("GET", "/openapi.json")

    def llms_txt(self, full: bool = False) -> str:
        return self._call("GET", "/llms-full.txt" if full else "/llms.txt", raw=True)

    def errors(self) -> Dict[str, Any]:
        return self._call("GET", "/errors")

    # -- boxes -------------------------------------------------------------
    def quote(self, template: Optional[str] = None, lifecycle: Optional[str] = None, *, cpu: Optional[float] = None,
              ram_mb: Optional[int] = None, disk_gb: Optional[int] = None, **extra: Any) -> Quote:
        """Dry-run placement + price; nothing is created. Returns :class:`Quote`."""
        return self._call("POST", "/quote", _box_body(template, lifecycle, cpu, ram_mb, disk_gb, extra))

    def create_box(self, template: Optional[str] = "base", lifecycle: Optional[str] = "session", *,
                   cpu: Optional[float] = None, ram_mb: Optional[int] = None, disk_gb: Optional[int] = None,
                   idempotency_key: Optional[str] = None, wait: bool = True, **extra: Any) -> Box:
        """Create a box (``yaml=...`` also accepted). Extra fields: slug, ttl_seconds, idle_minutes,
        budget_usd, ports, secrets, setup, region, agent_id, subdomain (v1.9 gateway name → https://<subdomain>.<domain>/),
        public (v2.1: ``public=True`` = public ports without URL token; needs ``public_url`` in the workspace quota,
        else 403 QUOTA_EXCEEDED). Returns :class:`Box` (with ``next`` hints). An empty credit wallet raises
        :class:`PaymentRequired` (402)."""
        h = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._call("POST", "/boxes", _box_body(template, lifecycle, cpu, ram_mb, disk_gb, extra),
                          params=None if wait else {"wait": False}, headers=h)

    up = create_box

    def list_boxes(self, *, status: Optional[str] = None, lifecycle: Optional[str] = None,
                   agent: Optional[str] = None, provider: Optional[str] = None, all: Optional[bool] = None,
                   region: Optional[str] = None, location: Optional[str] = None,
                   workspace: Optional[str] = None) -> Dict[str, List[Box]]:
        """List boxes. v2.0 filters: ``region`` (eu | us | apac | sandbox | local | other),
        ``location`` (site such as ``hetzner-fsn``), ``workspace`` (platform admin only; ignored for members)."""
        return self._call("GET", "/boxes", params={"status": status, "lifecycle": lifecycle, "agent": agent,
                                                   "provider": provider, "all": all, "region": region,
                                                   "location": location, "workspace": workspace})

    def box_locations(self) -> LocationsView:
        """v2.0: active boxes and today's cost per location (site) and region of the caller's scope."""
        return self._call("GET", "/boxes/locations")

    def get_box(self, box_id: str) -> Box:
        return self._call("GET", f"/boxes/{_q(box_id)}")

    def delete_box(self, box_id: str) -> Box:
        return self._call("DELETE", f"/boxes/{_q(box_id)}")

    down = delete_box

    def sleep(self, box_id: str) -> Box:
        return self._call("POST", f"/boxes/{_q(box_id)}/sleep", {})

    def wake(self, box_id: str) -> Box:
        return self._call("POST", f"/boxes/{_q(box_id)}/wake", {})

    def box_yaml(self, box_id: str) -> Dict[str, str]:
        return self._call("GET", f"/boxes/{_q(box_id)}/yaml")

    def events(self, box_id: str) -> Dict[str, List[Event]]:
        return self._call("GET", f"/boxes/{_q(box_id)}/events")

    # -- exec --------------------------------------------------------------
    def exec(self, box_id: str, command: str, *, cwd: Optional[str] = None, timeout_s: Optional[int] = None,
             tail_lines: Optional[int] = None, async_: bool = False, session: bool = False) -> Union[ExecResult, JobRef]:
        """Run a command. Sync → :class:`ExecResult`; ``async_=True`` → ``{"job_id"}``.
        ``session=True`` keeps cwd and exported variables between calls (persistent shell)."""
        body = _clean({"command": command, "cwd": cwd, "timeout_s": timeout_s, "tail_lines": tail_lines})
        if async_:
            body["async"] = True
        if session:
            body["session"] = True
        return self._call("POST", f"/boxes/{_q(box_id)}/exec", body)

    def exec_batch(self, box_id: str, commands: Iterable[BatchCommand], *, stop_on_error: bool = True,
                   cwd: Optional[str] = None, timeout_s: Optional[int] = None, tail_lines: Optional[int] = None) -> BatchResult:
        """Run several commands in one round-trip. Returns :class:`BatchResult`."""
        body = _clean({"commands": list(commands), "stop_on_error": stop_on_error, "cwd": cwd,
                       "timeout_s": timeout_s, "tail_lines": tail_lines})
        return self._call("POST", f"/boxes/{_q(box_id)}/exec-batch", body)

    def job(self, job_id: str, wait: Optional[int] = None) -> Job:
        """Get a job; ``wait`` long-polls up to that many seconds (max 60)."""
        return self._call("GET", f"/jobs/{_q(job_id)}", params={"wait": wait})

    def logs(self, log_id: str) -> str:
        """Full output of an exec (text)."""
        return self._call("GET", f"/logs/{_q(log_id)}", raw=True)

    # -- files ---------------------------------------------------------------
    def read(self, box_id: str, path: str, *, from_line: Optional[int] = None, to_line: Optional[int] = None) -> Dict[str, Any]:
        return self._call("GET", f"/boxes/{_q(box_id)}/files", params={"path": path, "from": from_line, "to": to_line})

    def write(self, box_id: str, path: str, content: str) -> Dict[str, Any]:
        return self._call("PUT", f"/boxes/{_q(box_id)}/files", {"path": path, "content": content})

    def grep(self, box_id: str, pattern: str, path: Optional[str] = None) -> Dict[str, Any]:
        return self._call("POST", f"/boxes/{_q(box_id)}/grep", _clean({"pattern": pattern, "path": path}))

    def observe(self, box_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/boxes/{_q(box_id)}/observe")

    # -- snapshots -------------------------------------------------------------
    def snapshot(self, box_id: str) -> Snapshot:
        return self._call("POST", f"/boxes/{_q(box_id)}/snapshot", {})

    def snapshots(self, box_id: str) -> Dict[str, List[Snapshot]]:
        return self._call("GET", f"/boxes/{_q(box_id)}/snapshots")

    def restore(self, box_id: str, snapshot_id: Optional[str] = None) -> Box:
        return self._call("POST", f"/boxes/{_q(box_id)}/restore", _clean({"snapshot_id": snapshot_id}))

    def fork(self, box_id: str, snapshot_id: Optional[str] = None, *, slug: Optional[str] = None) -> Box:
        return self._call("POST", f"/boxes/{_q(box_id)}/fork", _clean({"snapshot_id": snapshot_id, "slug": slug}))

    # -- v1.3: need-based selection + agent helpers ---------------------------
    def profiles(self) -> Dict[str, Any]:
        """Workload profiles and per-agent-kind defaults (no auth needed)."""
        return self._call("GET", "/profiles")

    def recommend(self, profile: Optional[str] = None, *, template: Optional[str] = None,
                  lifecycle: Optional[str] = None, untrusted: Optional[bool] = None, fork: Optional[bool] = None,
                  **requirements: Any) -> Dict[str, Any]:
        """Rank placement options (warm pool / pool container / VM / new server / v1.4 sandbox API)
        with price, ETA, score and reasons. ``requirements``: cpu, ram_mb, disk_gb, max_price_hour,
        location, max_latency_ms, optimize, isolation (any|container|vm|sandbox), arch, region,
        provider (v2.4: pin one provider id such as "e2b"; no fallback), lifetime, duration_hours, public_url. ``untrusted=True`` keeps only own-kernel options
        (VM, microVM/gVisor sandboxes); ``fork=True`` keeps only options that can fork/clone.
        Sandbox options carry ``tier`` (T2/T3), ``fork``, ``pause``, ``ports``, ``max_lifetime_h``,
        ``verification`` and ``strong_isolation``. Creates nothing."""
        req = dict(requirements)
        if untrusted is not None:
            req["untrusted"] = untrusted
        if fork is not None:
            req["fork"] = fork
        return self._call("POST", "/recommend", _clean({"profile": profile, "template": template, "lifecycle": lifecycle,
                                                        "requirements": _clean(req) or None}))

    # -- v1.4: sandbox API providers (T2 dial-in / T3 exec-only shim) ---------
    def sandbox_providers(self) -> Dict[str, List[Dict[str, Any]]]:
        """Every sandbox provider Core knows: adapter (native|yaml), tier, effective ``mode``
        (dial = T2, shim = T3), capabilities (boot_ms, fork, pause, ports, gpu, max_lifetime_s,
        isolation), per-second ``pricing``, sizes, regions, ``verification`` level
        (live-verified | docs-verified | sdk-source) and connection state."""
        return self._call("GET", "/sandbox/providers")

    def lint_adapter(self, yaml: str) -> Dict[str, Any]:
        """Check a declarative (YAML) sandbox adapter without loading it (admin key).
        Returns ``{ok, error?, info?}``; ``info`` is the provider metadata the adapter declares."""
        return self._call("POST", "/sandbox/adapters/lint", {"yaml": yaml})

    def ensure(self, name: str, profile: Optional[str] = None, *, template: Optional[str] = None,
               lifecycle: Optional[str] = None, cpu: Optional[float] = None, ram_mb: Optional[int] = None,
               disk_gb: Optional[int] = None, requirements: Optional[Mapping[str, Any]] = None, **extra: Any) -> Dict[str, Any]:
        """Get-or-create a box by name (idempotent): returns ``{box, action, created, resume?}``;
        a sleeping box is woken and comes with a resume summary."""
        body = _box_body(template, lifecycle, cpu, ram_mb, disk_gb, extra)
        body.update(_clean({"name": name, "profile": profile, "requirements": dict(requirements) if requirements else None}))
        return self._call("POST", "/boxes/ensure", body)

    def resume(self, box_id: str) -> Dict[str, Any]:
        """Wake if needed and summarise recent execs, running jobs, changed files and ports."""
        return self._call("GET", f"/boxes/{_q(box_id)}/resume")

    def clone(self, box_id: str, *, slug: Optional[str] = None) -> Box:
        """Copy-on-write clone of a live box on the same host."""
        return self._call("POST", f"/boxes/{_q(box_id)}/clone", _clean({"slug": slug}))

    def rightsize(self, box_id: Optional[str] = None) -> Dict[str, Any]:
        """Right-sizing suggestion for one box (or all running boxes)."""
        return self._call("GET", f"/boxes/{_q(box_id)}/rightsize" if box_id else "/rightsize")

    # -- v1.7: supervised app, gateway URLs, URL tokens, wake settings ------------
    def set_app(self, box_id: str, start: str, *, repo: Optional[str] = None, ref: Optional[str] = None,
                install: Optional[str] = None, port: Optional[int] = None, ready_http: Optional[str] = None,
                ready_tcp: bool = False, restart: Optional[str] = None, env: Optional[Mapping[str, str]] = None,
                workdir: Optional[str] = None, backoff_max_s: Optional[int] = None, label: Optional[str] = None) -> Dict[str, Any]:
        """Declare the box's long-running app: Boxmes clones ``repo``, runs ``install`` once, starts
        ``start``, restarts it on crash (``restart`` = always | on-failure | never), starts it again after
        wake / restore / clone and gates gateway traffic to ``port`` until it is ready. ``port`` is also the box's
        primary URL (``https://<name>.<domain>/``); ``label`` names it for ``<name>-<label>``. Returns ``{spec, status}``."""
        ready = {"http": ready_http} if ready_http else ({"tcp": True} if ready_tcp else None)
        return self._call("PUT", f"/boxes/{_q(box_id)}/app", _clean({
            "start": start, "repo": repo, "ref": ref, "install": install, "port": port, "ready": ready,
            "restart": restart, "env": dict(env) if env else None, "workdir": workdir, "backoff_max_s": backoff_max_s,
            "label": label}))

    def app(self, box_id: str) -> Dict[str, Any]:
        """App spec + live status: state (cloning|installing|starting|ready|backoff|exited|stopped|sleeping),
        ready, restarts, last_exit, started_at, supervisor (boxd | script)."""
        return self._call("GET", f"/boxes/{_q(box_id)}/app")

    def restart_app(self, box_id: str) -> Dict[str, Any]:
        return self._call("POST", f"/boxes/{_q(box_id)}/app/restart", {})

    def delete_app(self, box_id: str) -> Dict[str, Any]:
        return self._call("DELETE", f"/boxes/{_q(box_id)}/app")

    def app_logs(self, box_id: str, offset: int = -1, max_bytes: int = 16384) -> Dict[str, Any]:
        """App output ``{data, offset, truncated}``; pass the returned ``offset`` to read only new output."""
        return self._call("GET", f"/boxes/{_q(box_id)}/app/logs", params={"offset": offset, "max": max_bytes})

    def ports(self, box_id: str) -> Dict[str, Any]:
        """Every exposed port with its public ``url``, ``kind``, ``access``, stable ``gateway_url``
        (v1.9 readable: ``https://<name>.<domain>/`` for the primary port, ``https://<name>-<label>.<domain>/``
        for others), ``label``, ``primary`` and the legacy ``alias_url``; plus the box ``name`` and ``primary_port``."""
        return self._call("GET", f"/boxes/{_q(box_id)}/ports")

    def expose(self, box_id: str, port: int, label: Optional[str] = None) -> Dict[str, Any]:
        """Expose a port; ``label`` (e.g. "api") names it in its URL ``<name>-<label>.<domain>``."""
        return self._call("POST", f"/boxes/{_q(box_id)}/ports", _clean({"port": port, "label": label}))

    def create_url_token(self, box_id: str, port: int, *, ttl_s: Optional[int] = None, label: Optional[str] = None,
                         private: Optional[bool] = None) -> Dict[str, Any]:
        """Issue a scoped, expiring, revocable token for one box port. The response carries ``token``
        (shown once) and ``url`` (gateway URL + ``?token=``); ``private`` (default True) makes the port
        require a token."""
        return self._call("POST", f"/boxes/{_q(box_id)}/ports/{int(port)}/tokens", _clean({"ttl_s": ttl_s, "label": label, "private": private}))

    def url_tokens(self, box_id: str, port: int) -> Dict[str, Any]:
        return self._call("GET", f"/boxes/{_q(box_id)}/ports/{int(port)}/tokens")

    def revoke_url_token(self, box_id: str, port: int, token_id: str) -> Dict[str, Any]:
        return self._call("DELETE", f"/boxes/{_q(box_id)}/ports/{int(port)}/tokens/{_q(token_id)}")

    def set_port_access(self, box_id: str, port: int, access: str) -> Dict[str, Any]:
        """``access`` = "public" (gateway URL works without a token) or "token"."""
        return self._call("PUT", f"/boxes/{_q(box_id)}/ports/{int(port)}", {"access": access})

    def set_port_label(self, box_id: str, port: int, label: str) -> Dict[str, Any]:
        """v1.9: name a port in its gateway URL (``https://<name>-<label>.<domain>/``); returns the port view."""
        return self._call("PUT", f"/boxes/{_q(box_id)}/ports/{int(port)}", {"label": label})

    def rename_url(self, box_id: str, name: str) -> Box:
        """v1.9: set the box's readable gateway name (``https://<name>.<domain>/``). Taken or reserved names
        raise an error whose ``next`` suggests a free one; the old name stops answering, the alias keeps working."""
        return self._call("PATCH", f"/boxes/{_q(box_id)}", {"subdomain": name})

    def set_wake_on_request(self, box_id: str, on: bool) -> Box:
        """Whether a request to the box's gateway URL wakes it while it sleeps (default on)."""
        return self._call("PATCH", f"/boxes/{_q(box_id)}", {"wake_on_request": bool(on)})

    def capabilities(self) -> Dict[str, Any]:
        """Lifecycle flags per provider: memory_pause, wake_on_http_native, wake_via_gateway, fork,
        inbound_http, max_runtime, private_preview."""
        return self._call("GET", "/capabilities")

    def gateway(self, check: bool = False) -> Dict[str, Any]:
        """Gateway domain, box URL pattern (v1.9 https://<name>.<domain>/, label_pattern, alias_pattern), reserved
        subdomains and provider-preview policy; ``check=True`` probes the public URL."""
        return self._call("GET", "/gateway" + ("?check=1" if check else ""))

    # -- v1.10 access: tickets, TCP forward, SSH gateway, durable terminal ------
    def access(self, box_id: str) -> Dict[str, Any]:
        """How to reach the box beyond HTTP: ``commands`` (box forward / box ssh / ssh-config), the
        WebSocket endpoints (``tcp.url``, ``terminal.url``, ``ssh.url``), allowed TCP ports, terminal
        sessions and the SSH gateway host key (``ssh.known_hosts``)."""
        return self._call("GET", f"/boxes/{_q(box_id)}/access")

    def ticket(self, box_id: str, purpose: str, *, port: Optional[int] = None, ttl_s: Optional[int] = None,
               session_id: Optional[str] = None, allow: Optional[bool] = None) -> Dict[str, Any]:
        """Single-use access ticket (``purpose`` = "terminal" | "tcp" | "ssh"). ``ticket`` (bxa_…) is shown
        once with ``url`` = the WebSocket to open (``…&ticket=``); redeem it before ``expires_at``
        (default 60 s). tcp needs ``port``; ``allow=True`` adds it to the forward allowlist."""
        return self._call("POST", f"/boxes/{_q(box_id)}/tickets", _clean({"purpose": purpose, "port": port, "ttl_s": ttl_s,
                                                                          "session_id": session_id, "allow": allow}))

    def tickets(self, box_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/boxes/{_q(box_id)}/tickets")

    def revoke_ticket(self, box_id: str, ticket_id: str = "all") -> Dict[str, Any]:
        """Revoke one ticket (or "all"); sessions opened with it close within a second."""
        return self._call("DELETE", f"/boxes/{_q(box_id)}/tickets/{_q(ticket_id)}")

    def allow_forward_port(self, box_id: str, port: int) -> Dict[str, Any]:
        """Add an in-box port to the TCP forward allowlist (exposed ports and 22 always are)."""
        return self._call("POST", f"/boxes/{_q(box_id)}/forward-ports", {"port": int(port)})

    def terminals(self, box_id: str) -> Dict[str, Any]:
        """Durable terminal sessions of the box (``items``: id, viewers, cols, rows, expires_at…)."""
        return self._call("GET", f"/boxes/{_q(box_id)}/terminals")

    def kill_terminal(self, box_id: str, session_id: str = "all") -> Dict[str, Any]:
        return self._call("DELETE", f"/boxes/{_q(box_id)}/terminals/{_q(session_id)}")

    def ssh_info(self) -> Dict[str, Any]:
        """SSH gateway host key (known_hosts line + fingerprint), direct listener, ProxyCommand."""
        return self._call("GET", "/ssh")

    def ssh_keys(self) -> Dict[str, Any]:
        return self._call("GET", "/ssh/keys")

    def add_ssh_key(self, public_key: str, name: Optional[str] = None) -> Dict[str, Any]:
        """Register a public key for the direct SSH listener (``ssh <box-name>@ssh.<domain>``)."""
        return self._call("POST", "/ssh/keys", _clean({"public_key": public_key, "name": name}))

    def delete_ssh_key(self, key_id: str) -> Dict[str, Any]:
        return self._call("DELETE", f"/ssh/keys/{_q(key_id)}")

    # -- v1.11 access P1: SSH certificates, browser (CDP), desktop (VNC) ------------
    def ssh_cert(self, box_id: str, public_key: str, ttl_s: Optional[int] = None) -> Dict[str, Any]:
        """Short-lived SSH user certificate for one box (``ttl_s`` ≤ 43200). Save ``certificate`` as
        ``<key>-cert.pub``; it authenticates without an API key (``ProxyCommand box ssh-proxy --anon %h``
        or the direct listener). Revoke with ``revoke_ticket(box_id, cert["id"])``."""
        return self._call("POST", "/ssh/certs", _clean({"box": box_id, "public_key": public_key, "ttl_s": ttl_s}))

    def browser(self, box_id: str, *, ttl_s: Optional[int] = None, headless: Optional[bool] = None) -> Dict[str, Any]:
        """Start (or reuse) Chromium in the box; returns ``cdp_url`` for Playwright
        ``chromium.connect_over_cdp(cdp_url)`` / puppeteer ``connect({browserWSEndpoint})``
        (reusable until ``expires_at``, default 1 h), ``http_url``, ``version``, ``started``, ``start_ms``."""
        return self._call("POST", f"/boxes/{_q(box_id)}/browser", _clean({"ttl_s": ttl_s, "headless": headless}))

    def cdp_url(self, box_id: str, ttl_s: Optional[int] = None) -> str:
        """Just the CDP WebSocket URL of the box's browser (starts it when needed)."""
        r = self.browser(box_id, ttl_s=ttl_s)
        if inspect.isawaitable(r):
            async def _u() -> str:
                return (await r)["cdp_url"]
            return _u()  # type: ignore[return-value]
        return r["cdp_url"]

    def connect_playwright(self, playwright: Any, box_id: str, ttl_s: Optional[int] = None) -> Any:
        """``browser = bx.connect_playwright(p, box_id)`` with ``sync_playwright()`` (or await it with
        the async API): Playwright's Chromium attached to the box's browser over CDP."""
        u = self.cdp_url(box_id, ttl_s)
        if inspect.isawaitable(u):
            async def _c() -> Any:
                return await playwright.chromium.connect_over_cdp(await u)
            return _c()
        return playwright.chromium.connect_over_cdp(u)

    def browser_status(self, box_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/boxes/{_q(box_id)}/browser")

    def stop_browser(self, box_id: str) -> Dict[str, Any]:
        return self._call("DELETE", f"/boxes/{_q(box_id)}/browser")

    def desktop(self, box_id: str, *, width: Optional[int] = None, height: Optional[int] = None,
                view_only: Optional[bool] = None, ttl_s: Optional[int] = None) -> Dict[str, Any]:
        """Start the desktop (Xvfb + window manager + x11vnc) and get a single-use ``viewer_url``
        (noVNC page) and ``vnc_url`` (RFB over WebSocket)."""
        return self._call("POST", f"/boxes/{_q(box_id)}/desktop", _clean({"width": width, "height": height, "view_only": view_only, "ttl_s": ttl_s}))

    def desktop_status(self, box_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/boxes/{_q(box_id)}/desktop")

    def stop_desktop(self, box_id: str) -> Dict[str, Any]:
        return self._call("DELETE", f"/boxes/{_q(box_id)}/desktop")

    def share_desktop(self, box_id: str, *, ttl_s: int = 3600, view_only: bool = True) -> Dict[str, Any]:
        """View-only (default) share link ``url`` (iframe-able, TTL 60 s … 24 h, reusable until revoked)."""
        return self._call("POST", f"/boxes/{_q(box_id)}/desktop/shares", {"ttl_s": ttl_s, "view_only": view_only})

    def desktop_shares(self, box_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/boxes/{_q(box_id)}/desktop/shares")

    def revoke_desktop_shares(self, box_id: str, share_id: str = "all") -> Dict[str, Any]:
        """Revoke one share link (or "all"): viewers are disconnected, the link answers 410."""
        return self._call("DELETE", f"/boxes/{_q(box_id)}/desktop/shares/{_q(share_id)}")

    # -- misc ----------------------------------------------------------------
    def templates(self) -> Dict[str, List[Template]]:
        return self._call("GET", "/templates")

    def overview(self) -> Dict[str, Any]:
        return self._call("GET", "/overview")

    def snippet(self, agent_id: str, kind: Optional[str] = None, lang: Optional[str] = None) -> Snippet:
        return self._call("GET", f"/agents/{_q(agent_id)}/snippet", params={"kind": kind, "lang": lang})

    # admin
    def create_agent(self, name: str, kind: str = "custom", **fields: Any) -> Agent:
        return self._call("POST", "/agents", {"name": name, "kind": kind, **fields})

    def create_key(self, agent_id: Optional[str] = None, name: str = "sdk", scopes: Optional[List[str]] = None, *,
                   expires_in_days: Optional[int] = None, expires_at: Optional[str] = None,
                   workspace_id: Optional[str] = None) -> ApiKey:
        """Create an API key (the secret ``key`` is returned once). ``agent_id=None`` from a workspace
        caller makes a v2.0 workspace key; its ``scopes`` are among boxes:read, boxes:write, exec,
        secrets:read, secrets:write, billing:read, admin (default boxes:read+boxes:write+exec).
        Expiry: ``expires_in_days`` or ``expires_at`` (RFC3339, future). ``workspace_id``: platform callers only."""
        return self._call("POST", "/keys", _clean({"agent_id": agent_id, "name": name, "scopes": scopes,
                                                   "expires_in_days": expires_in_days, "expires_at": expires_at,
                                                   "workspace_id": workspace_id}))

    def list_keys(self) -> Dict[str, List[ApiKey]]:
        return self._call("GET", "/keys")

    def revoke_key(self, key_id: str) -> Dict[str, Any]:
        return self._call("DELETE", f"/keys/{_q(key_id)}")

    # -- v2.0 tenancy: account, workspaces, members, invites ---------------------
    # Session endpoints (me, switch_workspace, create_workspace, accept_invite) need a
    # session token ``bxs_…`` as api_key; workspace routes also accept a workspace key.
    def me(self) -> Me:
        """Signed-in user, current workspace, role and permissions."""
        return self._call("GET", "/auth/me")

    def switch_workspace(self, workspace_id: str) -> Me:
        """Point the session at another workspace the user belongs to (404 if not a member)."""
        return self._call("POST", "/auth/workspace", {"workspace_id": workspace_id})

    def list_workspaces(self) -> Dict[str, List[Workspace]]:
        """Workspaces of the signed-in user, each with ``role``."""
        return self._call("GET", "/workspaces")

    def create_workspace(self, name: str) -> Workspace:
        """New workspace owned by the caller (plan = instance default). Does not switch the session."""
        return self._call("POST", "/workspaces", {"name": name})

    def get_workspace(self) -> Workspace:
        """Current workspace with ``role``, ``plan``, effective ``quota``, ``permissions``, ``member_count``."""
        return self._call("GET", "/workspaces/current")

    def rename_workspace(self, name: str) -> Workspace:
        return self._call("PATCH", "/workspaces/current", {"name": name})

    def workspace_usage(self) -> Usage:
        """Plan, effective quota and current usage of the workspace."""
        return self._call("GET", "/workspaces/current/usage")

    def workspace_audit(self, *, actor: Optional[str] = None, type: Optional[str] = None, box: Optional[str] = None,
                        agent: Optional[str] = None, limit: Optional[int] = None, actor_kind: Optional[str] = None,
                        types: Optional[Iterable[str]] = None, ip: Optional[str] = None, q: Optional[str] = None,
                        from_: Optional[str] = None, to: Optional[str] = None, before: Optional[str] = None) -> Dict[str, Any]:
        """Workspace audit log (``audit:read``: owner, admin, auditor), newest first.

        v2.2: each item adds ``actor_kind``, ``actor_label``, ``ip``, ``target``, ``outcome``.
        Page with ``before=<next_cursor>``; ``from_``/``to`` take RFC 3339 or YYYY-MM-DD."""
        return self._call("GET", "/workspaces/current/audit", params=_audit_params(locals()))

    def export_audit(self, format: str = "csv", **filters: Any) -> str:
        """Export the audit log (oldest first, ≤ 50 000 rows) as CSV or NDJSON (``format="json"``) text.
        Accepts the filters of :meth:`workspace_audit` (except ``before``/``limit``)."""
        params = _audit_params(filters)
        params["format"] = format
        return self._call("GET", "/workspaces/current/audit/export", params=params, raw=True)

    def plans(self) -> Dict[str, List[Dict[str, Any]]]:
        """Built-in plans and their quotas (no auth)."""
        return self._call("GET", "/plans")

    def list_members(self) -> Dict[str, List[Member]]:
        return self._call("GET", "/workspaces/current/members")

    def update_member_role(self, user_id: str, role: str) -> Member:
        """Role: owner | admin | developer | billing | viewer | auditor (owner role: owners only)."""
        return self._call("PATCH", f"/workspaces/current/members/{_q(user_id)}", {"role": role})

    def remove_member(self, user_id: str) -> Dict[str, Any]:
        """Remove a member (``members:write``), or leave the workspace with your own user id."""
        return self._call("DELETE", f"/workspaces/current/members/{_q(user_id)}")

    def create_invite(self, email: str, role: str = "developer") -> WorkspaceInvite:
        """Invite an email into the current workspace (7 days). ``invite_url`` is returned once."""
        return self._call("POST", "/workspaces/current/invites", {"email": email, "role": role})

    def list_invites(self) -> Dict[str, List[WorkspaceInvite]]:
        return self._call("GET", "/workspaces/current/invites")

    def revoke_invite(self, invite_id: str) -> Dict[str, Any]:
        return self._call("DELETE", f"/workspaces/current/invites/{_q(invite_id)}")

    def get_invite(self, token: str) -> InvitePreview:
        """Preview an invite by its ``bxi_…`` token (no auth needed)."""
        return self._call("GET", f"/workspace-invites/{_q(token)}")

    def accept_invite(self, token: str) -> Me:
        """Join the invited workspace (session of the invited email); it becomes the current workspace."""
        return self._call("POST", f"/workspace-invites/{_q(token)}/accept", {})

    # platform admin
    def admin_workspaces(self) -> Dict[str, List[Workspace]]:
        return self._call("GET", "/admin/workspaces")

    def admin_update_workspace(self, workspace_id: str, *, plan: Optional[str] = None,
                               quota_overrides: Optional[Mapping[str, Any]] = None, status: Optional[str] = None,
                               name: Optional[str] = None) -> Workspace:
        """Set plan (free | pro | team | unlimited), quota_overrides, status (active | suspended) or name."""
        return self._call("PATCH", f"/admin/workspaces/{_q(workspace_id)}",
                          _clean({"plan": plan, "quota_overrides": quota_overrides, "status": status, "name": name}))

    # -- v2.1 billing: prepaid credit wallet (1 credit = $0.01) -------------
    def billing(self) -> BillingView:
        """Wallet of the current workspace: balance, free credit, runway, auto top-up, top-up tier, packs, plan prices.
        ``enabled`` is False when the instance runs without billing (self-host); ``billable`` False on the unlimited plan."""
        return self._call("GET", "/billing")

    def checkout(self, pack: Union[str, int, None] = None, *, plan: Optional[str] = None,
                 success_url: Optional[str] = None, return_url: Optional[str] = None) -> Checkout:
        """Start a payment: a credit ``pack`` (5 | 20 | 50 | 100 | 500 USD) **or** a monthly ``plan`` (pro | team).
        Send the user to ``url``; the credit arrives with the provider's webhook (``status`` "succeeded" = already
        credited, fake provider). Needs ``billing:write``."""
        if (pack is None) == (plan is None):
            raise ValueError("checkout: pass exactly one of pack= or plan=")
        return self._call("POST", "/billing/checkout", _clean({"pack": None if pack is None else str(pack), "plan": plan,
                                                                "success_url": success_url, "return_url": return_url}))

    def set_auto_topup(self, enabled: bool = True, *, threshold_usd: float = 0, amount_usd: float = 0,
                       low_balance_usd: Optional[float] = None) -> BillingView:
        """Charge the saved payment method ``amount_usd`` (5..1000) when the balance drops below ``threshold_usd``.
        ``low_balance_usd`` sets the low-balance alert (0 = 20 % of the last top-up). Returns the wallet."""
        return self._call("PUT", "/billing/auto-topup", _clean({"enabled": enabled, "threshold_usd": threshold_usd,
                                                                 "amount_usd": amount_usd, "low_balance_usd": low_balance_usd}))

    def transactions(self, *, type: Optional[str] = None, from_: Optional[str] = None, to: Optional[str] = None,
                     limit: Optional[int] = None) -> Dict[str, List[CreditTx]]:
        """Credit ledger, newest first: topup | usage | grant | refund | adjust | expire (limit ≤ 1000, default 100)."""
        return self._call("GET", "/billing/transactions", params={"type": type, "from": from_, "to": to, "limit": limit})

    def invoices(self) -> Dict[str, List[Invoice]]:
        """Invoices issued by the payment provider (merchant of record), with a PDF ``url`` when available."""
        return self._call("GET", "/billing/invoices")

    def portal(self, return_url: Optional[str] = None) -> Portal:
        """Customer-portal link (cards, receipts, subscription). 404 until the workspace paid once."""
        return self._call("POST", "/billing/portal", _clean({"return_url": return_url}))

    def grant_credits(self, workspace_id: str, amount_usd: float, reason: str, *, type: Optional[str] = None,
                      expires_in_days: Optional[int] = None, idempotency_key: Optional[str] = None) -> CreditTx:
        """Platform admin: add (``amount_usd`` > 0 → grant) or remove (< 0 → adjust) credit; ``type="topup"`` records an
        offline payment that counts toward the top-up tier. ``idempotency_key`` makes retries safe."""
        h = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._call("POST", f"/admin/workspaces/{_q(workspace_id)}/credits",
                          _clean({"amount_usd": amount_usd, "reason": reason, "type": type,
                                  "expires_in_days": expires_in_days, "idempotency_key": idempotency_key}), headers=h)

    admin_grant_credits = grant_credits

    # -- v2.2 trust & safety (M18) -------------------------------------------
    def report_abuse(self, kind: str, detail: str, *, url: Optional[str] = None, box_id: Optional[str] = None,
                     email: Optional[str] = None) -> Dict[str, Any]:
        """Public abuse form (no auth needed): kind mining | port_scan | smtp | phishing | malware | other.
        Returns ``{id, status: "received"}``."""
        return self._call("POST", "/abuse/reports", _clean({"kind": kind, "detail": detail, "url": url, "box_id": box_id, "email": email}))

    def suspend_workspace(self, workspace_id: str, reason: str, *, keep_boxes: bool = False,
                          report_id: Optional[str] = None, notify_owner: Optional[bool] = None) -> Dict[str, Any]:
        """Platform admin kill switch: suspend the workspace and sleep its running boxes → ``{workspace, boxes_slept}``."""
        return self._call("POST", f"/admin/workspaces/{_q(workspace_id)}/suspend",
                          _clean({"reason": reason, "keep_boxes": keep_boxes or None, "report_id": report_id, "notify_owner": notify_owner}))

    def unsuspend_workspace(self, workspace_id: str, note: Optional[str] = None) -> Dict[str, Any]:
        """Platform admin: lift the kill switch (boxes stay asleep until woken)."""
        return self._call("POST", f"/admin/workspaces/{_q(workspace_id)}/unsuspend", _clean({"note": note}))

    def abuse_reports(self, *, status: Optional[str] = None, workspace_id: Optional[str] = None,
                      limit: Optional[int] = None) -> Dict[str, List[Dict[str, Any]]]:
        """Platform admin: abuse report queue, newest first (status open | actioned | dismissed)."""
        return self._call("GET", "/admin/abuse/reports", params={"status": status, "workspace_id": workspace_id, "limit": limit})

    def abuse_report(self, report_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/admin/abuse/reports/{_q(report_id)}")

    def resolve_abuse_report(self, report_id: str, action: str, note: Optional[str] = None) -> Dict[str, Any]:
        """Platform admin: action dismiss | noted | sleep_box | terminate_box | suspend_workspace."""
        return self._call("POST", f"/admin/abuse/reports/{_q(report_id)}/resolve", _clean({"action": action, "note": note}))

    # -- v2.4 in-app feedback inbox (temporary developer tool) --------------
    def send_feedback(self, title: str, *, kind: str = "bug", body: Optional[str] = None,
                      context: Optional[Dict[str, Any]] = None, images: Optional[List[Dict[str, str]]] = None) -> Dict[str, Any]:
        """Send a report (kind bug | idea | request; images ``[{"mime", "data": base64}]``, at most 3).
        Enabled per BOXMES_FEEDBACK (default: platform admins only). Returns ``{id, status, images}``."""
        return self._call("POST", "/feedback", _clean({"kind": kind, "title": title, "body": body, "context": context, "images": images}))

    def feedback_list(self, *, status: Optional[str] = None, since: Optional[str] = None,
                      limit: Optional[int] = None, offset: Optional[int] = None) -> Dict[str, List[Dict[str, Any]]]:
        """Platform admin: feedback inbox, newest first (status new | in_progress | done; no image bytes)."""
        return self._call("GET", "/admin/feedback", params={"status": status, "since": since, "limit": limit, "offset": offset})

    def feedback(self, feedback_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/admin/feedback/{_q(feedback_id)}")

    def update_feedback(self, feedback_id: str, *, status: Optional[str] = None, note: Optional[str] = None) -> Dict[str, Any]:
        """Platform admin: set status and/or the reply note."""
        return self._call("PATCH", f"/admin/feedback/{_q(feedback_id)}", _clean({"status": status, "note": note}))

    def export_feedback(self, *, status: Optional[str] = None, since: Optional[str] = None,
                        limit: Optional[int] = None, offset: Optional[int] = None) -> Dict[str, Any]:
        """Platform admin: reports with images as base64 → ``{exported_at, count, items}`` (back up before a redeploy)."""
        return self._call("GET", "/admin/feedback/export", params={"status": status, "since": since, "limit": limit, "offset": offset})

    # -- v2.4 growth (M17): waitlist, referrals, invite campaigns, funnel ----
    def join_waitlist(self, email: str, *, note: Optional[str] = None, ref: Optional[str] = None,
                      utm_source: Optional[str] = None, utm_medium: Optional[str] = None,
                      utm_campaign: Optional[str] = None) -> Dict[str, Any]:
        """Join the waitlist (no auth) → ``{position, total, token, ref_code, share_url, referrals}``."""
        return self._call("POST", "/waitlist", _clean({"email": email, "note": note, "ref": ref, "utm_source": utm_source,
                                                       "utm_medium": utm_medium, "utm_campaign": utm_campaign}))

    def waitlist_status(self, token: str) -> Dict[str, Any]:
        """Waitlist position by the status token of the join answer (no auth)."""
        return self._call("GET", "/waitlist/me", params={"token": token})

    def my_referrals(self) -> Dict[str, Any]:
        """Signed-in user: referral code, link, referred accounts and rewards."""
        return self._call("GET", "/referrals/me")

    def platform_invites(self) -> Dict[str, List[Dict[str, Any]]]:
        """Platform admin: invite codes with redemptions and per-code funnel ``stats``."""
        return self._call("GET", "/admin/invites")

    def create_platform_invite(self, *, code: Optional[str] = None, max_uses: Optional[int] = None,
                               expires_in_hours: Optional[int] = None, note: Optional[str] = None,
                               email: Optional[str] = None, campaign: Optional[str] = None,
                               channel: Optional[str] = None) -> Dict[str, Any]:
        """Platform admin: one invite code (optionally mailed), tagged with a campaign / channel."""
        return self._call("POST", "/admin/invites", _clean({"code": code, "max_uses": max_uses, "expires_in_hours": expires_in_hours,
                                                            "note": note, "email": email, "campaign": campaign, "channel": channel}))

    def bulk_invites(self, count: int, *, campaign: Optional[str] = None, channel: Optional[str] = None,
                     max_uses: Optional[int] = None, expires_in_hours: Optional[int] = None,
                     note: Optional[str] = None) -> Dict[str, Any]:
        """Platform admin: N codes (1..1000) for a campaign → ``{count, codes}``."""
        return self._call("POST", "/admin/invites/bulk", _clean({"count": count, "campaign": campaign, "channel": channel,
                                                                 "max_uses": max_uses, "expires_in_hours": expires_in_hours, "note": note}))

    def email_invites(self, emails: Union[Iterable[str], str], *, campaign: Optional[str] = None,
                      channel: Optional[str] = None, expires_in_hours: Optional[int] = None,
                      note: Optional[str] = None) -> Dict[str, Any]:
        """Platform admin: one single-use code per address, mailed when a transport is configured
        (otherwise ``email_not_configured: true`` and the codes are returned to hand out)."""
        body: Dict[str, Any] = {"campaign": campaign, "channel": channel, "expires_in_hours": expires_in_hours, "note": note}
        if isinstance(emails, str):
            body["text"] = emails
        else:
            body["emails"] = list(emails)
        return self._call("POST", "/admin/invites/email", _clean(body))

    def admin_waitlist(self, *, sort: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]:
        """Platform admin: waitlist with position + referral counts (sort ``joined`` | ``referrals``)."""
        return self._call("GET", "/admin/waitlist", params={"sort": sort})

    def invite_waitlist(self, *, emails: Optional[Iterable[str]] = None, count: Optional[int] = None,
                        sort: Optional[str] = None, expires_in_hours: Optional[int] = None,
                        campaign: Optional[str] = None, channel: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]:
        """Platform admin: mail single-use codes to chosen waitlist emails or the first N not yet invited."""
        return self._call("POST", "/admin/waitlist/invite", _clean({"emails": list(emails) if emails is not None else None, "count": count,
                                                                    "sort": sort, "expires_in_hours": expires_in_hours,
                                                                    "campaign": campaign, "channel": channel}))

    def remove_from_waitlist(self, email: str) -> Dict[str, Any]:
        return self._call("DELETE", f"/admin/waitlist/{_q(email)}")

    def growth_funnel(self, *, campaign: Optional[str] = None, channel: Optional[str] = None,
                      from_: Optional[str] = None, to: Optional[str] = None) -> Dict[str, Any]:
        """Platform admin: issued → signed up → verified → first box → retained 7 days → paid."""
        return self._call("GET", "/admin/growth/funnel", params={"campaign": campaign, "channel": channel, "from": from_, "to": to})

    def growth_campaigns(self, *, from_: Optional[str] = None, to: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]:
        """Platform admin: campaign × channel rows with funnel counts."""
        return self._call("GET", "/admin/growth/campaigns", params={"from": from_, "to": to})

    def growth_referrals(self, *, limit: Optional[int] = None) -> Dict[str, List[Dict[str, Any]]]:
        """Platform admin: referral leaderboard."""
        return self._call("GET", "/admin/growth/referrals", params={"limit": limit})

    # -- v2.2 customer webhooks (M19) ---------------------------------------
    def webhook_event_types(self) -> Dict[str, List[Dict[str, Any]]]:
        """Event types an endpoint can subscribe to (exact, ``"<group>.*"`` or ``"*"``)."""
        return self._call("GET", "/webhooks/event-types")

    def list_webhooks(self) -> Dict[str, List[Dict[str, Any]]]:
        """Webhook endpoints of the workspace (``webhooks:write``: owner, admin)."""
        return self._call("GET", "/webhooks")

    def create_webhook(self, url: str, events: Iterable[str], *, description: Optional[str] = None,
                       enabled: Optional[bool] = None) -> Dict[str, Any]:
        """Register an https endpoint. The answer carries ``secret`` (``whsec_…``) once — store it to verify deliveries."""
        return self._call("POST", "/webhooks", _clean({"url": url, "events": list(events), "description": description, "enabled": enabled}))

    def get_webhook(self, webhook_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/webhooks/{_q(webhook_id)}")

    def update_webhook(self, webhook_id: str, *, url: Optional[str] = None, events: Optional[Iterable[str]] = None,
                       description: Optional[str] = None, enabled: Optional[bool] = None) -> Dict[str, Any]:
        """Change url / events / description; ``enabled=False`` pauses, ``enabled=True`` re-enables (resets failures)."""
        return self._call("PATCH", f"/webhooks/{_q(webhook_id)}", _clean({"url": url, "events": list(events) if events is not None else None,
                                                                         "description": description, "enabled": enabled}))

    def delete_webhook(self, webhook_id: str) -> Any:
        return self._call("DELETE", f"/webhooks/{_q(webhook_id)}")

    def rotate_webhook_secret(self, webhook_id: str) -> Dict[str, Any]:
        """New ``secret``; the previous one keeps signing (second ``v1=``) for 24 h."""
        return self._call("POST", f"/webhooks/{_q(webhook_id)}/rotate-secret")

    def test_webhook(self, webhook_id: str, event: Optional[str] = None) -> Dict[str, Any]:
        """Send one signed sample event now → the delivery (one attempt)."""
        return self._call("POST", f"/webhooks/{_q(webhook_id)}/test", _clean({"event": event}))

    def webhook_deliveries(self, webhook_id: str, *, status: Optional[str] = None, event: Optional[str] = None,
                           limit: Optional[int] = None) -> Dict[str, List[Dict[str, Any]]]:
        """Delivery log, newest first (status pending | retrying | succeeded | failed)."""
        return self._call("GET", f"/webhooks/{_q(webhook_id)}/deliveries", params={"status": status, "event": event, "limit": limit})

    def webhook_delivery(self, delivery_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/webhooks/deliveries/{_q(delivery_id)}")

    def redeliver_webhook(self, delivery_id: str) -> Dict[str, Any]:
        """Send a past delivery again now (same event id, new delivery)."""
        return self._call("POST", f"/webhooks/deliveries/{_q(delivery_id)}/redeliver")

    # -- v2.2 infra: provider accounts (platform admin) ---------------------
    def admin_providers(self) -> Dict[str, Any]:
        """KPI summary + one row per provider (accounts, balance, spend, runway, alerts)."""
        return self._call("GET", "/admin/providers")

    def admin_provider(self, provider: str) -> Dict[str, Any]:
        return self._call("GET", f"/admin/providers/{_q(provider)}")

    def list_provider_accounts(self, provider: str, *, archived: bool = False) -> Dict[str, List[Dict[str, Any]]]:
        return self._call("GET", f"/admin/providers/{_q(provider)}/accounts", params={"archived": "1"} if archived else None)

    def get_provider_account(self, provider: str, account_id: str) -> Dict[str, Any]:
        return self._call("GET", f"/admin/providers/{_q(provider)}/accounts/{_q(account_id)}")

    def validate_provider_account(self, provider: str, token: str, *, external_id: Optional[str] = None) -> Dict[str, Any]:
        """Check a key without saving it (ok, error_class, duplicates)."""
        return self._call("POST", f"/admin/providers/{_q(provider)}/accounts/validate", _clean({"token": token, "external_id": external_id}))

    def create_provider_account(self, provider: str, label: str, token: str, **fields: Any) -> Dict[str, Any]:
        """Add an account. fields: priority, weight, regions, external_id, currency, balance, spend_cap_day, limits, …"""
        return self._call("POST", f"/admin/providers/{_q(provider)}/accounts", {"label": label, "token": token, **fields})

    def update_provider_account(self, provider: str, account_id: str, **fields: Any) -> Dict[str, Any]:
        """Merge-patch: scheduling, manual balance / credit / limits / dates, caps, thresholds."""
        return self._call("PATCH", f"/admin/providers/{_q(provider)}/accounts/{_q(account_id)}", dict(fields))

    def rotate_provider_account(self, provider: str, account_id: str, token: str, *, external_id: Optional[str] = None) -> Dict[str, Any]:
        return self._call("POST", f"/admin/providers/{_q(provider)}/accounts/{_q(account_id)}/rotate", _clean({"token": token, "external_id": external_id}))

    def test_provider_account(self, provider: str, account_id: str) -> Dict[str, Any]:
        return self._call("POST", f"/admin/providers/{_q(provider)}/accounts/{_q(account_id)}/test")

    def set_provider_account_state(self, provider: str, account_id: str, action: str) -> Dict[str, Any]:
        """action: enable | disable | drain | undrain | reset."""
        return self._call("POST", f"/admin/providers/{_q(provider)}/accounts/{_q(account_id)}/{_q(action)}")

    def delete_provider_account(self, provider: str, account_id: str, *, force: bool = False, reason: Optional[str] = None, purge: bool = False) -> Any:
        params = _clean({"force": "1" if force else None, "reason": reason, "purge": "1" if purge else None})
        return self._call("DELETE", f"/admin/providers/{_q(provider)}/accounts/{_q(account_id)}", params=params or None)

    def provider_strategy(self, provider: str) -> Dict[str, Any]:
        return self._call("GET", f"/admin/providers/{_q(provider)}/strategy")

    def set_provider_strategy(self, provider: str, strategy: str = "", *, sticky_minutes: int = 0,
                              failover_across_accounts: Optional[bool] = None) -> Dict[str, Any]:
        """strategy: priority | weighted | round_robin | least_used | drain_first ("" = default)."""
        return self._call("PUT", f"/admin/providers/{_q(provider)}/strategy",
                          _clean({"strategy": strategy, "sticky_minutes": sticky_minutes, "failover_across_accounts": failover_across_accounts}))

    def infra_alerts(self, status: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]:
        return self._call("GET", "/admin/infra/alerts", params=_clean({"status": status}) or None)

    def ack_infra_alert(self, alert_id: str) -> Dict[str, Any]:
        return self._call("POST", f"/admin/infra/alerts/{_q(alert_id)}/ack")

    # -- v2.2 M29-S: sandbox accounts with several API keys (platform admin) --
    def provider_sandbox_accounts(self, provider: str) -> Dict[str, Any]:
        """Sandbox API tab: per-account concurrency (running / in flight / limit, create rate),
        limit_group / billing_group, credit, and the template matrix
        (templates[t] = available | missing | not_listed | unknown). Sandbox providers only."""
        return self._call("GET", f"/admin/providers/{_q(provider)}/sandbox")

    def sync_account_templates(self, provider: str, account_id: str) -> Dict[str, Any]:
        """Read the account's templates / snapshots from the provider with its own key
        → {templates, added, removed, account}. Providers without a template API → 400."""
        return self._call("POST", f"/admin/providers/{_q(provider)}/accounts/{_q(account_id)}/templates/sync")

    # -- v2.3 M29 phase B: balance history (platform admin) --
    def account_balance_history(self, provider: str, account_id: str, days: int = 7) -> Dict[str, Any]:
        """Balance / spend snapshots of an account (one per poll, oldest first) with
        runway trend: {source, balance_api, stale, balance_error?, points: [{ts, balance,
        balance_usd, spend_per_hour, burn_per_hour_usd, runway_days, stale, …}], …}. days 1..90."""
        return self._call("GET", f"/admin/providers/{_q(provider)}/accounts/{_q(account_id)}/balance/history",
                          params={"days": str(int(days))})

    def provider_balance_history(self, provider: str, days: int = 7) -> Dict[str, Any]:
        """Provider-level aggregate: accounts' snapshots summed per bucket (USD)
        → {bucket_s, accounts, points: [{ts, balance_usd, burn_per_hour_usd, runway_days, accounts, stale_accounts}]}."""
        return self._call("GET", f"/admin/providers/{_q(provider)}/balance/history", params={"days": str(int(days))})

    # -- MCP tool bridge -------------------------------------------------------
    def _mcp_body(self, name: str, arguments: Mapping[str, Any]) -> Dict[str, Any]:
        return {"jsonrpc": "2.0", "id": int(time.time() * 1000), "method": "tools/call",
                "params": {"name": name, "arguments": dict(arguments)}}

    @staticmethod
    def _mcp_result(resp: Mapping[str, Any]) -> Any:
        if resp.get("error"):
            raise BoxmesError(400, "INVALID", resp["error"].get("message", "MCP error"))
        res = resp.get("result") or {}
        out = res.get("structuredContent")
        if out is None:
            text = "".join(c.get("text", "") for c in res.get("content", []))
            try:
                out = _json.loads(text)
            except Exception:
                out = text
        if res.get("isError") and isinstance(out, dict) and "error" in out:
            e = out["error"]
            raise _error_class(0, e.get("code", ""))(400, e.get("code", "INVALID"), e.get("message", ""), e.get("hint", ""),
                            e.get("retry_after_s"), e.get("docs_url"), out)
        return out


def _parse(status: int, ctype: str, body: bytes, raw: bool) -> Any:
    if status >= 300:
        raise _error_from(status, body)
    if raw or "json" not in ctype:
        return body.decode("utf-8", errors="replace")
    return _json.loads(body.decode() or "null")


def _retry_wait(err: BoxmesError, attempt: int) -> float:
    if err.retry_after_s:
        return min(float(err.retry_after_s), 30.0)
    return min(0.5 * (2 ** attempt), 8.0)


class Boxmes(_Base):
    """Synchronous client.

    >>> bx = Boxmes()                       # BOXMES_URL / BOXMES_API_KEY / BOXMES_LANG from env
    >>> box = bx.create_box("python", "task", ttl_seconds=600)
    >>> bx.exec(box["id"], "python3 -c 'print(42)'")["stdout_tail"]
    '42'
    """

    def __init__(self, *args: Any, **kwargs: Any):
        super().__init__(*args, **kwargs)
        self._http = httpx.Client(timeout=self.timeout, trust_env=not self._loopback) if httpx is not None else None
        handlers = [urllib.request.ProxyHandler({})] if self._loopback else []
        self._opener = urllib.request.build_opener(*handlers)

    def close(self) -> None:
        if self._http is not None:
            self._http.close()

    def __enter__(self) -> "Boxmes":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    def _send(self, method: str, url: str, data: Optional[bytes], headers: Dict[str, str]) -> Tuple[int, str, bytes]:
        if self._http is not None:
            r = self._http.request(method, url, content=data, headers=headers)
            return r.status_code, r.headers.get("content-type", ""), r.content
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with self._opener.open(req, timeout=self.timeout) as r:
                return r.status, r.headers.get("Content-Type", ""), r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers.get("Content-Type", ""), e.read()

    def _call(self, method, path, body=None, params=None, headers=None, raw=False):
        url = self._url(path, params)
        data = None
        h = self._headers(headers)
        if body is not None:
            data = _json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        attempt = 0
        while True:
            st, ctype, content = self._send(method, url, data, h)
            try:
                return _parse(st, ctype, content, raw)
            except BoxmesError as e:
                if not e.retryable or attempt >= self.max_retries:
                    raise
                time.sleep(_retry_wait(e, attempt))
                attempt += 1

    # helpers needing post-processing
    def run(self, box_id: str, command: str, *, poll_s: int = 30, **kw: Any) -> Job:
        """Start ``command`` async and long-poll until it finishes."""
        ref = self.exec(box_id, command, async_=True, **kw)
        while True:
            j = self.job(ref["job_id"], wait=poll_s)
            if j["status"] in ("done", "failed"):
                return j

    def call_tool(self, name: str, arguments: Optional[Mapping[str, Any]] = None) -> Any:
        """Execute a Boxmes tool by name (as returned by :func:`as_openai_tools`) through the MCP
        endpoint, so arguments are mapped exactly like the MCP server does."""
        resp = self._call("POST", "/mcp", self._mcp_body(name, arguments or {}))
        return self._mcp_result(resp)


class AsyncBoxmes(_Base):
    """Asynchronous client (httpx.AsyncClient, or urllib in a worker thread)."""

    def __init__(self, *args: Any, **kwargs: Any):
        super().__init__(*args, **kwargs)
        self._http = httpx.AsyncClient(timeout=self.timeout, trust_env=not self._loopback) if httpx is not None else None
        self._sync = None if httpx is not None else Boxmes(*args, **kwargs)

    async def aclose(self) -> None:
        if self._http is not None:
            await self._http.aclose()

    async def __aenter__(self) -> "AsyncBoxmes":
        return self

    async def __aexit__(self, *exc: Any) -> None:
        await self.aclose()

    async def _call(self, method, path, body=None, params=None, headers=None, raw=False):
        if self._http is None:
            return await asyncio.to_thread(self._sync._call, method, path, body, params, headers, raw)  # type: ignore
        url = self._url(path, params)
        h = self._headers(headers)
        data = None
        if body is not None:
            data = _json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        attempt = 0
        while True:
            r = await self._http.request(method, url, content=data, headers=h)
            try:
                return _parse(r.status_code, r.headers.get("content-type", ""), r.content, raw)
            except BoxmesError as e:
                if not e.retryable or attempt >= self.max_retries:
                    raise
                await asyncio.sleep(_retry_wait(e, attempt))
                attempt += 1

    async def run(self, box_id: str, command: str, *, poll_s: int = 30, **kw: Any) -> Job:
        ref = await self.exec(box_id, command, async_=True, **kw)
        while True:
            j = await self.job(ref["job_id"], wait=poll_s)
            if j["status"] in ("done", "failed"):
                return j

    async def call_tool(self, name: str, arguments: Optional[Mapping[str, Any]] = None) -> Any:
        resp = await self._call("POST", "/mcp", self._mcp_body(name, arguments or {}))
        return self._mcp_result(resp)

    if TYPE_CHECKING:  # precise async signatures for type checkers (generated from _Base)
        async def health(self) -> Dict[str, Any]: ...
        async def tools(self, format: str = "openai") -> Any: ...
        async def agent_kinds(self) -> Dict[str, List[AgentKind]]: ...
        async def openapi(self) -> Dict[str, Any]: ...
        async def llms_txt(self, full: bool = False) -> str: ...
        async def errors(self) -> Dict[str, Any]: ...
        async def quote(self, template: Optional[str] = None, lifecycle: Optional[str] = None, *, cpu: Optional[float] = None, ram_mb: Optional[int] = None, disk_gb: Optional[int] = None, **extra: Any) -> Quote: ...
        async def create_box(self, template: Optional[str] = "base", lifecycle: Optional[str] = "session", *, cpu: Optional[float] = None, ram_mb: Optional[int] = None, disk_gb: Optional[int] = None, idempotency_key: Optional[str] = None, wait: bool = True, **extra: Any) -> Box: ...
        async def list_boxes(self, *, status: Optional[str] = None, lifecycle: Optional[str] = None, agent: Optional[str] = None, provider: Optional[str] = None, all: Optional[bool] = None, region: Optional[str] = None, location: Optional[str] = None, workspace: Optional[str] = None) -> Dict[str, List[Box]]: ...
        async def get_box(self, box_id: str) -> Box: ...
        async def delete_box(self, box_id: str) -> Box: ...
        async def sleep(self, box_id: str) -> Box: ...
        async def wake(self, box_id: str) -> Box: ...
        async def box_yaml(self, box_id: str) -> Dict[str, str]: ...
        async def events(self, box_id: str) -> Dict[str, List[Event]]: ...
        async def exec(self, box_id: str, command: str, *, cwd: Optional[str] = None, timeout_s: Optional[int] = None, tail_lines: Optional[int] = None, async_: bool = False) -> Union[ExecResult, JobRef]: ...
        async def exec_batch(self, box_id: str, commands: Iterable[BatchCommand], *, stop_on_error: bool = True, cwd: Optional[str] = None, timeout_s: Optional[int] = None, tail_lines: Optional[int] = None) -> BatchResult: ...
        async def job(self, job_id: str, wait: Optional[int] = None) -> Job: ...
        async def logs(self, log_id: str) -> str: ...
        async def read(self, box_id: str, path: str, *, from_line: Optional[int] = None, to_line: Optional[int] = None) -> Dict[str, Any]: ...
        async def write(self, box_id: str, path: str, content: str) -> Dict[str, Any]: ...
        async def grep(self, box_id: str, pattern: str, path: Optional[str] = None) -> Dict[str, Any]: ...
        async def observe(self, box_id: str) -> Dict[str, Any]: ...
        async def snapshot(self, box_id: str) -> Snapshot: ...
        async def snapshots(self, box_id: str) -> Dict[str, List[Snapshot]]: ...
        async def restore(self, box_id: str, snapshot_id: Optional[str] = None) -> Box: ...
        async def fork(self, box_id: str, snapshot_id: Optional[str] = None, *, slug: Optional[str] = None) -> Box: ...
        async def templates(self) -> Dict[str, List[Template]]: ...
        async def overview(self) -> Dict[str, Any]: ...
        async def snippet(self, agent_id: str, kind: Optional[str] = None, lang: Optional[str] = None) -> Snippet: ...
        async def create_agent(self, name: str, kind: str = "custom", **fields: Any) -> Agent: ...
        async def create_key(self, agent_id: Optional[str] = None, name: str = "sdk", scopes: Optional[List[str]] = None, *, expires_in_days: Optional[int] = None, expires_at: Optional[str] = None, workspace_id: Optional[str] = None) -> ApiKey: ...
        async def list_keys(self) -> Dict[str, List[ApiKey]]: ...
        async def revoke_key(self, key_id: str) -> Dict[str, Any]: ...
        async def box_locations(self) -> LocationsView: ...
        async def me(self) -> Me: ...
        async def switch_workspace(self, workspace_id: str) -> Me: ...
        async def list_workspaces(self) -> Dict[str, List[Workspace]]: ...
        async def create_workspace(self, name: str) -> Workspace: ...
        async def get_workspace(self) -> Workspace: ...
        async def rename_workspace(self, name: str) -> Workspace: ...
        async def workspace_usage(self) -> Usage: ...
        async def workspace_audit(self, *, actor: Optional[str] = None, type: Optional[str] = None, box: Optional[str] = None, agent: Optional[str] = None, limit: Optional[int] = None, actor_kind: Optional[str] = None, types: Optional[Iterable[str]] = None, ip: Optional[str] = None, q: Optional[str] = None, from_: Optional[str] = None, to: Optional[str] = None, before: Optional[str] = None) -> Dict[str, Any]: ...
        async def plans(self) -> Dict[str, List[Dict[str, Any]]]: ...
        async def list_members(self) -> Dict[str, List[Member]]: ...
        async def update_member_role(self, user_id: str, role: str) -> Member: ...
        async def remove_member(self, user_id: str) -> Dict[str, Any]: ...
        async def create_invite(self, email: str, role: str = "developer") -> WorkspaceInvite: ...
        async def list_invites(self) -> Dict[str, List[WorkspaceInvite]]: ...
        async def revoke_invite(self, invite_id: str) -> Dict[str, Any]: ...
        async def get_invite(self, token: str) -> InvitePreview: ...
        async def accept_invite(self, token: str) -> Me: ...
        async def admin_workspaces(self) -> Dict[str, List[Workspace]]: ...
        async def admin_update_workspace(self, workspace_id: str, *, plan: Optional[str] = None, quota_overrides: Optional[Mapping[str, Any]] = None, status: Optional[str] = None, name: Optional[str] = None) -> Workspace: ...
        async def admin_providers(self) -> Dict[str, Any]: ...
        async def admin_provider(self, provider: str) -> Dict[str, Any]: ...
        async def list_provider_accounts(self, provider: str, *, archived: bool = False) -> Dict[str, List[Dict[str, Any]]]: ...
        async def get_provider_account(self, provider: str, account_id: str) -> Dict[str, Any]: ...
        async def validate_provider_account(self, provider: str, token: str, *, external_id: Optional[str] = None) -> Dict[str, Any]: ...
        async def create_provider_account(self, provider: str, label: str, token: str, **fields: Any) -> Dict[str, Any]: ...
        async def update_provider_account(self, provider: str, account_id: str, **fields: Any) -> Dict[str, Any]: ...
        async def rotate_provider_account(self, provider: str, account_id: str, token: str, *, external_id: Optional[str] = None) -> Dict[str, Any]: ...
        async def test_provider_account(self, provider: str, account_id: str) -> Dict[str, Any]: ...
        async def set_provider_account_state(self, provider: str, account_id: str, action: str) -> Dict[str, Any]: ...
        async def delete_provider_account(self, provider: str, account_id: str, *, force: bool = False, reason: Optional[str] = None, purge: bool = False) -> Any: ...
        async def provider_strategy(self, provider: str) -> Dict[str, Any]: ...
        async def set_provider_strategy(self, provider: str, strategy: str = "", *, sticky_minutes: int = 0, failover_across_accounts: Optional[bool] = None) -> Dict[str, Any]: ...
        async def infra_alerts(self, status: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]: ...
        async def ack_infra_alert(self, alert_id: str) -> Dict[str, Any]: ...
        async def provider_sandbox_accounts(self, provider: str) -> Dict[str, Any]: ...
        async def sync_account_templates(self, provider: str, account_id: str) -> Dict[str, Any]: ...
        async def account_balance_history(self, provider: str, account_id: str, days: int = 7) -> Dict[str, Any]: ...
        async def provider_balance_history(self, provider: str, days: int = 7) -> Dict[str, Any]: ...
        async def billing(self) -> BillingView: ...
        async def checkout(self, pack: Union[str, int, None] = None, *, plan: Optional[str] = None, success_url: Optional[str] = None, return_url: Optional[str] = None) -> Checkout: ...
        async def set_auto_topup(self, enabled: bool = True, *, threshold_usd: float = 0, amount_usd: float = 0, low_balance_usd: Optional[float] = None) -> BillingView: ...
        async def transactions(self, *, type: Optional[str] = None, from_: Optional[str] = None, to: Optional[str] = None, limit: Optional[int] = None) -> Dict[str, List[CreditTx]]: ...
        async def invoices(self) -> Dict[str, List[Invoice]]: ...
        async def portal(self, return_url: Optional[str] = None) -> Portal: ...
        async def grant_credits(self, workspace_id: str, amount_usd: float, reason: str, *, type: Optional[str] = None, expires_in_days: Optional[int] = None, idempotency_key: Optional[str] = None) -> CreditTx: ...
        async def admin_grant_credits(self, workspace_id: str, amount_usd: float, reason: str, *, type: Optional[str] = None, expires_in_days: Optional[int] = None, idempotency_key: Optional[str] = None) -> CreditTx: ...
        async def report_abuse(self, kind: str, detail: str, *, url: Optional[str] = None, box_id: Optional[str] = None, email: Optional[str] = None) -> Dict[str, Any]: ...
        async def suspend_workspace(self, workspace_id: str, reason: str, *, keep_boxes: bool = False, report_id: Optional[str] = None, notify_owner: Optional[bool] = None) -> Dict[str, Any]: ...
        async def unsuspend_workspace(self, workspace_id: str, note: Optional[str] = None) -> Dict[str, Any]: ...
        async def abuse_reports(self, *, status: Optional[str] = None, workspace_id: Optional[str] = None, limit: Optional[int] = None) -> Dict[str, List[Dict[str, Any]]]: ...
        async def abuse_report(self, report_id: str) -> Dict[str, Any]: ...
        async def resolve_abuse_report(self, report_id: str, action: str, note: Optional[str] = None) -> Dict[str, Any]: ...
        async def join_waitlist(self, email: str, *, note: Optional[str] = None, ref: Optional[str] = None, utm_source: Optional[str] = None, utm_medium: Optional[str] = None, utm_campaign: Optional[str] = None) -> Dict[str, Any]: ...
        async def waitlist_status(self, token: str) -> Dict[str, Any]: ...
        async def my_referrals(self) -> Dict[str, Any]: ...
        async def platform_invites(self) -> Dict[str, List[Dict[str, Any]]]: ...
        async def create_platform_invite(self, *, code: Optional[str] = None, max_uses: Optional[int] = None, expires_in_hours: Optional[int] = None, note: Optional[str] = None, email: Optional[str] = None, campaign: Optional[str] = None, channel: Optional[str] = None) -> Dict[str, Any]: ...
        async def bulk_invites(self, count: int, *, campaign: Optional[str] = None, channel: Optional[str] = None, max_uses: Optional[int] = None, expires_in_hours: Optional[int] = None, note: Optional[str] = None) -> Dict[str, Any]: ...
        async def email_invites(self, emails: Union[Iterable[str], str], *, campaign: Optional[str] = None, channel: Optional[str] = None, expires_in_hours: Optional[int] = None, note: Optional[str] = None) -> Dict[str, Any]: ...
        async def admin_waitlist(self, *, sort: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]: ...
        async def invite_waitlist(self, *, emails: Optional[Iterable[str]] = None, count: Optional[int] = None, sort: Optional[str] = None, expires_in_hours: Optional[int] = None, campaign: Optional[str] = None, channel: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]: ...
        async def remove_from_waitlist(self, email: str) -> Dict[str, Any]: ...
        async def growth_funnel(self, *, campaign: Optional[str] = None, channel: Optional[str] = None, from_: Optional[str] = None, to: Optional[str] = None) -> Dict[str, Any]: ...
        async def growth_campaigns(self, *, from_: Optional[str] = None, to: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]: ...
        async def growth_referrals(self, *, limit: Optional[int] = None) -> Dict[str, List[Dict[str, Any]]]: ...
        async def export_audit(self, format: str = "csv", **filters: Any) -> str: ...
        async def webhook_event_types(self) -> Dict[str, List[Dict[str, Any]]]: ...
        async def list_webhooks(self) -> Dict[str, List[Dict[str, Any]]]: ...
        async def create_webhook(self, url: str, events: Iterable[str], *, description: Optional[str] = None, enabled: Optional[bool] = None) -> Dict[str, Any]: ...
        async def get_webhook(self, webhook_id: str) -> Dict[str, Any]: ...
        async def update_webhook(self, webhook_id: str, *, url: Optional[str] = None, events: Optional[Iterable[str]] = None, description: Optional[str] = None, enabled: Optional[bool] = None) -> Dict[str, Any]: ...
        async def delete_webhook(self, webhook_id: str) -> Any: ...
        async def rotate_webhook_secret(self, webhook_id: str) -> Dict[str, Any]: ...
        async def test_webhook(self, webhook_id: str, event: Optional[str] = None) -> Dict[str, Any]: ...
        async def webhook_deliveries(self, webhook_id: str, *, status: Optional[str] = None, event: Optional[str] = None, limit: Optional[int] = None) -> Dict[str, List[Dict[str, Any]]]: ...
        async def webhook_delivery(self, delivery_id: str) -> Dict[str, Any]: ...
        async def redeliver_webhook(self, delivery_id: str) -> Dict[str, Any]: ...
        up = create_box
        down = delete_box


# Typed aliases for readers (methods return these shapes).
_ = (Agent, AgentKind, ApiKey, BatchResult, Box, Event, ExecResult, JobRef, Quote, Snapshot, Snippet, Template,
     InvitePreview, LocationsView, Me, Member, Usage, Workspace, WorkspaceInvite, BillingView, Checkout, CreditTx, Invoice, Portal)


def _audit_params(f: Mapping[str, Any]) -> Dict[str, Any]:
    """Query of the audit endpoints from keyword filters (``from_`` → ``from``, ``types`` joined)."""
    out: Dict[str, Any] = {}
    for k in ("actor", "type", "box", "agent", "limit", "actor_kind", "ip", "q", "to", "before"):
        if f.get(k) is not None:
            out[k] = f[k]
    if f.get("from_") is not None:
        out["from"] = f["from_"]
    if f.get("types"):
        t = f["types"]
        out["types"] = t if isinstance(t, str) else ",".join(t)
    return out


def verify_webhook(secret: str, signature_header: str, body: Union[bytes, str], *, tolerance: float = 300,
                   now: Optional[float] = None) -> bool:
    """Check a Boxmes webhook delivery (v2.2).

    ``signature_header`` is ``X-Boxmes-Signature`` (``t=<unix>,v1=<hex>[,v1=<hex>]``), ``body`` the raw
    request body. ``v1 = hex(HMAC-SHA256(secret, "<t>." + body))``; any matching ``v1`` passes (two are sent
    for 24 h after a secret rotation). ``tolerance`` seconds bound the clock skew (0 = no check)."""
    import hashlib
    import hmac
    raw = body.encode() if isinstance(body, str) else bytes(body)
    ts, sigs = 0, []
    for part in (signature_header or "").split(","):
        k, _, v = part.strip().partition("=")
        if k == "t":
            try:
                ts = int(v)
            except ValueError:
                return False
        elif k == "v1":
            sigs.append(v)
    if not ts or not sigs:
        return False
    if tolerance and abs((time.time() if now is None else now) - ts) > tolerance:
        return False
    want = hmac.new(secret.encode(), str(ts).encode() + b"." + raw, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(want, s) for s in sigs)
