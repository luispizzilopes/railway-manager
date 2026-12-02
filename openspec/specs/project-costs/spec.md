# project-costs Specification

## Purpose
Exibe, dentro do Railway Manager, os custos do ciclo de cobrança atual dos projetos gerenciados, com dados lidos diretamente do Railway, no mesmo espírito da página de uso do painel do Railway.

## Requirements

### Requirement: Custos do ciclo de cobrança atual
O sistema SHALL exibir, para o ciclo de cobrança atual, o custo acumulado até o momento e o custo estimado ao fim do ciclo, no total e para cada projeto gerenciado. Os valores MUST ser obtidos do Railway no momento da leitura (ou do cache de curta duração) e MUST NOT ser persistidos no banco local. Os valores SHALL ser expressos em dólares americanos (USD), moeda de cobrança do Railway.

#### Scenario: Dois projetos com uso
- **WHEN** existem 2 projetos gerenciados, com custo acumulado de US$ 3,20 e US$ 1,80 e estimativas de US$ 6,00 e US$ 4,00
- **THEN** o painel mostra total acumulado de US$ 5,00, estimativa total de US$ 10,00 e cada projeto com seus próprios valores

#### Scenario: Projeto sem uso no ciclo
- **WHEN** o Railway não devolve uso para um projeto gerenciado
- **THEN** o projeto aparece com custo US$ 0,00, sem ser tratado como erro

#### Scenario: Nenhum projeto gerenciado
- **WHEN** não há projetos gerenciados
- **THEN** o painel exibe estado vazio orientando a cadastrar ou importar projetos

### Requirement: Cálculo do valor a partir do uso
O custo em USD SHALL ser calculado multiplicando cada quantidade de uso devolvida pelo Railway (CPU, memória, tráfego de saída, volume e backup) pelo preço unitário correspondente. Os preços unitários MUST ser configuráveis pelo ambiente de execução e SHALL ter como padrão os preços públicos do Railway. O painel MUST informar que os valores são calculados a partir do uso e podem diferir da fatura (créditos, descontos, plano e impostos não são considerados).

#### Scenario: Preço padrão de CPU
- **WHEN** um serviço consumiu 43.200 vCPU-minutos no ciclo e o preço de CPU é o padrão
- **THEN** o custo de CPU desse serviço corresponde a 43.200 × o preço por vCPU-minuto configurado

#### Scenario: Preço alterado por configuração
- **WHEN** o administrador do ambiente define um preço de memória diferente do padrão
- **THEN** os custos de memória passam a usar o novo preço sem alteração de código

### Requirement: Divisão por recurso e por serviço
Para cada projeto o painel SHALL mostrar a divisão do custo acumulado por recurso (CPU, memória, tráfego de saída, volume/backup) e SHALL permitir expandir o projeto para ver o custo acumulado de cada serviço. Serviços que não estão no inventário local MUST aparecer pelo identificador ou nome informado pelo Railway em vez de serem descartados, para que a soma por serviço feche com o total do projeto.

#### Scenario: Expandir projeto
- **WHEN** o usuário expande um projeto com 3 serviços que tiveram uso
- **THEN** são listados os 3 serviços com seu custo acumulado, ordenados do maior para o menor, e a soma corresponde ao total do projeto

#### Scenario: Serviço removido do Railway
- **WHEN** o Railway devolve uso de um serviço que já não existe no inventário
- **THEN** o serviço aparece identificado como não gerenciado, com seu custo, e é incluído no total

### Requirement: Período e frescor dos dados
O painel SHALL exibir o período do ciclo de cobrança (início e fim) quando o Railway o informar e SHALL exibir o horário da última leitura dos custos. Quando o período não puder ser obtido, o painel MUST continuar exibindo os custos sem as datas.

#### Scenario: Período disponível
- **WHEN** o Railway informa o ciclo de 1 a 30 de novembro
- **THEN** o painel mostra esse período formatado conforme o idioma ativo

#### Scenario: Período indisponível
- **WHEN** a consulta do período de cobrança falha por falta de permissão
- **THEN** os custos são exibidos normalmente e o período é omitido

### Requirement: Cache e atualização sob demanda
O sistema SHALL reutilizar a última leitura de custos por um intervalo configurável antes de consultar o Railway de novo, e SHALL permitir forçar uma nova leitura sob demanda. As consultas MUST respeitar o rate limit da integração.

#### Scenario: Leitura dentro do intervalo de cache
- **WHEN** o painel é aberto duas vezes dentro do intervalo de cache
- **THEN** a segunda abertura não gera novas chamadas ao Railway e mostra o mesmo horário de leitura

#### Scenario: Atualização forçada
- **WHEN** um usuário com permissão aciona "atualizar"
- **THEN** os custos são relidos do Railway e o horário da última leitura muda

### Requirement: Falhas do Railway no painel de custos
Quando a leitura de custos falhar, o painel SHALL informar a causa (integração não configurada, credencial inválida, rate limit ou Railway indisponível). Se existir leitura anterior em cache, o painel SHALL continuar exibindo-a com aviso de que está desatualizada. Uma falha na leitura de um único projeto MUST NOT impedir a exibição dos demais, e o projeto afetado MUST ser sinalizado como indisponível.

#### Scenario: Sem credencial
- **WHEN** nenhuma credencial do Railway está configurada
- **THEN** o painel orienta a cadastrar o token e não exibe valores

#### Scenario: Falha em um projeto
- **WHEN** a consulta de uso de um dos projetos falha por indisponibilidade
- **THEN** os outros projetos são exibidos normalmente, o projeto com falha é marcado como indisponível e o total indica que está incompleto

#### Scenario: Railway indisponível com cache
- **WHEN** uma atualização forçada falha e há leitura anterior
- **THEN** o painel continua exibindo a leitura anterior com aviso de desatualização e o horário dela

### Requirement: Textos e formatação localizados
Todos os textos do painel SHALL estar nos catálogos de idioma suportados, e valores monetários, quantidades e datas MUST ser formatados conforme o idioma ativo, mantendo a moeda USD.

#### Scenario: Idioma inglês
- **WHEN** o idioma ativo é inglês e o custo é 1234,5 dólares
- **THEN** o valor é exibido como `$1,234.50`

#### Scenario: Idioma português
- **WHEN** o idioma ativo é pt-BR e o custo é 1234,5 dólares
- **THEN** o valor é exibido como `US$ 1.234,50`
