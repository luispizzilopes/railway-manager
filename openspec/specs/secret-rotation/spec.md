# secret-rotation Specification

## Purpose
Permite rotacionar senhas de bancos de dados (Postgres, MySQL, Redis, MongoDB), chaves de buckets hospedados no Railway e segredos guardados em variáveis de qualquer serviço (fontes personalizadas) e propagar o novo segredo, de forma configurável, para as variáveis de ambiente dos serviços consumidores, com redeploy controlado, agenda periódica e histórico auditável sem expor segredos.

## Requirements

### Requirement: Cadastro de fontes de segredo
O sistema SHALL permitir cadastrar, listar, editar e remover fontes de segredo. Cada fonte MUST pertencer a um projeto gerenciado e a um de seus ambientes, ter um nome de exibição e ser de um dos tipos:
- `database`: um serviço Railway de banco no ambiente, com motor `postgres`, `mysql`, `redis` ou `mongo`; o campo de segredo disponível é `password`.
- `bucket`: um bucket Railway no ambiente; os campos de segredo disponíveis são `access_key_id` e `secret_access_key`.
- `custom`: uma variável de qualquer serviço do ambiente (ex.: `JWT_SECRET` de uma API), com o tamanho (16 a 256) e o alfabeto (letras e dígitos, ou hexadecimal) do valor a gerar; o campo de segredo disponível é `secret`.

Ao cadastrar um banco, o sistema SHALL sugerir o motor a partir da imagem do serviço no Railway e MUST permitir que o administrador o confirme ou altere. O mesmo banco ou bucket no mesmo ambiente MUST NOT ser cadastrado como fonte mais de uma vez, nem a mesma variável do mesmo serviço como fonte `custom`; um serviço MAY ter várias variáveis cadastradas como fontes `custom`. Remover uma fonte MUST remover seus vínculos e agenda e MUST preservar o histórico de rotações já executadas.

#### Scenario: Cadastro de banco Postgres
- **WHEN** o administrador cadastra o serviço `Kerdos DB` do ambiente `production` do projeto `Kerdos` como fonte `database`
- **THEN** a fonte é criada com o motor sugerido `postgres` e passa a constar na listagem

#### Scenario: Cadastro de bucket
- **WHEN** o administrador cadastra o bucket `kerdos-files` do ambiente `production` como fonte
- **THEN** a fonte é criada do tipo `bucket` com os campos `access_key_id` e `secret_access_key`

#### Scenario: Cadastro de fonte personalizada
- **WHEN** o administrador cadastra a variável `JWT_SECRET` do serviço `Kerdos API` como fonte `custom` com 64 caracteres hexadecimais
- **THEN** a fonte é criada com o campo `secret` e o gerador informado

#### Scenario: Fonte duplicada
- **WHEN** o administrador tenta cadastrar novamente o mesmo serviço no mesmo ambiente
- **THEN** o sistema responde `409` e não cria a fonte

#### Scenario: Remoção de fonte
- **WHEN** o administrador remove uma fonte que já foi rotacionada
- **THEN** seus vínculos e agenda deixam de existir e as rotações anteriores continuam no histórico com os nomes da época

### Requirement: Vínculos com variáveis de consumidores
O sistema SHALL permitir cadastrar, editar e remover vínculos de uma fonte. Cada vínculo MUST indicar uma instância de serviço consumidora (serviço + ambiente de um projeto gerenciado), o nome da variável de ambiente de destino e um modo:
- `value`: a variável recebe exatamente o valor de um campo do segredo, escolhido no vínculo.
- `template`: a variável recebe um texto com placeholders `{{password}}`, `{{access_key_id}}`, `{{secret_access_key}}` e/ou `{{secret}}`, substituídos pelos valores do segredo; o template MUST conter ao menos um placeholder válido para o tipo da fonte e MUST NOT conter placeholders desconhecidos. Referências do Railway (`${{...}}`) SHALL ser gravadas sem alteração.
- `replace`: o valor atual da variável é lido do Railway e toda ocorrência do valor antigo de um campo do segredo, escolhido no vínculo, é trocada pelo novo valor.

Uma mesma variável de uma mesma instância MUST NOT ser destino de mais de um vínculo da mesma fonte. O nome da variável MUST seguir o formato aceito pelo Railway (letras, dígitos e `_`, sem começar por dígito).

