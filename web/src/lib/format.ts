import type { CSSProperties } from 'react';

const PT_BR = 'pt-BR';
const BRAZIL_TZ = 'America/Sao_Paulo';

export function formatInteger(value: number): string {
  return new Intl.NumberFormat(PT_BR, { maximumFractionDigits: 0 }).format(value);
}

export function formatDecimal(value: number, decimals = 2): string {
  return new Intl.NumberFormat(PT_BR, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatSignedDecimal(value: number, decimals = 2): string {
  const formatted = formatDecimal(Math.abs(value), decimals);
  if (Math.abs(value) < Math.pow(10, -decimals) / 2) {
    return formatDecimal(0, decimals);
  }
  return value > 0 ? `+${formatted}` : `−${formatted}`;
}

export function formatSignedInt(value: number): string {
  if (value > 0) return `+${value}`;
  if (value < 0) return `−${Math.abs(value)}`;
  return '0';
}

export function formatPercent(prob: number, decimals = 1): string {
  return `${formatDecimal(prob * 100, decimals)}%`;
}

/**
 * Formata probabilidades em células de tabela no padrão jornalístico:
 * 0 -> "—", (0, 0.05%) -> "<0,1%", (99.95%, 100%) -> ">99,9%", 1 -> "100%".
 */
export function formatProbCell(prob: number): string {
  if (prob <= 0) return '—';
  if (prob < 0.0005) return '<0,1%';
  if (prob >= 0.99995) return '100%';
  if (prob > 0.9995) return '>99,9%';
  return formatPercent(prob, 1);
}

export function formatSkillPercent(skill: number, decimals = 2): string {
  const pct = skill * 100;
  const formatted = formatDecimal(Math.abs(pct), decimals);
  if (Math.abs(pct) < 0.005) return `${formatDecimal(0, decimals)}%`;
  return pct > 0 ? `+${formatted}%` : `−${formatted}%`;
}

export function formatPp(valueRatio: number, decimals = 2, signed = false): string {
  const pp = valueRatio * 100;
  const formatted = formatDecimal(Math.abs(pp), decimals);
  if (!signed) {
    return `${formatted} pp`;
  }
  if (Math.abs(pp) < Math.pow(10, -decimals) / 2) {
    return `${formatDecimal(0, decimals)} pp`;
  }
  return pp > 0 ? `+${formatted} pp` : `−${formatted} pp`;
}

export type DeltaSentiment = 'positive' | 'negative' | 'neutral';

export interface FormattedPpDelta {
  label: string;
  fullLabel: string;
  sentiment: DeltaSentiment;
  isNegligible: boolean;
}

/**
 * Classifica e formata uma variação já expressa em pontos percentuais (pp).
 * Variações menores que 0,1 pp permanecem neutras/discretas.
 * Com `invertSentiment = true` (Z4), redução de risco é positiva (verde).
 */
export function formatDeltaPp(
  deltaPp: number,
  options: { invertSentiment?: boolean; includeUnit?: boolean } = {},
): FormattedPpDelta {
  const { invertSentiment = false, includeUnit = false } = options;
  const abs = Math.abs(deltaPp);
  const unit = includeUnit ? ' pp' : '';

  if (abs < 0.01) {
    return {
      label: `0,0${unit}`,
      fullLabel: '0,00 pp',
      sentiment: 'neutral',
      isNegligible: true,
    };
  }

  const sign = deltaPp > 0 ? '+' : '−';
  const fullLabel = `${sign}${formatDecimal(abs, 2)} pp`;

  if (abs < 0.1) {
    return {
      label: `${sign}<0,1${unit}`,
      fullLabel,
      sentiment: 'neutral',
      isNegligible: false,
    };
  }

  const isGood = invertSentiment ? deltaPp < 0 : deltaPp > 0;
  return {
    label: `${sign}${formatDecimal(abs, 1)}${unit}`,
    fullLabel,
    sentiment: isGood ? 'positive' : 'negative',
    isNegligible: false,
  };
}

export function formatDateBR(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  return new Intl.DateTimeFormat(PT_BR, {
    timeZone: BRAZIL_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatShortDateBR(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  return new Intl.DateTimeFormat(PT_BR, {
    timeZone: BRAZIL_TZ,
    day: '2-digit',
    month: 'short',
  })
    .format(date)
    .replace('.', '');
}

export function formatDateTimeBR(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  const datePart = formatDateBR(isoUtc);
  const timePart = new Intl.DateTimeFormat(PT_BR, {
    timeZone: BRAZIL_TZ,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  return `${datePart} · ${timePart} (BRT)`;
}

export function formatMatchKickoffBR(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  const dayMonth = new Intl.DateTimeFormat(PT_BR, {
    timeZone: BRAZIL_TZ,
    day: '2-digit',
    month: '2-digit',
  }).format(date);
  const time = new Intl.DateTimeFormat(PT_BR, {
    timeZone: BRAZIL_TZ,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  return `${dayMonth} · ${time}`;
}

export type ZoneKey = 'title' | 'g4' | 'g6' | 'mid' | 'z4';

export function getPositionZone(position1Based: number): ZoneKey {
  if (position1Based === 1) return 'title';
  if (position1Based <= 4) return 'g4';
  if (position1Based <= 6) return 'g6';
  if (position1Based >= 17) return 'z4';
  return 'mid';
}

export const ZONE_BAR_COLORS: Record<ZoneKey, string> = {
  title: '#d97706',
  g4: '#059669',
  g6: '#0284c7',
  mid: '#94a3b8',
  z4: '#e11d48',
};

export const ZONE_LABELS: Record<ZoneKey, string> = {
  title: 'Título (1º)',
  g4: 'G4 · Libertadores (2º–4º)',
  g6: 'G6 · Pré-Liberta (5º–6º)',
  mid: 'Meio de tabela (7º–16º)',
  z4: 'Z4 · Rebaixamento (17º–20º)',
};

export type HeatmapKind = 'title' | 'g4' | 'g6' | 'z4';

const HEATMAP_RGB: Record<HeatmapKind, [number, number, number]> = {
  title: [217, 119, 6],   // amber-600
  g4: [5, 150, 105],      // emerald-600
  g6: [2, 132, 199],      // sky-600
  z4: [225, 29, 72],      // rose-600
};

const HEATMAP_TEXT_STRONG: Record<HeatmapKind, string> = {
  title: '#78350f',
  g4: '#064e3b',
  g6: '#0c4a6e',
  z4: '#881337',
};

/**
 * Gera estilo inline de heatmap suave e proporcional à probabilidade [0, 1],
 * preservando alto contraste editorial para leitura rápida.
 */
export function getHeatmapCellStyle(kind: HeatmapKind, prob: number): CSSProperties {
  if (prob <= 0) {
    return {
      backgroundColor: 'transparent',
      color: '#94a3b8',
    };
  }
  const clamped = Math.max(0, Math.min(1, prob));
  // Escala suave com leve compressão para tornar valores entre 5% e 40% legíveis sem saturar 100%
  const intensity = Math.pow(clamped, 0.78);
  const alpha = 0.05 + intensity * 0.34;
  const [r, g, b] = HEATMAP_RGB[kind];

  return {
    backgroundColor: `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`,
    color: clamped >= 0.15 ? HEATMAP_TEXT_STRONG[kind] : '#334155',
    fontWeight: clamped >= 0.25 ? 600 : 500,
  };
}
