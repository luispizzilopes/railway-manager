## 1. Integração Railway (infrastructure)

- [x] 1.1 Criar `graphql/usage.graphql` (`usage(projectId, groupBy: [SERVICE_ID], measurements)`), `graphql/estimated_usage.graphql` (`estimatedUsage(projectId, measurements)`) e `graphql/billing_period.graphql` (`workspace(workspaceId).customer.billingPeriod`) e verificar que o build valida as três contra o snapshot (`cargo build -p infrastructure`)
- [x] 1.2 Adicionar `workspaceId` à query `project.graphql` (se ainda não houver) e verificar com `cargo build`
- [x] 1.3 Estender `allowed_mutations.rs` com um caso negativo para mutation de cobrança (ex.: `usageLimitSet`) e verificar que `cargo test -p infrastructure --test allowed_mutations` passa
- [x] 1.4 Adicionar ao `RailwayGateway` os métodos `project_usage`, `project_estimated_usage` e `billing_period`, com tipos de retorno em `application/src/railway.rs`, e implementá-los no cliente reutilizando timeout, retry de consulta, rate limit e classificação de erros; verificar com teste em `tests/gateway.rs` usando resposta gravada (incluindo HTTP 200 com `errors`)
- [x] 1.5 Implementar os novos métodos no fake `testkit/railway.rs` (com injeção de falha por projeto) e verificar que `cargo test -p application` compila e passa

## 2. Domínio e caso de uso (domain/application)

- [x] 2.1 Criar em `domain` os tipos `UsageMeasure`, `UnitPrices` (com padrões dos preços públicos) e `ResourceBreakdown` (cpu, memory, network, volume) com a conversão uso → USD; verificar com testes unitários (ex.: 43.200 vCPU-min × preço padrão; disco + backup somam em `volume`)
- [x] 2.2 Criar `application/src/catalog/costs.rs` com `CostsService::report(refresh)` montando o `CostReport` por projeto gerenciado (concorrência limitada, serviços casados com o inventário local, não gerenciados mantidos) e verificar com testes: totais somam projetos, projeto sem uso = 0, ordenação por custo
- [x] 2.3 Implementar cache com TTL, refresh único em andamento e "último bom" (`stale`, `incomplete`, erro classificado) e verificar com testes usando `testkit/clock`: segunda leitura dentro do TTL não chama o gateway; falha total com cache devolve `stale: true`; falha de um projeto marca só ele `unavailable`
- [x] 2.4 Período de cobrança em melhor esforço (workspace da credencial ou do projeto) e verificar com teste em que a falha da consulta resulta em `period: null` sem erro no relatório
- [x] 2.5 Sem credencial configurada → erro "integração não configurada"; credencial inválida → marca a credencial como inválida (comportamento existente); verificar com testes

## 3. API e configuração (api/server)

- [x] 3.1 Adicionar `RM_COSTS_CACHE_TTL_SECS` e as variáveis `RM_PRICE_*` em `server/src/config.rs` com padrões e validação (valores ≥ 0) e verificar com teste de configuração
- [x] 3.2 Criar `api/src/routes/costs.rs` com `GET /api/costs` (todos os papéis) e `POST /api/costs/refresh` (≥ `operator`, `403` para `viewer`), mapeando erros para 409/429/503, e registrar em `routes/mod.rs`; verificar com testes HTTP em `server/tests/http.rs` cobrindo permissões, cache e erros
- [x] 3.3 Rodar `scripts/check.sh` e verificar que fmt, clippy e testes do backend passam

## 4. Frontend

- [x] 4.1 Adicionar tipos `CostReport` em `shared/api/types.ts` e `api.costs(refresh?)` em `shared/api/client.ts`, e fixture em `test/fixtures.ts`; verificar com `npm run typecheck`
- [x] 4.2 Adicionar `formatCurrency(value, locale)` (USD) em `shared/lib/format.ts` e verificar com testes em `format.test.ts` (`$1,234.50` em en, `US$ 1.234,50` em pt-BR)
- [x] 4.3 Criar catálogos `locales/pt-BR/costs.json` e `locales/en/costs.json`, registrar em `resources.ts` e adicionar `nav.costs`; verificar que `catalogs.test.ts` e `literals.test.ts` passam
- [x] 4.4 Criar `features/costs/components/Costs.tsx` e `styles/costs.css`: cabeçalho (período, horário da leitura, botão atualizar só para `operator`+), cartões de acumulado/estimativa, barra segmentada por recurso com rótulos, tabela de projetos expansível por serviço, nota sobre cálculo a partir do uso, estados de carregamento/vazio/erro/desatualizado/incompleto; verificar com `Costs.test.tsx` cobrindo esses estados
- [x] 4.5 Registrar a rota `/costs` em `App.tsx` e o item no `NAV` do `Layout.tsx` (entre Projetos e Agendas, com ícone em `Icon.tsx`) e na paleta de comandos; verificar com testes de `Layout.test.tsx`/`App.test.tsx` e no layout mobile
- [x] 4.6 Rodar `npm run lint`, `npm run typecheck` e `npm test` no frontend e verificar que passam

## 5. Documentação e verificação final

- [x] 5.1 Documentar no README as variáveis `RM_PRICE_*` e `RM_COSTS_CACHE_TTL_SECS` e a natureza estimada dos valores; verificar revisando o diff
- [ ] 5.2 Verificação manual com token real: comparar os valores do painel com a página *Usage* do Railway para o mesmo ciclo (acumulado e estimativa), confirmar a unidade devolvida por `estimatedUsage` e ajustar a conversão se necessário; registrar o resultado na descrição do PR
