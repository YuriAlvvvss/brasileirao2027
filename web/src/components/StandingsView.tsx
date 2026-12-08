import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  Flame,
  ShieldAlert,
  Trophy,
  CalendarDays,
} from 'lucide-react';
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import type { LatestPayload, LatestTeam } from '../types/contracts';
import {
  ZONE_BAR_COLORS,
  formatDecimal,
  formatMatchKickoffBR,
  formatPercent,
  formatProbCell,
  formatSignedDecimal,
  formatSignedInt,
  getHeatmapCellStyle,
  getPositionZone,
} from '../lib/format';
import { TeamCrest } from './TeamCrest';
import { RatingBar } from './RatingBar';
import { TeamDetailDrawer } from './TeamDetailDrawer';

interface StandingsViewProps {
  latest: LatestPayload;
}

type SortKey =
  | 'rank'
  | 'name'
  | 'played'
  | 'points'
  | 'wins'
  | 'gd'
  | 'attack'
  | 'defense'
  | 'expected_points'
  | 'prob_title'
  | 'prob_g4'
  | 'prob_g6'
  | 'prob_z4'
  | 'next_match';

type SortDirection = 'asc' | 'desc';

const DEFAULT_DESC_KEYS = new Set<SortKey>([
  'played',
  'points',
  'wins',
  'gd',
  'attack',
  'defense',
  'expected_points',
  'prob_title',
  'prob_g4',
  'prob_g6',
  'prob_z4',
  'next_match',
]);

function getSortValue(team: LatestTeam, key: SortKey): number | string {
  switch (key) {
    case 'rank':
      return team.current.rank;
    case 'name':
      return team.short_name;
    case 'played':
      return team.current.played;
    case 'points':
      return team.current.points;
    case 'wins':
      return team.current.wins;
    case 'gd':
      return team.current.gd;
    case 'attack':
      return team.ratings.attack;
    case 'defense':
      return team.ratings.defense;
    case 'expected_points':
      return team.projections.expected_points;
    case 'prob_title':
      return team.projections.prob_title;
    case 'prob_g4':
      return team.projections.prob_g4;
    case 'prob_g6':
      return team.projections.prob_g6;
    case 'prob_z4':
      return team.projections.prob_z4;
    case 'next_match':
      return team.next_match ? team.next_match.p_win : -1;
  }
}

