"""Interface de linha de comando (CLI) do motor probabilístico do Brasileirão."""

from __future__ import annotations

import argparse
import math
import time
from dataclasses import replace
from pathlib import Path

import numpy as np
from rich.console import Console
from rich.table import Table

from brasileirao.api_client import FootballDataClient
from brasileirao.config import EngineConfig, get_api_key, load_config
from brasileirao.ingestion import (
    DatasetSnapshot,
    build_snapshot,
    parse_matches_payload,
    parse_teams_payload,
    parse_utc_datetime,
)
from brasileirao.model import DixonColesModel, fit_dixon_coles
from brasileirao.simulator import SimulationResult, simulate_season


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="brasileirao",
        description="Motor probabilístico Dixon-Coles + Monte Carlo para o Brasileirão Série A (BSA).",
    )
    parser.add_argument("--config", type=Path, default=None, help="Caminho para config.toml.")
    parser.add_argument("--competition", type=str, default=None, help="Código da competição (ex.: BSA).")
    parser.add_argument("--prior-season", type=int, default=None, help="Temporada anterior de apoio (ex.: 2025).")
    parser.add_argument("--target-season", type=int, default=None, help="Temporada-alvo (ex.: 2026).")
    parser.add_argument(
        "--cutoff-round",
        type=int,
        default=None,
        help="Rodada de corte (convertida em data de referência resistente a adiados).",
    )
    parser.add_argument(
        "--cutoff-date",
        type=str,
        default=None,
        help="Data/hora ISO-8601 UTC de corte explícita (ex.: 2026-10-26T03:00:00Z).",
    )
    parser.add_argument(
        "--no-cutoff",
        action="store_true",
        help="Desativa o corte histórico do config.toml e usa todos os jogos concluídos.",
    )
    parser.add_argument("--simulations", type=int, default=None, help="Número de simulações Monte Carlo.")
    parser.add_argument("--seed", type=int, default=None, help="Semente aleatória do Monte Carlo.")
    parser.add_argument("--half-life", type=float, default=None, help="Meia-vida do decaimento exponencial (dias).")
    parser.add_argument("--l2-penalty", type=float, default=None, help="Força da regularização L2.")
    parser.add_argument("--refresh", action="store_true", help="Ignora o cache local e rebaixa dados da API.")
    parser.add_argument("--offline", action="store_true", help="Usa exclusivamente o cache local sem acessar a rede.")
    return parser


def apply_cli_overrides(cfg: EngineConfig, args: argparse.Namespace) -> EngineConfig:
    comp = cfg.competition
    if args.competition is not None:
        comp = replace(comp, code=args.competition.upper())
    if args.prior_season is not None:
        comp = replace(comp, prior_season=args.prior_season)
    if args.target_season is not None:
        comp = replace(comp, target_season=args.target_season)

    if args.no_cutoff:
        comp = replace(comp, cutoff_round=None, cutoff_date=None)
    else:
        if args.cutoff_round is not None:
            comp = replace(comp, cutoff_round=args.cutoff_round, cutoff_date=None)
        if args.cutoff_date is not None:
            comp = replace(comp, cutoff_date=args.cutoff_date)

    model = cfg.model
    if args.half_life is not None:
        model = replace(model, half_life_days=args.half_life)
    if args.l2_penalty is not None:
        model = replace(model, l2_penalty=args.l2_penalty)

    sim = cfg.simulation
    if args.simulations is not None:
        sim = replace(sim, n_simulations=args.simulations)
    if args.seed is not None:
        sim = replace(sim, seed=args.seed)

    return replace(cfg, competition=comp, model=model, simulation=sim)


