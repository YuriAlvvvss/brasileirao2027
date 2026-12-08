# Brasileirão Probabilístico · Série A

Aplicação de jornalismo de dados esportivo e modelagem probabilística automatizada para o **Campeonato Brasileiro da Série A (BSA)**, construída para operar com **custo zero de infraestrutura** via **GitHub Actions + GitHub Pages** (sem servidor ou banco de dados pago).

> **Estado atual (vitrine de demonstração):** janela móvel `2025 + 2026` com corte histórico na **Rodada 30 de 2026** (299 jogos concluídos, 81 restantes — incluindo 1 jogo adiado pendente — e backtest walk-forward completo). Pronta para a virada ao vivo do **Brasileirão 2027** a partir da Rodada 0 (pré-temporada) editando apenas `engine/config.toml`.

---

## Arquitetura de Custo Zero

```text
football-data.org (API v4)
        │
        ▼  GitHub Actions: update_model.yml (Seg/Qui 09:00 UTC · 06:00 BRT)
┌───────────────────────────────────────────────────────────────────────┐
│  /engine (Python 3.12 + uv)                                           │
│  Ingestão sem leakage → Dixon-Coles 2 estágios → Monte Carlo (NumPy)  │
│  → Backtest walk-forward → Validação Pydantic dos 4 JSONs             │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ Portão de qualidade obrigatório:
                                │ pytest + vitest + typecheck + build
                                ▼ (somente se houver diff real nos dados)
                   web/public/data/*.json
       (latest.json · simulator.json · history.json · validation.json)
                                │
                                ▼  workflow_call → deploy_web.yml
                 GitHub Pages (site estático)
       React + TypeScript + Vite + Tailwind + Web Worker (CRN)
```

- **Sem backend:** todo o processamento pesado ocorre gratuitamente no GitHub Actions pós-rodada e publica 4 contratos JSON compactos no repositório.
- **Simulador interativo no navegador:** a aba **Simulador "E se?"** executa **10.000 simulações Monte Carlo** diretamente na máquina do visitante usando um **Web Worker** dedicado (~50–70 ms na Rodada 30), sem chamadas de API nem custo por acesso.
- **Compatível com qualquer host estático:** além do GitHub Pages já automatizado, a pasta `web/` pode ser conectada diretamente à **Vercel** ou **Cloudflare Pages** (Root Directory: `web`, Build Command: `npm run build`, Output Directory: `dist`).

---

## Metodologia Resumida

1. **Modelo Poisson com ajuste de Dixon-Coles:** estima forças ofensivas ($\alpha_t$), solidez defensiva ($\beta_t$), intercepto global ($\mu$), fator de mando de campo ($\gamma$) e o parâmetro de correlação de placares baixos ($\rho \in [-0{,}25,\, 0{,}25]$) para $0\times 0$, $1\times 0$, $0\times 1$ e $1\times 1$, otimizado via `L-BFGS-B` com gradiente analítico exato.
2. **Decaimento temporal exponencial:** cada partida concluída recebe peso $w_k = \exp\!\left(-\frac{\ln 2}{H}\,\Delta t_k\right)$ com meia-vida padrão $H = 180$ dias, valorizando a fase recente sem descartar o histórico da temporada anterior.
3. **Cold start em 2 estágios para recém-promovidos:**
   - *Estágio 1:* ajusta o modelo estritamente sobre a temporada anterior e calcula a força média dos 4 clubes rebaixados (Z4).
   - *Estágio 2:* aplica regularização L2 centrada nesse prior empírico para os 4 recém-promovidos da Série B (e em `0` para os demais). Na **Rodada 0**, os promovidos largam exatamente no prior do Z4; ao longo da temporada, os dados em campo superam gradualmente o prior sem saltos artificiais.
4. **Corte temporal resistente a jogos adiados (`as_of_utc`):** separa jogos concluídos e pendentes estritamente por timestamp UTC (identificando o bloco principal de cada rodada via mediana $\pm 4$ dias) e mascara placares futuros, impedindo vazamento temporal.
5. **Simulação Monte Carlo sob critérios oficiais da CBF:** 10.000 cenários em matriz de placares $8 \times 8$ ($G_{\max} = 7$), ordenados rigorosamente por **Pontos (P) → Vitórias (V) → Saldo de Gols (SG) → Gols Pró (GP)**, com desempate residual uniforme sem viés alfabético.
6. **Backtest walk-forward sem vazamento:** cada dia civil de jogos (fuso `UTC-3` / Brasília) é previsto por um modelo retreinado exclusivamente com partidas de dias anteriores e comparado a um baseline ingênuo expansivo via **Brier Score**, **Log-Loss**, **RPS**, **Acurácia** e **ECE** (curva de calibração).
7. **Common Random Numbers (CRN) + CDFs condicionais no Web Worker:** o simulador "E se?" usa `xoshiro128**` avançando exatamente 1 passo por `(simulação, partida)` (travada ou não) e pré-calcula 4 CDFs por jogo (`livre`, `1`, `X`, `2`). Assim, travar um resultado (`1`/`X`/`2`) sorteia placares condicionais realistas (preservando saldo e gols pró nos critérios da CBF) e os deltas exibidos (`pp`) têm ruído Monte Carlo zero sobre clubes não afetados.

