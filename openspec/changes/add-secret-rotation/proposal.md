## Why

Hoje, trocar a senha de um banco (Postgres, MySQL, Redis, MongoDB) ou as chaves de um bucket no Railway é um processo manual e arriscado: é preciso resetar a credencial na origem, copiar o novo valor para cada serviço consumidor (API, backend, worker, scheduler) em formatos diferentes — por exemplo, `ConnectionStrings__DefaultConnection` no formato .NET — e redeployar cada um. Esquecer um consumidor derruba o serviço. O Railway já expõe na API pública o reset nativo de senha de banco (`databasePasswordReset`) e de chaves de bucket (`bucketCredentialsReset`), então o Railway Manager pode orquestrar a rotação de ponta a ponta, sob demanda ou periodicamente.

## What Changes

- Nova **fonte de segredo**: um banco (serviço Railway de Postgres, MySQL, Redis ou MongoDB em um ambiente), um bucket (bucket Railway em um ambiente) ou uma **fonte personalizada** (uma variável de qualquer serviço, como `JWT_SECRET`, com valor gerado pela ferramenta) de um projeto gerenciado.
- Novos **vínculos** configuráveis por fonte: cada vínculo aponta um campo do segredo (`password`, `access_key_id`, `secret_access_key`) para uma variável de ambiente de uma instância de serviço consumidora, em um de três modos:
  - `value` — a variável recebe exatamente o novo segredo;
  - `template` — a variável recebe um template com placeholders (ex.: `Host=kerdos-db.railway.internal;Password={{password}}`);
  - `replace` — o valor atual da variável é lido e as ocorrências do segredo antigo são trocadas pelo novo.
- **Rotação manual** com plano e confirmação: o sistema mostra o que será trocado, quais variáveis serão escritas e quais serviços serão redeployados; ao confirmar, reseta o segredo na origem, grava as variáveis vinculadas (sem disparar deploy automático por variável) e faz um único redeploy por serviço consumidor em execução.
- **Rotação periódica** opcional por fonte (a cada N dias), executada pelo agendador já existente, com pausa/retomada e sem recuperar execuções em série após indisponibilidade.
- **Reaplicação**: reaplica o segredo atual da origem aos vínculos (sem novo reset), para corrigir consumidores que falharam numa rotação anterior.
- **Histórico de rotações** por fonte e item (vínculo/serviço), com resultado e erro, **sem nunca persistir, logar ou devolver o valor do segredo**.
- Nova tela **Segredos** no frontend (pt-BR e inglês) para cadastrar fontes, vínculos e agenda, rotacionar, reaplicar e ver o histórico.
- A lista de mutations permitidas passa a incluir `databasePasswordReset`, `bucketCredentialsReset`, `variableUpsert` e `serviceInstanceRedeploy`; mutations que excluem variáveis continuam proibidas.

## Capabilities

### New Capabilities
- `secret-rotation`: fontes de segredo (bancos e buckets), vínculos com variáveis de serviços consumidores (modos `value`, `template`, `replace`), rotação manual com plano e confirmação, rotação periódica, reaplicação, histórico e tela de gestão.

### Modified Capabilities
- `railway-api-integration`: amplia a lista de operações permitidas com as mutations de reset de credenciais, escrita de variáveis e redeploy de instância, e as queries de leitura de variáveis, buckets, credenciais de bucket e progresso de rotação de banco em HA; reforça que valores de variáveis e segredos nunca vão para logs.
- `command-console`: a cobertura das funções da interface passa a incluir custos (`cost`) e segredos (`secret ...`).
- `user-management`: a matriz de permissões passa a incluir a gestão e execução de rotação de segredos no papel `admin`.

## Impact

- **Backend**: novos módulos `domain::secrets`, `application::secrets` (serviço de rotação, plano, reaplicação, execução periódica integrada ao `SchedulerService`), repositório SQLite e migration com tabelas de fontes, vínculos, rotações e itens; novas rotas `/api/secret-sources/...` e `/api/secret-rotations/...`; novos métodos no `RailwayGateway` e arquivos `.graphql`; atualização do teste `allowed_mutations.rs`.
- **Frontend**: nova feature `secrets` (lista de fontes, editor de vínculos, diálogo de plano/confirmação, histórico), entrada no menu e traduções pt-BR/en.
- **Operação**: rotacionar derruba conexões abertas com o segredo antigo; consumidores parados não são religados (recebem a variável e usam o novo valor no próximo start). O token Railway precisa de permissão de escrita no projeto.
- **Coordenação**: a change `add-project-costs-panel` ainda não arquivada altera os mesmos requisitos de `railway-api-integration` e `user-management`; os deltas desta change já incorporam o texto daquela e devem ser arquivados depois dela.
