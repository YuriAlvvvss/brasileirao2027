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
