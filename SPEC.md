# SPEC — Motor Probabilístico e Simulador Interativo do Brasileirão Série A

## 1. Visão Geral

Aplicação de jornalismo de dados esportivo e modelagem probabilística automatizada para o **Campeonato Brasileiro da Série A (BSA)**, operando com **custo zero de infraestrutura** (GitHub Actions + GitHub Pages, sem backend pago).

A cada rodada, o pipeline em Python ingere os dados oficiais via API v4 da `football-data.org`, calibra um modelo estatístico **Dixon-Coles ponderado no tempo** com regularização L2 e prior empírico para clubes recém-promovidos, executa **10.000 simulações Monte Carlo** sob os critérios oficiais da CBF, executa um **backtest walk-forward sem vazamento** e publica quatro arquivos JSON leves no repositório. A aplicação web estática consome esses contratos para exibir classificação projetada, evolução rodada a rodada, painel de validação científica e um simulador interativo **"e se?"** que recalcula 10.000 cenários diretamente no navegador via **Web Worker**.

### Configuração de Temporadas e Vitrine Inicial
- **Janela móvel enxuta:** sempre 2 temporadas — temporada anterior (apoio) + temporada-alvo.
- **Configuração inicial (vitrine de demonstração):** janela `2025 + 2026`, com corte temporal padrão na **Rodada 30 de 2026** (mantendo 8 rodadas e eventuais jogos adiados em aberto para demonstrar projeções e o simulador "e se?" em plena disputa).
- **Virada para 2027:** toda a configuração fica centralizada em `engine/config.toml` (`training_seasons`, `target_season`, `cutoff_round`, `cutoff_date`). Assim que o calendário de 2027 abrir na API, basta trocar para `[2026, 2027]` e remover o corte fixo para operar em tempo real.

---

## 2. Segurança e Segredos

- A chave da API (`FOOTBALL_DATA_API_KEY`) **nunca** deve aparecer em código-fonte, arquivos de configuração versionados, `SPEC.md`, JSONs gerados ou logs de CI.
- **Desenvolvimento local:** lida de `engine/.env` (protegido pelo `.gitignore`). O repositório versiona apenas `engine/.env.example`.
- **Produção (GitHub Actions):** injetada exclusivamente via GitHub Actions Secrets (`${{ secrets.FOOTBALL_DATA_API_KEY }}`).
- **Cache local:** salvo em `engine/cache/` (também ignorado pelo `.gitignore`).

---

## 3. Estrutura do Repositório

