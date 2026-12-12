## Context

Motivação e escopo em `proposal.md`; requisitos testáveis em `specs/`.

Estado atual do frontend (`frontend/`): React 19 + Vite 8 + TypeScript, react-router 7, react-query, react-i18next (catálogos `pt-BR`/`en` em `shared/i18n/locales`), CSS puro com tokens em oklch (`styles/tokens.css`), IBM Plex via `@fontsource`, ícones Phosphor, componentes em `shared/ui` (Button, Field, Table, Tabs, Dialog, Toast, Feedback, StatusBadge) e `shared/components` (Modal, CommandPalette, OperationFlow, StateChip, Icon, Brand, ThemeToggle, LanguageSwitcher). O tema é resolvido por `shared/lib/theme.ts` (`data-theme` + script inline no `index.html` + chave `rm:theme`). O celular tem tratamento próprio (`shared/lib/mobile.ts`, barra inferior, `mobile.css`; no celular não há console nem modo CLI). Telas grandes: Schedules (~714 linhas), Dashboard (~627), Secrets/SecretSource (~465/614), ProjectDetail (~567), Costs (~290).

Versões publicadas no npm (verificadas): `components` 3.0.x, `global-styles` 1.0.x, `design-tokens` 3.0.x, `collection-hooks` 1.0.x, `board-components` 3.0.x, `chart-components` 1.0.x. O peer de React do `components` é `>=16.8`, compatível com React 19. A compatibilidade com Vite 8, TypeScript 7 e Vitest 5/jsdom é validada na primeira tarefa (ver Riscos).

## Goals / Non-Goals

**Goals:**
- Todas as telas usam componentes Cloudscape sem CSS próprio de cor, fonte, raio ou espaçamento.
- Mesmos fluxos, rotas, papéis, i18n e dados de hoje; só a camada visual muda.
- Um único ponto para tema, densidade, i18n da biblioteca e notificações.

**Non-Goals:**
- Mudanças em backend/API ou em regras de negócio.
- Reproduzir marca AWS (logo, nome, ícones de serviços).
- Reescrever o engine do console (lexer, parse, complete, comandos) ou o cliente da API.
- Landing page (`landing/`).

## Decisions

### 1. Cloudscape como base, sem camada de abstração própria
Usar os componentes diretamente nas telas. `shared/ui` deixa de existir como biblioteca genérica; ficam wrappers finos só onde há lógica de domínio (ver decisão 8).
- Alternativa: recriar o visual em CSS próprio → mais barato de começar, nunca fica idêntico e custa manutenção. Alternativa: wrapper de todos os componentes → camada sem valor que esconde as props documentadas.

### 2. Troca única, em fases de trabalho
Uma branch, uma change. As fases de `tasks.md` ordenam o trabalho, mas o app só é entregue com todas as telas migradas e o CSS antigo removido. Durante o trabalho o app pode ficar parcialmente quebrado na branch; cada fase termina com typecheck e testes verdes das áreas já migradas.
- Alternativa: migração incremental com estilos coexistindo → o global-styles do Cloudscape e o `base.css` atual disputam reset, fonte e `body`; a mistura visual contradiz o objetivo.

### 3. Entrypoint e provedores
`main.tsx` importa `@cloudscape-design/global-styles/index.css`, remove `@fontsource` e `styles/index.css`. Árvore: `QueryClientProvider` → `BrowserRouter` → `NotificationsProvider` (substitui `ToastProvider`) → `I18nProvider` do Cloudscape (messages) → `App`. A fonte vem do próprio global-styles (sem arquivos de fonte no repositório).

### 4. Tema e densidade
`shared/lib/theme.ts` mantém a preferência (`system|light|dark`, chave `rm:theme`) e passa a chamar `applyMode(Mode.Light|Dark)` do `global-styles`; a densidade segue o mesmo modelo (chave `rm:density`, `applyDensity`). O script inline do `index.html` continua aplicando antes da primeira pintura, agora adicionando as classes `awsui-dark-mode` e `awsui-compact-mode` ao `body`/`html` conforme documentado pela biblioteca. `data-theme` é mantido apenas se algum teste ou seletor ainda depender dele; caso contrário é removido.

