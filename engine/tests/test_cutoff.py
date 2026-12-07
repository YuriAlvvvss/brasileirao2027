"""Testes de corte temporal por data resistente a jogos adiados e sem vazamento futuro."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from brasileirao.ingestion import Match, Team, build_snapshot, resolve_cutoff_round_date


def _make_teams(ids: list[int]) -> dict[int, Team]:
    return {
        tid: Team(id=tid, name=f"Clube {tid}", short_name=f"C{tid:02d}", tla=f"T{tid:02d}", crest="")
        for tid in ids
    }


def _make_round_matches(
    season: int,
    matchday: int,
    base_dt: datetime,
    team_ids: list[int],
    match_id_start: int,
    postponed_indices: dict[int, timedelta] | None = None,
) -> list[Match]:
    postponed = postponed_indices or {}
    matches: list[Match] = []
    for i in range(10):
        dt = base_dt + timedelta(hours=i * 3) + postponed.get(i, timedelta(0))
        matches.append(
            Match(
                id=match_id_start + i,
                season=season,
                matchday=matchday,
                utc_date=dt,
                status="FINISHED",
                home_team_id=team_ids[2 * i],
                away_team_id=team_ids[2 * i + 1],
                home_goals=2,
                away_goals=1,
            )
        )
    return matches


def test_cutoff_round_ignores_postponed_outlier() -> None:
    team_ids = list(range(1, 21))
    base = datetime(2026, 10, 24, 19, 0, tzinfo=UTC)
    # 9 jogos normais entre 24 e 25/out + 1 jogo adiado 25 dias depois (18/nov)
    r30 = _make_round_matches(
        season=2026,
        matchday=30,
        base_dt=base,
        team_ids=team_ids,
        match_id_start=3000,
        postponed_indices={9: timedelta(days=25)},
    )
    # Rodada 31 ocorre em 01/nov (antes do jogo adiado da rodada 30!)
    r31 = _make_round_matches(
        season=2026,
        matchday=31,
        base_dt=datetime(2026, 11, 1, 19, 0, tzinfo=UTC),
        team_ids=team_ids,
        match_id_start=3100,
    )

    as_of = resolve_cutoff_round_date(r30 + r31, cutoff_round=30)

    # A data de corte deve fechar no bloco principal (outubro), nunca puxar para 18/nov
    assert as_of < datetime(2026, 10, 27, 0, 0, tzinfo=UTC)
    assert as_of > datetime(2026, 10, 25, 0, 0, tzinfo=UTC)


def test_build_snapshot_masks_future_and_postponed_scores() -> None:
    prior_ids = list(range(1, 21))
    # Clubes 17..20 saem (rebaixados) e 21..24 entram (promovidos)
    target_ids = list(range(1, 17)) + [21, 22, 23, 24]
    teams = _make_teams(prior_ids + [21, 22, 23, 24])

    # Temporada anterior simples: clubes 1..16 vencem, 17..20 perdem
    prior_matches: list[Match] = []
    mid = 100
    for idx in range(16):
        prior_matches.append(
            Match(
                id=mid,
                season=2025,
                matchday=1,
                utc_date=datetime(2025, 11, 1, 19, 0, tzinfo=UTC),
                status="FINISHED",
                home_team_id=prior_ids[idx],
                away_team_id=prior_ids[16 + (idx % 4)],
                home_goals=3,
                away_goals=0,
            )
        )
        mid += 1

    r1 = _make_round_matches(
        season=2026,
        matchday=1,
        base_dt=datetime(2026, 4, 10, 19, 0, tzinfo=UTC),
        team_ids=target_ids,
        match_id_start=1000,
        postponed_indices={0: timedelta(days=30)},  # jogo 0 da R1 adiado 30 dias
    )
    r2 = _make_round_matches(
        season=2026,
        matchday=2,
        base_dt=datetime(2026, 4, 17, 19, 0, tzinfo=UTC),
        team_ids=target_ids,
        match_id_start=2000,
    )

    snap = build_snapshot(
        prior_season=2025,
        target_season=2026,
        prior_matches_raw=prior_matches,
        target_matches_raw=r1 + r2,
        teams=teams,
        cutoff_round=1,
    )

    assert snap.promoted_team_ids == [21, 22, 23, 24]
    assert set(snap.relegated_team_ids) == {17, 18, 19, 20}
    assert len(snap.target_completed_matches) == 9
    assert len(snap.remaining_matches) == 11  # 1 adiado da R1 + 10 da R2
    assert snap.postponed_pending_count == 1

    # Todos os jogos restantes têm placar mascarado e data posterior ao corte
    for m in snap.remaining_matches:
        assert m.home_goals is None
        assert m.away_goals is None
        assert m.utc_date > snap.as_of_utc

    # Nenhum jogo de treino é posterior à data de corte
    for m in snap.training_matches:
        assert m.utc_date <= snap.as_of_utc


def test_cutoff_round_zero_gives_preseason_snapshot() -> None:
    ids = list(range(1, 21))
    teams = _make_teams(ids)
    r1 = _make_round_matches(
        season=2026,
        matchday=1,
        base_dt=datetime(2026, 4, 10, 19, 0, tzinfo=UTC),
        team_ids=ids,
        match_id_start=1000,
    )
    as_of = resolve_cutoff_round_date(r1, cutoff_round=0)
    assert as_of < min(m.utc_date for m in r1)
    assert len(teams) == 20


def test_ptbr_display_name_normalization_and_fallback() -> None:
    from brasileirao.ingestion import (
        DEFAULT_DISPLAY_NAMES_PTBR,
        parse_matches_payload,
        parse_teams_payload,
    )

    teams_payload = {
        "teams": [
            {"id": 1766, "name": "CA Mineiro", "shortName": "Mineiro", "tla": "CAM", "crest": ""},
            {"id": 1768, "name": "CA Paranaense", "shortName": "Paranaense", "tla": "CAP", "crest": ""},
            {"id": 1778, "name": "SC Recife", "shortName": "Recife", "tla": "REC", "crest": ""},
            {"id": 1780, "name": "CR Vasco da Gama", "shortName": "Vasco da Gama", "tla": "VAS", "crest": ""},
            {"id": 4286, "name": "RB Bragantino", "shortName": "Bragantino", "tla": "RBB", "crest": ""},
            {"id": 4287, "name": "Clube do Remo", "shortName": "Clube do Remo", "tla": "CRE", "crest": ""},
            # Time inédito de 2027 fora do dicionário -> fallback automático ao shortName da API
            {"id": 88888, "name": "Novorizontino FC", "shortName": "Novorizontino", "tla": "NOV", "crest": ""},
        ]
    }
    teams = parse_teams_payload(teams_payload, display_name_overrides=DEFAULT_DISPLAY_NAMES_PTBR)
    assert teams[1766].short_name == "Atlético-MG"
    assert teams[1768].short_name == "Athletico-PR"
    assert teams[1778].short_name == "Sport"
    assert teams[1780].short_name == "Vasco"
    assert teams[4286].short_name == "RB Bragantino"
    assert teams[4287].short_name == "Remo"
    assert teams[88888].short_name == "Novorizontino"

    overrides = DEFAULT_DISPLAY_NAMES_PTBR

    # Também testa deduplicação por match ID e fallback dentro de parse_matches_payload
    matches_payload = {
        "matches": [
            {
                "id": 5001,
                "stage": "REGULAR_SEASON",
                "matchday": 1,
                "utcDate": "2026-04-10T19:00:00Z",
                "status": "FINISHED",
                "homeTeam": {"id": 1766, "name": "CA Mineiro", "shortName": "Mineiro", "tla": "CAM"},
                "awayTeam": {"id": 77777, "name": "Novo Clube 2027", "shortName": "Novo Clube", "tla": "NCL"},
                "score": {"fullTime": {"home": 2, "away": 0}},
            },
            # Duplicata com o mesmo ID deve ser deduplicada
            {
                "id": 5001,
                "stage": "REGULAR_SEASON",
                "matchday": 1,
                "utcDate": "2026-04-10T19:00:00Z",
                "status": "FINISHED",
                "homeTeam": {"id": 1766, "name": "CA Mineiro", "shortName": "Mineiro", "tla": "CAM"},
                "awayTeam": {"id": 77777, "name": "Novo Clube 2027", "shortName": "Novo Clube", "tla": "NCL"},
                "score": {"fullTime": {"home": 2, "away": 0}},
            },
        ]
    }
    matches, parsed_teams = parse_matches_payload(
        matches_payload,
        season=2026,
        display_name_overrides=overrides,
    )
    assert len(matches) == 1
    assert parsed_teams[1766].short_name == "Atlético-MG"
    assert parsed_teams[77777].short_name == "Novo Clube"


def test_build_snapshot_rejects_wrong_team_count() -> None:
    import pytest

    ids = list(range(1, 19))  # apenas 18 clubes
    teams = _make_teams(ids)
    matches = [
        Match(1, 2026, 1, datetime(2026, 4, 10, 19, 0, tzinfo=UTC), "FINISHED", ids[2 * i], ids[2 * i + 1], 1, 0)
        for i in range(9)
    ]
    with pytest.raises(ValueError, match="Esperados 20 clubes"):
        build_snapshot(
            prior_season=2025,
            target_season=2026,
            prior_matches_raw=matches,
            target_matches_raw=matches,
            teams=teams,
            cutoff_round=1,
        )
