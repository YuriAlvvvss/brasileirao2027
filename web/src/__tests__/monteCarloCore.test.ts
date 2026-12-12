import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LatestPayload, SimulatorPayload } from '../types/contracts';
import {
  MonteCarloEngine,
  buildMatchCdfs,
  rankStandingsCbf,
  sampleFromCdf,
  type MatchLockMap,
} from '../lib/monteCarloCore';

const DATA_DIR = resolve(__dirname, '../../public/data');

function loadRealSimulator(): SimulatorPayload {
  return JSON.parse(readFileSync(resolve(DATA_DIR, 'simulator.json'), 'utf8')) as SimulatorPayload;
}

function loadRealLatest(): LatestPayload {
  return JSON.parse(readFileSync(resolve(DATA_DIR, 'latest.json'), 'utf8')) as LatestPayload;
}

function makeUniformScoreProbs(maxGoals = 7): number[] {
  const len = (maxGoals + 1) * (maxGoals + 1);
  return Array.from({ length: len }, () => 1 / len);
}

describe('Critérios oficiais de desempate da CBF (P > V > SG > GP)', () => {
  it('ordena corretamente por Pontos > Vitórias > Saldo de Gols > Gols Pró em tabela sintética', () => {
    // 5 clubes desenhados para testar cada critério isoladamente:
    // idx 0: 50 pts (líder isolado por Pontos, mesmo com menos vitórias e pior saldo)
    // idx 1: 45 pts, 14 V, SG +5, GP 30 (2º por Vitórias)
    // idx 2: 45 pts, 13 V, SG +12, GP 40 (3º: perde no V para idx 1, vence no SG sobre idx 3 e 4)
    // idx 3: 45 pts, 13 V, SG +8, GP 38 (4º: empata P/V/SG com idx 4, vence no GP 38 > 32)
    // idx 4: 45 pts, 13 V, SG +8, GP 32 (5º: perde no GP para idx 3)
    const points = Int32Array.from([50, 45, 45, 45, 45]);
    const wins = Int32Array.from([12, 14, 13, 13, 13]);
    const gf = Int32Array.from([25, 30, 40, 38, 32]);
    const ga = Int32Array.from([30, 25, 28, 30, 24]);

    const order = rankStandingsCbf(points, wins, gf, ga, null);
    expect(Array.from(order)).toEqual([0, 1, 2, 3, 4]);

    // Mesmos clubes embaralhados para garantir independência da ordem inicial dos índices
    const permPoints = Int32Array.from([45, 45, 50, 45, 45]);
    const permWins = Int32Array.from([13, 13, 12, 14, 13]);
    const permGf = Int32Array.from([32, 40, 25, 30, 38]);
    const permGa = Int32Array.from([24, 28, 30, 25, 30]);

    const permOrder = rankStandingsCbf(permPoints, permWins, permGf, permGa, null);
    expect(Array.from(permOrder)).toEqual([2, 3, 1, 4, 0]);
  });

  it('usa o desempate residual (tieNoise) apenas quando P, V, SG e GP são idênticos', () => {
    const points = Int32Array.from([40, 40, 40]);
    const wins = Int32Array.from([11, 11, 11]);
    const gf = Int32Array.from([30, 30, 30]);
    const ga = Int32Array.from([25, 25, 25]);
    const tieNoise = Uint32Array.from([100, 999, 500]);

    const order = rankStandingsCbf(points, wins, gf, ga, tieNoise);
    expect(Array.from(order)).toEqual([1, 2, 0]);
  });

  it('aplica critérios CBF ponta a ponta no MonteCarloEngine com placar exato determinístico', () => {
    // Dois clubes começam empatados com 60 pts, 18 V, SG +20, GP 50:GC 30,
    // e jogam contra dois adversários fracos na última rodada.
    const syntheticPayload: SimulatorPayload = {
      schema_version: '1.0',
      generated_at: '2026-11-01T00:00:00Z',
      target_season: 2026,
      cutoff_round: 37,
      as_of_utc: '2026-11-01T00:00:00Z',
      default_simulations: 500,
      max_goals: 7,
      teams: [
        {
          idx: 0,
          id: 1,
          short_name: 'Clube A',
          tla: 'CLA',
          crest: '',
          played: 37,
          points: 60,
          wins: 18,
          draws: 6,
          losses: 13,
          gf: 50,
          ga: 30,
        },
        {
          idx: 1,
          id: 2,
          short_name: 'Clube B',
          tla: 'CLB',
          crest: '',
          played: 37,
          points: 60,
          wins: 18,
          draws: 6,
          losses: 13,
          gf: 50,
          ga: 30,
        },
        {
          idx: 2,
          id: 3,
          short_name: 'Clube C',
          tla: 'CLC',
          crest: '',
          played: 37,
          points: 30,
          wins: 8,
          draws: 6,
          losses: 23,
          gf: 25,
          ga: 50,
        },
        {
          idx: 3,
          id: 4,
          short_name: 'Clube D',
          tla: 'CLD',
          crest: '',
          played: 37,
          points: 30,
          wins: 8,
          draws: 6,
          losses: 23,
          gf: 25,
          ga: 50,
        },
      ],
      matches: [
        {
          id: 1001,
          matchday: 38,
          utc_date: '2026-12-06T19:00:00Z',
          is_postponed: false,
          home_idx: 0,
          away_idx: 2,
          expected_goals: [1.5, 1.0],
          probs_1x2: [0.4375, 0.125, 0.4375],
          score_probs: makeUniformScoreProbs(7),
        },
        {
          id: 1002,
          matchday: 38,
          utc_date: '2026-12-06T19:00:00Z',
          is_postponed: false,
          home_idx: 1,
          away_idx: 3,
          expected_goals: [1.5, 1.0],
          probs_1x2: [0.4375, 0.125, 0.4375],
          score_probs: makeUniformScoreProbs(7),
        },
      ],
    };

    const engine = new MonteCarloEngine(syntheticPayload, { simulations: 500, seed: 2026 });

    // Caso 1: Desempate por GP (Clube A vence 2x0 -> SG +22, GP 52; Clube B vence 4x2 -> SG +22, GP 54)
    const gpResult = engine.simulate({
      1001: { kind: 'score', homeGoals: 2, awayGoals: 0 },
      1002: { kind: 'score', homeGoals: 4, awayGoals: 2 },
    });
    expect(gpResult.teams[1]!.probTitle).toBe(1);
    expect(gpResult.teams[0]!.probTitle).toBe(0);
    expect(gpResult.teams[1]!.expectedPoints).toBe(63);
    expect(gpResult.teams[0]!.expectedPoints).toBe(63);

    // Caso 2: Desempate por SG (Clube A vence 3x0 -> SG +23; Clube B vence 4x2 -> SG +22)
    const sgResult = engine.simulate({
      1001: { kind: 'score', homeGoals: 3, awayGoals: 0 },
      1002: { kind: 'score', homeGoals: 4, awayGoals: 2 },
    });
    expect(sgResult.teams[0]!.probTitle).toBe(1);
    expect(sgResult.teams[1]!.probTitle).toBe(0);
  });
});

