"""Testes de schema Pydantic, arredondamento exato e integridade dos 4 JSONs exportados."""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest
from pydantic import ValidationError

from brasileirao.config import ENGINE_ROOT, ModelConfig
from brasileirao.export import (
    HistoryPayload,
    LatestPayload,
    SimulatorPayload,
    ValidationPayload,
    export_all,
    round_probabilities_to_unit_sum,
)
from brasileirao.ingestion import Match, Team, build_snapshot
from brasileirao.model import build_score_matrix, fit_dixon_coles
from brasileirao.simulator import simulate_season
from brasileirao.validation import build_round_history, run_walk_forward_validation

WEB_DATA_DIR = (ENGINE_ROOT / "../web/public/data").resolve()


def _build_synthetic_snapshot(cutoff_round: int = 6):
    rng = np.random.default_rng(321)
    prior_ids = list(range(1, 21))
    promoted_ids = [21, 22, 23, 24]
    target_ids = list(range(1, 17)) + promoted_ids
    teams = {
        tid: Team(
            id=tid,
            name=f"Clube {tid}",
            short_name=f"Clube {tid:02d}",
            tla=f"C{tid:02d}",
            crest=f"https://example.com/{tid}.png",
        )
        for tid in prior_ids + promoted_ids
    }

    prior_matches: list[Match] = []
    target_matches: list[Match] = []
    mid = 1
    for season, ids, start_dt, n_rounds, dest in [
        (2025, prior_ids, datetime(2025, 4, 1, 19, 0, tzinfo=UTC), 12, prior_matches),
        (2026, target_ids, datetime(2026, 4, 1, 19, 0, tzinfo=UTC), 10, target_matches),
    ]:
        for r in range(1, n_rounds + 1):
            perm = rng.permutation(ids)
            base_dt = start_dt + timedelta(days=(r - 1) * 7)
            for i in range(0, 20, 2):
                # Simula 1 jogo adiado na rodada 5 para testar sinalização is_postponed
                extra = timedelta(days=20) if (season == 2026 and r == 5 and i == 0) else timedelta(0)
                dest.append(
                    Match(
                        id=mid,
                        season=season,
                        matchday=r,
                        utc_date=base_dt + extra,
                        status="FINISHED",
                        home_team_id=int(perm[i]),
                        away_team_id=int(perm[i + 1]),
                        home_goals=int(rng.poisson(1.4)),
                        away_goals=int(rng.poisson(1.0)),
                    )
                )
                mid += 1

    return build_snapshot(
        prior_season=2025,
        target_season=2026,
        prior_matches_raw=prior_matches,
        target_matches_raw=target_matches,
        teams=teams,
        cutoff_round=cutoff_round,
    )


def test_round_probabilities_to_unit_sum_exact() -> None:
    rng = np.random.default_rng(42)
    for _ in range(30):
        lam = float(rng.uniform(0.5, 2.8))
        mu = float(rng.uniform(0.5, 2.5))
        rho = float(rng.uniform(-0.20, 0.20))
        mat = build_score_matrix(lam, mu, rho, max_goals=7)
        rounded = round_probabilities_to_unit_sum(mat.ravel(), decimals=5)
        assert len(rounded) == 64
        assert all(0.0 <= p <= 1.0 for p in rounded)
        assert math.isclose(sum(rounded), 1.0, abs_tol=1e-12)
        # Erro máximo por célula estritamente limitado por 1e-5
        assert float(np.max(np.abs(np.array(rounded) - mat.ravel()))) <= 1e-5 + 1e-12


