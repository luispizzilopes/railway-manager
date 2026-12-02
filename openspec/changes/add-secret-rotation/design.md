## Context

Motivação em `proposal.md`; requisitos em `specs/secret-rotation/spec.md`.

O snapshot `railway.schema.json` já contém o que é preciso para rotacionar sem tocar nos dados do banco diretamente:

- `databasePasswordReset(input: { serviceId, environmentId, databaseType })` → `{ newPassword, rotationInProgress, updatedVariables }`. O Railway troca a senha dentro do banco **e** atualiza as variáveis do próprio serviço de banco (`PGPASSWORD`, `DATABASE_URL` etc.). Em cluster HA, `rotationInProgress = true` e o fim é acompanhado por `databasePasswordRotationProgress(serviceId, environmentId)` até `phase = DONE`.
- `bucketCredentialsReset(projectId, environmentId, bucketId, redeployDependents)` → `BucketS3CompatibleCredentials { accessKeyId, secretAccessKey, ... }`.
- Leitura: `variables(projectId, environmentId, serviceId, unrendered)`, `bucketS3Credentials(...)`, `project.buckets`, `ServiceInstance.source.image`.
- Escrita: `variableUpsert(input: { projectId, environmentId, serviceId, name, value, skipDeploys })` e `serviceInstanceRedeploy(serviceId, environmentId)`.

Restrições do projeto que moldam a solução: camadas do ADR-001 (`domain` → `application` → `infrastructure` → `api` → `server`); operações GraphQL em arquivos `.graphql` validados contra o snapshot e lista de mutations vigiada por `allowed_mutations.rs` (ADR-002); `RailwayGateway` é uma lista fechada de métodos; operações de energia já usam plano persistido (`operation_plans`), execução em `tokio::spawn`, bloqueio por índice único parcial e recuperação na inicialização; o `SchedulerService::tick` já processa agendas e ações pontuais.

## Goals / Non-Goals

**Goals:**
- Orquestrar o reset nativo do Railway e a propagação para consumidores com o mínimo de redeploys (um por instância).
- Nenhum segredo em repouso, em logs ou em respostas: o valor vive só na memória durante a execução.
- Reusar os padrões existentes (plano/confirmação, bloqueio, recuperação, tick do agendador).

**Non-Goals:**
- Comandos do console (`secret ...`) — ficam para uma change futura, como foi feito no painel de custos.
- Rollback automático para a senha anterior (o Railway não oferece; a correção é reaplicar).
- Rotação de segredos que não sejam de bancos/buckets do Railway (ex.: chaves de APIs externas, `JWT_SECRET`).
- Rotação via `ALTER USER` com conexão direta ao banco.
- Vínculos entre workspaces/tokens diferentes: fonte e consumidores usam a credencial Railway cadastrada.

## Decisions

### 1. Usar os resets nativos do Railway, não variáveis nem SQL direto
- **Por quê**: o `POSTGRES_PASSWORD` de templates só vale na criação do volume; trocar a variável não troca a senha. `databasePasswordReset` faz a troca dentro do banco, coordena HA e já atualiza as variáveis do serviço de banco — inclusive consumidores que usam referências `${{Postgres.DATABASE_URL}}` passam a ver o novo valor no próximo deploy.
- **Alternativa descartada**: conectar pelo TCP proxy público e executar `ALTER USER` — exige drivers por motor, proxy público aberto e duplica o que o Railway já faz.
- O `databaseType` é enviado como string; o mapeamento motor → valor (`postgres`, `mysql`, `redis`, `mongo`) fica em uma função do `domain` e é verificado na tarefa de spike (ver Open Questions).

### 1b. Fonte personalizada: valor gerado aqui e gravado na origem
Para segredos que não são de banco nem bucket (`JWT_SECRET`, chaves de API), a fonte `custom` aponta uma variável de um serviço. O "reset" é: gerar o valor (`rand`, CSPRNG da thread, alfabeto e tamanho configuráveis por fonte) e gravá-lo com `variableUpsert(skipDeploys: true)` na variável de origem. A origem vira o primeiro item da rotação (`binding_id` nulo) e passa pelo redeploy como os consumidores; o plano a mostra em `source`. Em resultado incerto, só segue se o valor lido for o gerado. Na reaplicação, a origem não é regravada.
- **Alternativa**: pedir o novo valor ao usuário — faria um segredo trafegar pela interface e exigiria entrada mascarada; fica fora por ora.
- Unicidade: banco/bucket uma vez por ambiente; `custom` uma vez por variável do serviço (índice único em `(ambiente, serviço, COALESCE(variável, ''))`).