def fetch_and_build_snapshot(
    cfg: EngineConfig,
    *,
    refresh: bool = False,
    offline: bool = False,
) -> DatasetSnapshot:
    api_key = None if offline else get_api_key()
    comp = cfg.competition

    with FootballDataClient(cfg.api, api_key=api_key) as client:
        prior_teams_payload = client.get_teams(
            comp.code,
            comp.prior_season,
            is_historical=True,
            refresh=refresh,
            offline=offline,
        )
        prior_matches_payload = client.get_matches(
            comp.code,
            comp.prior_season,
            is_historical=True,
            refresh=refresh,
            offline=offline,
        )
        target_teams_payload = client.get_teams(
            comp.code,
            comp.target_season,
            is_historical=False,
            refresh=refresh,
            offline=offline,
        )
        target_matches_payload = client.get_matches(
            comp.code,
            comp.target_season,
            is_historical=False,
            refresh=refresh,
            offline=offline,
        )

    teams = parse_teams_payload(prior_teams_payload)
    teams.update(parse_teams_payload(target_teams_payload))

    prior_matches, teams = parse_matches_payload(prior_matches_payload, comp.prior_season, teams)
    target_matches, teams = parse_matches_payload(target_matches_payload, comp.target_season, teams)

    cutoff_dt = parse_utc_datetime(comp.cutoff_date) if comp.cutoff_date else None
    return build_snapshot(
        prior_season=comp.prior_season,
        target_season=comp.target_season,
        prior_matches_raw=prior_matches,
        target_matches_raw=target_matches,
        teams=teams,
        cutoff_round=comp.cutoff_round,
        cutoff_date=cutoff_dt,
    )


