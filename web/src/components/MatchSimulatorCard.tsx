import { memo, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { SimulatorMatch, SimulatorTeam } from '../types/contracts';
import {
  MAX_UI_EXACT_GOALS,
  type MatchLock,
  type OutcomeLockKind,
} from '../lib/monteCarloCore';
import { formatMatchKickoffBR, formatPercent } from '../lib/format';
import { TeamCrest } from './TeamCrest';

interface MatchSimulatorCardProps {
  match: SimulatorMatch;
  homeTeam: SimulatorTeam;
  awayTeam: SimulatorTeam;
  lock: MatchLock | undefined;
  highlightedTeamId: number | null;
  onToggleOutcome: (matchId: number, outcome: OutcomeLockKind) => void;
  onSetExactScore: (matchId: number, homeGoals: number, awayGoals: number) => void;
  onClearLock: (matchId: number) => void;
}

function sanitizeDigitInput(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits === '') return '';
  const parsed = Number.parseInt(digits, 10);
  if (Number.isNaN(parsed)) return '';
  return String(Math.min(MAX_UI_EXACT_GOALS, Math.max(0, parsed)));
}

function MatchSimulatorCardInner({
  match,
  homeTeam,
  awayTeam,
  lock,
  highlightedTeamId,
  onToggleOutcome,
  onSetExactScore,
  onClearLock,
}: MatchSimulatorCardProps) {
  const [homeDraft, setHomeDraft] = useState<string>(() =>
    lock?.kind === 'score' ? String(lock.homeGoals) : '',
  );
  const [awayDraft, setAwayDraft] = useState<string>(() =>
    lock?.kind === 'score' ? String(lock.awayGoals) : '',
  );

  // Sincroniza inputs quando a trava muda externamente (reset ou clique em 1/X/2)
  useEffect(() => {
    if (lock?.kind === 'score') {
      setHomeDraft(String(lock.homeGoals));
      setAwayDraft(String(lock.awayGoals));
    } else {
      setHomeDraft('');
      setAwayDraft('');
    }
  }, [lock]);

  const [pHome, pDraw, pAway] = match.probs_1x2;

  const isScoreLocked = lock?.kind === 'score';
  const isOutcomeLocked = lock?.kind === 'outcome';
  const isLocked = lock !== undefined;

  const impliedScoreOutcome: OutcomeLockKind | null =
    lock?.kind === 'score'
      ? lock.homeGoals > lock.awayGoals
        ? 'HOME'
        : lock.homeGoals < lock.awayGoals
          ? 'AWAY'
          : 'DRAW'
      : null;

  const isHalfDraft = (homeDraft === '') !== (awayDraft === '');

  const handleScoreChange = (side: 'home' | 'away', rawValue: string) => {
    const cleaned = sanitizeDigitInput(rawValue);
    const nextHome = side === 'home' ? cleaned : homeDraft;
    const nextAway = side === 'away' ? cleaned : awayDraft;

    setHomeDraft(nextHome);
    setAwayDraft(nextAway);

    if (nextHome !== '' && nextAway !== '') {
      onSetExactScore(match.id, Number.parseInt(nextHome, 10), Number.parseInt(nextAway, 10));
    } else if (nextHome === '' && nextAway === '' && lock?.kind === 'score') {
      onClearLock(match.id);
    }
  };

  const handleOutcomeClick = (outcome: OutcomeLockKind) => {
    setHomeDraft('');
    setAwayDraft('');
    onToggleOutcome(match.id, outcome);
  };

  const handleClear = () => {
    setHomeDraft('');
    setAwayDraft('');
    onClearLock(match.id);
  };

  const homeHighlighted = highlightedTeamId === homeTeam.id;
  const awayHighlighted = highlightedTeamId === awayTeam.id;

  const cardSurfaceClass = isScoreLocked
    ? 'border-amber-400/90 bg-amber-50/35 ring-1 ring-amber-300/60'
    : isOutcomeLocked
      ? 'border-slate-900/30 bg-slate-50/80 ring-1 ring-slate-900/10'
      : match.is_postponed
        ? 'border-amber-200/90 bg-white hover:border-amber-300'
        : 'border-slate-200/90 bg-white hover:border-slate-300';

  const lockStatusLabel =
    lock?.kind === 'score'
      ? `Placar ${lock.homeGoals}×${lock.awayGoals}`
      : lock?.kind === 'outcome'
        ? lock.outcome === 'HOME'
          ? `1 · ${homeTeam.tla}`
          : lock.outcome === 'DRAW'
            ? 'X · Empate'
            : `2 · ${awayTeam.tla}`
        : null;

  return (
    <article
      className={`rounded-lg border px-3 py-2.5 transition-colors ${cardSurfaceClass}`}
      data-match-id={match.id}
      data-locked={isLocked ? 'true' : 'false'}
    >
      {/* Linha 1: Metadados da partida e botão rápido de limpeza */}
      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="font-semibold uppercase tracking-wider text-slate-600 tabular-nums">
            R{match.matchday}
          </span>
          {match.is_postponed && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-900 ring-1 ring-amber-300/70">
              Adiado
            </span>
          )}
          {lockStatusLabel && (
            <span
              className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide tabular-nums ${
                isScoreLocked
                  ? 'bg-amber-600 text-white'
                  : 'bg-slate-900 text-white'
              }`}
            >
              {lockStatusLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
          <span>{formatMatchKickoffBR(match.utc_date)}</span>
          {(isLocked || isHalfDraft) && (
            <button
              type="button"
              onClick={handleClear}
              title="Limpar trava deste jogo"
              aria-label={`Limpar trava de ${homeTeam.short_name} x ${awayTeam.short_name}`}
              className="inline-flex h-4.5 w-4.5 items-center justify-center rounded bg-slate-200/80 text-slate-600 transition-colors hover:bg-rose-100 hover:text-rose-700 cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Linha 2: Clubes + campos compactos opcionais de placar exato */}
      <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <TeamCrest src={homeTeam.crest} name={homeTeam.short_name} tla={homeTeam.tla} size="xs" />
          <span
            className={`truncate text-xs ${
              homeHighlighted
                ? 'font-bold text-sky-900 underline decoration-sky-400/80 underline-offset-2'
                : impliedScoreOutcome === 'HOME' ||
                    (lock?.kind === 'outcome' && lock.outcome === 'HOME')
                  ? 'font-bold text-slate-950'
                  : 'font-semibold text-slate-800'
            }`}
            title={homeTeam.short_name}
          >
            {homeTeam.short_name}
          </span>
        </div>

        {/* Inputs compactos de placar exato (0 a 15) */}
        <div
          className="flex items-center gap-1"
          title="Placar exato opcional (0 a 15 gols). Preencha ambos os campos para fixar o placar."
        >
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={2}
            value={homeDraft}
            onChange={(e) => handleScoreChange('home', e.target.value)}
            placeholder="–"
            aria-label={`Gols ${homeTeam.short_name}`}
            className={`h-7 w-8 rounded border text-center font-mono text-xs tabular-nums transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500/40 ${
              isScoreLocked
                ? 'border-amber-500 bg-amber-100/80 font-bold text-amber-950'
                : isHalfDraft && homeDraft === ''
                  ? 'border-dashed border-amber-400 bg-amber-50/40 text-slate-700'
                  : 'border-slate-200 bg-slate-50/80 text-slate-800 placeholder:text-slate-300 hover:border-slate-300'
            }`}
          />
          <span className="text-[10px] font-semibold text-slate-400 select-none">×</span>
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={2}
            value={awayDraft}
            onChange={(e) => handleScoreChange('away', e.target.value)}
            placeholder="–"
            aria-label={`Gols ${awayTeam.short_name}`}
            className={`h-7 w-8 rounded border text-center font-mono text-xs tabular-nums transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500/40 ${
              isScoreLocked
                ? 'border-amber-500 bg-amber-100/80 font-bold text-amber-950'
                : isHalfDraft && awayDraft === ''
                  ? 'border-dashed border-amber-400 bg-amber-50/40 text-slate-700'
                  : 'border-slate-200 bg-slate-50/80 text-slate-800 placeholder:text-slate-300 hover:border-slate-300'
            }`}
          />
        </div>

        <div className="flex items-center justify-end gap-1.5 min-w-0">
          <span
            className={`truncate text-right text-xs ${
              awayHighlighted
                ? 'font-bold text-sky-900 underline decoration-sky-400/80 underline-offset-2'
                : impliedScoreOutcome === 'AWAY' ||
                    (lock?.kind === 'outcome' && lock.outcome === 'AWAY')
                  ? 'font-bold text-slate-950'
                  : 'font-semibold text-slate-800'
            }`}
            title={awayTeam.short_name}
          >
            {awayTeam.short_name}
          </span>
          <TeamCrest src={awayTeam.crest} name={awayTeam.short_name} tla={awayTeam.tla} size="xs" />
        </div>
      </div>

      {/* Barra proporcional 1X2 original do modelo */}
      <div
        className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
        title={`Probabilidades originais do modelo: Mandante ${formatPercent(pHome, 1)} · Empate ${formatPercent(pDraw, 1)} · Visitante ${formatPercent(pAway, 1)}`}
      >
        <div
          className="bg-emerald-600/85"
          style={{ width: `${(pHome * 100).toFixed(1)}%` }}
        />
        <div
          className="bg-slate-300"
          style={{ width: `${(pDraw * 100).toFixed(1)}%` }}
        />
        <div
          className="bg-sky-600/85"
          style={{ width: `${(pAway * 100).toFixed(1)}%` }}
        />
      </div>

      {/* Linha 3: Botões rápidos de trava condicional 1 / X / 2 com probabilidades originais */}
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {(
          [
            {
              outcome: 'HOME' as const,
              code: '1',
              prob: pHome,
              activeClass: 'border-emerald-700 bg-emerald-700 text-white shadow-xs',
              scoreHintClass: 'border-emerald-300 bg-emerald-50/70 text-emerald-900',
              idleHoverClass: 'hover:border-emerald-300 hover:bg-emerald-50/50 hover:text-emerald-900',
              title: `Travar vitória de ${homeTeam.short_name} (CDF condicional Dixon-Coles)`,
            },
            {
              outcome: 'DRAW' as const,
              code: 'X',
              prob: pDraw,
              activeClass: 'border-slate-800 bg-slate-800 text-white shadow-xs',
              scoreHintClass: 'border-slate-400 bg-slate-100 text-slate-900',
              idleHoverClass: 'hover:border-slate-400 hover:bg-slate-100/80 hover:text-slate-900',
              title: 'Travar empate (CDF condicional Dixon-Coles)',
            },
            {
              outcome: 'AWAY' as const,
              code: '2',
              prob: pAway,
              activeClass: 'border-sky-700 bg-sky-700 text-white shadow-xs',
              scoreHintClass: 'border-sky-300 bg-sky-50/70 text-sky-900',
              idleHoverClass: 'hover:border-sky-300 hover:bg-sky-50/50 hover:text-sky-900',
              title: `Travar vitória de ${awayTeam.short_name} (CDF condicional Dixon-Coles)`,
            },
          ] as const
        ).map((btn) => {
          const isOutcomeActive = lock?.kind === 'outcome' && lock.outcome === btn.outcome;
          const isScoreHint = impliedScoreOutcome === btn.outcome;

          const buttonClass = isOutcomeActive
            ? btn.activeClass
            : isScoreHint
              ? btn.scoreHintClass
              : `border-slate-200 bg-white text-slate-600 ${btn.idleHoverClass}`;

          return (
            <button
              key={btn.outcome}
              type="button"
              aria-pressed={isOutcomeActive}
              title={btn.title}
              onClick={() => handleOutcomeClick(btn.outcome)}
              className={`flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium tabular-nums transition-colors cursor-pointer ${buttonClass}`}
            >
              <span className="font-bold">{btn.code}</span>
              <span className={isOutcomeActive ? 'text-white/90' : 'text-slate-500'}>
                {formatPercent(btn.prob, 1)}
              </span>
            </button>
          );
        })}
      </div>
    </article>
  );
}

export const MatchSimulatorCard = memo(MatchSimulatorCardInner);
