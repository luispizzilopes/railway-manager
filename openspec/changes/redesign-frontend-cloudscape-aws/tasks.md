## 1. Dependências, tema, i18n e notificações

- [x] 1.1 Instalar `@cloudscape-design/components`, `global-styles`, `design-tokens`, `collection-hooks`, `board-components` e `chart-components` com versões fixadas (`~`); verificar `npm install` sem erro e `npm run typecheck` verde
- [x] 1.2 Adicionar teste de fumaça que renderiza `AppLayout`, `Table` e `Flashbar` no Vitest/jsdom; ajustar `src/test/setup.ts` (polyfills de `matchMedia`/`ResizeObserver`, se preciso) até o teste passar
- [x] 1.3 Importar `@cloudscape-design/global-styles/index.css` em `main.tsx`, remover imports de `@fontsource/*` e de `@/styles/index.css`; verificar que o app abre com a tipografia do Cloudscape (`npm run dev`)
- [x] 1.4 Reescrever `shared/lib/theme.ts` para aplicar `applyMode` (claro/escuro/sistema, chave `rm:theme`) e criar `shared/lib/density.ts` com `applyDensity` (chave `rm:density`); atualizar o script inline do `index.html` para aplicar modo e densidade antes da primeira pintura; verificar com `theme.test.ts` atualizado (preferência do sistema, escolha persistente, densidade persistente)
- [x] 1.5 Criar `useCloudscapeStrings()` e o namespace `cs.*` nos catálogos `pt-BR` e `en` com os textos de `i18nStrings` dos componentes usados; configurar o `I18nProvider` do Cloudscape por idioma ativo; verificar que `catalogs.test.ts` (paridade de chaves) passa e que um teste mostra a paginação em português e em inglês após trocar o idioma
- [x] 1.6 Substituir `ToastProvider`/`useToast` por `NotificationsProvider`/`useNotify` renderizando `Flashbar` (sucesso some sozinho, erro permanece dispensável); atualizar `useFeedbackMutation`; verificar com testes de notificação de sucesso e de erro
- [x] 1.7 Criar `useTableCollection` sobre `useCollection` (filtro, ordenação, paginação de 20, seleção, preferências por tela em `localStorage`); verificar com teste unitário de filtro, ordenação e paginação

## 2. Shell e componentes compartilhados

- [x] 2.1 Reescrever `app/layout/Layout.tsx` com `AppLayout`, `SideNavigation` (seções Operação/Acompanhamento/Administração filtradas por papel mínimo), `TopNavigation` fixa e slot de notificações; remover `layout.css` e `mobile.css`; verificar com `Layout.test.tsx` e `roles.test.tsx` atualizados (item ativo, Segredos oculto sem papel admin, recolher navegação)
- [x] 2.2 Implementar o menu do usuário na `TopNavigation` (papel, idioma, tema, densidade, sair) e mover `ThemeToggle`/`LanguageSwitcher` para ele; verificar com teste que troca idioma, tema e densidade pelo menu e que as escolhas persistem
- [x] 2.3 Integrar a lógica da `CommandPalette` à busca da `TopNavigation` (sugestões, Ctrl+K foca a busca, seleção navega) e remover o componente visual antigo; verificar com teste de Ctrl+K e navegação por sugestão
- [x] 2.4 Criar `useBreadcrumbs()` e exibir `BreadcrumbGroup` em todas as telas autenticadas; verificar com teste do detalhe de projeto (Projetos › nome, link volta à lista)
- [x] 2.5 Manter a regra de celular (`useIsMobile`: sem console e sem modo CLI) e remover a barra inferior/menu "Mais"; verificar com teste em largura estreita (navegação em gaveta, item Console ausente) e sem rolagem horizontal na checagem manual a 360 px
- [x] 2.6 Criar `ServiceStatus` (mapeia estado de serviço/deploy para `StatusIndicator` com texto traduzido) substituindo `StateChip`/`StateIcon`/`StatusBadge`; verificar com teste de que cada estado mostra texto e tipo de ícone distintos
- [x] 2.7 Reescrever `Icon` sobre os ícones do Cloudscape (SVG próprio só onde não houver) e `Brand` como `identity` da barra superior sem marca AWS; remover `@phosphor-icons/react` do código; verificar com `grep` sem imports restantes
- [x] 2.8 Reescrever `OperationFlow` e `ProjectDomains` sobre `Modal`, `Table`, `ProgressBar`, `Alert` e `StatusIndicator`, mantendo lógica e chamadas à API; verificar com os testes existentes do fluxo (plano, confirmação, progresso, resumo) adaptados
- [x] 2.9 Criar `renderWithProviders` em `src/test/utils.tsx` (query client, roteador, i18n, notificações) e padrão de estados reutilizável (carregando, vazio com ação, erro com "Tentar novamente"); verificar com testes dos três estados

## 3. Telas de lista

