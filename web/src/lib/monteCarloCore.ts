import type { SimulatorPayload } from '../types/contracts';

export type OutcomeLockKind = 'HOME' | 'DRAW' | 'AWAY';

export type MatchLock =
  | { kind: 'outcome'; outcome: OutcomeLockKind }
  | { kind: 'score'; homeGoals: number; awayGoals: number };

export type MatchLockMap = Record<number, MatchLock>;

export interface ScoreCdf {
  /** Probabilidades acumuladas estritamente crescentes em (0, 1], fechando em 1.0 */
  readonly cdf: Float64Array;
  /** Gols do mandante para cada entrada da CDF */
  readonly homeGoals: Uint16Array;
  /** Gols do visitante para cada entrada da CDF */
  readonly awayGoals: Uint16Array;
  /** Índices de busca guiada (64 faixas) para acelerar busca binária mantendo resultado idêntico */
  readonly guideLo: Uint16Array;
  readonly guideHi: Uint16Array;
  /** Massa de probabilidade original antes da renormalização condicional */
  readonly totalMass: number;
}

export interface PrecomputedMatchCdfs {
  readonly matchId: number;
  readonly homeIdx: number;
  readonly awayIdx: number;
  readonly unconditional: ScoreCdf;
  readonly home: ScoreCdf;
  readonly draw: ScoreCdf;
  readonly away: ScoreCdf;
}

export interface SimulatedTeamResult {
  readonly idx: number;
  readonly id: number;
  readonly shortName: string;
  readonly tla: string;
  readonly crest: string;
  readonly projectedRank: number;
  readonly baseProjectedRank: number;
  readonly expectedRank: number;
  readonly expectedPoints: number;
  readonly baseExpectedPoints: number;
  readonly deltaExpectedPoints: number;
  readonly pointsP10: number;
  readonly pointsP50: number;
  readonly pointsP90: number;
  readonly probTitle: number;
  readonly probG4: number;
  readonly probG6: number;
  readonly probZ4: number;
  readonly baseProbTitle: number;
  readonly baseProbG4: number;
  readonly baseProbG6: number;
  readonly baseProbZ4: number;
  /** Deltas em pontos percentuais (pp), i.e. (simulado - base) * 100 */
  readonly deltaTitlePp: number;
  readonly deltaG4Pp: number;
  readonly deltaG6Pp: number;
  readonly deltaZ4Pp: number;
  /** Distribuição completa de posições finais (1º ao 20º lugar) */
  readonly positionProbs: number[];
  readonly basePositionProbs: number[];
}

export interface SimulationOutput {
  readonly simulations: number;
  readonly seed: number;
  readonly durationMs: number;
  readonly lockedMatchCount: number;
  readonly teams: SimulatedTeamResult[];
}

export interface MonteCarloOptions {
  readonly simulations?: number;
  readonly seed?: number;
}

export const DEFAULT_SEED = 2026;
export const MAX_UI_EXACT_GOALS = 15;

const UINT32_TO_FLOAT = 1 / 4294967296; // 2^-32, exato em IEEE 754 float64
const CDF_GUIDE_BUCKETS = 64;

function binarySearchCdf(cdf: Float64Array, u: number): number {
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cdf[mid]! <= u) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function buildCdfGuide(cdf: Float64Array): { guideLo: Uint16Array; guideHi: Uint16Array } {
  const guideLo = new Uint16Array(CDF_GUIDE_BUCKETS);
  const guideHi = new Uint16Array(CDF_GUIDE_BUCKETS);
  const lastIdx = cdf.length - 1;

  for (let b = 0; b < CDF_GUIDE_BUCKETS; b++) {
    const uMin = b / CDF_GUIDE_BUCKETS;
    guideLo[b] = binarySearchCdf(cdf, uMin);
    if (b === CDF_GUIDE_BUCKETS - 1) {
      guideHi[b] = lastIdx;
    } else {
      const uMax = (b + 1) / CDF_GUIDE_BUCKETS;
      guideHi[b] = binarySearchCdf(cdf, uMax);
    }
  }

  return { guideLo, guideHi };
}

