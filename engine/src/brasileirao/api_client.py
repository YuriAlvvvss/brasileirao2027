"""Cliente HTTP para a API v4 da football-data.org com cache em disco e controle de 429."""

from __future__ import annotations

import json
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Self

import httpx

from brasileirao.config import ApiConfig


class FootballDataClient:
    """Cliente com cache local em JSON, respeito ao limite de requisições e retry para HTTP 429."""

    def __init__(
        self,
        config: ApiConfig,
        api_key: str | None = None,
        http_client: httpx.Client | None = None,
        sleep_fn: Callable[[float], None] = time.sleep,
        now_fn: Callable[[], datetime] | None = None,
    ) -> None:
        self.config = config
        self._api_key = api_key
        self._external_client = http_client is not None
        self._client = http_client or httpx.Client(timeout=config.request_timeout_seconds)
        self._sleep = sleep_fn
        self._now = now_fn or (lambda: datetime.now(UTC))
        self._next_allowed_request_at: float = 0.0

    def close(self) -> None:
        if not self._external_client:
            self._client.close()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def _cache_path(self, competition: str, season: int, resource: str) -> Path:
        safe_comp = competition.upper()
        return self.config.cache_dir / f"{safe_comp}_{season}_{resource}.json"

    def _read_cache(
        self,
        path: Path,
        *,
        is_historical: bool,
        offline: bool,
    ) -> dict[str, Any] | None:
        if not path.exists():
            return None

        with path.open("r", encoding="utf-8") as fh:
            envelope = json.load(fh)

        if offline or is_historical:
            return envelope["payload"]

        fetched_at = datetime.fromisoformat(envelope["fetched_at"])
        ttl = timedelta(hours=self.config.target_season_ttl_hours)
        if self._now() - fetched_at <= ttl:
            return envelope["payload"]
        return None

    def _write_cache(self, path: Path, url: str, payload: dict[str, Any]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        envelope = {
            "fetched_at": self._now().isoformat(),
            "url": url,
            "payload": payload,
        }
        tmp_path = path.with_suffix(".json.tmp")
        with tmp_path.open("w", encoding="utf-8") as fh:
            json.dump(envelope, fh, ensure_ascii=False, indent=2)
        tmp_path.replace(path)

    def _respect_rate_limit(self) -> None:
        now_mono = time.monotonic()
        wait = self._next_allowed_request_at - now_mono
        if wait > 0:
            self._sleep(wait)

    def _update_rate_limit_from_headers(self, headers: httpx.Headers) -> None:
        avail_raw = headers.get("X-Requests-Available-Minute")
        reset_raw = headers.get("X-RequestCounter-Reset")
        if avail_raw is not None:
            try:
                available = int(avail_raw)
                reset_s = float(reset_raw) if reset_raw is not None else 60.0
                if available <= 0:
                    self._next_allowed_request_at = time.monotonic() + max(1.0, reset_s + 1.0)
            except ValueError:
                pass

    def _request_json(self, path: str, params: dict[str, Any]) -> tuple[str, dict[str, Any]]:
        if not self._api_key:
            raise RuntimeError(
                "Chave da API não configurada para requisição online. "
                "Defina FOOTBALL_DATA_API_KEY em engine/.env ou use --offline com cache existente."
            )

        url = f"{self.config.base_url}/{path.lstrip('/')}"
        headers = {"X-Auth-Token": self._api_key}

        last_error: Exception | None = None
        for attempt in range(self.config.max_retries + 1):
            self._respect_rate_limit()
            try:
                response = self._client.get(url, params=params, headers=headers)
            except httpx.HTTPError as exc:
                last_error = exc
                if attempt >= self.config.max_retries:
                    break
                self._sleep(min(30.0, 2.0 ** attempt * 2.0))
                continue

            self._update_rate_limit_from_headers(response.headers)

            if response.status_code == 200:
                return str(response.request.url), response.json()

            if response.status_code in {429, 502, 503, 504}:
                if attempt >= self.config.max_retries:
                    raise RuntimeError(
                        f"API football-data.org retornou HTTP {response.status_code} "
                        f"após {self.config.max_retries + 1} tentativas ({path})."
                    )
                retry_after = response.headers.get("Retry-After") or response.headers.get(
                    "X-RequestCounter-Reset"
                )
                if retry_after is not None:
                    try:
                        delay = max(1.0, float(retry_after) + 1.0)
                    except ValueError:
                        delay = min(65.0, 2.0 ** attempt * 3.0)
                else:
                    delay = min(65.0, 2.0 ** attempt * 3.0)
                self._sleep(delay)
                continue

            # Erro definitivo (400/401/403/404 etc.) sem expor a chave da API
            detail = response.text[:300]
            raise RuntimeError(
                f"Erro HTTP {response.status_code} ao consultar {path} (params={params}): {detail}"
            )

        raise RuntimeError(f"Falha de rede ao consultar {path}: {last_error}")

    def fetch_resource(
        self,
        competition: str,
        season: int,
        resource: str,
        *,
        is_historical: bool,
        refresh: bool = False,
        offline: bool = False,
    ) -> dict[str, Any]:
        """Obtém 'matches' ou 'teams' com suporte a cache local, --refresh e --offline."""
        cache_path = self._cache_path(competition, season, resource)

        if not refresh:
            cached = self._read_cache(cache_path, is_historical=is_historical, offline=offline)
            if cached is not None:
                return cached

        if offline:
            raise FileNotFoundError(
                f"Cache local ausente para {competition} {season} ({resource}): {cache_path}"
            )

        url, payload = self._request_json(
            f"competitions/{competition.upper()}/{resource}",
            params={"season": season},
        )
        self._write_cache(cache_path, url, payload)
        return payload

    def get_matches(
        self,
        competition: str,
        season: int,
        *,
        is_historical: bool,
        refresh: bool = False,
        offline: bool = False,
    ) -> dict[str, Any]:
        return self.fetch_resource(
            competition,
            season,
            "matches",
            is_historical=is_historical,
            refresh=refresh,
            offline=offline,
        )

    def get_teams(
        self,
        competition: str,
        season: int,
        *,
        is_historical: bool,
        refresh: bool = False,
        offline: bool = False,
    ) -> dict[str, Any]:
        return self.fetch_resource(
            competition,
            season,
            "teams",
            is_historical=is_historical,
            refresh=refresh,
            offline=offline,
        )
