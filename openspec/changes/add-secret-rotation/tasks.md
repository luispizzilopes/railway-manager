## 1. Spike e operações GraphQL

- [ ] 1.1 Em um projeto Railway de teste, executar `databasePasswordReset` para Postgres, MySQL, Redis e MongoDB e registrar em `design.md` (Open Questions → resolvidas) os valores aceitos de `databaseType`, os motores suportados e o nome da variável de senha de cada motor; verificar que a resposta contém `newPassword`
- [x] 1.2 Criar os `.graphql` de leitura (`service_variables`, `project_buckets`, `bucket_credentials`, `database_rotation_progress` e `source.image` na consulta de instâncias do ambiente) e verificar que o build da `infrastructure` valida todos contra o snapshot
- [x] 1.3 Criar os `.graphql` de mutation (`database_password_reset`, `bucket_credentials_reset` com `redeployDependents: false`, `variable_upsert` com `skipDeploys: true`, `service_instance_redeploy`) e verificar que o build passa
- [x] 1.4 Atualizar `allowed_mutations.rs` com a nova lista permitida, proibir `variableDelete`/`variableCollectionUpsert` e exigir `skipDeploys: true` em `variableUpsert`; verificar com testes que uma mutation proibida e um `variableUpsert` sem `skipDeploys` fazem o teste falhar

## 2. Domínio

- [x] 2.1 Criar `domain::secrets` com `SecretSource` (tipo, motor, IDs, agenda), `SecretBinding` (modo, campo, template), `SecretField`, `RotationKind`, `RotationTrigger`, estados de rotação/itens e IDs novos em `ids.rs`; verificar com `cargo test -p domain`
- [x] 2.2 Implementar a validação de vínculo (nome de variável, campo compatível com o tipo, template com ao menos um placeholder válido e nenhum desconhecido, `${{...}}` preservado) e verificar com testes unitários de cada cenário de erro do spec
- [x] 2.3 Implementar a montagem do valor (`value`, `template`, `replace` com erro quando o antigo não ocorre) e `redact(msg, valores)`; verificar com testes unitários, incluindo template com dois placeholders de bucket e mensagem com o segredo redigido
- [x] 2.4 Implementar a sugestão de motor a partir da imagem e o mapa motor → `databaseType`/variável de senha conforme o spike; verificar com testes para imagens `postgres-ssl`, `mysql`, `redis` e `mongo`
- [x] 2.5 Implementar o cálculo de `next_rotation_at` (ativar, mudar intervalo, retomar com data passada/futura, disparo grava `now + intervalo`) e verificar com testes unitários incluindo o cenário de 70 dias parado

## 3. Gateway Railway

- [x] 3.1 Adicionar `SecretMaterial` (com `SecretString` e `Debug` redigido) e os novos métodos ao `RailwayGateway` (ler variáveis, listar buckets, ler credenciais de bucket, resetar senha, ler progresso HA, resetar bucket, gravar variável, redeploy de instância, imagem das instâncias); verificar compilação do workspace
- [x] 3.2 Implementar os métodos no cliente da `infrastructure` com classificação de erros e `Uncertain` em timeout de mutation; verificar com testes em `tests/gateway.rs` usando o servidor fake existente
- [x] 3.3 Garantir que o transporte não loga variáveis GraphQL nem corpos dessas operações; verificar com teste que captura o log de `variableUpsert` e `databasePasswordReset` e não encontra o valor enviado/recebido
- [x] 3.4 Estender o fake de `testkit/railway.rs` com estado de variáveis, segredos, buckets, HA em progresso e falhas injetáveis; verificar usando-o nos testes do serviço (grupo 5)

## 4. Persistência

- [x] 4.1 Criar a migration com `secret_sources`, `secret_bindings`, `secret_rotation_plans`, `secret_rotations`, `secret_rotation_items` e o índice único de rotação ativa por fonte; verificar com `tests/migrations.rs`
- [x] 4.2 Definir as portas `SecretSourceRepository` e `SecretRotationRepository` em `ports.rs` e implementá-las em `sqlite/secrets.rs`; verificar com testes de CRUD, unicidade (`409`), cascata na remoção da fonte e preservação do histórico
- [x] 4.3 Implementar plano persistido com expiração e consumo único, e bloqueio de rotação ativa; verificar com testes de plano expirado, reuso e duas inserções concorrentes para a mesma fonte
- [x] 4.4 Implementar a recuperação na inicialização (rotações `pending`/`running` → `interrupted`, itens pendentes idem) e chamá-la em `server::recover`; verificar com teste de integração em `tests/startup.rs`

