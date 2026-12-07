"""Schemas Pydantic e exportação atômica dos 4 contratos JSON definidos no SPEC.md."""

from __future__ import annotations

import json
import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Literal

import numpy as np
from numpy.typing import NDArray
from pydantic import BaseModel, ConfigDict, Field, model_validator

from brasileirao.ingestion import DatasetSnapshot
from brasileirao.model import DixonColesModel
from brasileirao.simulator import PrecomputedMatchDistribution, SimulationResult
from brasileirao.validation import HistoryResult, WalkForwardResult

FiniteFloat = Annotated[float, Field(allow_inf_nan=False)]
ProbFloat = Annotated[float, Field(ge=0.0, le=1.0, allow_inf_nan=False)]


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---------------------------------------------------------------------------
# Contrato 1: latest.json
# ---------------------------------------------------------------------------


class PromotedPriorSchema(_StrictModel):
    attack: FiniteFloat
    defense: FiniteFloat


class ModelParamsSchema(_StrictModel):
    intercept: FiniteFloat
    home_advantage: FiniteFloat
    rho: FiniteFloat
    half_life_days: Annotated[float, Field(gt=0.0, allow_inf_nan=False)]
    l2_penalty: Annotated[float, Field(ge=0.0, allow_inf_nan=False)]
    promoted_prior: PromotedPriorSchema
    promoted_team_ids: list[int]


class CurrentStandingSchema(_StrictModel):
    rank: int = Field(ge=1, le=20)
    played: int = Field(ge=0)
    points: int = Field(ge=0)
    wins: int = Field(ge=0)
    draws: int = Field(ge=0)
    losses: int = Field(ge=0)
    gf: int = Field(ge=0)
    ga: int = Field(ge=0)
    gd: int

    @model_validator(mode="after")
    def _check_consistency(self) -> CurrentStandingSchema:
        if self.wins + self.draws + self.losses != self.played:
            raise ValueError("wins + draws + losses deve igualar played.")
        if self.wins * 3 + self.draws != self.points:
            raise ValueError("points deve igualar 3*wins + draws.")
        if self.gf - self.ga != self.gd:
            raise ValueError("gd deve igualar gf - ga.")
        return self


class TeamRatingsSchema(_StrictModel):
    attack: FiniteFloat
    defense: FiniteFloat
    overall: FiniteFloat


class TeamProjectionsSchema(_StrictModel):
    projected_rank: int = Field(ge=1, le=20)
    expected_points: Annotated[float, Field(ge=0.0, allow_inf_nan=False)]
    points_p10: Annotated[float, Field(ge=0.0, allow_inf_nan=False)]
    points_p50: Annotated[float, Field(ge=0.0, allow_inf_nan=False)]
    points_p90: Annotated[float, Field(ge=0.0, allow_inf_nan=False)]
    prob_title: ProbFloat
    prob_g4: ProbFloat
    prob_g6: ProbFloat
    prob_z4: ProbFloat
    position_probs: list[ProbFloat] = Field(min_length=20, max_length=20)

    @model_validator(mode="after")
    def _check_probs(self) -> TeamProjectionsSchema:
        if not math.isclose(sum(self.position_probs), 1.0, abs_tol=1e-4):
            raise ValueError(f"position_probs deve somar 1.0, obtido {sum(self.position_probs):.6f}")
        if not (self.points_p10 <= self.points_p50 <= self.points_p90):
            raise ValueError("Percentis de pontos devem satisfazer p10 <= p50 <= p90.")
        return self


class NextMatchSchema(_StrictModel):
    match_id: int
    matchday: int = Field(ge=1)
    utc_date: str
    opponent_short_name: str
    opponent_tla: str
    is_home: bool
    p_win: ProbFloat
    p_draw: ProbFloat
    p_loss: ProbFloat

    @model_validator(mode="after")
    def _check_sum(self) -> NextMatchSchema:
        total = self.p_win + self.p_draw + self.p_loss
        if not math.isclose(total, 1.0, abs_tol=1e-4):
            raise ValueError(f"next_match probs devem somar 1.0, obtido {total:.6f}")
        return self


