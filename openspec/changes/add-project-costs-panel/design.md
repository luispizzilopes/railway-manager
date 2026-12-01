## Context

O Railway não expõe na API pública um "custo em dólares por projeto". O que existe no snapshot do schema (`railway.schema.json`) são:

- `usage(projectId, workspaceId, startDate, endDate, groupBy: [MetricTag], measurements: [MetricMeasurement])` → lista de `AggregatedUsage { measurement, value, tags { projectId, serviceId, ... } }`. Sem `startDate`, devolve o **ciclo de cobrança atual** do dono do projeto.
- `estimatedUsage(projectId, workspaceId, measurements)` → `EstimatedUsage { projectId, measurement, estimatedValue }`, a projeção ao fim do ciclo.
- `workspace(workspaceId).customer.billingPeriod { start end }` → datas do ciclo.

As quantidades vêm em unidades de consumo (CPU em vCPU-minuto, memória/volume/backup em GB-minuto, rede em GB). A página *Usage* do Railway converte essas quantidades em dólares aplicando os preços unitários públicos — este design reproduz essa conversão.

O backend segue as camadas do ADR-001 (`domain` → `application` → `infrastructure` → `api` → `server`); as operações GraphQL são arquivos `.graphql` validados contra o snapshot (ADR-002), e o teste `allowed_mutations.rs` restringe mutations. O `Project` local guarda `railway_project_id` e `credential_id`, mas não o workspace.

## Goals / Non-Goals

**Goals:**
- Painel de custos do ciclo atual por projeto gerenciado, recurso e serviço, com acumulado e estimativa.
- Leitura direta do Railway, sem tabelas novas; cache em memória para poupar o rate limit.
- Preços unitários configuráveis por variável de ambiente.

**Non-Goals:**
- Histórico de ciclos anteriores, faturas, créditos, limites de uso, plano ou impostos.
- Custos de projetos do Railway que não são gerenciados pela ferramenta.
- Conversão para BRL ou outra moeda.
- Alertas/notificações de orçamento.
- Comando de console para custos (pode vir depois).

## Decisions

### 1. Consultar por projeto gerenciado, não por workspace
Para cada projeto gerenciado: uma chamada `usage(projectId, groupBy: [SERVICE_ID])` e uma `estimatedUsage(projectId)`, ambas com as medidas `CPU_USAGE`, `MEMORY_USAGE_GB`, `NETWORK_TX_GB`, `DISK_USAGE_GB`, `BACKUP_USAGE_GB`.
- **Por quê**: o projeto local não guarda o workspace, e um token de conta pode cobrir vários workspaces; consultar por `projectId` funciona igual para tokens de conta e de workspace e já limita o resultado aos projetos gerenciados.
- **Alternativa**: `usage(workspaceId, groupBy: [PROJECT_ID, SERVICE_ID])` em uma chamada só — menos requisições, mas exige descobrir o workspace de cada projeto e traria projetos não gerenciados. Fica como otimização futura se o número de projetos crescer.
- As chamadas por projeto rodam com concorrência limitada (ex.: 4) passando pelo limitador de taxa já existente no transporte.

### 2. Período do ciclo: melhor esforço
O período vem de `workspace(id).customer.billingPeriod`. O workspace é obtido do `workspace_id` da credencial (token de workspace) ou, para token de conta, do campo `workspaceId` da query `project` já usada na sincronização. Qualquer falha (permissão de `customer`, por exemplo) resulta em `period: null` sem falhar o painel.
- **Alternativa descartada**: assumir mês calendário — seria incorreto para ciclos que não começam no dia 1.

### 3. Conversão para USD no `application`, com preços em configuração
Um tipo `UnitPrices` (no `domain`) mapeia medida → preço por unidade; `server/config.rs` lê `RM_PRICE_CPU_VCPU_MIN`, `RM_PRICE_MEMORY_GB_MIN`, `RM_PRICE_NETWORK_EGRESS_GB`, `RM_PRICE_VOLUME_GB_MIN`, `RM_PRICE_BACKUP_GB_MIN` com padrões iguais aos preços públicos do Railway (US$ 20/vCPU/mês, US$ 10/GB RAM/mês, US$ 0,05/GB egress, US$ 0,15/GB volume/mês, convertidos por minuto com mês de 30 dias). Valores em `f64` arredondados só na apresentação.
- **Por quê**: os preços mudam sem aviso; deixá-los em config evita release para ajustar. O frontend recebe valores já em USD e também as quantidades brutas (para tooltip/detalhe).
- **Alternativa**: calcular no frontend — espalharia regra de negócio e os preços pela UI.

