import { describe, expect, it } from 'vitest';
import { formatDeltaPp } from '../lib/format';

describe('formatDeltaPp (cor semântica e limiar neutro < 0,1 pp)', () => {
  it('marca aumentos >= 0,1 pp como positivos e quedas <= -0,1 pp como negativos em Título/G4/G6', () => {
    const up = formatDeltaPp(4.82);
    expect(up.sentiment).toBe('positive');
    expect(up.label).toBe('+4,8');
    expect(up.isNegligible).toBe(false);

    const down = formatDeltaPp(-2.14, { includeUnit: true });
    expect(down.sentiment).toBe('negative');
    expect(down.label).toBe('−2,1 pp');
    expect(down.isNegligible).toBe(false);
  });

  it('inverte a semântica no Z4 (redução de risco = positive/verde, aumento = negative/vermelho)', () => {
    const safer = formatDeltaPp(-3.45, { invertSentiment: true });
    expect(safer.sentiment).toBe('positive');
    expect(safer.label).toBe('−3,5');

    const riskier = formatDeltaPp(5.2, { invertSentiment: true });
    expect(riskier.sentiment).toBe('negative');
    expect(riskier.label).toBe('+5,2');
  });

  it('mantém variações pequenas (< 0,1 pp) em tom neutro discreto e marca < 0,01 pp como desprezível', () => {
    const tiny = formatDeltaPp(0.06);
    expect(tiny.sentiment).toBe('neutral');
    expect(tiny.label).toBe('+<0,1');
    expect(tiny.isNegligible).toBe(false);

    const tinyZ4 = formatDeltaPp(-0.04, { invertSentiment: true });
    expect(tinyZ4.sentiment).toBe('neutral');
    expect(tinyZ4.label).toBe('−<0,1');

    const zero = formatDeltaPp(0.002);
    expect(zero.sentiment).toBe('neutral');
    expect(zero.isNegligible).toBe(true);
  });
});