### 2. Modelo de dados (migration nova)
```
secret_sources(id, project_id → projects ON DELETE CASCADE, environment_id → environments,
               kind CHECK('database','bucket'), engine NULL CHECK('postgres','mysql','redis','mongo'),
               railway_service_id NULL, railway_bucket_id NULL, display_name,
               schedule_interval_days NULL, schedule_enabled, next_rotation_at NULL,
               created_at, updated_at,
               UNIQUE(environment_id, railway_service_id), UNIQUE(environment_id, railway_bucket_id),
               CHECK((kind='database') = (railway_service_id IS NOT NULL AND engine IS NOT NULL)))
secret_bindings(id, source_id → secret_sources ON DELETE CASCADE,
                service_instance_id → service_instances ON DELETE CASCADE,
                variable_name, mode CHECK('value','template','replace'),
                field NULL CHECK('password','access_key_id','secret_access_key'), template NULL,
                UNIQUE(source_id, service_instance_id, variable_name))
secret_rotation_plans(id, payload_json, created_at, expires_at, consumed_at)
secret_rotations(id, source_id NULL → ON DELETE SET NULL, source_name, project_name,
                 environment_name, railway ids copiados, kind CHECK('rotate','reapply'),
                 trigger CHECK('manual','schedule'), requested_by, plan_id NULL UNIQUE,
                 status CHECK('pending','running','succeeded','partially_failed','failed','skipped','interrupted'),
                 error_message, created_at, started_at, finished_at)
secret_rotation_items(id, rotation_id → CASCADE, binding_id NULL → SET NULL,
                      service_name, environment_name, railway_service_id, variable_name, mode,
                      write_result, redeploy_result CHECK(... 'skipped' ...), error_message)
CREATE UNIQUE INDEX secret_rotations_active_source ON secret_rotations(source_id)
  WHERE status IN ('pending','running');
```
- A fonte referencia o ambiente local (já existe em `environments`); a instância consumidora é uma `service_instances` do inventário, o que exige que o consumidor esteja importado — mantém o padrão do resto da ferramenta e dá nomes/estados para o plano.
- A fonte de banco **não** precisa estar no inventário: o serviço de banco é escolhido da lista de serviços do ambiente no Railway (mesma consulta de "instâncias Railway" já usada na importação). Buckets vêm de `project.buckets`.
- Plano em tabela própria (mesma forma de `operation_plans`, que está acoplada a operações por FK/`UNIQUE`), TTL igual ao dos planos de operação.
- **Alternativa**: reusar `operations`/`operation_items` com `kind = 'rotate'` — misturaria colunas de energia (estado anterior/desejado) com as de variáveis e quebraria filtros do histórico existente.

### 3. Pipeline de execução
`SecretRotationService::run(rotation_id)` em `tokio::spawn`, como `PowerService::run`:
1. Carrega fonte, vínculos e o estado observado das instâncias consumidoras (último sync; o plano já avisou o usuário).
2. Lê o segredo antigo da origem (`variables` do serviço de banco → variável de senha do motor; `bucketS3Credentials` no bucket) — sempre, para a verificação da Decisão 4. Para vínculos `replace`, lê também o valor atual **não renderizado** de cada variável de destino; se o segredo antigo não aparece literalmente nele (por exemplo, valor feito de referências `${{...}}`), o item falha com "segredo antigo não encontrado na variável".
3. Reset na origem. Para `rotationInProgress = true`, consulta `databasePasswordRotationProgress` com o backoff de verificação já configurado para operações (`poll_interval`/`poll_max_interval`) até `DONE` ou `error`, com teto de tempo; ao estourar, a rotação falha como incerta.
4. Monta o valor de cada vínculo (`value` → campo; `template` → substituição literal de `{{campo}}`; `replace` → `str::replace(antigo, novo)` com checagem de ocorrência) e grava com `variableUpsert(skipDeploys: true)`, sequencialmente, passando pelo limitador de taxa.
5. Agrupa por instância; para cada instância com ≥ 1 gravação bem-sucedida e estado `running`, chama `serviceInstanceRedeploy` uma vez. Instâncias `stopped`/`sleeping`/`awaiting_approval` ficam `redeploy_result = skipped` (motivo "parada — usará o novo valor ao iniciar").
6. Agrega o resultado e libera o bloqueio.
- `skipDeploys: true` + redeploy explícito evita N deploys por serviço quando há várias variáveis, e evita que o Railway religue um serviço parado.
- **Alternativa**: `bucketCredentialsReset(redeployDependents: true)` — redeployaria dependentes que o usuário não vinculou e religaria serviços parados; sempre enviamos `false`.
- **Alternativa**: `deploymentRedeploy(latestDeployment)` — redeploy de um deploy antigo pode reusar a configuração antiga; `serviceInstanceRedeploy` usa as variáveis atuais.