describe('Paridade contra latest.json com dados reais (0 travas)', () => {
  const simulator = loadRealSimulator();
  const latest = loadRealLatest();
  const engine = new MonteCarloEngine(simulator, { simulations: 10_000, seed: 2026 });

  it('fecha exatamente nas somas esperadas (100% Título, 400% G4, 600% G6, 400% Z4) e matriz duplamente estocástica', () => {
    const out = engine.baseline;
    expect(out.teams).toHaveLength(20);
    expect(out.lockedMatchCount).toBe(0);

    const sumTitle = out.teams.reduce((acc, t) => acc + t.probTitle, 0);
    const sumG4 = out.teams.reduce((acc, t) => acc + t.probG4, 0);
    const sumG6 = out.teams.reduce((acc, t) => acc + t.probG6, 0);
    const sumZ4 = out.teams.reduce((acc, t) => acc + t.probZ4, 0);

    expect(sumTitle).toBeCloseTo(1.0, 9);
    expect(sumG4).toBeCloseTo(4.0, 9);
    expect(sumG6).toBeCloseTo(6.0, 9);
    expect(sumZ4).toBeCloseTo(4.0, 9);

    // Cada clube soma 1.0 nas 20 posições
    for (const team of out.teams) {
      expect(team.positionProbs).toHaveLength(20);
      const rowSum = team.positionProbs.reduce((acc, p) => acc + p, 0);
      expect(rowSum).toBeCloseTo(1.0, 9);
      expect(team.pointsP10).toBeLessThanOrEqual(team.pointsP50);
      expect(team.pointsP50).toBeLessThanOrEqual(team.pointsP90);
    }

    // Cada posição (1º ao 20º) soma 1.0 entre os 20 clubes
    for (let pos = 0; pos < 20; pos++) {
      const colSum = out.teams.reduce((acc, t) => acc + t.positionProbs[pos]!, 0);
      expect(colSum).toBeCloseTo(1.0, 9);
    }
  });

  it('mantém paridade estatística estreita frente ao motor Python em latest.json (apenas ruído Monte Carlo)', () => {
    const latestById = new Map(latest.teams.map((t) => [t.id, t]));
    let maxZoneDiff = 0;
    let maxPtsDiff = 0;

    for (const tsTeam of engine.baseline.teams) {
      const pyTeam = latestById.get(tsTeam.id);
      expect(pyTeam).toBeDefined();
      if (!pyTeam) continue;

      const diffs = [
        Math.abs(tsTeam.probTitle - pyTeam.projections.prob_title),
        Math.abs(tsTeam.probG4 - pyTeam.projections.prob_g4),
        Math.abs(tsTeam.probG6 - pyTeam.projections.prob_g6),
        Math.abs(tsTeam.probZ4 - pyTeam.projections.prob_z4),
      ];
      for (const d of diffs) {
        if (d > maxZoneDiff) maxZoneDiff = d;
      }

      const ptsDiff = Math.abs(tsTeam.expectedPoints - pyTeam.projections.expected_points);
      if (ptsDiff > maxPtsDiff) maxPtsDiff = ptsDiff;
    }

    // Para duas execuções independentes de N = 10.000, SE_diff <= 0.71 pp -> 3.5*SE ~ 2.5 pp
    expect(maxZoneDiff).toBeLessThan(0.025);
    expect(maxPtsDiff).toBeLessThan(0.35);
  });
});