#### Scenario: Vínculo por template
- **WHEN** o administrador vincula a fonte `Kerdos DB` à variável `ConnectionStrings__DefaultConnection` do `Kerdos API` com o template `Host=kerdos-db.railway.internal;Port=5432;Username=postgres;Password={{password}};Database=railway`
- **THEN** o vínculo é salvo e aparece na lista de vínculos da fonte

#### Scenario: Template sem placeholder
- **WHEN** o administrador salva um vínculo `template` sem nenhum placeholder
- **THEN** o sistema responde `400` e não grava o vínculo

#### Scenario: Placeholder incompatível com a fonte
- **WHEN** o template de um vínculo de uma fonte `database` contém `{{secret_access_key}}`
- **THEN** o sistema responde `400` indicando o placeholder inválido

#### Scenario: Vínculo duplicado
- **WHEN** o administrador cria um segundo vínculo da mesma fonte para a mesma variável da mesma instância
- **THEN** o sistema responde `409`

### Requirement: Plano e confirmação da rotação
Antes de rotacionar manualmente, o sistema SHALL gerar um plano com: a fonte e o tipo de segredo; cada vínculo com instância, variável e modo; quais instâncias serão redeployadas; quais instâncias estão paradas ou dormindo e por isso receberão a variável sem redeploy; e avisos (fonte sem vínculos, instância consumidora não encontrada, variável `replace` inexistente). A rotação manual MUST exigir a confirmação de um plano válido e não expirado, e um plano MUST ser usado no máximo uma vez.

#### Scenario: Plano com consumidor parado
- **WHEN** o administrador pede o plano de rotação do `Kerdos DB` e o `Kerdos Worker` vinculado está parado
- **THEN** o plano mostra que o `Kerdos Worker` receberá a variável mas não será redeployado

#### Scenario: Plano expirado
- **WHEN** o administrador confirma um plano já expirado ou já usado
- **THEN** o sistema responde `409` e nada é rotacionado

### Requirement: Execução da rotação
Ao executar uma rotação, o sistema SHALL, nesta ordem:
1. Registrar a rotação e seus itens antes de enviar qualquer mutation; se o registro falhar, nada é enviado ao Railway.
2. Ler, quando algum vínculo usa o modo `replace`, o valor antigo do segredo na origem e o valor atual das variáveis de destino.
3. Resetar o segredo na origem usando o mecanismo nativo do Railway (reset de senha do banco ou reset das chaves do bucket) e, quando o Railway informar que a rotação de um cluster ainda está em andamento, aguardar a conclusão antes de prosseguir. Em fontes `custom`, o novo valor MUST ser gerado com um gerador aleatório criptograficamente seguro, conforme o tamanho e o alfabeto da fonte, e gravado na variável de origem sem deploy automático; o serviço de origem SHALL entrar na etapa 5 como as instâncias consumidoras e aparecer no plano e no resultado como item próprio.
4. Gravar cada variável vinculada com o novo valor sem disparar deploy automático por variável.
5. Redeployar uma única vez cada instância consumidora que teve ao menos uma variável gravada com sucesso e que estava em execução; instâncias paradas, dormindo ou aguardando aprovação MUST NOT ser religadas.

Cada vínculo e cada redeploy SHALL ter resultado próprio (`succeeded`, `failed`, `skipped`) e o resultado agregado da rotação SHALL ser `succeeded`, `partially_failed` ou `failed`. A falha de um vínculo MUST NOT impedir os demais. Se o reset na origem falhar, nenhuma variável é gravada e a rotação termina como `failed`. Não há desfazer: depois do reset na origem, falhas nos consumidores MUST ficar visíveis como pendências para reaplicação.

#### Scenario: Rotação do Kerdos DB aplicada no Kerdos API
- **WHEN** o administrador confirma a rotação do `Kerdos DB` vinculado a `ConnectionStrings__DefaultConnection` do `Kerdos API` em execução
- **THEN** a senha do banco é trocada no Railway, a variável do `Kerdos API` passa a conter a nova senha e o `Kerdos API` é redeployado uma única vez

