# Railway Manager

Ferramenta para gerenciar vários projetos do [Railway](https://railway.com) num só lugar:
ver o estado de cada serviço em cada ambiente e **desligar ou iniciar** serviços
individualmente, por projeto ou em lote, com plano de execução, confirmação, histórico
auditável e verificação do resultado no próprio Railway.

Um único processo serve a API (Rust) e a interface web (React). Os dados ficam num
arquivo SQLite; o token do Railway é guardado cifrado.

## O que ele faz

- **Projetos**: importa projetos da sua conta (todos os workspaces) ou cadastra pelo
  Railway Project ID. Editar ou remover um projeto aqui **nunca** altera o Railway.
- **Instâncias**: um serviço em um ambiente (ex.: `api` em `production` e `api` em
  `staging` são duas instâncias). Importa as que você escolher; ambientes efêmeros de PR
  ficam separados.
- **Desligar / iniciar**:
  - *Desligar* interrompe todos os deployments ativos da instância (`deploymentRemove`).
    Serviço, volumes, variáveis e configuração permanecem.
  - *Iniciar* cria um novo deployment a partir do último deployment parado, **com a mesma
    imagem** (`deploymentRedeploy` com `usePreviousImageTag: true`), sem rebuild. Se não
    houver deployment reaproveitável, o item falha com o motivo e nada é disparado.
  - Antes de executar, o sistema lê o estado atual e monta um **plano** (o que será
    desligado, iniciado ou ignorado, e por quê). Operações com mais de uma instância exigem
    confirmação; um plano vale 5 minutos e só pode ser executado uma vez.
  - Quem já está no estado desejado, em transição ou aguardando aprovação é ignorado.
    Falha em uma instância não interrompe as demais. Uma instância nunca participa de duas
    operações ao mesmo tempo.
  - Depois de cada mutation o resultado é **verificado** consultando o Railway até o
    estado desejado ou o prazo (`succeeded`, `failed`, `skipped`, `timed_out`).
- **Histórico**: cada instância de cada operação, com estado anterior e final, resultado,
  erro e duração; filtros por projeto, serviço, ambiente, tipo, resultado e período.
  Sobrevive à remoção do projeto do gerenciamento.
- **Visão geral**: indicadores, estados por ambiente com indicação de dado
  **desatualizado** ou **indisponível**, últimas operações e alertas (sem token, token
  recusado, rate limit).

- **Agendas**: liga e desliga automaticamente um projeto inteiro (ou só um ambiente) ou
  serviços selecionados, em uma ou mais janelas por dia, nos dias da semana escolhidos e no
  fuso da agenda — ex.: seg–sex, ligado das 07:00 às 12:00 e das 13:00 às 18:00. Detalhes em
  [Agendas](#agendas).
- **Console de comandos**: tudo o que a interface faz, em uma linha, na página **Console** ou
  num painel aberto com ``Ctrl+` `` em qualquer tela — `stop all`, `start all --env
  production`, `restart */api@production`, `stop all --at 18:00`, seletores com curinga,
  simulação (`--dry-run`), apelidos e `--json`. Detalhes em [Console](#console) e a referência
  completa em [`docs/console.md`](docs/console.md). A identidade visual e os componentes da interface estão em
  [`docs/design-system.md`](docs/design-system.md).
- **Logs**: logs de execução e de build de cada serviço, na tela **Logs** (escolha projeto,
  ambiente e serviço) e no botão **Logs** de cada serviço na tela do projeto. Filtros por
  deploy, período, severidade e texto, acompanhamento ao vivo (consulta a cada 3 s, que
  pausa com a aba oculta) e cópia/download do trecho exibido. Detalhes em [Logs](#logs).
- **Custos**: quanto cada projeto gerenciado custou no ciclo de cobrança atual e a estimativa
  até o fim do ciclo, com divisão por recurso (CPU, memória, rede, volume) e por serviço.
  Detalhes em [Custos](#custos).

Fora do escopo desta versão: expressões cron livres, feriados, criar/excluir projetos ou serviços,
notificações, múltiplas contas, faturas e histórico de custos de ciclos anteriores.

## Requisitos

- Um token do Railway de **workspace** (recomendado) ou de **conta**. Tokens de projeto
  não servem: valem para um único ambiente e não listam projetos.
- Para rodar localmente: Rust estável recente (testado com 1.100) e Node.js 20+.
- Ou Docker.

## Configuração

Toda a configuração vem de variáveis de ambiente; a lista completa e comentada está em
[`.env.example`](.env.example).

| Variável | Para quê | Padrão |
|---|---|---|
| `RM_ADMIN_USERNAME` | **Obrigatória.** Nome do usuário master (3 a 32 caracteres: letras, números, `.`, `_`, `-`). | — |
| `RM_ADMIN_PASSWORD_HASH` | Hash argon2 da senha do usuário master (produção). Gere com `railway-manager hash-password`. | — |
| `RM_ADMIN_PASSWORD` | Senha do master em texto claro, só para desenvolvimento. Ignorada se houver hash. | — |
| `RM_MASTER_KEY` | 32 bytes em base64 que cifram o token (`openssl rand -base64 32`). Sem ela o servidor sobe, mas a integração fica inativa. | — |
| `RM_DATABASE_URL` | Arquivo SQLite. | `sqlite://railway-manager.db` |
| `RM_BIND_ADDR` | Endereço HTTP. Sem ele, se `PORT` existir (Railway), usa `0.0.0.0:$PORT`. | `0.0.0.0:8080` |
| `RM_FRONTEND_DIR` | Build do frontend. | `./frontend/dist` |
| `RM_COOKIE_SECURE` | Marca o cookie de sessão como `Secure` (ative atrás de HTTPS). | `false` |
| `RM_SESSION_TTL_SECS` | Duração da sessão. | `43200` |
| `RM_LOGIN_MAX_ATTEMPTS` / `RM_LOGIN_WINDOW_SECS` | Limite de tentativas de login falhas, por nome de usuário. | `5` / `300` |
| `RM_RAILWAY_RPS` | Requisições por segundo ao Railway (todas as chamadas). | `5` |
| `RM_RAILWAY_CONNECT_TIMEOUT_SECS` / `RM_RAILWAY_REQUEST_TIMEOUT_SECS` | Timeouts das chamadas. | `5` / `20` |
| `RM_RAILWAY_MAX_RETRIES` | Novas tentativas de **consultas** (mutations nunca são repetidas). | `3` |
| `RM_STOP_MECHANISM` | `remove` (`deploymentRemove`) ou `stop` (`deploymentStop`, ver ADR-003). | `remove` |
| `RM_MAX_CONCURRENCY` | Instâncias processadas ao mesmo tempo. | `3` |
| `RM_PLAN_TTL_SECS` | Validade de um plano. | `300` |
| `RM_START_TIMEOUT_SECS` / `RM_STOP_TIMEOUT_SECS` | Prazo para confirmar o resultado. | `600` / `180` |
| `RM_POLL_INTERVAL_SECS` / `RM_POLL_MAX_INTERVAL_SECS` | Polling de verificação (com backoff). | `5` / `15` |
| `RM_STALE_AFTER_SECS` | Idade a partir da qual um estado é "desatualizado". | `300` |
| `RM_LOG` | Filtro de log (`tracing`). | `info` |
| `RM_SCHEDULE_TIMEZONE` | Fuso padrão das agendas (nome IANA). | `America/Sao_Paulo` |
| `RM_SCHEDULE_CATCHUP_SECS` | Até quanto tempo depois um evento perdido ainda é executado (0 = nunca). | `1800` |
| `RM_SCHEDULER_TICK_SECS` | Intervalo em que o agendador avalia as agendas. | `30` |
| `RM_COSTS_CACHE_TTL_SECS` | Por quanto tempo a tela **Custos** reaproveita a última leitura. | `300` |
| `RM_PRICE_CPU_VCPU_MIN` | Preço (USD) por vCPU-minuto. | US$ 20/vCPU/mês |
| `RM_PRICE_MEMORY_GB_MIN` | Preço (USD) por GB-minuto de memória. | US$ 10/GB/mês |
| `RM_PRICE_NETWORK_EGRESS_GB` | Preço (USD) por GB de tráfego de saída. | `0.05` |
| `RM_PRICE_VOLUME_GB_MIN` / `RM_PRICE_BACKUP_GB_MIN` | Preço (USD) por GB-minuto de volume / de backup. | US$ 0,15/GB/mês |

O processo **não inicia** sem o nome e a senha do usuário master e recusa valores inválidos
(chave mestra malformada, números fora de faixa) com uma mensagem indicando a variável.

## Rodando localmente

```bash
# 1. Frontend
cd frontend
npm ci
npm run build
cd ..

# 2. Backend (serve a API e o frontend/dist)
cd backend
export RM_ADMIN_USERNAME=admin
export RM_ADMIN_PASSWORD=troque-esta-senha
export RM_MASTER_KEY="$(openssl rand -base64 32)"   # guarde este valor!
export RM_FRONTEND_DIR=../frontend/dist
cargo run --release --bin railway-manager
```

Abra <http://localhost:8080>, entre como o usuário master (`RM_ADMIN_USERNAME` e a senha) e cadastre o token em
**Configurações**.
Guarde a `RM_MASTER_KEY`: com outra chave o token salvo fica indecifrável e precisa ser
cadastrado de novo (projetos e histórico não se perdem).

Para desenvolver a interface com recarga automática, rode o backend como acima e, em
outro terminal, `cd frontend && npm run dev` (o Vite repassa `/api` para
`localhost:8080`; mude com `RM_BACKEND_URL`).

Senha para produção:

```bash
cd backend
cargo run --release --bin railway-manager -- hash-password   # digite a senha; imprime o hash
export RM_ADMIN_PASSWORD_HASH='$argon2id$v=19$...'
```

## Docker

```bash
docker build -f Dockerfile.manager -t railway-manager .
docker run -d --name railway-manager -p 8080:8080 -v railway-manager-data:/data \
  -e RM_ADMIN_USERNAME='admin' \
  -e RM_ADMIN_PASSWORD_HASH='$argon2id$v=19$...' \
  -e RM_MASTER_KEY='...' \
  railway-manager
curl http://localhost:8080/healthz   # {"status":"ok"}
```

A imagem roda como usuário não-root e guarda o banco em `/data`
(`RM_DATABASE_URL=sqlite:///data/railway-manager.db`). Para gerar o hash da senha com a
imagem: `docker run --rm -i railway-manager hash-password`.

## Deploy no Railway

1. Crie um serviço a partir deste repositório.
2. Em **Variables**, defina `RAILWAY_DOCKERFILE_PATH=Dockerfile.manager`,
   `RM_ADMIN_PASSWORD_HASH`, `RM_MASTER_KEY` e `RM_COOKIE_SECURE=true`.
3. Adicione um **volume** montado em `/data` (sem ele o banco some a cada deploy).
4. Gere um domínio público e, se quiser, configure o health check em `/healthz`.

O servidor escuta na `PORT` injetada pelo Railway. Ele pode rodar em qualquer projeto
(inclusive num projeto só para ele): os projetos gerenciados vêm do token, não de IDs
fixos. Só existe um processo por banco; não escale para mais de uma réplica.

## Usuários e papéis

O acesso tem dois tipos de usuário:

- **Master**: um só, definido no ambiente (`RM_ADMIN_USERNAME` + senha em
  `RM_ADMIN_PASSWORD_HASH`). Não existe no banco, tem todas as permissões e é o único que
  gerencia usuários (menu **Usuários**). Perdeu a senha? Troque a variável e reinicie.
- **Usuários comuns**: cadastrados pelo master, ficam no SQLite com a senha só como hash
  argon2 e um papel:

| Papel | Pode |
|---|---|
| `viewer` (somente leitura) | Consultar visão geral, projetos, serviços, agendas, histórico, logs e custos. |
| `operator` | Tudo do `viewer` + ligar/desligar, atualizar estados e custos, sincronizar projetos, pausar/retomar agendas e criar/cancelar ações agendadas. |
| `admin` | Tudo do `operator` + cadastrar/editar/remover projetos, serviços e agendas e gerenciar o token do Railway. |

As permissões são checadas no backend (`403` quando o papel não basta); a interface só
esconde os controles. Mudar o papel, desativar, redefinir a senha ou remover um usuário vale
na requisição seguinte, e as sessões afetadas são encerradas. O histórico mostra quem
executou cada operação manual.

**Atualizando de uma versão anterior:** defina `RM_ADMIN_USERNAME` (sem ela o processo não
inicia). A migração encerra as sessões existentes, então todos entram de novo uma vez, e o
login passa a pedir usuário e senha.

## Tokens do Railway

- **Workspace** (recomendado): escopo de um workspace; informe o ID do workspace no
  cadastro. Validado com a consulta `workspace(workspaceId)`.
- **Conta**: acesso a todos os workspaces do usuário. Validado com `me`.
- O token é validado antes de ser salvo, cifrado com XChaCha20-Poly1305 e nunca aparece
  em respostas da API, logs ou histórico — só os 4 últimos caracteres.
- Se o Railway recusar o token mais tarde (revogado), ele é marcado como inválido e a
  visão geral avisa.

## Agendas

Em **Agendas**, crie uma agenda escolhendo o projeto, o alvo (projeto inteiro, opcionalmente
um ambiente, ou serviços selecionados), os dias, o fuso e as janelas. Cada janela liga no
início e desliga no fim; uma janela com fim antes do início termina no dia seguinte
(22:00–02:00). Janelas da mesma agenda não podem se sobrepor.

- **Mesmo fluxo das operações manuais**: no horário, o agendador lê o estado no Railway e
  cria a operação com as mesmas regras (ignora quem já está no estado desejado, sobe o
  último commit que subiu, verifica o resultado). Cada evento aparece no histórico com a
  origem "agenda" e o nome dela; cada agenda mostra as próximas e as últimas execuções.
- **Age só nos horários**: entre um evento e outro nada é desfeito. Se você ligar um
  serviço manualmente às 15:00, ele fica ligado até o próximo desligamento da agenda.
- **Servidor fora do ar no horário**: ao voltar, executa só o evento perdido mais recente
  de cada agenda, se tiver sido há até `RM_SCHEDULE_CATCHUP_SECS` (padrão 30 min); os
  outros ficam como "perdido". Nenhum evento é executado duas vezes, mesmo com reinícios.
- **Pausar e editar** valem dali em diante: eventos durante a pausa não são recuperados.
- **Conflitos**: se no mesmo minuto uma agenda desliga e outra liga o mesmo serviço, ligar
  prevalece. O editor avisa (sem impedir) sobre sobreposição com outras agendas e sobre
  janelas menores que o prazo de confirmação ao iniciar.
- Agendas de serviços selecionados que ficam sem nenhum serviço são pausadas; remover o
  projeto do gerenciamento exclui suas agendas (o histórico permanece).

### Atualizando de uma versão sem agendas

A primeira inicialização desta versão reconstrói a tabela de operações no SQLite para
registrar a origem. Os dados são preservados, mas **faça um backup antes**:

```bash
cp backend/railway-manager.db backend/railway-manager.db.bak
```

Voltar para a versão anterior depois da atualização exige restaurar esse backup.

## Console

Antes do login, o app pergunta se você quer usar a **interface gráfica** ou **somente a
linha de comando (CLI)**. No modo CLI, até o login é feito pelo console (`login`, que pede
o usuário e a senha, esta num campo mascarado). Dá para trocar a qualquer momento, sem entrar de novo: `ui` e
`cli` no console, ou os botões **Interface gráfica** / **Modo CLI** no topo.

O console (menu **Console**, ou ``Ctrl+` `` em qualquer tela) executa comandos
sobre a mesma API e com as mesmas regras da interface. `help` lista os comandos e
`help <comando>` mostra opções e exemplos; a referência completa, com seletores, atalhos e
receitas, está em [`docs/console.md`](docs/console.md).

```
stop all --dry-run                      # o que seria desligado
stop all --except infra                 # desliga tudo, menos infra (confirmação: digite "tudo")
start all --env production -y           # liga produção, sem perguntar
restart loja/api@production             # desliga e liga de novo
stop all --at 19:00; start all --env production --at "amanhã 07:00"
at list                                 # ações agendadas pendentes (também na tela Agendas)
```

- **Ações agendadas pontuais** (`--at`/`--in`) são executadas pelo agendador uma única vez,
  com as mesmas regras, catch-up (`RM_SCHEDULE_CATCHUP_SECS`) e auditoria das agendas; no
  histórico a origem é "ação agendada". Até 30 dias à frente; canceláveis até o horário.
- **Reiniciar** são duas operações (desligar, depois ligar as que desligaram). Se a página
  for fechada entre as duas, as instâncias ficam desligadas e o console, ao reabrir, mostra o
  comando para ligá-las.
- O token só é digitado num campo mascarado (`credential set account`) e nunca vai para o
  histórico de comandos, que fica guardado apenas neste navegador.

### Atualizando para a versão com o console

A primeira inicialização reconstrói de novo a tabela de operações no SQLite (para a origem
"ação agendada"). Os dados são preservados, mas **faça um backup antes**, como na
[atualização das agendas](#atualizando-de-uma-versão-sem-agendas); voltar para a versão
anterior depois de alguma ação agendada ter sido executada exige restaurar o backup.

## Logs

Os logs são lidos do Railway (`deploymentLogs` e `buildLogs`, somente leitura) pelo backend,
com o token armazenado; o navegador nunca recebe o token. A tela **Logs** guarda o serviço e
os filtros na URL (`/logs?instance=…&severity=error`), então o link reabre a mesma consulta.

- Sem deploy escolhido, vale o deploy mais recente; a lista de deploys recentes permite ver
  o de uma falha antiga. Deploys antigos, logs de build e intervalos com data final não são
  acompanhados ao vivo.
- Cada consulta traz até 1000 linhas (padrão 200); acima disso vêm as mais recentes e a tela
  avisa que há mais. A tela mantém no máximo 5000 linhas.
- O manager **não grava** o conteúdo dos logs (nem no banco, nem no histórico) e **não
  mascara** nada: se a aplicação imprime segredos, eles aparecem para quem tem acesso ao
  manager.
- O acompanhamento ao vivo consome o rate limit do Railway (uma consulta por tela aberta).

## Custos

A tela **Custos** mostra, para o ciclo de cobrança atual, o valor acumulado e a estimativa
até o fim do ciclo, no total e por projeto gerenciado, com a divisão por recurso; cada projeto
abre a lista dos seus serviços (inclusive os que não estão importados no manager).

- Os dados vêm do Railway na hora (`usage` e `estimatedUsage`, somente leitura); nada é
  gravado no banco. A última leitura fica em memória por `RM_COSTS_CACHE_TTL_SECS`; o botão
  **Atualizar** (a partir de `operator`) força uma nova leitura.
- A API do Railway devolve **quantidades** (vCPU-minuto, GB-minuto, GB), não dólares. O
  manager multiplica pelos preços `RM_PRICE_*` — por padrão os preços públicos do Railway,
  convertidos com um mês de 30 dias. Créditos, descontos, plano e impostos não entram na
  conta, então o valor **pode diferir da fatura**. Se o Railway mudar os preços, ajuste as
  variáveis.
- Só os projetos gerenciados aparecem; projetos do workspace que não foram importados ficam
  de fora dos totais.
- O período do ciclo é lido do workspace quando o token tem acesso aos dados de cobrança;
  sem acesso, a tela mostra só "ciclo de cobrança atual".
- Cada atualização faz duas consultas por projeto (respeitando `RM_RAILWAY_RPS`). Se um
  projeto falhar, os demais continuam aparecendo e os totais avisam que estão incompletos;
  se a atualização inteira falhar, a tela mantém a leitura anterior marcada como
  desatualizada.

## Limitações conhecidas

- **Rate limit do Railway** (por plano: Free 100 req/hora; Hobby 1000/hora e 10/s;
  Pro 10000/hora e 50/s). O cliente limita a taxa (`RM_RAILWAY_RPS`), lê os cabeçalhos
  de cota e, em HTTP 429, pausa todas as chamadas pelo tempo de `Retry-After`. No plano
  Free, operações grandes e atualização frequente esgotam a cota rápido; o plano mostra
  quantas mutations serão enviadas, e o polling é agrupado por ambiente.
- **Retenção de imagens**: iniciar reaproveita a imagem do último deployment. Se o
  serviço ficou desligado além da política de retenção do seu plano, o Railway não
  permite reimplantar (`canRedeploy = false`) e o item falha pedindo um novo deploy pelo
  Railway — o Manager não dispara builds.
- **`deploymentStop`**: a documentação do Railway não descreve o estado resultante nem
  como religar depois; por isso o padrão é `deploymentRemove` (ADR-003).
- **Reinício no meio de uma operação**: itens em andamento viram `interrupted` e não são
  reexecutados automaticamente; a próxima sincronização mostra o estado real.
- Um token do Railway, um processo (SQLite); os papéis são globais (não há permissão por projeto). Com mais de um processo no mesmo banco
  os eventos de agenda não se repetem, mas a configuração não é suportada.
- Agendas com muitos serviços no mesmo minuto concentram chamadas ao Railway nesse
  horário (o rate limit enfileira as chamadas).
- O `restart` do console é orquestrado pelo navegador: fechar a aba entre as etapas deixa
  as instâncias desligadas (o console avisa ao reabrir). Histórico de comandos e apelidos
  do console ficam só no navegador em que foram criados.

## Desenvolvimento

```bash
scripts/check.sh        # fmt, clippy -D warnings, regra de dependências, testes (backend e frontend)
scripts/update-railway-schema.sh   # atualiza o snapshot do schema GraphQL do Railway
```

Estrutura:

```
backend/                 Cargo workspace
  crates/domain          entidades e regras puras (sem I/O)
  crates/application     casos de uso e portas
  crates/infrastructure  Railway (GraphQL validado em compilação), SQLite, criptografia
  crates/api             HTTP (Axum)
  crates/server          binário, configuração e composição
  (cada crate agrupa seus módulos por contexto: access, catalog, operations, scheduling)
frontend/                React + TypeScript + Vite
  src/app                bootstrap, rotas e layout
  src/features/<tela>    cada funcionalidade: telas, hooks, testes e CSS
  src/shared             cliente de API, componentes de UI e utilitários
  src/styles             camadas, tokens e base
docs/adr/                decisões de arquitetura
openspec/                especificação (proposta, design, specs, tarefas)
```

As decisões estão em [`docs/adr/`](docs/adr/README.md).
