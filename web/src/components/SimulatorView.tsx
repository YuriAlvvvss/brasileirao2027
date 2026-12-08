import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarClock,
  ChevronRight,
  Cpu,
  Filter,
  Loader2,
  Lock,
  RotateCcw,
  SlidersHorizontal,
  Table2,
  X,
} from 'lucide-react';
import type {
  LatestPayload,
  LatestTeam,
  SimulatorMatch,
  SimulatorPayload,
} from '../types/contracts';
import type {
  MatchLockMap,
  OutcomeLockKind,
  SimulatedTeamResult,
} from '../lib/monteCarloCore';
import { useMonteCarloSimulator } from '../hooks/useMonteCarloSimulator';
import {
  formatDecimal,
  formatDeltaPp,
  formatInteger,
  formatProbCell,
  formatSignedDecimal,
  getHeatmapCellStyle,
  getPositionZone,
} from '../lib/format';
import { TeamCrest } from './TeamCrest';
import { MatchSimulatorCard } from './MatchSimulatorCard';
import {
  TeamDetailDrawer,
  type TeamDrawerSimulationContext,
} from './TeamDetailDrawer';

interface SimulatorViewProps {
  simulator: SimulatorPayload;
  latest: LatestPayload;
  locks: MatchLockMap;
  onChangeLocks: Dispatch<SetStateAction<MatchLockMap>>;
}

type RoundFilter = 'all' | 'postponed' | number;
type MobilePanel = 'games' | 'impact';
type ImpactSortKey =
  | 'projectedRank'
  | 'shortName'
  | 'expectedPoints'
  | 'probTitle'
  | 'probG4'
  | 'probG6'
  | 'probZ4';
type SortDirection = 'asc' | 'desc';

const DEFAULT_DESC_SORT_KEYS = new Set<ImpactSortKey>([
  'expectedPoints',
  'probTitle',
  'probG4',
  'probG6',
  'probZ4',
]);

function getImpactSortValue(team: SimulatedTeamResult, key: ImpactSortKey): number | string {
  switch (key) {
    case 'projectedRank':
      return team.projectedRank;
    case 'shortName':
      return team.shortName;
    case 'expectedPoints':
      return team.expectedPoints;
    case 'probTitle':
      return team.probTitle;
    case 'probG4':
      return team.probG4;
    case 'probG6':
      return team.probG6;
    case 'probZ4':
      return team.probZ4;
  }
}

interface ProbDeltaBadgeProps {
  deltaPp: number;
  invertSentiment?: boolean;
  show: boolean;
}

function ProbDeltaBadge({ deltaPp, invertSentiment = false, show }: ProbDeltaBadgeProps) {
  if (!show) return null;
  const formatted = formatDeltaPp(deltaPp, { invertSentiment });
  if (formatted.isNegligible) return null;

  const badgeClass =
    formatted.sentiment === 'positive'
      ? 'bg-emerald-50/95 text-emerald-800 ring-1 ring-emerald-300/70'
      : formatted.sentiment === 'negative'
        ? 'bg-rose-50/95 text-rose-800 ring-1 ring-rose-300/70'
        : 'text-slate-500 font-normal';

  return (
    <span
      title={`Variação frente ao cenário base: ${formatted.fullLabel}`}
      className={`inline-block rounded px-1 py-px text-[10px] font-semibold leading-tight tabular-nums ${badgeClass}`}
    >
      {formatted.label}
    </span>
  );
}