## 5. Serviço de aplicação

- [x] 5.1 Criar `application::secrets` com cadastro/edição/remoção de fontes e vínculos, listagem de candidatos (serviços de banco com motor sugerido e buckets do ambiente) e verificar com testes usando o fake
- [x] 5.2 Implementar o plano (`rotate`/`reapply`) com vínculos, instâncias a redeployar, instâncias paradas e avisos; verificar com testes do cenário "Plano com consumidor parado"
- [x] 5.3 Implementar o pipeline de execução (registro, leitura do antigo, reset, espera HA, gravação, redeploy único por instância em execução, agregação); verificar com testes dos cenários "Rotação do Kerdos DB aplicada no Kerdos API", "Duas variáveis no mesmo serviço", "Modo replace sem o segredo antigo" e "Reset na origem falha"
- [x] 5.4 Implementar o tratamento de resultado incerto no reset (consulta e comparação do segredo) e verificar com testes de timeout com e sem troca efetiva
- [x] 5.5 Implementar a reaplicação (sem reset, `replace` → `skipped`) e verificar com o cenário "Corrigir consumidor que falhou"
- [x] 5.6 Integrar `process_due` ao `SchedulerService::tick` (origem `schedule`, `skipped` sem vínculos ou com rotação ativa, agenda pausada ignorada); verificar com testes em `tests/scheduler_worker.rs`
- [x] 5.7 Verificar com um teste de ponta a ponta no serviço que nenhum valor de segredo aparece em histórico, itens, plano ou erro persistidos

## 6. API

- [x] 6.1 Criar `routes/secrets.rs` com as rotas do design, DTOs sem campos de segredo e mapeamento de erros (`400`, `404`, `409`, `429`, `503`); verificar com testes em `server/tests/secrets.rs`
- [x] 6.2 Registrar todas as rotas em `permissions.rs` com papel `Admin`; verificar com testes de `403` para `operator` (inclusive em GET) e aceite para `admin`
- [x] 6.3 Ligar o serviço no `build_state` do `server`; verificar com o teste `e2e.rs` cobrindo criar fonte → vínculo → plano → rotacionar → consultar rotação

## 7. Frontend

- [x] 7.1 Criar o cliente de API e tipos da feature `secrets` em `shared/api`; verificar com `npm run typecheck`
- [x] 7.2 Criar `SecretsPage` (lista com projeto, ambiente, tipo, vínculos, última e próxima rotação, estados de carregamento/vazio/erro) e entrada no menu só para `admin`/master; verificar com teste de componente e o teste de layout para `operator`
- [x] 7.3 Criar o formulário de fonte (projeto → ambiente → candidato, motor sugerido editável) e `SecretSourceDetail` com vínculos, agenda e histórico; verificar com testes de componente
- [x] 7.4 Criar `BindingDialog` com os três modos, chips de placeholders válidos, prévia mascarada e aviso quando a variável usa `${{...}}`; verificar com testes de validação no cliente
- [x] 7.5 Criar `RotationPlanDialog` (rotacionar/reaplicar) com confirmação no padrão de ações destrutivas e acompanhamento por polling com resultado por vínculo e ação de reaplicar; verificar com teste de componente cobrindo sucesso parcial
- [x] 7.6 Adicionar todas as chaves em `pt-BR` e `en`; verificar com o teste de chaves de i18n e `npm run lint`

## 8. Verificação final

- [ ] 8.1 Rodar `cargo test --workspace`, `cargo clippy --workspace -- -D warnings` e os testes/lint do frontend, todos passando
- [ ] 8.2 Validar manualmente em um projeto Railway de teste: rotacionar um Postgres vinculado por template a uma API em execução e a um worker parado, conferir conexão da API após o redeploy, worker não religado, e reaplicar após falha simulada
- [x] 8.3 Rodar `openspec validate add-secret-rotation --strict` sem erros
