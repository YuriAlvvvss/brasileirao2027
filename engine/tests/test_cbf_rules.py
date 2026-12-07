"""Testes das regras oficiais da CBF e invariantes probabilísticos do Monte Carlo."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import numpy as np

from brasileirao.config import ModelConfig
from brasileirao.ingestion import Match, Team, build_snapshot, compute_standings
from brasileirao.model import fit_dixon_coles
from brasileirao.simulator import rank_cbf_vectorized, simulate_season


def test_cbf_tiebreaker_order_points_wins_gd_gf() -> None:
    # 5 clubes com cenários construídos para testar cada critério em sequência:
    # Clube 0: 10 pts, 3V, SG +2, GP 10
    # Clube 1: 10 pts, 3V, SG +2, GP 12 -> vence Clube 0 em GP
    # Clube 2: 10 pts, 3V, SG +4, GP 9  -> vence Clube 1 em SG
    # Clube 3: 10 pts, 4V, SG -1, GP 8  -> vence Clube 2 em Vitórias (V)
    # Clube 4: 11 pts, 2V, SG -3, GP 5  -> vence todos em Pontos (P)
    points = np.array([[10, 10, 10, 10, 11]], dtype=np.int32)
    wins = np.array([[3, 3, 3, 4, 2]], dtype=np.int32)
    gf = np.array([[10, 12, 9, 8, 5]], dtype=np.int32)
    ga = np.array([[8, 10, 5, 9, 8]], dtype=np.int32)  # SGs: +2, +2, +4, -1, -3

    order = rank_cbf_vectorized(points, wins, gf, ga, rng=None)
    assert list(order[0]) == [4, 3, 2, 1, 0]


def test_cbf_negative_goal_difference_ranking() -> None:
    # Garante que saldos fortemente negativos sejam ordenados corretamente
    points = np.array([[15, 15, 15]], dtype=np.int32)
    wins = np.array([[4, 4, 4]], dtype=np.int32)
    gf = np.array([[10, 10, 10]], dtype=np.int32)
    ga = np.array([[50, 35, 70]], dtype=np.int32)  # SGs: -40, -25, -60

    order = rank_cbf_vectorized(points, wins, gf, ga, rng=None)
    assert list(order[0]) == [1, 0, 2]


def test_standings_and_monte_carlo_probability_invariants() -> None:
    rng = np.random.default_rng(123)
    ids = list(range(1, 21))
    teams = {
        tid: Team(id=tid, name=f"Clube {tid}", short_name=f"C{tid:02d}", tla=f"T{tid:02d}", crest="")
        for tid in ids
    }

    matches_2025: list[Match] = []
    matches_2026: list[Match] = []
    mid = 1
    for season, dest, base_dt in [
        (2025, matches_2025, datetime(2025, 4, 1, 19, 0, tzinfo=UTC)),
        (2026, matches_2026, datetime(2026, 4, 1, 19, 0, tzinfo=UTC)),
    ]:
        for r in range(1, 21):
            perm = rng.permutation(ids)
            dt = base_dt + timedelta(days=r * 7)
            for i in range(0, 20, 2):
                h, a = int(perm[i]), int(perm[i + 1])
                dest.append(
                    Match(
                        id=mid,
                        season=season,
                        matchday=r,
                        utc_date=dt,
                        status="FINISHED",
                        home_team_id=h,
                        away_team_id=a,
                        home_goals=int(rng.poisson(1.4)),
                        away_goals=int(rng.poisson(1.0)),
                    )
                )
                mid += 1

    snap = build_snapshot(
        prior_season=2025,
        target_season=2026,
        prior_matches_raw=matches_2025,
        target_matches_raw=matches_2026,
        teams=teams,
        cutoff_round=12,
    )

    # Integridade da tabela atual
    standings = compute_standings(ids, snap.target_completed_matches, teams)
    assert sum(r.wins for r in standings) == sum(r.losses for r in standings)
    assert sum(r.gf for r in standings) == sum(r.ga for r in standings)

    model = fit_dixon_coles(snap, ModelConfig(half_life_days=180.0, l2_penalty=2.0))
    sim = simulate_season(snap, model, n_simulations=5000, seed=2026)

    # Matriz duplamente estocástica e somas exatas de Título, G4, G6 e Z4
    assert sim.position_matrix.shape == (20, 20)
    assert np.allclose(sim.position_matrix.sum(axis=1), 1.0, atol=1e-12)
    assert np.allclose(sim.position_matrix.sum(axis=0), 1.0, atol=1e-12)

    assert np.isclose(sum(p.prob_title for p in sim.projections.values()), 1.0, atol=1e-12)
    assert np.isclose(sum(p.prob_g4 for p in sim.projections.values()), 4.0, atol=1e-12)
    assert np.isclose(sum(p.prob_g6 for p in sim.projections.values()), 6.0, atol=1e-12)
    assert np.isclose(sum(p.prob_z4 for p in sim.projections.values()), 4.0, atol=1e-12)


def test_compute_standings_cbf_tiebreakers_deterministic() -> None:
    """Valida critérios determinísticos da CBF (P -> V -> SG -> GP) em empates sintéticos."""
    # 6 clubes empatados em múltiplos critérios:
    # A (1): 1V (1x0), 3E (0x0) -> 6 pts, 1V, SG +1, GP 1
    # B (2): 2V (1x0, 1x0), 0E, 2D (0x3, 0x3) -> 6 pts, 2V, SG -4, GP 2 -> vence A por Vitórias
    # C (3): 2V (2x0, 2x0), 0E, 2D (0x1, 0x1) -> 6 pts, 2V, SG +2, GP 4 -> vence B por SG
    # D (4): 2V (3x1, 3x1), 0E, 2D (1x2, 1x2) -> 6 pts, 2V, SG +2, GP 8 -> vence C por GP
    # E (5), F (6): adversários auxiliares
    team_ids = [1, 2, 3, 4, 5, 6]
    teams = {
        tid: Team(id=tid, name=f"Clube {tid}", short_name=f"C{tid}", tla=f"C{tid}", crest="")
        for tid in team_ids
    }
    dt = datetime(2026, 5, 1, 19, 0, tzinfo=UTC)
    matches = [
        # A (1): 6 pts, 1V, SG +1, GP 1
        Match(1, 2026, 1, dt, "FINISHED", 1, 5, 1, 0),
        Match(2, 2026, 2, dt, "FINISHED", 1, 6, 0, 0),
        Match(3, 2026, 3, dt, "FINISHED", 5, 1, 0, 0),
        Match(4, 2026, 4, dt, "FINISHED", 6, 1, 0, 0),
        # B (2): 6 pts, 2V, SG -4, GP 2
        Match(5, 2026, 1, dt, "FINISHED", 2, 5, 1, 0),
        Match(6, 2026, 2, dt, "FINISHED", 2, 6, 1, 0),
        Match(7, 2026, 3, dt, "FINISHED", 5, 2, 3, 0),
        Match(8, 2026, 4, dt, "FINISHED", 6, 2, 3, 0),
        # C (3): 6 pts, 2V, SG +2, GP 4
        Match(9, 2026, 1, dt, "FINISHED", 3, 5, 2, 0),
        Match(10, 2026, 2, dt, "FINISHED", 3, 6, 2, 0),
        Match(11, 2026, 3, dt, "FINISHED", 5, 3, 1, 0),
        Match(12, 2026, 4, dt, "FINISHED", 6, 3, 1, 0),
        # D (4): 6 pts, 2V, SG +2, GP 8
        Match(13, 2026, 1, dt, "FINISHED", 4, 5, 3, 1),
        Match(14, 2026, 2, dt, "FINISHED", 4, 6, 3, 1),
        Match(15, 2026, 3, dt, "FINISHED", 5, 4, 2, 1),
        Match(16, 2026, 4, dt, "FINISHED", 6, 4, 2, 1),
    ]

    standings = compute_standings(team_ids, matches, teams)
    # Filtra apenas os 4 clubes empatados com 6 pontos
    tied_six = [row.team_id for row in standings if row.points == 6]
    assert tied_six == [4, 3, 2, 1]

    # Confirma paridade exata entre compute_standings e rank_cbf_vectorized
    rows_by_id = {row.team_id: row for row in standings}
    sub_ids = [1, 2, 3, 4]
    pts = np.array([[rows_by_id[t].points for t in sub_ids]], dtype=np.int32)
    wins = np.array([[rows_by_id[t].wins for t in sub_ids]], dtype=np.int32)
    gf = np.array([[rows_by_id[t].gf for t in sub_ids]], dtype=np.int32)
    ga = np.array([[rows_by_id[t].ga for t in sub_ids]], dtype=np.int32)
    vec_order = [sub_ids[i] for i in rank_cbf_vectorized(pts, wins, gf, ga, rng=None)[0]]
    assert vec_order == [4, 3, 2, 1]
