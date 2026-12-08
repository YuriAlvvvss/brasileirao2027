# Brasileirão Probabilístico · Série A

**Motor estatístico Dixon-Coles, validação walk-forward sem vazamento e simulador Monte Carlo interativo no navegador para o Campeonato Brasileiro da Série A — rodando 100% a custo zero.**

[![CI](https://github.com/YuriAlvvvss/brasileirao2027/actions/workflows/ci.yml/badge.svg)](https://github.com/YuriAlvvvss/brasileirao2027/actions/workflows/ci.yml)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)](engine/pyproject.toml)
[![React 18 · TypeScript](https://img.shields.io/badge/React%2018-TypeScript-3178C6?logo=react&logoColor=white)](web/package.json)
[![Vite 6](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)](web/vite.config.ts)
[![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel&logoColor=white)](web/vercel.json)

> **Demo online (Vercel):** `https://<seu-projeto>.vercel.app` *(atualize com a URL pública após conectar o repositório na Vercel)*
>
> **Vitrine atual:** janela móvel `2025 + 2026` com corte histórico na **Rodada 30 de 2026** (`299` jogos concluídos, `81` restantes — incluindo `1` jogo adiado pendente — e backtest walk-forward completo). Pronta para a virada ao vivo do **Brasileirão 2027** a partir da Rodada 0 (pré-temporada) editando apenas `engine/config.toml`.

<!--
  Espaço reservado para captura de tela da interface após o deploy na Vercel.
  Salve o print em docs/preview.png e substitua o comentário abaixo por:

  ![Interface do Brasileirão Probabilístico](docs/preview.png)
-->

---

## Visão Geral & Diferenciais

Tabelas de classificação tradicionais mostram apenas o passado. Este projeto aplica modelagem estatística de futebol e engenharia de dados automatizada para responder, com probabilidades auditáveis e calibradas, às principais perguntas do campeonato: **quem leva o título, quem briga por Libertadores (G4/G6) e quem corre risco real de rebaixamento (Z4)**.

### As 4 Visões da Aplicação

1. **Classificação (`StandingsView`):** tabela editorial ordenável combinando campanha atual, ratings de ataque e defesa, pontuação esperada (`P10–P90`), probabilidades de **Título**, **G4**, **G6** e **Z4**, gráfico de dispersão *Ataque × Defesa* e painel lateral por clube com distribuição completa do 1º ao 20º lugar e probabilidades do próximo confronto.
2. **Simulador "E se?" (`SimulatorView`):** permite travar resultados (`1`/`X`/`2`) ou placares exatos em qualquer partida restante (incluindo jogos adiados) e re-executar **10.000 temporadas Monte Carlo** em tempo real dentro de um **Web Worker** dedicado (~58 ms na Rodada 30), exibindo deltas limpos em pontos percentuais (`pp`) sem ruído estatístico em clubes não afetados.
3. **Evolução (`HistoryView`):** trajetória rodada a rodada (da pré-temporada `R0` até a rodada mais recente) de Título, G4, G6, Z4 e Pontos Esperados, com presets editoriais (*Título*, *G4*, *Z4*, *Top 6* e *Recém-promovidos*) e comparação livre entre clubes.
4. **Validação (`ValidationView`):** painel de transparência científica com backtest *walk-forward* sem vazamento temporal, comparando o modelo a um baseline histórico via **RPS**, **Brier Score**, **Log-Loss**, **Acurácia**, **ECE**, curva de calibração (*reliability diagram*) e erro acumulado por rodada.

### Por que Roda a Custo Zero

- **Zero backend e zero banco de dados:** todo o pipeline pesado (ingestão, estimação `L-BFGS-B`, simulações e backtest) roda gratuitamente no **GitHub Actions** duas vezes por semana e publica apenas **4 contratos JSON estáticos** (~120 KB no total).
- **Escalabilidade cliente-side:** o frontend estático é entregue globalmente pela CDN gratuita da **Vercel**, enquanto as 10.000 simulações interativas do *"E se?"* executam localmente no navegador do visitante via Web Worker — custo zero por acesso e latência de dezenas de milissegundos.
- **Publicação protegida por Quality Gate:** nenhum dado é commitado ou publicado sem passar integralmente por `pytest` (incluindo contratos Pydantic), `vitest`, `typecheck` e `vite build`, com diff semântico que evita commits vazios quando apenas o timestamp muda.

---

## Arquitetura

```mermaid
flowchart TD
    API["football-data.org · API v4"] --> GHA["GitHub Actions · update_model.yml (Seg/Qui 06:00 BRT)"]

    subgraph Engine["Motor Estatístico (/engine · Python 3.12 + uv)"]
        ING["Ingestão sem vazamento temporal · as_of_utc"]
        DC["Dixon-Coles 2 Estágios · Decaimento Exponencial + Prior L2"]
        MC["Monte Carlo 10.000 cenários · Critérios oficiais CBF"]
        WF["Backtest Walk-Forward · Validação Pydantic"]
        ING --> DC --> MC --> WF
    end

    GHA --> ING
    WF --> QG["Quality Gate · pytest + vitest + typecheck + build"]
    QG --> DIFF{"Diff semântico nos JSONs?"}
    DIFF -- "Não / dry_run" --> SKIP["Restaura timestamps e encerra sem commit"]
    DIFF -- "Sim" --> JSON["Commit & Push · 4 JSONs em web/public/data/"]
    JSON --> HOOK["Vercel Deploy Hook · POST condicional"]
    HOOK --> VERCEL["Vercel CDN · Build Vite + Cache-Control /data/*.json"]
    VERCEL --> APP["Navegador · React + TypeScript + Web Worker CRN (~58 ms)"]
```

### Contratos de Dados Estáticos (`web/public/data/`)

| Arquivo | Tamanho (R30) | Responsabilidade |
| :--- | :---: | :--- |
| `latest.json` | ~17 KB | Classificação atual, ratings de ataque/defesa, projeções (`P10`/`P50`/`P90`, Título/G4/G6/Z4), distribuição 1º–20º e próximo jogo |
| `simulator.json` | ~56 KB | Matrizes de placares $8 \times 8$ pré-calculadas para todos os jogos pendentes, alimentando o Web Worker do Simulador "E se?" |
| `history.json` | ~39 KB | Séries históricas rodada a rodada (`R0` até o corte atual) de probabilidades, pontos esperados e ratings por clube |
| `validation.json` | ~8 KB | Métricas do backtest walk-forward (RPS, Brier, Log-Loss, Acurácia, ECE), curva de calibração e evolução por rodada |

---

## Metodologia Estatística & Validação

### Pipeline de Modelagem e Simulação

1. **Modelo Poisson Bivariado de Dixon-Coles:** estima forças de ataque ($\alpha_t$), solidez defensiva ($\beta_t$), intercepto global ($\mu$), vantagem de mando de campo ($\gamma$) e correlação de placares baixos ($\rho \in [-0{,}25,\, 0{,}25]$) ajustando $0\times 0$, $1\times 0$, $0\times 1$ e $1\times 1$. A otimização usa `L-BFGS-B` com gradiente analítico exato (na R30/2026: $\mu = 0{,}0787$, $\gamma = 0{,}3359$, $\rho = -0{,}0984$).
2. **Decaimento exponencial por data real:** cada partida concluída recebe peso $w_k = \exp\!\left(-\frac{\ln 2}{H}\,\Delta t_k\right)$ com meia-vida $H = 180$ dias calculada sobre o intervalo exato até `as_of_utc`. Um corte temporal resistente a jogos adiados (mediana da rodada $\pm 4$ dias) mascara qualquer placar futuro, garantindo **zero leakage**.
3. **Cold start em 2 estágios com regularização L2:**
   - *Estágio 1:* ajusta o modelo exclusivamente na temporada anterior e extrai a força média dos 4 clubes rebaixados (Z4 — em 2026: $\alpha_{\text{prior}} = -0{,}2613$, $\beta_{\text{prior}} = -0{,}2055$).
   - *Estágio 2:* aplica penalização L2 ($\lambda = 2{,}0$) centrada nesse prior empírico para os 4 recém-promovidos da Série B (e em `0` para os demais). Na Rodada 0 os promovidos largam no patamar do Z4 e convergem suavemente conforme acumulam partidas em campo.
4. **Simulação Monte Carlo sob critérios oficiais da CBF:** sorteia **10.000 temporadas** a partir da matriz normalizada de placares $8 \times 8$ ($G_{\max} = 7$), ordenando rigorosamente por **Pontos (P) → Vitórias (V) → Saldo de Gols (SG) → Gols Pró (GP)**, com desempate residual uniforme sem viés alfabético.
5. **Common Random Numbers (CRN) + CDFs condicionais no Web Worker:** o motor TypeScript no navegador utiliza `xoshiro128**` avançando exatamente 1 passo por `(simulação, partida)` — travada ou não — e pré-computa 4 CDFs por confronto (`livre`, `1`, `X`, `2`) aceleradas por busca guiada em 64 faixas sobre `Float64Array`/`Int32Array`. Travar um resultado (`1`/`X`/`2`) amostra placares condicionais realistas (preservando SG e GP nos critérios CBF), zera o ruído Monte Carlo sobre clubes não afetados e completa 10.000 simulações em **~58 ms** na Rodada 30.

### Resultados do Backtest Walk-Forward (Brasileirão 2026 · R1–R30)

Cada dia civil de jogos (agrupado no fuso `UTC-3` / Brasília para evitar vazamento entre partidas da mesma noite) é previsto por um modelo retreinado exclusivamente com resultados de dias anteriores e comparado a um baseline expansivo baseado nas frequências históricas de Mandante/Empate/Visitante (`299` partidas avaliadas):

| Métrica | Modelo Dixon-Coles | Baseline Histórico | Ganho / Skill |
| :--- | :---: | :---: | :---: |
| **RPS** *(menor é melhor)* | **0,2050** | 0,2175 | **+5,75%** |
| **Brier Score** *(menor é melhor)* | **0,6172** | 0,6377 | **+3,21%** |
| **Log-Loss** *(menor é melhor)* | **1,0250** | 1,0572 | **+3,05%** |
| **Acurácia (1X2)** *(maior é melhor)* | **51,17%** | 47,49% | **+3,68 pp** |
| **ECE (Calibração)** *(menor é melhor)* | **0,0260** *(2,60%)* | — | Bem calibrado |

- **Calibração por desfecho (Previsto vs. Observado):** Mandante `48,5%` vs. `47,5%` · Empate `24,6%` vs. `28,1%` · Visitante `26,9%` vs. `24,4%`.
- **Performance no navegador:** **~58 ms** para simular 10.000 cenários completos (81 jogos restantes na R30) no Web Worker, mantendo a interface responsiva a 60 fps.

---

## Estrutura do Repositório

```text
brasileirao2027/
├── .github/workflows/
│   ├── ci.yml                # CI em push/PR na main (ruff, pytest, vitest, typecheck, build)
│   └── update_model.yml      # Cron Seg/Qui + Quality Gate + diff semântico + Vercel Deploy Hook
├── engine/                   # Pipeline estatístico Python 3.12 (uv)
│   ├── config.toml           # Temporadas, corte padrão, hiperparâmetros e overrides de nomes
│   ├── .env.example          # Template da chave da API (nunca versionar .env)
│   ├── src/brasileirao/      # Cliente API, ingestão, Dixon-Coles, Monte Carlo, validação e export
│   └── tests/                # Pytest (regras CBF, corte, modelo, zero leakage, contratos Pydantic)
├── web/                      # Frontend estático React 18 + TypeScript + Vite 6 + Tailwind v4
│   ├── vercel.json           # Política de Cache-Control para /data/*.json na Vercel
│   ├── vite.config.ts        # Build com base "/" por padrão e code-splitting por vendor
│   ├── public/data/          # 4 contratos JSON versionados (latest, simulator, history, validation)
│   └── src/                  # 4 visões, núcleo Monte Carlo TS (CRN), Web Worker e testes Vitest
├── SPEC.md                   # Especificação técnica e matemática completa
└── README.md
```

---

## Como Rodar Localmente

### Pré-requisitos

- **Python 3.12+** e **[uv](https://docs.astral.sh/uv/)**
- **Node.js 22 LTS** (ou 20+) e **npm**
- Chave gratuita da API v4 da [football-data.org](https://www.football-data.org/) *(opcional para rodar apenas o frontend ou reexecutar em modo `--offline` com cache local)*

### 1. Pipeline Python (`/engine`)

```bash
cd engine

# Instalar dependências exatas do uv.lock
uv sync --locked

# (Opcional para atualizar dados online) Configurar chave local da API
cp .env.example .env
# Preencha em engine/.env: FOOTBALL_DATA_API_KEY=sua_chave_aqui

# Executar o pipeline conforme engine/config.toml
uv run brasileirao              # usa cache local dentro do TTL ou consulta a API
uv run brasileirao --refresh    # força atualização completa na API
uv run brasileirao --offline    # 100% determinístico usando apenas engine/cache/

# Overrides pontuais via CLI (sem alterar engine/config.toml)
uv run brasileirao --prior-season 2026 --target-season 2027 --no-cutoff --no-export
uv run brasileirao --cutoff-round 0 --no-export
```

### 2. Frontend Web (`/web`)

```bash
cd web

# Instalar dependências fixadas no package-lock.json
npm ci

# Iniciar servidor de desenvolvimento (consome web/public/data/*.json)
npm run dev
```

### 3. Suíte de Testes, Lint e Build de Produção

```bash
# Engine (a partir da raiz ou de /engine)
uv --directory engine run ruff check src tests
uv --directory engine run pytest

# Web (a partir da raiz)
npm --prefix web test
npm --prefix web run typecheck
VITE_BASE_PATH=/ npm --prefix web run build
```

> **Windows (PowerShell):** caso a política de execução bloqueie `npm.ps1`, use `npm.cmd`; para definir a variável de ambiente antes do build, execute `$env:VITE_BASE_PATH="/"; npm.cmd --prefix web run build`.

---

## Deploy na Vercel & Automação

### 1. Conectar o Projeto na Vercel (Plano Gratuito)

1. Acesse [vercel.com/new](https://vercel.com/new) e importe este repositório do GitHub.
2. Configure o projeto com os parâmetros abaixo:
   - **Root Directory:** `web`
   - **Framework Preset:** `Vite` *(detectado automaticamente)*
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - **Environment Variable:** `VITE_BASE_PATH` = `/` *(também é o valor padrão em `web/vite.config.ts`)*
3. Clique em **Deploy**. O arquivo `web/vercel.json` já aplica `Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=600` sobre `/data/*.json` para que atualizações pós-rodada cheguem rapidamente aos visitantes mantendo alta velocidade na CDN.

### 2. Configurar Secrets no GitHub Actions

Em **Settings → Secrets and variables → Actions → New repository secret**:

- **`FOOTBALL_DATA_API_KEY`** *(obrigatório):* sua chave gratuita da API v4 da `football-data.org`.
- **`VERCEL_DEPLOY_HOOK_URL`** *(opcional, altamente recomendado):* garante o redeploy automático na Vercel imediatamente após commits do `github-actions[bot]`:
  1. Na Vercel, abra **Project Settings → Git → Deploy Hooks**.
  2. Crie um hook apontando para a branch `main` (ex.: `post-round-data-update`) e copie a URL gerada.
  3. Cadastre essa URL como Secret `VERCEL_DEPLOY_HOOK_URL` no GitHub.

### 3. Como os Workflows Trabalham Juntos

- **`ci.yml`:** executa em todo `push` e `pull_request` para `main`, rodando `ruff`, `pytest`, `vitest`, `typecheck` e `vite build` com `VITE_BASE_PATH=/`.
- **`update_model.yml`:** executa automaticamente às **segundas e quintas às 09:00 UTC (06:00 BRT)** e também via disparo manual (`workflow_dispatch`). Baixa resultados novos (`--refresh`), valida toda a suíte de testes e build **antes** de commitar, compara os 4 JSONs ignorando o timestamp volátil `generated_at` e, somente quando há alteração real (e `dry_run` não está ativo), faz commit/push em `web/public/data/*.json` e dispara `curl -fsS -X POST "$VERCEL_DEPLOY_HOOK_URL"` (se o secret estiver configurado).

> **Segurança:** a chave `FOOTBALL_DATA_API_KEY` nunca é versionada no repositório nem gravada em cache ou JSONs públicos (`engine/.env` e `engine/cache/` permanecem no `.gitignore`).

---

## Virada para o Brasileirão 2027

Quando o calendário oficial da Série A **2027** for liberado na API da `football-data.org` (mesmo ainda na **Rodada 0**, com 380 jogos agendados e 0 concluídos), faça a virada em dois passos seguros:

1. **Valide primeiro sem commitar (`dry_run: true`):**
   - Abra **Actions → Update Model & Data → Run workflow** na branch `main`.
   - Informe `prior_season: 2026`, `target_season: 2027`, `cutoff_round: none` e marque `dry_run: true`.
   - O pipeline testará a ingestão de `2026 + 2027`, o prior empírico do Z4 de 2026 para os 4 recém-promovidos, todos os contratos Pydantic e toda a suíte (`pytest`, `vitest`, `typecheck` e `build`) sem alterar o repositório.
   - *(Opcional)* Se algum clube recém-promovido precisar de ajuste de grafia em PT-BR, adicione seu ID em `[display_names]` no `engine/config.toml`.

2. **Ative 2027 em produção no `engine/config.toml`:**
   ```toml
   [competition]
   code = "BSA"
   prior_season = 2026
   target_season = 2027
   # cutoff_round = 30   # Comente ou remova para operar em tempo real (R0 -> R38)
   ```
   Faça `commit` e `push` para `main` e execute **Actions → Update Model & Data → Run workflow** com `dry_run: false` (e campos em branco para ler o `config.toml`). Na **Rodada 0**, o sistema entra automaticamente em modo **Pré-temporada · R0** (ordenando a tabela por pontos esperados, liberando as 38 rodadas no Simulador e exibindo estados informativos em *Evolução* e *Validação* até o término da 1ª rodada).