interface RawTeamSummary {
  projectedRank: number;
  expectedRank: number;
  expectedPoints: number;
  pointsP10: number;
  pointsP50: number;
  pointsP90: number;
  probTitle: number;
  probG4: number;
  probG6: number;
  probZ4: number;
  positionProbs: number[];
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function splitmix32Next(seedBox: { state: number }): number {
  seedBox.state = (seedBox.state + 0x9e3779b9) | 0;
  let z = seedBox.state;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return (z ^ (z >>> 16)) >>> 0;
}

function initXoshiro128State(seed: number): [number, number, number, number] {
  const box = { state: seed | 0 };
  let s0 = splitmix32Next(box);
  let s1 = splitmix32Next(box);
  let s2 = splitmix32Next(box);
  let s3 = splitmix32Next(box);
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 0x9e3779b9;
  }
  return [s0, s1, s2, s3];
}

function buildFilteredCdf(
  scoreProbs: readonly number[],
  nCols: number,
  predicate: (homeGoals: number, awayGoals: number) => boolean,
  fallbackHome: number,
  fallbackAway: number,
): ScoreCdf {
  let count = 0;
  let totalMass = 0;

  for (let h = 0; h < nCols; h++) {
    const rowOffset = h * nCols;
    for (let a = 0; a < nCols; a++) {
      if (!predicate(h, a)) continue;
      const p = scoreProbs[rowOffset + a] ?? 0;
      if (Number.isFinite(p) && p > 0) {
        totalMass += p;
        count++;
      }
    }
  }

  if (count === 0 || totalMass <= 0) {
    const fallbackCdf = Float64Array.of(1.0);
    const { guideLo, guideHi } = buildCdfGuide(fallbackCdf);
    return {
      cdf: fallbackCdf,
      homeGoals: Uint16Array.of(fallbackHome),
      awayGoals: Uint16Array.of(fallbackAway),
      guideLo,
      guideHi,
      totalMass: 0,
    };
  }

  const cdf = new Float64Array(count);
  const homeGoals = new Uint16Array(count);
  const awayGoals = new Uint16Array(count);
  let cursor = 0;
  let running = 0;

  for (let h = 0; h < nCols; h++) {
    const rowOffset = h * nCols;
    for (let a = 0; a < nCols; a++) {
      if (!predicate(h, a)) continue;
      const p = scoreProbs[rowOffset + a] ?? 0;
      if (Number.isFinite(p) && p > 0) {
        running += p;
        cdf[cursor] = running / totalMass;
        homeGoals[cursor] = h;
        awayGoals[cursor] = a;
        cursor++;
      }
    }
  }

  // Garante fechamento numérico exato em 1.0 na última célula válida
  cdf[count - 1] = 1.0;
  const { guideLo, guideHi } = buildCdfGuide(cdf);

  return {
    cdf,
    homeGoals,
    awayGoals,
    guideLo,
    guideHi,
    totalMass,
  };
}

/**
 * Pré-calcula as 4 CDFs (incondicional, HOME, DRAW e AWAY) a partir da matriz
 * Dixon-Coles achatada em row-major (`h * (maxGoals + 1) + a`).
 */
export function buildMatchCdfs(
  scoreProbs: readonly number[],
  maxGoals: number,
  matchId = 0,
  homeIdx = 0,
  awayIdx = 1,
): PrecomputedMatchCdfs {
  const nCols = maxGoals + 1;
  const expectedLen = nCols * nCols;
  if (scoreProbs.length !== expectedLen) {
    throw new Error(
      `score_probs inválido para partida ${matchId}: tamanho ${scoreProbs.length} != ${expectedLen}.`,
    );
  }

  return {
    matchId,
    homeIdx,
    awayIdx,
    unconditional: buildFilteredCdf(scoreProbs, nCols, () => true, 0, 0),
    home: buildFilteredCdf(scoreProbs, nCols, (h, a) => h > a, 1, 0),
    draw: buildFilteredCdf(scoreProbs, nCols, (h, a) => h === a, 0, 0),
    away: buildFilteredCdf(scoreProbs, nCols, (h, a) => h < a, 0, 1),
  };
}

