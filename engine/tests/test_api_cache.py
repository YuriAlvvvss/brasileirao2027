"""Testes do cliente HTTP da football-data.org (cache local, TTL, --refresh, retry 429)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest

from brasileirao.api_client import FootballDataClient
from brasileirao.config import ApiConfig


def test_cache_hit_refresh_and_offline(tmp_path: Path) -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        assert request.headers["X-Auth-Token"] == "secret-token-test"
        return httpx.Response(200, json={"matches": [{"id": calls}]})

    now = datetime(2026, 10, 26, 12, 0, tzinfo=UTC)
    cfg = ApiConfig(cache_dir=tmp_path / "cache", target_season_ttl_hours=6.0)
    http_client = httpx.Client(transport=httpx.MockTransport(handler))

    client = FootballDataClient(
        cfg,
        api_key="secret-token-test",
        http_client=http_client,
        sleep_fn=lambda _: None,
        now_fn=lambda: now,
    )

    # 1ª chamada busca na API e salva no cache
    res1 = client.get_matches("BSA", 2026, is_historical=False)
    assert res1 == {"matches": [{"id": 1}]}
    assert calls == 1

    # 2ª chamada dentro do TTL lê do cache sem ir à rede
    res2 = client.get_matches("BSA", 2026, is_historical=False)
    assert res2 == {"matches": [{"id": 1}]}
    assert calls == 1

    # Verifica que a chave nunca foi salva no arquivo de cache
    cache_text = (tmp_path / "cache" / "BSA_2026_matches.json").read_text(encoding="utf-8")
    assert "secret-token-test" not in cache_text

    # --refresh força nova chamada
    res3 = client.get_matches("BSA", 2026, is_historical=False, refresh=True)
    assert res3 == {"matches": [{"id": 2}]}
    assert calls == 2

    # Após expirar o TTL: online busca novamente, mas offline ainda usa cache
    now = now + timedelta(hours=8)
    res_offline = client.get_matches("BSA", 2026, is_historical=False, offline=True)
    assert res_offline == {"matches": [{"id": 2}]}
    assert calls == 2

    res_expired = client.get_matches("BSA", 2026, is_historical=False)
    assert res_expired == {"matches": [{"id": 3}]}
    assert calls == 3

    # Temporada histórica não expira mesmo após anos
    hist1 = client.get_matches("BSA", 2025, is_historical=True)
    assert hist1 == {"matches": [{"id": 4}]}
    now = now + timedelta(days=400)
    hist2 = client.get_matches("BSA", 2025, is_historical=True)
    assert hist2 == {"matches": [{"id": 4}]}
    assert calls == 4


def test_retry_on_429_respects_retry_after(tmp_path: Path) -> None:
    attempts = 0
    sleeps: list[float] = []

    def handler(_: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        if attempts < 3:
            return httpx.Response(429, headers={"Retry-After": "12"})
        return httpx.Response(200, json={"teams": []})

    cfg = ApiConfig(cache_dir=tmp_path / "cache", max_retries=4)
    http_client = httpx.Client(transport=httpx.MockTransport(handler))
    client = FootballDataClient(
        cfg,
        api_key="dummy-key",
        http_client=http_client,
        sleep_fn=sleeps.append,
    )

    payload = client.get_teams("BSA", 2026, is_historical=False)
    assert payload == {"teams": []}
    assert attempts == 3
    assert sleeps == [13.0, 13.0]


def test_offline_missing_cache_raises(tmp_path: Path) -> None:
    cfg = ApiConfig(cache_dir=tmp_path / "cache")
    client = FootballDataClient(cfg, api_key=None)
    with pytest.raises(FileNotFoundError):
        client.get_matches("BSA", 2026, is_historical=False, offline=True)