def test_export_all_writes_valid_contracts_and_preserves_invariants(tmp_path: Path) -> None:
    snap = _build_synthetic_snapshot(cutoff_round=6)
    model_cfg = ModelConfig(half_life_days=180.0, l2_penalty=2.0)

    model = fit_dixon_coles(snap, model_cfg)
    sim = simulate_season(snap, model, n_simulations=2000, seed=2026)
    val = run_walk_forward_validation(snap, model_cfg)
    hist = build_round_history(
        snap,
        model_cfg,
        n_simulations=2000,
        seed=2026,
        final_model=model,
        final_simulation=sim,
    )

    report = export_all(
        output_dir=tmp_path,
        competition="BSA",
        snapshot=snap,
        model=model,
        simulation=sim,
        history=hist,
        validation=val,
        generated_at=datetime(2026, 12, 7, 18, 0, tzinfo=UTC),
    )

    expected_files = {"latest.json", "simulator.json", "history.json", "validation.json"}
    assert set(report.files) == expected_files
    for name in expected_files:
        path = tmp_path / name
        assert path.exists()
        assert report.sizes_bytes[name] > 0
        raw_text = path.read_text(encoding="utf-8")
        assert "NaN" not in raw_text
        assert "Infinity" not in raw_text

    # Releitura do disco + validação estrita via Pydantic
    latest = LatestPayload.model_validate(json.loads((tmp_path / "latest.json").read_text(encoding="utf-8")))
    simulator = SimulatorPayload.model_validate(
        json.loads((tmp_path / "simulator.json").read_text(encoding="utf-8"))
    )
    history = HistoryPayload.model_validate(json.loads((tmp_path / "history.json").read_text(encoding="utf-8")))
    validation = ValidationPayload.model_validate(
        json.loads((tmp_path / "validation.json").read_text(encoding="utf-8"))
    )

    assert latest.postponed_pending_count == 1
    assert sum(1 for m in simulator.matches if m.is_postponed) == 1
    assert len(simulator.matches) == latest.remaining_matches

    # Paridade exata de soma 1.0 nas 64 probabilidades e consistência com probs_1x2
    for m in simulator.matches:
        assert len(m.score_probs) == 64
        assert math.isclose(sum(m.score_probs), 1.0, abs_tol=1e-12)
        mat = np.array(m.score_probs).reshape((8, 8))
        p_h = float(np.tril(mat, k=-1).sum())
        p_d = float(np.trace(mat))
        p_a = float(np.triu(mat, k=1).sum())
        assert math.isclose(p_h, m.probs_1x2[0], abs_tol=1e-9)
        assert math.isclose(p_d, m.probs_1x2[1], abs_tol=1e-9)
        assert math.isclose(p_a, m.probs_1x2[2], abs_tol=1e-9)

    # Paridade do último ponto do histórico com latest.json
    latest_by_id = {t.id: t for t in latest.teams}
    for ht in history.teams:
        lt = latest_by_id[ht.id]
        assert ht.points[-1] == lt.current.points
        assert ht.rank[-1] == lt.current.rank
        assert math.isclose(ht.prob_title[-1], lt.projections.prob_title, abs_tol=1e-3)

    assert validation.total_matches_evaluated == latest.completed_matches


def test_pydantic_rejects_corrupted_contracts(tmp_path: Path) -> None:
    snap = _build_synthetic_snapshot(cutoff_round=4)
    model_cfg = ModelConfig(half_life_days=180.0, l2_penalty=2.0)
    model = fit_dixon_coles(snap, model_cfg)
    sim = simulate_season(snap, model, n_simulations=500, seed=2026)
    val = run_walk_forward_validation(snap, model_cfg)
    hist = build_round_history(
        snap,
        model_cfg,
        n_simulations=500,
        seed=2026,
        final_model=model,
        final_simulation=sim,
    )
    export_all(
        output_dir=tmp_path,
        competition="BSA",
        snapshot=snap,
        model=model,
        simulation=sim,
        history=hist,
        validation=val,
    )

    # Corrompe soma de score_probs no simulator.json -> Pydantic deve rejeitar
    sim_raw = json.loads((tmp_path / "simulator.json").read_text(encoding="utf-8"))
    sim_raw["matches"][0]["score_probs"][0] = 0.99
    with pytest.raises(ValidationError):
        SimulatorPayload.model_validate(sim_raw)

    # Corrompe número de times no latest.json -> Pydantic deve rejeitar
    latest_raw = json.loads((tmp_path / "latest.json").read_text(encoding="utf-8"))
    latest_raw["teams"].pop()
    with pytest.raises(ValidationError):
        LatestPayload.model_validate(latest_raw)

    # Injeta NaN em métrica de validação -> Pydantic deve rejeitar
    val_raw = json.loads((tmp_path / "validation.json").read_text(encoding="utf-8"))
    val_raw["summary"]["model"]["brier"] = float("nan")
    with pytest.raises(ValidationError):
        ValidationPayload.model_validate(val_raw)