export function SimulatorView({
  simulator,
  latest,
  locks,
  onChangeLocks,
}: SimulatorViewProps) {
  const [roundFilter, setRoundFilter] = useState<RoundFilter>(() => {
    const regularMds = Array.from(
      new Set(simulator.matches.filter((m) => !m.is_postponed).map((m) => m.matchday)),
    ).sort((a, b) => a - b);
    // Quando há muitas rodadas restantes (ex.: Rodada 0 com 38 rodadas / 380 jogos),
    // abre diretamente na próxima rodada para manter a lista ágil sem poluir a tela.
    return regularMds.length > 12 ? (regularMds[0] ?? 'all') : 'all';
  });
  const [teamFilterId, setTeamFilterId] = useState<number | null>(null);
  const [onlyLocked, setOnlyLocked] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>('games');
  const [sortKey, setSortKey] = useState<ImpactSortKey>('projectedRank');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [drawerTeamId, setDrawerTeamId] = useState<number | null>(null);

  const { simulation, isInitializing, isSimulating, error } = useMonteCarloSimulator(
    simulator,
    locks,
  );

  // Metadados dos clubes em `latest.json` (is_promoted, ratings, nome completo, next_match)
  const latestById = useMemo(() => {
    const map = new Map<number, LatestTeam>();
    for (const t of latest.teams) {
      map.set(t.id, t);
    }
    return map;
  }, [latest.teams]);

  const maxRatingAbs = useMemo(() => {
    let maxVal = 0.25;
    for (const t of latest.teams) {
      maxVal = Math.max(maxVal, Math.abs(t.ratings.attack), Math.abs(t.ratings.defense));
    }
    return maxVal;
  }, [latest.teams]);

  // Lista alfabética de clubes para o filtro "Meu clube"
  const clubFilterOptions = useMemo(() => {
    return [...simulator.teams].sort((a, b) => a.short_name.localeCompare(b.short_name, 'pt-BR'));
  }, [simulator.teams]);

  // Estrutura de rodadas e jogos adiados
  const roundMeta = useMemo(() => {
    const postponedMatches = simulator.matches.filter((m) => m.is_postponed);
    const postponedMatchdays = Array.from(
      new Set(postponedMatches.map((m) => m.matchday)),
    ).sort((a, b) => a - b);
    const regularMatchdays = Array.from(
      new Set(simulator.matches.filter((m) => !m.is_postponed).map((m) => m.matchday)),
    ).sort((a, b) => a - b);

    return {
      postponedCount: postponedMatches.length,
      postponedMatchdays,
      regularMatchdays,
    };
  }, [simulator.matches]);

  // Contagens de travas (total e por rodada)
  const lockStats = useMemo(() => {
    let total = 0;
    let exactCount = 0;
    let outcomeCount = 0;
    let postponedLocked = 0;
    const byMatchday = new Map<number, number>();

    for (const m of simulator.matches) {
      const lock = locks[m.id];
      if (!lock) continue;
      total++;
      if (lock.kind === 'score') exactCount++;
      else outcomeCount++;

      if (m.is_postponed) {
        postponedLocked++;
      } else {
        byMatchday.set(m.matchday, (byMatchday.get(m.matchday) ?? 0) + 1);
      }
    }

    return { total, exactCount, outcomeCount, postponedLocked, byMatchday };
  }, [simulator.matches, locks]);

  // Jogos filtrados e agrupados por rodada (adiado destacado primeiro)
  const groupedMatches = useMemo(() => {
    const filtered = simulator.matches.filter((match) => {
      if (onlyLocked && locks[match.id] === undefined) {
        return false;
      }

      if (teamFilterId !== null) {
        const home = simulator.teams[match.home_idx];
        const away = simulator.teams[match.away_idx];
        if (home?.id !== teamFilterId && away?.id !== teamFilterId) {
          return false;
        }
      }

      if (roundFilter === 'postponed') {
        return match.is_postponed;
      }
      if (typeof roundFilter === 'number') {
        return !match.is_postponed && match.matchday === roundFilter;
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      if (a.is_postponed !== b.is_postponed) return a.is_postponed ? -1 : 1;
      if (a.matchday !== b.matchday) return a.matchday - b.matchday;
      return a.utc_date.localeCompare(b.utc_date);
    });

    const groups: Array<{
      key: string;
      label: string;
      isPostponed: boolean;
      matchday: number;
      matches: SimulatorMatch[];
    }> = [];

    for (const match of sorted) {
      const groupKey = match.is_postponed ? `postponed-${match.matchday}` : `md-${match.matchday}`;
      let group = groups[groups.length - 1];
      if (!group || group.key !== groupKey) {
        group = {
          key: groupKey,
          label: match.is_postponed
            ? `Jogo adiado pendente · Rodada ${match.matchday}`
            : `Rodada ${match.matchday}`,
          isPostponed: match.is_postponed,
          matchday: match.matchday,
          matches: [],
        };
        groups.push(group);
      }
      group.matches.push(match);
    }

    return {
      totalFiltered: sorted.length,
      groups,
    };
  }, [simulator.matches, simulator.teams, onlyLocked, locks, teamFilterId, roundFilter]);

  // Handlers de travas (estáveis para não re-renderizar cards não alterados)
  const handleToggleOutcome = useCallback(
    (matchId: number, outcome: OutcomeLockKind) => {
      onChangeLocks((prev) => {
        const current = prev[matchId];
        if (current?.kind === 'outcome' && current.outcome === outcome) {
          const next = { ...prev };
          delete next[matchId];
          return next;
        }
        return {
          ...prev,
          [matchId]: { kind: 'outcome', outcome },
        };
      });
    },
    [onChangeLocks],
  );

  const handleSetExactScore = useCallback(
    (matchId: number, homeGoals: number, awayGoals: number) => {
      onChangeLocks((prev) => ({
        ...prev,
        [matchId]: { kind: 'score', homeGoals, awayGoals },
      }));
    },
    [onChangeLocks],
  );

  const handleClearLock = useCallback(
    (matchId: number) => {
      onChangeLocks((prev) => {
        if (prev[matchId] === undefined) return prev;
        const next = { ...prev };
        delete next[matchId];
        return next;
      });
    },
    [onChangeLocks],
  );

  const handleResetScenario = useCallback(() => {
    onChangeLocks({});
    setOnlyLocked(false);
  }, [onChangeLocks]);

  const handleTeamFilterChange = (nextTeamId: number | null) => {
    setTeamFilterId(nextTeamId);
    // Ao escolher um clube específico, exibe todas as rodadas para facilitar simular o calendário do time
    if (nextTeamId !== null) {
      setRoundFilter('all');
    }
  };

  // Ordenação da tabela de impacto ao vivo
  const sortedSimulatedTeams = useMemo(() => {
    if (!simulation) return [];
    const copy = [...simulation.teams];
    copy.sort((a, b) => {
      const va = getImpactSortValue(a, sortKey);
      const vb = getImpactSortValue(b, sortKey);
      let cmp = 0;
      if (typeof va === 'string' && typeof vb === 'string') {
        cmp = va.localeCompare(vb, 'pt-BR');
      } else {
        cmp = (va as number) - (vb as number);
      }
      if (cmp === 0) {
        cmp = a.projectedRank - b.projectedRank;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [simulation, sortKey, sortDir]);

  const handleSortImpact = (key: ImpactSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(DEFAULT_DESC_SORT_KEYS.has(key) ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (key: ImpactSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="h-3 w-3 text-slate-300 group-hover:text-slate-500" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-slate-900" />
    ) : (
      <ArrowDown className="h-3 w-3 text-slate-900" />
    );
  };

  // Clube filtrado em destaque para faixa rápida no mobile
  const filteredClubSim = useMemo(() => {
    if (!simulation || teamFilterId === null) return null;
    return simulation.teams.find((t) => t.id === teamFilterId) ?? null;
  }, [simulation, teamFilterId]);

  // Dados para o TeamDetailDrawer refletindo a distribuição de posições simulada
  const drawerPayload = useMemo<{
    team: LatestTeam | null;
    context: TeamDrawerSimulationContext | undefined;
  }>(() => {
    if (drawerTeamId === null || !simulation) {
      return { team: null, context: undefined };
    }
    const baseLatest = latestById.get(drawerTeamId);
    const simTeam = simulation.teams.find((t) => t.id === drawerTeamId);
    if (!baseLatest || !simTeam) {
      return { team: null, context: undefined };
    }

    const simulatedLatestTeam: LatestTeam = {
      ...baseLatest,
      projections: {
        projected_rank: simTeam.projectedRank,
        expected_points: simTeam.expectedPoints,
        points_p10: simTeam.pointsP10,
        points_p50: simTeam.pointsP50,
        points_p90: simTeam.pointsP90,
        prob_title: simTeam.probTitle,
        prob_g4: simTeam.probG4,
        prob_g6: simTeam.probG6,
        prob_z4: simTeam.probZ4,
        position_probs: simTeam.positionProbs,
      },
    };

    return {
      team: simulatedLatestTeam,
      context: {
        lockedMatchCount: simulation.lockedMatchCount,
        deltaExpectedPoints: simTeam.deltaExpectedPoints,
        deltaTitlePp: simTeam.deltaTitlePp,
        deltaG4Pp: simTeam.deltaG4Pp,
        deltaG6Pp: simTeam.deltaG6Pp,
        deltaZ4Pp: simTeam.deltaZ4Pp,
        basePositionProbs: simTeam.basePositionProbs,
      },
    };
  }, [drawerTeamId, simulation, latestById]);

  const showDeltas = (simulation?.lockedMatchCount ?? 0) > 0;
  const isDefaultProjectedSort = sortKey === 'projectedRank' && sortDir === 'asc';

  return (
    <div className="space-y-4">
      {/* Barra de status editorial no topo */}
      <section
        aria-label="Status do simulador"
        className="rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:px-5"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-serif text-lg font-bold text-slate-950">
                Simulador &ldquo;E se?&rdquo;
              </h2>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                Web Worker · CRN
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Trave <strong className="text-slate-700">1 / X / 2</strong> (amostragem condicional
              Dixon-Coles) ou digite um <strong className="text-slate-700">placar exato</strong>{' '}
              para recalcular {formatInteger(simulator.default_simulations)} cenários no navegador.
            </p>
          </div>

          {/* Contadores e botão Resetar cenário */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs tabular-nums ${
                lockStats.total > 0
                  ? 'border-amber-300/90 bg-amber-50/90 text-amber-950 font-semibold'
                  : 'border-slate-200 bg-slate-50/80 text-slate-600'
              }`}
              title={
                lockStats.total > 0
                  ? `${lockStats.outcomeCount} por resultado (1/X/2) · ${lockStats.exactCount} por placar exato`
                  : 'Nenhum jogo travado (cenário base)'
              }
            >
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                {lockStats.total} {lockStats.total === 1 ? 'jogo travado' : 'jogos travados'}
              </span>
            </div>

            <div
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 text-xs text-slate-600 tabular-nums"
              title="Tempo da última execução de 10.000 cenários no Web Worker"
            >
              {isSimulating || isInitializing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700 shrink-0" />
              ) : (
                <Cpu className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              )}
              <span className="font-semibold text-slate-900">
                {simulation ? `${formatDecimal(simulation.durationMs, 1)} ms` : '…'}
              </span>
              <span className="hidden sm:inline text-slate-400">
                ({formatInteger(simulation?.simulations ?? simulator.default_simulations)} cen.)
              </span>
            </div>

            <button
              type="button"
              onClick={handleResetScenario}
              disabled={lockStats.total === 0}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                lockStats.total > 0
                  ? 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800 cursor-pointer'
                  : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Resetar cenário
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {/* Alternância rápida de painéis no mobile (< lg) */}
      <div className="sticky top-[116px] z-20 space-y-2 lg:hidden">
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-sm backdrop-blur">
          <button
            type="button"
            onClick={() => setMobilePanel('games')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
              mobilePanel === 'games'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Jogos</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                mobilePanel === 'games'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {groupedMatches.totalFiltered}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobilePanel('impact')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
              mobilePanel === 'impact'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Table2 className="h-3.5 w-3.5" />
            <span>Impacto ao vivo</span>
            {lockStats.total > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                  mobilePanel === 'impact'
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'bg-amber-100 text-amber-900 font-bold'
                }`}
              >
                {lockStats.total}
              </span>
            )}
          </button>
        </div>

        {/* Faixa compacta do clube filtrado quando no painel de jogos mobile */}
        {mobilePanel === 'games' && filteredClubSim && (
          <button
            type="button"
            onClick={() => setDrawerTeamId(filteredClubSim.id)}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50/95 px-3 py-2 text-left text-xs shadow-xs cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <TeamCrest
                src={filteredClubSim.crest}
                name={filteredClubSim.shortName}
                tla={filteredClubSim.tla}
                size="xs"
              />
              <span className="truncate font-bold text-slate-900">
                {filteredClubSim.projectedRank}º {filteredClubSim.shortName}
              </span>
              <span className="tabular-nums text-[11px] font-semibold text-slate-600">
                {formatDecimal(filteredClubSim.expectedPoints, 1)} pts
              </span>
            </span>
            <span className="flex items-center gap-2 shrink-0 tabular-nums text-[11px]">
              <span className="text-amber-800 font-semibold">
                T {formatProbCell(filteredClubSim.probTitle)}
              </span>
              <span className="text-emerald-800 font-semibold">
                G4 {formatProbCell(filteredClubSim.probG4)}
              </span>
              <span className="text-rose-800 font-semibold">
                Z4 {formatProbCell(filteredClubSim.probZ4)}
              </span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            </span>
          </button>
        )}
      </div>

      {/* Layout em 2 painéis no desktop (5/12 Jogos + 7/12 Impacto ao Vivo) */}
      <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
        {/* PAINEL ESQUERDO: Jogos Restantes */}
        <section
          aria-label="Jogos restantes para simular"
          className={`lg:col-span-5 rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden ${
            mobilePanel === 'games' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Cabeçalho e barra de filtros */}
          <div className="space-y-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-serif text-base font-bold text-slate-950">Jogos restantes</h3>
              <span className="tabular-nums text-[11px] text-slate-500">
                {groupedMatches.totalFiltered} de {simulator.matches.length} partidas
              </span>
            </div>

            {/* Filtro por rodada com destaque visual para adiado pendente */}
            <div
              className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto editorial-scroll"
              role="group"
              aria-label="Filtrar por rodada"
            >
              <button
                type="button"
                onClick={() => setRoundFilter('all')}
                className={`rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  roundFilter === 'all'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                Todas
              </button>

              {roundMeta.postponedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setRoundFilter('postponed')}
                  title="Filtrar jogo adiado pendente"
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold tabular-nums transition-colors cursor-pointer ${
                    roundFilter === 'postponed'
                      ? 'border-amber-600 bg-amber-600 text-white'
                      : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      roundFilter === 'postponed' ? 'bg-white' : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    Adiado
                    {roundMeta.postponedMatchdays.length === 1
                      ? ` · R${roundMeta.postponedMatchdays[0]}`
                      : ` (${roundMeta.postponedCount})`}
                  </span>
                  {lockStats.postponedLocked > 0 && (
                    <span
                      className={`rounded px-1 text-[9px] font-bold ${
                        roundFilter === 'postponed'
                          ? 'bg-white/25 text-white'
                          : 'bg-amber-200/90 text-amber-950'
                      }`}
                    >
                      {lockStats.postponedLocked}
                    </span>
                  )}
                </button>
              )}

              {roundMeta.regularMatchdays.map((md) => {
                const isActive = roundFilter === md;
                const lockedInRound = lockStats.byMatchday.get(md) ?? 0;
                return (
                  <button
                    key={md}
                    type="button"
                    onClick={() => setRoundFilter(md)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold tabular-nums transition-colors cursor-pointer ${
                      isActive
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                    }`}
                  >
                    <span>R{md}</span>
                    {lockedInRound > 0 && (
                      <span
                        className={`rounded-full px-1 text-[9px] font-bold ${
                          isActive
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {lockedInRound}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Filtro por clube específico + filtro rápido "Apenas travados" */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[165px]">
                <label htmlFor="sim-club-filter" className="sr-only">
                  Filtrar jogos por clube
                </label>
                <select
                  id="sim-club-filter"
                  value={teamFilterId ?? ''}
                  onChange={(e) =>
                    handleTeamFilterChange(e.target.value ? Number(e.target.value) : null)
                  }
                  className={`w-full rounded-lg border py-1.5 pl-2.5 pr-7 text-xs font-medium transition-colors focus:border-slate-900 focus:outline-none ${
                    teamFilterId !== null
                      ? 'border-sky-400 bg-sky-50/70 text-sky-950 font-semibold'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <option value="">Todos os clubes (20)</option>
                  {clubFilterOptions.map((club) => {
                    const currentRank = latestById.get(club.id)?.current.rank;
                    return (
                      <option key={club.id} value={club.id}>
                        {club.short_name}
                        {currentRank ? ` (${currentRank}º)` : ''}
                      </option>
                    );
                  })}
                </select>
                {teamFilterId !== null && (
                  <button
                    type="button"
                    onClick={() => setTeamFilterId(null)}
                    aria-label="Limpar filtro de clube"
                    title="Mostrar todos os clubes"
                    className="absolute right-6 top-1/2 -translate-y-1/2 rounded p-0.5 text-sky-700 hover:bg-sky-200/70 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                aria-pressed={onlyLocked}
                onClick={() => setOnlyLocked((prev) => !prev)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  onlyLocked
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                <Filter className="h-3.5 w-3.5" />
                <span>Apenas travados</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                    onlyLocked
                      ? 'bg-white/20 text-white'
                      : lockStats.total > 0
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {lockStats.total}
                </span>
              </button>
            </div>
          </div>

          {/* Lista rolável de partidas agrupadas por rodada */}
          <div className="divide-y divide-slate-100 lg:max-h-[780px] lg:overflow-y-auto editorial-scroll">
            {groupedMatches.groups.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <CalendarClock className="mx-auto h-7 w-7 text-slate-300" />
                <p className="mt-2.5 text-sm font-semibold text-slate-700">
                  {simulator.matches.length === 0
                    ? 'Temporada encerrada — não há jogos restantes'
                    : 'Nenhuma partida corresponde aos filtros ativos'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {simulator.matches.length === 0
                    ? 'Todas as 380 partidas desta temporada já foram concluídas.'
                    : onlyLocked && lockStats.total === 0
                      ? 'Trave pelo menos um jogo clicando em 1, X, 2 ou digitando um placar exato.'
                      : 'Ajuste a rodada, o clube ou desative o filtro de travados.'}
                </p>
                {simulator.matches.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setRoundFilter('all');
                      setTeamFilterId(null);
                      setOnlyLocked(false);
                    }}
                    className="mt-3.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Limpar filtros
                  </button>
                )}
              </div>
            ) : (
              groupedMatches.groups.map((group) => (
                <div key={group.key} className="p-3 sm:p-3.5">
                  <div
                    className={`mb-2.5 flex items-center justify-between rounded-md px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] ${
                      group.isPostponed
                        ? 'border border-amber-200/90 bg-amber-50/90 text-amber-900'
                        : 'bg-slate-100/80 text-slate-600'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {group.isPostponed && (
                        <span className="h-2 w-2 rounded-full bg-amber-500" />
                      )}
                      {group.label}
                    </span>
                    <span className="tabular-nums font-medium opacity-75">
                      {group.matches.length} {group.matches.length === 1 ? 'jogo' : 'jogos'}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {group.matches.map((match) => {
                      const homeTeam = simulator.teams[match.home_idx];
                      const awayTeam = simulator.teams[match.away_idx];
                      if (!homeTeam || !awayTeam) return null;
                      return (
                        <MatchSimulatorCard
                          key={match.id}
                          match={match}
                          homeTeam={homeTeam}
                          awayTeam={awayTeam}
                          lock={locks[match.id]}
                          highlightedTeamId={teamFilterId}
                          onToggleOutcome={handleToggleOutcome}
                          onSetExactScore={handleSetExactScore}
                          onClearLock={handleClearLock}
                        />
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* PAINEL DIREITO: Impacto ao Vivo */}
        <section
          aria-label="Tabela de impacto ao vivo"
          className={`lg:col-span-7 lg:sticky lg:top-[132px] rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden ${
            mobilePanel === 'impact' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex flex-col gap-2 border-b border-slate-200 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-serif text-base font-bold text-slate-950">
                  Impacto ao vivo na classificação
                </h3>
                {isSimulating && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-600" />
                    Atualizando
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                {showDeltas
                  ? 'Probabilidades atualizadas e deltas em pp frente ao cenário base. Clique no clube para detalhes.'
                  : 'Cenário base (0 travas). Trave jogos à esquerda ou clique em um clube para ver a distribuição 1º–20º.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-[10px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-1.5 rounded-sm bg-amber-500" />
                Título
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-1.5 rounded-sm bg-emerald-600" />
                G4
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-1.5 rounded-sm bg-sky-600" />
                G6
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-1.5 rounded-sm bg-rose-600" />
                Z4
              </span>
            </div>
          </div>

          {!simulation ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 10 }, (_, idx) => (
                <div key={idx} className="h-8 animate-pulse rounded bg-slate-100" />
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto editorial-scroll">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/90 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                    <th className="sticky left-0 z-20 w-11 min-w-[44px] bg-slate-50/95 py-2.5 pl-3 pr-1">
                      <button
                        type="button"
                        onClick={() => handleSortImpact('projectedRank')}
                        className="group inline-flex items-center gap-0.5 hover:text-slate-900 cursor-pointer"
                        title="Ordenar por posição projetada"
                      >
                        <span>Pos</span>
                        {renderSortIcon('projectedRank')}
                      </button>
                    </th>
                    <th className="sticky left-[44px] z-20 min-w-[144px] bg-slate-50/95 py-2.5 pl-1.5 pr-2.5 shadow-[1px_0_0_rgba(226,232,240,0.85)]">
                      <button
                        type="button"
                        onClick={() => handleSortImpact('shortName')}
                        className="group inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Clube</span>
                        {renderSortIcon('shortName')}
                      </button>
                    </th>
                    <th className="py-2.5 px-2 text-right border-r border-slate-200/70 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSortImpact('expectedPoints')}
                        className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                        title="Pontos esperados ao final da 38ª rodada"
                      >
                        <span>Pts Esp.</span>
                        {renderSortIcon('expectedPoints')}
                      </button>
                    </th>
                    <th className="py-2.5 px-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSortImpact('probTitle')}
                        className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Título</span>
                        {renderSortIcon('probTitle')}
                      </button>
                    </th>
                    <th className="py-2.5 px-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSortImpact('probG4')}
                        className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>G4</span>
                        {renderSortIcon('probG4')}
                      </button>
                    </th>
                    <th className="py-2.5 px-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSortImpact('probG6')}
                        className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>G6</span>
                        {renderSortIcon('probG6')}
                      </button>
                    </th>
                    <th className="py-2.5 pl-2 pr-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSortImpact('probZ4')}
                        className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Z4</span>
                        {renderSortIcon('probZ4')}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedSimulatedTeams.map((team, rowIndex) => {
                    const zone = getPositionZone(team.projectedRank);
                    const zoneAccent =
                      zone === 'title'
                        ? 'bg-amber-500'
                        : zone === 'g4'
                          ? 'bg-emerald-600'
                          : zone === 'g6'
                            ? 'bg-sky-600'
                            : zone === 'z4'
                              ? 'bg-rose-600'
                              : 'bg-transparent';

                    const showZoneDivider =
                      isDefaultProjectedSort &&
                      (rowIndex === 3 || rowIndex === 5 || rowIndex === 15);
                    const isFilteredClub = teamFilterId === team.id;
                    const rankDelta = team.baseProjectedRank - team.projectedRank;
                    const latestMeta = latestById.get(team.id);
                    const showPtsDelta = showDeltas && Math.abs(team.deltaExpectedPoints) >= 0.05;

                    const stickyBgClass = isFilteredClub
                      ? 'bg-sky-50/95 group-hover:bg-sky-100/80'
                      : 'bg-white group-hover:bg-slate-50/95';

                    return (
                      <tr
                        key={team.id}
                        tabIndex={0}
                        onClick={() => setDrawerTeamId(team.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setDrawerTeamId(team.id);
                          }
                        }}
                        className={`group cursor-pointer transition-colors focus:outline-none ${
                          isFilteredClub
                            ? 'bg-sky-50/75 hover:bg-sky-100/60 ring-1 ring-inset ring-sky-300/70'
                            : 'bg-white hover:bg-slate-50/90 focus:bg-slate-50'
                        } ${showZoneDivider ? 'border-b-2 border-b-slate-300/80' : ''}`}
                      >
                        {/* Posição projetada + filete de zona + deslocamento */}
                        <td
                          className={`sticky left-0 z-10 w-11 min-w-[44px] py-2 pl-3 pr-1 tabular-nums ${stickyBgClass}`}
                        >
                          <div className="relative flex items-center gap-1">
                            <span
                              aria-hidden="true"
                              className={`absolute -left-3 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r ${zoneAccent}`}
                            />
                            <span className="font-semibold text-slate-700">
                              {team.projectedRank}
                            </span>
                            {showDeltas && rankDelta !== 0 && (
                              <span
                                title={`Variação de posição projetada: ${
                                  rankDelta > 0
                                    ? `subiu ${rankDelta}`
                                    : `caiu ${Math.abs(rankDelta)}`
                                }`}
                                className={`text-[9px] font-bold leading-none ${
                                  rankDelta > 0 ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {rankDelta > 0 ? `▲${rankDelta}` : `▼${Math.abs(rankDelta)}`}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Clube */}
                        <td
                          className={`sticky left-[44px] z-10 py-2 pl-1.5 pr-2.5 shadow-[1px_0_0_rgba(226,232,240,0.65)] ${stickyBgClass}`}
                        >
                          <div className="flex items-center justify-between gap-1.5 min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <TeamCrest
                                src={team.crest}
                                name={latestMeta?.name ?? team.shortName}
                                tla={team.tla}
                                size="xs"
                              />
                              <span
                                className={`truncate ${
                                  isFilteredClub
                                    ? 'font-bold text-sky-950'
                                    : 'font-semibold text-slate-900 group-hover:text-slate-950'
                                }`}
                              >
                                {team.shortName}
                              </span>
                              {latestMeta?.is_promoted && (
                                <span
                                  title="Clube recém-promovido da Série B"
                                  className="hidden sm:inline-block shrink-0 rounded bg-indigo-50 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-indigo-700 ring-1 ring-indigo-200/80"
                                >
                                  Subiu
                                </span>
                              )}
                            </div>
                            <ChevronRight className="h-3 w-3 shrink-0 text-slate-300 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:text-slate-500 group-hover:opacity-100" />
                          </div>
                        </td>

                        {/* Pontos Esperados + Delta */}
                        <td
                          className="py-2 px-2 text-right tabular-nums border-r border-slate-100 whitespace-nowrap"
                          title={`Base: ${formatDecimal(team.baseExpectedPoints, 2)} pts · Faixa P10–P90: ${formatDecimal(team.pointsP10, 0)} a ${formatDecimal(team.pointsP90, 0)} pts`}
                        >
                          <div className="inline-flex flex-col items-end xl:flex-row xl:items-baseline xl:gap-1">
                            <span className="font-bold text-slate-900">
                              {formatDecimal(team.expectedPoints, 1)}
                            </span>
                            {showPtsDelta && (
                              <span
                                className={`text-[10px] font-semibold leading-tight ${
                                  team.deltaExpectedPoints > 0
                                    ? 'text-emerald-700'
                                    : 'text-rose-700'
                                }`}
                              >
                                {formatSignedDecimal(team.deltaExpectedPoints, 1)}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Título % + delta pp */}
                        <td
                          className="py-2 px-2 text-right tabular-nums whitespace-nowrap"
                          style={getHeatmapCellStyle('title', team.probTitle)}
                        >
                          <div className="inline-flex flex-col items-end xl:flex-row xl:items-baseline xl:gap-1">
                            <span>{formatProbCell(team.probTitle)}</span>
                            <ProbDeltaBadge deltaPp={team.deltaTitlePp} show={showDeltas} />
                          </div>
                        </td>

                        {/* G4 % + delta pp */}
                        <td
                          className="py-2 px-2 text-right tabular-nums whitespace-nowrap"
                          style={getHeatmapCellStyle('g4', team.probG4)}
                        >
                          <div className="inline-flex flex-col items-end xl:flex-row xl:items-baseline xl:gap-1">
                            <span>{formatProbCell(team.probG4)}</span>
                            <ProbDeltaBadge deltaPp={team.deltaG4Pp} show={showDeltas} />
                          </div>
                        </td>

                        {/* G6 % + delta pp */}
                        <td
                          className="py-2 px-2 text-right tabular-nums whitespace-nowrap"
                          style={getHeatmapCellStyle('g6', team.probG6)}
                        >
                          <div className="inline-flex flex-col items-end xl:flex-row xl:items-baseline xl:gap-1">
                            <span>{formatProbCell(team.probG6)}</span>
                            <ProbDeltaBadge deltaPp={team.deltaG6Pp} show={showDeltas} />
                          </div>
                        </td>

                        {/* Z4 % + delta pp (verde quando cai o risco) */}
                        <td
                          className="py-2 pl-2 pr-3 text-right tabular-nums whitespace-nowrap"
                          style={getHeatmapCellStyle('z4', team.probZ4)}
                        >
                          <div className="inline-flex flex-col items-end xl:flex-row xl:items-baseline xl:gap-1">
                            <span>{formatProbCell(team.probZ4)}</span>
                            <ProbDeltaBadge
                              deltaPp={team.deltaZ4Pp}
                              invertSentiment
                              show={showDeltas}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Rodapé explicativo */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-500">
            <span>
              Deltas em <strong className="text-slate-700">pp</strong> vs. base (0 travas) ·
              variações &lt; 0,1 pp em neutro · em <strong className="text-rose-700">Z4</strong>,
              verde indica redução de risco.
            </span>
            <span className="tabular-nums text-slate-400">Critérios CBF: P → V → SG → GP</span>
          </div>
        </section>
      </div>

      {/* Drawer de detalhes do clube com distribuição de posições do cenário simulado */}
      <TeamDetailDrawer
        team={drawerPayload.team}
        allTeams={latest.teams}
        maxRatingAbs={maxRatingAbs}
        onClose={() => setDrawerTeamId(null)}
        simulationContext={drawerPayload.context}
      />
    </div>
  );
}