- [x] 3.1 Migrar Projects (lista) para `Table` + filtro + paginação + preferências + `ServiceStatus` + menu "Ações", com um único botão primário; verificar com teste de filtro, contador filtrado, ações habilitadas por seleção e lista vazia com ação de importar
- [x] 3.2 Migrar History para `Table` com filtros e detalhe da operação em painel/seção expansível; verificar com `History.test.tsx` adaptado (filtro, ordenação, detalhe)
- [x] 3.3 Migrar Users para `Table` + `Form` de criação/edição + `Modal` de exclusão; verificar com `Users.test.tsx` adaptado (criar, editar, excluir com confirmação, visível só para master)
- [x] 3.4 Migrar Schedules para `Table` + `Form`/`FormField` (seleções, horário, dias, ativação) + `Modal` de confirmação; verificar com `Schedules.test.tsx` adaptado (criar, editar, ativar/desativar, excluir com confirmação, validação de campo)
- [x] 3.5 Migrar Secrets, SecretSource e RotateAll para `Table` + `Form` + fluxo de rotação em lote (`Modal` ou `Wizard`), valores mascarados com "mostrar" e `CopyToClipboard`; verificar com `Secrets.test.tsx` adaptado (mascaramento, copiar, rotação em lote com confirmação, só admin)

## 4. Detalhe e formulários

- [x] 4.1 Migrar ProjectDetail para `Header` + `Tabs` + `Container` + `KeyValuePairs` em colunas + `Table` de serviços e ações de energia pelo `OperationFlow`; verificar com `ProjectDetail.test.tsx` adaptado (abas, atributos, ligar/desligar com plano e confirmação)
- [x] 4.2 Migrar Settings para `Form` em seções com `Container`/`FormField` e validação por campo; verificar com `Settings.test.tsx` adaptado (salvar com notificação de sucesso, campo inválido com erro e foco, botão em carregamento sem envio duplicado)
- [x] 4.3 Migrar Login e ModeChooser para página centrada com `Container` estreito, `Form`, botão primário único e seletor de idioma, sem barra lateral; verificar com testes de login (erro de credencial, idioma sem sessão) adaptados

## 5. Overview, Custos, Logs e Console

- [x] 5.1 Migrar Overview (Dashboard) para widgets em `Container`/`Board` com indicadores (`Box` key-label/value-large), problemas primeiro, busca e filtros, alertas de integração e ações rápidas; verificar com `Dashboard.test.tsx` adaptado (indicadores, ordem com problemas primeiro, filtro, alerta de integração)
- [x] 5.2 Migrar Costs para `Container` com gráficos (`chart-components`), `DateRangePicker` com textos localizados e `Table` de detalhamento, carregando com `React.lazy`; verificar com `Costs.test.tsx` adaptado (valores, divisão por recurso/serviço, erro do Railway com tentar novamente, textos nos dois idiomas)
- [x] 5.3 Migrar Logs, LogsPanel e LogViewer para `Container` + filtros + `Toggle` ao vivo + `LiveRegion` + linhas monoespaçadas (exceção de CSS 1 em `*.module.css` com tokens); verificar com `Logs.test.tsx`, `LogsPanel.test.tsx` e `LogViewer.test.tsx` adaptados (filtros, limite, ao vivo, estados vazio/erro)
- [x] 5.4 Migrar Console, CliApp, ConsolePage e `output.tsx` para `Container` + terminal monoespaçado (exceção de CSS 2) mantendo engine, lexer, parse, complete e comandos intactos; verificar com `Console.test.tsx` e os testes de `console/engine` e `console/commands` passando sem alteração de lógica
- [ ] 5.5 Revisar cada tela contra o mapa tela → componentes do `design.md` e contra os cenários dos specs `aws-console-layout` e `ui-design-system`; verificar com uma lista de conferência marcada no PR e checagem manual no navegador, nos temas claro e escuro, nas densidades confortável e compacta e a 360 px

## 6. Limpeza, testes e documentação

- [x] 6.1 Remover todo o CSS próprio (`styles/*.css`, `*.css` de features e de `shared/ui`, `layout.css`, `mobile.css`) exceto as exceções do design; verificar com `git ls-files 'frontend/src/**/*.css'` listando apenas os `*.module.css` justificados
- [x] 6.2 Remover `shared/ui` obsoleto (Button, Dialog, Field, Table, Tabs, Toast, Feedback, StatusBadge), `Modal` próprio, `StateChip` antigo, `CommandPalette` visual e `contrast.test.ts`; remover `@fontsource/*` e `@phosphor-icons/react` do `package.json`; verificar com `grep` sem imports órfãos e `npm run typecheck` verde
- [x] 6.3 Confirmar que nenhum estilo inline de cor, fonte, raio ou espaçamento restou nas telas e que não há texto fixo em JSX; verificar com `literals.test.ts` e busca por `style=` nos componentes
- [x] 6.4 Rodar `npm run typecheck`, `npm run lint`, `npm test` e `npm run build` e registrar o tamanho do bundle antes/depois; verificar com os quatro comandos verdes e ajustar `React.lazy` por rota se o bundle inicial crescer de forma desproporcional
- [x] 6.5 Atualizar `README.md`/`docs/` (dependência Cloudscape, tema e densidade, remoção do teste de contraste e a justificativa, exceções de CSS) e a spec principal via archive; verificar com a documentação revisada e `openspec validate redesign-frontend-cloudscape-aws --strict` sem erros
