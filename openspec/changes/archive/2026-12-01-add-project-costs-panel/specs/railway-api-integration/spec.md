## MODIFIED Requirements

### Requirement: Uso restrito a operações verificadas
A integração SHALL usar apenas queries e mutations presentes no schema oficial do Railway e MUST ser verificável contra um snapshot versionado desse schema. O conjunto de mutations permitidas MUST se limitar às necessárias para desligar e iniciar deployments. Mutations que excluam projetos, serviços, ambientes, volumes ou variáveis MUST NOT ser utilizadas. As consultas de logs (`deploymentLogs`, `buildLogs`) e a lista de deploys recentes de uma instância SHALL ser permitidas por serem somente leitura, e MUST ser verificadas contra o snapshot como as demais queries. As consultas de uso e custo (`usage`, `estimatedUsage`) e a leitura do período de cobrança do workspace SHALL ser permitidas por serem somente leitura, e MUST ser verificadas contra o snapshot como as demais queries. Mutations de cobrança (limites de uso, créditos, pagamentos ou assinatura) MUST NOT ser utilizadas.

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
