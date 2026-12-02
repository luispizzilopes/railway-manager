## MODIFIED Requirements

### Requirement: Cobertura das funções da interface
O console SHALL oferecer comandos para todas as ações disponíveis na interface gráfica: encerrar a sessão (`logout`); ver, cadastrar ou substituir e remover a credencial (`credential show|set|rm`); ver a visão geral e os estados com indicadores e alertas (`status`) e atualizar os estados (`refresh`); descobrir, importar, cadastrar, ver, editar, sincronizar e remover projetos (`project discover|import|add|show|edit|sync|rm`, e `project list`); listar, descobrir, importar, associar e remover instâncias e remover serviços (`instance list|discover|import|add|rm`, `service rm`); ligar e desligar (`start`, `stop`); ver operações recentes e acompanhar uma operação (`ops`, `op <id>`); consultar o histórico com todos os filtros da tela (`history`); listar, ver, criar, editar, pausar, retomar e excluir agendas e ver suas execuções (`schedule list|show|create|edit|pause|resume|rm|runs`); ver os custos do ciclo, por projeto e por serviço, e forçar a releitura (`cost [projeto] [--refresh]`); e listar, ver, cadastrar, editar e remover fontes de segredo, vincular e desvincular variáveis, rotacionar uma fonte ou todas as de um projeto, reaplicar, configurar a rotação automática e ver o histórico (`secret list|show|add|edit|rm|bind|unbind|rotate|reapply|schedule|history`), sem nunca receber ou exibir valores de segredo. Ações destrutivas (remover projeto, instância, serviço, agenda, credencial, fonte de segredo ou vínculo, e rotacionar ou reaplicar segredos) MUST pedir confirmação, dispensável com `-y`. O comando `open <página|projeto>` SHALL navegar para a tela correspondente da interface.

#### Scenario: Importar todos os projetos descobertos
- **WHEN** o administrador executa `project import --all`
- **THEN** todos os projetos acessíveis ainda não gerenciados são importados e o console mostra importados, já gerenciados e falhas

#### Scenario: Criar agenda recorrente
- **WHEN** o administrador executa `schedule create loja --name Comercial --days seg-sex --window 07:00-12:00 --window 13:00-18:00`
- **THEN** a agenda é criada com o fuso padrão e o console mostra as próximas 5 execuções e os avisos retornados

#### Scenario: Remoção pede confirmação
- **WHEN** o administrador executa `project rm blog` sem `-y`
- **THEN** o console mostra o que será removido (instâncias e agendas) e só remove após a resposta `s`

#### Scenario: Rotacionar todas as fontes de um projeto pelo console
- **WHEN** o administrador executa `secret rotate --project kerdos`
- **THEN** o console mostra o plano de cada fonte, pede uma confirmação para o conjunto e acompanha cada rotação até o fim

#### Scenario: Custos de um projeto pelo console
- **WHEN** o usuário executa `cost loja`
- **THEN** o console mostra o período do ciclo e o custo acumulado de cada serviço do projeto
