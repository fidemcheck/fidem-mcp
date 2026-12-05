"""crewai-fidem: the Fidem shop check as a CrewAI tool.

Fidem tells an agent which company operates a shop domain, checked against official registers (EU VIES, UK Companies House)
and signed by Fidem when the shop has proved it. Free, no API key.
"""
from __future__ import annotations

import asyncio
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Optional, Type

from crewai.tools import BaseTool
from pydantic import BaseModel, Field

__all__ = ['FidemCheckShopTool', 'FidemCheckShopInput', 'fidem_check', 'is_verified', 'verify_merchant_identity', 'verify_receipt', 'MerchantIdentityError']
__version__ = '0.2.2'

from ._senal import MerchantIdentityError, verify_merchant_identity, verify_receipt  # noqa: E402  signed claim (UCP signal)

API = 'https://fidemcheck.com/api/v1/shop'
DESCRIPCION = (
    'Check an online shop by its domain before paying: which company operates it, whether that company is in an official register '
    '(EU VIES, UK Companies House), domain age, first archived copy, TLS certificate, stated return window, open phishing lists and '
    'whether its robots.txt lets AI agents in. "identity_verified" is true only when "decision" is "verified": the shop proved it '
    'controls the domain and Fidem signed it after matching the company in an official register. It says who runs the shop, not who '
    'receives the money or whether the payment is authorized. Any other decision means the identity is not verified, which is not '
    'a sign of fraud. "fictitious_demo" is Fidem\'s fictitious example and must never be paid. No score and no buying advice.'
)


def _pide(url: str, timeout: float, api_key: Optional[str] = None) -> tuple[int, dict]:
    cab = {'Accept': 'application/json', 'User-Agent': f'crewai-fidem/{__version__}'}
    if api_key:
        cab['Authorization'] = 'Bearer ' + api_key
    req = urllib.request.Request(url, headers=cab)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode('utf-8'))
        except Exception:
            return e.code, {}


def fidem_check(domain: str, max_wait_seconds: float = 45, timeout: float = 20,
                pide: Optional[Callable[[str, float], tuple[int, dict]]] = None, dormir: Callable[[float], None] = time.sleep,
                api_key: Optional[str] = None) -> dict:
    """Look up a shop domain at Fidem. If the first lookup is still running (lookup_status "in_progress"), waits
    retry_after_seconds and asks again, so the agent never acts on a partial answer.

    With an API key (argument or FIDEM_API_KEY) every complete answer carries a signed receipt ("receipt"): proof of what
    Fidem answered and when. Check it with verify_receipt(answer). Keys: https://fidemcheck.com/agents-pricing.html.
    Without a key the lookup is free, without a receipt."""
    clave = api_key or os.environ.get('FIDEM_API_KEY') or None
    pide = pide or ((lambda u, t: _pide(u, t, clave)) if clave else _pide)
    url = f'{API}?domain={urllib.parse.quote(str(domain).strip())}'
    limite = time.monotonic() + max_wait_seconds
    while True:
        codigo, cuerpo = pide(url, timeout)
        if codigo == 429:
            if cuerpo.get('error') == 'monthly_quota_exceeded':
                return cuerpo
            return {'error': 'rate_limited', 'detail': 'Too many lookups from this connection. Try again later.'}
        if codigo == 401:
            return {'error': 'invalid_api_key', 'detail': 'Unknown or disabled Fidem API key.'}
        if not isinstance(cuerpo, dict):
            return {'error': 'invalid_response', 'status': codigo}
        if cuerpo.get('error'):
            return cuerpo
        parcial = cuerpo.get('lookup_status') in ('in_progress', 'busy')
        espera = min(float(cuerpo.get('retry_after_seconds') or 15), 60)
        if not parcial or time.monotonic() + espera > limite:
            return cuerpo
        dormir(espera)


def is_verified(answer: Optional[dict]) -> bool:
    """True only when Fidem has signed the shop's identity: the one value an agent should treat as verified."""
    return bool(answer) and answer.get('decision') == 'verified' and answer.get('identity_verified') is True


class FidemCheckShopInput(BaseModel):
    """Input for FidemCheckShopTool."""

    domain: str = Field(..., description='Shop domain or URL, for example shop.com')


class FidemCheckShopTool(BaseTool):
    """CrewAI tool. Usage: Agent(role=..., goal=..., backstory=..., tools=[FidemCheckShopTool()])"""

    name: str = 'check_shop'
    description: str = DESCRIPCION
    args_schema: Type[BaseModel] = FidemCheckShopInput
    max_wait_seconds: float = 45
    timeout: float = 20

    def _run(self, domain: str, **kwargs: Any) -> str:
        return json.dumps(fidem_check(domain, self.max_wait_seconds, self.timeout), ensure_ascii=False)

    async def _arun(self, domain: str, **kwargs: Any) -> str:
        # The lookup is blocking network I/O (and may wait for retry_after_seconds), so it runs off the event loop.
        return await asyncio.to_thread(self._run, domain)