### 4. Timeout e resultado incerto no reset
Mutations não são repetidas (spec `railway-api-integration`). Em `RailwayError::Uncertain` no reset:
- banco: lê a variável de senha do serviço; se diferir do valor lido antes (lido sempre antes do reset quando o reset é de banco, para permitir essa comparação), usa o valor novo e segue;
- bucket: lê `bucketS3Credentials`; se o `accessKeyId` mudou, segue com as novas chaves.
Sem mudança constatada → rotação `failed` com mensagem de resultado incerto. Por isso o passo 2 lê o segredo antigo da origem sempre (não só em `replace`); é uma query barata.

### 5. Reaplicação
Mesmo pipeline sem o passo 3: o segredo atual vem da leitura da origem (`variables` do banco / `bucketS3Credentials`). Vínculos `replace` viram `skipped` (spec). Reaplicação também usa plano e confirmação.

### 6. Segredos só em memória
- Valores em `secrecy::SecretString` dentro de um tipo `SecretMaterial { fields: HashMap<SecretField, SecretString> }` com `Debug` redigido, como `RailwayToken`.
- Os métodos do gateway que tocam segredos recebem/devolvem esses tipos; o transporte registra apenas o nome da operação (as variáveis GraphQL de `variableUpsert`, `databasePasswordReset` e `bucketCredentialsReset` não são logadas — revisar o ponto de log em `transport.rs`).
- Antes de gravar `error_message`, um `redact(msg, &[valores manipulados])` substitui ocorrências por `[REDACTED]`; o mesmo vale para o erro devolvido pela API.
- `updatedVariables` do reset é descartado sem ser desserializado para tipos com `Debug`/log.

### 7. Rotação periódica no tick do agendador existente
`SchedulerService::tick` ganha uma terceira etapa `secrets.process_due(now)`: seleciona fontes com `schedule_enabled AND next_rotation_at <= now`, cria a rotação com `trigger = 'schedule'` e `requested_by = 'scheduler'` (sem plano) e grava `next_rotation_at = now + interval` **no momento em que dispara** — assim uma ausência longa gera uma execução só (spec). Fonte sem vínculos ou com rotação ativa gera um registro `skipped`. Pausar = `schedule_enabled = 0`. Retomar mantém `next_rotation_at` se for futura; se já passou, a fonte roda no próximo tick. Ativar a agenda pela primeira vez (ou mudar o intervalo) define `next_rotation_at = now + interval`.
- **Alternativa**: reusar `schedules` (janelas semanais de liga/desliga) — modelo diferente (janelas por dia da semana × intervalo em dias).

### 8. API
Todas as rotas exigem `Admin` em `permissions.rs`:
```
GET    /secret-sources                      lista com resumo (vínculos, última rotação, próxima)
POST   /secret-sources                      cria fonte
GET    /secret-sources/{id}                 detalhe + vínculos
PATCH  /secret-sources/{id}                 nome, motor, agenda (interval_days, enabled)
DELETE /secret-sources/{id}
GET    /projects/{id}/secret-candidates     serviços de banco (com motor sugerido) e buckets de cada ambiente do projeto no Railway
POST   /secret-sources/{id}/bindings        cria vínculo
PUT    /secret-bindings/{id}                edita
DELETE /secret-bindings/{id}
POST   /secret-sources/{id}/plan            body { kind: rotate|reapply } → plano
POST   /secret-rotations                    body { plan_id } → 202 { rotation_id }
GET    /secret-rotations/{id}               rotação + itens (para acompanhar)
GET    /secret-sources/{id}/rotations       histórico paginado
```
`secret-candidates` fica sob o projeto porque é usado antes de a fonte existir. A validação de template (placeholders conhecidos e compatíveis com o tipo) mora no `domain` e é chamada na criação e edição.