class LatestTeamSchema(_StrictModel):
    id: int
    name: str
    short_name: str
    tla: str
    crest: str
    is_promoted: bool
    current: CurrentStandingSchema
    ratings: TeamRatingsSchema
    projections: TeamProjectionsSchema
    next_match: NextMatchSchema | None = None


class LatestPayload(_StrictModel):
    schema_version: Literal["1.0"] = "1.0"
    generated_at: str
    competition: str
    target_season: int
    training_seasons: list[int] = Field(min_length=2, max_length=2)
    cutoff_round: int = Field(ge=0)
    as_of_utc: str
    is_cutoff_mode: bool
    simulations: int = Field(gt=0)
    completed_matches: int = Field(ge=0)
    remaining_matches: int = Field(ge=0)
    postponed_pending_count: int = Field(ge=0)
    model_params: ModelParamsSchema
    teams: list[LatestTeamSchema] = Field(min_length=20, max_length=20)

    @model_validator(mode="after")
    def _check_global_invariants(self) -> LatestPayload:
        ids = [t.id for t in self.teams]
        if len(set(ids)) != 20:
            raise ValueError("latest.json contém IDs de clubes duplicados.")

        # Balanço da tabela atual
        if sum(t.current.wins for t in self.teams) != sum(t.current.losses for t in self.teams):
            raise ValueError("Balanço inválido na tabela: soma(vitórias) != soma(derrotas).")
        if sum(t.current.gf for t in self.teams) != sum(t.current.ga for t in self.teams):
            raise ValueError("Balanço inválido na tabela: soma(GP) != soma(GC).")
        if sum(t.current.played for t in self.teams) != 2 * self.completed_matches:
            raise ValueError("soma(jogos) na tabela != 2 * completed_matches.")

        # Somas das zonas e colunas da matriz de posições
        sum_title = sum(t.projections.prob_title for t in self.teams)
        sum_g4 = sum(t.projections.prob_g4 for t in self.teams)
        sum_g6 = sum(t.projections.prob_g6 for t in self.teams)
        sum_z4 = sum(t.projections.prob_z4 for t in self.teams)
        if not math.isclose(sum_title, 1.0, abs_tol=1e-3):
            raise ValueError(f"Soma prob_title != 1.0 ({sum_title:.6f}).")
        if not math.isclose(sum_g4, 4.0, abs_tol=1e-3):
            raise ValueError(f"Soma prob_g4 != 4.0 ({sum_g4:.6f}).")
        if not math.isclose(sum_g6, 6.0, abs_tol=1e-3):
            raise ValueError(f"Soma prob_g6 != 6.0 ({sum_g6:.6f}).")
        if not math.isclose(sum_z4, 4.0, abs_tol=1e-3):
            raise ValueError(f"Soma prob_z4 != 4.0 ({sum_z4:.6f}).")

        for pos in range(20):
            col_sum = sum(t.projections.position_probs[pos] for t in self.teams)
            if not math.isclose(col_sum, 1.0, abs_tol=1e-3):
                raise ValueError(f"Coluna {pos + 1} de position_probs soma {col_sum:.6f} != 1.0.")

        return self


# ---------------------------------------------------------------------------
# Contrato 2: simulator.json
# ---------------------------------------------------------------------------


class SimulatorTeamSchema(_StrictModel):
    idx: int = Field(ge=0, lt=20)
    id: int
    short_name: str
    tla: str
    crest: str
    played: int = Field(ge=0)
    points: int = Field(ge=0)
    wins: int = Field(ge=0)
    draws: int = Field(ge=0)
    losses: int = Field(ge=0)
    gf: int = Field(ge=0)
    ga: int = Field(ge=0)