```text
brasileirao2027/
├── SPEC.md
├── README.md
├── .gitignore
├── .github/
│   └── workflows/
│       ├── update-data.yml           # Pipeline Python + Pytest gate + commit dos JSONs
│       └── deploy-pages.yml          # Build Vite + testes Vitest + deploy GitHub Pages
├── engine/
│   ├── pyproject.toml                # Projeto Python gerenciado com uv
│   ├── uv.lock
│   ├── config.toml                   # Temporadas, hiperparâmetros e corte padrão
│   ├── .env.example                  # Template sem segredo (versionado)
│   ├── .env                          # Segredo local (ignorado pelo Git)
│   ├── cache/                        # Cache HTTP local da API (ignorado pelo Git)
│   ├── src/
│   │   └── brasileirao/
│   │       ├── __init__.py
│   │       ├── config.py             # Leitura de config.toml, .env e overrides CLI
│   │       ├── api_client.py         # Cliente football-data.org v4 com cache e rate-limit
│   │       ├── ingestion.py          # Normalização, filtro estrito por data e resolução de rodada
│   │       ├── model.py              # Dixon-Coles ponderado no tempo + L2 + prior Série B
│   │       ├── simulator.py          # Monte Carlo vetorizado (NumPy) + critérios CBF + CDFs
│   │       ├── validation.py         # Backtest walk-forward, Brier, Log-Loss, RPS, calibração
│   │       ├── history.py            # Reconstrução de snapshots rodada a rodada
│   │       ├── contracts.py          # Schemas Pydantic e escrita atômica dos 4 JSONs
│   │       └── cli.py                # CLI principal (`run`, `fetch`, `validate`)
│   └── tests/
│       ├── test_api_cache.py
│       ├── test_cutoff.py            # Resolução resistente a adiados e mascaramento futuro
│       ├── test_model.py             # Convergência, matriz Dixon-Coles, prior empírico Série B
│       ├── test_cbf_rules.py         # Ordenação P -> V -> SG -> GP
│       ├── test_validation.py        # Garantia de zero vazamento temporal no walk-forward
│       └── test_contracts.py         # Gate de sanidade dos 4 JSONs gerados
└── web/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    ├── public/
    │   └── data/                     # Contratos JSON gerados pelo engine
    │       ├── latest.json
    │       ├── simulator.json
    │       ├── history.json
    │       └── validation.json
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── types/
        │   └── contracts.ts          # Tipagem estrita dos 4 JSONs
        ├── lib/
        │   ├── simulation.ts         # Núcleo puro: PRNG (CRN), CDF condicional, desempate CBF
        │   └── format.ts             # Formatação PT-BR (datas, percentuais, deltas)
        ├── workers/
        │   └── monteCarlo.worker.ts  # Execução de 10.000 cenários fora da main thread
        ├── components/
        │   ├── Header.tsx
        │   ├── StandingsView.tsx     # Visão 1: Tabela, probabilidades e forças Ataque/Defesa
        │   ├── HistoryView.tsx       # Visão 2: Evolução rodada a rodada
        │   ├── ValidationView.tsx    # Visão 3: Transparência científica e calibração
        │   └── SimulatorView.tsx     # Visão 4: Simulador "e se?" (V/E/D condicional e placar exato)
        └── __tests__/
            └── simulation.test.ts    # Testes Vitest de paridade CBF e travas condicionais
```

---

## 4. Ingestão de Dados, Cache e Corte Temporal

### 4.1 API `football-data.org` v4
- **Endpoints:**
  - `GET /v4/competitions/BSA/matches?season={year}`
  - `GET /v4/competitions/BSA/teams?season={year}`
- **Controle de limite e cache (`engine/cache/`):**
  - Header `X-Auth-Token` via `FOOTBALL_DATA_API_KEY`.
  - Respeito ao limite do plano gratuito (10 requisições/minuto), com pausa controlada baseada em `X-Requests-Available-Minute` e retry com backoff exponencial em HTTP `429`.
  - Cache em disco por `(resource, season)`: temporadas encerradas (`year < target_season`) são cacheadas indefinidamente (exceto sob `--refresh`); temporada-alvo usa TTL configurável (padrão `6h`). Flag `--offline` permite execução 100% determinística a partir do cache local.

### 4.2 Corte Estrito por Data de Referência (`as_of_utc`)
Para eliminar qualquer vazamento temporal causado por partidas adiadas ou antecipadas, o corte do sistema opera **sempre por timestamp UTC (`as_of_utc`)**, nunca por um filtro ingênuo `matchday <= N`:
- **Partidas concluídas (treino + tabela atual):** partidas com `status == "FINISHED"` e `utcDate <= as_of_utc`.
- **Partidas pendentes (calendário restante da temporada-alvo):** qualquer partida da temporada-alvo com `utcDate > as_of_utc` **ou** `status != "FINISHED"`. Se a partida tiver placar real gravado na API (caso de simulação histórica de 2026), o placar é **descartado/mascarado** no pipeline de projeção.

### 4.3 Conversão de `--cutoff-round N` em `as_of_utc` (Resistente a Jogos Adiados)
Quando o operador informa `--cutoff-round N` (ex.: `30`), a data de corte **não** usa `max(utcDate)` da rodada `N`, evitando que uma única partida adiada semanas depois arraste toda a janela temporal. O algoritmo determinístico é:
1. Coletar todos os timestamps `utcDate` das partidas da temporada-alvo com `matchday == N`.
2. Calcular a mediana `m` desses timestamps.
3. Identificar o **bloco principal** da rodada: partidas com `|utcDate - m| <= 4 dias` (cobrindo rodadas de sexta a segunda ou terça a quinta e descartando outliers adiados ou antecipados).
   - *Fallback de segurança:* caso menos de 50% das partidas caiam em `±4 dias` da mediana (rodada atipicamente fragmentada), seleciona-se a janela deslizante de 4 dias com maior concentração de partidas (em caso de empate, a mais antiga).