#### Scenario: Rotação de fonte personalizada
- **WHEN** o administrador rotaciona a fonte `JWT_SECRET` do `Kerdos API`, vinculada a `AUTH_JWT` do `Kerdos Worker` parado
- **THEN** um novo valor é gerado e gravado em `JWT_SECRET` e em `AUTH_JWT`, o `Kerdos API` é redeployado e o `Kerdos Worker` não

#### Scenario: Duas variáveis no mesmo serviço
- **WHEN** a fonte tem dois vínculos para variáveis diferentes do mesmo serviço consumidor
- **THEN** as duas variáveis são gravadas e o serviço é redeployado uma única vez

#### Scenario: Modo replace sem o segredo antigo
- **WHEN** o valor atual da variável de um vínculo `replace` não contém o segredo antigo
- **THEN** o item falha com a mensagem "segredo antigo não encontrado na variável", a variável não é alterada e os demais vínculos seguem

#### Scenario: Reset na origem falha
- **WHEN** o Railway recusa o reset da senha do banco
- **THEN** nenhuma variável é gravada, nenhum serviço é redeployado e a rotação termina como `failed` com o erro classificado

#### Scenario: Reset sem resposta conclusiva
- **WHEN** o reset na origem excede o timeout
- **THEN** o sistema não reenvia o reset, consulta o segredo atual da origem e só prossegue para os vínculos se constatar que o segredo mudou; caso contrário, a rotação termina como `failed` com resultado incerto

### Requirement: Reaplicação do segredo atual
O sistema SHALL permitir reaplicar o segredo atual de uma fonte aos seus vínculos sem novo reset na origem, com o mesmo plano, confirmação, gravação de variáveis, redeploy e histórico da rotação. Vínculos no modo `replace` MUST ser marcados como `skipped` na reaplicação, pois o valor antigo não é conhecido. Em fontes `custom`, a variável de origem MUST NOT ser regravada na reaplicação.

#### Scenario: Corrigir consumidor que falhou
- **WHEN** uma rotação terminou `partially_failed` porque a gravação no `Kerdos Worker` falhou e o administrador confirma a reaplicação
- **THEN** o segredo atual do `Kerdos DB` é gravado nas variáveis vinculadas e os consumidores em execução são redeployados, sem trocar a senha novamente

### Requirement: Rotação periódica
O sistema SHALL permitir configurar por fonte uma rotação automática a cada N dias (N inteiro entre 1 e 365), ativá-la, pausá-la e retomá-la, e mostrar a data da próxima execução. A execução automática SHALL seguir as mesmas regras da execução manual, sem exigir confirmação, e MUST registrar a origem `schedule` no histórico. Se a ferramenta estiver indisponível no horário previsto, a rotação SHALL ser executada uma única vez ao voltar, e a próxima data MUST ser recalculada a partir dessa execução. Uma fonte sem vínculos MUST NOT ser rotacionada automaticamente; a execução é registrada como `skipped`.

#### Scenario: Rotação a cada 30 dias
- **WHEN** o administrador ativa a rotação periódica do `Kerdos DB` a cada 30 dias
- **THEN** a próxima execução é exibida e, ao chegar a data, a rotação ocorre sem intervenção e aparece no histórico com origem `schedule`

#### Scenario: Ferramenta fora do ar por vários ciclos
- **WHEN** a ferramenta fica parada por 70 dias numa fonte com rotação a cada 30 dias
- **THEN** ao voltar, a fonte é rotacionada uma única vez e a próxima execução fica para 30 dias depois

#### Scenario: Agenda pausada
- **WHEN** a rotação periódica de uma fonte está pausada
- **THEN** nenhuma rotação automática dessa fonte é executada até ser retomada

### Requirement: Concorrência
Uma fonte MUST participar de no máximo uma rotação ou reaplicação ativa por vez. Uma nova solicitação para uma fonte com rotação ativa MUST ser recusada com `409`, e a execução periódica que coincidir com uma rotação ativa MUST ser registrada como `skipped`.

#### Scenario: Duplo clique em rotacionar
- **WHEN** duas confirmações de rotação da mesma fonte chegam ao mesmo tempo
- **THEN** apenas uma rotação é executada e a outra recebe `409`

