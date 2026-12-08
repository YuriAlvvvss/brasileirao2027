"""Normalização de clubes/partidas, classificação CBF e corte temporal sem vazamento."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import numpy as np

# Dicionário opcional de normalização de nomes de exibição em PT-BR mapeado pelo ID da
# football-data.org. Clubes ausentes deste mapa (ex.: recém-promovidos em 2027) usam
# automaticamente o `shortName` retornado pela API.
DEFAULT_DISPLAY_NAMES_PTBR: dict[int, str] = {
    1766: "Atlético-MG",  # API: "Mineiro" (CA Mineiro)
    1768: "Athletico-PR",  # API: "Paranaense" (CA Paranaense)
    1778: "Sport",  # API: "Recife" (SC Recife)
    1780: "Vasco",  # API: "Vasco da Gama" (CR Vasco da Gama)
    4286: "RB Bragantino",  # API: "Bragantino" (RB Bragantino)
    4287: "Remo",  # API: "Clube do Remo" (Clube do Remo)
}


def resolve_display_name(
    team_id: int,
    api_short_name: str | None,
    fallback_name: str,
    overrides: Mapping[int, str] | None = None,
) -> str:
    """Resolve o nome de exibição em PT-BR pelo ID do clube, com fallback ao shortName da API."""
    table = DEFAULT_DISPLAY_NAMES_PTBR if overrides is None else overrides
    custom = table.get(team_id)
    if custom and custom.strip():
        return custom.strip()
    if api_short_name and api_short_name.strip():
        return api_short_name.strip()
    return fallback_name.strip()


@dataclass(frozen=True)
class Team:
    id: int
    name: str
    short_name: str
    tla: str
    crest: str


@dataclass(frozen=True)
class Match:
    id: int
    season: int
    matchday: int
    utc_date: datetime
    status: str
    home_team_id: int
    away_team_id: int
    home_goals: int | None
    away_goals: int | None

    @property
    def is_finished(self) -> bool:
        return (
            self.status == "FINISHED"
            and self.home_goals is not None
            and self.away_goals is not None
        )


@dataclass(frozen=True)
class StandingRow:
    rank: int
    team_id: int
    played: int
    points: int
    wins: int
    draws: int
    losses: int
    gf: int
    ga: int
    gd: int


@dataclass(frozen=True)
class DatasetSnapshot:
    prior_season: int
    target_season: int
    cutoff_round: int | None
    as_of_utc: datetime
    is_cutoff_mode: bool
    teams: dict[int, Team]
    prior_team_ids: list[int]
    target_team_ids: list[int]
    promoted_team_ids: list[int]
    relegated_team_ids: list[int]
    prior_matches: list[Match]
    target_completed_matches: list[Match]
    training_matches: list[Match]
    remaining_matches: list[Match]
    postponed_pending_count: int
    current_standings: list[StandingRow]


def parse_utc_datetime(raw: str) -> datetime:
    """Converte string ISO-8601 (incluindo sufixo 'Z') para datetime UTC-aware."""
    cleaned = raw.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def parse_teams_payload(
    payload: dict[str, Any],
    display_name_overrides: Mapping[int, str] | None = None,
) -> dict[int, Team]:
    """Extrai metadados de clubes de /competitions/BSA/teams com normalização opcional PT-BR."""
    teams: dict[int, Team] = {}
    for raw in payload.get("teams", []):
        tid = int(raw["id"])
        name = str(raw.get("name") or f"Team {tid}")
        short_name = resolve_display_name(
            tid,
            raw.get("shortName"),
            name,
            overrides=display_name_overrides,
        )
        tla = str(raw.get("tla") or short_name[:3].upper())
        crest = str(raw.get("crest") or "")
        teams[tid] = Team(id=tid, name=name, short_name=short_name, tla=tla, crest=crest)
    return teams


def parse_matches_payload(
    payload: dict[str, Any],
    season: int,
    fallback_teams: dict[int, Team] | None = None,
    display_name_overrides: Mapping[int, str] | None = None,
) -> tuple[list[Match], dict[int, Team]]:
    """Extrai partidas da temporada regular, evita duplicatas por ID e complementa clubes."""
    teams: dict[int, Team] = dict(fallback_teams or {})
    matches_by_id: dict[int, Match] = {}

    for raw in payload.get("matches", []):
        stage = raw.get("stage")
        if stage is not None and stage != "REGULAR_SEASON":
            continue

        home_raw = raw["homeTeam"]
        away_raw = raw["awayTeam"]
        if home_raw.get("id") is None or away_raw.get("id") is None:
            continue

        home_id = int(home_raw["id"])
        away_id = int(away_raw["id"])

        for side in (home_raw, away_raw):
            sid = int(side["id"])
            if sid not in teams:
                sname = str(side.get("name") or f"Team {sid}")
                short = resolve_display_name(
                    sid,
                    side.get("shortName"),
                    sname,
                    overrides=display_name_overrides,
                )
                tla = str(side.get("tla") or short[:3].upper())
                crest = str(side.get("crest") or "")
                teams[sid] = Team(id=sid, name=sname, short_name=short, tla=tla, crest=crest)

        full_time = raw.get("score", {}).get("fullTime", {})
        hg_raw = full_time.get("home")
        ag_raw = full_time.get("away")
        home_goals = int(hg_raw) if hg_raw is not None else None
        away_goals = int(ag_raw) if ag_raw is not None else None

        matchday_raw = raw.get("matchday")
        if matchday_raw is None:
            continue

        match_id = int(raw["id"])
        matches_by_id[match_id] = Match(
            id=match_id,
            season=season,
            matchday=int(matchday_raw),
            utc_date=parse_utc_datetime(str(raw["utcDate"])),
            status=str(raw.get("status") or "SCHEDULED"),
            home_team_id=home_id,
            away_team_id=away_id,
            home_goals=home_goals,
            away_goals=away_goals,
        )

    matches = sorted(matches_by_id.values(), key=lambda m: (m.utc_date, m.matchday, m.id))
    return matches, teams


def resolve_cutoff_round_date(
    target_matches: list[Match],
    cutoff_round: int,
    window_days: float = 4.0,
    finish_buffer_hours: float = 3.0,
) -> datetime:
    """Converte `--cutoff-round N` em data de referência UTC resistente a jogos adiados.

    Não usa max(datas) da rodada N diretamente, pois um único jogo adiado distorceria
    toda a janela temporal. Em vez disso:
    - Para N == 0 (pré-temporada): retorna 1 hora antes da primeira partida da temporada.
    - Para N >= 1: calcula a mediana das datas da rodada N, seleciona o bloco principal
      dentro de ±window_days da mediana (com fallback para a janela deslizante de
      window_days mais densa em rodadas fragmentadas) e soma finish_buffer_hours ao
      último jogo do bloco principal.
    """
    if not target_matches:
        raise ValueError("Nenhuma partida disponível na temporada-alvo para calcular o corte.")

    if cutoff_round == 0:
        earliest = min(m.utc_date for m in target_matches)
        return earliest - timedelta(hours=1)

    round_matches = [m for m in target_matches if m.matchday == cutoff_round]
    if not round_matches:
        raise ValueError(f"Rodada {cutoff_round} não encontrada nas partidas da temporada-alvo.")

    timestamps = sorted(m.utc_date.timestamp() for m in round_matches)
    median_ts = float(np.median(timestamps))
    half_window_sec = window_days * 86_400.0

    main_cluster = [ts for ts in timestamps if abs(ts - median_ts) <= half_window_sec]

    # Fallback se a rodada for fragmentada e <50% dos jogos cair em torno da mediana
    if len(main_cluster) < (len(timestamps) + 1) // 2:
        best_cluster: list[float] = []
        span_sec = window_days * 86_400.0
        for i, start_ts in enumerate(timestamps):
            cluster = [ts for ts in timestamps[i:] if ts - start_ts <= span_sec]
            if len(cluster) > len(best_cluster):
                best_cluster = cluster
        main_cluster = best_cluster or timestamps

    cutoff_ts = max(main_cluster)
    return datetime.fromtimestamp(cutoff_ts, tz=UTC) + timedelta(hours=finish_buffer_hours)


def compute_standings(
    team_ids: list[int],
    completed_matches: list[Match],
    teams: dict[int, Team] | None = None,
) -> list[StandingRow]:
    """Calcula a tabela oficial pelos critérios da CBF: Pontos, Vitórias, Saldo e Gols Pró."""
    stats: dict[int, dict[str, int]] = {
        tid: {"played": 0, "points": 0, "wins": 0, "draws": 0, "losses": 0, "gf": 0, "ga": 0}
        for tid in team_ids
    }

    for match in completed_matches:
        if not match.is_finished:
            continue
        assert match.home_goals is not None and match.away_goals is not None
        hg, ag = match.home_goals, match.away_goals
        h = stats[match.home_team_id]
        a = stats[match.away_team_id]

        h["played"] += 1
        a["played"] += 1
        h["gf"] += hg
        h["ga"] += ag
        a["gf"] += ag
        a["ga"] += hg

        if hg > ag:
            h["wins"] += 1
            h["points"] += 3
            a["losses"] += 1
        elif hg < ag:
            a["wins"] += 1
            a["points"] += 3
            h["losses"] += 1
        else:
            h["draws"] += 1
            a["draws"] += 1
            h["points"] += 1
            a["points"] += 1

    def sort_key(tid: int) -> tuple[int, int, int, int, str]:
        s = stats[tid]
        gd = s["gf"] - s["ga"]
        name = teams[tid].short_name if teams and tid in teams else str(tid)
        return (-s["points"], -s["wins"], -gd, -s["gf"], name)

    ordered_ids = sorted(team_ids, key=sort_key)
    rows: list[StandingRow] = []
    for idx, tid in enumerate(ordered_ids, start=1):
        s = stats[tid]
        rows.append(
            StandingRow(
                rank=idx,
                team_id=tid,
                played=s["played"],
                points=s["points"],
                wins=s["wins"],
                draws=s["draws"],
                losses=s["losses"],
                gf=s["gf"],
                ga=s["ga"],
                gd=s["gf"] - s["ga"],
            )
        )
    return rows


def build_snapshot(
    *,
    prior_season: int,
    target_season: int,
    prior_matches_raw: list[Match],
    target_matches_raw: list[Match],
    teams: dict[int, Team],
    cutoff_round: int | None = None,
    cutoff_date: datetime | None = None,
) -> DatasetSnapshot:
    """Constrói um snapshot temporal estritamente livre de vazamento futuro.

    Partidas da temporada-alvo posteriores a `as_of_utc` têm placares mascarados
    (None) e são movidas para `remaining_matches`.
    """
    prior_team_ids = sorted(
        {m.home_team_id for m in prior_matches_raw} | {m.away_team_id for m in prior_matches_raw}
    )
    target_team_ids = sorted(
        {m.home_team_id for m in target_matches_raw} | {m.away_team_id for m in target_matches_raw}
    )

    if len(target_team_ids) != 20:
        raise ValueError(
            f"Esperados 20 clubes na temporada-alvo {target_season}, encontrados {len(target_team_ids)}."
        )

    is_cutoff_mode = cutoff_date is not None or cutoff_round is not None

    if cutoff_date is not None:
        as_of_utc = cutoff_date.astimezone(UTC)
        resolved_round = (
            cutoff_round
            if cutoff_round is not None
            else _infer_completed_round(target_matches_raw, as_of_utc)
        )
    elif cutoff_round is not None:
        as_of_utc = resolve_cutoff_round_date(target_matches_raw, cutoff_round)
        resolved_round = cutoff_round
    else:
        finished_target = [m for m in target_matches_raw if m.is_finished]
        if finished_target:
            as_of_utc = max(m.utc_date for m in finished_target) + timedelta(seconds=1)
        else:
            # Pré-temporada (Rodada 0, 0 jogos concluídos): âncora determinística 1h antes da estreia
            as_of_utc = resolve_cutoff_round_date(target_matches_raw, 0)
        resolved_round = _infer_completed_round(target_matches_raw, as_of_utc)

    # Temporada anterior: apenas jogos concluídos estritamente até as_of_utc
    prior_matches = [m for m in prior_matches_raw if m.is_finished and m.utc_date <= as_of_utc]

    # Temporada-alvo: separação estrita por timestamp UTC, mascarando placares futuros
    target_completed: list[Match] = []
    remaining: list[Match] = []
    for match in target_matches_raw:
        if match.is_finished and match.utc_date <= as_of_utc:
            target_completed.append(match)
        else:
            remaining.append(
                Match(
                    id=match.id,
                    season=match.season,
                    matchday=match.matchday,
                    utc_date=match.utc_date,
                    status="POSTPONED" if (resolved_round is not None and match.matchday <= resolved_round) else "SCHEDULED",
                    home_team_id=match.home_team_id,
                    away_team_id=match.away_team_id,
                    home_goals=None,
                    away_goals=None,
                )
            )

    remaining.sort(key=lambda m: (m.matchday, m.utc_date, m.id))
    training_matches = sorted(prior_matches + target_completed, key=lambda m: (m.utc_date, m.id))

    # Clubes promovidos (na temporada-alvo mas ausentes da temporada anterior)
    prior_set = set(prior_team_ids)
    promoted_team_ids = sorted(tid for tid in target_team_ids if tid not in prior_set)

    # 4 rebaixados da temporada anterior identificados estritamente via tabela final da temporada anterior
    prior_standings = compute_standings(prior_team_ids, prior_matches, teams)
    relegated_team_ids = [row.team_id for row in prior_standings[-4:]] if len(prior_standings) >= 4 else []

    postponed_pending_count = (
        sum(1 for m in remaining if resolved_round is not None and m.matchday <= resolved_round)
        if resolved_round is not None
        else 0
    )

    current_standings = compute_standings(target_team_ids, target_completed, teams)

    return DatasetSnapshot(
        prior_season=prior_season,
        target_season=target_season,
        cutoff_round=resolved_round,
        as_of_utc=as_of_utc,
        is_cutoff_mode=is_cutoff_mode,
        teams=teams,
        prior_team_ids=prior_team_ids,
        target_team_ids=target_team_ids,
        promoted_team_ids=promoted_team_ids,
        relegated_team_ids=relegated_team_ids,
        prior_matches=prior_matches,
        target_completed_matches=target_completed,
        training_matches=training_matches,
        remaining_matches=remaining,
        postponed_pending_count=postponed_pending_count,
        current_standings=current_standings,
    )


def _infer_completed_round(target_matches: list[Match], as_of_utc: datetime) -> int:
    by_round: dict[int, list[Match]] = {}
    for match in target_matches:
        by_round.setdefault(match.matchday, []).append(match)

    completed_round = 0
    for md in sorted(by_round):
        ms = by_round[md]
        done = sum(1 for m in ms if m.is_finished and m.utc_date <= as_of_utc)
        if done >= (len(ms) + 1) // 2:
            completed_round = md
    return completed_round