class SimulatorMatchSchema(_StrictModel):
    id: int
    matchday: int = Field(ge=1)
    utc_date: str
    is_postponed: bool
    home_idx: int = Field(ge=0, lt=20)
    away_idx: int = Field(ge=0, lt=20)
    expected_goals: tuple[
        Annotated[float, Field(gt=0.0, allow_inf_nan=False)],
        Annotated[float, Field(gt=0.0, allow_inf_nan=False)],
    ]
    probs_1x2: tuple[ProbFloat, ProbFloat, ProbFloat]
    score_probs: list[ProbFloat]

    @model_validator(mode="after")
    def _check_match(self) -> SimulatorMatchSchema:
        if self.home_idx == self.away_idx:
            raise ValueError("home_idx e away_idx devem ser distintos.")
        if not math.isclose(sum(self.probs_1x2), 1.0, abs_tol=1e-5):
            raise ValueError(f"probs_1x2 deve somar 1.0, obtido {sum(self.probs_1x2):.6f}")
        if not math.isclose(sum(self.score_probs), 1.0, abs_tol=1e-6):
            raise ValueError(f"score_probs deve somar 1.0, obtido {sum(self.score_probs):.6f}")
        return self


class SimulatorPayload(_StrictModel):
    schema_version: Literal["1.0"] = "1.0"
    generated_at: str
    target_season: int
    cutoff_round: int = Field(ge=0)
    as_of_utc: str
    default_simulations: int = Field(gt=0)
    max_goals: int = Field(ge=1)
    teams: list[SimulatorTeamSchema] = Field(min_length=20, max_length=20)
    matches: list[SimulatorMatchSchema]

    @model_validator(mode="after")
    def _check_dimensions(self) -> SimulatorPayload:
        expected_len = (self.max_goals + 1) ** 2
        if [t.idx for t in self.teams] != list(range(20)):
            raise ValueError("simulator.json teams devem ter idx sequencial 0..19.")
        if len({t.id for t in self.teams}) != 20:
            raise ValueError("simulator.json contém IDs de clubes duplicados.")
        seen_match_ids: set[int] = set()
        for m in self.matches:
            if m.id in seen_match_ids:
                raise ValueError(f"simulator.json contém partida duplicada: id={m.id}")
            seen_match_ids.add(m.id)
            if len(m.score_probs) != expected_len:
                raise ValueError(
                    f"score_probs da partida {m.id} tem tamanho {len(m.score_probs)} != {expected_len}."
                )
        return self


# ---------------------------------------------------------------------------
# Contrato 3: history.json
# ---------------------------------------------------------------------------


class HistoryRoundSchema(_StrictModel):
    round: int = Field(ge=0)
    label: str
    as_of_utc: str
    completed_matches: int = Field(ge=0)


class HistoryTeamSchema(_StrictModel):
    id: int
    short_name: str
    tla: str
    crest: str
    rank: list[int]
    points: list[int]
    expected_points: list[Annotated[float, Field(ge=0.0, allow_inf_nan=False)]]
    prob_title: list[ProbFloat]
    prob_g4: list[ProbFloat]
    prob_g6: list[ProbFloat]
    prob_z4: list[ProbFloat]
    attack: list[FiniteFloat]
    defense: list[FiniteFloat]


class HistoryPayload(_StrictModel):
    schema_version: Literal["1.0"] = "1.0"
    generated_at: str
    target_season: int
    cutoff_round: int = Field(ge=0)
    rounds: list[HistoryRoundSchema] = Field(min_length=1)
    teams: list[HistoryTeamSchema] = Field(min_length=20, max_length=20)

    @model_validator(mode="after")
    def _check_series(self) -> HistoryPayload:
        n_rounds = len(self.rounds)
        round_nums = [r.round for r in self.rounds]
        if round_nums != sorted(round_nums) or len(set(round_nums)) != n_rounds:
            raise ValueError("Rodadas em history.json devem ser estritamente crescentes.")

        if len({t.id for t in self.teams}) != 20:
            raise ValueError("history.json contém IDs de clubes duplicados.")

        for t in self.teams:
            for field_name in (
                "rank",
                "points",
                "expected_points",
                "prob_title",
                "prob_g4",
                "prob_g6",
                "prob_z4",
                "attack",
                "defense",
            ):
                if len(getattr(t, field_name)) != n_rounds:
                    raise ValueError(
                        f"Série '{field_name}' do clube {t.id} não corresponde ao número de rodadas ({n_rounds})."
                    )

        for idx in range(n_rounds):
            if not math.isclose(sum(t.prob_title[idx] for t in self.teams), 1.0, abs_tol=1e-2):
                raise ValueError(f"Soma prob_title != 1.0 na rodada índice {idx}.")
            if not math.isclose(sum(t.prob_g4[idx] for t in self.teams), 4.0, abs_tol=1e-2):
                raise ValueError(f"Soma prob_g4 != 4.0 na rodada índice {idx}.")
            if not math.isclose(sum(t.prob_g6[idx] for t in self.teams), 6.0, abs_tol=1e-2):
                raise ValueError(f"Soma prob_g6 != 6.0 na rodada índice {idx}.")
            if not math.isclose(sum(t.prob_z4[idx] for t in self.teams), 4.0, abs_tol=1e-2):
                raise ValueError(f"Soma prob_z4 != 4.0 na rodada índice {idx}.")

        return self


