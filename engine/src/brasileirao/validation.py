"""Validação científica walk-forward sem vazamento e reconstrução do histórico rodada a rodada."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from brasileirao.config import ModelConfig
from brasileirao.ingestion import (
    DatasetSnapshot,
    Match,
    build_snapshot,
    compute_standings,
    resolve_cutoff_round_date,
)
from brasileirao.model import (
    DixonColesModel,
    PromotedPrior,
    estimate_promoted_prior,
    fit_dixon_coles,
)
from brasileirao.simulator import SimulationResult, simulate_season

# Deslocamento de fuso de Brasília (UTC-3) para agrupar jogos da mesma noite/rodada no Brasil
# sem permitir que um jogo das 20h BRT (23h UTC) ainda em andamento vaze para um jogo das
# 21h30 BRT (00h30 UTC do dia seguinte).
_BRT_OFFSET = timedelta(hours=3)


@dataclass(frozen=True)
class ScoreSummary:
    brier: float
    log_loss: float
    rps: float
    accuracy: float


@dataclass(frozen=True)
class CalibrationBin:
    bin_start: float
    bin_end: float
    mean_predicted: float
    observed_frequency: float
    count: int


@dataclass(frozen=True)
class OutcomeCalibration:
    mean_predicted: float
    observed_frequency: float


@dataclass(frozen=True)
class RoundValidationMetrics:
    round: int
    matches: int
    model_brier: float
    baseline_brier: float
    cumulative_model_brier: float
    cumulative_baseline_brier: float
    cumulative_model_log_loss: float
    cumulative_baseline_log_loss: float


@dataclass(frozen=True)
class MatchPredictionRecord:
    """Registro individual auditável de cada partida prevista no backtest walk-forward."""

    match_id: int
    matchday: int
    utc_date: datetime
    eval_cutoff_utc: datetime
    max_train_utc: datetime | None
    n_train_matches: int
    outcome_idx: int  # 0 = Mandante, 1 = Empate, 2 = Visitante
    model_probs: tuple[float, float, float]
    baseline_probs: tuple[float, float, float]
    model_brier: float
    baseline_brier: float
    model_log_loss: float
    baseline_log_loss: float
    model_rps: float
    baseline_rps: float
    model_correct: bool
    baseline_correct: bool


@dataclass(frozen=True)
class WalkForwardResult:
    target_season: int
    evaluated_rounds: tuple[int, int]
    total_matches_evaluated: int
    model_summary: ScoreSummary
    baseline_summary: ScoreSummary
    skill_score_brier: float
    skill_score_log_loss: float
    ece: float
    calibration: list[CalibrationBin]
    outcome_breakdown: dict[str, OutcomeCalibration]
    by_round: list[RoundValidationMetrics]
    predictions: list[MatchPredictionRecord]


@dataclass(frozen=True)
class HistoryRoundMeta:
    round: int
    label: str
    as_of_utc: datetime
    completed_matches: int


@dataclass(frozen=True)
class TeamHistorySeries:
    team_id: int
    rank: list[int]
    points: list[int]
    expected_points: list[float]
    prob_title: list[float]
    prob_g4: list[float]
    prob_g6: list[float]
    prob_z4: list[float]
    attack: list[float]
    defense: list[float]


@dataclass(frozen=True)
class HistoryResult:
    target_season: int
    cutoff_round: int
    rounds: list[HistoryRoundMeta]
    team_ids: list[int]
    series: dict[int, TeamHistorySeries]


def outcome_index(home_goals: int, away_goals: int) -> int:
    """Retorna 0 (mandante), 1 (empate) ou 2 (visitante)."""
    if home_goals > away_goals:
        return 0
    if home_goals == away_goals:
        return 1
    return 2


def brier_score_1x2(probs: tuple[float, float, float], actual_idx: int) -> float:
    """Brier Score multi-classe 1X2: sum_c (p_c - y_c)^2 em [0, 2]."""
    return sum((p - (1.0 if i == actual_idx else 0.0)) ** 2 for i, p in enumerate(probs))


def log_loss_1x2(probs: tuple[float, float, float], actual_idx: int) -> float:
    """Log-Loss multi-classe 1X2: -ln(max(p_y, 1e-15))."""
    return -math.log(max(probs[actual_idx], 1e-15))


def rps_1x2(probs: tuple[float, float, float], actual_idx: int) -> float:
    """Ranked Probability Score (RPS) para desfechos ordinais (H, D, A) em [0, 1]."""
    y0 = 1.0 if actual_idx == 0 else 0.0
    y1 = 1.0 if actual_idx == 1 else 0.0
    cdf_p0 = probs[0]
    cdf_y0 = y0
    cdf_p1 = probs[0] + probs[1]
    cdf_y1 = y0 + y1
    return 0.5 * ((cdf_p0 - cdf_y0) ** 2 + (cdf_p1 - cdf_y1) ** 2)


def _argmax3(probs: tuple[float, float, float]) -> int:
    if probs[0] >= probs[1] and probs[0] >= probs[2]:
        return 0
    if probs[1] >= probs[2]:
        return 1
    return 2


def compute_naive_baseline_probs(train_matches: list[Match]) -> tuple[float, float, float]:
    """Frequências empíricas históricas de (Mandante, Empate, Visitante) na janela de treino."""
    n_h = 0
    n_d = 0
    n_a = 0
    for m in train_matches:
        if not m.is_finished:
            continue
        assert m.home_goals is not None and m.away_goals is not None
        idx = outcome_index(m.home_goals, m.away_goals)
        if idx == 0:
            n_h += 1
        elif idx == 1:
            n_d += 1
        else:
            n_a += 1

    total = n_h + n_d + n_a
    if total == 0:
        return (1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0)
    return (n_h / total, n_d / total, n_a / total)


def compute_calibration_curve(
    probs_list: list[tuple[float, float, float]],
    outcome_indices: list[int],
    *,
    n_bins: int = 10,
) -> tuple[list[CalibrationBin], float]:
    """Calcula os bins da curva de calibração e o ECE sobre todos os pares 1X2 (3*M)."""
    if not probs_list:
        return [], 0.0

    bin_pred_sums = [0.0] * n_bins
    bin_obs_sums = [0.0] * n_bins
    bin_counts = [0] * n_bins

    for probs, actual_idx in zip(probs_list, outcome_indices, strict=True):
        for c, p in enumerate(probs):
            p_clamped = min(max(float(p), 0.0), 1.0)
            b_idx = min(int(p_clamped * n_bins), n_bins - 1)
            bin_pred_sums[b_idx] += p_clamped
            bin_obs_sums[b_idx] += 1.0 if c == actual_idx else 0.0
            bin_counts[b_idx] += 1

    total_pairs = sum(bin_counts)
    bins: list[CalibrationBin] = []
    ece = 0.0
    for b in range(n_bins):
        count = bin_counts[b]
        if count == 0:
            continue
        mean_pred = bin_pred_sums[b] / count
        obs_freq = bin_obs_sums[b] / count
        ece += (count / total_pairs) * abs(mean_pred - obs_freq)
        bins.append(
            CalibrationBin(
                bin_start=round(b / n_bins, 4),
                bin_end=round((b + 1) / n_bins, 4),
                mean_predicted=mean_pred,
                observed_frequency=obs_freq,
                count=count,
            )
        )

    return bins, ece


def _brt_date(dt: datetime) -> date:
    return (dt - _BRT_OFFSET).date()


def _skill_score(model_score: float, baseline_score: float) -> float:
    if baseline_score <= 0.0:
        return 0.0
    return 1.0 - (model_score / baseline_score)


def run_walk_forward_validation(
    snapshot: DatasetSnapshot,
    model_config: ModelConfig,
    *,
    n_calibration_bins: int = 10,
) -> WalkForwardResult:
    """Executa backtest walk-forward rigoroso sem vazamento na temporada-alvo.

    Para cada dia de jogos (fuso BRT) da temporada-alvo até a data de corte:
    - O conjunto de treino contém estritamente partidas concluídas com data real anterior
      ao início daquele bloco (`utc_date < t_eval` e dia BRT estritamente anterior).
    - O Estágio 1 do cold start (prior dos promovidos) utiliza exclusivamente partidas da
      temporada anterior anteriores a `t_eval`, nunca dados da temporada-alvo.
    - O baseline ingênuo utiliza exatamente a mesma janela de treino sem vazamento.
    """
    eval_matches = sorted(
        (m for m in snapshot.target_completed_matches if m.is_finished and m.utc_date <= snapshot.as_of_utc),
        key=lambda m: (m.utc_date, m.matchday, m.id),
    )

    if not eval_matches:
        empty_summary = ScoreSummary(brier=0.0, log_loss=0.0, rps=0.0, accuracy=0.0)
        return WalkForwardResult(
            target_season=snapshot.target_season,
            evaluated_rounds=(0, 0),
            total_matches_evaluated=0,
            model_summary=empty_summary,
            baseline_summary=empty_summary,
            skill_score_brier=0.0,
            skill_score_log_loss=0.0,
            ece=0.0,
            calibration=[],
            outcome_breakdown={
                "home": OutcomeCalibration(0.0, 0.0),
                "draw": OutcomeCalibration(0.0, 0.0),
                "away": OutcomeCalibration(0.0, 0.0),
            },
            by_round=[],
            predictions=[],
        )

    # Agrupa jogos concluídos da temporada-alvo por data real de rodada (dia civil BRT)
    blocks_by_day: dict[date, list[Match]] = {}
    for match in eval_matches:
        blocks_by_day.setdefault(_brt_date(match.utc_date), []).append(match)

    # Cache puro do Estágio 1 indexado pelo conjunto exato de IDs da temporada anterior
    prior_cache: dict[tuple[int, ...], tuple[list[int], PromotedPrior]] = {}
    predictions: list[MatchPredictionRecord] = []

    for eval_day in sorted(blocks_by_day):
        block = blocks_by_day[eval_day]
        eval_cutoff_utc = min(m.utc_date for m in block)

        # Filtro estrito anti-vazamento: apenas partidas de dias anteriores e utc_date < eval_cutoff_utc
        prior_train = [
            m
            for m in snapshot.prior_matches
            if m.is_finished and m.utc_date < eval_cutoff_utc and _brt_date(m.utc_date) < eval_day
        ]
        target_train = [
            m
            for m in eval_matches
            if m.utc_date < eval_cutoff_utc and _brt_date(m.utc_date) < eval_day
        ]

        # Estágio 1 do cold start estritamente sobre prior_train (zero dado da temporada-alvo)
        prior_key = tuple(m.id for m in prior_train)
        if prior_key not in prior_cache:
            prior_standings = compute_standings(snapshot.prior_team_ids, prior_train, snapshot.teams)
            relegated_ids = (
                [row.team_id for row in prior_standings[-4:]] if len(prior_standings) >= 4 else []
            )
            promoted_prior = estimate_promoted_prior(
                prior_team_ids=snapshot.prior_team_ids,
                prior_matches=prior_train,
                relegated_team_ids=relegated_ids,
                model_config=model_config,
            )
            prior_cache[prior_key] = (relegated_ids, promoted_prior)
        else:
            relegated_ids, promoted_prior = prior_cache[prior_key]

        training_matches = sorted(prior_train + target_train, key=lambda m: (m.utc_date, m.id))
        max_train_utc = max((m.utc_date for m in training_matches), default=None)

        # Garantia explícita de invariante temporal antes de treinar
        if max_train_utc is not None and max_train_utc >= eval_cutoff_utc:
            raise AssertionError(
                f"Vazamento temporal detectado no backtest: max_train_utc={max_train_utc} >= {eval_cutoff_utc}"
            )

        fold_snapshot = DatasetSnapshot(
            prior_season=snapshot.prior_season,
            target_season=snapshot.target_season,
            cutoff_round=None,
            as_of_utc=eval_cutoff_utc,
            is_cutoff_mode=True,
            teams=snapshot.teams,
            prior_team_ids=snapshot.prior_team_ids,
            target_team_ids=snapshot.target_team_ids,
            promoted_team_ids=snapshot.promoted_team_ids,
            relegated_team_ids=relegated_ids,
            prior_matches=prior_train,
            target_completed_matches=target_train,
            training_matches=training_matches,
            remaining_matches=[],
            postponed_pending_count=0,
            current_standings=[],
        )

        fold_model = fit_dixon_coles(
            fold_snapshot,
            model_config,
            precomputed_prior=promoted_prior,
        )
        baseline_probs = compute_naive_baseline_probs(training_matches)

        for match in block:
            assert match.home_goals is not None and match.away_goals is not None
            actual_idx = outcome_index(match.home_goals, match.away_goals)
            model_probs = fold_model.probs_1x2(match.home_team_id, match.away_team_id)

            predictions.append(
                MatchPredictionRecord(
                    match_id=match.id,
                    matchday=match.matchday,
                    utc_date=match.utc_date,
                    eval_cutoff_utc=eval_cutoff_utc,
                    max_train_utc=max_train_utc,
                    n_train_matches=len(training_matches),
                    outcome_idx=actual_idx,
                    model_probs=model_probs,
                    baseline_probs=baseline_probs,
                    model_brier=brier_score_1x2(model_probs, actual_idx),
                    baseline_brier=brier_score_1x2(baseline_probs, actual_idx),
                    model_log_loss=log_loss_1x2(model_probs, actual_idx),
                    baseline_log_loss=log_loss_1x2(baseline_probs, actual_idx),
                    model_rps=rps_1x2(model_probs, actual_idx),
                    baseline_rps=rps_1x2(baseline_probs, actual_idx),
                    model_correct=_argmax3(model_probs) == actual_idx,
                    baseline_correct=_argmax3(baseline_probs) == actual_idx,
                )
            )

    n_total = len(predictions)
    model_summary = ScoreSummary(
        brier=sum(r.model_brier for r in predictions) / n_total,
        log_loss=sum(r.model_log_loss for r in predictions) / n_total,
        rps=sum(r.model_rps for r in predictions) / n_total,
        accuracy=sum(1.0 for r in predictions if r.model_correct) / n_total,
    )
    baseline_summary = ScoreSummary(
        brier=sum(r.baseline_brier for r in predictions) / n_total,
        log_loss=sum(r.baseline_log_loss for r in predictions) / n_total,
        rps=sum(r.baseline_rps for r in predictions) / n_total,
        accuracy=sum(1.0 for r in predictions if r.baseline_correct) / n_total,
    )

    calibration, ece = compute_calibration_curve(
        [r.model_probs for r in predictions],
        [r.outcome_idx for r in predictions],
        n_bins=n_calibration_bins,
    )

    outcome_breakdown = {
        "home": OutcomeCalibration(
            mean_predicted=sum(r.model_probs[0] for r in predictions) / n_total,
            observed_frequency=sum(1.0 for r in predictions if r.outcome_idx == 0) / n_total,
        ),
        "draw": OutcomeCalibration(
            mean_predicted=sum(r.model_probs[1] for r in predictions) / n_total,
            observed_frequency=sum(1.0 for r in predictions if r.outcome_idx == 1) / n_total,
        ),
        "away": OutcomeCalibration(
            mean_predicted=sum(r.model_probs[2] for r in predictions) / n_total,
            observed_frequency=sum(1.0 for r in predictions if r.outcome_idx == 2) / n_total,
        ),
    }

    # Métricas por rodada (e acumuladas até cada rodada)
    preds_by_round: dict[int, list[MatchPredictionRecord]] = {}
    for rec in predictions:
        preds_by_round.setdefault(rec.matchday, []).append(rec)

    by_round: list[RoundValidationMetrics] = []
    cum_count = 0
    cum_m_brier = 0.0
    cum_b_brier = 0.0
    cum_m_ll = 0.0
    cum_b_ll = 0.0

    rounds_sorted = sorted(preds_by_round)
    for rnd in rounds_sorted:
        recs = preds_by_round[rnd]
        n_r = len(recs)
        r_m_brier = sum(r.model_brier for r in recs) / n_r
        r_b_brier = sum(r.baseline_brier for r in recs) / n_r

        cum_count += n_r
        cum_m_brier += sum(r.model_brier for r in recs)
        cum_b_brier += sum(r.baseline_brier for r in recs)
        cum_m_ll += sum(r.model_log_loss for r in recs)
        cum_b_ll += sum(r.baseline_log_loss for r in recs)

        by_round.append(
            RoundValidationMetrics(
                round=rnd,
                matches=n_r,
                model_brier=r_m_brier,
                baseline_brier=r_b_brier,
                cumulative_model_brier=cum_m_brier / cum_count,
                cumulative_baseline_brier=cum_b_brier / cum_count,
                cumulative_model_log_loss=cum_m_ll / cum_count,
                cumulative_baseline_log_loss=cum_b_ll / cum_count,
            )
        )

    return WalkForwardResult(
        target_season=snapshot.target_season,
        evaluated_rounds=(rounds_sorted[0], rounds_sorted[-1]),
        total_matches_evaluated=n_total,
        model_summary=model_summary,
        baseline_summary=baseline_summary,
        skill_score_brier=_skill_score(model_summary.brier, baseline_summary.brier),
        skill_score_log_loss=_skill_score(model_summary.log_loss, baseline_summary.log_loss),
        ece=ece,
        calibration=calibration,
        outcome_breakdown=outcome_breakdown,
        by_round=by_round,
        predictions=predictions,
    )


def build_round_history(
    snapshot: DatasetSnapshot,
    model_config: ModelConfig,
    *,
    n_simulations: int = 10_000,
    seed: int = 2026,
    final_model: DixonColesModel | None = None,
    final_simulation: SimulationResult | None = None,
) -> HistoryResult:
    """Reconstrói snapshots sequenciais para r = 0..cutoff_round usando corte por data.

    Opera estritamente sobre `snapshot` (cujas partidas posteriores a `snapshot.as_of_utc`
    já possuem placar mascarado como None), impedindo estruturalmente qualquer vazamento futuro.
    Quando `final_model` e `final_simulation` são fornecidos, reutiliza-os na rodada final
    para garantir paridade exata entre `history.json` e `latest.json`.
    """
    max_round = snapshot.cutoff_round if snapshot.cutoff_round is not None else 0
    all_target_matches = snapshot.target_completed_matches + snapshot.remaining_matches
    team_ids = [row.team_id for row in snapshot.current_standings]

    # Cache do estágio 1 por conjunto exato de partidas da temporada anterior
    prior_cache: dict[tuple[int, ...], PromotedPrior] = {}
    if final_model is not None:
        prior_cache[tuple(m.id for m in snapshot.prior_matches)] = final_model.promoted_prior

    rounds_meta: list[HistoryRoundMeta] = []
    acc_rank: dict[int, list[int]] = {tid: [] for tid in team_ids}
    acc_points: dict[int, list[int]] = {tid: [] for tid in team_ids}
    acc_exp_pts: dict[int, list[float]] = {tid: [] for tid in team_ids}
    acc_title: dict[int, list[float]] = {tid: [] for tid in team_ids}
    acc_g4: dict[int, list[float]] = {tid: [] for tid in team_ids}
    acc_g6: dict[int, list[float]] = {tid: [] for tid in team_ids}
    acc_z4: dict[int, list[float]] = {tid: [] for tid in team_ids}
    acc_atk: dict[int, list[float]] = {tid: [] for tid in team_ids}
    acc_def: dict[int, list[float]] = {tid: [] for tid in team_ids}

    available_rounds = {m.matchday for m in all_target_matches}
    round_sequence = [0] + [r for r in range(1, max_round + 1) if r in available_rounds]

    for r in round_sequence:
        if r == max_round and final_model is not None and final_simulation is not None:
            snap_r = snapshot
            model_r = final_model
            sim_r = final_simulation
        else:
            if r == max_round:
                as_of_r = snapshot.as_of_utc
            else:
                as_of_r = min(
                    resolve_cutoff_round_date(all_target_matches, r),
                    snapshot.as_of_utc,
                )

            snap_r = build_snapshot(
                prior_season=snapshot.prior_season,
                target_season=snapshot.target_season,
                prior_matches_raw=snapshot.prior_matches,
                target_matches_raw=all_target_matches,
                teams=snapshot.teams,
                cutoff_round=r,
                cutoff_date=as_of_r,
            )

            prior_key = tuple(m.id for m in snap_r.prior_matches)
            if prior_key not in prior_cache:
                prior_cache[prior_key] = estimate_promoted_prior(
                    prior_team_ids=snap_r.prior_team_ids,
                    prior_matches=snap_r.prior_matches,
                    relegated_team_ids=snap_r.relegated_team_ids,
                    model_config=model_config,
                )

            model_r = fit_dixon_coles(
                snap_r,
                model_config,
                precomputed_prior=prior_cache[prior_key],
            )
            sim_r = simulate_season(
                snap_r,
                model_r,
                n_simulations=n_simulations,
                seed=seed,
            )

        rounds_meta.append(
            HistoryRoundMeta(
                round=r,
                label="Pré" if r == 0 else f"R{r}",
                as_of_utc=snap_r.as_of_utc,
                completed_matches=len(snap_r.target_completed_matches),
            )
        )

        standings_by_id = {row.team_id: row for row in snap_r.current_standings}
        for tid in team_ids:
            row = standings_by_id[tid]
            proj = sim_r.projections[tid]
            # Na pré-temporada (r == 0, 0 jogos disputados), usa o ranking projetado inicial
            rank_val = proj.projected_rank if r == 0 else row.rank

            acc_rank[tid].append(rank_val)
            acc_points[tid].append(row.points)
            acc_exp_pts[tid].append(proj.expected_points)
            acc_title[tid].append(proj.prob_title)
            acc_g4[tid].append(proj.prob_g4)
            acc_g6[tid].append(proj.prob_g6)
            acc_z4[tid].append(proj.prob_z4)
            acc_atk[tid].append(model_r.attack[tid])
            acc_def[tid].append(model_r.defense[tid])

    series = {
        tid: TeamHistorySeries(
            team_id=tid,
            rank=acc_rank[tid],
            points=acc_points[tid],
            expected_points=acc_exp_pts[tid],
            prob_title=acc_title[tid],
            prob_g4=acc_g4[tid],
            prob_g6=acc_g6[tid],
            prob_z4=acc_z4[tid],
            attack=acc_atk[tid],
            defense=acc_def[tid],
        )
        for tid in team_ids
    }

    return HistoryResult(
        target_season=snapshot.target_season,
        cutoff_round=max_round,
        rounds=rounds_meta,
        team_ids=team_ids,
        series=series,
    )