### 5. i18n
- Catálogos `pt-BR`/`en` continuam a fonte de verdade. Um hook `useCloudscapeStrings()` monta, a partir do catálogo, os objetos `i18nStrings` exigidos por cada componente (Table/Pagination/PropertyFilter/TextFilter/CollectionPreferences/DateRangePicker/Flashbar/AppLayout/TopNavigation/SideNavigation/Board…), com chaves novas num namespace `cs.*` presente nos dois idiomas (a verificação de paridade de chaves existente continua valendo).
- `I18nProvider` do Cloudscape recebe os pacotes de mensagens do próprio Cloudscape (`@cloudscape-design/components/i18n/messages/all.pt-BR` e `all.en`) conforme o idioma ativo, cobrindo textos internos que não passam por `i18nStrings`.
- A regra "sem texto fixo em JSX" e `literals.test.ts` continuam; props de texto dos componentes (`header`, `description`, `placeholder`, `ariaLabel`…) usam `t(...)`.

### 6. Shell
`app/layout/Layout.tsx` é reescrito com `AppLayout` (`navigation`, `notifications`, `breadcrumbs`, `tools`, `splitPanel`, `content`, `contentType`), `SideNavigation` (itens do array `NAV` atual agrupados em `section`/`expandable-link-group`, filtrados por papel mínimo como hoje), `TopNavigation` (identity = marca do projeto; `search` = busca da paleta de comandos; `utilities` = menu do usuário com `menu-dropdown` de papel/idioma/tema/densidade/sair) e `BreadcrumbGroup` alimentado por um hook `useBreadcrumbs()` baseado na rota. A `TopNavigation` fica num elemento `#top-nav` fora do `AppLayout` com `headerSelector="#top-nav"` e `disableBodyScroll`, padrão recomendado pelo Cloudscape para barra fixa.
- **Paleta de comandos (Ctrl+K):** a lógica de itens/filtragem de `CommandPalette` é preservada e exposta como sugestões do campo de busca da `TopNavigation` (`Input`/`Autosuggest`); o componente visual atual é removido.
- **Console (CLI) e mobile:** a regra "no celular só interface gráfica, sem console e sem modo CLI" é mantida (`useIsMobile` continua decidindo se o item Console e o modo CLI existem). Só a barra inferior/menu "Mais" e `mobile.css` saem, pois o `AppLayout` recolhe a navegação em gaveta sozinho.
- **Notificações:** `ToastProvider`/`useToast` viram `NotificationsProvider`/`useNotify` (mesma assinatura de chamada: `success`, `error`, mensagem já traduzida) e renderizam um `Flashbar` passado ao slot `notifications` do `AppLayout`. Sucesso some em ~5 s (`dismissible` + timeout); erro permanece. `useFeedbackMutation` continua e passa a chamar `useNotify`.

### 7. Padrões de tela (mapa tela → componentes)

