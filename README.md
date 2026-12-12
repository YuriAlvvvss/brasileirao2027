<div align="center">

# ⚽ Brasileirão Probabilístico · Série A

**Motor estatístico Dixon-Coles, simulação Monte Carlo sob os critérios oficiais da CBF e simulador interativo "E se?" executado no navegador — com infraestrutura de custo zero.**

[![CI](https://github.com/YuriAlvvvss/brasileirao2027/actions/workflows/ci.yml/badge.svg)](https://github.com/YuriAlvvvss/brasileirao2027/actions/workflows/ci.yml)
[![Update Model & Data](https://github.com/YuriAlvvvss/brasileirao2027/actions/workflows/update_model.yml/badge.svg)](https://github.com/YuriAlvvvss/brasileirao2027/actions/workflows/update_model.yml)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)](engine/pyproject.toml)
[![uv](https://img.shields.io/badge/uv-gerenciado-DE5FE9?logo=astral&logoColor=white)](https://docs.astral.sh/uv/)
[![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](web/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](web/tsconfig.json)
[![Vite 6](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)](web/vite.config.ts)
[![Tailwind CSS 4](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)](web/package.json)
[![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel&logoColor=white)](web/vercel.json)

[Visão Geral](#-visão-geral) ·
[Funcionalidades](#-funcionalidades) ·
[Arquitetura](#-arquitetura) ·
[Metodologia](#-metodologia) ·
[Resultados](#-resultados-do-backtest) ·
[Início Rápido](#-início-rápido) ·
[Deploy](#-deploy--automação) ·
[Virada 2027](#-virada-para-o-brasileirão-2027)

</div>

---

## 📌 Visão Geral

Tabelas de classificação mostram apenas o passado. Este projeto responde, com **probabilidades auditáveis e calibradas**, às perguntas que realmente importam no campeonato:

> **Quem será campeão? Quem vai à Libertadores (G4/G6)? Quem corre risco real de rebaixamento (Z4)?**

A cada rodada, um pipeline em Python ingere os dados oficiais da [football-data.org](https://www.football-data.org/), calibra um modelo **Dixon-Coles ponderado no tempo**, executa **10.000 simulações Monte Carlo** da temporada, valida o modelo com um **backtest walk-forward sem vazamento temporal** e publica quatro contratos JSON estáticos. Uma aplicação web em React consome esses dados e permite ao usuário recalcular todos os cenários **diretamente no navegador**.

| | |
| :--- | :--- |
| **Vitrine atual** | Janela `2025 + 2026` com corte na **Rodada 30 de 2026** — 299 jogos concluídos, 81 restantes (1 adiado pendente) |
| **Pronto para 2027** | A virada para a temporada ao vivo exige apenas a edição de [`engine/config.toml`](engine/config.toml) |
| **Custo de infraestrutura** | **R$ 0** — GitHub Actions + CDN da Vercel, sem backend nem banco de dados |

<!--
  Espaço reservado para captura de tela da interface.
  Salve o print em docs/preview.png e substitua este comentário por:
  <p align="center"><img src="docs/preview.png" alt="Interface do Brasileirão Probabilístico" width="900"></p>
-->

---

## ✨ Funcionalidades

### Quatro visões editoriais

| Visão | Descrição |
| :--- | :--- |
| 📊 **Classificação & Projeções** | Tabela ordenável com campanha atual, ratings de ataque/defesa, pontos esperados (`P10–P90`) e probabilidades de **Título**, **G4**, **G6** e **Z4**. Inclui dispersão *Ataque × Defesa* e painel por clube com a distribuição completa do 1º ao 20º lugar. |
| 🎛️ **Simulador "E se?"** | Trave resultados (`1` / `X` / `2`) ou placares exatos em qualquer jogo restante e recalcule **10.000 temporadas em tempo real** via Web Worker, com deltas em pontos percentuais (`pp`) livres de ruído nos clubes não afetados. |
| 📈 **Evolução** | Trajetória rodada a rodada (da pré-temporada `R0` ao corte atual) das probabilidades e dos pontos esperados, com presets editoriais (*Título*, *G4*, *Z4*, *Top 6*, *Recém-promovidos*). |
| 🔬 **Validação** | Painel de transparência científica: modelo vs. baseline em **RPS**, **Brier**, **Log-Loss**, **Acurácia** e **ECE**, curva de calibração e erro acumulado por rodada. |

### Diferenciais técnicos

- **Zero vazamento temporal** — corte por timestamp UTC, resistente a jogos adiados, com testes automatizados que garantem a ausência de *leakage* no walk-forward.
- **Cold start dos promovidos** — prior empírico derivado dos rebaixados da temporada anterior, aplicado via regularização L2.
- **Regras oficiais da CBF** — desempate por Pontos → Vitórias → Saldo de Gols → Gols Pró.
- **Simulação client-side de alta performance** — `Common Random Numbers` + CDFs condicionais em `Float64Array`, ~60 ms para 10.000 cenários.
- **Publicação protegida por *quality gate*** — nenhum dado é publicado sem passar por `ruff`, `pytest`, `vitest`, *typecheck* e *build*.

---

## 🏗️ Arquitetura

```mermaid
flowchart TD
    API["football-data.org · API v4"] --> GHA["GitHub Actions · update_model.yml<br/>Seg/Qui 06:00 BRT"]

    subgraph Engine["Motor Estatístico · engine/ · Python 3.12 + uv"]
        ING["Ingestão + cache<br/>corte as_of_utc"]
        DC["Dixon-Coles ponderado<br/>+ prior L2"]
        MC["Monte Carlo 10.000×<br/>critérios CBF"]
        WF["Backtest walk-forward<br/>+ contratos Pydantic"]
        ING --> DC --> MC --> WF
    end

    GHA --> ING
    WF --> QG["Quality Gate<br/>pytest · vitest · typecheck · build"]
    QG --> DIFF{"Diff semântico<br/>nos JSONs?"}
    DIFF -- "Não / dry_run" --> SKIP["Encerra sem commit"]
    DIFF -- "Sim" --> JSON["Commit dos 4 JSONs<br/>web/public/data/"]
    JSON --> HOOK["Vercel Deploy Hook"]
    HOOK --> CDN["Vercel CDN"]
    CDN --> APP["Navegador<br/>React + Web Worker"]
```

### Contratos de dados (`web/public/data/`)

| Arquivo | Responsabilidade |
| :--- | :--- |
| [`latest.json`](web/public/data/latest.json) | Classificação atual, ratings, projeções (`P10/P50/P90`, Título/G4/G6/Z4), distribuição de posições e próximo jogo |
| [`simulator.json`](web/public/data/simulator.json) | Matrizes de placares 8×8 pré-calculadas para cada jogo pendente, consumidas pelo Web Worker |
| [`history.json`](web/public/data/history.json) | Séries rodada a rodada (`R0` → corte) de probabilidades, pontos esperados e ratings |
| [`validation.json`](web/public/data/validation.json) | Métricas do backtest, curva de calibração e evolução do erro por rodada |

Todos os contratos são versionados (`schema_version`), validados por Pydantic no motor e tipados em [`contracts.ts`](web/src/types/contracts.ts) no frontend.

---

## 🧮 Metodologia

<details open>
<summary><strong>1. Modelo de Poisson com ajuste de Dixon-Coles</strong></summary>

<br/>

Para o mandante $i$ e o visitante $j$, as taxas de gols esperados são:

$$\lambda_{ij} = \exp(\mu + \alpha_i - \beta_j + \gamma), \qquad \mu_{ij} = \exp(\mu + \alpha_j - \beta_i)$$

em que $\alpha$ é a força de ataque, $\beta$ a solidez defensiva, $\mu$ o intercepto global e $\gamma$ a vantagem de mando. A correção $\tau_{\lambda,\mu}(x,y)$, com $\rho \in [-0{,}25;\ 0{,}25]$, ajusta a dependência dos placares baixos (0×0, 1×0, 0×1, 1×1). A otimização usa `L-BFGS-B` com gradientes analíticos.

</details>

<details>
<summary><strong>2. Ponderação exponencial no tempo</strong></summary>

<br/>

Cada partida recebe peso $w_k = \exp(-\xi\,\Delta t_k)$, com $\xi = \ln 2 / H$ e meia-vida padrão $H = 180$ dias — uma partida de seis meses atrás pesa metade de uma partida recente.

</details>

<details>
<summary><strong>3. Cold start dos recém-promovidos (prior empírico L2)</strong></summary>

<br/>

1. O modelo é ajustado exclusivamente na temporada anterior e calcula-se a força média dos 4 rebaixados.
2. No ajuste principal, a penalização L2 ($\lambda = 2{,}0$) é centrada nesse prior para os promovidos e em `0` para os demais clubes.

Na Rodada 0, os promovidos começam no patamar do Z4 anterior e convergem suavemente para o desempenho real conforme acumulam jogos.

</details>

<details>
<summary><strong>4. Corte temporal resistente a jogos adiados</strong></summary>

<br/>

`--cutoff-round N` é convertido em um instante `as_of_utc` usando a **mediana** dos horários da rodada e um bloco principal de ±4 dias, evitando que um único jogo adiado arraste a janela. Partidas posteriores ao corte têm o placar mascarado.

</details>

<details>
<summary><strong>5. Monte Carlo sob os critérios da CBF</strong></summary>

<br/>

10.000 temporadas são sorteadas a partir da matriz de placares 8×8 ($G_{\max} = 7$, renormalizada), com ordenação por **P → V → SG → GP** e desempate residual aleatório (sem viés alfabético). No navegador, o motor TypeScript usa `xoshiro128**` com **Common Random Numbers**, garantindo que travar um resultado altere apenas os clubes efetivamente afetados.

</details>

> 📘 A especificação matemática e técnica completa está em [`SPEC.md`](SPEC.md).

---

## 📊 Resultados do Backtest

**Brasileirão 2026 · Rodadas 1–30 · 299 partidas avaliadas.** Cada dia de jogos é previsto por um modelo retreinado apenas com resultados anteriores e comparado a um baseline de frequências históricas (Mandante/Empate/Visitante).

| Métrica | Dixon-Coles | Baseline | Ganho |
| :--- | :---: | :---: | :---: |
| **RPS** ↓ | **0,2050** | 0,2175 | **+5,75%** |
| **Brier Score** ↓ | **0,6172** | 0,6377 | **+3,21%** |
| **Log-Loss** ↓ | **1,0250** | 1,0572 | **+3,05%** |
| **Acurácia 1X2** ↑ | **51,17%** | 47,49% | **+3,68 pp** |
| **ECE** ↓ | **0,0260** | — | Bem calibrado |

**Calibração por desfecho (previsto × observado):** Mandante 48,5% × 47,5% · Empate 24,6% × 28,1% · Visitante 26,9% × 24,4%.

---

## 🧰 Stack

| Camada | Tecnologias |
| :--- | :--- |
| **Motor estatístico** | Python 3.12 · NumPy · SciPy · Pydantic · httpx · Rich · uv |
| **Frontend** | React 18 · TypeScript 5 · Vite 6 · Tailwind CSS 4 · Recharts · Lucide |
| **Qualidade** | Pytest · Ruff · Vitest · `tsc --noEmit` |
| **Infraestrutura** | GitHub Actions · Vercel (CDN + Deploy Hooks) |
| **Dados** | [football-data.org API v4](https://www.football-data.org/) |

---

## 📁 Estrutura do Repositório

```text
brasileirao2027/
├── .github/workflows/
│   ├── ci.yml                 # Lint, testes, typecheck e build em push/PR
│   └── update_model.yml       # Atualização agendada + quality gate + deploy
├── engine/                    # Motor estatístico (Python 3.12 + uv)
│   ├── config.toml            # Temporadas, corte e hiperparâmetros
│   ├── .env.example           # Template da chave da API
│   ├── src/brasileirao/
│   │   ├── api_client.py      # Cliente football-data.org com cache e rate-limit
│   │   ├── ingestion.py       # Normalização e corte temporal
│   │   ├── model.py           # Dixon-Coles ponderado + prior L2
│   │   ├── simulator.py       # Monte Carlo vetorizado + critérios CBF
│   │   ├── validation.py      # Backtest walk-forward e métricas
│   │   ├── export.py          # Contratos Pydantic e escrita dos JSONs
│   │   ├── config.py          # Leitura de config.toml, .env e overrides
│   │   └── cli.py             # Ponto de entrada `brasileirao`
│   └── tests/                 # Pytest
├── web/                       # Frontend estático
│   ├── public/data/           # 4 contratos JSON gerados pelo motor
│   ├── src/
│   │   ├── components/        # Visões e componentes de UI
│   │   ├── lib/               # Núcleo Monte Carlo TS, formatação e dados
│   │   ├── workers/           # Web Worker do simulador
│   │   └── __tests__/         # Vitest
│   └── vercel.json            # Cache-Control para /data/*.json
├── SPEC.md                    # Especificação técnica completa
└── README.md
```

---

## 🚀 Início Rápido

### Pré-requisitos

- [Python 3.12+](https://www.python.org/) e [uv](https://docs.astral.sh/uv/)
- [Node.js 22 LTS](https://nodejs.org/) (ou 20+) e npm
- Chave gratuita da [football-data.org](https://www.football-data.org/client/register) — *opcional para rodar apenas o frontend*

### 1. Clonar o repositório

```bash
git clone https://github.com/YuriAlvvvss/brasileirao2027.git
cd brasileirao2027
```

### 2. Frontend (usa os dados já versionados)

```bash
cd web
npm ci
npm run dev
```

A aplicação ficará disponível em `http://localhost:5173`.

### 3. Motor estatístico (opcional — para regenerar os dados)

```bash
cd engine
uv sync --locked

cp .env.example .env
# Edite engine/.env e defina FOOTBALL_DATA_API_KEY

uv run brasileirao              # Usa o cache local dentro do TTL ou consulta a API
uv run brasileirao --refresh    # Força o download completo
uv run brasileirao --offline    # Execução determinística apenas com o cache
```

Os JSONs são gravados em `web/public/data/` e recarregados automaticamente pelo servidor de desenvolvimento.

### Referência da CLI

| Opção | Descrição |
| :--- | :--- |
| `--prior-season ANO` | Temporada anterior de apoio |
| `--target-season ANO` | Temporada-alvo |
| `--cutoff-round N` | Rodada de corte (resistente a jogos adiados) |
| `--cutoff-date ISO` | Corte explícito em ISO-8601 UTC (ex.: `2026-10-26T03:00:00Z`) |
| `--no-cutoff` | Ignora o corte do `config.toml` e usa todos os jogos concluídos |
| `--simulations N` | Número de simulações Monte Carlo |
| `--seed N` | Semente aleatória |
| `--half-life DIAS` | Meia-vida do decaimento exponencial |
| `--l2-penalty X` | Intensidade da regularização L2 |
| `--output-dir DIR` | Diretório de saída dos JSONs |
| `--no-export` | Executa apenas o diagnóstico, sem gravar arquivos |
| `--refresh` / `--offline` | Ignora o cache / usa apenas o cache |
| `--config PATH` | Caminho alternativo para o `config.toml` |

### Testes e qualidade

```bash
# Motor
cd engine
uv run ruff check src tests
uv run pytest

# Frontend
cd web
npm test
npm run typecheck
npm run build
```

| Suíte | Cobertura |
| :--- | :--- |
| **Pytest** | Desempate CBF, corte com jogos adiados, convergência e normalização do modelo, prior dos promovidos, ausência de vazamento no walk-forward, cache da API e sanidade dos contratos JSON |
| **Vitest** | Núcleo Monte Carlo (CRN e travas condicionais), formatação e estados de pré-temporada |

---

## ⚙️ Configuração

Toda a parametrização fica centralizada em [`engine/config.toml`](engine/config.toml):

```toml
[competition]
code = "BSA"
prior_season = 2025
target_season = 2026
cutoff_round = 30          # Remova para operar ao vivo

[model]
half_life_days = 180.0
l2_penalty = 2.0
max_goals = 7

[simulation]
n_simulations = 10000
seed = 2026
```

Nomes de exibição em PT-BR podem ser sobrescritos por ID da API na seção `[display_names]`.

> [!IMPORTANT]
> A chave `FOOTBALL_DATA_API_KEY` **nunca** deve ser versionada. Localmente ela é lida de `engine/.env`; em produção, de GitHub Secrets. Tanto `engine/.env` quanto `engine/cache/` estão no `.gitignore`.

---

## ☁️ Deploy & Automação

### Vercel

1. Importe o repositório em [vercel.com/new](https://vercel.com/new).
2. Configure o projeto:
   - **Root Directory:** `web`
   - **Framework Preset:** Vite
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
3. Clique em **Deploy**. O [`vercel.json`](web/vercel.json) já aplica `Cache-Control` adequado aos arquivos de `/data/*.json`.

### GitHub Secrets

Em **Settings → Secrets and variables → Actions**:

| Secret | Obrigatório | Finalidade |
| :--- | :---: | :--- |
| `FOOTBALL_DATA_API_KEY` | ✅ | Acesso à API da football-data.org |
| `VERCEL_DEPLOY_HOOK_URL` | Recomendado | Redeploy automático após atualização dos dados (*Project Settings → Git → Deploy Hooks*) |

### Workflows

| Workflow | Gatilho | O que faz |
| :--- | :--- | :--- |
| [`ci.yml`](.github/workflows/ci.yml) | Push e PR em `main` | `ruff`, `pytest`, `vitest`, *typecheck* e *build* |
| [`update_model.yml`](.github/workflows/update_model.yml) | Seg/Qui às 09:00 UTC + manual | Atualiza os dados, executa o *quality gate*, compara os JSONs ignorando `generated_at` e, se houver mudança real, faz commit e aciona o Deploy Hook |

O disparo manual aceita os parâmetros `prior_season`, `target_season`, `cutoff_round` (`none` para modo ao vivo) e `dry_run`.

---

## 🔄 Virada para o Brasileirão 2027

Assim que o calendário de 2027 estiver disponível na API:

**1. Valide sem publicar**

Em **Actions → Update Model & Data → Run workflow**, informe:

```text
prior_season: 2026
target_season: 2027
cutoff_round: none
dry_run: true
```

**2. Ative em produção**

```toml
# engine/config.toml
[competition]
code = "BSA"
prior_season = 2026
target_season = 2027
# cutoff_round removido → modo ao vivo (R0 → R38)
```

Faça commit em `main` e execute o workflow com `dry_run: false`. Na **Rodada 0**, a aplicação entra automaticamente em modo **Pré-temporada**, ordenando a tabela por pontos esperados e liberando as 38 rodadas no simulador.

---

## 🤝 Contribuindo

1. Faça um *fork* e crie uma branch: `git checkout -b feat/minha-melhoria`
2. Garanta que `ruff`, `pytest`, `npm test`, `npm run typecheck` e `npm run build` passam localmente
3. Use [Conventional Commits](https://www.conventionalcommits.org/pt-br/) (`feat:`, `fix:`, `chore:`…)
4. Abra um *Pull Request* descrevendo a motivação e o impacto da mudança

---

## 🙏 Créditos

- Dados fornecidos pela [football-data.org](https://www.football-data.org/).
- Dixon, M. J. & Coles, S. G. (1997). *Modelling Association Football Scores and Inefficiencies in the Football Betting Market*. Journal of the Royal Statistical Society: Series C, 46(2), 265–280.

---

<div align="center">

Desenvolvido por [**@YuriAlvvvss**](https://github.com/YuriAlvvvss) · Feito com ⚽ e estatística

</div>
