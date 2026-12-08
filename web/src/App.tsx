import { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { BrasileiraoDataBundle } from './types/contracts';
import type { MatchLockMap } from './lib/monteCarloCore';
import { loadAllData } from './lib/data';
import { formatDateTimeBR, formatDecimal } from './lib/format';
import { Header, type TabId } from './components/Header';
import { StandingsView } from './components/StandingsView';
import { HistoryView } from './components/HistoryView';
import { ValidationView } from './components/ValidationView';
import { SimulatorView } from './components/SimulatorView';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: BrasileiraoDataBundle };

export function App() {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [activeTab, setActiveTab] = useState<TabId>('standings');
  const [reloadTick, setReloadTick] = useState(0);
  const [simulatorLocks, setSimulatorLocks] = useState<MatchLockMap>({});

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });

    loadAllData(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setState({ status: 'ready', data });
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          err instanceof Error ? err.message : 'Erro desconhecido ao carregar os dados JSON.';
        setState({ status: 'error', message });
      });

    return () => controller.abort();
  }, [reloadTick]);

  if (state.status === 'loading') {
    return (
      <div className="min-h-screen bg-[#f7f7f5]">
        <div className="border-b border-slate-200 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
            <div className="h-3 w-48 animate-pulse rounded bg-slate-200" />
            <div className="mt-2.5 h-7 w-72 animate-pulse rounded bg-slate-200" />
          </div>
        </div>
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white"
              />
            ))}
          </div>
          <div className="mt-6 h-[520px] animate-pulse rounded-xl border border-slate-200 bg-white" />
        </main>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f7f5] px-4">
        <div className="w-full max-w-md rounded-xl border border-rose-200 bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h1 className="mt-3 font-serif text-xl font-bold text-slate-950">
            Não foi possível carregar os dados
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{state.message}</p>
          <button
            type="button"
            onClick={() => setReloadTick((n) => n + 1)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  const { latest, simulator, history, validation } = state.data;

  return (
    <div className="flex min-h-screen flex-col bg-[#f7f7f5] text-slate-900">
      <Header
        latest={latest}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        remainingSimulatorMatches={simulator.matches.length}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
        {activeTab === 'standings' && <StandingsView latest={latest} />}
        {activeTab === 'simulator' && (
          <SimulatorView
            simulator={simulator}
            latest={latest}
            locks={simulatorLocks}
            onChangeLocks={setSimulatorLocks}
          />
        )}
        {activeTab === 'history' && (
          <HistoryView
            history={history}
            promotedTeamIds={latest.model_params.promoted_team_ids}
          />
        )}
        {activeTab === 'validation' && <ValidationView validation={validation} />}
      </main>

      <footer className="mt-8 border-t border-slate-200/90 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-5 text-[11px] text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div className="space-y-0.5">
            <p className="font-medium text-slate-700">
              Motor probabilístico Dixon-Coles + Monte Carlo (critérios oficiais CBF: P → V → SG → GP)
            </p>
            <p className="tabular-nums">
              Janela de treino: {latest.training_seasons.join(' + ')} · Dados oficiais via{' '}
              <span className="font-medium text-slate-600">football-data.org</span> · Regularização
              L2 = {formatDecimal(latest.model_params.l2_penalty, 1)} · ρ ={' '}
              {formatDecimal(latest.model_params.rho, 4)}
            </p>
          </div>
          <div className="tabular-nums sm:text-right">
            <div>Corte de referência: {formatDateTimeBR(latest.as_of_utc)}</div>
            <div className="text-slate-400">
              JSONs gerados em {formatDateTimeBR(latest.generated_at)}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