| Tela | Componentes principais |
|---|---|
| Layout (shell) | `AppLayout`, `TopNavigation`, `SideNavigation`, `BreadcrumbGroup`, `Flashbar`, `HelpPanel`, `SplitPanel` |
| Overview | `Board`/`BoardItem` (ou `Grid` + `Container` se o Board não couber), `Header`, `Box variant="awsui-key-label"/"awsui-value-large"`, `ColumnLayout`, `Table` compacta de deploys/alertas |
| Projects (lista) | `Table` + `useCollection` (filtro, ordenação, paginação, seleção), `Header` com contador/ações, `PropertyFilter`/`TextFilter`, `Pagination`, `CollectionPreferences`, `StatusIndicator`, `ButtonDropdown` "Ações" |
| ProjectDetail | `Header` + `Tabs` (Visão geral, Serviços, Domínios, Variáveis, Deploys, Logs…), `Container`, `KeyValuePairs`/`ColumnLayout columns=3`, `Table` de serviços, `LogsPanel` embutido |
| Schedules | `Table` + `useCollection`, formulário em `Form`/`FormField`/`SpaceBetween`/`Select`/`Multiselect`/`TimeInput`/`Toggle`, `Modal` de confirmação |
| History | `Table` com filtros e `ExpandableSection`/`SplitPanel` para o detalhe de uma operação |
| Users | `Table` + `Modal`/`Form` de criação/edição + `Modal` destrutivo |
| Secrets / SecretSource / RotateAll | `Table`, `Form`, `Wizard` ou `Modal` para rotação em lote, valores mascarados com `Button` "mostrar" e `CopyToClipboard` |
| Logs / LogsPanel / LogViewer | `Container` + `Header`, filtros (`Select`, `Input`, `Toggle` ao vivo), `LiveRegion`, linhas em `Box` com fonte monoespaçada (exceção de CSS 1) |
| Costs | `Container`, `LineChart`/`BarChart` do `chart-components` (ou `@cloudscape-design/components` chart se o pacote novo não cobrir o caso), `DateRangePicker`, `Table` de detalhamento |
| Console | `Container` + área de terminal (exceção de CSS 2), `Input` de comando, autocompletar via engine existente |
| Settings | `Form` com `Container` por seção, `FormField`, `Tabs` se necessário |
| Login / ModeChooser | `ContentLayout`/`Box` centralizado, `Container` estreito, `Form`, `Button variant="primary"`, seletor de idioma |
| Estados | carregando: `Table loading`/`StatusIndicator type="loading"`/`Spinner`; vazio: `Box` com título, descrição e ação; erro: `Alert`/`StatusIndicator type="error"` com `Button` "Tentar novamente" |

### 8. Wrappers mantidos
- `StateChip`/`StateIcon`/`StatusBadge` → um único `ServiceStatus` que mapeia estado de serviço/deploy para `StatusIndicator` (tipo + texto traduzido), preservando "estado nunca só por cor".
- `OperationFlow` (plano → confirmação → progresso → resumo) permanece como componente de domínio, com visual reescrito sobre `Modal`, `Table`, `ProgressBar`, `Alert` e `StatusIndicator`; lógica e chamadas à API intactas.
- `ProjectDomains` e `Modal` próprio → reescritos sobre `Modal`/`Table`; o `Modal` próprio é removido.
- `Icon`/`Brand`/`ThemeToggle`/`LanguageSwitcher`: `Icon` passa a mapear nomes para ícones do Cloudscape (`<Icon name>`), com SVG próprio só onde não houver equivalente; `Brand` vira o `identity` da `TopNavigation`; `ThemeToggle` e `LanguageSwitcher` viram itens do menu do usuário.

### 9. Tabelas e coleções
Um hook `useTableCollection(items, opts)` fino sobre `useCollection` de `collection-hooks` padroniza `filtering`, `sorting`, `pagination` (tamanho de página 20 e preferências em `localStorage` por tela) e `selection`, e devolve as props prontas para `Table`, `TextFilter` e `Pagination`, evitando repetição nas ~7 listas.

### 10. Exceções de CSS (únicas permitidas)
1. **Linhas de log e saída do console**: fonte monoespaçada via token `awsui-font-family-monospace` aplicada por uma classe mínima (`white-space: pre-wrap`, `word-break`, altura máxima com rolagem). Cores vêm de tokens (`@cloudscape-design/design-tokens`) para estado.
2. **Área de terminal do console**: altura fixa/rolável e cursor de entrada; fundo e texto por tokens.
3. **Centralização de login**: preferir `Box`/`Grid`; CSS só se não for possível.
Cada exceção fica num arquivo `*.module.css` ao lado do componente, usa apenas tokens e é listada em `tasks.md` na limpeza final. Qualquer outra exceção requer justificativa neste documento.

### 11. Testes
- `src/test/utils.tsx` ganha um `renderWithProviders` que envolve `QueryClientProvider`, `MemoryRouter`, i18n e `NotificationsProvider`.
- Testes RTL consultam por papel/rótulo (`getByRole`, `getByLabelText`); componentes Cloudscape expõem papéis ARIA corretos, mas alguns (Select, Table com seleção, Tabs) exigem `within` e eventos específicos. Helpers do próprio Cloudscape (`@cloudscape-design/test-utils-core`/`components/test-utils/dom`) são avaliados como apoio quando consultas por papel ficarem verbosas.
- `contrast.test.ts` e os testes de `shared/ui/ui.test.tsx` que cobrem componentes removidos são apagados; a justificativa fica registrada na seção Documentação de `tasks.md`.
- Testes de engine/comandos do console, `format`, `i18n`, `catalogs` e `literals` permanecem inalterados (ajustando só o que depender de textos/estrutura de UI).

