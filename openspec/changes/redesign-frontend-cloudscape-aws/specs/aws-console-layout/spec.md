## Purpose

Define o shell da aplicação e os padrões de página no estilo do console da AWS, para que o administrador reconheça a estrutura (barra superior, navegação lateral, breadcrumbs, notificações, tabelas, detalhes e formulários) em todas as telas.

## ADDED Requirements

### Requirement: Barra superior global
A interface SHALL exibir, em todas as telas autenticadas, uma barra superior fixa com a marca do projeto à esquerda, campo de busca/paleta de comandos ao centro e, à direita, o menu do usuário com o papel, o seletor de idioma, o tema (claro/escuro), a densidade e a ação de sair. A interface MUST NOT usar logo, nome ou ícones de serviços da AWS.

#### Scenario: Menu do usuário
- **WHEN** o administrador abre o menu do usuário na barra superior
- **THEN** vê seu papel e as opções de idioma, tema, densidade e sair

#### Scenario: Barra sempre visível
- **WHEN** o administrador rola uma página longa
- **THEN** a barra superior permanece visível

### Requirement: Navegação lateral por seções
A interface SHALL oferecer navegação lateral com as seções recolhíveis Operação, Acompanhamento e Administração, marcando o item da tela atual. Itens com papel mínimo MUST aparecer somente para quem possui o papel exigido.

#### Scenario: Item ativo
- **WHEN** o administrador está em Projetos
- **THEN** o item Projetos aparece destacado como atual na navegação lateral

#### Scenario: Papel insuficiente
- **WHEN** um usuário sem papel de admin abre a aplicação
- **THEN** o item Segredos não aparece na navegação

#### Scenario: Recolher a navegação
- **WHEN** o administrador recolhe a navegação lateral
- **THEN** a área de conteúdo ocupa a largura liberada

### Requirement: Breadcrumbs em todas as telas
Toda tela autenticada SHALL exibir uma trilha de navegação (breadcrumbs) acima do cabeçalho da página, com o caminho até a tela atual e links para os níveis anteriores.

#### Scenario: Tela de detalhe
- **WHEN** o administrador abre o detalhe de um projeto
- **THEN** a trilha mostra Projetos › nome do projeto, e Projetos leva à listagem

### Requirement: Notificações globais
Avisos de resultado de ações SHALL ser exibidos em uma faixa de notificações no topo da área de conteúdo, com ícone de tipo, texto e botão de dispensar. Notificações de sucesso MUST ser dispensadas automaticamente; notificações de erro MUST permanecer até serem dispensadas.

#### Scenario: Sucesso
- **WHEN** o administrador conclui uma ação com sucesso
- **THEN** uma notificação de sucesso aparece no topo da área de conteúdo e some sozinha

#### Scenario: Erro
- **WHEN** uma ação falha
- **THEN** uma notificação de erro aparece e permanece até o administrador dispensá-la

### Requirement: Painéis laterais de ajuda e detalhe
Quando uma tela oferecer ajuda contextual, a interface SHALL exibi-la em um painel lateral direito abrível e recolhível. Telas de lista com seleção de linha MAY exibir os detalhes da linha selecionada em um painel inferior redimensionável.

#### Scenario: Abrir ajuda
- **WHEN** o administrador aciona o ícone de informação de uma seção
- **THEN** o painel de ajuda abre à direita com o conteúdo daquela seção

### Requirement: Tema e densidade
A interface SHALL oferecer tema claro e escuro e densidade confortável e compacta, seguindo a preferência do sistema para o tema por padrão, e MUST lembrar as escolhas do administrador entre sessões, sem exibir o tema errado durante o carregamento.

#### Scenario: Densidade compacta persistente
- **WHEN** o administrador escolhe a densidade compacta e recarrega a página
- **THEN** a interface reabre em densidade compacta

#### Scenario: Preferência do sistema
- **WHEN** o administrador abre a aplicação sem escolha manual e o sistema está em modo escuro
- **THEN** a interface abre no tema escuro

### Requirement: Responsividade nativa do layout
O layout SHALL se adaptar a telas pequenas (a partir de 360 px) recolhendo a navegação lateral em uma gaveta acionável por botão, sem rolagem horizontal da página. A interface MUST NOT manter uma barra de navegação inferior própria.

#### Scenario: Celular
- **WHEN** a aplicação é aberta com 360 px de largura
- **THEN** a navegação fica recolhida atrás de um botão, o conteúdo ocupa a largura toda e a página não rola na horizontal

### Requirement: Página de lista
Telas que listam recursos (projetos, agendas, histórico, usuários, segredos) SHALL apresentar uma tabela dentro de um contêiner com cabeçalho contendo título, contador de itens, descrição, ações e no máximo um botão primário; filtro por texto ou por propriedade; ordenação por coluna; paginação; preferências de colunas e densidade; e estado de cada linha com ícone e texto.

#### Scenario: Filtrar a lista
- **WHEN** o administrador digita parte do nome no filtro da lista de projetos
- **THEN** a tabela mostra apenas os itens correspondentes e o contador reflete o total filtrado

#### Scenario: Ações sobre seleção
- **WHEN** o administrador seleciona uma linha
- **THEN** o menu de ações do cabeçalho habilita as ações aplicáveis àquela linha

#### Scenario: Lista vazia
- **WHEN** a lista não tem itens
- **THEN** a tabela exibe título, texto explicativo e a ação para criar ou importar

### Requirement: Página de detalhe
Telas de detalhe SHALL apresentar cabeçalho com título, estado e ações, seguido de abas; o conteúdo de cada aba MUST ser organizado em contêineres, e os atributos do recurso em pares rótulo/valor em colunas, com o rótulo em cinza acima do valor.

#### Scenario: Atributos do projeto
- **WHEN** o administrador abre a aba Visão geral de um projeto
- **THEN** os atributos aparecem em pares rótulo/valor em colunas dentro de um contêiner

### Requirement: Formulários
Telas de criação e edição SHALL usar formulário com campos rotulados (com descrição e mensagem de erro por campo), ações Cancelar e Salvar no rodapé e validação que aponta o campo com problema. O botão de salvar MUST ficar em carregamento enquanto a ação está em andamento.

#### Scenario: Campo inválido
- **WHEN** o administrador envia o formulário com um campo obrigatório vazio
- **THEN** o campo exibe a mensagem de erro e o foco vai para ele

### Requirement: Hierarquia de ações
Cada página SHALL ter no máximo um botão primário. Ações destrutivas MUST ficar fora do botão primário (em menu de ações ou botão normal) e MUST abrir confirmação antes de executar.

#### Scenario: Exclusão
- **WHEN** o administrador aciona Excluir em um item
- **THEN** abre um diálogo de confirmação que descreve o que será afetado, e a exclusão só ocorre após confirmar

### Requirement: Tela de login
A tela de login e a de escolha de modo SHALL ser páginas centradas sobre fundo neutro, com um contêiner estreito, título, formulário e um único botão primário, sem barra lateral, e com o seletor de idioma disponível.

#### Scenario: Login
- **WHEN** um visitante sem sessão abre a aplicação
- **THEN** vê o contêiner de login centralizado com o seletor de idioma e sem navegação lateral
