"""Simulador Monte Carlo vetorizado em NumPy com os critérios oficiais de desempate da CBF."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from brasileirao.ingestion import DatasetSnapshot, Match, StandingRow
from brasileirao.model import DixonColesModel, matrix_to_1x2


@dataclass(frozen=True)
class PrecomputedMatchDistribution:
    match: Match
    home_idx: int
    away_idx: int
    expected_goals: tuple[float, float]
    probs_1x2: tuple[float, float, float]
    score_probs_flat: NDArray[np.float64]  # tamanho (max_goals + 1)^2, row-major h*(G+1)+a
    cdf: NDArray[np.float64]


@dataclass(frozen=True)
class TeamProjection:
    team_id: int
    projected_rank: int
    expected_points: float
    points_p10: float
    points_p50: float
    points_p90: float
    prob_title: float
    prob_g4: float
    prob_g6: float
    prob_z4: float
    position_probs: list[float]  # 20 posições (1º ao 20º)


@dataclass(frozen=True)
class SimulationResult:
    n_simulations: int
    seed: int
    max_goals: int
    team_ids: list[int]
    projections: dict[int, TeamProjection]
    position_matrix: NDArray[np.float64]  # shape (20, 20): [team_idx, rank_idx]
    match_distributions: list[PrecomputedMatchDistribution]


def rank_cbf_vectorized(
    points: NDArray[np.int32],
    wins: NDArray[np.int32],
    gf: NDArray[np.int32],
    ga: NDArray[np.int32],
    rng: np.random.Generator | None = None,
) -> NDArray[np.int64]:
    """Ordena (N, T) tabelas pelos critérios oficiais da CBF: Pontos -> Vitórias -> SG -> GP.

    Retorna `order` com shape (N, T), onde `order[sim, pos]` é o índice do clube na posição `pos`
    (0 = campeão, T-1 = lanterna). Empates exatos nos 4 critérios são resolvidos sem viés
    alfabético via desempate uniforme determinístico.
    """
    n_sims, n_teams = points.shape
    gd = gf - ga

    if rng is not None:
        tie_noise = rng.integers(0, 1 << 20, size=(n_sims, n_teams), dtype=np.int64)
    else:
        # Ordem determinística invertida pelo índice caso rng=None (útil em testes de desempate puro)
        tie_noise = np.broadcast_to(
            np.arange(n_teams - 1, -1, -1, dtype=np.int64),
            (n_sims, n_teams),
        )

    # Empacotamento lexicográfico em int64 sem perda de precisão:
    # P (bits 46..53) | V (bits 40..45) | SG+512 (bits 30..39) | GP (bits 20..29) | noise (0..19)
    composite = (
        (points.astype(np.int64) << 46)
        | (wins.astype(np.int64) << 40)
        | ((gd.astype(np.int64) + 512) << 30)
        | (gf.astype(np.int64) << 20)
        | tie_noise
    )
    return np.argsort(-composite, axis=1, kind="stable")


def precompute_match_distributions(
    snapshot: DatasetSnapshot,
    model: DixonColesModel,
    team_ids: list[int],
) -> list[PrecomputedMatchDistribution]:
    """Pré-calcula matrizes Dixon-Coles, probabilidades 1X2 e CDFs dos jogos restantes."""
    idx_map = {tid: idx for idx, tid in enumerate(team_ids)}
    distributions: list[PrecomputedMatchDistribution] = []

    for match in snapshot.remaining_matches:
        lam, mu = model.expected_goals(match.home_team_id, match.away_team_id)
        mat = model.score_matrix(match.home_team_id, match.away_team_id)
        p_home, p_draw, p_away = matrix_to_1x2(mat)
        flat = mat.ravel()
        cdf = np.cumsum(flat)
        cdf[-1] = 1.0  # garante fechamento numérico exato em 1.0

        distributions.append(
            PrecomputedMatchDistribution(
                match=match,
                home_idx=idx_map[match.home_team_id],
                away_idx=idx_map[match.away_team_id],
                expected_goals=(lam, mu),
                probs_1x2=(p_home, p_draw, p_away),
                score_probs_flat=flat,
                cdf=cdf,
            )
        )

    return distributions


def simulate_season(
    snapshot: DatasetSnapshot,
    model: DixonColesModel,
    *,
    n_simulations: int = 10_000,
    seed: int = 2026,
) -> SimulationResult:
    """Executa N simulações Monte Carlo vetorizadas em NumPy para o restante da temporada."""
    if n_simulations <= 0:
        raise ValueError("n_simulations deve ser positivo.")

    # Ordenação canônica pela tabela atual (índice 0..19 consistente com standings)
    standings_by_id: dict[int, StandingRow] = {row.team_id: row for row in snapshot.current_standings}
    team_ids = [row.team_id for row in snapshot.current_standings]
    n_teams = len(team_ids)
    n_cols = model.max_goals + 1
    max_flat_idx = n_cols * n_cols - 1

    base_points = np.array([standings_by_id[t].points for t in team_ids], dtype=np.int32)
    base_wins = np.array([standings_by_id[t].wins for t in team_ids], dtype=np.int32)
    base_gf = np.array([standings_by_id[t].gf for t in team_ids], dtype=np.int32)
    base_ga = np.array([standings_by_id[t].ga for t in team_ids], dtype=np.int32)

    distributions = precompute_match_distributions(snapshot, model, team_ids)

    points = np.broadcast_to(base_points, (n_simulations, n_teams)).astype(np.int32).copy()
    wins = np.broadcast_to(base_wins, (n_simulations, n_teams)).astype(np.int32).copy()
    gf = np.broadcast_to(base_gf, (n_simulations, n_teams)).astype(np.int32).copy()
    ga = np.broadcast_to(base_ga, (n_simulations, n_teams)).astype(np.int32).copy()

    rng = np.random.default_rng(seed)

    # Tabelas de consulta para os 64 placares (evita alocar arrays temporários por partida)
    flat_grid = np.arange(n_cols * n_cols, dtype=np.int32)
    hg_lut = flat_grid // n_cols
    ag_lut = flat_grid % n_cols
    h_win_lut = (hg_lut > ag_lut).astype(np.int32)
    a_win_lut = (hg_lut < ag_lut).astype(np.int32)
    draw_lut = (hg_lut == ag_lut).astype(np.int32)
    h_pts_lut = h_win_lut * 3 + draw_lut
    a_pts_lut = a_win_lut * 3 + draw_lut

    for dist in distributions:
        u = rng.random(n_simulations)
        sampled = np.searchsorted(dist.cdf, u, side="right")
        sampled = np.minimum(sampled, max_flat_idx)

        h = dist.home_idx
        a = dist.away_idx

        hg = hg_lut[sampled]
        ag = ag_lut[sampled]

        points[:, h] += h_pts_lut[sampled]
        points[:, a] += a_pts_lut[sampled]
        wins[:, h] += h_win_lut[sampled]
        wins[:, a] += a_win_lut[sampled]
        gf[:, h] += hg
        ga[:, h] += ag
        gf[:, a] += ag
        ga[:, a] += hg

    order = rank_cbf_vectorized(points, wins, gf, ga, rng=rng)

    position_counts = np.zeros((n_teams, n_teams), dtype=np.int64)
    for pos in range(n_teams):
        position_counts[:, pos] = np.bincount(order[:, pos], minlength=n_teams)

    position_matrix = position_counts.astype(np.float64) / float(n_simulations)

    expected_pts = points.mean(axis=0)
    p10 = np.percentile(points, 10, axis=0)
    p50 = np.percentile(points, 50, axis=0)
    p90 = np.percentile(points, 90, axis=0)

    # Ranking projetado por pontos esperados (desempate por posição média esperada)
    ranks_1_to_n = np.arange(1, n_teams + 1, dtype=np.float64)
    expected_rank = position_matrix @ ranks_1_to_n
    projected_order = sorted(
        range(n_teams),
        key=lambda i: (-float(expected_pts[i]), float(expected_rank[i]), i),
    )
    projected_rank_by_idx = {idx: rank for rank, idx in enumerate(projected_order, start=1)}

    projections: dict[int, TeamProjection] = {}
    for idx, tid in enumerate(team_ids):
        probs = position_matrix[idx]
        projections[tid] = TeamProjection(
            team_id=tid,
            projected_rank=projected_rank_by_idx[idx],
            expected_points=float(expected_pts[idx]),
            points_p10=float(p10[idx]),
            points_p50=float(p50[idx]),
            points_p90=float(p90[idx]),
            prob_title=float(probs[0]),
            prob_g4=float(probs[:4].sum()),
            prob_g6=float(probs[:6].sum()),
            prob_z4=float(probs[16:].sum()),
            position_probs=[float(p) for p in probs],
        )

    return SimulationResult(
        n_simulations=n_simulations,
        seed=seed,
        max_goals=model.max_goals,
        team_ids=team_ids,
        projections=projections,
        position_matrix=position_matrix,
        match_distributions=distributions,
    )