4. Definir `as_of_utc = max(bloco_principal) + 3 horas` (tempo suficiente para encerrar o último jogo daquele bloco sem invadir partidas posteriores).
5. Contabilizar e expor em `latest.json` o campo `postponed_pending_count` (quantos jogos de `matchday <= N` ficaram pendentes por terem data posterior a `as_of_utc`).

---

## 5. Modelagem Estatística

### 5.1 Ponderação Exponencial por Data Real
Cada partida concluída $k$ disputada em $t_k \le t_{\text{ref}}$ recebe peso:

$$w_k = \exp\!\left(-\xi \cdot \Delta t_k\right), \qquad \Delta t_k = \frac{t_{\text{ref}} - t_k}{1\text{ dia}}, \qquad \xi = \frac{\ln 2}{H}$$

- Meia-vida padrão inicial: $H = 180$ dias (uma partida de 6 meses atrás pesa metade de uma partida de hoje; uma partida de 1 ano atrás pesa 25%). O parâmetro $H$ fica em `config.toml` e pode ser auditado/calibrado via backtest walk-forward.

### 5.2 Modelo Poisson com Ajuste de Dixon-Coles
Para mandante $i$ e visitante $j$, as taxas de gols esperados são:

$$\lambda_{ij} = \exp(\mu + \alpha_i - \beta_j + \gamma), \qquad \mu_{ij} = \exp(\mu + \alpha_j - \beta_i)$$

onde:
- $\mu$: intercepto global de gols por equipe;
- $\gamma$: efeito de mando de campo (*home advantage*);
- $\alpha_t$: força de ataque do clube $t$ (maior $\alpha_t$ = mais gols marcados);
- $\beta_t$: solidez defensiva do clube $t$ (maior $\beta_t$ = menos gols sofridos).

A probabilidade conjunta do placar $(x, y)$ inclui a correção de Dixon-Coles $\tau_{\lambda,\mu}(x,y)$ para placares baixos:

$$P(X = x, Y = y) = \tau_{\lambda,\mu}(x,y)\,\frac{\lambda^x e^{-\lambda}}{x!}\,\frac{\mu^y e^{-\mu}}{y!}$$

$$\tau_{\lambda,\mu}(x,y) = \begin{cases} 1 - \lambda\mu\rho & (x,y) = (0,0) \\ 1 + \lambda\rho & (x,y) = (0,1) \\ 1 + \mu\rho & (x,y) = (1,0) \\ 1 - \rho & (x,y) = (1,1) \\ 1 & \text{demais placares} \end{cases}$$

Com restrição de factibilidade $\rho \in [-0.25, 0.25]$ e garantia numérica de $\tau_{\lambda,\mu}(x,y) > 0$ em todas as partidas (com renormalização da matriz truncada em $G_{\max}$ para soma exata igual a `1.0`).

### 5.3 Cold Start dos Recém-Promovidos com Prior Empírico no L2
Os 4 clubes presentes na temporada-alvo sem partidas na temporada anterior da Série A dentro da janela de treino são marcados como `is_promoted = true`.

O ajuste ocorre em **dois passos limpos e sem circularidade**:
1. **Estimação do prior dos 4 piores da temporada anterior:** ajusta-se o modelo **exclusivamente** sobre os jogos concluídos da temporada anterior (com regularização L2 centrada em `0`) e identificam-se os 4 rebaixados daquela temporada — os 4 últimos clubes da classificação final oficial da temporada anterior (validados pela diferença entre os clubes da temporada anterior e os da temporada-alvo, garantindo que nenhum dado da temporada-alvo entre no cálculo do prior). Calcula-se a média dos parâmetros desses 4 clubes:
   $$\alpha_{\text{prom}} = \frac{1}{4}\sum_{t \in \text{Z4}_{\text{ant}}} \alpha_t, \qquad \beta_{\text{prom}} = \frac{1}{4}\sum_{t \in \text{Z4}_{\text{ant}}} \beta_t$$
