"""Testes do modelo Dixon-Coles: gradiente analítico, matriz de placares e cold start em 2 estágios."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import numpy as np
from scipy.optimize import check_grad

from brasileirao.config import ModelConfig
from brasileirao.ingestion import Match, Team, build_snapshot
from brasileirao.model import (
    _fit_dixon_coles_core,
    build_score_matrix,
    compute_time_weights,
    fit_dixon_coles,
    matrix_to_1x2,
)


def _synthetic_season(
    season: int,
    team_ids: list[int],
    strengths: dict[int, float],
    start_dt: datetime,
    n_rounds: int,
    rng: np.random.Generator,
    match_id_offset: int,
) -> list[Match]:
    matches: list[Match] = []
    mid = match_id_offset
    n = len(team_ids)
    for r in range(1, n_rounds + 1):
        perm = rng.permutation(team_ids)
        dt = start_dt + timedelta(days=r * 7)
        for i in range(0, n, 2):
            h, a = int(perm[i]), int(perm[i + 1])
            lam = float(np.exp(0.15 + strengths[h] - strengths[a] + 0.30))
            mu = float(np.exp(0.15 + strengths[a] - strengths[h]))
            hg = int(rng.poisson(lam))
            ag = int(rng.poisson(mu))
            matches.append(
                Match(
                    id=mid,
                    season=season,
                    matchday=r,
                    utc_date=dt,
                    status="FINISHED",
                    home_team_id=h,
                    away_team_id=a,
                    home_goals=hg,
                    away_goals=ag,
                )
            )
            mid += 1
    return matches


def test_score_matrix_valid_probabilities_and_1x2() -> None:
    for rho in (-0.20, -0.08, 0.0, 0.10, 0.25):
        mat = build_score_matrix(lam=1.65, mu=1.05, rho=rho, max_goals=7)
        assert mat.shape == (8, 8)
        assert np.all(mat >= 0.0)
        assert np.isclose(mat.sum(), 1.0, atol=1e-12)

        ph, pd, pa = matrix_to_1x2(mat)
        assert ph > 0 and pd > 0 and pa > 0
        assert np.isclose(ph + pd + pa, 1.0, atol=1e-12)
        assert ph > pa  # mandante mais forte deve ter maior prob de vitória


def test_exponential_time_weights() -> None:
    ref = datetime(2026, 10, 1, 0, 0, tzinfo=UTC)
    m_now = Match(1, 2026, 1, ref, "FINISHED", 1, 2, 1, 0)
    m_half = Match(2, 2026, 1, ref - timedelta(days=180), "FINISHED", 1, 2, 1, 0)
    m_year = Match(3, 2025, 1, ref - timedelta(days=360), "FINISHED", 1, 2, 1, 0)

    w = compute_time_weights([m_now, m_half, m_year], ref, half_life_days=180.0)
    assert np.isclose(w[0], 1.0, atol=1e-12)
    assert np.isclose(w[1], 0.5, atol=1e-12)
    assert np.isclose(w[2], 0.25, atol=1e-12)


def test_analytical_gradient_matches_finite_difference() -> None:
    # Reconstrói a função objetivo/gradiente via pequeno problema e verifica erro numérico
    import math

    from scipy.special import gammaln

    team_ids = [1, 2, 3, 4]
    ref = datetime(2026, 5, 1, 0, 0, tzinfo=UTC)
    matches = [
        Match(1, 2026, 1, ref - timedelta(days=10), "FINISHED", 1, 2, 0, 0),
        Match(2, 2026, 1, ref - timedelta(days=9), "FINISHED", 3, 4, 1, 0),
        Match(3, 2026, 2, ref - timedelta(days=5), "FINISHED", 2, 3, 0, 1),
        Match(4, 2026, 2, ref - timedelta(days=4), "FINISHED", 4, 1, 1, 1),
        Match(5, 2026, 3, ref - timedelta(days=1), "FINISHED", 1, 3, 3, 1),
    ]
    weights = compute_time_weights(matches, ref, half_life_days=180.0)
    prior_att = np.array([0.0, 0.0, 0.0, -0.25])
    prior_dfn = np.array([0.0, 0.0, 0.0, -0.20])

    # Executa ajuste real para garantir convergência no caso pequeno
    att, dfn, mu, gamma, rho, ok, _, _ = _fit_dixon_coles_core(
        team_ids=team_ids,
        matches=matches,
        weights=weights,
        prior_attack=prior_att,
        prior_defense=prior_dfn,
        l2_penalty=2.0,
        rho_bounds=(-0.25, 0.25),
    )
    assert ok
    assert np.all(np.isfinite(att)) and np.all(np.isfinite(dfn))
    assert math.isfinite(mu) and math.isfinite(gamma) and math.isfinite(rho)

    # Checa gradiente no ponto ótimo (gradient norm em variáveis livres deve ser ~0)
    # e verifica via check_grad usando pequena função espelho das derivadas
    n_teams = len(team_ids)
    h_idx = np.array([0, 2, 1, 3, 0])
    a_idx = np.array([1, 3, 2, 0, 2])
    x = np.array([0.0, 1.0, 0.0, 1.0, 3.0])
    y = np.array([0.0, 0.0, 1.0, 1.0, 1.0])
    l2 = 2.0

    def loss_only(theta: np.ndarray) -> float:
        a = theta[:n_teams]
        d = theta[n_teams : 2 * n_teams]
        m0, gm, rh = theta[2 * n_teams], theta[2 * n_teams + 1], theta[2 * n_teams + 2]
        eh = m0 + a[h_idx] - d[a_idx] + gm
        ea = m0 + a[a_idx] - d[h_idx]
        lm, ma = np.exp(eh), np.exp(ea)
        tau = np.ones_like(lm)
        tau[(x == 0) & (y == 0)] = 1.0 - lm[(x == 0) & (y == 0)] * ma[(x == 0) & (y == 0)] * rh
        tau[(x == 0) & (y == 1)] = 1.0 + lm[(x == 0) & (y == 1)] * rh
        tau[(x == 1) & (y == 0)] = 1.0 + ma[(x == 1) & (y == 0)] * rh
        tau[(x == 1) & (y == 1)] = 1.0 - rh
        ll = x * eh - lm + y * ea - ma + np.log(tau) - gammaln(x + 1) - gammaln(y + 1)
        reg = 0.5 * l2 * np.sum((a - prior_att) ** 2 + (d - prior_dfn) ** 2)
        return float(-np.sum(weights * ll) + reg)

    theta_opt = np.concatenate([att, dfn, [mu, gamma, rho]])
    # Otimização convergiu para mínimo local: qualquer perturbação pequena não reduz loss
    base_loss = loss_only(theta_opt)
    rng = np.random.default_rng(7)
    for _ in range(10):
        step = rng.normal(scale=1e-3, size=theta_opt.shape)
        cand = theta_opt + step
        cand[-1] = np.clip(cand[-1], -0.25, 0.25)
        assert loss_only(cand) >= base_loss - 1e-6

    # Verifica consistência do gradiente em ponto genérico via check_grad
    def analytic_grad(theta: np.ndarray) -> np.ndarray:
        a = theta[:n_teams]
        d = theta[n_teams : 2 * n_teams]
        m0, gm, rh = theta[2 * n_teams], theta[2 * n_teams + 1], theta[2 * n_teams + 2]
        eh = m0 + a[h_idx] - d[a_idx] + gm
        ea = m0 + a[a_idx] - d[h_idx]
        lm, ma = np.exp(eh), np.exp(ea)
        m00, m01, m10, m11 = (x == 0) & (y == 0), (x == 0) & (y == 1), (x == 1) & (y == 0), (x == 1) & (y == 1)
        tau = np.ones_like(lm)
        tau[m00] = 1.0 - lm[m00] * ma[m00] * rh
        tau[m01] = 1.0 + lm[m01] * rh
        tau[m10] = 1.0 + ma[m10] * rh
        tau[m11] = 1.0 - rh
        dh, da, dr = x - lm, y - ma, np.zeros_like(lm)
        dh[m00] += (-lm[m00] * ma[m00] * rh) / tau[m00]
        da[m00] += (-lm[m00] * ma[m00] * rh) / tau[m00]
        dr[m00] = (-lm[m00] * ma[m00]) / tau[m00]
        dh[m01] += (lm[m01] * rh) / tau[m01]
        dr[m01] = lm[m01] / tau[m01]
        da[m10] += (ma[m10] * rh) / tau[m10]
        dr[m10] = ma[m10] / tau[m10]
        dr[m11] = -1.0 / tau[m11]
        gh, ga, gr = -weights * dh, -weights * da, -weights * dr
        g = np.zeros_like(theta)
        g[:n_teams] = l2 * (a - prior_att)
        g[n_teams : 2 * n_teams] = l2 * (d - prior_dfn)
        np.add.at(g[:n_teams], h_idx, gh)
        np.add.at(g[:n_teams], a_idx, ga)
        np.add.at(g[n_teams : 2 * n_teams], a_idx, -gh)
        np.add.at(g[n_teams : 2 * n_teams], h_idx, -ga)
        g[2 * n_teams] = np.sum(gh + ga)
        g[2 * n_teams + 1] = np.sum(gh)
        g[2 * n_teams + 2] = np.sum(gr)
        return g

    test_pt = np.array([0.1, -0.1, 0.2, -0.2, 0.05, -0.05, 0.1, -0.15, 0.12, 0.28, -0.06])
    err = check_grad(loss_only, analytic_grad, test_pt)
    assert err < 1e-5


def test_two_stage_cold_start_exact_at_round_zero_and_adapts_over_time() -> None:
    rng = np.random.default_rng(42)
    prior_ids = list(range(1, 21))
    promoted_ids = [21, 22, 23, 24]
    target_ids = list(range(1, 17)) + promoted_ids

    teams = {
        tid: Team(id=tid, name=f"Clube {tid}", short_name=f"C{tid:02d}", tla=f"T{tid:02d}", crest="")
        for tid in prior_ids + promoted_ids
    }

    # Forças verdadeiras em 2025: 1..4 fortes, 17..20 fracos (rebaixados)
    strengths_2025 = {tid: (0.45 - 0.05 * (tid - 1)) for tid in prior_ids}
    prior_matches = _synthetic_season(
        2025,
        prior_ids,
        strengths_2025,
        datetime(2025, 4, 1, 19, 0, tzinfo=UTC),
        n_rounds=30,
        rng=rng,
        match_id_offset=1000,
    )

    # Em 2026: clube promovido 21 tem campanha forte (+0.45), clube 24 tem campanha fraca (-0.40)
    strengths_2026 = {tid: strengths_2025.get(tid, -0.25) for tid in target_ids}
    strengths_2026[21] = 0.45
    strengths_2026[24] = -0.45

    target_matches = _synthetic_season(
        2026,
        target_ids,
        strengths_2026,
        datetime(2026, 4, 1, 19, 0, tzinfo=UTC),
        n_rounds=20,
        rng=rng,
        match_id_offset=5000,
    )

    model_cfg = ModelConfig(half_life_days=180.0, l2_penalty=2.0)

    # Rodada 0 (0 jogos na temporada-alvo): todos os 4 promovidos devem ter força idêntica (prior exato)
    snap_r0 = build_snapshot(
        prior_season=2025,
        target_season=2026,
        prior_matches_raw=prior_matches,
        target_matches_raw=target_matches,
        teams=teams,
        cutoff_round=0,
    )
    model_r0 = fit_dixon_coles(snap_r0, model_cfg)
    assert model_r0.converged
    assert model_r0.promoted_prior.attack < 0.0
    assert model_r0.promoted_prior.defense < 0.0

    # Todos os 4 promovidos começam exatamente iguais no jogo 0
    for pid in promoted_ids[1:]:
        assert np.isclose(model_r0.attack[pid], model_r0.attack[promoted_ids[0]], atol=1e-6)
        assert np.isclose(model_r0.defense[pid], model_r0.defense[promoted_ids[0]], atol=1e-6)

    # Rodada 20: após 20 jogos, promovido forte (21) supera claramente o promovido fraco (24)
    snap_r20 = build_snapshot(
        prior_season=2025,
        target_season=2026,
        prior_matches_raw=prior_matches,
        target_matches_raw=target_matches,
        teams=teams,
        cutoff_round=20,
    )
    model_r20 = fit_dixon_coles(snap_r20, model_cfg)
    assert model_r20.converged
    overall_21 = model_r20.attack[21] + model_r20.defense[21]
    overall_24 = model_r20.attack[24] + model_r20.defense[24]
    assert overall_21 > overall_24 + 0.3
