## MODIFIED Requirements

### Requirement: Identidade visual sóbria
A interface SHALL adotar a identidade visual do console da AWS (Cloudscape Design System) sem personalização de cor, fonte, raio, sombra ou espaçamento: fundo de página cinza claro, conteúdo em contêineres brancos com borda fina, azul como única cor de ação, foco e link, e cor semântica reservada exclusivamente para indicar estado (sucesso, atenção, falha, informação, pendente). A interface MUST NOT usar emoji, gradientes, brilhos, sombras customizadas, animações pulsantes contínuas nem rótulos em caixa-alta com espaçamento ampliado.

#### Scenario: Cor só significa estado
- **WHEN** uma tela exibe elementos de ação e elementos de estado
- **THEN** ações e links usam o azul ou neutros, e verde, âmbar e vermelho aparecem apenas em indicadores de estado e alertas

#### Scenario: Sem decoração animada
- **WHEN** a interface está em repouso
- **THEN** nenhum elemento anima continuamente; animações existem apenas nas transições próprias dos componentes

#### Scenario: Sem estilo próprio
- **WHEN** uma tela é construída
- **THEN** cores, tipografia, raios e espaçamentos vêm do sistema de design, e qualquer estilo adicional é uma exceção documentada

### Requirement: Fonte monoespaçada apenas para dados
A interface SHALL usar a fonte proporcional do sistema de design para texto de interface e fonte monoespaçada somente para dados técnicos (identificadores, saída do console e linhas de log).

#### Scenario: Saída do console
- **WHEN** o console exibe a saída de um comando
- **THEN** o texto usa fonte monoespaçada dentro de um contêiner

#### Scenario: Texto de interface
- **WHEN** uma tela exibe rótulos, títulos e botões
- **THEN** usam a fonte proporcional do sistema de design

#### Scenario: Números alinhados
- **WHEN** uma tabela exibe colunas numéricas
- **THEN** os valores usam algarismos tabulares alinhados à direita

### Requirement: Temas claro e escuro
A interface SHALL oferecer tema claro e escuro, seguir a preferência do sistema por padrão e permitir ao administrador escolher manualmente, lembrando a escolha entre sessões. O contraste dos componentes MUST ser o garantido pelo sistema de design, e a interface MUST NOT sobrescrever as cores dele.

#### Scenario: Preferência do sistema
- **WHEN** o administrador abre a aplicação sem escolha manual e o sistema operacional está em modo claro
- **THEN** a interface é exibida no tema claro

#### Scenario: Escolha manual persistente
- **WHEN** o administrador escolhe o tema escuro e recarrega a página
- **THEN** o tema escuro continua aplicado, sem piscar o tema errado durante o carregamento

### Requirement: Componentes base compartilhados
Todas as telas SHALL ser compostas a partir dos componentes do sistema de design (botão, campo, seleção, tabela, indicador de estado, abas, modal, alerta, estado vazio e carregamento), com variantes e estados (padrão, foco, desabilitado, carregando, erro) definidos por ele. Componentes próprios MUST existir apenas como camadas finas sobre eles, quando houver lógica de domínio.

#### Scenario: Consistência entre telas
- **WHEN** duas telas diferentes exibem uma ação primária ou um indicador de estado
- **THEN** ambas usam o mesmo componente, com a mesma aparência e o mesmo comportamento

### Requirement: Feedback imediato de ações
A interface SHALL confirmar o resultado de ações do administrador com notificação não bloqueante na faixa de notificações (sucesso ou erro) e MUST manter o botão acionado em estado de carregamento enquanto a ação está em andamento, impedindo envio duplicado.

#### Scenario: Ação concluída
- **WHEN** o administrador salva uma configuração com sucesso
- **THEN** uma notificação de sucesso aparece e some sozinha, sem exigir clique

#### Scenario: Envio duplicado
- **WHEN** o administrador aciona um botão cuja ação está em andamento
- **THEN** o botão mostra carregamento e não dispara uma segunda execução

### Requirement: Navegação por teclado
Todas as funções SHALL ser operáveis por teclado, com indicador de foco sempre visível, ordem de tabulação lógica, modais que prendem e devolvem o foco e fechamento por Esc. A interface SHALL oferecer uma paleta de comandos aberta por Ctrl+K, integrada ao campo de busca da barra superior, para navegar entre telas e acionar o console.

#### Scenario: Paleta de comandos
- **WHEN** o administrador pressiona Ctrl+K em qualquer tela
- **THEN** o foco vai para a busca da barra superior e as sugestões permitem ir a uma tela digitando parte do nome

#### Scenario: Diálogo e foco
- **WHEN** um modal é aberto e depois fechado com Esc
- **THEN** o foco retorna ao elemento que o abriu

### Requirement: Responsividade e movimento reduzido
A interface SHALL ser utilizável de 360 px a telas largas, sem rolagem horizontal da página, usando o comportamento responsivo do sistema de design (navegação em gaveta, tabelas com rolagem própria), e SHALL respeitar a preferência de movimento reduzido.

#### Scenario: Celular
- **WHEN** a aplicação é aberta com 360 px de largura
- **THEN** a navegação, as tabelas e os formulários permanecem utilizáveis sem rolagem horizontal da página

#### Scenario: Movimento reduzido
- **WHEN** o sistema operacional indica preferência por movimento reduzido
- **THEN** transições e animações não essenciais são desativadas
