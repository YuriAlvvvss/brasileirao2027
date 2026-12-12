import { useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Info, ShieldCheck } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ValidationPayload } from '../types/contracts';
import {
  formatDecimal,
  formatInteger,
  formatPercent,
  formatPp,
  formatSkillPercent,
} from '../lib/format';

interface ValidationViewProps {
  validation: ValidationPayload;
}

type CumulativeSeriesMode = 'cumulative_brier' | 'cumulative_log_loss' | 'round_brier';

interface CalibrationPoint {
  rangeLabel: string;
  predictedPct: number;
  observedPct: number;
  mean_predicted: number;
  observed_frequency: number;
  diffRatio: number;
  count: number;
}

export function ValidationView({ validation }: ValidationViewProps) {
  const [seriesMode, setSeriesMode] = useState<CumulativeSeriesMode>('cumulative_brier');

  const { summary, calibration, outcome_breakdown: outcomes, by_round: byRound } = validation;

  const rpsSkill = useMemo(() => {
    if (summary.baseline.rps <= 0) return 0;
    return 1 - summary.model.rps / summary.baseline.rps;
  }, [summary.model.rps, summary.baseline.rps]);

  const accuracyGain = summary.model.accuracy - summary.baseline.accuracy;

  const calibrationData: CalibrationPoint[] = useMemo(
    () =>
      calibration.map((bin) => ({
        rangeLabel: `${Math.round(bin.bin_start * 100)}–${Math.round(bin.bin_end * 100)}%`,
        predictedPct: bin.mean_predicted * 100,
        observedPct: bin.observed_frequency * 100,
        mean_predicted: bin.mean_predicted,
        observed_frequency: bin.observed_frequency,
        diffRatio: bin.observed_frequency - bin.mean_predicted,
        count: bin.count,
      })),
    [calibration],
  );

  const maxBinCount = useMemo(
    () => Math.max(1, ...calibration.map((b) => b.count)),
    [calibration],
  );

  const outcomeData = useMemo(
    () => [
      {
        key: 'home',
        label: 'Mandante',
        previstoPct: outcomes.home.mean_predicted * 100,
        observadoPct: outcomes.home.observed_frequency * 100,
        previsto: outcomes.home.mean_predicted,
        observado: outcomes.home.observed_frequency,
        diff: outcomes.home.observed_frequency - outcomes.home.mean_predicted,
      },
      {
        key: 'draw',
        label: 'Empate',
        previstoPct: outcomes.draw.mean_predicted * 100,
        observadoPct: outcomes.draw.observed_frequency * 100,
        previsto: outcomes.draw.mean_predicted,
        observado: outcomes.draw.observed_frequency,
        diff: outcomes.draw.observed_frequency - outcomes.draw.mean_predicted,
      },
      {
        key: 'away',
        label: 'Visitante',
        previstoPct: outcomes.away.mean_predicted * 100,
        observadoPct: outcomes.away.observed_frequency * 100,
        previsto: outcomes.away.mean_predicted,
        observado: outcomes.away.observed_frequency,
        diff: outcomes.away.observed_frequency - outcomes.away.mean_predicted,
      },
    ],
    [outcomes],
  );

  const roundChartData = useMemo(
    () =>
      byRound.map((r) => ({
        roundLabel: `R${r.round}`,
        round: r.round,
        matches: r.matches,
        model:
          seriesMode === 'cumulative_brier'
            ? r.cumulative_model_brier
            : seriesMode === 'cumulative_log_loss'
              ? r.cumulative_model_log_loss
              : r.model_brier,
        baseline:
          seriesMode === 'cumulative_brier'
            ? r.cumulative_baseline_brier
            : seriesMode === 'cumulative_log_loss'
              ? r.cumulative_baseline_log_loss
              : r.baseline_brier,
      })),
    [byRound, seriesMode],
  );

  const roundYDomain = useMemo<[number, number]>(() => {
    const values = roundChartData.flatMap((d) => [d.model, d.baseline]);
    if (values.length === 0) return [0, 1];
    const minV = Math.min(...values);
    const maxV = Math.max(...values);
    const pad = Math.max(0.02, (maxV - minV) * 0.14);
    return [
      Math.max(0, Math.floor((minV - pad) * 100) / 100),
      Math.ceil((maxV + pad) * 100) / 100,
    ];
  }, [roundChartData]);

  const seriesMeta: Record<
    CumulativeSeriesMode,
    { label: string; subtitle: string; decimals: number }
  > = {
    cumulative_brier: {
      label: 'Brier Acumulado',
      subtitle: 'Erro quadrático médio acumulado (menor é melhor).',
      decimals: 4,
    },
    cumulative_log_loss: {
      label: 'Log-Loss Acumulado',
      subtitle: 'Perda logarítmica acumulada (menor é melhor).',
      decimals: 4,
    },
    round_brier: {
      label: 'Brier por Rodada',
      subtitle: 'Variação rodada a rodada (amostra de ~10 jogos por ponto).',
      decimals: 4,
    },
  };

  const hasEvaluatedMatches = validation.total_matches_evaluated > 0;

  return (
    <div className="space-y-6">
      {/* Nota metodológica */}
      <section
        aria-label="Metodologia de validação"
        className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5 max-w-3xl">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-800">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Backtest walk-forward · Zero vazamento temporal
            </div>
            <h2 className="font-serif text-xl font-bold text-slate-950">
              Transparência científica &amp; calibração probabilística
            </h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Cada bloco de jogos da temporada{' '}
              <strong className="text-slate-800">{validation.target_season}</strong> (agrupado por{' '}
              <strong className="text-slate-800">dia civil em UTC-3 / Brasília</strong>) é avaliado
              com um modelo Dixon-Coles retreinado exclusivamente com partidas concluídas em dias
              anteriores — preservando o mesmo decaimento exponencial e prior empírico dos
              recém-promovidos. As previsões 1X2 são comparadas contra um{' '}
              <strong className="text-slate-800">baseline ingênuo</strong> construído com
              frequências históricas expansivas de Mandante, Empate e Visitante, igualmente livre de
              vazamento.
            </p>
          </div>

          <div className="flex shrink-0 flex-row gap-2 sm:flex-col sm:items-end">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-right tabular-nums">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Amostra avaliada
              </div>
              <div className="text-base font-bold text-slate-950">
                {formatInteger(validation.total_matches_evaluated)} jogos
              </div>
              <div className="text-[11px] text-slate-500">
                {hasEvaluatedMatches
                  ? `Rodadas ${validation.evaluated_rounds[0]} a ${validation.evaluated_rounds[1]}`
                  : 'Pré-temporada · Rodada 0'}
              </div>
            </div>
          </div>
        </div>
      </section>

      {!hasEvaluatedMatches ? (
        <section
          aria-label="Aguardando primeira rodada concluída"
          className="rounded-xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-8"
        >
          <div className="mx-auto max-w-2xl text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-700 ring-1 ring-amber-200/80">
              <CalendarClock className="h-6 w-6" />
            </div>
            <h3 className="mt-4 font-serif text-xl font-bold text-slate-950">
              Métricas disponíveis após a conclusão da 1ª rodada
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              A temporada <strong className="text-slate-900">{validation.target_season}</strong>{' '}
              ainda está em pré-temporada (0 partidas finalizadas). As projeções atuais utilizam a
              temporada anterior combinada ao prior empírico de cold start para os clubes
              recém-promovidos.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              Assim que os primeiros jogos da 1ª rodada forem concluídos, o backtest walk-forward
              sem vazamento preencherá automaticamente os comparativos contra o baseline, a curva de
              calibração e a evolução acumulada por rodada.
            </p>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                title: 'RPS & Brier Score',
                detail: 'Erro probabilístico 1X2 e Skill Score relativo ao baseline ingênuo.',
              },
              {
                title: 'Log-Loss & Acurácia',
                detail: 'Penalização por confiança excessiva e acerto do resultado mais provável.',
              },
              {
                title: 'Curva de Calibração & ECE',
                detail: 'Comparação entre probabilidade prevista e frequência observada em campo.',
              },
              {
                title: 'Série por Rodada',
                detail: 'Convergência acumulada do desempenho rodada a rodada ao longo do torneio.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 text-left"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">{item.title}</span>
                  <span className="rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                    Em breve
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{item.detail}</p>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <>

      {/* 5 Cards comparativos de métricas */}
      <section aria-label="Métricas comparativas" className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        {/* RPS */}
        <article className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              RPS
            </span>
            <span
              className={`rounded-full px-2 py-0.5 tabular-nums text-[11px] font-bold ${
                rpsSkill >= 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'
              }`}
              title="Skill Score relativo ao baseline"
            >
              {formatSkillPercent(rpsSkill, 2)} skill
            </span>
          </div>
          <div className="mt-2 tabular-nums text-2xl font-extrabold text-slate-950">
            {formatDecimal(summary.model.rps, 4)}
          </div>
          <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px] text-slate-500 tabular-nums">
            <span>Baseline: {formatDecimal(summary.baseline.rps, 4)}</span>
            <span className="text-slate-400">↓ melhor</span>
          </div>
        </article>

        {/* Brier Score */}
        <article className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Brier Score
            </span>
            <span
              className={`rounded-full px-2 py-0.5 tabular-nums text-[11px] font-bold ${
                summary.skill_score_brier >= 0
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-rose-50 text-rose-700'
              }`}
            >
              {formatSkillPercent(summary.skill_score_brier, 2)} skill
            </span>
          </div>
          <div className="mt-2 tabular-nums text-2xl font-extrabold text-slate-950">
            {formatDecimal(summary.model.brier, 4)}
          </div>
          <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px] text-slate-500 tabular-nums">
            <span>Baseline: {formatDecimal(summary.baseline.brier, 4)}</span>
            <span className="text-slate-400">↓ melhor</span>
          </div>
        </article>

        {/* Log-Loss */}
        <article className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Log-Loss
            </span>
            <span
              className={`rounded-full px-2 py-0.5 tabular-nums text-[11px] font-bold ${
                summary.skill_score_log_loss >= 0
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-rose-50 text-rose-700'
              }`}
            >
              {formatSkillPercent(summary.skill_score_log_loss, 2)} skill
            </span>
          </div>
          <div className="mt-2 tabular-nums text-2xl font-extrabold text-slate-950">
            {formatDecimal(summary.model.log_loss, 4)}
          </div>
          <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px] text-slate-500 tabular-nums">
            <span>Baseline: {formatDecimal(summary.baseline.log_loss, 4)}</span>
            <span className="text-slate-400">↓ melhor</span>
          </div>
        </article>

        {/* Acurácia */}
        <article className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Acurácia (1X2)
            </span>
            <span
              className={`rounded-full px-2 py-0.5 tabular-nums text-[11px] font-bold ${
                accuracyGain >= 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'
              }`}
            >
              {formatPp(accuracyGain, 1, true)}
            </span>
          </div>
          <div className="mt-2 tabular-nums text-2xl font-extrabold text-slate-950">
            {formatPercent(summary.model.accuracy, 1)}
          </div>
          <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px] text-slate-500 tabular-nums">
            <span>Baseline: {formatPercent(summary.baseline.accuracy, 1)}</span>
            <span className="text-slate-400">↑ melhor</span>
          </div>
        </article>

        {/* ECE */}
        <article className="sm:col-span-2 lg:col-span-1 rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              ECE (Calibração)
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
              <CheckCircle2 className="h-3 w-3" />
              Calibrado
            </span>
          </div>
          <div className="mt-2 tabular-nums text-2xl font-extrabold text-slate-950">
            {formatPp(summary.ece, 2)}
          </div>
          <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px] text-slate-500 tabular-nums">
            <span>{calibration.length} faixas preenchidas</span>
            <span className="text-slate-400">↓ melhor</span>
          </div>
        </article>
      </section>

      {/* Grade 2 colunas: Curva de Calibração + Outcome Breakdown */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Curva de calibração */}
        <section
          aria-label="Curva de calibração"
          className="lg:col-span-7 rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="font-serif text-lg font-bold text-slate-950">Curva de calibração</h3>
              <p className="text-xs text-slate-500">
                Probabilidade prevista vs. frequência real observada nos {calibration.length} bins
                preenchidos (tamanho do ponto proporcional à amostra <code className="font-mono">n</code>).
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <span className="inline-block w-4 border-t-2 border-dashed border-slate-400" />
              Calibração perfeita (y = x)
            </span>
          </div>

          <div className="mt-4 h-72 w-full sm:h-80">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={calibrationData}
                margin={{ top: 14, right: 20, left: -10, bottom: 18 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  type="number"
                  dataKey="predictedPct"
                  domain={[0, 100]}
                  ticks={[0, 20, 40, 60, 80, 100]}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickFormatter={(v: number) => `${v}%`}
                  label={{
                    value: 'Probabilidade prevista média',
                    position: 'insideBottom',
                    offset: -10,
                    style: { fontSize: 11, fill: '#475569', fontWeight: 600 },
                  }}
                />
                <YAxis
                  type="number"
                  domain={[0, 100]}
                  ticks={[0, 20, 40, 60, 80, 100]}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickFormatter={(v: number) => `${v}%`}
                  label={{
                    value: 'Frequência observada',
                    angle: -90,
                    position: 'insideLeft',
                    offset: 18,
                    style: { fontSize: 11, fill: '#475569', fontWeight: 600 },
                  }}
                />
                <ReferenceLine
                  segment={[
                    { x: 0, y: 0 },
                    { x: 100, y: 100 },
                  ]}
                  stroke="#94a3b8"
                  strokeDasharray="5 5"
                  strokeWidth={1.5}
                />
                <Tooltip
                  cursor={{ strokeDasharray: '3 3', stroke: '#cbd5e1' }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const pt = payload[0]?.payload as CalibrationPoint | undefined;
                    if (!pt) return null;
                    return (
                      <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-lg">
                        <div className="font-bold text-slate-950">Faixa {pt.rangeLabel}</div>
                        <div className="mt-1.5 space-y-1 tabular-nums text-[11px]">
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500">Previsto médio:</span>
                            <strong className="text-slate-900">
                              {formatPercent(pt.mean_predicted, 1)}
                            </strong>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500">Observado real:</span>
                            <strong className="text-emerald-800">
                              {formatPercent(pt.observed_frequency, 1)}
                            </strong>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500">Desvio:</span>
                            <strong className="text-slate-700">
                              {formatPp(pt.diffRatio, 1, true)}
                            </strong>
                          </div>
                          <div className="flex justify-between gap-4 border-t border-slate-100 pt-1">
                            <span className="text-slate-500">Tamanho da amostra:</span>
                            <strong className="text-slate-950">n = {pt.count}</strong>
                          </div>
                        </div>
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="observedPct"
                  stroke="#047857"
                  strokeWidth={2.2}
                  isAnimationActive={false}
                  dot={(props: unknown) => {
                    const { cx, cy, payload } = props as {
                      cx?: number;
                      cy?: number;
                      payload?: CalibrationPoint;
                    };
                    if (cx == null || cy == null || !payload) return <g />;
                    const radius = 4 + Math.sqrt(payload.count / maxBinCount) * 7.5;
                    return (
                      <g key={payload.rangeLabel}>
                        <circle
                          cx={cx}
                          cy={cy}
                          r={radius}
                          fill="#059669"
                          fillOpacity={0.85}
                          stroke="#ffffff"
                          strokeWidth={1.75}
                        />
                      </g>
                    );
                  }}
                  activeDot={{ r: 7, fill: '#065f46', stroke: '#ffffff', strokeWidth: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* Tabela compacta de bins + barra proporcional de amostra n */}
          <div className="mt-4 overflow-x-auto border-t border-slate-100 pt-3 editorial-scroll">
            <table className="w-full text-left text-[11px] tabular-nums">
              <thead>
                <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-1 pr-2">Faixa</th>
                  <th className="py-1 px-2 text-right">Previsto</th>
                  <th className="py-1 px-2 text-right">Observado</th>
                  <th className="py-1 px-2 text-right">Desvio</th>
                  <th className="py-1 pl-3 w-36">Amostra (n)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {calibrationData.map((bin) => (
                  <tr key={bin.rangeLabel} className="text-slate-700">
                    <td className="py-1 pr-2 font-medium text-slate-800">{bin.rangeLabel}</td>
                    <td className="py-1 px-2 text-right">{formatPercent(bin.mean_predicted, 1)}</td>
                    <td className="py-1 px-2 text-right font-semibold text-slate-950">
                      {formatPercent(bin.observed_frequency, 1)}
                    </td>
                    <td
                      className={`py-1 px-2 text-right ${
                        Math.abs(bin.diffRatio) <= 0.05
                          ? 'text-emerald-700'
                          : Math.abs(bin.diffRatio) <= 0.1
                            ? 'text-amber-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {formatPp(bin.diffRatio, 1, true)}
                    </td>
                    <td className="py-1 pl-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-slate-500"
                            style={{ width: `${Math.max(4, (bin.count / maxBinCount) * 100)}%` }}
                          />
                        </div>
                        <span className="w-7 text-right font-mono text-[10px] text-slate-500">
                          {bin.count}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Outcome Breakdown: Previsto vs. Observado (Mandante / Empate / Visitante) */}
        <section
          aria-label="Comparativo por desfecho 1X2"
          className="lg:col-span-5 flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
        >
          <div>
            <h3 className="font-serif text-lg font-bold text-slate-950">
              Previsto vs. Observado (1X2)
            </h3>
            <p className="text-xs text-slate-500">
              Calibração agregada por desfecho ao longo dos {validation.total_matches_evaluated}{' '}
              jogos avaliados.
            </p>

            <div className="mt-4 h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={outcomeData}
                  margin={{ top: 12, right: 12, left: -16, bottom: 4 }}
                  barGap={6}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 12, fill: '#334155', fontWeight: 600 }}
                    tickLine={false}
                    axisLine={{ stroke: '#cbd5e1' }}
                  />
                  <YAxis
                    domain={[0, 60]}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v: number) => `${v}%`}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(15, 23, 42, 0.03)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const row = payload[0]?.payload as (typeof outcomeData)[number] | undefined;
                      if (!row) return null;
                      return (
                        <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-lg">
                          <div className="font-bold text-slate-950">{row.label}</div>
                          <div className="mt-1 space-y-0.5 tabular-nums text-[11px]">
                            <div className="flex justify-between gap-4">
                              <span className="text-slate-500">Previsto (Dixon-Coles):</span>
                              <strong className="text-slate-900">
                                {formatPercent(row.previsto, 2)}
                              </strong>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-slate-500">Observado em campo:</span>
                              <strong className="text-emerald-800">
                                {formatPercent(row.observado, 2)}
                              </strong>
                            </div>
                            <div className="flex justify-between gap-4 border-t border-slate-100 pt-0.5">
                              <span className="text-slate-500">Diferença:</span>
                              <strong className="text-slate-700">
                                {formatPp(row.diff, 2, true)}
                              </strong>
                            </div>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="previstoPct"
                    name="Previsto"
                    fill="#334155"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={34}
                  />
                  <Bar
                    dataKey="observadoPct"
                    name="Observado"
                    fill="#059669"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={34}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Legenda + detalhamento numérico */}
            <div className="mt-2 flex items-center justify-center gap-5 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-slate-700" />
                Previsto (modelo)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600" />
                Observado (real)
              </span>
            </div>

            <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
              {outcomeData.map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between rounded-lg border border-slate-200/75 bg-slate-50/70 px-3 py-2 text-xs tabular-nums"
                >
                  <span className="font-semibold text-slate-900">{row.label}</span>
                  <div className="flex items-center gap-3">
                    <span className="text-slate-600">
                      Prev. <strong className="text-slate-900">{formatPercent(row.previsto, 1)}</strong>
                    </span>
                    <span className="text-slate-600">
                      Obs.{' '}
                      <strong className="text-emerald-800">{formatPercent(row.observado, 1)}</strong>
                    </span>
                    <span className="w-16 text-right font-mono text-[11px] font-medium text-slate-500">
                      {formatPp(row.diff, 1, true)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-[11px] leading-relaxed text-slate-600">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>
              A correção de Dixon-Coles (<code className="font-mono">ρ</code>) ajusta a correlação
              de placares baixos (0×0, 1×0, 0×1, 1×1), aproximando a frequência prevista de empates
              e vitórias mínimas da realidade do Brasileirão.
            </span>
          </div>
        </section>
      </div>

      {/* Evolução acumulada das métricas ao longo das rodadas */}
      <section
        aria-label="Evolução acumulada das métricas por rodada"
        className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-serif text-lg font-bold text-slate-950">
              Evolução do desempenho ao longo das rodadas
            </h3>
            <p className="text-xs text-slate-500">{seriesMeta[seriesMode].subtitle}</p>
          </div>

          <div
            role="radiogroup"
            aria-label="Selecionar métrica por rodada"
            className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-1"
          >
            {(Object.keys(seriesMeta) as CumulativeSeriesMode[]).map((mode) => {
              const isSelected = seriesMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setSeriesMode(mode)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-white text-slate-950 shadow-xs ring-1 ring-slate-200/80'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {seriesMeta[mode].label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4 h-72 w-full sm:h-80">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={roundChartData} margin={{ top: 10, right: 16, left: -4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="roundLabel"
                tick={{ fontSize: 11, fill: '#475569' }}
                tickLine={false}
                axisLine={{ stroke: '#cbd5e1' }}
                minTickGap={16}
              />
              <YAxis
                domain={roundYDomain}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => formatDecimal(v, 2)}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const row = payload[0]?.payload as (typeof roundChartData)[number] | undefined;
                  if (!row) return null;
                  const skillAtRound =
                    row.baseline > 0 ? 1 - row.model / row.baseline : 0;
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-lg">
                      <div className="flex items-baseline justify-between gap-4 border-b border-slate-100 pb-1">
                        <span className="font-bold text-slate-950">Rodada {row.round}</span>
                        <span className="tabular-nums text-[11px] text-slate-500">
                          {row.matches} jogos
                        </span>
                      </div>
                      <div className="mt-1.5 space-y-1 tabular-nums text-[11px]">
                        <div className="flex justify-between gap-4">
                          <span className="text-emerald-800 font-medium">Dixon-Coles:</span>
                          <strong className="text-slate-950">
                            {formatDecimal(row.model, seriesMeta[seriesMode].decimals)}
                          </strong>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span className="text-slate-500">Baseline:</span>
                          <strong className="text-slate-700">
                            {formatDecimal(row.baseline, seriesMeta[seriesMode].decimals)}
                          </strong>
                        </div>
                        <div className="flex justify-between gap-4 border-t border-slate-100 pt-1">
                          <span className="text-slate-500">Skill neste ponto:</span>
                          <strong
                            className={
                              skillAtRound >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }
                          >
                            {formatSkillPercent(skillAtRound, 2)}
                          </strong>
                        </div>
                      </div>
                    </div>
                  );
                }}
              />
              <Line
                type="monotone"
                dataKey="baseline"
                name="Baseline ingênuo"
                stroke="#94a3b8"
                strokeWidth={2}
                strokeDasharray="5 5"
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="model"
                name="Dixon-Coles"
                stroke="#047857"
                strokeWidth={2.5}
                dot={false}
                activeDot={{ r: 4.5, fill: '#047857', stroke: '#ffffff', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
          <div className="flex items-center gap-5">
            <span className="inline-flex items-center gap-2">
              <span className="h-0.5 w-5 bg-emerald-700" />
              Dixon-Coles (modelo)
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-5 border-t-2 border-dashed border-slate-400" />
              Baseline ingênuo
            </span>
          </div>
          <span className="text-[11px] text-slate-400">
            Valores menores indicam previsões probabilísticas mais precisas.
          </span>
        </div>
      </section>
        </>
      )}
    </div>
  );
}
