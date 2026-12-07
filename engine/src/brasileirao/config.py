"""Carregamento centralizado de configuração (config.toml + variáveis de ambiente)."""

from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

ENGINE_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG_PATH = ENGINE_ROOT / "config.toml"
DEFAULT_ENV_PATH = ENGINE_ROOT / ".env"


@dataclass(frozen=True)
class CompetitionConfig:
    code: str = "BSA"
    prior_season: int = 2025
    target_season: int = 2026
    cutoff_round: int | None = 30
    cutoff_date: str | None = None


@dataclass(frozen=True)
class ApiConfig:
    base_url: str = "https://api.football-data.org/v4"
    cache_dir: Path = ENGINE_ROOT / "cache"
    target_season_ttl_hours: float = 6.0
    request_timeout_seconds: float = 30.0
    max_retries: int = 5


@dataclass(frozen=True)
class ModelConfig:
    half_life_days: float = 180.0
    l2_penalty: float = 2.0
    max_goals: int = 7
    rho_min: float = -0.25
    rho_max: float = 0.25


@dataclass(frozen=True)
class SimulationConfig:
    n_simulations: int = 10_000
    seed: int = 2026


@dataclass(frozen=True)
class EngineConfig:
    competition: CompetitionConfig
    api: ApiConfig
    model: ModelConfig
    simulation: SimulationConfig
    output_dir: Path
    display_names: dict[int, str]


def _resolve_path(base: Path, raw_path: str) -> Path:
    path = Path(raw_path)
    return path if path.is_absolute() else (base / path).resolve()


def load_config(config_path: Path | None = None) -> EngineConfig:
    """Carrega config.toml e variáveis de ambiente de engine/.env sem expor segredos."""
    cfg_path = (config_path or DEFAULT_CONFIG_PATH).resolve()
    base_dir = cfg_path.parent

    if DEFAULT_ENV_PATH.exists():
        load_dotenv(DEFAULT_ENV_PATH, override=False)

    with cfg_path.open("rb") as fh:
        raw = tomllib.load(fh)

    comp_raw = raw.get("competition", {})
    api_raw = raw.get("api", {})
    model_raw = raw.get("model", {})
    sim_raw = raw.get("simulation", {})
    out_raw = raw.get("output", {})
    display_names_raw = raw.get("display_names", {})

    competition = CompetitionConfig(
        code=str(comp_raw.get("code", "BSA")),
        prior_season=int(comp_raw.get("prior_season", 2025)),
        target_season=int(comp_raw.get("target_season", 2026)),
        cutoff_round=comp_raw.get("cutoff_round"),
        cutoff_date=comp_raw.get("cutoff_date"),
    )

    api = ApiConfig(
        base_url=str(api_raw.get("base_url", "https://api.football-data.org/v4")).rstrip("/"),
        cache_dir=_resolve_path(base_dir, str(api_raw.get("cache_dir", "cache"))),
        target_season_ttl_hours=float(api_raw.get("target_season_ttl_hours", 6.0)),
        request_timeout_seconds=float(api_raw.get("request_timeout_seconds", 30.0)),
        max_retries=int(api_raw.get("max_retries", 5)),
    )

    model = ModelConfig(
        half_life_days=float(model_raw.get("half_life_days", 180.0)),
        l2_penalty=float(model_raw.get("l2_penalty", 2.0)),
        max_goals=int(model_raw.get("max_goals", 7)),
        rho_min=float(model_raw.get("rho_min", -0.25)),
        rho_max=float(model_raw.get("rho_max", 0.25)),
    )

    simulation = SimulationConfig(
        n_simulations=int(sim_raw.get("n_simulations", 10_000)),
        seed=int(sim_raw.get("seed", 2026)),
    )

    output_dir = _resolve_path(base_dir, str(out_raw.get("dir", "../web/public/data")))
    display_names = {
        int(team_id): str(label).strip()
        for team_id, label in display_names_raw.items()
        if str(label).strip()
    }

    return EngineConfig(
        competition=competition,
        api=api,
        model=model,
        simulation=simulation,
        output_dir=output_dir,
        display_names=display_names,
    )


def get_api_key() -> str:
    """Retorna FOOTBALL_DATA_API_KEY do ambiente (carregando engine/.env se existir)."""
    if DEFAULT_ENV_PATH.exists():
        load_dotenv(DEFAULT_ENV_PATH, override=False)
    key = os.environ.get("FOOTBALL_DATA_API_KEY", "").strip()
    if not key:
        raise RuntimeError(
            "Variável FOOTBALL_DATA_API_KEY não encontrada. "
            "Configure engine/.env localmente ou defina o Secret no GitHub Actions."
        )
    return key
