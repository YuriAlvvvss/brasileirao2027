import { Activity, BarChart3, CalendarClock, FlaskConical, SlidersHorizontal, Table2 } from 'lucide-react';
import type { LatestPayload } from '../types/contracts';
import { formatDateBR, formatDateTimeBR, formatInteger } from '../lib/format';

export type TabId = 'standings' | 'simulator' | 'history' | 'validation';

interface HeaderProps {
  latest: LatestPayload;
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  remainingSimulatorMatches: number;
}

const TABS: Array<{
  id: TabId;
  label: string;
  shortLabel: string;
  icon: typeof Table2;
}> = [
  { id: 'standings', label: 'Classificação', shortLabel: 'Tabela', icon: Table2 },
  { id: 'simulator', label: 'Simulador "E se?"', shortLabel: 'Simulador', icon: SlidersHorizontal },
  { id: 'history', label: 'Evolução', shortLabel: 'Evolução', icon: Activity },
  { id: 'validation', label: 'Validação', shortLabel: 'Validação', icon: FlaskConical },
];

export function Header({
  latest,
  activeTab,
  onSelectTab,
  remainingSimulatorMatches,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Linha editorial superior */}
        <div className="flex flex-col gap-3 py-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                Campeonato Brasileiro · Série A
              </span>
              <span className="text-slate-300">•</span>
              <span>Modelo Dixon-Coles</span>
              {latest.is_cutoff_mode && (
                <>
                  <span className="text-slate-300">•</span>
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-amber-800 ring-1 ring-amber-200/80">
                    Vitrine · Corte R{latest.cutoff_round}
                  </span>
                </>
              )}
            </div>
            <h1 className="mt-1 font-serif text-2xl font-bold tracking-tight text-slate-950 sm:text-[1.75rem]">
              Projeções do Brasileirão{' '}
              <span className="tabular-nums text-slate-500 font-sans font-semibold text-xl sm:text-2xl">
                {latest.target_season}
              </span>
            </h1>
          </div>

          {/* Metadados da rodada / corte / Monte Carlo */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <div
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50/90 px-2.5 py-1.5"
              title={`Data de referência (as_of_utc): ${formatDateTimeBR(latest.as_of_utc)}`}
            >
              <CalendarClock className="h-3.5 w-3.5 text-slate-500 shrink-0" />
              <span className="font-semibold text-slate-900 tabular-nums">
                {latest.completed_matches === 0 && latest.cutoff_round === 0
                  ? 'Pré-temporada · R0'
                  : `Rodada ${latest.cutoff_round}`}
              </span>
              <span className="text-slate-300">|</span>
              <span className="tabular-nums text-slate-600">{formatDateBR(latest.as_of_utc)}</span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50/90 px-2.5 py-1.5">
              <BarChart3 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              <span className="tabular-nums font-semibold text-slate-900">
                {formatInteger(latest.simulations)}
              </span>
              <span className="text-slate-600">simulações</span>
            </div>

            {latest.postponed_pending_count > 0 && (
              <div
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-200/90 bg-amber-50/80 px-2.5 py-1.5 text-amber-900"
                title="Partidas de rodadas anteriores ainda não disputadas até a data de corte"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                <span className="tabular-nums font-medium">
                  {latest.postponed_pending_count}{' '}
                  {latest.postponed_pending_count === 1 ? 'adiado pendente' : 'adiados pendentes'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Barra de navegação por abas */}
        <nav
          aria-label="Navegação principal"
          className="-mb-px flex gap-1 overflow-x-auto editorial-scroll sm:gap-2"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tab.id)}
                className={`group relative inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors sm:px-4 cursor-pointer ${
                  isActive
                    ? 'border-slate-950 text-slate-950 font-semibold'
                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-slate-950' : 'text-slate-400 group-hover:text-slate-600'
                  }`}
                />
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="sm:hidden">{tab.shortLabel}</span>
                {tab.id === 'simulator' && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                      isActive
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 group-hover:bg-slate-200'
                    }`}
                  >
                    {remainingSimulatorMatches}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
