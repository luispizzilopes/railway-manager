## ADDED Requirements

### Requirement: Textos dos componentes do sistema de design
Os textos acessíveis e de interação embutidos nos componentes do sistema de design (rótulos de paginação, filtros, preferências, fechar, ordenação, seleção, seletor de datas, notificações e similares) SHALL ser fornecidos a partir dos catálogos e exibidos no idioma ativo, e MUST mudar imediatamente quando o idioma é trocado. A interface MUST NOT exibir texto em inglês vindo da biblioteca quando o idioma ativo for `pt-BR`.

#### Scenario: Paginação em português
- **WHEN** a interface está em `pt-BR` e uma tabela exibe a paginação
- **THEN** os rótulos de página anterior, próxima e página atual aparecem em português

#### Scenario: Troca de idioma em componentes
- **WHEN** o usuário troca o idioma para inglês com uma tabela filtrável aberta
- **THEN** o campo de filtro, o contador de resultados e as preferências passam a ser exibidos em inglês sem recarregar a página

#### Scenario: Seletor de datas
- **WHEN** a interface está em inglês e o seletor de período de custos é aberto
- **THEN** meses, dias da semana e botões aparecem em inglês