# ---------------------------------------------------------------------------
# Contrato 4: validation.json
# ---------------------------------------------------------------------------


class ScoreMetricsSchema(_StrictModel):
    brier: Annotated[float, Field(ge=0.0, le=2.0, allow_inf_nan=False)]
    log_loss: Annotated[float, Field(ge=0.0, allow_inf_nan=False)]
    rps: Annotated[float, Field(ge=0.0, le=1.0, allow_inf_nan=False)]
    accuracy: ProbFloat


class ValidationSummarySchema(_StrictModel):
    model: ScoreMetricsSchema
    baseline: ScoreMetricsSchema
    skill_score_brier: FiniteFloat
    skill_score_log_loss: FiniteFloat
    ece: ProbFloat


class CalibrationBinSchema(_StrictModel):
    bin_start: ProbFloat
    bin_end: ProbFloat
    mean_predicted: ProbFloat
    observed_frequency: ProbFloat
    count: int = Field(gt=0)


class OutcomeCalibrationSchema(_StrictModel):
    mean_predicted: ProbFloat
    observed_frequency: ProbFloat


class OutcomeBreakdownSchema(_StrictModel):
    home: OutcomeCalibrationSchema
    draw: OutcomeCalibrationSchema
    away: OutcomeCalibrationSchema


class RoundValidationSchema(_StrictModel):
    round: int = Field(ge=1)
    matches: int = Field(gt=0)
    model_brier: Annotated[float, Field(ge=0.0, le=2.0, allow_inf_nan=False)]
    baseline_brier: Annotated[float, Field(ge=0.0, le=2.0, allow_inf_nan=False)]
    cumulative_model_brier: Annotated[float, Field(ge=0.0, le=2.0, allow_inf_nan=False)]
    cumulative_baseline_brier: Annotated[float, Field(ge=0.0, le=2.0, allow_inf_nan=False)]
    cumulative_model_log_loss: Annotated[float, Field(ge=0.0, allow_inf_nan=False)]
    cumulative_baseline_log_loss: Annotated[float, Field(ge=0.0, allow_inf_nan=False)]


class ValidationPayload(_StrictModel):
    schema_version: Literal["1.0"] = "1.0"
    generated_at: str
    target_season: int
    evaluated_rounds: tuple[int, int]
    total_matches_evaluated: int = Field(ge=0)
    summary: ValidationSummarySchema
    calibration: list[CalibrationBinSchema]
    outcome_breakdown: OutcomeBreakdownSchema
    by_round: list[RoundValidationSchema]

    @model_validator(mode="after")
    def _check_counts(self) -> ValidationPayload:
        if sum(r.matches for r in self.by_round) != self.total_matches_evaluated:
            raise ValueError("Soma de partidas por rodada != total_matches_evaluated.")
        if sum(b.count for b in self.calibration) != 3 * self.total_matches_evaluated:
            raise ValueError("Soma de contagens da calibração != 3 * total_matches_evaluated.")
        return self


# ---------------------------------------------------------------------------
# Utilitários de arredondamento e formatação
# ---------------------------------------------------------------------------