### Requirement: Recuperação após reinício
Rotações que estavam em andamento quando o servidor parou SHALL ser marcadas como `interrupted` na inicialização, com seus itens pendentes marcados da mesma forma, e MUST NOT ser retomadas automaticamente; a fonte SHALL ser liberada para reaplicação.

#### Scenario: Servidor reinicia no meio da rotação
- **WHEN** o servidor reinicia depois do reset na origem e antes de gravar todas as variáveis
- **THEN** a rotação aparece como `interrupted`, os vínculos não gravados aparecem como pendentes e o administrador pode reaplicar

### Requirement: Histórico de rotações
O sistema SHALL registrar cada rotação ou reaplicação com fonte, tipo (`rotate`/`reapply`), origem (`manual`/`schedule`), solicitante, início, fim e resultado agregado, e cada item com instância, variável, modo, resultado, mensagem de erro e se houve redeploy. Nomes e IDs Railway MUST ser copiados no momento da execução. O histórico SHALL ser consultável por fonte, com paginação, do mais recente para o mais antigo.

#### Scenario: Consulta do histórico de uma fonte
- **WHEN** o administrador abre o histórico do `Kerdos DB`
- **THEN** vê as rotações mais recentes primeiro, com origem, solicitante, resultado e o detalhe por vínculo

### Requirement: Segredos nunca expostos
O sistema MUST NOT persistir, registrar em log, incluir em histórico, planos, mensagens de erro ou respostas da API o valor de nenhum segredo, seja antigo ou novo, nem o valor de variáveis lidas ou gravadas. Templates de vínculos SHALL ser armazenados e exibidos, pois não contêm o segredo. Mensagens de erro do Railway MUST ter qualquer ocorrência dos valores manipulados removida antes de serem gravadas ou devolvidas.

#### Scenario: Erro do Railway contendo o valor
- **WHEN** o Railway devolve uma mensagem de erro que inclui o valor da variável enviada
- **THEN** o histórico e a resposta mostram a mensagem com o valor substituído por `[REDACTED]`

#### Scenario: Resposta da API
- **WHEN** qualquer rota de fontes, vínculos, planos ou histórico é consultada
- **THEN** nenhuma resposta contém a senha, as chaves do bucket ou o valor de variáveis

### Requirement: Tela Segredos
A interface SHALL oferecer uma tela Segredos, acessível pelo menu para quem tem permissão, que lista os projetos gerenciados com o número de fontes e a última rotação. Ao abrir um projeto, a tela SHALL listar as fontes daquele projeto com ambiente, tipo, número de vínculos, última rotação (data e resultado) e próxima rotação periódica, e o cadastro de uma nova fonte MUST acontecer dentro do projeto, sem pedir o projeto novamente. A partir de cada fonte, o administrador SHALL poder gerenciar vínculos (escolhendo projeto, instância, variável, modo e campo ou template), configurar a agenda, ver o plano e confirmar a rotação ou a reaplicação, e acompanhar o resultado por vínculo. A confirmação MUST seguir o padrão de ações destrutivas da interface, e todos os textos MUST estar disponíveis nos idiomas suportados.

#### Scenario: Fontes agrupadas por projeto
- **WHEN** o administrador abre a tela Segredos e clica no projeto `Kerdos`
- **THEN** vê só as fontes do `Kerdos` e o botão de nova fonte cadastra já nesse projeto

#### Scenario: Rotacionar todas as fontes do projeto
- **WHEN** o administrador clica em "Rotacionar todos" nas fontes do projeto `Kerdos` e confirma
- **THEN** a interface gera o plano de cada fonte, mostra o conjunto numa única confirmação (fontes cujo plano falhou aparecem com o erro e ficam de fora) e dispara uma rotação por fonte, acompanhando o resultado de cada uma

#### Scenario: Rotacionar pela interface
- **WHEN** o administrador clica em "Rotacionar" no `Kerdos DB`, revisa o plano e confirma
- **THEN** a tela acompanha a rotação e mostra o resultado por vínculo, com destaque para falhas e opção de reaplicar

#### Scenario: Usuário sem permissão
- **WHEN** um `operator` acessa a aplicação
- **THEN** a tela Segredos não aparece no menu e o acesso direto pela URL mostra a mensagem de permissão insuficiente