### 4. Cache em memória com TTL e "último bom"
Caso de uso `CostsService` guarda em `RwLock` o último `CostReport` (com `read_at`). `GET /api/costs` devolve o cache se mais novo que `RM_COSTS_CACHE_TTL_SECS` (padrão 300). `POST /api/costs/refresh` (papel ≥ `operator`) ignora o TTL — rota própria porque a matriz de permissões é por método e caminho, no mesmo padrão de `POST /api/dashboard/refresh`. Se a releitura falhar por completo e houver cache, devolve o cache com `stale: true` e o erro classificado; sem cache, devolve o erro HTTP correspondente (409 integração não configurada ou credencial inválida, 429, 503). Credencial recusada nunca devolve cache. A credencial só é marcada inválida quando todos os projetos são recusados; recusa isolada deixa só o projeto indisponível. Falhas do período de cobrança nunca marcam a credencial. Falha parcial marca o projeto com `status: "unavailable"` e o relatório com `incomplete: true`.
- Um único refresh em andamento por vez (mutex), para que vários usuários abrindo a tela não multipliquem as chamadas.
- **Alternativa**: persistir em SQLite — desnecessário para dado volátil e o pedido é buscar direto do Railway.

### 5. Formato da resposta
```
CostReport {
  read_at, stale, incomplete, error?,
  period?: { start, end },
  currency: "USD",
  totals: { current, estimated, by_resource: { cpu, memory, network, volume } },
  projects: [{ project_id, name, status: "ok"|"unavailable",
               current, estimated, by_resource,
               services: [{ railway_service_id, service_id?, name, current, by_resource }] }]
}
```
`volume` soma disco e backup. Nome do serviço vem do inventário local; se não existir, do Railway ID (marcado como não gerenciado).

### 6. Frontend
Nova feature `features/costs` (componente `Costs`, `costs.css`, testes) na rota `/costs`, item "Custos" no menu entre Projetos e Agendas. Layout inspirado na página *Usage* do Railway: cabeçalho com período e horário da leitura + botão atualizar (só para `operator`+); cartões "Acumulado" e "Estimativa ao fim do ciclo"; barra segmentada por recurso (mesmo padrão do "Resumo de saúde", com rótulo em texto, nunca só por cor); tabela de projetos ordenada por custo, expansível por serviço, reutilizando `Table`, `StatusBadge`, `Feedback` e estados de carregamento/vazio/erro do design system. Formatação com `Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })` em `shared/lib/format.ts`. Nota fixa explicando que o valor é calculado a partir do uso.

## Risks / Trade-offs

- [Preços padrão desatualizados em relação ao Railway] → configuráveis por ambiente; nota na tela de que é um cálculo a partir do uso; documentar no README.
- [Unidades das medidas mudarem ou semântica de `estimatedUsage` diferir da UI do Railway] → teste de contrato com resposta gravada; comparar manualmente com a página *Usage* na verificação final (tarefa dedicada).
- [Muitos projetos → muitas chamadas] → cache de 5 min, refresh único em andamento, concorrência limitada e rate limiter; otimização por workspace documentada como alternativa.
- [Token sem permissão para `customer`] → período é opcional (Decisão 2).
- [Valores de float com ruído] → arredondamento só na apresentação; somas feitas sobre valores brutos.

## Migration Plan

Sem migração de banco. Deploy normal; novas variáveis de ambiente são opcionais (têm padrão). Rollback = reverter a versão; nada persiste.

## Open Questions

- Conferir, com uma conta real, se `estimatedUsage` devolve a quantidade projetada (unidades) — premissa deste design — ou já em dólares; a tarefa de verificação manual cobre isso e só ajusta a conversão, sem mudar spec ou API.