def format_utc_iso(dt: datetime) -> str:
    """Formata datetime em ISO-8601 UTC com sufixo 'Z'."""
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def round_probabilities_to_unit_sum(
    probs: Sequence[float] | NDArray[np.float64],
    decimals: int = 5,
) -> list[float]:
    """Arredonda vetor de probabilidades pelo método do maior resto preservando soma exata 1.0."""
    arr = np.asarray(probs, dtype=np.float64)
    if arr.ndim != 1 or arr.size == 0:
        raise ValueError("Vetor de probabilidades deve ser 1D e não vazio.")
    if np.any(~np.isfinite(arr)) or np.any(arr < 0.0):
        raise ValueError("Probabilidades devem ser finitas e não-negativas.")

    total = float(arr.sum())
    if total <= 0.0:
        raise ValueError("Soma das probabilidades deve ser estritamente positiva.")

    normalized = arr / total
    scale = 10**decimals
    scaled = normalized * scale
    floors = np.floor(scaled).astype(np.int64)
    remainder = int(scale - int(floors.sum()))

    if remainder > 0:
        frac = scaled - floors
        order = np.argsort(-frac, kind="stable")
        floors[order[:remainder]] += 1
    elif remainder < 0:
        frac = scaled - floors
        order = np.argsort(frac, kind="stable")
        for idx in order:
            if remainder == 0:
                break
            if floors[idx] > 0:
                floors[idx] -= 1
                remainder += 1

    return [round(int(v) / scale, decimals) for v in floors]


def _next_match_by_team(
    snapshot: DatasetSnapshot,
    distributions: list[PrecomputedMatchDistribution],
) -> dict[int, NextMatchSchema]:
    """Seleciona o próximo jogo cronológico de cada clube a partir das distribuições restantes."""
    by_team: dict[int, list[tuple[PrecomputedMatchDistribution, bool]]] = {}
    for dist in distributions:
        by_team.setdefault(dist.match.home_team_id, []).append((dist, True))
        by_team.setdefault(dist.match.away_team_id, []).append((dist, False))

    result: dict[int, NextMatchSchema] = {}
    for tid, items in by_team.items():
        dist, is_home = min(
            items,
            key=lambda item: (item[0].match.utc_date, item[0].match.matchday, item[0].match.id),
        )
        m = dist.match
        opp_id = m.away_team_id if is_home else m.home_team_id
        opp = snapshot.teams[opp_id]
        p_home, p_draw, p_away = dist.probs_1x2
        raw_triplet = (p_home, p_draw, p_away) if is_home else (p_away, p_draw, p_home)
        p_win, p_drw, p_loss = round_probabilities_to_unit_sum(raw_triplet, decimals=4)

        result[tid] = NextMatchSchema(
            match_id=m.id,
            matchday=m.matchday,
            utc_date=format_utc_iso(m.utc_date),
            opponent_short_name=opp.short_name,
            opponent_tla=opp.tla,
            is_home=is_home,
            p_win=p_win,
            p_draw=p_drw,
            p_loss=p_loss,
        )
    return result


# ---------------------------------------------------------------------------
# Builders dos 4 payloads validados
# ---------------------------------------------------------------------------


