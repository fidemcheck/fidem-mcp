import asyncio
import json

from crewai.tools import BaseTool

import crewai_fidem as F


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
    assert F.fidem_check('not a domain', pide=lambda u, t: (400, {'error': 'invalid_domain'})) == {'error': 'invalid_domain'}


def test_solo_verified_cuenta():
    assert F.is_verified({'decision': 'verified', 'identity_verified': True})
    assert not F.is_verified({'decision': 'fictitious_demo', 'identity_verified': False})
    assert not F.is_verified({'decision': 'domain_proven', 'identity_verified': False})
    assert not F.is_verified(None)


def test_es_una_herramienta_de_crewai():
    t = F.FidemCheckShopTool()
    assert isinstance(t, BaseTool)
    assert t.name == 'check_shop' and 'identity_verified' in t.description
    assert t.args_schema is F.FidemCheckShopInput
    esquema = t.args_schema.model_json_schema()
    assert esquema['required'] == ['domain']
    assert 'shop.com' in esquema['properties']['domain']['description']


def test_run_llama_a_fidem(monkeypatch):
    pedidas = []

    def pide(url, timeout):
        pedidas.append(url)
        return 200, {'decision': 'fictitious_demo', 'identity_verified': False, 'lookup_status': 'complete'}

    monkeypatch.setattr(F, '_pide', pide)
    t = F.FidemCheckShopTool()
    assert json.loads(t.run(domain='tienda-demo.fidemcheck.com'))['decision'] == 'fictitious_demo'
    assert pedidas == ['https://fidemcheck.com/api/v1/shop?domain=tienda-demo.fidemcheck.com']


def test_arun_y_herramienta_estructurada(monkeypatch):
    monkeypatch.setattr(F, '_pide', lambda u, t: (200, {'decision': 'verified', 'identity_verified': True, 'lookup_status': 'complete'}))
    t = F.FidemCheckShopTool(max_wait_seconds=10)
    assert t.max_wait_seconds == 10
    # CrewAI 1.6 quitó BaseTool.arun; la herramienta se ejecuta con run() y conserva su _arun propio
    assert F.is_verified(json.loads(t.run(domain='shop.example')))
    assert F.is_verified(json.loads(asyncio.run(t._arun(domain='shop.example'))))
    estructurada = t.to_structured_tool()
    assert estructurada.name == 'check_shop'
    assert json.loads(estructurada.invoke({'domain': 'shop.example'}))['decision'] == 'verified'
