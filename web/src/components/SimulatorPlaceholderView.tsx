import { useMemo } from 'react';
import { CalendarClock, Cpu, Layers, SlidersHorizontal } from 'lucide-react';
import type { SimulatorPayload } from '../types/contracts';
import {
  formatDateBR,
  formatDecimal,
  formatInteger,
  formatMatchKickoffBR,
  formatPercent,
} from '../lib/format';
import { TeamCrest } from './TeamCrest';

interface SimulatorPlaceholderViewProps {
  simulator: SimulatorPayload;
}

export function SimulatorPlaceholderView({ simulator }: SimulatorPlaceholderViewProps) {
  const stats = useMemo(() => {
    const postponedCount = simulator.matches.filter((m) => m.is_postponed).length;
    const matchdays = Array.from(new Set(simulator.matches.map((m) => m.matchday))).sort(
      (a, b) => a - b,
    );
    const gridSize = simulator.max_goals + 1;
    const previewMatches = [...simulator.matches]
      .sort((a, b) => {
        if (a.is_postponed !== b.is_postponed) return a.is_postponed ? -1 : 1;
        return a.utc_date.localeCompare(b.utc_date);
      })
      .slice(0, 6);

    return {
      postponedCount,
      matchdays,
      gridSize,
      scoreCells: gridSize * gridSize,
      previewMatches,
    };
  }, [simulator]);

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="max-w-2xl space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200/80">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Fase 4 · Simulador interativo via Web Worker
            </span>
            <h2 className="font-serif text-2xl font-bold text-slate-950">
              Simulador &ldquo;E se?&rdquo; pronto para receber o motor Monte Carlo
            </h2>
            <p className="text-sm leading-relaxed text-slate-600">
              O contrato <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">simulator.json</code>{' '}
              foi carregado com sucesso contendo{' '}
              <strong className="tabular-nums text-slate-950">
                {formatInteger(simulator.matches.length)} jogos restantes
              </strong>{' '}
              da temporada {simulator.target_season} (corte R{simulator.cutoff_round} ·{' '}
              {formatDateBR(simulator.as_of_utc)}). Na próxima fase, vamos conectar o Web Worker
              com <em>Common Random Numbers</em> (CRN), travas condicionais{' '}
              <strong className="text-slate-800">M / E / V</strong> e placar exato em tempo real.
            </p>
          </div>
        </div>

        {/* Métricas do payload carregado */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
              Jogos carregados
            </div>
            <div className="mt-1.5 tabular-nums text-2xl font-extrabold text-slate-950">
              {formatInteger(simulator.matches.length)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {stats.postponedCount > 0
                ? `${stats.postponedCount} jogo adiado incluído`
                : 'Sem jogos adiados pendentes'}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <Cpu className="h-3.5 w-3.5 text-slate-400" />
              Cenários Monte Carlo
            </div>
            <div className="mt-1.5 tabular-nums text-2xl font-extrabold text-slate-950">
              {formatInteger(simulator.default_simulations)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              Execução client-side fora da main thread
            </div>
          </div>

          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <Layers className="h-3.5 w-3.5 text-slate-400" />
              Grade Dixon-Coles
            </div>
            <div className="mt-1.5 tabular-nums text-2xl font-extrabold text-slate-950">
              {stats.gridSize}×{stats.gridSize}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {stats.scoreCells} placares (0×0 até {simulator.max_goals}×{simulator.max_goals})
            </div>
          </div>

          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Rodadas em aberto
            </div>
            <div className="mt-1.5 tabular-nums text-2xl font-extrabold text-slate-950">
              {stats.matchdays.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {stats.matchdays.map((r) => `R${r}`).join(', ')}
            </div>
          </div>
        </div>
      </section>

      {/* Prévia somente leitura de confrontos reais carregados de simulator.json */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="font-serif text-base font-bold text-slate-950">
              Amostra de partidas carregadas de <code className="font-mono text-sm">simulator.json</code>
            </h3>
            <p className="text-xs text-slate-500">
              Exibição somente leitura das probabilidades pré-computadas (1X2 e gols esperados).
            </p>
          </div>
          <span className="tabular-nums text-[11px] text-slate-400">
            Mostrando {stats.previewMatches.length} de {simulator.matches.length} partidas
          </span>
        </div>

        <div className="mt-3 grid gap-2.5 md:grid-cols-2">
          {stats.previewMatches.map((match) => {
            const home = simulator.teams[match.home_idx];
            const away = simulator.teams[match.away_idx];
            if (!home || !away) return null;
            const [pHome, pDraw, pAway] = match.probs_1x2;
            const [xgHome, xgAway] = match.expected_goals;
            return (
              <div
                key={match.id}
                className="rounded-lg border border-slate-200/80 bg-slate-50/50 px-3.5 py-3 text-xs"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <span>Rodada {match.matchday}</span>
                    {match.is_postponed && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Adiado
                      </span>
                    )}
                  </span>
                  <span>{formatMatchKickoffBR(match.utc_date)}</span>
                </div>

                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <TeamCrest src={home.crest} name={home.short_name} tla={home.tla} size="xs" />
                    <span className="truncate font-semibold text-slate-900">{home.short_name}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                    xG {formatDecimal(xgHome, 2)} – {formatDecimal(xgAway, 2)}
                  </span>
                  <div className="flex items-center justify-end gap-2 min-w-0 flex-1">
                    <span className="truncate font-semibold text-slate-900 text-right">
                      {away.short_name}
                    </span>
                    <TeamCrest src={away.crest} name={away.short_name} tla={away.tla} size="xs" />
                  </div>
                </div>

                <div className="mt-2.5 flex h-2 w-full overflow-hidden rounded-full bg-slate-200/80">
                  <div
                    className="bg-emerald-600"
                    style={{ width: `${(pHome * 100).toFixed(1)}%` }}
                  />
                  <div
                    className="bg-slate-400"
                    style={{ width: `${(pDraw * 100).toFixed(1)}%` }}
                  />
                  <div
                    className="bg-sky-600"
                    style={{ width: `${(pAway * 100).toFixed(1)}%` }}
                  />
                </div>

                <div className="mt-1.5 flex items-center justify-between tabular-nums text-[11px] text-slate-600">
                  <span>
                    M <strong className="text-emerald-800">{formatPercent(pHome, 1)}</strong>
                  </span>
                  <span>
                    E <strong className="text-slate-700">{formatPercent(pDraw, 1)}</strong>
                  </span>
                  <span>
                    V <strong className="text-sky-800">{formatPercent(pAway, 1)}</strong>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