def build_latest_payload(
    *,
    competition: str,
    snapshot: DatasetSnapshot,
    model: DixonColesModel,
    simulation: SimulationResult,
    generated_at: datetime,
) -> LatestPayload:
    promoted_set = set(snapshot.promoted_team_ids)
    next_matches = _next_match_by_team(snapshot, simulation.match_distributions)

    teams_out: list[LatestTeamSchema] = []
    for row in snapshot.current_standings:
        tid = row.team_id
        team = snapshot.teams[tid]
        proj = simulation.projections[tid]
        atk = round(model.attack[tid], 4)
        dfn = round(model.defense[tid], 4)

        pos_probs = [round(p, 6) for p in proj.position_probs]
        teams_out.append(
            LatestTeamSchema(
                id=tid,
                name=team.name,
                short_name=team.short_name,
                tla=team.tla,
                crest=team.crest,
                is_promoted=tid in promoted_set,
                current=CurrentStandingSchema(
                    rank=row.rank,
                    played=row.played,
                    points=row.points,
                    wins=row.wins,
                    draws=row.draws,
                    losses=row.losses,
                    gf=row.gf,
                    ga=row.ga,
                    gd=row.gd,
                ),
                ratings=TeamRatingsSchema(
                    attack=atk,
                    defense=dfn,
                    overall=round(atk + dfn, 4),
                ),
                projections=TeamProjectionsSchema(
                    projected_rank=proj.projected_rank,
                    expected_points=round(proj.expected_points, 2),
                    points_p10=round(proj.points_p10, 1),
                    points_p50=round(proj.points_p50, 1),
                    points_p90=round(proj.points_p90, 1),
                    prob_title=round(proj.prob_title, 6),
                    prob_g4=round(proj.prob_g4, 6),
                    prob_g6=round(proj.prob_g6, 6),
                    prob_z4=round(proj.prob_z4, 6),
                    position_probs=pos_probs,
                ),
                next_match=next_matches.get(tid),
            )
        )

    cutoff_round = snapshot.cutoff_round if snapshot.cutoff_round is not None else 0
    return LatestPayload(
        schema_version="1.0",
        generated_at=format_utc_iso(generated_at),
        competition=competition.upper(),
        target_season=snapshot.target_season,
        training_seasons=[snapshot.prior_season, snapshot.target_season],
        cutoff_round=cutoff_round,
        as_of_utc=format_utc_iso(snapshot.as_of_utc),
        is_cutoff_mode=snapshot.is_cutoff_mode,
        simulations=simulation.n_simulations,
        completed_matches=len(snapshot.target_completed_matches),
        remaining_matches=len(snapshot.remaining_matches),
        postponed_pending_count=snapshot.postponed_pending_count,
        model_params=ModelParamsSchema(
            intercept=round(model.intercept, 4),
            home_advantage=round(model.home_advantage, 4),
            rho=round(model.rho, 4),
            half_life_days=round(model.half_life_days, 2),
            l2_penalty=round(model.l2_penalty, 4),
            promoted_prior=PromotedPriorSchema(
                attack=round(model.promoted_prior.attack, 4),
                defense=round(model.promoted_prior.defense, 4),
            ),
            promoted_team_ids=list(model.promoted_team_ids),
        ),
        teams=teams_out,
    )


def build_simulator_payload(
    *,
    snapshot: DatasetSnapshot,
    simulation: SimulationResult,
    generated_at: datetime,
    score_decimals: int = 5,
) -> SimulatorPayload:
    n_cols = simulation.max_goals + 1
    cutoff_round = snapshot.cutoff_round if snapshot.cutoff_round is not None else 0

    teams_out: list[SimulatorTeamSchema] = []
    for idx, row in enumerate(snapshot.current_standings):
        team = snapshot.teams[row.team_id]
        teams_out.append(
            SimulatorTeamSchema(
                idx=idx,
                id=row.team_id,
                short_name=team.short_name,
                tla=team.tla,
                crest=team.crest,
                played=row.played,
                points=row.points,
                wins=row.wins,
                draws=row.draws,
                losses=row.losses,
                gf=row.gf,
                ga=row.ga,
            )
        )

    matches_out: list[SimulatorMatchSchema] = []
    for dist in simulation.match_distributions:
        m = dist.match
        # Arredondamento compacto da matriz 8x8 com soma exata igual a 1.0
        score_probs = round_probabilities_to_unit_sum(dist.score_probs_flat, decimals=score_decimals)

        # Deriva probs_1x2 diretamente da matriz arredondada para paridade exata no Web Worker
        p_home = round(
            sum(score_probs[h * n_cols + a] for h in range(n_cols) for a in range(h)),
            score_decimals,
        )
        p_draw = round(
            sum(score_probs[h * n_cols + h] for h in range(n_cols)),
            score_decimals,
        )
        p_away = round(
            sum(score_probs[h * n_cols + a] for h in range(n_cols) for a in range(h + 1, n_cols)),
            score_decimals,
        )

        is_postponed = m.status == "POSTPONED" or (
            snapshot.cutoff_round is not None and m.matchday <= snapshot.cutoff_round
        )

        matches_out.append(
            SimulatorMatchSchema(
                id=m.id,
                matchday=m.matchday,
                utc_date=format_utc_iso(m.utc_date),
                is_postponed=is_postponed,
                home_idx=dist.home_idx,
                away_idx=dist.away_idx,
                expected_goals=(
                    round(dist.expected_goals[0], 3),
                    round(dist.expected_goals[1], 3),
                ),
                probs_1x2=(p_home, p_draw, p_away),
                score_probs=score_probs,
            )
        )

    return SimulatorPayload(
        schema_version="1.0",
        generated_at=format_utc_iso(generated_at),
        target_season=snapshot.target_season,
        cutoff_round=cutoff_round,
        as_of_utc=format_utc_iso(snapshot.as_of_utc),
        default_simulations=simulation.n_simulations,
        max_goals=simulation.max_goals,
        teams=teams_out,
        matches=matches_out,
    )