@pytest.mark.skipif(
    not all((WEB_DATA_DIR / name).exists() for name in ("latest.json", "simulator.json", "history.json", "validation.json")),
    reason="Contratos JSON reais em web/public/data/ ainda não foram gerados.",
)
def test_exported_production_json_contracts_quality_gate() -> None:
    """Portão de qualidade CI sobre os 4 JSONs reais publicados em web/public/data/."""
    latest = LatestPayload.model_validate(
        json.loads((WEB_DATA_DIR / "latest.json").read_text(encoding="utf-8"))
    )
    simulator = SimulatorPayload.model_validate(
        json.loads((WEB_DATA_DIR / "simulator.json").read_text(encoding="utf-8"))
    )
    history = HistoryPayload.model_validate(
        json.loads((WEB_DATA_DIR / "history.json").read_text(encoding="utf-8"))
    )
    validation = ValidationPayload.model_validate(
        json.loads((WEB_DATA_DIR / "validation.json").read_text(encoding="utf-8"))
    )

    # Temporada completa da Série A tem exatamente 380 jogos (20 clubes em turno e returno)
    assert latest.completed_matches + latest.remaining_matches == 380
    assert len(latest.teams) == 20
    assert len(simulator.matches) == latest.remaining_matches
    assert validation.total_matches_evaluated == latest.completed_matches

    # Matriz de posições duplamente estocástica e somas exatas de zonas
    pos_mat = np.array([t.projections.position_probs for t in latest.teams], dtype=np.float64)
    assert pos_mat.shape == (20, 20)
    assert np.allclose(pos_mat.sum(axis=1), 1.0, atol=1e-4)
    assert np.allclose(pos_mat.sum(axis=0), 1.0, atol=1e-4)

    assert math.isclose(sum(t.projections.prob_title for t in latest.teams), 1.0, abs_tol=1e-3)
    assert math.isclose(sum(t.projections.prob_g4 for t in latest.teams), 4.0, abs_tol=1e-3)
    assert math.isclose(sum(t.projections.prob_g6 for t in latest.teams), 6.0, abs_tol=1e-3)
    assert math.isclose(sum(t.projections.prob_z4 for t in latest.teams), 4.0, abs_tol=1e-3)

    # Integridade dos 64 placares do simulador
    for m in simulator.matches:
        assert len(m.score_probs) == 64
        assert math.isclose(sum(m.score_probs), 1.0, abs_tol=1e-12)

    # Histórico coerente até a rodada de corte
    assert history.cutoff_round == latest.cutoff_round
    assert history.rounds[0].round == 0
    assert history.rounds[-1].round == latest.cutoff_round
    assert history.rounds[-1].completed_matches == latest.completed_matches


def _generate_double_round_robin_schedule(
    season: int,
    team_ids: list[int],
    start_dt: datetime,
    *,
    match_id_start: int,
    finished: bool,
    rng: np.random.Generator,
) -> list[Match]:
    """Gera calendário completo de turno e returno (38 rodadas, 380 jogos) para 20 clubes."""
    assert len(team_ids) == 20
    fixed = team_ids[0]
    rotating = list(team_ids[1:])
    first_leg: list[list[tuple[int, int]]] = []

    for r in range(19):
        round_pairs: list[tuple[int, int]] = []
        home_first = r % 2 == 0
        round_pairs.append((fixed, rotating[0]) if home_first else (rotating[0], fixed))
        for i in range(1, 10):
            t1, t2 = rotating[i], rotating[-i]
            round_pairs.append((t1, t2) if (r + i) % 2 == 0 else (t2, t1))
        first_leg.append(round_pairs)
        rotating = [rotating[-1]] + rotating[:-1]

    second_leg = [[(away, home) for home, away in pairs] for pairs in first_leg]
    all_rounds = first_leg + second_leg

    matches: list[Match] = []
    mid = match_id_start
    for md, pairs in enumerate(all_rounds, start=1):
        base_dt = start_dt + timedelta(days=(md - 1) * 6)
        for idx, (h, a) in enumerate(pairs):
            dt = base_dt + timedelta(hours=idx * 2)
            if finished:
                # Força sintética decrescente por ID para separar topo e Z4 na temporada anterior
                h_str = 0.35 - 0.035 * (h - 1)
                a_str = 0.35 - 0.035 * (a - 1)
                lam = float(np.exp(0.15 + h_str - a_str + 0.30))
                mu = float(np.exp(0.15 + a_str - h_str))
                hg: int | None = int(rng.poisson(lam))
                ag: int | None = int(rng.poisson(mu))
                status = "FINISHED"
            else:
                hg = None
                ag = None
                status = "SCHEDULED"

            matches.append(
                Match(
                    id=mid,
                    season=season,
                    matchday=md,
                    utc_date=dt,
                    status=status,
                    home_team_id=h,
                    away_team_id=a,
                    home_goals=hg,
                    away_goals=ag,
                )
            )
            mid += 1

    return matches


