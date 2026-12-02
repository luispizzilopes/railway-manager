## Why

Hoje, para saber quanto cada projeto está custando, é preciso sair do Railway Manager e abrir a página de uso (*Usage*) do Railway. Trazer esses números para dentro da ferramenta — junto de quem liga e desliga os serviços — permite ver na hora o efeito das agendas de desligamento no custo e acompanhar o gasto do ciclo sem trocar de painel.

## What Changes

- Nova tela **Custos** no menu principal, inspirada na página de uso do Railway, exibindo para o ciclo de cobrança atual:
  - custo acumulado até agora e custo estimado ao fim do ciclo, no total e por projeto gerenciado;
  - divisão por recurso (CPU, memória, tráfego de saída e volumes) e, ao expandir um projeto, por serviço;
  - período do ciclo de cobrança (início/fim) quando disponível e horário da última leitura.
- Os dados são buscados **diretamente da API GraphQL do Railway** (queries somente leitura `usage`, `estimatedUsage` e o período de cobrança do workspace), sem persistência local; o backend mantém um cache curto em memória e permite atualização sob demanda.
- O valor em dólares é calculado a partir das quantidades de uso devolvidas pelo Railway multiplicadas por uma tabela de preços unitários configurável (valores padrão iguais aos preços públicos do Railway), como faz o próprio painel do Railway.
- Novos endpoints: `GET /api/costs` (leitura, servida do cache quando possível) e `POST /api/costs/refresh` (força nova leitura).
- Novas queries GraphQL `.graphql` validadas contra o snapshot do schema, mantendo a lista de mutations permitidas inalterada.
- Textos da tela em pt-BR e inglês; valores monetários formatados em USD conforme o idioma ativo.

## Capabilities

### New Capabilities
- `project-costs`: painel de custos do ciclo de cobrança atual por projeto, serviço e recurso, com custo acumulado, estimativa ao fim do ciclo, frescor dos dados e tratamento de falhas do Railway.

### Modified Capabilities
- `railway-api-integration`: a lista de consultas somente leitura permitidas passa a incluir as consultas de uso/estimativa de custo e o período de cobrança, verificadas contra o snapshot do schema.
- `user-management`: a matriz de permissões passa a incluir a consulta de custos (todos os papéis) e a atualização forçada dos custos (a partir de `operator`).

## Impact

- **Backend**: novas queries em `backend/crates/infrastructure/graphql/`, novos métodos no `RailwayGateway` (e no fake de testes), novo caso de uso em `application` (catálogo/custos), nova rota em `api`, novas variáveis de configuração (preços unitários e TTL do cache) em `server`.
- **Frontend**: nova feature `features/costs` (tela, estilos, testes), item de navegação, catálogos i18n `costs.json` (pt-BR e en), tipos e cliente da API.
- **Railway**: mais chamadas de leitura (2 por projeto gerenciado por atualização, amortizadas pelo cache), sujeitas ao rate limit existente.
- Sem migração de banco, sem novas dependências.