2. **Ajuste principal com regularização L2 centrada no prior de cada clube:**
   $$\min_{\theta} \; -\sum_{k} w_k \ln P(x_k, y_k \mid \theta) + \frac{\lambda_{\text{L2}}}{2} \sum_{t} \left[(\alpha_t - \alpha_{\text{prior},t})^2 + (\beta_t - \beta_{\text{prior},t})^2\right]$$
   - Para os 4 recém-promovidos: $(\alpha_{\text{prior},t}, \beta_{\text{prior},t}) = (\alpha_{\text{prom}}, \beta_{\text{prom}})$.
   - Para clubes com histórico recente na Série A: $(\alpha_{\text{prior},t}, \beta_{\text{prior},t}) = (0, 0)$.

**Propriedades garantidas:**
- Com 0 jogos disputados na temporada-alvo, a condição de otimalidade fixa exatamente $\alpha_t = \alpha_{\text{prom}}$ e $\beta_t = \beta_{\text{prom}}$.
- Conforme o clube promovido acumula partidas na Série A, o termo de verossimilhança ponderada supera gradualmente o prior, puxando suavemente sua força estimada para o desempenho real em campo — sem saltos artificiais em direção à média da liga após 1 ou 2 jogos.
- A penalização L2 garante identificabilidade numérica do modelo sem fixar arbitrariamente um clube como âncora. Para apresentação na UI, $\alpha_t$ e $\beta_t$ são centralizados em relação à média dos 20 clubes da temporada-alvo (com ajuste compensatório em $\mu$, preservando identicamente todos os $\lambda_{ij}, \mu_{ij}$).
- Otimização via `scipy.optimize.minimize` (`L-BFGS-B`) com gradientes analíticos para convergência rápida e estável.

---

## 6. Simulação Monte Carlo e Critérios Oficiais da CBF

- **Matriz de placares:** truncada em $G_{\max} = 7$ (grade $8 \times 8 = 64$ placares de `0x0` a `7x7`, cobrindo >99,98% da massa de probabilidade) e renormalizada para soma exata `1.0`. *(Mesma grade usada tanto no NumPy quanto no `simulator.json` para paridade exata com o Web Worker.)*
- **Execução no engine Python (NumPy vetorizado):**
  - `N = 10_000` simulações independentes por rodada com semente determinística configurável (`seed = 2026`).
  - Amostragem vetorizada via CDF acumulada + `np.searchsorted` para todos os jogos restantes.
  - Acumulação dos placares sobre a tabela atual até `as_of_utc` em matrizes `(N, 20)`.
- **Ordenação oficial da Série A (CBF):**
  1. **Pontos (`P`)** — maior vence
  2. **Vitórias (`V`)** — maior vence
  3. **Saldo de Gols (`SG`)** — maior vence
  4. **Gols Pró (`GP`)** — maior vence
  5. **Desempate residual:** perturbação aleatória uniforme minúscula por cenário (evitando viés alfabético nos casos raríssimos de empate exato nos 4 critérios).
- **Métricas calculadas por clube:**
  - `expected_points`, `points_p10`, `points_p50`, `points_p90`
  - `prob_title` (1º), `prob_g4` (1º–4º), `prob_g6` (1º–6º), `prob_z4` (17º–20º)
  - `position_probs`: vetor completo de 20 posições (1º ao 20º).

---

## 7. Validação Científica (Backtest Walk-Forward)