## Risks / Trade-offs

- [Compatibilidade com Vite 8 / TypeScript 7 / Vitest 5 + jsdom (CSS modules do Cloudscape, `matchMedia`, `ResizeObserver`)] → primeira tarefa instala as dependências e roda um teste de fumaça com `AppLayout`/`Table`; polyfills mínimos em `src/test/setup.ts` se necessários; se algum pacote for incompatível, registrar e ajustar versão antes de seguir.
- [Bundle maior] → imports por componente (`@cloudscape-design/components/table`) para tree-shaking, `React.lazy` por rota para telas pesadas (Costs com gráficos, Logs), medir antes/depois.
- [Acoplamento ao Cloudscape e a mudanças de major] → versões fixadas (`~`) e atualização deliberada; sem wrappers que escondam a API.
- [Reescrita extensa de testes] → `renderWithProviders` e helpers comuns; migrar teste a teste junto com cada tela; manter os testes de lógica pura intactos.
- [Componentes sem equivalente direto: terminal, visualizador de logs com stream ao vivo, fluxo de operação] → exceções de CSS delimitadas (decisão 10) e composição sobre `Container`/`Box`.
- [Fidelidade ao console é limitada ao que o Cloudscape oferece; o console real usa uma fonte própria (Amazon Ember) não distribuída] → aceitar a tipografia do Cloudscape como "mesmo sistema de design".
- [Mudança grande numa única change] → fases com verificação ao fim de cada uma; revisão de cada tela contra o mapa da decisão 7.
- [Perda de comportamento no celular (sem console/CLI)] → manter `useIsMobile` e teste de papel/mobile existentes.

## Migration Plan

1. Branch dedicada; instalar dependências Cloudscape e validar com teste de fumaça (Fase 1).
2. Reescrever shell, tema, densidade, i18n e notificações; remover `base.css`/`tokens.css`/fontes (Fases 1–2).
3. Migrar telas por tipo (lista → detalhe/formulário → dashboard/custos/logs/console) mantendo testes verdes por tela (Fases 3–5).
4. Remover CSS e dependências antigas (`@fontsource/*`, `@phosphor-icons/react`), `contrast.test.ts`, componentes obsoletos; rodar `typecheck`, `lint`, `test`, `build` (Fase 6).
5. Atualizar `docs/`/README com as mudanças de UI e a dependência.
Rollback: a troca é toda de frontend e vive numa branch; reverter o merge restaura a interface anterior, sem migração de dados nem mudança de API. Preferências de usuário em `localStorage` (`rm:theme`, idioma) mantêm as mesmas chaves; `rm:density` é nova e ignorada pela versão antiga.

## Decisões tomadas na implementação

- **Overview**: `Container`/`ColumnLayout`/`Table` em vez de `Board`; o pacote `board-components` não foi adotado.
- **Costs**: `PieChart` do pacote `components` (SVG, funciona em jsdom) em vez do `chart-components`; o pacote não foi adotado. O `DateRangePicker` não entrou porque a API de custos só devolve o ciclo de cobrança atual, sem parâmetro de período.
- **Loading**: telas pesadas (Costs, Logs, Secrets, Schedules, History, Users, Settings, ProjectDetail, Console) usam `React.lazy` por rota.
- **Busca do cabeçalho**: o `TopNavigation` centraliza a busca (distribuição `space-between`); uma regra escopada em `#top-nav` (no `Layout.tsx`) a mantém ao lado da marca.
- **Exceções de CSS**: sem arquivos `.css`; os estilos de logs e do terminal do console são objetos TypeScript com tokens (`logStyles.ts`, `consoleStyles.ts`).

## Open Questions

- `Board` (board-components) vs. `Grid` + `Container` na Overview: decidir ao implementar, conforme a necessidade de reorganização de widgets pelo usuário; não altera specs nem tarefas.
- Persistir densidade e preferências de tabela por usuário no backend (hoje só `localStorage`): fora de escopo desta change.