describe('Amostragem condicional válida (HOME / DRAW / AWAY)', () => {
  const simulator = loadRealSimulator();

  it('gera exclusivamente placares compatíveis com o desfecho escolhido para todas as partidas restantes reais', () => {
    const sampleQuantiles = [0, 1e-9, 0.05, 0.25, 0.5, 0.75, 0.95, 0.9999999];

    for (const match of simulator.matches) {
      const cdfs = buildMatchCdfs(
        match.score_probs,
        simulator.max_goals,
        match.id,
        match.home_idx,
        match.away_idx,
      );

      // Soma das massas originais fecha em 1.0 e bate com probs_1x2
      expect(cdfs.home.totalMass + cdfs.draw.totalMass + cdfs.away.totalMass).toBeCloseTo(1.0, 5);
      expect(cdfs.home.totalMass).toBeCloseTo(match.probs_1x2[0], 4);
      expect(cdfs.draw.totalMass).toBeCloseTo(match.probs_1x2[1], 4);
      expect(cdfs.away.totalMass).toBeCloseTo(match.probs_1x2[2], 4);

      for (const u of sampleQuantiles) {
        const homeSample = sampleFromCdf(cdfs.home, u);
        expect(homeSample.homeGoals).toBeGreaterThan(homeSample.awayGoals);

        const drawSample = sampleFromCdf(cdfs.draw, u);
        expect(drawSample.homeGoals).toBe(drawSample.awayGoals);

        const awaySample = sampleFromCdf(cdfs.away, u);
        expect(awaySample.homeGoals).toBeLessThan(awaySample.awayGoals);
      }
    }
  });

  it('mantém distribuição condicional realista de gols ao travar HOME, DRAW e AWAY na simulação', () => {
    const match = simulator.matches[0] ?? {
      id: 999_001,
      matchday: 1,
      utc_date: '2027-04-04T19:00:00Z',
      is_postponed: false,
      home_idx: 0,
      away_idx: 1,
      expected_goals: [1.45, 1.05] as [number, number],
      probs_1x2: [0.4375, 0.125, 0.4375] as [number, number, number],
      score_probs: makeUniformScoreProbs(simulator.max_goals),
    };
    const home = simulator.teams[match.home_idx]!;
    const away = simulator.teams[match.away_idx]!;

    // Isola 1 partida em um payload mínimo para inspecionar diretamente o ganho exato de pontos
    const singleMatchPayload: SimulatorPayload = {
      ...simulator,
      matches: [match],
    };
    const engine = new MonteCarloEngine(singleMatchPayload, { simulations: 5_000, seed: 2026 });

    const homeWin = engine.simulate({ [match.id]: { kind: 'outcome', outcome: 'HOME' } });
    expect(homeWin.teams[match.home_idx]!.expectedPoints).toBe(home.points + 3);
    expect(homeWin.teams[match.away_idx]!.expectedPoints).toBe(away.points);

    const draw = engine.simulate({ [match.id]: { kind: 'outcome', outcome: 'DRAW' } });
    expect(draw.teams[match.home_idx]!.expectedPoints).toBe(home.points + 1);
    expect(draw.teams[match.away_idx]!.expectedPoints).toBe(away.points + 1);

    const awayWin = engine.simulate({ [match.id]: { kind: 'outcome', outcome: 'AWAY' } });
    expect(awayWin.teams[match.home_idx]!.expectedPoints).toBe(home.points);
    expect(awayWin.teams[match.away_idx]!.expectedPoints).toBe(away.points + 3);
  });

  it('trata graciosamente CDF condicional com massa zero em caso sintético extremo', () => {
    const onlyHome = new Array<number>(64).fill(0);
    onlyHome[1 * 8 + 0] = 1.0; // 100% 1x0
    const cdfs = buildMatchCdfs(onlyHome, 7, 999, 0, 1);

    const drawSample = sampleFromCdf(cdfs.draw, 0.5);
    expect(drawSample.homeGoals).toBe(drawSample.awayGoals);

    const awaySample = sampleFromCdf(cdfs.away, 0.5);
    expect(awaySample.homeGoals).toBeLessThan(awaySample.awayGoals);
  });
});