def build_history_payload(
    *,
    snapshot: DatasetSnapshot,
    history: HistoryResult,
    generated_at: datetime,
) -> HistoryPayload:
    rounds_out = [
        HistoryRoundSchema(
            round=r.round,
            label=r.label,
            as_of_utc=format_utc_iso(r.as_of_utc),
            completed_matches=r.completed_matches,
        )
        for r in history.rounds
    ]

    teams_out: list[HistoryTeamSchema] = []
    for tid in history.team_ids:
        team = snapshot.teams[tid]
        s = history.series[tid]
        teams_out.append(
            HistoryTeamSchema(
                id=tid,
                short_name=team.short_name,
                tla=team.tla,
                crest=team.crest,
                rank=list(s.rank),
                points=list(s.points),
                expected_points=[round(v, 2) for v in s.expected_points],
                prob_title=[round(v, 4) for v in s.prob_title],
                prob_g4=[round(v, 4) for v in s.prob_g4],
                prob_g6=[round(v, 4) for v in s.prob_g6],
                prob_z4=[round(v, 4) for v in s.prob_z4],
                attack=[round(v, 4) for v in s.attack],
                defense=[round(v, 4) for v in s.defense],
            )
        )

    return HistoryPayload(
        schema_version="1.0",
        generated_at=format_utc_iso(generated_at),
        target_season=history.target_season,
        cutoff_round=history.cutoff_round,
        rounds=rounds_out,
        teams=teams_out,
    )


def build_validation_payload(
    *,
    validation: WalkForwardResult,
    generated_at: datetime,
) -> ValidationPayload:
    return ValidationPayload(
        schema_version="1.0",
        generated_at=format_utc_iso(generated_at),
        target_season=validation.target_season,
        evaluated_rounds=validation.evaluated_rounds,
        total_matches_evaluated=validation.total_matches_evaluated,
        summary=ValidationSummarySchema(
            model=ScoreMetricsSchema(
                brier=round(validation.model_summary.brier, 4),
                log_loss=round(validation.model_summary.log_loss, 4),
                rps=round(validation.model_summary.rps, 4),
                accuracy=round(validation.model_summary.accuracy, 4),
            ),
            baseline=ScoreMetricsSchema(
                brier=round(validation.baseline_summary.brier, 4),
                log_loss=round(validation.baseline_summary.log_loss, 4),
                rps=round(validation.baseline_summary.rps, 4),
                accuracy=round(validation.baseline_summary.accuracy, 4),
            ),
            skill_score_brier=round(validation.skill_score_brier, 4),
            skill_score_log_loss=round(validation.skill_score_log_loss, 4),
            ece=round(validation.ece, 4),
        ),
        calibration=[
            CalibrationBinSchema(
                bin_start=b.bin_start,
                bin_end=b.bin_end,
                mean_predicted=round(b.mean_predicted, 4),
                observed_frequency=round(b.observed_frequency, 4),
                count=b.count,
            )
            for b in validation.calibration
        ],
        outcome_breakdown=OutcomeBreakdownSchema(
            home=OutcomeCalibrationSchema(
                mean_predicted=round(validation.outcome_breakdown["home"].mean_predicted, 4),
                observed_frequency=round(validation.outcome_breakdown["home"].observed_frequency, 4),
            ),
            draw=OutcomeCalibrationSchema(
                mean_predicted=round(validation.outcome_breakdown["draw"].mean_predicted, 4),
                observed_frequency=round(validation.outcome_breakdown["draw"].observed_frequency, 4),
            ),
            away=OutcomeCalibrationSchema(
                mean_predicted=round(validation.outcome_breakdown["away"].mean_predicted, 4),
                observed_frequency=round(validation.outcome_breakdown["away"].observed_frequency, 4),
            ),
        ),
        by_round=[
            RoundValidationSchema(
                round=r.round,
                matches=r.matches,
                model_brier=round(r.model_brier, 4),
                baseline_brier=round(r.baseline_brier, 4),
                cumulative_model_brier=round(r.cumulative_model_brier, 4),
                cumulative_baseline_brier=round(r.cumulative_baseline_brier, 4),
                cumulative_model_log_loss=round(r.cumulative_model_log_loss, 4),
                cumulative_baseline_log_loss=round(r.cumulative_baseline_log_loss, 4),
            )
            for r in validation.by_round
        ],
    )