- **Protocolo livre de vazamento:** para cada bloco de partidas disputadas na temporada-alvo (da rodada 1 até `cutoff_round`), o modelo é retreinado **estritamente** com partidas de data real anterior ao início daquela data/bloco (`utcDate < t_eval`), aplicando o mesmo decaimento exponencial e o mesmo cold start L2 dos promovidos.
- **Avaliação de probabilidades 1X2** ($p = (p_H, p_D, p_A)$ vs. desfecho real one-hot $y$):
  - **Brier Score multi-classe:** $\text{BS} = \frac{1}{M}\sum_{m=1}^{M}\sum_{c} (p_{m,c} - y_{m,c})^2$ (menor é melhor).
  - **Log-Loss multi-classe:** $\text{LL} = -\frac{1}{M}\sum_{m=1}^{M}\sum_{c} y_{m,c}\ln(\max(p_{m,c}, 10^{-15}))$ (menor é melhor).
  - **RPS (Ranked Probability Score):** métrica ordinal padrão em previsão esportiva (menor é melhor).
  - **Acurácia (Acerto do desfecho mais provável):** métrica intuitiva auxiliar.
- **Baseline ingênuo (também sem vazamento):** frequências empíricas históricas de `(Mandante, Empate, Visitante)` calculadas em janela expansiva apenas com jogos anteriores a `t_eval`.
- **Skill Scores:** melhora percentual relativa frente ao baseline: $1 - \frac{\text{Score}_{\text{modelo}}}{\text{Score}_{\text{baseline}}}$.
- **Curva de calibração:** agrupamento das probabilidades previstas em faixas (ex.: 10 bins de largura `0.10`, mesclando extremos vazios se necessário na visualização) comparando `mean_predicted` vs. `observed_frequency`, acompanhada do **ECE (*Expected Calibration Error*)**.

---

## 8. Evolução Histórica (`history.json`)

- Para alimentar os gráficos rodada a rodada sem depender de estado mutável salvo entre execuções de CI, o pipeline gera snapshots sequenciais para $r \in \{0, 1, \dots, R_{\text{cutoff}}\}$:
  - $r = 0$ representa a projeção de **pré-temporada** (usando a temporada anterior + prior empírico dos 4 promovidos antes da bola rolar).
  - Para cada $r \ge 1$, resolve-se `as_of_utc(r)` pelo algoritmo resistente a adiados (Seção 4.3), reajusta-se o Dixon-Coles com jogos até `as_of_utc(r)` e executa-se o Monte Carlo para os jogos restantes a partir daquele instante.
- Tempo estimado total para 31 snapshots em NumPy + L-BFGS-B com gradiente analítico: ~5 a 10 segundos.

---

## 9. Contratos JSON (`web/public/data/`)

Todos os arquivos possuem `schema_version: "1.0"` e timestamps ISO-8601 UTC.

### 9.1 `latest.json`
Snapshot atual para a Visão 1 (Classificação & Projeções):
```json
{
  "schema_version": "1.0",
  "generated_at": "2026-12-05T23:00:00Z",
  "competition": "BSA",
  "target_season": 2026,
  "training_seasons": [2025, 2026],
  "cutoff_round": 30,
  "as_of_utc": "2026-10-26T03:00:00Z",
  "is_cutoff_mode": true,
  "simulations": 10000,
  "completed_matches": 298,
  "remaining_matches": 82,
  "postponed_pending_count": 2,
  "model_params": {
    "intercept": 0.14,
    "home_advantage": 0.36,
    "rho": -0.07,
    "half_life_days": 180,
    "l2_penalty": 0.15,
    "promoted_prior": { "attack": -0.22, "defense": -0.19 },
    "promoted_team_ids": [1, 2, 3, 4]
  },
  "teams": [
    {
      "id": 1783,
      "name": "CR Flamengo",
      "short_name": "Flamengo",
      "tla": "FLA",
      "crest": "https://...",
      "is_promoted": false,
      "current": {
        "rank": 1, "played": 30, "points": 63,
        "wins": 19, "draws": 6, "losses": 5,
        "gf": 54, "ga": 25, "gd": 29
      },
      "ratings": { "attack": 0.34, "defense": 0.28, "overall": 0.62 },
      "projections": {
        "projected_rank": 1,
        "expected_points": 78.4,
        "points_p10": 72, "points_p50": 78, "points_p90": 84,
        "prob_title": 0.524, "prob_g4": 0.986, "prob_g6": 0.998, "prob_z4": 0.0,
        "position_probs": [0.524, 0.261, "... 20 floats ..."]
      },
      "next_match": {
        "match_id": 123456,
        "matchday": 31,
        "utc_date": "2026-11-01T19:00:00Z",
        "opponent_short_name": "Palmeiras",
        "opponent_tla": "PAL",
        "is_home": true,
        "p_win": 0.48, "p_draw": 0.27, "p_loss": 0.25
      }
    }
  ]
}
```