function buildPreseasonRoundZeroPayload(maxGoals = 7): SimulatorPayload {
  const scoreProbs = makeUniformScoreProbs(maxGoals);
  const teams = Array.from({ length: 20 }, (_, idx) => ({
    idx,
    id: 100 + idx,
    short_name: `Clube ${String(idx + 1).padStart(2, '0')}`,
    tla: `C${String(idx + 1).padStart(2, '0')}`,
    crest: '',
    played: 0,
    points: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    gf: 0,
    ga: 0,
  }));

  // Gera calendário completo turno e returno (38 rodadas, 380 jogos)
  const fixed = 0;
  const rotating = Array.from({ length: 19 }, (_, i) => i + 1);
  const firstLeg: Array<Array<[number, number]>> = [];
  for (let r = 0; r < 19; r++) {
    const pairs: Array<[number, number]> = [];
    pairs.push(r % 2 === 0 ? [fixed, rotating[0]!] : [rotating[0]!, fixed]);
    for (let i = 1; i < 10; i++) {
      const t1 = rotating[i]!;
      const t2 = rotating[19 - i]!;
      pairs.push((r + i) % 2 === 0 ? [t1, t2] : [t2, t1]);
    }
    firstLeg.push(pairs);
    rotating.unshift(rotating.pop()!);
  }
  const allRounds = [
    ...firstLeg,
    ...firstLeg.map((pairs) => pairs.map(([h, a]) => [a, h] as [number, number])),
  ];

  let matchId = 20_000;
  const matches = allRounds.flatMap((pairs, rIdx) =>
    pairs.map(([homeIdx, awayIdx]) => ({
      id: matchId++,
      matchday: rIdx + 1,
      utc_date: `2027-04-${String((rIdx % 28) + 1).padStart(2, '0')}T19:00:00Z`,
      is_postponed: false,
      home_idx: homeIdx,
      away_idx: awayIdx,
      expected_goals: [1.35, 1.05] as [number, number],
      probs_1x2: [0.4375, 0.125, 0.4375] as [number, number, number],
      score_probs: scoreProbs,
    })),
  );

  return {
    schema_version: '1.0',
    generated_at: '2027-03-15T09:00:00Z',
    target_season: 2027,
    cutoff_round: 0,
    as_of_utc: '2027-04-03T18:00:00Z',
    default_simulations: 2_000,
    max_goals: maxGoals,
    teams,
    matches,
  };
}