@pytest.mark.parametrize("cutoff_round", [None, 0])
def test_preseason_round_zero_2027_end_to_end_pipeline(
    tmp_path: Path,
    cutoff_round: int | None,
) -> None:
    """Cenário de virada 2026 -> 2027 (Rodada 0): 380 jogos agendados, 0 finalizados."""
    rng = np.random.default_rng(2027)
    prior_ids = list(range(1, 21))
    promoted_ids = [21, 22, 23, 24]
    target_ids = list(range(1, 17)) + promoted_ids

    teams = {
        tid: Team(
            id=tid,
            name=f"Clube {tid}",
            short_name=f"Clube {tid:02d}",
            tla=f"C{tid:02d}",
            crest=f"https://example.com/{tid}.png",
        )
        for tid in prior_ids + promoted_ids
    }

    prior_matches_2026 = _generate_double_round_robin_schedule(
        2026,
        prior_ids,
        datetime(2026, 4, 1, 19, 0, tzinfo=UTC),
        match_id_start=10_000,
        finished=True,
        rng=rng,
    )
    target_matches_2027 = _generate_double_round_robin_schedule(
        2027,
        target_ids,
        datetime(2027, 4, 3, 19, 0, tzinfo=UTC),
        match_id_start=20_000,
        finished=False,
        rng=rng,
    )

    assert len(prior_matches_2026) == 380
    assert len(target_matches_2027) == 380

    snap = build_snapshot(
        prior_season=2026,
        target_season=2027,
        prior_matches_raw=prior_matches_2026,
        target_matches_raw=target_matches_2027,
        teams=teams,
        cutoff_round=cutoff_round,
    )

    assert snap.cutoff_round == 0
    assert snap.is_cutoff_mode is (cutoff_round is not None)
    assert len(snap.target_completed_matches) == 0
    assert len(snap.remaining_matches) == 380
    assert snap.postponed_pending_count == 0
    assert snap.promoted_team_ids == promoted_ids
    assert len(snap.relegated_team_ids) == 4
    assert all(row.played == 0 and row.points == 0 for row in snap.current_standings)

    # Em modo ao vivo (cutoff_round=None), as_of_utc é determinístico (1h antes da estreia de 2027)
    assert snap.as_of_utc == min(m.utc_date for m in target_matches_2027) - timedelta(hours=1)

    model_cfg = ModelConfig(half_life_days=180.0, l2_penalty=2.0)
    model = fit_dixon_coles(snap, model_cfg)
    assert model.converged
    for pid in promoted_ids[1:]:
        assert math.isclose(model.attack[pid], model.attack[promoted_ids[0]], abs_tol=1e-6)
        assert math.isclose(model.defense[pid], model.defense[promoted_ids[0]], abs_tol=1e-6)

    sim = simulate_season(snap, model, n_simulations=1500, seed=2027)
    val = run_walk_forward_validation(snap, model_cfg)
    hist = build_round_history(
        snap,
        model_cfg,
        n_simulations=1500,
        seed=2027,
        final_model=model,
        final_simulation=sim,
    )

    assert val.total_matches_evaluated == 0
    assert val.evaluated_rounds == (0, 0)
    assert val.calibration == []
    assert val.by_round == []

    assert len(hist.rounds) == 1
    assert hist.rounds[0].round == 0
    assert hist.rounds[0].label == "Pré"
    assert hist.rounds[0].completed_matches == 0

    out_dir = tmp_path / f"r0_{cutoff_round}"
    export_all(
        output_dir=out_dir,
        competition="BSA",
        snapshot=snap,
        model=model,
        simulation=sim,
        history=hist,
        validation=val,
        generated_at=datetime(2027, 3, 15, 9, 0, tzinfo=UTC),
    )

    latest = LatestPayload.model_validate(json.loads((out_dir / "latest.json").read_text(encoding="utf-8")))
    simulator = SimulatorPayload.model_validate(
        json.loads((out_dir / "simulator.json").read_text(encoding="utf-8"))
    )
    history = HistoryPayload.model_validate(
        json.loads((out_dir / "history.json").read_text(encoding="utf-8"))
    )
    validation = ValidationPayload.model_validate(
        json.loads((out_dir / "validation.json").read_text(encoding="utf-8"))
    )

    assert latest.target_season == 2027
    assert latest.training_seasons == [2026, 2027]
    assert latest.cutoff_round == 0
    assert latest.completed_matches == 0
    assert latest.remaining_matches == 380
    assert latest.postponed_pending_count == 0
    assert all(t.next_match is not None and t.next_match.matchday == 1 for t in latest.teams)

    assert len(simulator.matches) == 380
    assert all(not m.is_postponed for m in simulator.matches)

    assert len(history.rounds) == 1
    assert history.rounds[0].label == "Pré"
    assert all(len(t.prob_title) == 1 for t in history.teams)

    assert validation.total_matches_evaluated == 0
    assert validation.evaluated_rounds == (0, 0)
    assert validation.calibration == []
    assert validation.by_round == []