### 9.2 `simulator.json`
Contrato otimizado para o Web Worker TypeScript da Visão 4:
```json
{
  "schema_version": "1.0",
  "generated_at": "2026-12-05T23:00:00Z",
  "target_season": 2026,
  "cutoff_round": 30,
  "as_of_utc": "2026-10-26T03:00:00Z",
  "default_simulations": 10000,
  "max_goals": 7,
  "teams": [
    {
      "idx": 0, "id": 1783, "short_name": "Flamengo", "tla": "FLA", "crest": "https://...",
      "played": 30, "points": 63, "wins": 19, "draws": 6, "losses": 5, "gf": 54, "ga": 25
    }
  ],
  "matches": [
    {
      "id": 123456,
      "matchday": 31,
      "utc_date": "2026-11-01T19:00:00Z",
      "is_postponed": false,
      "home_idx": 0,
      "away_idx": 1,
      "expected_goals": [1.58, 1.04],
      "probs_1x2": [0.482, 0.269, 0.249],
      "score_probs": [0.0721, 0.0704, "... 64 floats (row-major h * 8 + a) ..."]
    }
  ]
}
```
- **Nota de design do `score_probs`:** enviar os 64 floats da matriz Dixon-Coles normalizada (`h = 0..7, a = 0..7`, arredondados em 5 casas) permite ao Web Worker pré-computar na memória:
  1. a **CDF incondicional** (para jogos livres); e
  2. as **3 CDFs condicionais** (`HOME`: somente `h > a`, `DRAW`: somente `h == a`, `AWAY`: somente `h < a`), renormalizadas no Worker — viabilizando travas de resultado simples (`V / E / D`) com saldo de gols e gols pró realistas sem inflar o JSON.

### 9.3 `history.json`
Séries paralelas para a Visão 2 (Evolução Rodada a Rodada):
```json
{
  "schema_version": "1.0",
  "generated_at": "2026-12-05T23:00:00Z",
  "target_season": 2026,
  "cutoff_round": 30,
  "rounds": [
    { "round": 0, "label": "Pré", "as_of_utc": "2026-03-28T00:00:00Z", "completed_matches": 0 },
    { "round": 1, "label": "R1", "as_of_utc": "2026-03-31T03:00:00Z", "completed_matches": 10 }
  ],
  "teams": [
    {
      "id": 1783, "short_name": "Flamengo", "tla": "FLA", "crest": "https://...",
      "rank": [1, 2, "..."],
      "points": [0, 3, "..."],
      "expected_points": [71.2, 72.5, "..."],
      "prob_title": [0.24, 0.27, "..."],
      "prob_g4": [0.78, 0.81, "..."],
      "prob_g6": [0.90, 0.92, "..."],
      "prob_z4": [0.01, 0.01, "..."],
      "attack": [0.31, 0.32, "..."],
      "defense": [0.26, 0.25, "..."]
    }
  ]
}
```

