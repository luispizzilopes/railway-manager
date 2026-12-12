## Why

O frontend atual usa um sistema visual próprio (CSS puro, IBM Plex, ícones Phosphor, componentes em `shared/ui`) que não atende à expectativa do administrador: a interface não passa a familiaridade e a densidade de um console de infraestrutura. O Cloudscape Design System, código aberto (Apache 2.0) e base do console da AWS, entrega o mesmo padrão de layout, tipografia, cores, componentes e comportamento pronto, com acessibilidade, tema escuro e densidade compacta. Adotá-lo em vez de recriá-lo é o caminho mais curto e mais fiel para que quem conhece o console da AWS reconheça a interface em qualquer tela.

## What Changes

- **BREAKING**: todo o frontend (`frontend/`) é reconstruído sobre o Cloudscape (`@cloudscape-design/components`, `global-styles`, `design-tokens`, `collection-hooks`, `board-components` e biblioteca de gráficos), numa única change, sem período híbrido.
- **BREAKING**: remoção de todo o CSS próprio (`styles/tokens.css`, `base.css`, `index.css`, `*.css` de features e de `shared/ui`, `layout.css`, `mobile.css`), das fontes IBM Plex (`@fontsource/*`) e dos ícones Phosphor.
- **BREAKING**: remoção dos componentes de `shared/ui` que o Cloudscape cobre (Button, Dialog, Field, StatusBadge, Table, Tabs, Toast, Feedback); permanecem apenas wrappers finos com lógica de domínio (ex.: indicador de estado de serviço/deploy).
- Novo shell: `TopNavigation` fixa com busca/paleta de comandos, menu do usuário (papel, idioma, tema, densidade, sair); `AppLayout` com `SideNavigation` (Operação / Acompanhamento / Administração, respeitando papel mínimo), `BreadcrumbGroup`, `Flashbar` global (substitui Toast), `HelpPanel` e `SplitPanel` onde fizer sentido.
- Cada tela passa a seguir o padrão correspondente do console AWS: lista (Table + Header + filtros + paginação + preferências), detalhe (Header + Tabs + Container + KeyValuePairs), formulários (Form + FormField), dashboard (Board/Container), gráficos de custos, visualizador de logs e terminal do console em Container.
- Padronização de estados (carregando, vazio, erro), de textos no tom do console (botões em verbo, um único botão primário por página, destrutivos fora do primário) e de confirmações destrutivas em Modal.
- Tema claro/escuro e densidade confortável/compacta via `applyMode`/`applyDensity`; mobile pelo comportamento responsivo nativo do `AppLayout` (a barra inferior e o menu "Mais" são removidos).
- i18n: `i18nStrings` dos componentes Cloudscape alimentadas pelo catálogo pt-BR/en e provider de i18n do Cloudscape.
- Testes de UI (RTL) reescritos para os novos componentes; `contrast.test.ts` removido (contraste passa a ser responsabilidade do Cloudscape).
- Sem mudanças em backend, API, rotas, regras de papel, engine do console, react-query e fixtures de teste.

## Capabilities

### New Capabilities
- `aws-console-layout`: shell da aplicação no padrão do console AWS (barra superior, navegação lateral por seções e papel, breadcrumbs, notificações em Flashbar, painéis de ajuda e detalhe, tema, densidade e responsividade nativa) e padrões de página por tipo de tela (lista, detalhe, formulário, dashboard, login).

### Modified Capabilities
- `ui-design-system`: identidade visual passa a ser a do Cloudscape (fidelidade ao console AWS), com componentes base, estados, feedback, confirmações, teclado, responsividade e tema definidos pelo Cloudscape em vez de CSS e componentes próprios; muda a regra de fonte monoespaçada, de contraste e de avisos temporários.
- `internationalization`: componentes Cloudscape recebem seus textos acessíveis (`i18nStrings`) e formatação a partir do catálogo e do idioma ativos; nenhum texto em inglês fixo vindo da biblioteca.

## Impact

- Código: todo `frontend/src` (app, features, shared, styles, testes); `package.json` (novas dependências Cloudscape; remoção de `@fontsource/*` e `@phosphor-icons/react`); `index.html`, `main.tsx`, `App.tsx`, `Layout.tsx`.
- Dependências: Cloudscape (verificar versões e compatibilidade com React 19 no design).
- Riscos: bundle maior, acoplamento ao Cloudscape, reescrita extensa dos testes, componentes sem equivalente direto (terminal do console, visualizador de logs, fluxo de operação) exigindo exceções pontuais de CSS justificadas.
- Fora de escopo: backend, API, logo/nome/ícones de serviços da AWS (a barra superior usa a marca do projeto), landing page (`landing/`).
