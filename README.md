<div align="center">

# ⚽ Brasileirão 2027

### Motor probabilístico e simulador interativo do Campeonato Brasileiro Série A

Modelo **Dixon-Coles ponderado no tempo** · **10.000 simulações Monte Carlo** · Critérios oficiais da **CBF** · Simulador **“E se?”** no navegador

[![Python](https://img.shields.io/badge/Python-3.12+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![uv](https://img.shields.io/badge/uv-gerenciador-DE5FE9?logo=astral&logoColor=white)](https://docs.astral.sh/uv/)
[![NumPy](https://img.shields.io/badge/NumPy-2.x-013243?logo=numpy&logoColor=white)](https://numpy.org/)
[![SciPy](https://img.shields.io/badge/SciPy-L--BFGS--B-8CAAE6?logo=scipy&logoColor=white)](https://scipy.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)

[Visão geral](#-visão-geral) ·
[Funcionalidades](#-funcionalidades) ·
[Arquitetura](#-arquitetura) ·
[Início rápido](#-início-rápido) ·
[Metodologia](#-metodologia) ·
[Virada para 2027](#-virada-para-2027)

</div>

---

## 📌 Visão geral

**Brasileirão 2027** é um projeto de jornalismo de dados esportivo que estima, rodada a rodada, as chances de cada clube da Série A conquistar o título, garantir vaga no G4/G6 ou cair para a Z4.

O projeto é dividido em duas camadas desacopladas:

| Camada | Responsabilidade |
|---|---|
| **`engine/`** (Python) | Ingere os dados oficiais da API [football-data.org](https://www.football-data.org/), calibra o modelo estatístico, executa as simulações Monte Carlo e o backtest walk-forward e publica quatro contratos JSON. |
| **`web/`** (React + TypeScript) | Aplicação estática que consome os JSONs e exibe classificação projetada, evolução histórica, painel de validação científica e um simulador interativo que recalcula 10.000 cenários **direto no navegador**. |

A arquitetura foi pensada para operar com **custo zero de infraestrutura**: não há backend nem banco de dados, apenas arquivos estáticos que podem ser hospedados no GitHub Pages.

> [!NOTE]
> **Vitrine atual:** a janela de treino é `2025 + 2026`, com corte temporal na **Rodada 30 de 2026**. As rodadas finais continuam em aberto para mostrar as projeções e o simulador com o campeonato ainda em disputa. Toda a configuração está centralizada em [`engine/config.toml`](engine/config.toml) e já está preparada para a [temporada 2027](#-virada-para-2027).

---

## ✨ Funcionalidades

### Motor estatístico (`engine/`)

- **Modelo Dixon-Coles** com correção para placares baixos, mando de campo e parâmetros de ataque e defesa por clube.
- **Ponderação exponencial por data real**, com meia-vida configurável (padrão de 180 dias).
- **Regularização L2 com prior empírico** para os clubes recém-promovidos, o que resolve o *cold start* sem saltos artificiais.
- **Monte Carlo vetorizado** (NumPy) com 10.000 cenários e semente determinística.
- **Desempate oficial da CBF:** Pontos → Vitórias → Saldo de Gols → Gols Pró.
- **Corte temporal resistente a jogos adiados**, baseado em timestamp UTC (`as_of_utc`) e não em um filtro ingênuo de rodada.
- **Backtest walk-forward sem vazamento**, com Brier Score, Log-Loss, RPS, acurácia, ECE e curva de calibração.
- **Cliente HTTP com cache e rate-limit**, além de backoff exponencial em HTTP 429 e modo `--offline` 100% reprodutível.

### Aplicação web (`web/`)

| Visão | Descrição |
|---|---|
| 📊 **Classificação & Projeções** | Tabela ordenável com pontos esperados, probabilidades de Título/G4/G6/Z4, forças de ataque e defesa, além da distribuição completa das 20 posições finais de cada clube. |
| 📈 **Evolução** | Gráficos rodada a rodada das probabilidades e dos pontos esperados, com presets como Top 6, Briga pelo título e Briga contra a Z4. |
| 🔬 **Validação** | Métricas do Modelo comparadas às do Baseline, curva de calibração (previsto × observado), Brier acumulado e resumo metodológico. |
| 🎲 **Simulador “E se?”** | Trave resultados (V/E/D) ou placares exatos dos jogos restantes e veja as probabilidades se atualizarem em tempo real, com deltas em pontos percentuais. |

O simulador roda em um **Web Worker** com **Common Random Numbers (CRN)**. Assim, os deltas exibidos refletem exclusivamente o impacto das travas escolhidas, sem ruído aleatório nos clubes não afetados.

---

## 🏗 Arquitetura

```mermaid
flowchart LR
    API["football-data.org<br/>API v4"] --> ING

    subgraph ENGINE["engine/ · Python"]
        ING["Ingestão<br/>cache + corte UTC"] --> MOD["Dixon-Coles<br/>ponderado + L2"]
        MOD --> SIM["Monte Carlo<br/>10.000 cenários · CBF"]
        MOD --> VAL["Backtest<br/>walk-forward"]
        SIM --> EXP["Exportação<br/>contratos JSON"]
        VAL --> EXP
    end

    EXP --> DATA[("web/public/data<br/>latest · simulator<br/>history · validation")]

    subgraph WEB["web/ · React + TS"]
        DATA --> UI["Interface<br/>4 visões"]
        DATA --> WW["Web Worker<br/>simulador E se?"]
        WW --> UI
    end
```

### Estrutura do repositório

```text
brasileirao2027/
├── SPEC.md                       # Especificação técnica completa
├── engine/                       # Motor probabilístico (Python + uv)
│   ├── config.toml               # Temporadas, hiperparâmetros e corte temporal
│   ├── .env.example              # Template da chave da API (sem segredo)
│   ├── src/brasileirao/
│   │   ├── api_client.py         # Cliente football-data.org com cache e rate-limit
│   │   ├── ingestion.py          # Normalização, corte por data e resolução de rodada
│   │   ├── model.py              # Dixon-Coles ponderado + L2 + prior dos promovidos
│   │   ├── simulator.py          # Monte Carlo vetorizado + desempate CBF
│   │   ├── validation.py         # Walk-forward, métricas e histórico rodada a rodada
│   │   ├── export.py             # Escrita dos contratos JSON
│   │   ├── config.py             # Leitura de config.toml, .env e overrides da CLI
│   │   └── cli.py                # Ponto de entrada `brasileirao`
│   └── tests/                    # Suíte Pytest (regras CBF, corte, modelo, validação…)
└── web/                          # Aplicação estática (React + TS + Vite + Tailwind)
    ├── public/data/              # Contratos JSON gerados pelo engine
    └── src/
        ├── components/           # Visões e componentes de UI
        ├── lib/monteCarloCore.ts # Núcleo puro do simulador (PRNG, CDFs, desempate)
        ├── workers/              # Web Worker do simulador
        ├── types/contracts.ts    # Tipagem estrita dos contratos JSON
        └── __tests__/            # Suíte Vitest
```

---

## 🚀 Início rápido

### Pré-requisitos

- [Python 3.12+](https://www.python.org/) e [uv](https://docs.astral.sh/uv/)
- [Node.js 20+](https://nodejs.org/) e npm
- Uma chave gratuita da API [football-data.org](https://www.football-data.org/client/register)

### 1. Clonar o repositório

```bash
git clone https://github.com/YuriAlvvvss/brasileirao2027.git
cd brasileirao2027
```

### 2. Executar o motor estatístico

```bash
cd engine
cp .env.example .env              # depois, preencha FOOTBALL_DATA_API_KEY
uv sync                           # instala as dependências
uv run brasileirao                # ingere, modela, simula e exporta os JSONs
```

Os quatro arquivos são gravados em `web/public/data/`.

> [!IMPORTANT]
> A chave `FOOTBALL_DATA_API_KEY` **nunca** deve ser versionada. O arquivo `engine/.env` e o cache `engine/cache/` já estão protegidos pelo `.gitignore`.

### 3. Executar a aplicação web

```bash
cd web
npm install
npm run dev                       # http://localhost:5173
```

> [!TIP]
> O repositório já inclui JSONs gerados em `web/public/data/`. Para explorar a interface, você pode pular o passo 2 e executar apenas a aplicação web.

---

## ⚙️ Uso da CLI

Os parâmetros de [`config.toml`](engine/config.toml) podem ser sobrescritos via linha de comando:

```bash
uv run brasileirao --cutoff-round 25           # projeção a partir da rodada 25
uv run brasileirao --no-cutoff                 # usa todos os jogos já concluídos
uv run brasileirao --offline                   # usa só o cache local (reprodutível)
uv run brasileirao --refresh                   # ignora o cache e consulta a API
uv run brasileirao --simulations 50000 --seed 42
uv run brasileirao --half-life 120 --l2-penalty 1.5
uv run brasileirao --no-export                 # apenas o diagnóstico no terminal
```

| Opção | Descrição |
|---|---|
| `--config PATH` | Caminho alternativo para o `config.toml` |
| `--competition` | Código da competição (padrão: `BSA`) |
| `--prior-season` / `--target-season` | Temporada de apoio e temporada-alvo |
| `--cutoff-round N` | Rodada de corte, convertida em data UTC resistente a adiados |
| `--cutoff-date ISO` | Data/hora UTC explícita de corte (ex.: `2026-10-26T03:00:00Z`) |
| `--no-cutoff` | Desativa o corte histórico |
| `--simulations` / `--seed` | Número de cenários e semente do Monte Carlo |
| `--half-life` / `--l2-penalty` | Hiperparâmetros do modelo |
| `--output-dir PATH` | Diretório de saída dos JSONs |
| `--refresh` / `--offline` | Controle do cache da API |
| `--no-export` | Não grava os arquivos em disco |

---

## 🧮 Metodologia

### Modelo de gols

Para um mandante $i$ e um visitante $j$, os gols esperados são:

$$\lambda_{ij} = \exp(\mu + \alpha_i - \beta_j + \gamma), \qquad \mu_{ij} = \exp(\mu + \alpha_j - \beta_i)$$

Nessa fórmula, $\alpha$ é a força de ataque, $\beta$ é a solidez defensiva, $\gamma$ é a vantagem de mando e $\mu$ é o intercepto global. A probabilidade conjunta do placar recebe a correção $\tau$ de Dixon-Coles para os resultados `0x0`, `1x0`, `0x1` e `1x1`.

### Ponderação temporal

Cada partida recebe o peso $w_k = e^{-\xi \Delta t_k}$, com $\xi = \ln 2 / H$. Com a meia-vida $H = 180$ dias, um jogo de 6 meses atrás vale metade de um jogo de hoje.

### Recém-promovidos

Os clubes sem histórico recente na Série A partem de um **prior empírico**: a média dos parâmetros dos quatro rebaixados da temporada anterior. A regularização L2 centrada nesse prior faz com que a estimativa migre gradualmente para o desempenho real em campo, conforme o clube acumula jogos.

### Validação

Cada bloco de partidas da temporada-alvo é previsto com um modelo retreinado **apenas com os jogos anteriores** a ele. O resultado é comparado a um baseline de frequências históricas. Resultados atuais (Rodadas 1–30 de 2026, 299 partidas):

| Métrica | Modelo | Baseline | Melhor |
|---|:---:|:---:|:---:|
| Brier Score | **0,617** | 0,638 | ↓ |
| Log-Loss | **1,025** | 1,057 | ↓ |
| RPS | **0,205** | 0,218 | ↓ |
| Acurácia | **51,2%** | 47,5% | ↑ |
| ECE | **0,026** | — | ↓ |

> A especificação matemática completa (corte temporal, contratos JSON, CRN do simulador e critérios de qualidade) está em [`SPEC.md`](SPEC.md).

---

## 📦 Contratos de dados

| Arquivo | Conteúdo |
|---|---|
| `latest.json` | Classificação atual, ratings, projeções por clube e próximo jogo |
| `simulator.json` | Jogos restantes com a matriz de placares 8×8 para o Web Worker |
| `history.json` | Séries rodada a rodada (pré-temporada até a rodada de corte) |
| `validation.json` | Métricas walk-forward, curva de calibração e evolução do Brier |

Todos os arquivos usam `schema_version: "1.0"` e timestamps ISO-8601 em UTC. A tipagem correspondente está em [`web/src/types/contracts.ts`](web/src/types/contracts.ts).

---

## ✅ Testes e qualidade

```bash
# Engine
cd engine
uv run pytest
uv run ruff check .

# Web
cd web
npm run test
npm run typecheck
npm run build
```

A suíte cobre:

- **Regras de negócio:** desempate CBF, conversão de rodada em data de corte com jogos adiados e mascaramento de resultados futuros.
- **Modelagem:** normalização da matriz de placares, convergência do otimizador e comportamento do prior dos promovidos.
- **Ausência de vazamento:** o treino em cada passo do walk-forward usa apenas jogos anteriores à data avaliada.
- **Sanidade dos contratos:** 20 clubes, somas de probabilidades consistentes (Título = 1, G4 = 4, G6 = 6, Z4 = 4) e matriz de posições duplamente estocástica.
- **Simulador web:** paridade com os critérios da CBF, travas condicionais e determinismo do CRN.

---

## 🔄 Virada para 2027

Quando o calendário de 2027 estiver disponível na API, basta editar [`engine/config.toml`](engine/config.toml):

```toml
[competition]
code = "BSA"
prior_season = 2026
target_season = 2027
# cutoff_round = 30   ← remova (ou comente) para operar em tempo real
```

Em seguida, execute `uv run brasileirao`. Os clubes promovidos são detectados automaticamente, e os nomes de exibição podem ser ajustados na seção opcional `[display_names]`.

---

## 🗺 Roadmap

- [x] Ingestão com cache, rate-limit e corte temporal resistente a adiados
- [x] Modelo Dixon-Coles + Monte Carlo + validação walk-forward
- [x] Interface web com classificação, evolução e validação
- [x] Simulador “E se?” em Web Worker com CRN
- [ ] GitHub Actions para atualização automática dos dados após cada rodada
- [ ] Deploy contínuo no GitHub Pages
- [ ] Operação em tempo real na temporada 2027

---

## 🙏 Créditos

- Dados: [football-data.org](https://www.football-data.org/)
- Referência metodológica: Dixon, M. J. & Coles, S. G. (1997). *Modelling Association Football Scores and Inefficiencies in the Football Betting Market*. Journal of the Royal Statistical Society: Series C, 46(2), 265–280.
- Inspiração editorial: FiveThirtyEight e The Upshot.

<div align="center">

---

Feito com ⚽ e estatística por [**YuriAlvvvss**](https://github.com/YuriAlvvvss)

</div>