### 9.4 `validation.json`
Métricas walk-forward para a Visão 3 (Transparência & Validação):
```json
{
  "schema_version": "1.0",
  "generated_at": "2026-12-05T23:00:00Z",
  "target_season": 2026,
  "evaluated_rounds": [1, 30],
  "total_matches_evaluated": 298,
  "summary": {
    "model": { "brier": 0.562, "log_loss": 0.964, "rps": 0.194, "accuracy": 0.527 },
    "baseline": { "brier": 0.618, "log_loss": 1.041, "rps": 0.219, "accuracy": 0.466 },
    "skill_score_brier": 0.091,
    "skill_score_log_loss": 0.074,
    "ece": 0.024
  },
  "calibration": [
    { "bin_start": 0.0, "bin_end": 0.1, "mean_predicted": 0.068, "observed_frequency": 0.062, "count": 48 }
  ],
  "outcome_breakdown": {
    "home": { "mean_predicted": 0.471, "observed_frequency": 0.476 },
    "draw": { "mean_predicted": 0.272, "observed_frequency": 0.268 },
    "away": { "mean_predicted": 0.257, "observed_frequency": 0.255 }
  },
  "by_round": [
    {
      "round": 1, "matches": 10,
      "model_brier": 0.54, "baseline_brier": 0.62,
      "cumulative_model_brier": 0.54, "cumulative_baseline_brier": 0.62,
      "cumulative_model_log_loss": 0.93, "cumulative_baseline_log_loss": 1.04
    }
  ]
}
```

---

## 10. Motor do Simulador "E se?" no Navegador (Web Worker)

- **Execução assíncrona:** roda em `monteCarlo.worker.ts` com `Float32Array` e `Int16Array` para não bloquear a interface.
- **Modos de trava por partida:**
  1. **Livre:** sorteia da CDF incondicional da matriz Dixon-Coles.
  2. **Resultado simples (`HOME` / `DRAW` / `AWAY`):** sorteia da **CDF condicional** daquela partida restrita ao desfecho escolhido (`h > a`, `h == a` ou `h < a`), mantendo saldo de gols e gols pró estatisticamente coerentes nos critérios de desempate da CBF.
  3. **Placar exato (`h - a`):** aplica deterministicamente o placar exato em todos os 10.000 cenários.
- **Common Random Numbers (CRN) para deltas limpos:**
  - O Worker usa um PRNG determinístico rápido (`mulberry32` / `xoshiro128**`) avançando de forma estritamente determinística por `(simulação, partida)` — consumindo o gerador mesmo quando uma partida está travada com placar exato (ou derivando uma semente por índice `(sim, match_idx)`) para que o stream aleatório dos demais jogos nunca se desloque.
  - A linha de base ("sem travas") é calculada uma única vez na inicialização do Worker com essa mesma semente.
  - Quando o usuário trava um ou mais jogos, todos os jogos não travados consomem exatamente os mesmos números aleatórios da linha de base. Resultado: o delta exibido (`+4,8 pp`, `-2,1 pp`) reflete **100% o impacto das travas escolhidas**, sem oscilação aleatória em clubes não afetados, e com delta exato de `0,0 pp` quando nenhuma trava está ativa.
- **Alvo de desempenho:** 10.000 simulações em `< 150 ms` em máquina comum (tipicamente `30–70 ms` na rodada 30).

---

## 11. Interface Web (Jornalismo de Dados Esportivo)

- **Stack:** React + TypeScript + Vite + Tailwind CSS (sem dependências pesadas desnecessárias; gráficos em SVG responsivo ou Recharts).
- **Direção visual:** editorial limpo e sóbrio (estilo FiveThirtyEight / The Upshot), tema claro de alto contraste, `font-variant-numeric: tabular-nums` em todas as tabelas, cores semânticas consistentes:
  - Título: destaque âmbar/esmeralda
  - G4 (Libertadores direta): verde
  - G6 (Pré-Libertadores): azul
  - Z4 (Rebaixamento): vermelho coral
