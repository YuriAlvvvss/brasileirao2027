import { useMemo, useState } from 'react';
import { CalendarClock, RotateCcw, Sparkles } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HistoryPayload, HistoryTeam } from '../types/contracts';
import {
  formatDecimal,
  formatPercent,
  formatPp,
  formatShortDateBR,
  formatSignedDecimal,
} from '../lib/format';
import { TeamCrest } from './TeamCrest';

interface HistoryViewProps {
  history: HistoryPayload;
  promotedTeamIds: number[];
}

type HistoryMetric = 'prob_title' | 'prob_g4' | 'prob_g6' | 'prob_z4' | 'expected_points';

interface MetricConfig {
  id: HistoryMetric;
  label: string;
  description: string;
  isPercent: boolean;
  defaultPreset: PresetId;
}

type PresetId = 'title' | 'g4' | 'z4' | 'top6' | 'promoted';

const METRICS: MetricConfig[] = [
  {
    id: 'prob_title',
    label: 'Título',
    description: 'Probabilidade de terminar em 1º lugar ao longo das rodadas.',
    isPercent: true,
    defaultPreset: 'title',
  },
  {
    id: 'prob_g4',
    label: 'G4',
    description: 'Probabilidade de vaga direta na Libertadores (1º ao 4º lugar).',
    isPercent: true,
    defaultPreset: 'g4',
  },
  {
    id: 'prob_g6',
    label: 'G6',
    description: 'Probabilidade de terminar entre os 6 primeiros colocados.',
    isPercent: true,
    defaultPreset: 'g4',
  },
  {
    id: 'prob_z4',
    label: 'Z4',
    description: 'Risco de rebaixamento à Série B (17º ao 20º lugar).',
    isPercent: true,
    defaultPreset: 'z4',
  },
  {
    id: 'expected_points',
    label: 'Pontos Esperados',
    description: 'Pontuação média projetada ao fim da 38ª rodada em cada corte.',
    isPercent: false,
    defaultPreset: 'top6',
  },
];

// Paleta editorial de alto contraste para até 12 linhas simultâneas
const LINE_PALETTE = [
  '#b91c1c', // vermelho editorial
  '#047857', // esmeralda
  '#1d4ed8', // azul cobalto
  '#d97706', // âmbar
  '#6d28d9', // violeta
  '#0e7490', // ciano profundo
  '#be185d', // magenta escuro
  '#3f6212', // oliva
  '#c2410c', // terracota
  '#334155', // ardósia
  '#0284c7', // sky
  '#7c2d12', // marrom
];

function lastOf(arr: number[]): number {
  return arr[arr.length - 1] ?? 0;
}

function maxOf(arr: number[]): number {
  return arr.reduce((m, v) => (v > m ? v : m), -Infinity);
}

