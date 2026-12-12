# Sistema de design do frontend

A interface usa o **Cloudscape Design System** (Apache 2.0), o mesmo sistema do console da AWS: layout, tipografia, cores, densidade, componentes e acessibilidade vêm da biblioteca. O projeto **não** usa logo, nome nem ícones de serviços da AWS; a marca na barra superior é a do próprio Railway Manager (`src/shared/lib/brand.ts`).

## Pacotes

`@cloudscape-design/components`, `global-styles` (importado em `src/app/main.tsx`), `design-tokens`, `collection-hooks`, `board-components` e `chart-components`. As versões são fixadas com `~` no `package.json`; atualize de propósito.

## Estrutura

```
frontend/src/app/layout/Layout.tsx     shell: TopNavigation, SideNavigation, breadcrumbs, notificações, painel do console
frontend/src/app/layout/breadcrumbs.tsx   último item da trilha (telas de detalhe chamam useBreadcrumbTail)
frontend/src/features/<tela>/          telas, cada uma no padrão do console AWS
frontend/src/shared/components/        ServiceStatus, States, Modal, OperationFlow, RouterLink, ProjectDomains, LanguageSwitcher
frontend/src/shared/notifications/     NotificationsProvider / NotificationsBar (Flashbar) / useNotify
frontend/src/shared/hooks/             useTableCollection (filtro, ordenação, paginação e seleção), useFeedbackMutation
frontend/src/shared/i18n/CloudscapeI18n.tsx   textos internos do Cloudscape por idioma + useCloudscapeStrings
```

## Regras

- **Sem CSS próprio.** Cores, fontes, raios e espaçamentos vêm dos componentes (`SpaceBetween`, `Grid`, `ColumnLayout`, `Box`…) e dos tokens de `@cloudscape-design/design-tokens`. Não há arquivos `.css` no projeto. As únicas exceções, usando só tokens, estão em `features/logs/components/logStyles.ts` (linhas de log) e `features/console/components/consoleStyles.ts` (terminal do console), porque o Cloudscape não tem componente para isso.
- **Tema e densidade**: `applyMode` / `applyDensity` do `global-styles`. A escolha fica em `localStorage` (`rm:theme`, `rm:density`) e o script do `index.html` aplica as classes antes da primeira pintura. Lógica em `src/shared/lib/theme.ts` e `density.ts`. Ambos aparecem no menu do usuário da barra superior.
- **Contraste**: é responsabilidade do Cloudscape. O antigo `contrast.test.ts` (que lia `tokens.css`) foi removido junto com os tokens próprios; não há mais cores definidas no projeto para validar.
- **Estado nunca só por cor**: `ServiceStatus` e `StatusIndicator` combinam ícone, texto e cor.
- **Uma ação primária por página.** Ações destrutivas ficam no menu "Ações" ou em botão normal e sempre pedem confirmação (`ConfirmDialog`).
- **Listas** seguem o padrão do console: `Table` num contêiner com cabeçalho (contador e ações), `TextFilter`, `Pagination` e seleção (`useTableCollection`). **Detalhes** usam `Header` + `Tabs` + `KeyValuePairs`. **Formulários** usam `Form` + `FormField`.
- **Estados**: carregando, vazio e erro vêm de `shared/components/States` (`Skeleton`, `EmptyState`, `ErrorState`).
- **i18n**: textos dos catálogos `pt-BR`/`en`; os textos internos do Cloudscape vêm do `I18nProvider` (`CloudscapeI18n`) e os `i18nStrings` do namespace `cs`.
- **Notificações**: `useNotify()` (ou `useFeedbackMutation`) mostra sucesso (some sozinho) e erro (fica até ser dispensado) na faixa do topo.

## Atalhos

`Ctrl+K` leva o foco à busca da barra superior (telas, painel do console, modo CLI); `Ctrl+`` abre o painel do console. Na página do console e no modo CLI, `Ctrl+K` apenas leva o foco à linha de comando.

## Testes

`renderWithProviders` (`src/test/utils.tsx`) monta cliente de consultas, i18n do Cloudscape, notificações e roteador. Os componentes do Cloudscape não aceitam atributos em `<tr>`: os testes usam `rowOf(elemento)` e `chooseOption(rótulo, opção)` para tabelas e seletores. Em jsdom a barra superior recolhe seus itens, então os testes usam `hidden: true` ao buscar a busca e o menu do usuário.