# ---------------------------------------------------------------------------
# Escrita atômica em disco
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class ExportReport:
    output_dir: Path
    files: dict[str, Path]
    sizes_bytes: dict[str, int]
    latest: LatestPayload
    simulator: SimulatorPayload
    history: HistoryPayload
    validation: ValidationPayload


def write_json_atomic(path: Path, payload: BaseModel) -> int:
    """Valida via Pydantic, serializa em JSON compacto (UTF-8, sem NaN) e grava atomicamente."""
    path.parent.mkdir(parents=True, exist_ok=True)
    # Revalida via model_validate(model_dump()) garantindo conformidade estrita antes de gravar
    raw_dict = payload.model_dump(mode="json")
    type(payload).model_validate(raw_dict)

    encoded = json.dumps(
        raw_dict,
        ensure_ascii=False,
        separators=(",", ":"),
        allow_nan=False,
    )
    tmp_path = path.with_suffix(".json.tmp")
    tmp_path.write_text(encoded + "\n", encoding="utf-8")
    tmp_path.replace(path)
    return path.stat().st_size


def export_all(
    *,
    output_dir: Path,
    competition: str,
    snapshot: DatasetSnapshot,
    model: DixonColesModel,
    simulation: SimulationResult,
    history: HistoryResult,
    validation: WalkForwardResult,
    generated_at: datetime | None = None,
) -> ExportReport:
    """Constrói, valida com Pydantic e grava os 4 contratos JSON em `output_dir`."""
    now = (generated_at or datetime.now(UTC)).astimezone(UTC)

    latest = build_latest_payload(
        competition=competition,
        snapshot=snapshot,
        model=model,
        simulation=simulation,
        generated_at=now,
    )
    simulator = build_simulator_payload(
        snapshot=snapshot,
        simulation=simulation,
        generated_at=now,
    )
    history_payload = build_history_payload(
        snapshot=snapshot,
        history=history,
        generated_at=now,
    )
    validation_payload = build_validation_payload(
        validation=validation,
        generated_at=now,
    )

    payloads: dict[str, BaseModel] = {
        "latest.json": latest,
        "simulator.json": simulator,
        "history.json": history_payload,
        "validation.json": validation_payload,
    }

    files: dict[str, Path] = {}
    sizes: dict[str, int] = {}
    for filename, model_obj in payloads.items():
        target_path = output_dir / filename
        size_bytes = write_json_atomic(target_path, model_obj)
        files[filename] = target_path
        sizes[filename] = size_bytes

    return ExportReport(
        output_dir=output_dir,
        files=files,
        sizes_bytes=sizes,
        latest=latest,
        simulator=simulator,
        history=history_payload,
        validation=validation_payload,
    )