/**
 * Amostra um placar `(homeGoals, awayGoals)` de uma CDF via busca binária
 * equivalente a `np.searchsorted(cdf, u, side="right")`.
 */
export function sampleFromCdf(
  scoreCdf: ScoreCdf,
  u: number,
): { homeGoals: number; awayGoals: number } {
  const cdf = scoreCdf.cdf;
  const clampedU = u < 0 ? 0 : u >= 1 ? 1 - Number.EPSILON : u;
  const bucket = (clampedU * CDF_GUIDE_BUCKETS) | 0;
  let lo = scoreCdf.guideLo[bucket]!;
  let hi = scoreCdf.guideHi[bucket]!;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cdf[mid]! <= u) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return {
    homeGoals: scoreCdf.homeGoals[lo]!,
    awayGoals: scoreCdf.awayGoals[lo]!,
  };
}

/**
 * Ordena os índices dos clubes pelos critérios oficiais da CBF:
 * Pontos > Vitórias > Saldo de Gols > Gols Pró > desempate residual (`tieNoise` ou índice).
 *
 * Retorna `order` onde `order[pos]` é o índice do clube na posição `pos` (0 = campeão).
 */
export function rankStandingsCbf(
  points: Int32Array,
  wins: Int32Array,
  gf: Int32Array,
  ga: Int32Array,
  tieNoise?: Uint32Array | null,
  outOrder?: Int32Array,
): Int32Array {
  const nTeams = points.length;
  const order = outOrder && outOrder.length === nTeams ? outOrder : new Int32Array(nTeams);
  for (let i = 0; i < nTeams; i++) {
    order[i] = i;
  }

  // Insertion sort em L1: ideal para nTeams = 20 (especialmente tabelas quase ordenadas)
  for (let i = 1; i < nTeams; i++) {
    const key = order[i]!;
    const keyPts = points[key]!;
    const keyWins = wins[key]!;
    const keyGd = gf[key]! - ga[key]!;
    const keyGf = gf[key]!;
    const keyNoise = tieNoise ? tieNoise[key]! : 0;

    let j = i - 1;
    while (j >= 0) {
      const cur = order[j]!;
      let keyAhead = false;

      const curPts = points[cur]!;
      if (keyPts !== curPts) {
        keyAhead = keyPts > curPts;
      } else {
        const curWins = wins[cur]!;
        if (keyWins !== curWins) {
          keyAhead = keyWins > curWins;
        } else {
          const curGd = gf[cur]! - ga[cur]!;
          if (keyGd !== curGd) {
            keyAhead = keyGd > curGd;
          } else {
            const curGf = gf[cur]!;
            if (keyGf !== curGf) {
              keyAhead = keyGf > curGf;
            } else if (tieNoise) {
              const curNoise = tieNoise[cur]!;
              if (keyNoise !== curNoise) {
                keyAhead = keyNoise > curNoise;
              } else {
                keyAhead = key < cur;
              }
            } else {
              keyAhead = key < cur;
            }
          }
        }
      }

      if (!keyAhead) break;
      order[j + 1] = cur;
      j--;
    }

    order[j + 1] = key;
  }

  return order;
}

function valueAtSortedIndex(
  hist: Int32Array,
  offset: number,
  length: number,
  minVal: number,
  targetIdx: number,
): number {
  let cumulative = 0;
  for (let b = 0; b < length; b++) {
    cumulative += hist[offset + b]!;
    if (cumulative > targetIdx) {
      return minVal + b;
    }
  }
  return minVal + length - 1;
}

function percentileFromHistogram(
  hist: Int32Array,
  offset: number,
  length: number,
  minVal: number,
  totalCount: number,
  q: number,
): number {
  if (totalCount <= 0) return minVal;
  if (totalCount === 1) {
    return valueAtSortedIndex(hist, offset, length, minVal, 0);
  }
  const virtualIdx = (q / 100) * (totalCount - 1);
  const lo = Math.floor(virtualIdx);
  const hi = Math.ceil(virtualIdx);
  const loVal = valueAtSortedIndex(hist, offset, length, minVal, lo);
  if (lo === hi) return loVal;
  const hiVal = valueAtSortedIndex(hist, offset, length, minVal, hi);
  return loVal + (virtualIdx - lo) * (hiVal - loVal);
}