export function HistoryView({ history, promotedTeamIds }: HistoryViewProps) {
  const [metric, setMetric] = useState<HistoryMetric>('prob_title');
  const [hoveredTeamId, setHoveredTeamId] = useState<number | null>(null);
  const isPreseason = history.rounds.length <= 1;

  const presets = useMemo<Record<PresetId, { label: string; ids: number[] }>>(() => {
    const teams = history.teams;

    // Disputa pelo Título: quem tem >=1% hoje ou teve pico >=3% na temporada (até 6 clubes)
    const titleIds = [...teams]
      .filter((t) => lastOf(t.prob_title) >= 0.01 || maxOf(t.prob_title) >= 0.03)
      .sort(
        (a, b) =>
          lastOf(b.prob_title) - lastOf(a.prob_title) || maxOf(b.prob_title) - maxOf(a.prob_title),
      )
      .slice(0, 6)
      .map((t) => t.id);

    // Briga pelo G4: clubes com chance ativa no G4 (top 7 por prob_g4 atual)
    const g4Ids = [...teams]
      .sort((a, b) => lastOf(b.prob_g4) - lastOf(a.prob_g4))
      .slice(0, 7)
      .map((t) => t.id);

    // Luta contra o Z4: clubes com risco >= 8% atual (até 7 clubes)
    const z4Candidates = [...teams]
      .filter((t) => lastOf(t.prob_z4) >= 0.08)
      .sort((a, b) => lastOf(b.prob_z4) - lastOf(a.prob_z4))
      .slice(0, 7);
    const z4Ids = (
      z4Candidates.length >= 4
        ? z4Candidates
        : [...teams].sort((a, b) => lastOf(b.prob_z4) - lastOf(a.prob_z4)).slice(0, 6)
    ).map((t) => t.id);

    // Top 6 atual
    const top6Ids = [...teams]
      .sort((a, b) => lastOf(a.rank) - lastOf(b.rank))
      .slice(0, 6)
      .map((t) => t.id);

    // Recém-promovidos
    const promotedSet = new Set(promotedTeamIds);
    const promotedIds = teams.filter((t) => promotedSet.has(t.id)).map((t) => t.id);

    return {
      title: {
        label: 'Disputa pelo Título',
        ids: titleIds.length > 0 ? titleIds : top6Ids.slice(0, 4),
      },
      g4: { label: 'Briga pelo G4', ids: g4Ids },
      z4: { label: 'Luta contra o Z4', ids: z4Ids },
      top6: { label: isPreseason ? 'Top 6 Projetado' : 'Top 6 Atual', ids: top6Ids },
      promoted: { label: 'Recém-promovidos', ids: promotedIds },
    };
  }, [history.teams, promotedTeamIds, isPreseason]);

  const [selectedIds, setSelectedIds] = useState<number[]>(() => presets.title.ids);
  const [activePreset, setActivePreset] = useState<PresetId | null>('title');

  const currentMetricConfig = useMemo(
    () => METRICS.find((m) => m.id === metric) ?? METRICS[0]!,
    [metric],
  );

  const teamsById = useMemo(() => {
    const map = new Map<number, HistoryTeam>();
    for (const t of history.teams) {
      map.set(t.id, t);
    }
    return map;
  }, [history.teams]);

  const sortedAllTeams = useMemo(
    () => [...history.teams].sort((a, b) => lastOf(a.rank) - lastOf(b.rank)),
    [history.teams],
  );

  // Atribui cores distintas e estáveis na ordem dos clubes selecionados
  const colorByTeamId = useMemo(() => {
    const map = new Map<number, string>();
    selectedIds.forEach((id, idx) => {
      map.set(id, LINE_PALETTE[idx % LINE_PALETTE.length]!);
    });
    return map;
  }, [selectedIds]);

  const selectedTeams = useMemo(
    () =>
      selectedIds
        .map((id) => teamsById.get(id))
        .filter((t): t is HistoryTeam => t !== undefined),
    [selectedIds, teamsById],
  );

  // Série consolidada por rodada para o Recharts
  const chartData = useMemo(() => {
    return history.rounds.map((roundInfo, roundIdx) => {
      const row: Record<string, number | string> = {
        round: roundInfo.round,
        label: roundInfo.label,
        as_of_utc: roundInfo.as_of_utc,
        completed_matches: roundInfo.completed_matches,
      };
      for (const team of selectedTeams) {
        const raw = team[metric][roundIdx] ?? 0;
        row[`t_${team.id}`] = currentMetricConfig.isPercent ? raw * 100 : raw;
      }
      return row;
    });
  }, [history.rounds, selectedTeams, metric, currentMetricConfig.isPercent]);

  const yAxisDomain = useMemo<[number, number]>(() => {
    if (currentMetricConfig.isPercent) {
      return [0, 100];
    }
    let minVal = 90;
    let maxVal = 20;
    for (const team of selectedTeams) {
      for (const v of team.expected_points) {
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
    }
    if (selectedTeams.length === 0) return [20, 85];
    return [Math.max(0, Math.floor((minVal - 4) / 5) * 5), Math.ceil((maxVal + 4) / 5) * 5];
  }, [currentMetricConfig.isPercent, selectedTeams]);

  const handleSelectMetric = (nextMetric: HistoryMetric) => {
    setMetric(nextMetric);
    // Se o usuário ainda está usando um preset automático, sincroniza o preset com a métrica escolhida
    if (activePreset !== null) {
      const cfg = METRICS.find((m) => m.id === nextMetric);
      if (cfg) {
        setActivePreset(cfg.defaultPreset);
        setSelectedIds(presets[cfg.defaultPreset].ids);
      }
    }
  };

  const handleApplyPreset = (presetId: PresetId) => {
    setActivePreset(presetId);
    setSelectedIds(presets[presetId].ids);
  };

  const handleToggleTeam = (teamId: number) => {
    setActivePreset(null);
    setSelectedIds((prev) =>
      prev.includes(teamId) ? prev.filter((id) => id !== teamId) : [...prev, teamId],
    );
  };

  const firstRoundLabel = history.rounds[0]?.label ?? 'Pré';
  const lastRoundLabel = history.rounds[history.rounds.length - 1]?.label ?? `R${history.cutoff_round}`;

  return (
    <div className="space-y-6">
      {/* Cabeçalho e controles de métrica */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-serif text-xl font-bold text-slate-950">
              {isPreseason
                ? `Projeção inicial de pré-temporada (${firstRoundLabel})`
                : `Trajetória rodada a rodada (${firstRoundLabel} → ${lastRoundLabel})`}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">{currentMetricConfig.description}</p>
          </div>

          {/* Seletor de métrica */}
          <div
            role="radiogroup"
            aria-label="Selecionar métrica de evolução"
            className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-1"
          >
            {METRICS.map((m) => {
              const isSelected = metric === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => handleSelectMetric(m.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-white text-slate-950 shadow-xs ring-1 ring-slate-200/80'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Presets rápidos */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
              <Sparkles className="h-3 w-3" />
              Grupos:
            </span>
            {(Object.keys(presets) as PresetId[]).map((presetKey) => {
              const preset = presets[presetKey];
              if (preset.ids.length === 0) return null;
              const isActive = activePreset === presetKey;
              return (
                <button
                  key={presetKey}
                  type="button"
                  onClick={() => handleApplyPreset(presetKey)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="tabular-nums">
              <strong className="text-slate-800">{selectedIds.length}</strong> de 20 clubes
            </span>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setActivePreset(null);
                  setSelectedIds([]);
                }}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Limpar
              </button>
            )}
          </div>
        </div>

        {/* Gráfico principal de linhas (ou comparativo inicial em pré-temporada) */}
        {isPreseason ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-amber-200/90 bg-amber-50/70 px-4 py-3 text-xs text-amber-950">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="space-y-0.5">
                <p className="font-semibold">
                  Pré-temporada (Rodada 0) — curvas de evolução disponíveis após a 1ª rodada
                </p>
                <p className="text-[11px] leading-relaxed text-amber-900/85">
                  A temporada {history.target_season} ainda tem 0 partidas concluídas. Os valores
                  abaixo exibem o ponto de partida da projeção ({firstRoundLabel}), calculado a
                  partir da temporada anterior e do prior empírico dos clubes recém-promovidos.
                </p>
              </div>
            </div>

            {selectedTeams.length === 0 ? (
              <div className="flex h-44 flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 text-center">
                <p className="text-sm font-semibold text-slate-700">Nenhum clube selecionado</p>
                <p className="mt-1 text-xs text-slate-500">
                  Escolha um grupo rápido acima ou clique nos clubes abaixo para comparar as
                  projeções iniciais.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 rounded-lg border border-slate-200/80 bg-slate-50/40 p-4">
                {[...selectedTeams]
                  .sort((a, b) => lastOf(b[metric]) - lastOf(a[metric]))
                  .map((team) => {
                    const color = colorByTeamId.get(team.id) ?? '#0f172a';
                    const val = team[metric][0] ?? 0;
                    const barPct = currentMetricConfig.isPercent
                      ? Math.min(100, Math.max(0, val * 100))
                      : Math.min(100, Math.max(0, (val / 90) * 100));
                    return (
                      <div key={team.id} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: color }}
                            />
                            <TeamCrest
                              src={team.crest}
                              name={team.short_name}
                              tla={team.tla}
                              size="xs"
                            />
                            <span className="truncate font-semibold text-slate-900">
                              {team.short_name}
                            </span>
                            <span className="tabular-nums text-[11px] text-slate-400">
                              ({team.rank[0] ?? '—'}º proj.)
                            </span>
                          </div>
                          <span className="tabular-nums font-bold text-slate-950">
                            {currentMetricConfig.isPercent
                              ? formatPercent(val, 1)
                              : `${formatDecimal(val, 1)} pts`}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/75">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${Math.max(2, barPct).toFixed(1)}%`,
                              backgroundColor: color,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="mt-5 h-[360px] w-full sm:h-[420px]">
              {selectedTeams.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 text-center px-4">
                  <p className="text-sm font-semibold text-slate-700">Nenhum clube selecionado</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Escolha um grupo rápido acima ou clique nos clubes abaixo para comparar trajetórias.
                  </p>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData} margin={{ top: 10, right: 16, left: -8, bottom: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#475569' }}
                      tickLine={false}
                      axisLine={{ stroke: '#cbd5e1' }}
                      minTickGap={16}
                    />
                    <YAxis
                      domain={yAxisDomain}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) =>
                        currentMetricConfig.isPercent ? `${v}%` : `${v}`
                      }
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const row = payload[0]?.payload as {
                          label: string;
                          as_of_utc: string;
                          completed_matches: number;
                        };
                        const items = payload
                          .map((entry) => {
                            const rawKey = String(entry.dataKey ?? '');
                            const id = Number(rawKey.replace('t_', ''));
                            const team = teamsById.get(id);
                            return {
                              id,
                              team,
                              color: entry.color ?? '#0f172a',
                              value: typeof entry.value === 'number' ? entry.value : 0,
                            };
                          })
                          .filter((item) => item.team !== undefined)
                          .sort((a, b) => b.value - a.value);

                        return (
                          <div className="min-w-[205px] rounded-lg border border-slate-200 bg-white/98 p-3 text-xs shadow-xl">
                            <div className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-1.5">
                              <span className="font-bold text-slate-950">{row.label}</span>
                              <span className="tabular-nums text-[11px] text-slate-500">
                                {formatShortDateBR(row.as_of_utc)} · {row.completed_matches} jogos
                              </span>
                            </div>
                            <div className="mt-2 space-y-1">
                              {items.map((item) => (
                                <div
                                  key={item.id}
                                  className="flex items-center justify-between gap-3 tabular-nums"
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                                      style={{ backgroundColor: item.color }}
                                    />
                                    <span className="truncate font-medium text-slate-800">
                                      {item.team!.short_name}
                                    </span>
                                  </span>
                                  <span className="font-bold text-slate-950">
                                    {currentMetricConfig.isPercent
                                      ? formatPercent(item.value / 100, 1)
                                      : `${formatDecimal(item.value, 1)} pts`}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      }}
                    />
                    {selectedTeams.map((team) => {
                      const color = colorByTeamId.get(team.id) ?? '#0f172a';
                      const isDimmed = hoveredTeamId !== null && hoveredTeamId !== team.id;
                      const isHighlighted = hoveredTeamId === team.id;
                      return (
                        <Line
                          key={team.id}
                          type="monotone"
                          dataKey={`t_${team.id}`}
                          name={team.short_name}
                          stroke={color}
                          strokeWidth={isHighlighted ? 3.2 : 2.1}
                          strokeOpacity={isDimmed ? 0.2 : 0.95}
                          dot={false}
                          activeDot={{ r: 4.5, strokeWidth: 2, stroke: '#ffffff', fill: color }}
                          isAnimationActive={false}
                        />
                      );
                    })}
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* Variação Pré -> Atual dos clubes selecionados */}
            {selectedTeams.length > 0 && (
              <div className="mt-5 grid gap-2 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-3">
                {[...selectedTeams]
                  .sort((a, b) => lastOf(b[metric]) - lastOf(a[metric]))
                  .map((team) => {
                    const color = colorByTeamId.get(team.id) ?? '#0f172a';
                    const startVal = team[metric][0] ?? 0;
                    const endVal = lastOf(team[metric]);
                    const diff = endVal - startVal;
                    return (
                      <div
                        key={team.id}
                        onMouseEnter={() => setHoveredTeamId(team.id)}
                        onMouseLeave={() => setHoveredTeamId(null)}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/60 px-3 py-2 text-xs transition-colors hover:border-slate-300 hover:bg-white"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-3 w-1 shrink-0 rounded-full"
                            style={{ backgroundColor: color }}
                          />
                          <TeamCrest src={team.crest} name={team.short_name} tla={team.tla} size="xs" />
                          <span className="truncate font-semibold text-slate-900">
                            {team.short_name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span className="text-[11px] text-slate-400">
                            {currentMetricConfig.isPercent
                              ? formatPercent(startVal, 1)
                              : formatDecimal(startVal, 1)}{' '}
                            →
                          </span>
                          <span className="font-bold text-slate-950">
                            {currentMetricConfig.isPercent
                              ? formatPercent(endVal, 1)
                              : `${formatDecimal(endVal, 1)}`}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              Math.abs(diff) < 0.0005
                                ? 'bg-slate-100 text-slate-500'
                                : diff > 0
                                  ? metric === 'prob_z4'
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-emerald-50 text-emerald-800'
                                  : metric === 'prob_z4'
                                    ? 'bg-emerald-50 text-emerald-800'
                                    : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {currentMetricConfig.isPercent
                              ? formatPp(diff, 1, true)
                              : formatSignedDecimal(diff, 1)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </>
        )}
      </section>

      {/* Seletor individual dos 20 clubes */}
      <section
        aria-label="Selecionar clubes individualmente"
        className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
            Selecionar clubes individualmente (
            {isPreseason ? 'ordenados pela projeção inicial' : 'ordenados pela classificação atual'}
            )
          </h3>
          <span className="text-[11px] text-slate-400">
            {isPreseason
              ? 'Clique para incluir ou remover clubes da comparação inicial'
              : 'Passe o mouse sobre um clube ativo para destacar sua linha'}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {sortedAllTeams.map((team) => {
            const isSelected = selectedIds.includes(team.id);
            const color = colorByTeamId.get(team.id);
            return (
              <button
                key={team.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleToggleTeam(team.id)}
                onMouseEnter={() => {
                  if (isSelected) setHoveredTeamId(team.id);
                }}
                onMouseLeave={() => setHoveredTeamId(null)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
                  isSelected
                    ? 'border-slate-800 bg-slate-900 text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                {isSelected && color && (
                  <span
                    className="h-2 w-2 rounded-full ring-1 ring-white/70"
                    style={{ backgroundColor: color }}
                  />
                )}
                <TeamCrest src={team.crest} name={team.short_name} tla={team.tla} size="xs" />
                <span>{team.short_name}</span>
                <span
                  className={`tabular-nums text-[10px] ${
                    isSelected ? 'text-slate-300' : 'text-slate-400'
                  }`}
                >
                  {lastOf(team.rank)}º
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