def render_report(
    console: Console,
    snapshot: DatasetSnapshot,
    model: DixonColesModel,
    sim: SimulationResult,
    timings: dict[str, float],
) -> None:
    console.print()
    console.rule(
        f"[bold cyan]Brasileirão Série A {snapshot.target_season} — Projeção Probabilística[/bold cyan]"
    )

    promoted_names = [snapshot.teams[tid].short_name for tid in snapshot.promoted_team_ids]
    relegated_names = [snapshot.teams[tid].short_name for tid in snapshot.relegated_team_ids]

    console.print(
        f"[bold]Janela:[/bold] {snapshot.prior_season} + {snapshot.target_season}  |  "
        f"[bold]Corte:[/bold] Rodada {snapshot.cutoff_round} "
        f"([cyan]{snapshot.as_of_utc.strftime('%Y-%m-%d %H:%M UTC')}[/cyan])  |  "
        f"[bold]Jogos {snapshot.target_season}:[/bold] {len(snapshot.target_completed_matches)} concluídos, "
        f"{len(snapshot.remaining_matches)} restantes "
        f"({snapshot.postponed_pending_count} adiados de rodadas <= {snapshot.cutoff_round})"
    )
    console.print(
        f"[bold]Promovidos (cold start L2):[/bold] {', '.join(promoted_names) or 'nenhum'}"
    )
    console.print(
        f"[bold]Base Z4 {snapshot.prior_season} (prior):[/bold] {', '.join(relegated_names) or 'nenhum'}"
    )

    home_mult = math.exp(model.home_advantage)
    console.print(
        f"[bold]Parâmetros Dixon-Coles:[/bold] "
        f"mu={model.intercept:+.4f} | "
        f"gamma(casa)={model.home_advantage:+.4f} ({home_mult:.2f}x gols) | "
        f"rho={model.rho:+.4f} | "
        f"prior_prom=(atk={model.promoted_prior.attack:+.4f}, def={model.promoted_prior.defense:+.4f}) | "
        f"half_life={model.half_life_days:.0f}d | L2={model.l2_penalty:.2f} | "
        f"convergiu={model.converged} ({model.n_iterations} iters)"
    )

    table = Table(show_header=True, header_style="bold", box=None, pad_edge=False, padding=(0, 1))
    table.add_column("#", justify="right", no_wrap=True)
    table.add_column("Clube", justify="left", no_wrap=True)
    table.add_column("J", justify="right", no_wrap=True)
    table.add_column("Pts", justify="right", no_wrap=True)
    table.add_column("V", justify="right", no_wrap=True)
    table.add_column("SG", justify="right", no_wrap=True)
    table.add_column("Atk", justify="right", no_wrap=True)
    table.add_column("Def", justify="right", no_wrap=True)
    table.add_column("PtsEsp", justify="right", no_wrap=True)
    table.add_column("Título%", justify="right", no_wrap=True)
    table.add_column("G4%", justify="right", no_wrap=True)
    table.add_column("G6%", justify="right", no_wrap=True)
    table.add_column("Z4%", justify="right", no_wrap=True)

    promoted_set = set(snapshot.promoted_team_ids)
    for row in snapshot.current_standings:
        team = snapshot.teams[row.team_id]
        proj = sim.projections[row.team_id]
        atk = model.attack[row.team_id]
        dfn = model.defense[row.team_id]

        label = f"{team.short_name} *" if row.team_id in promoted_set else team.short_name
        sg_str = f"{row.gd:+d}" if row.gd != 0 else "0"

        table.add_row(
            str(row.rank),
            label,
            str(row.played),
            str(row.points),
            str(row.wins),
            sg_str,
            f"{atk:+.2f}",
            f"{dfn:+.2f}",
            f"{proj.expected_points:.1f}",
            f"{proj.prob_title * 100:.2f}%",
            f"{proj.prob_g4 * 100:.1f}%",
            f"{proj.prob_g6 * 100:.1f}%",
            f"{proj.prob_z4 * 100:.1f}%",
        )

    console.print()
    console.print(table)
    console.print("[dim]* Clube recém-promovido da Série B (cold start com prior empírico no L2)[/dim]")

    sum_title = sum(p.prob_title for p in sim.projections.values()) * 100.0
    sum_g4 = sum(p.prob_g4 for p in sim.projections.values()) * 100.0
    sum_g6 = sum(p.prob_g6 for p in sim.projections.values()) * 100.0
    sum_z4 = sum(p.prob_z4 for p in sim.projections.values()) * 100.0
    row_err = float(np.max(np.abs(sim.position_matrix.sum(axis=1) - 1.0)))
    col_err = float(np.max(np.abs(sim.position_matrix.sum(axis=0) - 1.0)))

    console.print()
    console.print(
        f"[bold green]Sanidade probabilística ({sim.n_simulations:,} cenários):[/bold green] "
        f"Soma Título={sum_title:.2f}% | Soma G4={sum_g4:.2f}% | "
        f"Soma G6={sum_g6:.2f}% | Soma Z4={sum_z4:.2f}% | "
        f"Erro matriz pos=(lin={row_err:.1e}, col={col_err:.1e})"
    )
    console.print(
        f"[bold]Tempo de execução:[/bold] "
        f"ingestão={timings['ingest']:.2f}s | "
        f"dixon-coles={timings['fit']:.3f}s | "
        f"monte-carlo={timings['simulate']:.3f}s | "
        f"total={timings['total']:.2f}s"
    )
    console.print()


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    t0 = time.perf_counter()
    cfg = apply_cli_overrides(load_config(args.config), args)

    t_ingest_start = time.perf_counter()
    snapshot = fetch_and_build_snapshot(cfg, refresh=args.refresh, offline=args.offline)
    t_ingest = time.perf_counter() - t_ingest_start

    t_fit_start = time.perf_counter()
    model = fit_dixon_coles(snapshot, cfg.model)
    t_fit = time.perf_counter() - t_fit_start

    t_sim_start = time.perf_counter()
    sim = simulate_season(
        snapshot,
        model,
        n_simulations=cfg.simulation.n_simulations,
        seed=cfg.simulation.seed,
    )
    t_sim = time.perf_counter() - t_sim_start
    t_total = time.perf_counter() - t0

    console = Console(width=115)
    render_report(
        console,
        snapshot,
        model,
        sim,
        timings={"ingest": t_ingest, "fit": t_fit, "simulate": t_sim, "total": t_total},
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