function normalizeExactGoal(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Placar exato inválido: esperado inteiro não negativo, recebido ${value}.`);
  }
  return Math.trunc(value);
}

/**
 * Motor Monte Carlo puro em TypeScript com TypedArrays, 4 CDFs pré-calculadas
 * por partida e Common Random Numbers (CRN) rigoroso por `(simulação, partida)`.
 */
export class MonteCarloEngine {
  readonly payload: SimulatorPayload;
  readonly nSimulations: number;
  readonly seed: number;
  readonly matchCdfs: readonly PrecomputedMatchCdfs[];
  readonly baseline: SimulationOutput;

  private readonly nTeams: number;
  private readonly nMatches: number;
  private readonly basePoints: Int32Array;
  private readonly baseWins: Int32Array;
  private readonly baseGf: Int32Array;
  private readonly baseGa: Int32Array;
  private readonly matchHomeIdx: Int32Array;
  private readonly matchAwayIdx: Int32Array;
  private readonly histStride: number;

  // Buffers reutilizáveis para evitar pressão no GC entre simulações interativas
  private readonly workPoints: Int32Array;
  private readonly workWins: Int32Array;
  private readonly workGf: Int32Array;
  private readonly workGa: Int32Array;
  private readonly workOrder: Int32Array;
  private readonly workTieNoise: Uint32Array;
  private readonly workPositionCounts: Int32Array;
  private readonly workPointsSum: Float64Array;
  private readonly workPointsHist: Int32Array;
  private readonly effBasePoints: Int32Array;
  private readonly effBaseWins: Int32Array;
  private readonly effBaseGf: Int32Array;
  private readonly effBaseGa: Int32Array;

  private readonly baselineSummaries: RawTeamSummary[];

  constructor(payload: SimulatorPayload, options: MonteCarloOptions = {}) {
    const simulations = options.simulations ?? payload.default_simulations;
    if (!Number.isInteger(simulations) || simulations <= 0) {
      throw new RangeError(`Número de simulações deve ser inteiro positivo, recebido ${simulations}.`);
    }

    this.payload = payload;
    this.nSimulations = simulations;
    this.seed = options.seed ?? DEFAULT_SEED;
    this.nTeams = payload.teams.length;
    this.nMatches = payload.matches.length;

    this.basePoints = new Int32Array(this.nTeams);
    this.baseWins = new Int32Array(this.nTeams);
    this.baseGf = new Int32Array(this.nTeams);
    this.baseGa = new Int32Array(this.nTeams);

    for (let i = 0; i < this.nTeams; i++) {
      const team = payload.teams[i]!;
      this.basePoints[i] = team.points;
      this.baseWins[i] = team.wins;
      this.baseGf[i] = team.gf;
      this.baseGa[i] = team.ga;
    }

    this.matchHomeIdx = new Int32Array(this.nMatches);
    this.matchAwayIdx = new Int32Array(this.nMatches);
    const remainingPerTeam = new Int32Array(this.nTeams);
    const precomputed: PrecomputedMatchCdfs[] = new Array(this.nMatches);

    for (let m = 0; m < this.nMatches; m++) {
      const match = payload.matches[m]!;
      this.matchHomeIdx[m] = match.home_idx;
      this.matchAwayIdx[m] = match.away_idx;
      remainingPerTeam[match.home_idx] = (remainingPerTeam[match.home_idx] ?? 0) + 1;
      remainingPerTeam[match.away_idx] = (remainingPerTeam[match.away_idx] ?? 0) + 1;
      precomputed[m] = buildMatchCdfs(
        match.score_probs,
        payload.max_goals,
        match.id,
        match.home_idx,
        match.away_idx,
      );
    }
    this.matchCdfs = precomputed;

    let maxRemaining = 0;
    for (let t = 0; t < this.nTeams; t++) {
      const rem = remainingPerTeam[t]!;
      if (rem > maxRemaining) maxRemaining = rem;
    }
    // Cada jogo restante rende 0, 1 ou 3 pontos: ganho máximo = 3 * maxRemaining
    this.histStride = maxRemaining * 3 + 1;

    this.workPoints = new Int32Array(this.nTeams);
    this.workWins = new Int32Array(this.nTeams);
    this.workGf = new Int32Array(this.nTeams);
    this.workGa = new Int32Array(this.nTeams);
    this.workOrder = new Int32Array(this.nTeams);
    this.workTieNoise = new Uint32Array(this.nTeams);
    this.workPositionCounts = new Int32Array(this.nTeams * this.nTeams);
    this.workPointsSum = new Float64Array(this.nTeams);
    this.workPointsHist = new Int32Array(this.nTeams * this.histStride);
    this.effBasePoints = new Int32Array(this.nTeams);
    this.effBaseWins = new Int32Array(this.nTeams);
    this.effBaseGf = new Int32Array(this.nTeams);
    this.effBaseGa = new Int32Array(this.nTeams);

    // Calcula cenário base (0 travas) uma única vez na inicialização
    const baseStart = nowMs();
    this.baselineSummaries = this.runRaw({});
    const baseDuration = nowMs() - baseStart;

    this.baseline = this.formatOutput(this.baselineSummaries, baseDuration, 0);
  }

  /**
   * Executa `nSimulations` cenários aplicando o mapa de travas informado com CRN rigoroso.
   * Cada partida consome exatamente um sorteio do PRNG por simulação, esteja travada ou não.
   */
  simulate(locks: MatchLockMap = {}): SimulationOutput {
    const start = nowMs();
    let lockedCount = 0;
    for (let m = 0; m < this.nMatches; m++) {
      const matchId = this.payload.matches[m]!.id;
      if (locks[matchId] !== undefined) {
        lockedCount++;
      }
    }

    const summaries = this.runRaw(locks);
    const durationMs = nowMs() - start;
    return this.formatOutput(summaries, durationMs, lockedCount);
  }

  private runRaw(locks: MatchLockMap): RawTeamSummary[] {
    const nTeams = this.nTeams;
    const nMatches = this.nMatches;
    const nSims = this.nSimulations;
    const histStride = this.histStride;

    const effPts = this.effBasePoints;
    const effWins = this.effBaseWins;
    const effGf = this.effBaseGf;
    const effGa = this.effBaseGa;

    effPts.set(this.basePoints);
    effWins.set(this.baseWins);
    effGf.set(this.baseGf);
    effGa.set(this.baseGa);

    const isExact = new Uint8Array(nMatches);
    const activeCdfs: ScoreCdf[] = new Array(nMatches);
    const homeIdxArr = this.matchHomeIdx;
    const awayIdxArr = this.matchAwayIdx;

    // Resolve travas uma única vez antes do loop de 10.000 cenários
    for (let m = 0; m < nMatches; m++) {
      const pre = this.matchCdfs[m]!;
      const lock = locks[pre.matchId];

      if (!lock) {
        activeCdfs[m] = pre.unconditional;
      } else if (lock.kind === 'outcome') {
        if (lock.outcome === 'HOME') {
          activeCdfs[m] = pre.home;
        } else if (lock.outcome === 'DRAW') {
          activeCdfs[m] = pre.draw;
        } else {
          activeCdfs[m] = pre.away;
        }
      } else {
        // Placar exato: aplica uma vez sobre a base efetiva; no loop apenas avança o PRNG (CRN)
        isExact[m] = 1;
        activeCdfs[m] = pre.unconditional;

        const hg = normalizeExactGoal(lock.homeGoals);
        const ag = normalizeExactGoal(lock.awayGoals);
        const h = homeIdxArr[m]!;
        const a = awayIdxArr[m]!;

        effGf[h] = effGf[h]! + hg;
        effGa[h] = effGa[h]! + ag;
        effGf[a] = effGf[a]! + ag;
        effGa[a] = effGa[a]! + hg;

        if (hg > ag) {
          effPts[h] = effPts[h]! + 3;
          effWins[h] = effWins[h]! + 1;
        } else if (hg < ag) {
          effPts[a] = effPts[a]! + 3;
          effWins[a] = effWins[a]! + 1;
        } else {
          effPts[h] = effPts[h]! + 1;
          effPts[a] = effPts[a]! + 1;
        }
      }
    }

    const pts = this.workPoints;
    const wins = this.workWins;
    const gf = this.workGf;
    const ga = this.workGa;
    const order = this.workOrder;
    const tieNoise = this.workTieNoise;
    const posCounts = this.workPositionCounts;
    const ptsSum = this.workPointsSum;
    const ptsHist = this.workPointsHist;
    const basePoints = this.basePoints;

    posCounts.fill(0);
    ptsSum.fill(0);
    ptsHist.fill(0);

    // Estado local do PRNG xoshiro128** (em registradores no hot loop)
    let [s0, s1, s2, s3] = initXoshiro128State(this.seed);

    for (let sim = 0; sim < nSims; sim++) {
      pts.set(effPts);
      wins.set(effWins);
      gf.set(effGf);
      ga.set(effGa);

      for (let m = 0; m < nMatches; m++) {
        // CRN rigoroso: avança o PRNG exatamente 1 passo por partida, travada ou não
        const r1 = Math.imul(s1, 5);
        const randU32 = Math.imul((r1 << 7) | (r1 >>> 25), 9) >>> 0;
        const tVal = s1 << 9;
        s2 ^= s0;
        s3 ^= s1;
        s1 ^= s2;
        s0 ^= s3;
        s2 ^= tVal;
        s3 = (s3 << 11) | (s3 >>> 21);

        if (isExact[m] === 1) {
          continue;
        }

        const u = randU32 * UINT32_TO_FLOAT;
        const scoreCdf = activeCdfs[m]!;
        const bucket = randU32 >>> 26; // (randU32 / 2^32) * 64 = top 6 bits!
        let lo = scoreCdf.guideLo[bucket]!;
        let hi = scoreCdf.guideHi[bucket]!;
        if (lo < hi) {
          const cdf = scoreCdf.cdf;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (cdf[mid]! <= u) {
              lo = mid + 1;
            } else {
              hi = mid;
            }
          }
        }

        const hg = scoreCdf.homeGoals[lo]!;
        const ag = scoreCdf.awayGoals[lo]!;
        const h = homeIdxArr[m]!;
        const a = awayIdxArr[m]!;

        gf[h] = gf[h]! + hg;
        ga[h] = ga[h]! + ag;
        gf[a] = gf[a]! + ag;
        ga[a] = ga[a]! + hg;

        if (hg > ag) {
          pts[h] = pts[h]! + 3;
          wins[h] = wins[h]! + 1;
        } else if (hg < ag) {
          pts[a] = pts[a]! + 3;
          wins[a] = wins[a]! + 1;
        } else {
          pts[h] = pts[h]! + 1;
          pts[a] = pts[a]! + 1;
        }
      }

      // Desempate residual CRN por clube (consome exatamente nTeams passos por simulação)
      for (let t = 0; t < nTeams; t++) {
        const r1 = Math.imul(s1, 5);
        const randU32 = Math.imul((r1 << 7) | (r1 >>> 25), 9) >>> 0;
        const tVal = s1 << 9;
        s2 ^= s0;
        s3 ^= s1;
        s1 ^= s2;
        s0 ^= s3;
        s2 ^= tVal;
        s3 = (s3 << 11) | (s3 >>> 21);
        tieNoise[t] = randU32;
      }

      rankStandingsCbf(pts, wins, gf, ga, tieNoise, order);

      for (let pos = 0; pos < nTeams; pos++) {
        const teamIdx = order[pos]!;
        const cellIdx = teamIdx * nTeams + pos;
        posCounts[cellIdx] = posCounts[cellIdx]! + 1;
      }

      for (let t = 0; t < nTeams; t++) {
        const finalPts = pts[t]!;
        ptsSum[t] = ptsSum[t]! + finalPts;
        const gain = finalPts - basePoints[t]!;
        const histIdx = t * histStride + gain;
        ptsHist[histIdx] = ptsHist[histIdx]! + 1;
      }
    }

    const invSims = 1 / nSims;
    const g4End = Math.min(4, nTeams);
    const g6End = Math.min(6, nTeams);
    const z4Start = Math.max(0, nTeams - 4);

    const summaries: RawTeamSummary[] = new Array(nTeams);

    for (let t = 0; t < nTeams; t++) {
      const rowOffset = t * nTeams;
      const positionProbs = new Array<number>(nTeams);
      let probG4 = 0;
      let probG6 = 0;
      let probZ4 = 0;
      let expectedRank = 0;

      for (let pos = 0; pos < nTeams; pos++) {
        const p = posCounts[rowOffset + pos]! * invSims;
        positionProbs[pos] = p;
        expectedRank += p * (pos + 1);
        if (pos < g4End) probG4 += p;
        if (pos < g6End) probG6 += p;
        if (pos >= z4Start) probZ4 += p;
      }

      const histOffset = t * histStride;
      const minPts = basePoints[t]!;

      summaries[t] = {
        projectedRank: t + 1,
        expectedRank,
        expectedPoints: ptsSum[t]! * invSims,
        pointsP10: percentileFromHistogram(ptsHist, histOffset, histStride, minPts, nSims, 10),
        pointsP50: percentileFromHistogram(ptsHist, histOffset, histStride, minPts, nSims, 50),
        pointsP90: percentileFromHistogram(ptsHist, histOffset, histStride, minPts, nSims, 90),
        probTitle: positionProbs[0] ?? 0,
        probG4,
        probG6,
        probZ4,
        positionProbs,
      };
    }

    // Ranking projetado idêntico ao motor Python: maior Pts Esperados -> menor posição média -> idx
    const projectedOrder = Array.from({ length: nTeams }, (_, i) => i).sort((a, b) => {
      const sa = summaries[a]!;
      const sb = summaries[b]!;
      if (sb.expectedPoints !== sa.expectedPoints) {
        return sb.expectedPoints - sa.expectedPoints;
      }
      if (sa.expectedRank !== sb.expectedRank) {
        return sa.expectedRank - sb.expectedRank;
      }
      return a - b;
    });

    for (let r = 0; r < projectedOrder.length; r++) {
      const teamIdx = projectedOrder[r]!;
      summaries[teamIdx]!.projectedRank = r + 1;
    }

    return summaries;
  }

  private formatOutput(
    summaries: RawTeamSummary[],
    durationMs: number,
    lockedMatchCount: number,
  ): SimulationOutput {
    const teams: SimulatedTeamResult[] = new Array(this.nTeams);

    for (let t = 0; t < this.nTeams; t++) {
      const meta = this.payload.teams[t]!;
      const cur = summaries[t]!;
      const base = this.baselineSummaries[t]!;

      teams[t] = {
        idx: meta.idx,
        id: meta.id,
        shortName: meta.short_name,
        tla: meta.tla,
        crest: meta.crest,
        projectedRank: cur.projectedRank,
        baseProjectedRank: base.projectedRank,
        expectedRank: cur.expectedRank,
        expectedPoints: cur.expectedPoints,
        baseExpectedPoints: base.expectedPoints,
        deltaExpectedPoints: cur.expectedPoints - base.expectedPoints,
        pointsP10: cur.pointsP10,
        pointsP50: cur.pointsP50,
        pointsP90: cur.pointsP90,
        probTitle: cur.probTitle,
        probG4: cur.probG4,
        probG6: cur.probG6,
        probZ4: cur.probZ4,
        baseProbTitle: base.probTitle,
        baseProbG4: base.probG4,
        baseProbG6: base.probG6,
        baseProbZ4: base.probZ4,
        deltaTitlePp: (cur.probTitle - base.probTitle) * 100,
        deltaG4Pp: (cur.probG4 - base.probG4) * 100,
        deltaG6Pp: (cur.probG6 - base.probG6) * 100,
        deltaZ4Pp: (cur.probZ4 - base.probZ4) * 100,
        positionProbs: cur.positionProbs,
        basePositionProbs: base.positionProbs,
      };
    }

    return {
      simulations: this.nSimulations,
      seed: this.seed,
      durationMs,
      lockedMatchCount,
      teams,
    };
  }
}