### 9. Frontend
Feature `frontend/src/features/secrets/` seguindo o padrão de `costs`/`schedules`: `Secrets` (projetos gerenciados com o total de fontes), `ProjectSecrets` (fontes de um projeto e cadastro já no projeto), `SecretSource` (vínculos, agenda, histórico), `BindingDialog` (projeto → instância → variável → modo; campo para `value`/`replace`; textarea para `template` com chips de placeholders válidos, prévia com `••••` no lugar do segredo e aviso quando o template usa referências `${{...}}` — o valor atual da variável não é lido pela interface, pois a API nunca devolve valores), `RotationPlanDialog` (confirmação com o padrão de ações destrutivas) e acompanhamento por polling de `GET /secret-rotations/{id}`, como em operações. Entrada `secrets` no menu visível só para `admin`/master. Textos em `pt-BR` e `en`.

## Risks / Trade-offs

- [Rotação derruba conexões ativas entre o reset e o redeploy dos consumidores] → Redeploy imediato após gravar; o plano avisa a janela de indisponibilidade; documentar recomendação de pool com reconexão.
- [Reset feito e consumidor não atualizado (falha de rede, reinício)] → Itens pendentes/falhos ficam visíveis e a reaplicação corrige sem novo reset; reinício marca `interrupted`.
- [`databaseType` com valores não documentados ou motor não suportado pelo reset (ex.: Redis)] → Spike antes do pipeline; motores não suportados são recusados no cadastro com mensagem clara em vez de falhar na execução.
- [Modo `replace` ambíguo se o segredo antigo for curto ou aparecer em outro trecho] → Senhas geradas pelo Railway são longas e aleatórias; o modo é opt-in e o template é o recomendado na UI.
- [Consumidor usa referência `${{DB.DATABASE_URL}}` e também tem vínculo] → O reset já atualiza a variável referenciada; o vínculo é redundante mas inofensivo (`replace` falha por não achar o literal). A tela de vínculo mostra um aviso quando o valor atual contém `${{`.
- [Template guarda host/usuário/nome do banco em texto claro] → Não são segredos; armazenados como as demais configurações. O token Railway continua sendo o único segredo em repouso.
- [Token sem permissão de escrita no projeto] → Erro de autorização classificado no reset (nada é gravado); não marca a credencial inválida se `me` continuar válido, seguindo a regra de revalidação existente.
- [Rotação periódica e operação de energia simultâneas no mesmo consumidor] → O redeploy usa o estado observado no início da execução; conflito residual (serviço desligado entre a leitura e o redeploy) resulta em redeploy de um serviço que acabou de ser parado — aceitável e registrado; não há bloqueio cruzado com `operation_items` nesta change.

## Migration Plan

1. Migration aditiva (novas tabelas); nenhuma tabela existente muda. Rollback do binário deixa as tabelas órfãs sem efeito.
   As fontes personalizadas vieram depois, em `20261202000001_secret_rotation_custom.sql`, que reconstrói `secret_sources`, `secret_bindings` e `secret_rotations` (SQLite não altera CHECK) preservando os dados; a `20261201000001` já aplicada em produção não muda.
2. Deploy do backend com as novas rotas; o frontend mostra o menu só quando o papel permite.
3. Arquivar `add-project-costs-panel` antes desta change: os deltas de `railway-api-integration` e `user-management` daqui já incluem o texto daquela.

## Open Questions

- Valores aceitos por `databasePasswordReset.databaseType` e se Redis/MongoDB são suportados — resolvido pela tarefa de spike com um projeto de teste; não muda a arquitetura, só a lista de motores habilitados.
- Nome exato da variável de senha por motor para leitura do segredo atual (`PGPASSWORD`/`POSTGRES_PASSWORD`, `MYSQL_ROOT_PASSWORD`/`MYSQLPASSWORD`, `REDIS_PASSWORD`/`REDISPASSWORD`, `MONGO_INITDB_ROOT_PASSWORD`/`MONGOPASSWORD`) — confirmado no mesmo spike; fica numa tabela no `domain`.
