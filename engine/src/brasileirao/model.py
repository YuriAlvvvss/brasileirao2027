"""Modelo estatístico Dixon-Coles ponderado no tempo com regularização L2 e cold start em 2 estágios."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import minimize
from scipy.special import gammaln

from brasileirao.config import ModelConfig
from brasileirao.ingestion import DatasetSnapshot, Match


@dataclass(frozen=True)
class PromotedPrior:
    attack: float
    defense: float
    source_relegated_ids: list[int]


@dataclass(frozen=True)
class DixonColesModel:
    """Parâmetros calibrados do modelo Dixon-Coles (ataque e defesa centrados nos 20 clubes ativos)."""

    intercept: float  # mu
    home_advantage: float  # gamma
    rho: float
    attack: dict[int, float]
    defense: dict[int, float]
    promoted_prior: PromotedPrior
    promoted_team_ids: list[int]
    half_life_days: float
    l2_penalty: float
    max_goals: int
    converged: bool
    n_iterations: int
    neg_log_likelihood: float

    def expected_goals(self, home_team_id: int, away_team_id: int) -> tuple[float, float]:
        """Retorna (lambda_home, mu_away) de gols esperados para o confronto."""
        att_h = self.attack[home_team_id]
        def_h = self.defense[home_team_id]
        att_a = self.attack[away_team_id]
        def_a = self.defense[away_team_id]

        lam = math.exp(self.intercept + att_h - def_a + self.home_advantage)
        mu = math.exp(self.intercept + att_a - def_h)
        return lam, mu

    def score_matrix(
        self,
        home_team_id: int,
        away_team_id: int,
        max_goals: int | None = None,
    ) -> NDArray[np.float64]:
        """Matriz (G+1, G+1) de probabilidades de placares (x, y) normalizada para somar 1.0."""
        g_max = self.max_goals if max_goals is None else max_goals
        lam, mu = self.expected_goals(home_team_id, away_team_id)
        return build_score_matrix(lam, mu, self.rho, g_max)

    def probs_1x2(
        self,
        home_team_id: int,
        away_team_id: int,
        max_goals: int | None = None,
    ) -> tuple[float, float, float]:
        """Retorna (p_home, p_draw, p_away) a partir da matriz Dixon-Coles normalizada."""
        mat = self.score_matrix(home_team_id, away_team_id, max_goals=max_goals)
        return matrix_to_1x2(mat)


def build_score_matrix(
    lam: float,
    mu: float,
    rho: float,
    max_goals: int = 7,
) -> NDArray[np.float64]:
    """Calcula a matriz Dixon-Coles (max_goals+1 x max_goals+1) não-negativa e normalizada."""
    goals = np.arange(max_goals + 1, dtype=np.float64)
    log_p_h = goals * math.log(max(lam, 1e-12)) - lam - gammaln(goals + 1.0)
    log_p_a = goals * math.log(max(mu, 1e-12)) - mu - gammaln(goals + 1.0)
    mat = np.outer(np.exp(log_p_h), np.exp(log_p_a))

    # Correção de Dixon-Coles para placares baixos com checagem de factibilidade
    tau_00 = 1.0 - lam * mu * rho
    tau_01 = 1.0 + lam * rho
    tau_10 = 1.0 + mu * rho
    tau_11 = 1.0 - rho

    if min(tau_00, tau_01, tau_10, tau_11) <= 0.0:
        # Restringe rho ao intervalo factível para este par (lam, mu)
        lower = max(-1.0 / max(lam, 1e-12), -1.0 / max(mu, 1e-12), -0.999)
        upper = min(1.0 / max(lam * mu, 1e-12), 0.999)
        safe_rho = min(max(rho, lower + 1e-6), upper - 1e-6)
        tau_00 = 1.0 - lam * mu * safe_rho
        tau_01 = 1.0 + lam * safe_rho
        tau_10 = 1.0 + mu * safe_rho
        tau_11 = 1.0 - safe_rho

    mat[0, 0] *= tau_00
    mat[0, 1] *= tau_01
    mat[1, 0] *= tau_10
    mat[1, 1] *= tau_11

    mat = np.maximum(mat, 0.0)
    total = float(mat.sum())
    if total <= 0.0:
        raise ValueError("Matriz Dixon-Coles degenerada com soma <= 0.")
    return mat / total


def matrix_to_1x2(mat: NDArray[np.float64]) -> tuple[float, float, float]:
    """Agrega matriz de placares em (p_home, p_draw, p_away)."""
    p_home = float(np.tril(mat, k=-1).sum())
    p_draw = float(np.trace(mat))
    p_away = float(np.triu(mat, k=1).sum())
    total = p_home + p_draw + p_away
    return p_home / total, p_draw / total, p_away / total


def compute_time_weights(
    matches: list[Match],
    as_of_utc: datetime,
    half_life_days: float,
) -> NDArray[np.float64]:
    """Calcula pesos exponenciais decrescentes pela data real de cada partida."""
    if half_life_days <= 0:
        raise ValueError("half_life_days deve ser positivo.")
    if not matches:
        return np.empty(0, dtype=np.float64)

    xi = math.log(2.0) / half_life_days
    ref_ts = as_of_utc.timestamp()
    delta_days = np.array(
        [max(0.0, (ref_ts - m.utc_date.timestamp()) / 86_400.0) for m in matches],
        dtype=np.float64,
    )
    return np.exp(-xi * delta_days)


def _fit_dixon_coles_core(
    *,
    team_ids: list[int],
    matches: list[Match],
    weights: NDArray[np.float64],
    prior_attack: NDArray[np.float64],
    prior_defense: NDArray[np.float64],
    l2_penalty: float,
    rho_bounds: tuple[float, float],
) -> tuple[
    NDArray[np.float64],
    NDArray[np.float64],
    float,
    float,
    float,
    bool,
    int,
    float,
]:
    """Ajuste core via L-BFGS-B com gradiente analítico exato."""
    n_teams = len(team_ids)
    team_to_idx = {tid: idx for idx, tid in enumerate(team_ids)}

    valid_indices = [
        i
        for i, m in enumerate(matches)
        if m.is_finished and m.home_team_id in team_to_idx and m.away_team_id in team_to_idx
    ]
    h_idx = np.array([team_to_idx[matches[i].home_team_id] for i in valid_indices], dtype=np.int64)
    a_idx = np.array([team_to_idx[matches[i].away_team_id] for i in valid_indices], dtype=np.int64)
    x = np.array([matches[i].home_goals for i in valid_indices], dtype=np.float64)
    y = np.array([matches[i].away_goals for i in valid_indices], dtype=np.float64)
    w = weights[valid_indices] if len(valid_indices) > 0 else np.empty(0, dtype=np.float64)

    idx_00 = np.flatnonzero((x == 0) & (y == 0))
    idx_01 = np.flatnonzero((x == 0) & (y == 1))
    idx_10 = np.flatnonzero((x == 1) & (y == 0))
    idx_11 = np.flatnonzero((x == 1) & (y == 1))
    has_00 = idx_00.size > 0
    has_01 = idx_01.size > 0
    has_10 = idx_10.size > 0
    has_11 = idx_11.size > 0

    const_fact = float(np.sum(w * (gammaln(x + 1.0) + gammaln(y + 1.0)))) if len(w) > 0 else 0.0

    def obj_and_grad(theta: NDArray[np.float64]) -> tuple[float, NDArray[np.float64]]:
        att = theta[:n_teams]
        dfn = theta[n_teams : 2 * n_teams]
        mu_int = float(theta[2 * n_teams])
        gamma = float(theta[2 * n_teams + 1])
        rho = float(theta[2 * n_teams + 2])

        # Termo de regularização L2 centrado no prior de cada clube
        diff_att = att - prior_attack
        diff_dfn = dfn - prior_defense
        reg_loss = 0.5 * l2_penalty * float(np.dot(diff_att, diff_att) + np.dot(diff_dfn, diff_dfn))

        grad = np.zeros_like(theta)
        grad[:n_teams] = l2_penalty * diff_att
        grad[n_teams : 2 * n_teams] = l2_penalty * diff_dfn

        if len(w) == 0:
            return reg_loss, grad

        eta_h = np.clip(mu_int + att[h_idx] - dfn[a_idx] + gamma, -10.0, 10.0)
        eta_a = np.clip(mu_int + att[a_idx] - dfn[h_idx], -10.0, 10.0)
        lam = np.exp(eta_h)
        mu_away = np.exp(eta_a)

        tau = np.ones_like(lam)
        if has_00:
            lm_00 = lam[idx_00] * mu_away[idx_00]
            tau[idx_00] = 1.0 - lm_00 * rho
        if has_01:
            tau[idx_01] = 1.0 + lam[idx_01] * rho
        if has_10:
            tau[idx_10] = 1.0 + mu_away[idx_10] * rho
        if has_11:
            tau[idx_11] = 1.0 - rho

        if np.any(tau <= 1e-9):
            return 1e12, np.zeros_like(theta)

        ll = x * eta_h - lam + y * eta_a - mu_away + np.log(tau)
        nll = -float(np.dot(w, ll)) + const_fact
        loss = nll + reg_loss

        # Derivadas de ell_k em relação a eta_h, eta_a e rho
        d_ll_eta_h = x - lam
        d_ll_eta_a = y - mu_away
        d_ll_rho = np.zeros_like(lam)

        if has_00:
            inv_t = 1.0 / tau[idx_00]
            term = (-lm_00 * rho) * inv_t
            d_ll_eta_h[idx_00] += term
            d_ll_eta_a[idx_00] += term
            d_ll_rho[idx_00] = -lm_00 * inv_t

        if has_01:
            inv_t = 1.0 / tau[idx_01]
            d_ll_eta_h[idx_01] += (lam[idx_01] * rho) * inv_t
            d_ll_rho[idx_01] = lam[idx_01] * inv_t

        if has_10:
            inv_t = 1.0 / tau[idx_10]
            d_ll_eta_a[idx_10] += (mu_away[idx_10] * rho) * inv_t
            d_ll_rho[idx_10] = mu_away[idx_10] * inv_t

        if has_11:
            d_ll_rho[idx_11] = -1.0 / tau[idx_11]

        g_h = -w * d_ll_eta_h
        g_a = -w * d_ll_eta_a
        g_rho = -w * d_ll_rho

        grad[:n_teams] += np.bincount(h_idx, weights=g_h, minlength=n_teams)
        grad[:n_teams] += np.bincount(a_idx, weights=g_a, minlength=n_teams)
        grad[n_teams : 2 * n_teams] -= np.bincount(a_idx, weights=g_h, minlength=n_teams)
        grad[n_teams : 2 * n_teams] -= np.bincount(h_idx, weights=g_a, minlength=n_teams)

        grad[2 * n_teams] = float(np.sum(g_h) + np.sum(g_a))
        grad[2 * n_teams + 1] = float(np.sum(g_h))
        grad[2 * n_teams + 2] = float(np.sum(g_rho))

        return loss, grad

    theta0 = np.zeros(2 * n_teams + 3, dtype=np.float64)
    theta0[:n_teams] = prior_attack
    theta0[n_teams : 2 * n_teams] = prior_defense
    theta0[2 * n_teams] = 0.05  # mu inicial (~1.05 gols visitante)
    theta0[2 * n_teams + 1] = 0.30  # gamma inicial (~35% vantagem mandante)
    theta0[2 * n_teams + 2] = -0.05  # rho inicial

    bounds: list[tuple[float, float]] = (
        [(-3.0, 3.0)] * (2 * n_teams)
        + [(-2.0, 2.0), (-1.0, 1.5), (rho_bounds[0], rho_bounds[1])]
    )

    result = minimize(
        obj_and_grad,
        theta0,
        method="L-BFGS-B",
        jac=True,
        bounds=bounds,
        options={"ftol": 1e-12, "gtol": 1e-8, "maxiter": 500},
    )

    opt = result.x
    att_hat = opt[:n_teams].copy()
    dfn_hat = opt[n_teams : 2 * n_teams].copy()
    mu_hat = float(opt[2 * n_teams])
    gamma_hat = float(opt[2 * n_teams + 1])
    rho_hat = float(opt[2 * n_teams + 2])

    return (
        att_hat,
        dfn_hat,
        mu_hat,
        gamma_hat,
        rho_hat,
        bool(result.success),
        int(result.nit),
        float(result.fun),
    )


def estimate_promoted_prior(
    prior_team_ids: list[int],
    prior_matches: list[Match],
    relegated_team_ids: list[int],
    model_config: ModelConfig,
) -> PromotedPrior:
    """Estágio 1 do cold start: estima o prior dos 4 rebaixados usando apenas a temporada anterior."""
    if not prior_matches or not relegated_team_ids:
        return PromotedPrior(attack=0.0, defense=0.0, source_relegated_ids=list(relegated_team_ids))

    prior_ref_utc = max(m.utc_date for m in prior_matches)
    weights = compute_time_weights(prior_matches, prior_ref_utc, model_config.half_life_days)
    zeros = np.zeros(len(prior_team_ids), dtype=np.float64)

    att, dfn, _, _, _, converged, _, _ = _fit_dixon_coles_core(
        team_ids=prior_team_ids,
        matches=prior_matches,
        weights=weights,
        prior_attack=zeros,
        prior_defense=zeros,
        l2_penalty=model_config.l2_penalty,
        rho_bounds=(model_config.rho_min, model_config.rho_max),
    )
    if not converged:
        raise RuntimeError("Estágio 1 do Dixon-Coles (prior da temporada anterior) não convergiu.")

    # Centraliza parâmetros na média da temporada anterior antes de extrair a média do Z4
    att_centered = att - float(np.mean(att))
    dfn_centered = dfn - float(np.mean(dfn))
    idx_map = {tid: idx for idx, tid in enumerate(prior_team_ids)}

    rel_indices = [idx_map[tid] for tid in relegated_team_ids if tid in idx_map]
    alpha_prom = float(np.mean(att_centered[rel_indices]))
    beta_prom = float(np.mean(dfn_centered[rel_indices]))

    return PromotedPrior(
        attack=alpha_prom,
        defense=beta_prom,
        source_relegated_ids=list(relegated_team_ids),
    )


def fit_dixon_coles(
    snapshot: DatasetSnapshot,
    model_config: ModelConfig,
    *,
    precomputed_prior: PromotedPrior | None = None,
) -> DixonColesModel:
    """Ajusta o Dixon-Coles em 2 estágios sobre o snapshot temporal sem vazamento."""
    # Estágio 1: prior dos 4 piores estritamente a partir da temporada anterior
    if precomputed_prior is not None:
        promoted_prior = precomputed_prior
    else:
        promoted_prior = estimate_promoted_prior(
            prior_team_ids=snapshot.prior_team_ids,
            prior_matches=snapshot.prior_matches,
            relegated_team_ids=snapshot.relegated_team_ids,
            model_config=model_config,
        )

    # Estágio 2: ajuste conjunto na janela completa com prior empírico para os promovidos
    all_team_ids = sorted(set(snapshot.prior_team_ids) | set(snapshot.target_team_ids))
    promoted_set = set(snapshot.promoted_team_ids)

    prior_attack = np.array(
        [promoted_prior.attack if tid in promoted_set else 0.0 for tid in all_team_ids],
        dtype=np.float64,
    )
    prior_defense = np.array(
        [promoted_prior.defense if tid in promoted_set else 0.0 for tid in all_team_ids],
        dtype=np.float64,
    )

    weights = compute_time_weights(
        snapshot.training_matches,
        snapshot.as_of_utc,
        model_config.half_life_days,
    )

    att, dfn, mu_hat, gamma_hat, rho_hat, converged, nit, nll = _fit_dixon_coles_core(
        team_ids=all_team_ids,
        matches=snapshot.training_matches,
        weights=weights,
        prior_attack=prior_attack,
        prior_defense=prior_defense,
        l2_penalty=model_config.l2_penalty,
        rho_bounds=(model_config.rho_min, model_config.rho_max),
    )

    if not converged:
        raise RuntimeError("Ajuste principal do Dixon-Coles (Estágio 2) não convergiu.")

    # Centralização invariante nos 20 clubes ativos da temporada-alvo:
    # mu' + (att - c_a) - (dfn - c_d) == (mu' - c_a + c_d) + att - dfn => mu' = mu + c_a - c_d
    idx_map = {tid: idx for idx, tid in enumerate(all_team_ids)}
    target_indices = [idx_map[tid] for tid in snapshot.target_team_ids]
    c_att = float(np.mean(att[target_indices]))
    c_dfn = float(np.mean(dfn[target_indices]))

    att_centered = att - c_att
    dfn_centered = dfn - c_dfn
    mu_centered = mu_hat + c_att - c_dfn

    attack_map = {tid: float(att_centered[idx_map[tid]]) for tid in all_team_ids}
    defense_map = {tid: float(dfn_centered[idx_map[tid]]) for tid in all_team_ids}

    return DixonColesModel(
        intercept=mu_centered,
        home_advantage=gamma_hat,
        rho=rho_hat,
        attack=attack_map,
        defense=defense_map,
        promoted_prior=promoted_prior,
        promoted_team_ids=list(snapshot.promoted_team_ids),
        half_life_days=model_config.half_life_days,
        l2_penalty=model_config.l2_penalty,
        max_goals=model_config.max_goals,
        converged=converged,
        n_iterations=nit,
        neg_log_likelihood=nll,
    )