export function StandingsView({ latest }: StandingsViewProps) {
  const isPreseason = latest.completed_matches === 0;
  const [sortKey, setSortKey] = useState<SortKey>(() =>
    latest.completed_matches === 0 ? 'expected_points' : 'rank',
  );
  const [sortDir, setSortDir] = useState<SortDirection>(() =>
    latest.completed_matches === 0 ? 'desc' : 'asc',
  );
  const [selectedTeamId, setSelectedTeamId] = useState<number | null>(null);

  const selectedTeam = useMemo(
    () => latest.teams.find((t) => t.id === selectedTeamId) ?? null,
    [latest.teams, selectedTeamId],
  );

  const maxRatingAbs = useMemo(() => {
    let maxVal = 0.25;
    for (const t of latest.teams) {
      maxVal = Math.max(maxVal, Math.abs(t.ratings.attack), Math.abs(t.ratings.defense));
    }
    return maxVal;
  }, [latest.teams]);

  const maxPlayed = useMemo(
    () => Math.max(...latest.teams.map((t) => t.current.played)),
    [latest.teams],
  );

  const sortedTeams = useMemo(() => {
    const copy = [...latest.teams];
    copy.sort((a, b) => {
      const va = getSortValue(a, sortKey);
      const vb = getSortValue(b, sortKey);
      let cmp = 0;
      if (typeof va === 'string' && typeof vb === 'string') {
        cmp = va.localeCompare(vb, 'pt-BR');
      } else {
        cmp = (va as number) - (vb as number);
      }
      if (cmp === 0) {
        cmp = isPreseason
          ? a.projections.projected_rank - b.projections.projected_rank
          : a.current.rank - b.current.rank;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [latest.teams, sortKey, sortDir, isPreseason]);

  // Destaques editoriais no topo (derivados dinamicamente dos dados)
  const highlights = useMemo(() => {
    const byTitle = [...latest.teams].sort(
      (a, b) => b.projections.prob_title - a.projections.prob_title,
    );
    const titleLeader = byTitle[0]!;
    const titleRunnerUp = byTitle[1]!;

    // Briga mais aberta pelo G4: clubes com chance real mas não garantida (entre 5% e 98%)
    const g4Bubble = [...latest.teams]
      .filter((t) => t.projections.prob_g4 >= 0.05 && t.projections.prob_g4 < 0.98)
      .sort((a, b) => b.projections.prob_g4 - a.projections.prob_g4);

    // Briga mais aberta contra o Z4: clubes com risco real mas não virtualmente rebaixados (entre 5% e 95%)
    const z4Bubble = [...latest.teams]
      .filter((t) => t.projections.prob_z4 >= 0.05 && t.projections.prob_z4 < 0.95)
      .sort((a, b) => b.projections.prob_z4 - a.projections.prob_z4);

    const totalMatches = latest.completed_matches + latest.remaining_matches;
    const progressPct = totalMatches > 0 ? latest.completed_matches / totalMatches : 0;

    return {
      titleLeader,
      titleRunnerUp,
      g4Bubble: g4Bubble.slice(0, 3),
      z4Bubble: z4Bubble.slice(0, 3),
      totalMatches,
      progressPct,
    };
  }, [latest]);

  const scatterData = useMemo(
    () =>
      latest.teams.map((t) => ({
        id: t.id,
        short_name: t.short_name,
        tla: t.tla,
        attack: t.ratings.attack,
        defense: t.ratings.defense,
        overall: t.ratings.overall,
        rank: t.current.rank,
        projected_rank: t.projections.projected_rank,
        expected_points: t.projections.expected_points,
        zoneColor: ZONE_BAR_COLORS[getPositionZone(t.projections.projected_rank)],
      })),
    [latest.teams],
  );

  const scatterDomain = useMemo(() => {
    const pad = Math.ceil((maxRatingAbs + 0.08) * 10) / 10;
    return [-pad, pad] as [number, number];
  }, [maxRatingAbs]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(DEFAULT_DESC_KEYS.has(key) ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="h-3 w-3 text-slate-300 group-hover:text-slate-500" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-slate-900" />
    ) : (
      <ArrowDown className="h-3 w-3 text-slate-900" />
    );
  };

  const isDefaultRankSort = isPreseason
    ? sortKey === 'expected_points' && sortDir === 'desc'
    : sortKey === 'rank' && sortDir === 'asc';

  return (
    <div className="space-y-6">
      {/* Cards de destaque no topo */}
      <section aria-label="Destaques da rodada" className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {/* Card 1: Favorito ao título */}
        <article
          onClick={() => setSelectedTeamId(highlights.titleLeader.id)}
          className="group cursor-pointer rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:border-amber-300"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.1em] text-amber-800">
            <span className="inline-flex items-center gap-1.5">
              <Trophy className="h-3.5 w-3.5 text-amber-600" />
              Favorito ao título
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-amber-700" />
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <TeamCrest
                src={highlights.titleLeader.crest}
                name={highlights.titleLeader.name}
                tla={highlights.titleLeader.tla}
                size="md"
              />
              <div className="min-w-0">
                <div className="truncate text-base font-bold text-slate-950">
                  {highlights.titleLeader.short_name}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {formatDecimal(highlights.titleLeader.projections.expected_points, 1)} pts esp.
                </div>
              </div>
            </div>
            <div className="tabular-nums text-2xl font-extrabold tracking-tight text-amber-700">
              {formatPercent(highlights.titleLeader.projections.prob_title, 1)}
            </div>
          </div>
          <div className="mt-2.5 border-t border-slate-100 pt-2 text-[11px] text-slate-500 tabular-nums">
            Vice na corrida:{' '}
            <strong className="text-slate-700">{highlights.titleRunnerUp.short_name}</strong> (
            {formatPercent(highlights.titleRunnerUp.projections.prob_title, 1)})
          </div>
        </article>

        {/* Card 2: Disputa mais aberta no G4 */}
        <article className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-emerald-800">
            <Flame className="h-3.5 w-3.5 text-emerald-600" />
            Disputa aberta no G4
          </div>
          <div className="mt-2.5 space-y-1.5">
            {highlights.g4Bubble.length > 0 ? (
              highlights.g4Bubble.map((team) => (
                <button
                  key={team.id}
                  type="button"
                  onClick={() => setSelectedTeamId(team.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-emerald-50/70 cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <TeamCrest src={team.crest} name={team.name} tla={team.tla} size="xs" />
                    <span className="truncate text-xs font-medium text-slate-800">
                      {team.short_name}
                    </span>
                  </span>
                  <span className="tabular-nums text-xs font-bold text-emerald-800">
                    {formatPercent(team.projections.prob_g4, 1)}
                  </span>
                </button>
              ))
            ) : (
              <p className="text-xs text-slate-500">Vagas no G4 já definidas nas simulações.</p>
            )}
          </div>
        </article>

        {/* Card 3: Luta aberta contra o Z4 */}
        <article className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-rose-800">
            <ShieldAlert className="h-3.5 w-3.5 text-rose-600" />
            Luta contra o Z4
          </div>
          <div className="mt-2.5 space-y-1.5">
            {highlights.z4Bubble.length > 0 ? (
              highlights.z4Bubble.map((team) => (
                <button
                  key={team.id}
                  type="button"
                  onClick={() => setSelectedTeamId(team.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-rose-50/70 cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <TeamCrest src={team.crest} name={team.name} tla={team.tla} size="xs" />
                    <span className="truncate text-xs font-medium text-slate-800">
                      {team.short_name}
                    </span>
                  </span>
                  <span className="tabular-nums text-xs font-bold text-rose-700">
                    {formatPercent(team.projections.prob_z4, 1)}
                  </span>
                </button>
              ))
            ) : (
              <p className="text-xs text-slate-500">Zona de rebaixamento já definida.</p>
            )}
          </div>
        </article>

        {/* Card 4: Progresso do campeonato */}
        <article className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-600">
            <CalendarDays className="h-3.5 w-3.5 text-slate-500" />
            Progresso da temporada
          </div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2 tabular-nums">
            <div>
              <span className="text-2xl font-extrabold text-slate-950">
                {latest.completed_matches}
              </span>
              <span className="ml-1 text-xs font-medium text-slate-500">
                / {highlights.totalMatches} jogos
              </span>
            </div>
            <span className="text-sm font-bold text-slate-700">
              {formatPercent(highlights.progressPct, 1)}
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-slate-900"
              style={{ width: `${(highlights.progressPct * 100).toFixed(1)}%` }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
            <span>
              <strong className="text-slate-700">{latest.remaining_matches}</strong> restantes
            </span>
            {latest.postponed_pending_count > 0 && (
              <span className="text-amber-700 font-medium">
                {latest.postponed_pending_count} adiado
              </span>
            )}
          </div>
        </article>
      </section>

      {/* Tabela principal de Classificação e Projeções */}
      <section aria-label="Tabela de classificação e projeções" className="rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="flex flex-col gap-2 border-b border-slate-200 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <h2 className="font-serif text-lg font-bold text-slate-950">
              {isPreseason
                ? 'Projeção de pré-temporada & probabilidades finais'
                : 'Classificação atual & probabilidades finais'}
            </h2>
            <p className="text-xs text-slate-500">
              {isPreseason
                ? '0 jogos disputados — clubes ordenados por pontos esperados. Clique em qualquer coluna para ordenar ou em um clube para ver a distribuição 1º–20º.'
                : 'Clique em qualquer coluna para ordenar ou em um clube para ver a distribuição completa do 1º ao 20º lugar.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-1.5 rounded-sm bg-amber-500" />
              Título
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-1.5 rounded-sm bg-emerald-600" />
              G4
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-1.5 rounded-sm bg-sky-600" />
              G6
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-1.5 rounded-sm bg-rose-600" />
              Z4
            </span>
          </div>
        </div>

        <div className="overflow-x-auto editorial-scroll">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                <th className="sticky left-0 z-20 w-10 min-w-[40px] max-w-[40px] bg-slate-50/95 py-2.5 pl-3 pr-1.5">
                  <button
                    type="button"
                    onClick={() => handleSort('rank')}
                    className="group inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    title="Ordenar por posição atual"
                  >
                    <span>Pos</span>
                    {renderSortIcon('rank')}
                  </button>
                </th>
                <th className="sticky left-[40px] z-20 bg-slate-50/95 py-2.5 pl-2 pr-3 min-w-[165px] shadow-[1px_0_0_rgba(226,232,240,0.85)]">
                  <button
                    type="button"
                    onClick={() => handleSort('name')}
                    className="group inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                  >
                    <span>Clube</span>
                    {renderSortIcon('name')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('played')}
                    className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                    title="Jogos disputados"
                  >
                    <span>J</span>
                    {renderSortIcon('played')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('points')}
                    className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                    title="Pontos atuais"
                  >
                    <span>Pts</span>
                    {renderSortIcon('points')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('wins')}
                    className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                    title="Vitórias"
                  >
                    <span>V</span>
                    {renderSortIcon('wins')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right border-r border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => handleSort('gd')}
                    className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                    title="Saldo de gols"
                  >
                    <span>SG</span>
                    {renderSortIcon('gd')}
                  </button>
                </th>
                <th className="py-2.5 px-2.5 text-center">
                  <button
                    type="button"
                    onClick={() => handleSort('attack')}
                    className="group inline-flex items-center justify-center gap-1 hover:text-slate-900 cursor-pointer"
                    title="Força ofensiva Dixon-Coles (acima de 0 = acima da média)"
                  >
                    <span>Ataque</span>
                    {renderSortIcon('attack')}
                  </button>
                </th>
                <th className="py-2.5 px-2.5 text-center border-r border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => handleSort('defense')}
                    className="group inline-flex items-center justify-center gap-1 hover:text-slate-900 cursor-pointer"
                    title="Solidez defensiva Dixon-Coles (acima de 0 = sofre menos gols)"
                  >
                    <span>Defesa</span>
                    {renderSortIcon('defense')}
                  </button>
                </th>
                <th className="py-2.5 px-2.5 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('expected_points')}
                    className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                    title="Pontos esperados ao fim da 38ª rodada"
                  >
                    <span>Pts Esp.</span>
                    {renderSortIcon('expected_points')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right w-[74px]">
                  <button
                    type="button"
                    onClick={() => handleSort('prob_title')}
                    className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                  >
                    <span>Título</span>
                    {renderSortIcon('prob_title')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right w-[72px]">
                  <button
                    type="button"
                    onClick={() => handleSort('prob_g4')}
                    className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                  >
                    <span>G4</span>
                    {renderSortIcon('prob_g4')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right w-[72px]">
                  <button
                    type="button"
                    onClick={() => handleSort('prob_g6')}
                    className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                  >
                    <span>G6</span>
                    {renderSortIcon('prob_g6')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right w-[72px] border-r border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => handleSort('prob_z4')}
                    className="group inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer"
                  >
                    <span>Z4</span>
                    {renderSortIcon('prob_z4')}
                  </button>
                </th>
                <th className="py-2.5 pl-3 pr-4 text-left min-w-[148px]">
                  <button
                    type="button"
                    onClick={() => handleSort('next_match')}
                    className="group inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    title="Ordenar pela probabilidade de vitória no próximo jogo"
                  >
                    <span>Próximo jogo</span>
                    {renderSortIcon('next_match')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedTeams.map((team, rowIndex) => {
                const displayRank = isPreseason ? team.projections.projected_rank : team.current.rank;
                const zone = getPositionZone(displayRank);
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

                // Divisórias de zona visíveis na ordenação padrão por classificação atual
                const showZoneDivider =
                  isDefaultRankSort && (rowIndex === 3 || rowIndex === 5 || rowIndex === 15);
                const hasPendingGame = team.current.played < maxPlayed;

                return (
                  <tr
                    key={team.id}
                    tabIndex={0}
                    onClick={() => setSelectedTeamId(team.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelectedTeamId(team.id);
                      }
                    }}
                    className={`group cursor-pointer bg-white transition-colors hover:bg-slate-50/90 focus:bg-slate-50 focus:outline-none ${
                      showZoneDivider ? 'border-b-2 border-b-slate-300/80' : ''
                    }`}
                  >
                    {/* Posição atual + filete lateral de zona */}
                    <td className="sticky left-0 z-10 w-10 min-w-[40px] max-w-[40px] bg-white py-2.5 pl-3 pr-1.5 tabular-nums font-semibold text-slate-600 group-hover:bg-slate-50/95">
                      <div className="relative flex items-center">
                        <span
                          aria-hidden="true"
                          className={`absolute -left-3 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r ${zoneAccent}`}
                        />
                        <span
                          title={
                            isPreseason
                              ? 'Posição projetada na pré-temporada (0 jogos disputados)'
                              : undefined
                          }
                        >
                          {displayRank}
                        </span>
                      </div>
                    </td>

                    {/* Clube */}
                    <td className="sticky left-[40px] z-10 bg-white py-2.5 pl-2 pr-3 shadow-[1px_0_0_rgba(226,232,240,0.65)] group-hover:bg-slate-50/95">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TeamCrest
                          src={team.crest}
                          name={team.name}
                          tla={team.tla}
                          size="sm"
                        />
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate font-semibold text-slate-900 group-hover:text-slate-950">
                            {team.short_name}
                          </span>
                          {team.is_promoted && (
                            <span
                              title="Clube recém-promovido da Série B (prior empírico aplicado)"
                              className="shrink-0 rounded bg-indigo-50 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-indigo-700 ring-1 ring-indigo-200/80"
                            >
                              Subiu
                            </span>
                          )}
                        </div>
                      </div>
                    </td>

                    {/* J */}
                    <td className="py-2.5 px-2 text-right tabular-nums text-slate-600">
                      <span>{team.current.played}</span>
                      {hasPendingGame && (
                        <span
                          title={`${maxPlayed - team.current.played} jogo adiado pendente`}
                          className="ml-0.5 font-bold text-amber-600"
                        >
                          *
                        </span>
                      )}
                    </td>

                    {/* Pts */}
                    <td className="py-2.5 px-2 text-right tabular-nums font-bold text-slate-950">
                      {team.current.points}
                    </td>

                    {/* V */}
                    <td className="py-2.5 px-2 text-right tabular-nums text-slate-600">
                      {team.current.wins}
                    </td>

                    {/* SG */}
                    <td
                      className={`py-2.5 px-2 text-right tabular-nums border-r border-slate-100 ${
                        team.current.gd > 0
                          ? 'text-emerald-700 font-medium'
                          : team.current.gd < 0
                            ? 'text-rose-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {formatSignedInt(team.current.gd)}
                    </td>

                    {/* Força de Ataque */}
                    <td className="py-2.5 px-2.5 text-center">
                      <RatingBar
                        value={team.ratings.attack}
                        maxAbs={maxRatingAbs}
                        variant="attack"
                        compact
                      />
                    </td>

                    {/* Força de Defesa */}
                    <td className="py-2.5 px-2.5 text-center border-r border-slate-100">
                      <RatingBar
                        value={team.ratings.defense}
                        maxAbs={maxRatingAbs}
                        variant="defense"
                        compact
                      />
                    </td>

                    {/* Pontos Esperados */}
                    <td
                      className="py-2.5 px-2.5 text-right tabular-nums"
                      title={`Faixa P10–P90: ${formatDecimal(team.projections.points_p10, 0)} a ${formatDecimal(team.projections.points_p90, 0)} pts`}
                    >
                      <span className="font-bold text-slate-900">
                        {formatDecimal(team.projections.expected_points, 1)}
                      </span>
                    </td>

                    {/* Heatmap Título % */}
                    <td
                      className="py-2.5 px-2 text-right tabular-nums"
                      style={getHeatmapCellStyle('title', team.projections.prob_title)}
                    >
                      {formatProbCell(team.projections.prob_title)}
                    </td>

                    {/* Heatmap G4 % */}
                    <td
                      className="py-2.5 px-2 text-right tabular-nums"
                      style={getHeatmapCellStyle('g4', team.projections.prob_g4)}
                    >
                      {formatProbCell(team.projections.prob_g4)}
                    </td>

                    {/* Heatmap G6 % */}
                    <td
                      className="py-2.5 px-2 text-right tabular-nums"
                      style={getHeatmapCellStyle('g6', team.projections.prob_g6)}
                    >
                      {formatProbCell(team.projections.prob_g6)}
                    </td>

                    {/* Heatmap Z4 % */}
                    <td
                      className="py-2.5 px-2 text-right tabular-nums border-r border-slate-100"
                      style={getHeatmapCellStyle('z4', team.projections.prob_z4)}
                    >
                      {formatProbCell(team.projections.prob_z4)}
                    </td>

                    {/* Próximo Jogo */}
                    <td className="py-2.5 pl-3 pr-4">
                      {team.next_match ? (
                        <div
                          className="flex items-center justify-between gap-2"
                          title={`R${team.next_match.matchday} (${formatMatchKickoffBR(team.next_match.utc_date)}) · V ${formatPercent(team.next_match.p_win, 1)} / E ${formatPercent(team.next_match.p_draw, 1)} / D ${formatPercent(team.next_match.p_loss, 1)}`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1 text-[11px] font-medium text-slate-800">
                              <span
                                className={`inline-block rounded px-1 text-[9px] font-bold uppercase ${
                                  team.next_match.is_home
                                    ? 'bg-emerald-50 text-emerald-800'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {team.next_match.is_home ? 'C' : 'F'}
                              </span>
                              <span className="truncate">{team.next_match.opponent_short_name}</span>
                            </div>
                            <div className="mt-1 flex h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="bg-emerald-600"
                                style={{ width: `${(team.next_match.p_win * 100).toFixed(1)}%` }}
                              />
                              <div
                                className="bg-slate-300"
                                style={{ width: `${(team.next_match.p_draw * 100).toFixed(1)}%` }}
                              />
                              <div
                                className="bg-rose-400"
                                style={{ width: `${(team.next_match.p_loss * 100).toFixed(1)}%` }}
                              />
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="tabular-nums text-[11px] font-semibold text-slate-700">
                              {formatPercent(team.next_match.p_win, 0)}
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-600" />
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Notas de rodapé da tabela */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-500 sm:px-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              <strong className="text-amber-700">*</strong> Clube com jogo adiado pendente
            </span>
            <span>
              <strong>C / F</strong>: Mandante / Visitante no próximo jogo (% exibida = chance de vitória)
            </span>
            <span>
              <strong>Subiu</strong>: Recém-promovido com prior empírico da Série B
            </span>
          </div>
          <span className="tabular-nums">
            Mando de campo: +{formatDecimal(latest.model_params.home_advantage, 2)} · Meia-vida:{' '}
            {formatDecimal(latest.model_params.half_life_days, 0)} dias
          </span>
        </div>
      </section>

      {/* Mapa de Força: Dispersão Ataque x Defesa */}
      <section
        aria-label="Mapa de força Ataque por Defesa"
        className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <div>
            <h2 className="font-serif text-lg font-bold text-slate-950">
              Mapa de força: Ataque × Defesa
            </h2>
            <p className="text-xs text-slate-500">
              Parâmetros estimados pelo modelo Dixon-Coles (0,00 = média da Série A). Clique em um
              clube para inspecionar sua distribuição de posições.
            </p>
          </div>
          <span className="text-[11px] text-slate-400">
            Quadrante superior direito = ataque e defesa acima da média
          </span>
        </div>

        <div className="mt-4 h-72 w-full sm:h-80">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 18, right: 24, bottom: 20, left: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                type="number"
                dataKey="attack"
                name="Ataque"
                domain={scatterDomain}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickFormatter={(v: number) => formatSignedDecimal(v, 2)}
                label={{
                  value: 'Força de Ataque →',
                  position: 'insideBottom',
                  offset: -10,
                  style: { fontSize: 11, fill: '#475569', fontWeight: 600 },
                }}
              />
              <YAxis
                type="number"
                dataKey="defense"
                name="Defesa"
                domain={scatterDomain}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickFormatter={(v: number) => formatSignedDecimal(v, 2)}
                label={{
                  value: 'Solidez Defensiva →',
                  angle: -90,
                  position: 'insideLeft',
                  offset: 10,
                  style: { fontSize: 11, fill: '#475569', fontWeight: 600 },
                }}
              />
              <ZAxis range={[70, 70]} />
              <ReferenceLine x={0} stroke="#94a3b8" strokeDasharray="4 4" />
              <ReferenceLine y={0} stroke="#94a3b8" strokeDasharray="4 4" />
              <Tooltip
                cursor={{ strokeDasharray: '3 3', stroke: '#cbd5e1' }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const pt = payload[0]?.payload as (typeof scatterData)[number] | undefined;
                  if (!pt) return null;
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
                      <div className="font-bold text-slate-950">
                        {pt.short_name}{' '}
                        <span className="font-normal text-slate-500">
                          ({isPreseason ? `${pt.projected_rank}º proj.` : `${pt.rank}º atual`})
                        </span>
                      </div>
                      <div className="mt-1 space-y-0.5 tabular-nums text-[11px]">
                        <div className="flex justify-between gap-4">
                          <span className="text-slate-500">Ataque:</span>
                          <span className="font-semibold text-slate-900">
                            {formatSignedDecimal(pt.attack, 3)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span className="text-slate-500">Defesa:</span>
                          <span className="font-semibold text-slate-900">
                            {formatSignedDecimal(pt.defense, 3)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-4 border-t border-slate-100 pt-0.5">
                          <span className="text-slate-500">Pts Esp.:</span>
                          <span className="font-bold text-slate-950">
                            {formatDecimal(pt.expected_points, 1)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                }}
              />
              <Scatter
                data={scatterData}
                onClick={(point: unknown) => {
                  const pt = point as { id?: number } | undefined;
                  if (pt?.id) setSelectedTeamId(pt.id);
                }}
                shape={(props: unknown) => {
                  const { cx, cy, payload } = props as {
                    cx?: number;
                    cy?: number;
                    payload?: (typeof scatterData)[number];
                  };
                  if (cx == null || cy == null || !payload) return <g />;
                  return (
                    <g className="cursor-pointer">
                      <circle
                        cx={cx}
                        cy={cy}
                        r={5.5}
                        fill={payload.zoneColor}
                        fillOpacity={0.88}
                        stroke="#ffffff"
                        strokeWidth={1.5}
                      />
                      <text
                        x={cx}
                        y={cy - 9}
                        textAnchor="middle"
                        className="fill-slate-700 text-[9px] font-semibold select-none pointer-events-none"
                      >
                        {payload.tla}
                      </text>
                    </g>
                  );
                }}
              />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Drawer de detalhes do clube selecionado */}
      <TeamDetailDrawer
        team={selectedTeam}
        allTeams={latest.teams}
        maxRatingAbs={maxRatingAbs}
        onClose={() => setSelectedTeamId(null)}
      />
    </div>
  );
}