function buildDisconnectedLateSeasonPayload(): SimulatorPayload {
  const scoreProbs = makeUniformScoreProbs(7);
  // 20 clubes na R36 (2 rodadas restantes): topo (0, 1) com 72 pts e lanternas (18, 19) com 22 pts
  const basePts = [
    72, 72, 60, 58, 56, 54, 50, 48, 46, 44, 42, 41, 40, 39, 38, 36, 32, 30, 22, 22,
  ];
  const teams = basePts.map((pts, idx) => ({
    idx,
    id: 500 + idx,
    short_name: `Clube ${idx + 1}`,
    tla: `T${String(idx + 1).padStart(2, '0')}`,
    crest: '',
    played: 36,
    points: pts,
    wins: Math.floor(pts / 3),
    draws: pts % 3,
    losses: 36 - Math.floor(pts / 3) - (pts % 3),
    gf: 45 - idx,
    ga: 25 + idx,
  }));

  return {
    schema_version: '1.0',
    generated_at: '2026-11-25T09:00:00Z',
    target_season: 2026,
    cutoff_round: 36,
    as_of_utc: '2026-11-25T03:00:00Z',
    default_simulations: 5_000,
    max_goals: 7,
    teams,
    matches: [
      // Confronto direto pelo título (idx 0 x idx 1)
      {
        id: 7001,
        matchday: 37,
        utc_date: '2026-11-29T19:00:00Z',
        is_postponed: false,
        home_idx: 0,
        away_idx: 1,
        expected_goals: [1.5, 1.3],
        probs_1x2: [0.4375, 0.125, 0.4375],
        score_probs: scoreProbs,
      },
      // Confronto isolado na lanterna (idx 18 x idx 19)
      {
        id: 7002,
        matchday: 37,
        utc_date: '2026-11-29T19:00:00Z',
        is_postponed: false,
        home_idx: 18,
        away_idx: 19,
        expected_goals: [1.1, 1.0],
        probs_1x2: [0.4375, 0.125, 0.4375],
        score_probs: scoreProbs,
      },
      // Jogos extras da R38 para manter variação Monte Carlo
      {
        id: 7003,
        matchday: 38,
        utc_date: '2026-12-06T19:00:00Z',
        is_postponed: false,
        home_idx: 0,
        away_idx: 8,
        expected_goals: [1.8, 0.9],
        probs_1x2: [0.4375, 0.125, 0.4375],
        score_probs: scoreProbs,
      },
      {
        id: 7004,
        matchday: 38,
        utc_date: '2026-12-06T19:00:00Z',
        is_postponed: false,
        home_idx: 1,
        away_idx: 9,
        expected_goals: [1.8, 0.9],
        probs_1x2: [0.4375, 0.125, 0.4375],
        score_probs: scoreProbs,
      },
    ],
  };
}