- **Cabeçalho contextual:** identifica competição, temporada, data/rodada de corte (`Rodada 30 · 2026`), badge discreto de jogos adiados pendentes e data da última geração.
- **4 Visões:**
  1. **Classificação & Projeções:** tabela completa ordenável (atual, pts esperados, Título, G4, G6, Z4, Ataque, Defesa), escudos, indicador de recém-promovido, gráfico de dispersão Ataque × Defesa e painel expansível com distribuição das 20 posições finais do clube.
  2. **Evolução:** gráficos de linha rodada a rodada (Título, G4, G6, Z4, Pontos Esperados) com presets de seleção (Top 6, Briga pelo Título, Briga contra Z4, seleção customizada).
  3. **Validação:** cards comparativos Modelo vs. Baseline (Brier, Log-Loss, RPS, ECE), gráfico da Curva de Calibração (`previsto × observado` com diagonal ideal `y = x`), evolução do Brier acumulado e resumo metodológico acessível.
  4. **Simulador "E se?":** lista de jogos restantes agrupados por rodada (com jogos adiados sinalizados), botões rápidos `M / E / V` (trava condicional) + inputs de placar exato, presets rápidos, limpeza de travas e tabela ao vivo com probabilidades atualizadas, deltas em pontos percentuais (`pp`) e tempo de execução no navegador.

---

## 12. Portão de Qualidade (Pytest) e Automação (GitHub Actions)

### 12.1 Suíte Pytest (`engine/tests/`)
Bloqueia qualquer publicação se qualquer verificação falhar:
- **Regras de negócio:** desempate CBF (`P -> V -> SG -> GP`), conversão `--cutoff-round` com jogos adiados, mascaramento de resultados futuros.
- **Modelagem:** soma = `1.0` e não-negatividade da matriz Dixon-Coles, convergência do otimizador (sem `NaN`/`Inf`), prior empírico dos recém-promovidos (0 jogos = prior exato; muitos jogos = converge aos dados).
- **Zero vazamento:** verificação explícita de que o treino em cada passo do walk-forward contém apenas jogos com `utcDate < t_eval`.
- **Sanidade dos contratos JSON:** schema Pydantic válido, 20 clubes, `sum(prob_title) ≈ 1.0`, `sum(prob_g4) ≈ 4.0`, `sum(prob_g6) ≈ 6.0`, `sum(prob_z4) ≈ 4.0`, matriz `position_probs` duplamente estocástica, balanço de vitórias == derrotas e GP == GC na tabela atual, soma de jogos concluídos + restantes == 380.

### 12.2 Workflows GitHub Actions
- **`update-data.yml`:**
  - Disparos: cron pós-rodada (configurável, ex.: segundas e quintas às 07:00 UTC) + `workflow_dispatch` manual com parâmetros opcionais (`target_season`, `cutoff_round`, `cutoff_date`).
  - Executa `uv sync`, roda o pipeline com `FOOTBALL_DATA_API_KEY` do Secret, executa `uv run pytest` como portão obrigatório e só faz commit/push em `web/public/data/*.json` se todos os testes passarem e houver alteração nos dados.
- **`deploy-pages.yml`:**
  - Disparo: push em `main` alterando `web/**` + `workflow_dispatch`.
  - Executa `npm ci`, `npm run test` (Vitest), `npm run build` e publica no GitHub Pages via `actions/deploy-pages`.

---

## 13. Plano de Fases

| Fase | Escopo | Entregável verificável |
|---|---|---|
| **Fase 1** | Fundação Python (`uv`), cliente API `football-data.org` com cache/rate-limit, ingestão 2025+2026 e corte temporal resistente a adiados | Dados reais cacheados localmente + testes Pytest de corte e cache passando |
| **Fase 2** | Modelo Dixon-Coles ponderado + L2 com prior Série B, Monte Carlo NumPy (CBF), walk-forward validation, histórico e contratos JSON | 4 JSONs reais (corte Rodada 30 de 2026) gerados + suíte Pytest completa passando |
| **Fase 3** | Frontend React + TS + Vite + Tailwind: design editorial + Visões 1 (Classificação), 2 (Evolução) e 3 (Validação) | App rodando localmente com os dados reais e visual de jornalismo de dados |
| **Fase 4** | Simulador "E se?" no Web Worker (CRN + amostragem condicional V/E/D + placar exato) + testes Vitest | Recálculo de 10.000 cenários <150 ms no navegador com deltas exatos |
| **Fase 5** | GitHub Actions (`update-data.yml` e `deploy-pages.yml`), polimento mobile/desktop, validação ponta a ponta e `README.md` (guia de virada 2027) | Repositório pronto para operar no GitHub Pages com custo zero |
