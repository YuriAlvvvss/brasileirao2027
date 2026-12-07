"""Testes da validação walk-forward (zero data leakage) e do histórico rodada a rodada."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta

import numpy as np

from brasileirao.config import ModelConfig
from brasileirao.ingestion import Match, Team, build_snapshot
from brasileirao.model import fit_dixon_coles
from brasileirao.simulator import simulate_season
from brasileirao.validation import (
    brier_score_1x2,
    build_round_history,
    compute_calibration_curve,
    compute_naive_baseline_probs,
    log_loss_1x2,
    rps_1x2,
    run_walk_forward_validation,
)


def _make_synthetic_dataset(
    *,
    n_prior_rounds: int = 24,
    n_target_rounds: int = 12,
    cutoff_round: int = 8,
    seed: int = 2026,
):
    rng = np.random.default_rng(seed)
    prior_ids = list(range(1, 21))
    promoted_ids = [21, 22, 23, 24]
    target_ids = list(range(1, 17)) + promoted_ids

    teams = {
        tid: Team(id=tid, name=f"Clube {tid}", short_name=f"C{tid:02d}", tla=f"T{tid:02d}", crest="")
        for tid in prior_ids + promoted_ids
    }

    # Forças bem separadas para garantir sinal real sobre o baseline ingênuo
    strengths_prior = {tid: (0.65 - 0.07 * (tid - 1)) for tid in prior_ids}
    strengths_target = {tid: strengths_prior.get(tid, -0.45) for tid in target_ids}

    prior_matches: list[Match] = []
    target_matches: list[Match] = []
    mid = 1

    for season, ids, strengths, start_dt, n_rounds, dest in [
        (2025, prior_ids, strengths_prior, datetime(2025, 4, 5, 19, 0, tzinfo=UTC), n_prior_rounds, prior_matches),
        (2026, target_ids, strengths_target, datetime(2026, 4, 4, 19, 0, tzinfo=UTC), n_target_rounds, target_matches),
    ]:
        for r in range(1, n_rounds + 1):
            perm = rng.permutation(ids)
            base_dt = start_dt + timedelta(days=(r - 1) * 7)
            for i in range(0, 20, 2):
                h, a = int(perm[i]), int(perm[i + 1])
                # Distribui entre sábado à noite e domingo (incluindo 00:30 UTC de sábado à noite BRT)
                if i < 6:
                    dt = base_dt + timedelta(hours=i)  # sábado 19:00..23:00 UTC
                elif i == 6:
                    dt = base_dt + timedelta(hours=5, minutes=30)  # domingo 00:30 UTC (21:30 BRT sábado!)
                else:
                    dt = base_dt + timedelta(days=1, hours=0)  # domingo 19:00 UTC
                lam = float(np.exp(0.15 + strengths[h] - strengths[a] + 0.35))
                mu = float(np.exp(0.15 + strengths[a] - strengths[h]))
                dest.append(
                    Match(
                        id=mid,
                        season=season,
                        matchday=r,
                        utc_date=dt,
                        status="FINISHED",
                        home_team_id=h,
                        away_team_id=a,
                        home_goals=int(rng.poisson(lam)),
                        away_goals=int(rng.poisson(mu)),
                    )
                )
                mid += 1

    snap = build_snapshot(
        prior_season=2025,
        target_season=2026,
        prior_matches_raw=prior_matches,
        target_matches_raw=target_matches,
        teams=teams,
        cutoff_round=cutoff_round,
    )
    return prior_matches, target_matches, teams, snap


def test_scoring_metrics_formulas() -> None:
    # Previsão perfeita -> Brier=0, LogLoss=0, RPS=0
    assert math.isclose(brier_score_1x2((1.0, 0.0, 0.0), 0), 0.0, abs_tol=1e-12)
    assert math.isclose(log_loss_1x2((1.0, 0.0, 0.0), 0), 0.0, abs_tol=1e-12)
    assert math.isclose(rps_1x2((1.0, 0.0, 0.0), 0), 0.0, abs_tol=1e-12)

    # Previsão uniforme (1/3, 1/3, 1/3) -> Brier = 2/3, LogLoss = ln(3)
    unif = (1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0)
    assert math.isclose(brier_score_1x2(unif, 0), 2.0 / 3.0, abs_tol=1e-12)
    assert math.isclose(log_loss_1x2(unif, 1), math.log(3.0), abs_tol=1e-12)

    # Propriedade ordinal do RPS: prever empate quando mandante vence (0.5) é melhor do que prever visitante (1.0)
    assert rps_1x2((0.0, 1.0, 0.0), 0) < rps_1x2((0.0, 0.0, 1.0), 0)

    # Curva de calibração e ECE
    probs = [(0.75, 0.15, 0.10), (0.75, 0.15, 0.10)]
    outcomes = [0, 0]
    bins, ece = compute_calibration_curve(probs, outcomes, n_bins=10)
    assert sum(b.count for b in bins) == 6
    assert 0.0 <= ece <= 1.0

    # Baseline ingênuo
    dt = datetime(2025, 5, 1, 19, 0, tzinfo=UTC)
    ms = [
        Match(1, 2025, 1, dt, "FINISHED", 1, 2, 2, 0),
        Match(2, 2025, 1, dt, "FINISHED", 3, 4, 1, 1),
        Match(3, 2025, 1, dt, "FINISHED", 5, 6, 0, 2),
        Match(4, 2025, 1, dt, "FINISHED", 7, 8, 3, 1),
    ]
    assert compute_naive_baseline_probs(ms) == (0.5, 0.25, 0.25)


def test_walk_forward_strict_zero_leakage_and_beats_baseline() -> None:
    prior_matches, target_matches, teams, snap = _make_synthetic_dataset(
        n_prior_rounds=24,
        n_target_rounds=10,
        cutoff_round=8,
        seed=99,
    )
    model_cfg = ModelConfig(half_life_days=180.0, l2_penalty=2.0)

    res = run_walk_forward_validation(snap, model_cfg)
    assert res.total_matches_evaluated == len(snap.target_completed_matches)
    assert res.evaluated_rounds == (1, 8)
    assert sum(r.matches for r in res.by_round) == res.total_matches_evaluated
    assert sum(b.count for b in res.calibration) == 3 * res.total_matches_evaluated

    # 1) Garantia explícita em CADA previsão: nenhum jogo de treino é posterior ou igual ao bloco avaliado
    for rec in res.predictions:
        assert rec.max_train_utc is not None
        assert rec.max_train_utc < rec.eval_cutoff_utc <= rec.utc_date
        assert math.isclose(sum(rec.model_probs), 1.0, abs_tol=1e-9)
        assert math.isclose(sum(rec.baseline_probs), 1.0, abs_tol=1e-9)

    # 2) Teste de perturbação contrafactual (prova definitiva de zero data leakage, inclusive no estágio 1):
    # Alterar radicalmente todos os placares das rodadas >= 5 NÃO pode mudar 1 único bit das
    # previsões feitas nas rodadas 1..4!
    mutated_target: list[Match] = []
    for m in target_matches:
        if m.matchday >= 5:
            mutated_target.append(
                Match(
                    id=m.id,
                    season=m.season,
                    matchday=m.matchday,
                    utc_date=m.utc_date,
                    status=m.status,
                    home_team_id=m.home_team_id,
                    away_team_id=m.away_team_id,
                    home_goals=0,
                    away_goals=6,
                )
            )
        else:
            mutated_target.append(m)

    snap_mut = build_snapshot(
        prior_season=2025,
        target_season=2026,
        prior_matches_raw=prior_matches,
        target_matches_raw=mutated_target,
        teams=teams,
        cutoff_round=8,
    )
    res_mut = run_walk_forward_validation(snap_mut, model_cfg)

    early_orig = {r.match_id: r for r in res.predictions if r.matchday <= 4}
    early_mut = {r.match_id: r for r in res_mut.predictions if r.matchday <= 4}
    assert set(early_orig) == set(early_mut)
    for mid, orig_rec in early_orig.items():
        assert np.allclose(orig_rec.model_probs, early_mut[mid].model_probs, atol=1e-12)
        assert np.allclose(orig_rec.baseline_probs, early_mut[mid].baseline_probs, atol=1e-12)

    # 3) Em dados com sinal de força real, Dixon-Coles supera o baseline ingênuo
    assert res.model_summary.brier < res.baseline_summary.brier
    assert res.model_summary.log_loss < res.baseline_summary.log_loss
    assert res.skill_score_brier > 0.0
    assert res.skill_score_log_loss > 0.0

    # 4) Acumulado na rodada final fecha exatamente com o resumo global
    assert math.isclose(res.by_round[-1].cumulative_model_brier, res.model_summary.brier, abs_tol=1e-12)
    assert math.isclose(res.by_round[-1].cumulative_model_log_loss, res.model_summary.log_loss, abs_tol=1e-12)


def test_walk_forward_prevents_same_brazilian_night_utc_spillover() -> None:
    """Jogo às 23:00 UTC (20h BRT sábado) NÃO pode vazar para jogo às 00:30 UTC (21h30 BRT sábado)."""
    prior_matches, _, _, snap = _make_synthetic_dataset(
        n_prior_rounds=10,
        n_target_rounds=3,
        cutoff_round=2,
        seed=7,
    )
    model_cfg = ModelConfig(half_life_days=180.0, l2_penalty=2.0)
    res = run_walk_forward_validation(snap, model_cfg)

    # Na rodada 1, jogos de sábado 19:00..23:00 UTC e 00:30 UTC de domingo pertencem ao mesmo bloco BRT
    r1_sat = [
        r for r in res.predictions
        if r.matchday == 1 and (r.utc_date - timedelta(hours=3)).date() == date_of_first(snap)
    ]
    assert len(r1_sat) == 4  # 3 jogos às 19/21/23 UTC + 1 jogo às 00:30 UTC do dia seguinte
    # Todos os 4 têm exatamente o mesmo eval_cutoff_utc e o mesmo n_train_matches (apenas temporada anterior)
    cutoffs = {r.eval_cutoff_utc for r in r1_sat}
    train_counts = {r.n_train_matches for r in r1_sat}
    assert len(cutoffs) == 1
    assert train_counts == {len(prior_matches)}


def date_of_first(snap):
    first = min(snap.target_completed_matches, key=lambda m: m.utc_date)
    return (first.utc_date - timedelta(hours=3)).date()


def test_build_round_history_coherence_and_parity_with_final_snapshot() -> None:
    _, _, _, snap = _make_synthetic_dataset(
        n_prior_rounds=12,
        n_target_rounds=8,
        cutoff_round=5,
        seed=17,
    )
    model_cfg = ModelConfig(half_life_days=180.0, l2_penalty=2.0)
    final_model = fit_dixon_coles(snap, model_cfg)
    final_sim = simulate_season(snap, final_model, n_simulations=1000, seed=2026)

    history = build_round_history(
        snap,
        model_cfg,
        n_simulations=1000,
        seed=2026,
        final_model=final_model,
        final_simulation=final_sim,
    )

    assert [r.round for r in history.rounds] == [0, 1, 2, 3, 4, 5]
    assert history.rounds[0].label == "Pré"
    assert history.rounds[0].completed_matches == 0
    assert history.rounds[-1].label == "R5"
    assert history.rounds[-1].as_of_utc == snap.as_of_utc

    # completed_matches e as_of_utc são monotonicamente não-decrescentes e nunca ultrapassam snap.as_of_utc
    for i in range(len(history.rounds)):
        assert history.rounds[i].as_of_utc <= snap.as_of_utc
        if i > 0:
            assert history.rounds[i].completed_matches >= history.rounds[i - 1].completed_matches

    # Em todas as rodadas, somas das zonas são exatas (100%, 400%, 600%, 400%)
    for r_idx in range(len(history.rounds)):
        assert math.isclose(sum(s.prob_title[r_idx] for s in history.series.values()), 1.0, abs_tol=1e-9)
        assert math.isclose(sum(s.prob_g4[r_idx] for s in history.series.values()), 4.0, abs_tol=1e-9)
        assert math.isclose(sum(s.prob_g6[r_idx] for s in history.series.values()), 6.0, abs_tol=1e-9)
        assert math.isclose(sum(s.prob_z4[r_idx] for s in history.series.values()), 4.0, abs_tol=1e-9)

    # Último ponto do histórico tem paridade exata com o snapshot final (latest)
    for tid in history.team_ids:
        s = history.series[tid]
        proj = final_sim.projections[tid]
        assert math.isclose(s.prob_title[-1], proj.prob_title, abs_tol=1e-12)
        assert math.isclose(s.prob_g4[-1], proj.prob_g4, abs_tol=1e-12)
        assert math.isclose(s.prob_z4[-1], proj.prob_z4, abs_tol=1e-12)
        assert math.isclose(s.expected_points[-1], proj.expected_points, abs_tol=1e-12)
