import { useEffect, useMemo } from 'react';
import { Calendar, Home, Plane, X } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { LatestTeam } from '../types/contracts';
import {
  ZONE_BAR_COLORS,
  ZONE_LABELS,
  formatDecimal,
  formatDeltaPp,
  formatMatchKickoffBR,
  formatPercent,
  formatProbCell,
  formatSignedDecimal,
  formatSignedInt,
  getPositionZone,
  type ZoneKey,
} from '../lib/format';
import { TeamCrest } from './TeamCrest';
import { RatingBar } from './RatingBar';

export interface TeamDrawerSimulationContext {
  lockedMatchCount: number;
  deltaExpectedPoints: number;
  deltaTitlePp: number;
  deltaG4Pp: number;
  deltaG6Pp: number;
  deltaZ4Pp: number;
  basePositionProbs: number[];
}

interface TeamDetailDrawerProps {
  team: LatestTeam | null;
  allTeams: LatestTeam[];
  maxRatingAbs: number;
  onClose: () => void;
  simulationContext?: TeamDrawerSimulationContext;
}

interface PositionDatum {
  position: number;
  label: string;
  prob: number;
  baseProb?: number;
  pct: number;
  zone: ZoneKey;
  color: string;
}

export function TeamDetailDrawer({
  team,
  allTeams,
  maxRatingAbs,
  onClose,
  simulationContext,
}: TeamDetailDrawerProps) {
  useEffect(() => {
    if (!team) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [team, onClose]);

  const ratingRanks = useMemo(() => {
    if (!team) return { attackRank: 0, defenseRank: 0, overallRank: 0 };
    const byAttack = [...allTeams].sort((a, b) => b.ratings.attack - a.ratings.attack);
    const byDefense = [...allTeams].sort((a, b) => b.ratings.defense - a.ratings.defense);
    const byOverall = [...allTeams].sort((a, b) => b.ratings.overall - a.ratings.overall);
    return {
      attackRank: byAttack.findIndex((t) => t.id === team.id) + 1,
      defenseRank: byDefense.findIndex((t) => t.id === team.id) + 1,
      overallRank: byOverall.findIndex((t) => t.id === team.id) + 1,
    };
  }, [team, allTeams]);

  const positionData: PositionDatum[] = useMemo(() => {
    if (!team) return [];
    return team.projections.position_probs.map((prob, index) => {
      const pos = index + 1;
      const zone = getPositionZone(pos);
      const baseProb = simulationContext?.basePositionProbs[index];
      return {
        position: pos,
        label: `${pos}º`,
        prob,
        baseProb,
        pct: prob * 100,
        zone,
        color: ZONE_BAR_COLORS[zone],
      };
    });
  }, [team, simulationContext]);

  const mostLikelyPos = useMemo(() => {
    if (positionData.length === 0) return null;
    return positionData.reduce((best, cur) => (cur.prob > best.prob ? cur : best), positionData[0]!);
  }, [positionData]);

  if (!team) return null;

  const { current, ratings, projections, next_match: nextMatch } = team;
  const maxPosPct = Math.max(25, ...positionData.map((d) => d.pct));
  const yDomainMax = Math.min(100, Math.ceil((maxPosPct + 5) / 10) * 10);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="team-drawer-title"
      onClick={onClose}
    >
      <aside
        className="relative flex h-full w-full max-w-xl flex-col bg-white shadow-2xl border-l border-slate-200 overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Cabeçalho fixo do painel */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50/70 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3.5 min-w-0">
            <TeamCrest src={team.crest} name={team.name} tla={team.tla} size="lg" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="team-drawer-title"
                  className="truncate font-serif text-xl font-bold text-slate-950"
                >
                  {team.short_name}
                </h2>
                <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                  {team.tla}
                </span>
                {team.is_promoted && (
                  <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200">
                    Recém-promovido
                  </span>
                )}
                {simulationContext && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ring-1 ${
                      simulationContext.lockedMatchCount > 0
                        ? 'bg-amber-50 text-amber-900 ring-amber-200/90'
                        : 'bg-slate-100 text-slate-600 ring-slate-200/90'
                    }`}
                  >
                    {simulationContext.lockedMatchCount > 0
                      ? `Cenário simulado · ${simulationContext.lockedMatchCount} ${
                          simulationContext.lockedMatchCount === 1 ? 'trava' : 'travas'
                        }`
                      : 'Simulador · Cenário base'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {team.name} ·{' '}
                <span className="tabular-nums font-medium text-slate-700">
                  {current.played === 0 ? 'Pré-temporada' : `${current.rank}º atual`}
                </span>{' '}
                · <span className="tabular-nums font-medium text-slate-700">{projections.projected_rank}º projetado</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes do clube"
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6 editorial-scroll">
          {/* Resumo de campanha e pontuação esperada */}
          <section aria-label="Resumo da campanha">
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {[
                { label: 'Pontos', value: String(current.points), strong: true },
                { label: 'Jogos', value: String(current.played) },
                { label: 'V-E-D', value: `${current.wins}-${current.draws}-${current.losses}` },
                { label: 'SG', value: formatSignedInt(current.gd) },
                { label: 'GP:GC', value: `${current.gf}:${current.ga}` },
                {
                  label: 'Pts Esp.',
                  value: formatDecimal(projections.expected_points, 1),
                  strong: true,
                  delta:
                    simulationContext &&
                    simulationContext.lockedMatchCount > 0 &&
                    Math.abs(simulationContext.deltaExpectedPoints) >= 0.05
                      ? simulationContext.deltaExpectedPoints
                      : null,
                },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-lg border border-slate-200/90 bg-slate-50/70 px-2.5 py-2 text-center"
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {stat.label}
                  </div>
                  <div
                    className={`mt-0.5 tabular-nums text-sm ${
                      stat.strong ? 'font-bold text-slate-950' : 'font-semibold text-slate-800'
                    }`}
                  >
                    {stat.value}
                  </div>
                  {'delta' in stat && stat.delta !== null && stat.delta !== undefined && (
                    <div
                      className={`tabular-nums text-[10px] font-semibold ${
                        stat.delta > 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatSignedDecimal(stat.delta, 1)} pts
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Faixa P10 - P50 - P90 */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs">
              <span className="font-medium text-slate-600">
                Faixa projetada de pontos (80% dos cenários):
              </span>
              <div className="flex items-center gap-2 tabular-nums">
                <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
                  P10: <strong>{formatDecimal(projections.points_p10, 0)}</strong>
                </span>
                <span className="rounded bg-slate-900 px-2 py-0.5 text-white">
                  Mediana: <strong>{formatDecimal(projections.points_p50, 0)}</strong>
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
                  P90: <strong>{formatDecimal(projections.points_p90, 0)}</strong>
                </span>
              </div>
            </div>
          </section>

          {/* Probabilidades por zona */}
          <section aria-label="Probabilidades por zona">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
              Probabilidades de destino
            </h3>
            <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {[
                {
                  label: 'Título',
                  prob: projections.prob_title,
                  deltaPp: simulationContext?.deltaTitlePp ?? 0,
                  invert: false,
                  border: 'border-amber-200/90 bg-amber-50/60',
                  text: 'text-amber-900',
                },
                {
                  label: 'G4 · Liberta',
                  prob: projections.prob_g4,
                  deltaPp: simulationContext?.deltaG4Pp ?? 0,
                  invert: false,
                  border: 'border-emerald-200/90 bg-emerald-50/60',
                  text: 'text-emerald-900',
                },
                {
                  label: 'G6 · Pré-Lib.',
                  prob: projections.prob_g6,
                  deltaPp: simulationContext?.deltaG6Pp ?? 0,
                  invert: false,
                  border: 'border-sky-200/90 bg-sky-50/60',
                  text: 'text-sky-900',
                },
                {
                  label: 'Z4 · Rebaix.',
                  prob: projections.prob_z4,
                  deltaPp: simulationContext?.deltaZ4Pp ?? 0,
                  invert: true,
                  border: 'border-rose-200/90 bg-rose-50/60',
                  text: 'text-rose-900',
                },
              ].map((item) => {
                const showDelta = simulationContext && simulationContext.lockedMatchCount > 0;
                const delta = formatDeltaPp(item.deltaPp, {
                  invertSentiment: item.invert,
                  includeUnit: true,
                });
                const deltaColor =
                  delta.sentiment === 'positive'
                    ? 'text-emerald-700'
                    : delta.sentiment === 'negative'
                      ? 'text-rose-700'
                      : 'text-slate-400';

                return (
                  <div key={item.label} className={`rounded-lg border px-3 py-2.5 ${item.border}`}>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                      {item.label}
                    </div>
                    <div className={`mt-1 tabular-nums text-lg font-bold ${item.text}`}>
                      {formatProbCell(item.prob)}
                    </div>
                    {showDelta && !delta.isNegligible && (
                      <div
                        className={`mt-0.5 tabular-nums text-[11px] font-semibold ${deltaColor}`}
                        title={`Variação frente ao cenário base: ${delta.fullLabel}`}
                      >
                        {delta.label}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Gráfico de distribuição completa (1º ao 20º lugar) */}
          <section aria-label="Distribuição completa de posições finais">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                Distribuição de posições finais (1º ao 20º)
              </h3>
              {mostLikelyPos && (
                <span className="text-xs text-slate-600 tabular-nums">
                  Mais provável:{' '}
                  <strong className="text-slate-900">{mostLikelyPos.label}</strong> (
                  {formatPercent(mostLikelyPos.prob, 1)})
                </span>
              )}
            </div>

            <div className="mt-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={positionData}
                    margin={{ top: 8, right: 6, left: -18, bottom: 2 }}
                    barCategoryGap="16%"
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: '#475569' }}
                      tickLine={false}
                      axisLine={{ stroke: '#cbd5e1' }}
                      interval={0}
                    />
                    <YAxis
                      domain={[0, yDomainMax]}
                      tick={{ fontSize: 10, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) => `${v}%`}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const datum = payload[0]?.payload as PositionDatum | undefined;
                        if (!datum) return null;
                        return (
                          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                              <span
                                className="h-2.5 w-2.5 rounded-sm"
                                style={{ backgroundColor: datum.color }}
                              />
                              <span>{datum.position}º lugar</span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {ZONE_LABELS[datum.zone]}
                            </div>
                            <div className="mt-1 tabular-nums text-sm font-bold text-slate-950">
                              {formatPercent(datum.prob, 2)}
                            </div>
                            {simulationContext &&
                              simulationContext.lockedMatchCount > 0 &&
                              datum.baseProb !== undefined && (
                                <div className="mt-0.5 tabular-nums text-[11px] text-slate-500">
                                  Base: {formatPercent(datum.baseProb, 1)} (
                                  {formatSignedDecimal((datum.prob - datum.baseProb) * 100, 1)} pp)
                                </div>
                              )}
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="pct" radius={[3, 3, 0, 0]} maxBarSize={22}>
                      {positionData.map((entry) => (
                        <Cell key={entry.position} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Legenda das zonas */}
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
                {(['title', 'g4', 'g6', 'mid', 'z4'] as ZoneKey[]).map((zone) => (
                  <span key={zone} className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-[2px]"
                      style={{ backgroundColor: ZONE_BAR_COLORS[zone] }}
                    />
                    <span>{ZONE_LABELS[zone]}</span>
                  </span>
                ))}
              </div>
            </div>
          </section>

          {/* Perfil estatístico Dixon-Coles (Ataque & Defesa) */}
          <section aria-label="Força estatística do clube">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                Força estatística (Dixon-Coles)
              </h3>
              <span className="text-[11px] text-slate-500">Escala log vs. média da liga (0,00)</span>
            </div>

            <div className="mt-2.5 space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">Ataque (gols marcados)</span>
                  <span className="tabular-nums text-[11px] text-slate-500">
                    {ratingRanks.attackRank}º de 20
                  </span>
                </div>
                <RatingBar value={ratings.attack} maxAbs={maxRatingAbs} variant="attack" />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">Defesa (solidez defensiva)</span>
                  <span className="tabular-nums text-[11px] text-slate-500">
                    {ratingRanks.defenseRank}º de 20
                  </span>
                </div>
                <RatingBar value={ratings.defense} maxAbs={maxRatingAbs} variant="defense" />
              </div>

              <div className="border-t border-slate-100 pt-2.5">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">Força Geral (Ataque + Defesa)</span>
                  <span className="tabular-nums text-[11px] font-medium text-slate-600">
                    {ratingRanks.overallRank}º de 20
                  </span>
                </div>
                <RatingBar value={ratings.overall} maxAbs={maxRatingAbs * 1.9} variant="overall" />
              </div>
            </div>
          </section>

          {/* Próximo confronto */}
          {nextMatch && (
            <section aria-label="Próximo jogo">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                Próximo confronto
              </h3>
              <div className="mt-2.5 rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                    {nextMatch.is_home ? (
                      <>
                        <Home className="h-3.5 w-3.5 text-emerald-700" />
                        Mandante vs. {nextMatch.opponent_short_name}
                      </>
                    ) : (
                      <>
                        <Plane className="h-3.5 w-3.5 text-sky-700" />
                        Visitante @ {nextMatch.opponent_short_name}
                      </>
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Calendar className="h-3.5 w-3.5" />
                    R{nextMatch.matchday} · {formatMatchKickoffBR(nextMatch.utc_date)}
                  </span>
                </div>

                {/* Barra 1X2 proporcional */}
                <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="bg-emerald-600 transition-all"
                    style={{ width: `${(nextMatch.p_win * 100).toFixed(2)}%` }}
                    title={`Vitória: ${formatPercent(nextMatch.p_win, 1)}`}
                  />
                  <div
                    className="bg-slate-400 transition-all"
                    style={{ width: `${(nextMatch.p_draw * 100).toFixed(2)}%` }}
                    title={`Empate: ${formatPercent(nextMatch.p_draw, 1)}`}
                  />
                  <div
                    className="bg-rose-500 transition-all"
                    style={{ width: `${(nextMatch.p_loss * 100).toFixed(2)}%` }}
                    title={`Derrota: ${formatPercent(nextMatch.p_loss, 1)}`}
                  />
                </div>

                <div className="mt-2 grid grid-cols-3 text-xs tabular-nums">
                  <div>
                    <span className="text-slate-500">Vitória </span>
                    <strong className="text-emerald-800">{formatPercent(nextMatch.p_win, 1)}</strong>
                  </div>
                  <div className="text-center">
                    <span className="text-slate-500">Empate </span>
                    <strong className="text-slate-700">{formatPercent(nextMatch.p_draw, 1)}</strong>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-500">Derrota </span>
                    <strong className="text-rose-700">{formatPercent(nextMatch.p_loss, 1)}</strong>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
