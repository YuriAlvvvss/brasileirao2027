/**
 * Contratos TypeScript estritos espelhando exatamente os 4 JSONs exportados
 * por `engine/src/brasileirao/export.py` em `/web/public/data/`.
 */

export type SchemaVersion = '1.0';

// ---------------------------------------------------------------------------
// Contrato 1: latest.json
// ---------------------------------------------------------------------------

export interface PromotedPrior {
  attack: number;
  defense: number;
}

export interface ModelParams {
  intercept: number;
  home_advantage: number;
  rho: number;
  half_life_days: number;
  l2_penalty: number;
  promoted_prior: PromotedPrior;
  promoted_team_ids: number[];
}

export interface CurrentStanding {
  rank: number;
  played: number;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  gf: number;
  ga: number;
  gd: number;
}

export interface TeamRatings {
  attack: number;
  defense: number;
  overall: number;
}

export interface TeamProjections {
  projected_rank: number;
  expected_points: number;
  points_p10: number;
  points_p50: number;
  points_p90: number;
  prob_title: number;
  prob_g4: number;
  prob_g6: number;
  prob_z4: number;
  position_probs: number[];
}

export interface NextMatch {
  match_id: number;
  matchday: number;
  utc_date: string;
  opponent_short_name: string;
  opponent_tla: string;
  is_home: boolean;
  p_win: number;
  p_draw: number;
  p_loss: number;
}

export interface LatestTeam {
  id: number;
  name: string;
  short_name: string;
  tla: string;
  crest: string;
  is_promoted: boolean;
  current: CurrentStanding;
  ratings: TeamRatings;
  projections: TeamProjections;
  next_match: NextMatch | null;
}

export interface LatestPayload {
  schema_version: SchemaVersion;
  generated_at: string;
  competition: string;
  target_season: number;
  training_seasons: [number, number];
  cutoff_round: number;
  as_of_utc: string;
  is_cutoff_mode: boolean;
  simulations: number;
  completed_matches: number;
  remaining_matches: number;
  postponed_pending_count: number;
  model_params: ModelParams;
  teams: LatestTeam[];
}

// ---------------------------------------------------------------------------
// Contrato 2: simulator.json
// ---------------------------------------------------------------------------

export interface SimulatorTeam {
  idx: number;
  id: number;
  short_name: string;
  tla: string;
  crest: string;
  played: number;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  gf: number;
  ga: number;
}

export interface SimulatorMatch {
  id: number;
  matchday: number;
  utc_date: string;
  is_postponed: boolean;
  home_idx: number;
  away_idx: number;
  expected_goals: [number, number];
  probs_1x2: [number, number, number];
  score_probs: number[];
}

export interface SimulatorPayload {
  schema_version: SchemaVersion;
  generated_at: string;
  target_season: number;
  cutoff_round: number;
  as_of_utc: string;
  default_simulations: number;
  max_goals: number;
  teams: SimulatorTeam[];
  matches: SimulatorMatch[];
}

// ---------------------------------------------------------------------------
// Contrato 3: history.json
// ---------------------------------------------------------------------------

export interface HistoryRound {
  round: number;
  label: string;
  as_of_utc: string;
  completed_matches: number;
}

export interface HistoryTeam {
  id: number;
  short_name: string;
  tla: string;
  crest: string;
  rank: number[];
  points: number[];
  expected_points: number[];
  prob_title: number[];
  prob_g4: number[];
  prob_g6: number[];
  prob_z4: number[];
  attack: number[];
  defense: number[];
}

export interface HistoryPayload {
  schema_version: SchemaVersion;
  generated_at: string;
  target_season: number;
  cutoff_round: number;
  rounds: HistoryRound[];
  teams: HistoryTeam[];
}

// ---------------------------------------------------------------------------
// Contrato 4: validation.json
// ---------------------------------------------------------------------------

export interface ScoreMetrics {
  brier: number;
  log_loss: number;
  rps: number;
  accuracy: number;
}

export interface ValidationSummary {
  model: ScoreMetrics;
  baseline: ScoreMetrics;
  skill_score_brier: number;
  skill_score_log_loss: number;
  ece: number;
}

export interface CalibrationBin {
  bin_start: number;
  bin_end: number;
  mean_predicted: number;
  observed_frequency: number;
  count: number;
}

export interface OutcomeCalibration {
  mean_predicted: number;
  observed_frequency: number;
}

export interface OutcomeBreakdown {
  home: OutcomeCalibration;
  draw: OutcomeCalibration;
  away: OutcomeCalibration;
}

export interface RoundValidation {
  round: number;
  matches: number;
  model_brier: number;
  baseline_brier: number;
  cumulative_model_brier: number;
  cumulative_baseline_brier: number;
  cumulative_model_log_loss: number;
  cumulative_baseline_log_loss: number;
}

export interface ValidationPayload {
  schema_version: SchemaVersion;
  generated_at: string;
  target_season: number;
  evaluated_rounds: [number, number];
  total_matches_evaluated: number;
  summary: ValidationSummary;
  calibration: CalibrationBin[];
  outcome_breakdown: OutcomeBreakdown;
  by_round: RoundValidation[];
}

// ---------------------------------------------------------------------------
// Bundle agregado carregado pela aplicação
// ---------------------------------------------------------------------------

export interface BrasileiraoDataBundle {
  latest: LatestPayload;
  simulator: SimulatorPayload;
  history: HistoryPayload;
  validation: ValidationPayload;
}
