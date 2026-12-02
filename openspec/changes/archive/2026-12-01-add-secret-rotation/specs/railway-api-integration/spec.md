## MODIFIED Requirements

### Requirement: Uso restrito a operações verificadas
A integração SHALL usar apenas queries e mutations presentes no schema oficial do Railway e MUST ser verificável contra um snapshot versionado desse schema. O conjunto de mutations permitidas MUST se limitar às necessárias para desligar e iniciar deployments e para rotacionar segredos: `deploymentStop`, `deploymentRemove`, `deploymentRedeploy`, `databasePasswordReset`, `bucketCredentialsReset`, `variableUpsert` e `serviceInstanceRedeploy`. Mutations que excluam projetos, serviços, ambientes, volumes, buckets ou variáveis MUST NOT ser utilizadas, e mutations que substituam o conjunto inteiro de variáveis de um serviço MUST NOT ser utilizadas. A gravação de variáveis MUST sempre informar que o deploy automático deve ser pulado. As consultas de logs (`deploymentLogs`, `buildLogs`) e a lista de deploys recentes de uma instância SHALL ser permitidas por serem somente leitura, e MUST ser verificadas contra o snapshot como as demais queries. As consultas de uso e custo (`usage`, `estimatedUsage`) e a leitura do período de cobrança do workspace SHALL ser permitidas por serem somente leitura, e MUST ser verificadas contra o snapshot como as demais queries. As consultas de variáveis de uma instância, de buckets de um projeto, de credenciais de um bucket, da imagem de origem de uma instância e do progresso de rotação de senha de banco SHALL ser permitidas por serem somente leitura e MUST ser verificadas contra o snapshot. Mutations de cobrança (limites de uso, créditos, pagamentos ou assinatura) MUST NOT ser utilizadas.

#### Scenario: Operação fora da lista permitida
- **WHEN** a base de código contém uma mutation fora da lista permitida
- **THEN** o teste de verificação de operações falha

#### Scenario: Schema do Railway mudou
- **WHEN** o snapshot do schema é atualizado e um campo usado deixou de existir
- **THEN** o build ou os testes falham antes de chegar à produção

#### Scenario: Consulta de logs verificada
- **WHEN** a query de logs usa um argumento ou campo que não existe no snapshot do schema
- **THEN** o build ou os testes falham

#### Scenario: Consulta de uso verificada
- **WHEN** a query de uso ou de estimativa usa uma medida, agrupamento ou campo que não existe no snapshot do schema
- **THEN** o build ou os testes falham

#### Scenario: Mutation de cobrança
- **WHEN** a base de código declara uma mutation como `usageLimitSet`
- **THEN** o teste de verificação de operações falha

#### Scenario: Exclusão ou substituição de variáveis
- **WHEN** a base de código declara `variableDelete` ou `variableCollectionUpsert`
- **THEN** o teste de verificação de operações falha

#### Scenario: Gravação de variável sem pular deploy
- **WHEN** a mutation `variableUpsert` é declarada sem `skipDeploys: true`
- **THEN** o teste de verificação de operações falha

### Requirement: Logs sem dados sensíveis
Logs estruturados das chamadas ao Railway SHALL registrar nome da operação, duração, status e identificadores de recursos, e MUST NOT registrar cabeçalhos de autorização, tokens, corpos de resposta completos, variáveis de operações de escrita de variáveis, valores de variáveis lidas ou senhas e chaves devolvidas por resets de credenciais.

#### Scenario: Log de chamada
- **WHEN** qualquer chamada ao Railway é executada
- **THEN** o log contém operação, duração e resultado e não contém o token

#### Scenario: Log de reset de senha
- **WHEN** a mutation de reset de senha de banco é executada
- **THEN** o log contém operação, IDs do serviço e do ambiente e resultado, e não contém a nova senha nem as variáveis atualizadas
