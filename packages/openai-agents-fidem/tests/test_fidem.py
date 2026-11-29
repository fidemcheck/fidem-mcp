import asyncio
import json

from agents import FunctionTool
from agents.tool_context import ToolContext

import openai_agents_fidem as F


def test_espera_mientras_la_consulta_sigue():
    pedidas = []

    def pide(url, timeout):
        pedidas.append(url)
        if len(pedidas) == 1:
            return 200, {'lookup_status': 'in_progress', 'retry_after_seconds': 2}
        return 200, {'lookup_status': 'complete', 'decision': 'not_verified', 'identity_verified': False}

    esperas = []
    r = F.fidem_check(' shop.example ', pide=pide, dormir=esperas.append)
    assert pedidas[0] == 'https://fidemcheck.com/api/v1/shop?domain=shop.example'
    assert esperas == [2.0] and r['lookup_status'] == 'complete'


def test_deja_de_esperar():
    r = F.fidem_check('x.example', max_wait_seconds=1, pide=lambda u, t: (200, {'lookup_status': 'in_progress', 'retry_after_seconds': 30}),
                      dormir=lambda s: None)
    assert r['lookup_status'] == 'in_progress'


def test_limite():
    assert F.fidem_check('x.example', pide=lambda u, t: (429, {}))['error'] == 'rate_limited'


def test_error_de_la_api_se_devuelve():
    r = F.fidem_check('not a domain', pide=lambda u, t: (400, {'error': 'invalid_domain'}))
    assert r == {'error': 'invalid_domain'}


def test_solo_verified_cuenta():
    assert F.is_verified({'decision': 'verified', 'identity_verified': True})
    assert not F.is_verified({'decision': 'fictitious_demo', 'identity_verified': False})
    assert not F.is_verified({'decision': 'domain_proven', 'identity_verified': False})
    assert not F.is_verified(None)


def test_es_una_function_tool():
    t = F.check_shop
    assert isinstance(t, FunctionTool)
    assert t.name == 'check_shop' and 'identity_verified' in t.description
    esquema = t.params_json_schema
    assert esquema['required'] == ['domain'] and esquema['properties']['domain']['type'] == 'string'
    assert 'shop.com' in esquema['properties']['domain']['description']


def test_la_herramienta_llama_a_fidem(monkeypatch):
    pedidas = []

    def pide(url, timeout):
        pedidas.append(url)
        return 200, {'decision': 'fictitious_demo', 'identity_verified': False, 'lookup_status': 'complete'}

    monkeypatch.setattr(F, '_pide', pide)
    args = json.dumps({'domain': 'tienda-demo.fidemcheck.com'})
    ctx = ToolContext(context=None, tool_name='check_shop', tool_call_id='1', tool_arguments=args)
    r = asyncio.run(F.check_shop.on_invoke_tool(ctx, args))
    assert json.loads(r)['decision'] == 'fictitious_demo'
    assert pedidas == ['https://fidemcheck.com/api/v1/shop?domain=tienda-demo.fidemcheck.com']


def test_make_check_shop_respeta_el_limite(monkeypatch):
    monkeypatch.setattr(F, '_pide', lambda u, t: (200, {'lookup_status': 'in_progress', 'retry_after_seconds': 30}))
    t = F.make_check_shop(max_wait_seconds=0)
    args = json.dumps({'domain': 'slow.example'})
    ctx = ToolContext(context=None, tool_name='check_shop', tool_call_id='2', tool_arguments=args)
    assert json.loads(asyncio.run(t.on_invoke_tool(ctx, args)))['lookup_status'] == 'in_progress'