---

## Estrutura do Repositório

```text
brasileirao2027/
├── .github/workflows/
│   ├── ci.yml                # Validação em PRs e pushes na main (ruff, pytest, vitest, typecheck, build)
│   ├── update_model.yml      # Atualização automática pós-rodada + portões de qualidade + commit/deploy
│   └── deploy_web.yml        # Build e publicação estática no GitHub Pages (push, workflow_call e manual)
├── engine/                   # Pipeline Python 3.12 (uv)
│   ├── config.toml           # Temporadas, corte padrão e hiperparâmetros
│   ├── .env.example          # Template de variável local (nunca versionar .env)
│   ├── src/brasileirao/      # Cliente API, ingestão, Dixon-Coles, Monte Carlo, validação e exportação
│   └── tests/                # Suíte Pytest (regras CBF, corte, modelo, zero leakage, contratos Pydantic)
├── web/                      # Aplicação estática React + TypeScript + Vite + Tailwind
│   ├── public/data/          # Contratos JSON gerados pelo engine (latest, simulator, history, validation)
│   └── src/                  # Componentes, núcleo Monte Carlo TS, Web Worker e testes Vitest
├── SPEC.md                   # Especificação técnica completa
└── README.md
```

---

## Como Rodar Localmente

### Pré-requisitos
- **Python 3.12+** e **[uv](https://docs.astral.sh/uv/)**
- **Node.js 20+** (recomendado **22 LTS**) e **npm**
- Chave gratuita da API v4 da [football-data.org](https://www.football-data.org/) *(necessária apenas para baixar dados atualizados; para rodar com os JSONs já versionados ou cache local, não é obrigatória)*

### 1. Pipeline Python (`/engine`)

```bash
cd engine

# 1. Instalar dependências fixadas no uv.lock
uv sync --locked

# 2. (Opcional para consultas online) Configurar chave local da API
cp .env.example .env
# Edite engine/.env e preencha: FOOTBALL_DATA_API_KEY=sua_chave_aqui

# 3. Executar o pipeline respeitando engine/config.toml
uv run brasileirao              # usa cache local dentro do TTL ou baixa da API
uv run brasileirao --refresh    # força atualização completa na API
uv run brasileirao --offline    # 100% determinístico usando apenas engine/cache/

# Overrides úteis via CLI (sem alterar engine/config.toml):
uv run brasileirao --prior-season 2026 --target-season 2027 --no-cutoff --no-export
uv run brasileirao --cutoff-round 0 --no-export
```

### 2. Frontend Web (`/web`)

```bash
cd web

# 1. Instalar dependências exatas do package-lock.json
npm ci

# 2. Subir servidor de desenvolvimento (consome web/public/data/*.json)
npm run dev
```

### 3. Comandos de Verificação e Testes

```bash
# Engine (a partir de /engine)
uv run ruff check src tests
uv run pytest

# Web (a partir de /web)
npm test
npm run typecheck
VITE_BASE_PATH=/brasileirao2027/ npm run build
```

> **Windows (PowerShell):** caso a política de execução bloqueie `npm.ps1`, substitua `npm` por `npm.cmd` (ex.: `npm.cmd test`, `npm.cmd run typecheck`, `npm.cmd run build`).

---

## Configuração no GitHub após o `git push`

A automação foi desenhada para exigir apenas **3 passos manuais no painel do GitHub**:

### Passo 1 — Adicionar o Secret `FOOTBALL_DATA_API_KEY`
1. No repositório no GitHub, acesse **Settings → Secrets and variables → Actions**.
2. Clique em **New repository secret**.
3. Preencha:
   - **Name:** `FOOTBALL_DATA_API_KEY`
   - **Secret:** sua chave da API v4 da `football-data.org`
4. Clique em **Add secret**.

### Passo 2 — Habilitar o GitHub Pages via GitHub Actions
1. Acesse **Settings → Pages**.
2. Em **Build and deployment → Source**, selecione **GitHub Actions** (não *Deploy from a branch*).
3. A URL pública ficará em `https://<seu-usuario>.github.io/<nome-do-repositorio>/` (ex.: `https://yurialvvvss.github.io/brasileirao2027/`).

### Passo 3 — Verificar permissões de escrita dos workflows
1. Acesse **Settings → Actions → General**.
2. Em **Workflow permissions**, confirme que o repositório permite permissões de escrita (`Read and write permissions` ou a concessão explícita declarada nos YAMLs via `permissions: contents: write`, `pages: write`, `id-token: write`).
3. Para fazer o primeiro deploy imediato (se o push inicial ocorreu antes de ativar o Pages), vá em **Actions → Deploy Web (GitHub Pages) → Run workflow** na branch `main`.

### Como os 3 workflows trabalham juntos
- **`ci.yml`:** roda em todo `push` e `pull_request` na `main` (`ruff`, `pytest`, `vitest`, `typecheck` e `build`).
- **`update_model.yml`:** roda automaticamente às **segundas e quintas às 09:00 UTC (06:00 BRT)** (além de disparo manual). Baixa dados frescos (`--refresh`), valida toda a suíte (`pytest` + `vitest` + `typecheck` + `build`) **antes** de commitar, ignora execuções sem alteração real de dados (comparação semântica que desconsidera o timestamp `generated_at`) e, quando há novos resultados e publica o commit em `main`, chama `deploy_web.yml` diretamente via `workflow_call` — contornando a limitação do `GITHUB_TOKEN` que não dispara `on: push` recursivamente.
- **`deploy_web.yml`:** publica o site estático via `configure-pages`, `upload-pages-artifact` e `deploy-pages` em pushes normais na `main` (`web/**`), via `workflow_call` após commits do `update_model.yml` ou manualmente via `workflow_dispatch`.

---

## Guia Prático: Como Fazer a Virada para o Brasileirão 2027

Assim que o calendário da Série A **2027** abrir na API da `football-data.org` (mesmo ainda na **Rodada 0**, com 380 jogos agendados e 0 finalizados), siga este roteiro seguro em 2 passos:

### 1. Teste primeiro sem commitar (`dry_run: true`)
Antes de editar qualquer arquivo, valide se a API já está retornando os 20 clubes e os 380 jogos de 2027:
1. No GitHub, abra **Actions → Update Model & Data → Run workflow**.
2. Preencha os parâmetros manuais:
   - `prior_season`: `2026`
   - `target_season`: `2027`
   - `cutoff_round`: `none` *(desativa o corte histórico da R30 e opera em modo ao vivo; também aceita `0` para forçar pré-temporada explícita)*
   - `dry_run`: **`true`** *(marcado)*
3. Clique em **Run workflow** e acompanhe o log:
   - O pipeline baixará 2026 + 2027, aplicará o prior empírico do Z4 de 2026 aos 4 recém-promovidos, rodará os 10.000 cenários, validará todos os contratos Pydantic e rodará `pytest` + `vitest` + `typecheck` + `build`.
   - Como `dry_run` está ativo, **nada será commitado nem publicado**.
   - *(Opcional)* Confira nos logs se algum clube recém-promovido de 2027 aparece com um `shortName` da API que você queira ajustar em PT-BR — basta adicioná-lo em `[display_names]` no `engine/config.toml` usando o ID do clube.

### 2. Ative 2027 em produção no `engine/config.toml`
Com o `dry_run` aprovado (verde), edite a seção `[competition]` de [`engine/config.toml`](engine/config.toml):

```toml
[competition]
code = "BSA"
prior_season = 2026
target_season = 2027
# cutoff_round = 30   # Comente ou remova para operar em tempo real (Rodada 0 -> Rodada 38)
# cutoff_date = "..."
```

Faça `git commit` e `git push` para `main`, e então dispare **Actions → Update Model & Data → Run workflow** com `dry_run: false` (e inputs em branco para ler o `config.toml`).

**O que acontece na Rodada 0 (0 jogos finalizados em 2027):**
- O motor usa âncora determinística 1h antes da estreia de 2027, treina exclusivamente com a Série A 2026 + prior empírico para os 4 recém-promovidos e projeta todos os 380 jogos.
- A aba **Classificação** ordena automaticamente os 20 clubes por pontos esperados na pré-temporada e o cabeçalho exibe **Pré-temporada · R0**.
- A aba **Simulador "E se?"** abre diretamente na **Rodada 1** (com acesso a todas as 38 rodadas / 380 jogos).
- As abas **Evolução** e **Validação** exibem estados vazios informativos explicando que as curvas rodada a rodada e o backtest walk-forward serão preenchidos automaticamente assim que a 1ª rodada for concluída.
- A partir daí, o agendamento automático (`update_model.yml` às segundas e quintas, 06:00 BRT) mantém projeções, gráficos e validação atualizados até a 38ª rodada sem intervenção manual.

---

## Segurança

- A variável `FOOTBALL_DATA_API_KEY` nunca é versionada no repositório nem gravada em cache ou JSONs públicos (`engine/.env` e `engine/cache/` estão protegidos pelo `.gitignore`).
- Em produção, a chave é lida exclusivamente de `secrets.FOOTBALL_DATA_API_KEY` no GitHub Actions.