describe('Estabilidade do Common Random Numbers (CRN)', () => {
  const simulator = loadRealSimulator();
  const engine = new MonteCarloEngine(simulator, { simulations: 10_000, seed: 2026 });

  it('travar e destravar retorna exatamente ao cenário base com deltas idênticos a 0', () => {
    const sampleMatches = simulator.matches.slice(0, 2);
    if (sampleMatches.length > 0) {
      const locks: MatchLockMap = {
        [sampleMatches[0]!.id]: { kind: 'outcome', outcome: 'HOME' },
      };
      if (sampleMatches[1]) {
        locks[sampleMatches[1].id] = { kind: 'score', homeGoals: 3, awayGoals: 1 };
      }

      const locked = engine.simulate(locks);
      expect(locked.lockedMatchCount).toBe(sampleMatches.length);
    }

    // Destrava tudo: deve retornar bit-a-bit ao cenário base
    const unlocked = engine.simulate({});
    expect(unlocked.lockedMatchCount).toBe(0);

    for (let i = 0; i < engine.baseline.teams.length; i++) {
      const baseTeam = engine.baseline.teams[i]!;
      const backTeam = unlocked.teams[i]!;
      expect(backTeam.expectedPoints).toBe(baseTeam.expectedPoints);
      expect(backTeam.probTitle).toBe(baseTeam.probTitle);
      expect(backTeam.probG4).toBe(baseTeam.probG4);
      expect(backTeam.probG6).toBe(baseTeam.probG6);
      expect(backTeam.probZ4).toBe(baseTeam.probZ4);
      expect(backTeam.positionProbs).toEqual(baseTeam.positionProbs);
      expect(backTeam.deltaExpectedPoints).toBe(0);
      expect(backTeam.deltaTitlePp).toBe(0);
      expect(backTeam.deltaG4Pp).toBe(0);
      expect(backTeam.deltaG6Pp).toBe(0);
      expect(backTeam.deltaZ4Pp).toBe(0);
    }
  });

  it('invariante universal CRN nos dados reais: travar 1 jogo mantém deltaExpectedPoints === 0 nos outros 18 clubes', () => {
    const targetMatch = simulator.matches[0];
    if (!targetMatch) return;

    const scenarios: MatchLockMap[] = [
      { [targetMatch.id]: { kind: 'outcome', outcome: 'HOME' } },
      { [targetMatch.id]: { kind: 'outcome', outcome: 'AWAY' } },
      { [targetMatch.id]: { kind: 'score', homeGoals: 4, awayGoals: 0 } },
    ];

    for (const locks of scenarios) {
      const res = engine.simulate(locks);
      for (const team of res.teams) {
        if (team.idx !== targetMatch.home_idx && team.idx !== targetMatch.away_idx) {
          expect(team.deltaExpectedPoints).toBe(0);
        }
      }
    }
  });

  it('travar jogo entre clubes desconectados (Z4 vs topo) mantém posição e zonas dos demais clubes com ruído zero', () => {
    const lateEngine = new MonteCarloEngine(buildDisconnectedLateSeasonPayload(), {
      simulations: 5_000,
      seed: 2026,
    });

    const scenarios: MatchLockMap[] = [
      { 7002: { kind: 'outcome', outcome: 'HOME' } },
      { 7002: { kind: 'outcome', outcome: 'AWAY' } },
      { 7002: { kind: 'score', homeGoals: 4, awayGoals: 0 } },
    ];

    for (const locks of scenarios) {
      const res = lateEngine.simulate(locks);
      for (const topIdx of [0, 1]) {
        const team = res.teams[topIdx]!;
        expect(team.deltaExpectedPoints).toBe(0);
        expect(team.deltaTitlePp).toBe(0);
        expect(team.deltaG4Pp).toBe(0);
        expect(team.deltaG6Pp).toBe(0);
        expect(team.deltaZ4Pp).toBe(0);
        expect(team.positionProbs).toEqual(team.basePositionProbs);
      }
    }

    // Simetricamente: travar confronto direto pelo título (7001) não altera lanterna (idx 19)
    const clashRes = lateEngine.simulate({
      7001: { kind: 'outcome', outcome: 'HOME' },
    });
    const bottomTeam = clashRes.teams[19]!;
    expect(bottomTeam.deltaExpectedPoints).toBe(0);
    expect(bottomTeam.deltaTitlePp).toBe(0);
    expect(bottomTeam.deltaG4Pp).toBe(0);
    expect(bottomTeam.deltaG6Pp).toBe(0);
    expect(bottomTeam.deltaZ4Pp).toBe(0);
    expect(bottomTeam.positionProbs).toEqual(bottomTeam.basePositionProbs);

    expect(clashRes.teams[0]!.deltaTitlePp).toBeGreaterThan(5);
    expect(clashRes.teams[1]!.deltaTitlePp).toBeLessThan(-5);
  });
});

