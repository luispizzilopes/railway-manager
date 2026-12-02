## MODIFIED Requirements

### Requirement: Matriz de permissões por papel
O sistema SHALL aplicar no backend, em toda rota protegida, as permissões abaixo; cada papel inclui as permissões do anterior, e o master tem todas:
- `viewer`: somente consultas (dashboard, projetos, serviços, agendas, histórico, logs e custos).
- `operator`: além de `viewer`, planejar e executar operações de ligar/desligar, atualizar o dashboard, forçar a atualização dos custos, sincronizar projetos, pausar e retomar agendas, criar e cancelar ações agendadas pontuais.
- `admin`: além de `operator`, criar, editar e remover projetos, instâncias, serviços e agendas, gerenciar o token da Railway, e consultar, configurar e executar a rotação de segredos (fontes, vínculos, agenda de rotação, plano, rotação, reaplicação e histórico de rotações).
- master: além de `admin`, gerenciar usuários.

Quando o papel não basta, o sistema MUST responder `403` sem executar a ação.

#### Scenario: Viewer tenta desligar serviço
- **WHEN** um `viewer` chama `POST /api/operations`
- **THEN** o sistema responde `403` e nenhuma operação é criada

#### Scenario: Operator tenta alterar token
- **WHEN** um `operator` tenta cadastrar ou trocar o token da Railway
- **THEN** o sistema responde `403`

#### Scenario: Admin gerencia projetos
- **WHEN** um `admin` cria um projeto
- **THEN** o sistema aceita a requisição

#### Scenario: Viewer consulta custos
- **WHEN** um `viewer` chama `GET /api/costs`
- **THEN** o sistema responde com os custos, servidos do cache quando disponível

#### Scenario: Viewer força atualização de custos
- **WHEN** um `viewer` chama `POST /api/costs/refresh`
- **THEN** o sistema responde `403` e nenhuma chamada ao Railway é feita

#### Scenario: Operator tenta rotacionar segredo
- **WHEN** um `operator` chama qualquer rota de fontes de segredo ou de rotação, inclusive consultas
- **THEN** o sistema responde `403` e nenhuma chamada ao Railway é feita

#### Scenario: Admin rotaciona segredo
- **WHEN** um `admin` confirma o plano de rotação de uma fonte
- **THEN** o sistema aceita a requisição e inicia a rotação
