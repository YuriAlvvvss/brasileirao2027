import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { HistoryPayload, LatestPayload, ValidationPayload } from '../types/contracts';
import { Header } from '../components/Header';
import { HistoryView } from '../components/HistoryView';
import { StandingsView } from '../components/StandingsView';
import { ValidationView } from '../components/ValidationView';

function makePreseasonLatest(): LatestPayload {
  const teams = Array.from({ length: 20 }, (_, i) => {
    const rank = i + 1;
    const isPromoted = i >= 16;
    const positionProbs = Array.from({ length: 20 }, (_, pos) => (pos === i ? 0.5 : 0.5 / 19));
    return {
      id: 100 + i,
      name: `Clube ${rank}`,
      short_name: `Clube ${String(rank).padStart(2, '0')}`,
      tla: `C${String(rank).padStart(2, '0')}`,
      crest: '',
      is_promoted: isPromoted,
      current: {
        rank,
        played: 0,
        points: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        gf: 0,
        ga: 0,
        gd: 0,
      },
      ratings: {
        attack: Number((0.3 - i * 0.03).toFixed(4)),
        defense: Number((0.25 - i * 0.025).toFixed(4)),
        overall: Number((0.55 - i * 0.055).toFixed(4)),
      },
      projections: {
        projected_rank: 20 - i, // propositalmente diferente da ordem alfabética (current.rank)
        expected_points: Number((35 + i * 2).toFixed(2)),
        points_p10: 25 + i * 2,
        points_p50: 35 + i * 2,
        points_p90: 45 + i * 2,
        prob_title: i === 19 ? 0.35 : 0.65 / 19,
        prob_g4: i >= 16 ? 0.6 : 0.1,
        prob_g6: i >= 14 ? 0.7 : 0.15,
        prob_z4: i < 4 ? 0.55 : 0.1125,
        position_probs: positionProbs,
      },
      next_match: {
        match_id: 20_000 + i,
        matchday: 1,
        utc_date: '2027-04-03T19:00:00Z',
        opponent_short_name: `Adversário ${rank}`,
        opponent_tla: 'ADV',
        is_home: i % 2 === 0,
        p_win: 0.45,
        p_draw: 0.28,
        p_loss: 0.27,
      },
    };
  });

  return {
    schema_version: '1.0',
    generated_at: '2027-03-20T09:00:00Z',
    competition: 'BSA',
    target_season: 2027,
    training_seasons: [2026, 2027],
    cutoff_round: 0,
    as_of_utc: '2027-04-03T18:00:00Z',
    is_cutoff_mode: false,
    simulations: 10_000,
    completed_matches: 0,
    remaining_matches: 380,
    postponed_pending_count: 0,
    model_params: {
      intercept: 0.14,
      home_advantage: 0.35,
      rho: -0.06,
      half_life_days: 180,
      l2_penalty: 2.0,
      promoted_prior: { attack: -0.22, defense: -0.18 },
      promoted_team_ids: [116, 117, 118, 119],
    },
    teams,
  };
}

function makePreseasonHistory(): HistoryPayload {
  return {
    schema_version: '1.0',
    generated_at: '2027-03-20T09:00:00Z',
    target_season: 2027,
    cutoff_round: 0,
    rounds: [
      {
        round: 0,
        label: 'Pré',
        as_of_utc: '2027-04-03T18:00:00Z',
        completed_matches: 0,
      },
    ],
    teams: Array.from({ length: 20 }, (_, i) => ({
      id: 100 + i,
      short_name: `Clube ${String(i + 1).padStart(2, '0')}`,
      tla: `C${String(i + 1).padStart(2, '0')}`,
      crest: '',
      rank: [i + 1],
      points: [0],
      expected_points: [72 - i * 1.8],
      prob_title: [i === 0 ? 0.35 : 0.65 / 19],
      prob_g4: [i < 4 ? 0.75 : 0.0625],
      prob_g6: [i < 6 ? 0.8 : 0.0857],
      prob_z4: [i >= 16 ? 0.55 : 0.1125],
      attack: [0.3 - i * 0.03],
      defense: [0.25 - i * 0.025],
    })),
  };
}

function makePreseasonValidation(): ValidationPayload {
  return {
    schema_version: '1.0',
    generated_at: '2027-03-20T09:00:00Z',
    target_season: 2027,
    evaluated_rounds: [0, 0],
    total_matches_evaluated: 0,
    summary: {
      model: { brier: 0, log_loss: 0, rps: 0, accuracy: 0 },
      baseline: { brier: 0, log_loss: 0, rps: 0, accuracy: 0 },
      skill_score_brier: 0,
      skill_score_log_loss: 0,
      ece: 0,
    },
    calibration: [],
    outcome_breakdown: {
      home: { mean_predicted: 0, observed_frequency: 0 },
      draw: { mean_predicted: 0, observed_frequency: 0 },
      away: { mean_predicted: 0, observed_frequency: 0 },
    },
    by_round: [],
  };
}

describe('Estados vazios de pré-temporada / Rodada 0 (2027: 0 jogos finalizados)', () => {
  it('ValidationView exibe mensagem clara de espera pela 1ª rodada sem métricas enganosas zeradas', () => {
    const html = renderToStaticMarkup(<ValidationView validation={makePreseasonValidation()} />);

    expect(html).toContain('Métricas disponíveis após a conclusão da 1ª rodada');
    expect(html).toContain('Pré-temporada · Rodada 0');
    expect(html).toContain('2027');
    expect(html).not.toContain('Rodadas 0 a 0');
    expect(html).not.toContain('Calibrado');
  });

  it('HistoryView trata 1 único ponto (Pré) exibindo comparativo inicial em vez de gráfico vazio', () => {
    const html = renderToStaticMarkup(
      <HistoryView
        history={makePreseasonHistory()}
        promotedTeamIds={[116, 117, 118, 119]}
      />,
    );

    expect(html).toContain('Projeção inicial de pré-temporada (Pré)');
    expect(html).toContain('curvas de evolução disponíveis após a 1ª rodada');
    expect(html).toContain('Top 6 Projetado');
    expect(html).not.toContain('Pré → Pré');
  });

  it('Header e StandingsView renderizam a pré-temporada 2027 (0/380 jogos) sem erros', () => {
    const latest = makePreseasonLatest();
    const headerHtml = renderToStaticMarkup(
      <Header
        latest={latest}
        activeTab="standings"
        onSelectTab={() => {}}
        remainingSimulatorMatches={380}
      />,
    );
    expect(headerHtml).toContain('Pré-temporada · R0');
    expect(headerHtml).toContain('2027');
    expect(headerHtml).toContain('380');

    const standingsHtml = renderToStaticMarkup(<StandingsView latest={latest} />);
    expect(standingsHtml).toContain('Projeção de pré-temporada');
    expect(standingsHtml).toContain('380');
    // Clube 20 tem maior expected_points (73.0) e projected_rank = 1, devendo aparecer antes de Clube 01
    expect(standingsHtml.indexOf('Clube 20')).toBeLessThan(standingsHtml.indexOf('Clube 01'));
  });
});