describe('Cenários de borda: Rodada 0 (pré-temporada 2027 com 380 jogos) e temporada encerrada (0 jogos)', () => {
  it('simula 380 partidas agendadas na Rodada 0 com invariantes probabilísticos e CRN intactos', () => {
    const r0Payload = buildPreseasonRoundZeroPayload();
    expect(r0Payload.matches).toHaveLength(380);

    const r0Engine = new MonteCarloEngine(r0Payload, { simulations: 1_500, seed: 2027 });
    const base = r0Engine.baseline;

    expect(base.teams).toHaveLength(20);
    expect(base.teams.reduce((s, t) => s + t.probTitle, 0)).toBeCloseTo(1.0, 9);
    expect(base.teams.reduce((s, t) => s + t.probG4, 0)).toBeCloseTo(4.0, 9);
    expect(base.teams.reduce((s, t) => s + t.probG6, 0)).toBeCloseTo(6.0, 9);
    expect(base.teams.reduce((s, t) => s + t.probZ4, 0)).toBeCloseTo(4.0, 9);

    // Travar 1ª partida da Rodada 1 mantém deltaExpectedPoints === 0 para os outros 18 clubes
    const opening = r0Payload.matches[0]!;
    const simOpening = r0Engine.simulate({
      [opening.id]: { kind: 'score', homeGoals: 3, awayGoals: 0 },
    });
    expect(simOpening.lockedMatchCount).toBe(1);
    expect(simOpening.teams[opening.home_idx]!.deltaExpectedPoints).toBeGreaterThan(0);
    expect(simOpening.teams[opening.away_idx]!.deltaExpectedPoints).toBeLessThan(0);
    for (const team of simOpening.teams) {
      if (team.idx !== opening.home_idx && team.idx !== opening.away_idx) {
        expect(team.deltaExpectedPoints).toBe(0);
      }
    }
  });

  it('lida sem erros com temporada 100% encerrada (0 jogos restantes)', () => {
    const finishedPayload: SimulatorPayload = {
      ...buildDisconnectedLateSeasonPayload(),
      cutoff_round: 38,
      matches: [],
    };
    const finishedEngine = new MonteCarloEngine(finishedPayload, { simulations: 500, seed: 2026 });
    expect(finishedEngine.baseline.teams).toHaveLength(20);
    expect(finishedEngine.baseline.teams[0]!.expectedPoints).toBe(72);
    expect(finishedEngine.baseline.teams.reduce((s, t) => s + t.probTitle, 0)).toBeCloseTo(1.0, 9);
  });
});
