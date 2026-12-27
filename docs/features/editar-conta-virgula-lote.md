# Editar conta com vírgula no Terceiro: virar lote (paridade com o criar)

Status: v2 (pós-review, objeções resolvidas) · Data: 27/12/2026

Mudou da v1: o nome atual da conta fica na linha editada quando aparece na lista (R4); dedupe passa a
ser por nome normalizado (R2); lote ganhou guard de irmão idêntico (R1); normalização em todos os
caminhos do PUT (R9); teto/tamanho de nomes (R10); transação com release/ROLLBACK testados (R11);
PUT aceita `terceiros`/`bulk_mode` (R12); 404 quando a conta sumiu (R18); status das novas nasce
PENDENTE (R19); mensagem, placeholder e contador dizem quantidade e valor (R3/R14/R17); sync
dinâmica após o lote (R6); §6 com a tabela de objeções e §7 com limitações.

## 1. Relato e leitura da tela

Relato do Douglas (27/12/2026):

> Lancei uma conta de teste para o usuário 123 com nome Teste1 e valor 500 reais (já está no banco,
> procure o ID dela). Se vou nessa conta > clico para editar > preencho o terceiro como 123, 321
> (para lançar para 2 terceiros), ele edita a conta atual somente, mudando para o terceiro 123, 321
> (como se fosse 1 terceiro só), em vez de lançar para dois.

Conta no banco de produção (medida por `SELECT`): id **6706**, usuarioid 1, descricao `Teste1`,
valor `500.00`, tipo `CARTAO`, nometerceiro `123`, datavencimento `2026-12-10`, datacriacao
`2026-12-27 09:56:35`, status `PENDENTE`.

O que a tela promete no campo que ele preencheu: o input `#contaTerceiro`
(`src/views/partials/modals.ejs:490`) tem placeholder `Ex: Eu, Morr, Casa (use vírgula para lote)` e,
ao digitar vírgula, o contador `atualizarBulkCounterNative` (`public/js/modules/lancamentos.js:40-58`)
mostra `🚀 2 contas serão lançadas em lote`. O mesmo input, no mesmo modal `#modalAdicionar`, é usado
para criar e para editar (`editarConta`, `public/js/ui.js:825-852`): a tela promete o mesmo lote nos
dois casos.

## 2. Diagnóstico (medido)

Medição em banco descartável `contas_teste_lote` (schema copiado de produção com
`pg_dump --schema-only`), rodando a rota real (`lancamentosRoutes`) + repositório real + SQL real, com
o `src/` da árvore de trabalho.

| # | Medição | Resultado |
|---|---|---|
| M1 | `PUT /api/lancamentos/:id` com `nome_terceiro: "123, 321"` (o que o front de edição manda hoje) | HTTP 200 `{"success":true}`; **1 linha**: `nometerceiro = "123, 321"`, valor 500, venc 2026-12-10. Nenhuma linha para `321`. |
| M2 | `POST /api/lancamentos` com `terceiros:["123","321"], bulk_mode:true` (contrato do criar) | HTTP 200 `{"success":true,"criados":2}`; **2 linhas**: `123` e `321`, cada uma com valor 500, venc 2026-12-10, ordem 1 e 2. |
| M3 | Produção hoje: `SELECT count(*) FROM lancamentos WHERE usuarioid=1 AND nometerceiro LIKE '%,%'` | 0. O teste dele não deixou resíduo (a linha 6706 está com `123`). |
| M4 | Suíte antes da mudança | 50 suítes, 520 testes passando, 1 skipped. |
| M5 | Quem chama `editarConta` com terceiro preenchido (3 pontos) | modal do cartão por pessoa (`ui.js:1242`); Últimas Adições (`lancamentos.js:636`); conta FIXA do painel do terceiro (`src/views/index.ejs:268`, passa `pessoa.nome`). Os edits de "Contas Fixas" e "Suas Contas Cartão" do dashboard passam `null` porque essas listas só têm lançamentos próprios (`SQL_SEM_TERCEIRO`, `LancamentoRepository.js:151`). |
| M6 | Trigger do banco | `trg_update_mes_ano` (BEFORE INSERT OR UPDATE em `lancamentos`) preenche `MesVencimento`/`AnoVencimento` (`pg_get_triggerdef` medido): o INSERT novo não precisa calcular essas colunas. |
| M7 | Produção: nomes com espaço nas pontas = 0; nomes vazios = 0; **1 grupo de linhas idênticas** (ids 6493, 6494: `28/11 VIASUL (Prova Lajeado volta)`, 6,90, próprio) | duplicata idêntica é aceita no criar (por isso o guard do lote compara os 6 campos e só vale na edição em lote). |
| M8 | `PUT /api/v1/integracao/lancamentos/:id` (`integrationRoutes.js:226` e `:252`) | normaliza o terceiro mas **não expande vírgula**: a API v1 segue com o comportamento antigo (limitação declarada, §7). |

Mecanismo (causa raiz):

1. `public/js/modules/lancamentos.js:493`: `if (!id && rawTerceiro.includes(','))`. Só na criação a
   vírgula vira `terceiros` + `bulk_mode`. Com `id` (edição) `dados.nome_terceiro` recebe a string crua.
2. `src/routes/lancamentos/lancamentosRoutes.js:359-389` (PUT): não existe caminho de lote. O POST
   tem dois (o `bulk_mode` em `:204` e o "FALLBACK DEFENSIVO BACKEND" em `:261`, que repete a
   expansão no servidor para a string crua); o PUT só repassa `nome_terceiro` a `repo.updateLancamento`.
3. `LancamentoRepository.updateLancamento` (`:567-585`) grava `NomeTerceiro = $7` sem dividir nem
   normalizar: `123, 321` vira UM terceiro com esse nome. Todo o resto do app agrupa por
   `NomeTerceiro`, então aparece um "terceiro" chamado `123, 321` e nenhum `321`.

Hipóteses descartadas por medição:

- "A vírgula do Valor (500,00) atrapalha": M1 gravou valor 500 certinho; o que quebra é só o Terceiro.
- "O front manda `bulk_mode` no PUT e o servidor ignora": o front não manda (`!id` na condição).
- "O modal perde o terceiro ao abrir": `editarConta` preenche `#contaTerceiro` com o nome atual; M1 mostra
  que o texto chegou inteiro no servidor.

## 3. Desenho

### 3.1 Comportamento

Editar uma conta com N nomes separados por vírgula no campo Terceiro (descontados vazios e repetidos)
passa a fazer o mesmo que criar com vírgula: **N contas, uma por terceiro, cada uma com o mesmo valor**.
A conta editada (mesmo id) fica com o **nome atual quando ele aparece na lista**; senão, o primeiro
nome. Os demais nomes viram lançamentos novos com os mesmos Descricao, Valor, Tipo, Categoria,
ParcelaAtual, TotalParcelas e DataVencimento. A linha editada preserva id, DataCriacao, Status,
Conferido, RecorrenciaId e vínculos; a linha nova nasce PENDENTE, sem vínculo, com DataCriacao de
agora. Tudo numa transação: ou tudo, ou nada.

Exemplo do relato: conta 6706 (Teste1, 500, CARTAO, terceiro `123`) editada com `123, 321` fica 6706
com terceiro `123` e nasce uma conta nova de 500 com terceiro `321`. Mensagem de sucesso:
`Conta atualizada. Agora são 2 contas de R$ 500,00 cada.`

### 3.2 Bordas

| Caso | Comportamento |
|---|---|
| `123, 321` | Lote: linha editada = 123; nova = 321 (PENDENTE). Resposta `criados: 1, existentes: 0, total: 2`. |
| `321, 123` (atual é 123) | Lote: nome atual (123) fica na linha editada; nova = 321. Mesmo resultado do caso anterior. |
| `321, 456` (atual é 123, fora da lista) | Lote: linha editada = 321; nova = 456. |
| `123, 123` / `Casa, casa` | Dedupe deixa 1 nome: caminho normal, só reescreve a linha. |
| `Eu, Casa` | `Eu` normaliza para NULL (conta própria); linha editada fica sem terceiro (se já era) e nasce a linha de `Casa`. `total: 2` conta contas, não terceiros. |
| `Eu, Dodo` | Os dois normalizam para NULL: 1 nome só, caminho normal. Nunca nascem duas linhas próprias. |
| `123,` (vírgula com um nome) | Caminho normal, grava `123` (trim), não cria linha. |
| `,` ou `, ,` | Caminho normal, limpa o terceiro (NULL). |
| Sem vírgula | Caminho normal com `normalizarTerceiro`: `Vô Zeca` e `Mãe mercado` passam iguais; ` 123 ` vira `123`; `Eu`/`Dodo` viram NULL (correção; hoje grava literal). |
| `Vô Zeca, Casa` | Cada segmento é trimado nas pontas; espaço interno preservado. |
| Linha editada com status PAGO | A editada fica PAGO; as novas nascem PENDENTE (igual ao lote do criar). |
| Conta FIXA (painel do terceiro) | Tipo/categoria/vencimento copiados da editada; a nova nasce FIXA igual e PENDENTE. |
| Mês fechado (mês/ano do vencimento da editada) | 403 `Este mês está fechado. Reabra-o no menu lateral para adicionar ou remover contas.` (mesmo texto da tela). O PUT de um nome só continua como hoje (não consulta mês fechado). |
| id inexistente ou de outro usuário | 404 `Conta não encontrada.` no caminho de lote (antes de qualquer escrita). |
| Reenvio do mesmo lote (duplo envio, retry, salvar de novo) | O irmão idêntico (mesmo usuário, Descricao, Valor, Tipo, DataVencimento, NomeTerceiro, outro id) não é inserido de novo: `criados: 0, existentes: 1`. |
| Sem vírgula e sem `terceiros` | Caminho normal, sem mudança de contrato (resposta `{success:true}`). |
| `bulk_mode: true` com `terceiros: []` | 400 `Nenhum terceiro válido informado.` (igual ao POST). |
| Mais de 20 nomes | 400 `Limite de 20 terceiros por lote excedido.` |
| Nome com mais de 100 caracteres | 400 `Nome do terceiro muito longo (máximo 100 caracteres).` (coluna é varchar(100)). |
| Linhas novas | `RecorrenciaId` nulo; `Conferido`/`ConferidoExtrato` falsos; `MesVencimento`/`AnoVencimento` pelo trigger M6. |

### 3.3 Onde mora a regra (rota PUT)

No servidor, no PUT (`lancamentosRoutes.js`), espelhando o contrato do POST (que aceita `bulk_mode`
e também a string crua com vírgula). O front de edição continua mandando `nome_terceiro` cru: não
muda payload.

```js
// PUT /api/lancamentos/:id  (esboco)
const lista = terceirosDaLista(req.body);   // null = sem lista (caminho normal)
// terceirosDaLista: origem = bulk_mode ? terceiros[] : nome_terceiro.split(',') quando tem ','
//   cada nome: trim -> sanitizeString -> normalizarTerceiro (Eu/Dodo/vazio -> null)
//   chave = nome === null ? '' : nome.toLowerCase(); dedupe por chave, preserva a grafia do 1o
//   devolve [{ chave, nome }]

if (lista && bulk_mode && lista.length === 0) return 400 'Nenhum terceiro válido informado.';
if (lista && lista.length > 20) return 400 'Limite de 20 terceiros por lote excedido.';
if (lista && lista.some((t) => t.nome && t.nome.length > 100)) return 400 'Nome do terceiro muito longo (máximo 100 caracteres).';

if (lista && lista.length > 1) {
  const antes = await repo.getLancamento(userId, id);
  if (!antes) return 404 'Conta não encontrada.';
  const dt = new Date(antes.datavencimento);           // mesmo padrao das linhas 383-384
  const mes = dt.getMonth() + 1, ano = dt.getFullYear();
  if (await repo.isMesFechado(userId, mes, ano)) return 403 (texto da tela);

  // nome atual fica na linha editada quando aparece na lista
  const atual = repo.normalizarTerceiro(antes.nometerceiro);
  const chaveAtual = atual === null ? '' : atual.toLowerCase();
  const i = lista.findIndex((t) => t.chave === chaveAtual);
  if (i > 0) lista.unshift(lista.splice(i, 1)[0]);
  const nomes = lista.map((t) => t.nome);

  const r = await repo.updateLancamentoComTerceiros(userId, id, dados, nomes);
  if (!r.atualizados) return 404 'Conta não encontrada.';
  repo.invalidateDashboardCache(userId, mes, ano);
  setImmediate(/* sync dinamica, igual ao POST bulk: lancamentosRoutes.js:232-247 */);
  return res.json({ success: true, criados: r.criados, existentes: r.existentes,
                    total: nomes.length, valor: dados.valor });
}

// caminho normal: { ...dados, nomeTerceiro: lista ? (lista[0] ? lista[0].nome : null)
//                                          : repo.normalizarTerceiro(nome_terceiro) }
```

Ordem das validações: classificação (400) -> lista/teto/tamanho (400) -> conta existe (404) -> mês
fechado (403) -> transação. A corrida do `isMesFechado` (fechar o mês entre o check e o INSERT) é o
mesmo padrão do POST (`lancamentosRoutes.js:199`), documentado e aceito (R5).

### 3.4 Repositório: `updateLancamentoComTerceiros`

Nova função em `LancamentoRepository.js` (exportada no facade `FinanceiroRepository`), em transação
com `db.getClient()`:

1. `UPDATE Lancamentos SET Descricao=$1, Valor=$2, Tipo=$3, Categoria=$4, ParcelaAtual=$5,
   TotalParcelas=$6, NomeTerceiro=$7 WHERE Id=$8 AND UsuarioId=$9 RETURNING DataVencimento::text AS vencimento`
   (`NomeTerceiro = normalizarTerceiro(terceiros[0])`; o UPDATE trava a linha e serializa dois PUTs
   simultâneos sobre a mesma conta).
2. `rowCount === 0`: ROLLBACK e `{ atualizados: 0, criados: 0, existentes: 0 }`.
3. Para cada nome restante (`terceiros.slice(1)`): um `INSERT ... SELECT ... WHERE NOT EXISTS`
   (irmão idêntico: mesmo UsuarioId, `Id <> $id`, Descricao, Valor, Tipo, `DataVencimento = $venc::date`,
   `COALESCE(NomeTerceiro,'') = COALESCE($nome,'')`). `Status = STATUS.PENDENTE`;
   `NomeTerceiro = normalizarTerceiro(nome)`; `Ordem = COALESCE(MAX(Ordem),0)+1`; sem
   `MesVencimento`/`AnoVencimento` (trigger M6); sem `RecorrenciaId`.
   `rowCount > 0` soma em `criados`, senão em `existentes`.
4. `COMMIT` e devolve `{ atualizados: 1, criados, existentes }`.
5. Erro: `try { await client.query('ROLLBACK') } catch (_) {}` e relança; `finally { client.release() }`
   (paridade com `addLancamentosBulk`, `LancamentoRepository.js:559-564`; `db.getClient` já faz health
   check na aquisição e descarta conexão morta em `db.js:127-149`).

O vencimento viaja como string `YYYY-MM-DD` (`DataVencimento::text`) e entra como `$::date`: nada de
`Date` JS dentro do `EXTRACT`.

### 3.5 Front

1. `public/js/modules/lancamentos.js` `atualizarBulkCounterNative` (40-58): dedupe igual ao servidor
   (trim, Eu/Dodo/vazio colapsados, caixa baixa) e o contador passa a dizer o valor, lido de
   `#contaValor`: `🚀 2 contas de R$ 500,00 cada serão lançadas em lote` (sem valor no campo:
   `🚀 2 contas serão lançadas em lote`). `123, 123` deixa de mostrar `2 contas`.
2. `enviarLancamento` (445-561):
   - `isSubmitting` deixa de ser variável local (hoje `:446` zera a cada chamada e o guard `:456` nunca
     barra): sobe para o escopo do módulo (`let _enviandoLancamento = false`, resetado no `finally`).
   - mensagem de sucesso (hoje em `:532`, `:540`, `:544`), única para os dois ramos:
     - edição com `criados > 0`: `Conta atualizada. Agora são ${total} contas de R$ ${valor} cada.`
     - edição com `criados === 0 && existentes > 0`: `Conta atualizada. As contas dos outros terceiros já existiam.`
     - criar com `criados`: `${criados} contas lançadas com sucesso!` (inalterado)
     - senão: `Lançamento salvo com sucesso!` (inalterado)
   - resposta não-ok diferente de 403 (hoje só `console.error`, `:550`): mostrar
     `mostrarAviso('Erro', err.error || 'Não foi possível salvar o lançamento.')` (é o que dá voz ao 404).
3. `src/views/partials/modals.ejs:490`: placeholder passa a dizer o efeito:
   `Ex: Eu, Morr, Casa (vírgula: uma conta para cada, mesmo valor)`.

### 3.6 Contrato e documentação

- `PUT /api/lancamentos/:id` ganha retorno opcional
  `{ success: true, criados, existentes, total, valor }` quando a edição virou lote; `{success:true}`
  nos outros casos (inalterado), 400/403/404 novos conforme §3.2.
- Atualizar `docs/API.md` (PUT) e `docs/FLOWS.md` (parágrafo do PUT e a lista de "Efeitos do Mês
  Fechado", que hoje diz `Bloqueia atualização (PUT)` em `:639` e já é falso: o PUT normal não consulta).
- Regra para a skill `contas-a-pagar-app`: vírgula no Terceiro, em criar E editar, é lote (N contas,
  valor cheio); dividir valor é o modal "Dividir conta" (`POST /api/lancamentos/dividir`).

## 4. Testes

- Novo `__tests__/routes/lancamentosRoutes.test.js` (stub repo, padrão de `conciliacaoRoutes.test.js`,
  usando `normalizarTerceiro` real):
  - PUT `"123, 321"` -> `repo.updateLancamentoComTerceiros(userId, id, dados, ['123','321'])` e resposta
    `{ success: true, criados: 1, existentes: 0, total: 2, valor: 500 }`; não chama `updateLancamento`.
  - PUT `"321, 123"` com conta atual `123` -> nomes `['123','321']` (nome atual primeiro).
  - PUT sem vírgula -> `repo.updateLancamento` com `nomeTerceiro: '123'` (caminho de hoje).
  - PUT `"123,"` -> `updateLancamento` com `'123'`; PUT `","` -> `nomeTerceiro: null`;
    PUT `"Eu"` -> `nomeTerceiro: null`; PUT `"Eu, Dodo"` -> caminho normal (1 nome, null).
  - PUT `"123, 123"` e `"Casa, casa"` -> caminho normal (1 nome).
  - PUT `"Eu, Casa"` -> lista `[null, 'Casa']` (lote) e total 2.
  - PUT `bulk_mode: true, terceiros: ['123','321']` -> mesmo lote; `bulk_mode` com `[]` -> 400.
  - PUT 21 nomes -> 400; nome de 101 caracteres -> 400.
  - PUT lote com mês fechado -> 403 e `isMesFechado` chamado com `(userId, mes, ano)` do vencimento
    (fixture de vencimento em outro mês que o corrente para provar que não usa o mês atual).
  - PUT lote com `getLancamento` indefinido -> 404 sem escrita.
  - PUT de conta FIXA (`sub_tipo: 'Fixa'`) em lote -> `dados.tipo === 'FIXA'`.
  - POST com `bulk_mode` continua chamando `addLancamentosBulk` (criar não muda).
- `__tests__/repositories/LancamentoRepository.test.js`: `updateLancamentoComTerceiros` com
  `db.getClient` mockado: BEGIN, UPDATE ... RETURNING, 1 INSERT por nome extra (WHERE NOT EXISTS),
  COMMIT; UPDATE com 0 linhas -> `{atualizados:0, criados:0, existentes:0}` sem INSERT; INSERT que
  devolve `rowCount 0` soma `existentes`; erro no INSERT -> ROLLBACK e `release()` chamado;
  `nomeTerceiro` do UPDATE e dos INSERTs normalizado (`Eu` -> null).
- Medição em banco descartável (`contas_teste_lote`) com rota real: antes (M1) e depois (esperado
  2 linhas, 123 e 321, 500 cada; e um segundo PUT idêntico com `criados: 0, existentes: 1` e total
  de linhas igual a 2).
- Suíte completa (520 + novos) passando.
- Entrega: rebuild + recreate; `curl /health`; JS novo servido por
  `127.0.0.1:3000/js/modules/lancamentos.js` (mensagem e contador novos); `grep` do fonte novo dentro
  do container.

## 5. Decision Log

| # | Decisão | Alternativas | Racional |
|---|---|---|---|
| D1 | Edição com vírgula = lote (N contas, valor cheio em cada) | dividir o valor; recusar o campo e mandar usar "Dividir conta" | A tela que ele usou promete lote (placeholder e contador, agora com valor) e o criar com vírgula é valor cheio (M2). Dividir valor é outra ação, já existente (`POST /api/lancamentos/dividir`). |
| D2 | Linha editada fica com o nome atual se ele estiver na lista; senão, o primeiro; os outros viram contas novas | sempre o primeiro; sempre criar N novas e apagar a editada | Preserva id, DataCriacao, Status, Conferido, RecorrenciaId e vínculo de captura da linha (a ordem digitada não muda mais quem é antigo). "321, 123" e "123, 321" dão o mesmo resultado. |
| D3 | Expansão no servidor (PUT) | expansão no front, como na criação | o POST já aceita a string crua (fallback); um ponto cobre a rota web; a API v1 (integrationRoutes) fica como está (§7). |
| D4 | Função de repositório nova e transacional | reaproveitar `updateLancamento` + `addLancamentosBulk` na rota | atômico e a função tem o vencimento da própria linha. |
| D5 | Mensagem `Conta atualizada. Agora são N contas de R$ X cada.` / `As contas dos outros terceiros já existiam.` | `Conta atualizada e lançada para N terceiros.` | diz quantidade de contas, valor e não chama conta própria de terceiro. |
| D6 | Dedupe por nome normalizado (Eu/Dodo/vazio -> null) com caixa baixa | Set da string crua | sem isso `Eu, Dodo` cria duas contas próprias e `Casa, casa` cria dois terceiros. |
| D7 | Não copiar `RecorrenciaId` nas linhas novas | copiar | `addLancamentosBulk` nasce sem FK; copiar ligaria a mesma recorrência a dois donos. |
| D8 | Só o lote consulta `isMesFechado` (403); caminho normal como está | consultar nos dois | criar conta nova em mês fechado é o que o POST proíbe; não alterar o que já existia. |
| D9 | Linhas novas nascem PENDENTE (não copiam o Status da editada) | copiar | igual ao lote do criar (`addLancamentosBulk` -> `classificacao.dbStatus`); conta de outro terceiro não nasce paga. |
| D10 | Guard de irmão idêntico dentro da transação (6 campos, `Id <>`) | chave de idempotência no payload; unique constraint | resolve retry/duplo envio sem DDL e sem impedir duplicata legítima criada pelo modal de criar (M7). O `UPDATE` na mesma linha serializa dois PUTs concorrentes. |
| D11 | PUT aplica `normalizarTerceiro` em todos os caminhos | só no lote | `Eu`/`Dodo`/espaços já viram NULL/trim no criar (`addLancamento`); M3/M7 mediram 0 linhas afetadas em produção. |
| D12 | Teto de 20 nomes e 100 caracteres por nome (400) | sem teto | mesmo teto do `dividirConta` (`:1281`); coluna varchar(100); body 100kb e pool de 10 em `db.js:25`. |
| D13 | PUT aceita `bulk_mode` + `terceiros[]` com a mesma regra | rejeitar 400 ou ignorar | payload igual ao do POST funciona no PUT; nunca ignorar em silêncio. |
| D14 | Sync dinâmica depois do COMMIT quando `criados > 0`; não chamar `vincularPorLancamento` | chamar também o vínculo de captura | conta nova segue as regras `regras_sync` como no POST bulk; o vínculo de captura é do lançamento manual novo, e o próprio POST bulk do front não chama (`lancamentosRoutes.js:204-250`). |
| D15 | 404 quando a conta não existe no caminho de lote | sucesso com `criados: 0` | nada foi salvo; sucesso silencioso engana (a conta pode ter sido apagada em outra aba). |

## 6. Objeções e resolução

| # | Origem | Objeção | Resolução |
|---|---|---|---|
| R1 | S1, C4 | Reenvio/duplo envio do PUT cria linhas repetidas; sem unique; guard de submit do front é local e ineficaz | ACEITA. Guard de irmão idêntico dentro da transação (o UPDATE na mesma linha serializa) e `isSubmitting` no escopo do módulo (§3.4, §3.5, D10). |
| R2 | S2, C5 | Dedupe antes de normalizar: `Eu, Dodo` vira 2 contas próprias; `Eu, Casa` anunciado como 2 terceiros | ACEITA. Dedupe por nome normalizado + caixa baixa; lista guarda null para conta própria; mensagem fala em contas (§3.2, §3.3, D6). |
| R3 | S3, U1 | Valor cheio sem evidência do dono e conflita com conciliação e rateio; tela ambígua | PARCIAL. Mantém valor cheio (D1) e a tela passa a dizer o valor: placeholder, contador e mensagem (§3.5). Efeito na conciliação documentado em §7. Rateio continua sendo o de Pendentes. |
| R4 | S4, U4 | A ordem digitada muda id, DataCriacao, Conferido, RecorrenciaId e vínculo de captura | ACEITA. O nome atual fica na linha editada quando está na lista (§3.2, §3.3, D2). |
| R5 | S5, C8, U6, C10 | Mês fechado: fora da transação, TOCTOU, id inexistente ambíguo, texto diferente da tela, FLOWS diz que PUT é bloqueado | ACEITA PARCIAL. Leitura prévia (`getLancamento`), mes/ano do vencimento pelo padrão `:383-384`, 404 antes, 403 com o texto da tela, TOCTOU igual ao POST documentado, FLOWS corrigido (§3.3, §3.6), testes conferem os argumentos de `isMesFechado` (§4). |
| R6 | S6, C6 | Lote não dispara sync dinâmica nem vínculo de captura como o POST | PARCIAL. Sync dinâmica após COMMIT; `vincularPorLancamento` não (o POST bulk do front, que é o criar com vírgula, também não chama) (§3.4, D14). |
| R7 | S7 | `PUT /api/v1/integracao/lancamentos/:id` também grava vírgula crua; a justificativa "cobre qualquer cliente" era falsa | ACEITA a correção do texto; código da API v1 não muda (limitação em §7, D3). |
| R8 | S8 | M5 omitiu o terceiro chamador (conta FIXA do painel do terceiro, `index.ejs:268`) | ACEITA. M5 corrigida; teste de FIXA em lote (§2, §4). |
| R9 | S9, C7 | Regra só quando há vírgula: `Eu,` não normaliza, ` 123 ` mantém espaço, `Eu` sem vírgula grava literal | ACEITA. `normalizarTerceiro` em todos os caminhos do PUT (§3.2, D11). |
| R10 | C1 | Sem teto de nomes, sem limite de 100 (varchar) e sem sanitizar | ACEITA. 400 antes de qualquer escrita: teto 20, nome <= 100, `sanitizeString` (§3.2, §3.3, D12). |
| R11 | C2 | Transação sem `release`/`ROLLBACK` garantidos no erro | ACEITA. `try/catch` com ROLLBACK tolerante e `finally { client.release() }`; teste cobre liberação no erro (§3.4, §4). |
| R12 | C3 | PUT ignoraria `bulk_mode`/`terceiros` em silêncio | ACEITA. PUT aceita o mesmo payload do POST; array vazio com `bulk_mode` -> 400 (§3.2, §3.3, D13). |
| R13 | C9 | 4a cópia do INSERT; trigger já preenche Mes/Ano; cache dentro da transação em outro repo | ACEITA PARCIAL. INSERT sem MesVencimento/AnoVencimento (trigger medido, M6), teste das colunas/params; não refatorar o SQL de outras funções; cache só na rota, após COMMIT. |
| R14 | U2 | Mensagem não diz quantidade de contas nem valor; conta `Eu` como terceiro | ACEITA. Mensagem por total de contas e valor (§3.5, D5). |
| R15 | U3 | "Dividir conta" não está disponível nos dois caminhos de edição (só em Últimas Adições) | ACEITA como limitação declarada (§7). Sem botão novo nesta rodada. |
| R16 | U5 | Conta nova pode nascer em outro mês quando editada de Últimas Adições | ACEITA como documentação: a conta nova herda o vencimento da editada (§7). |
| R17 | U8 | Contador do front não deduplica (`123, 123` mostra 2) | ACEITA. Contador usa a mesma regra de dedupe e mostra o valor (§3.5). |
| R18 | U9 | id inexistente responde sucesso em silêncio | ACEITA. 404 no lote e mensagem de erro no front para resposta não-ok (§3.2, §3.5). |
| R19 | U10 | Linha nova nasce PAGO copiando o status da editada | ACEITA. Nova nasce PENDENTE, como no lote do criar (§3.2, D9). |

## 7. Riscos e limitações declaradas

- **Conciliação:** o lançamento novo soma no painel "Cartão de Crédito" (que inclui terceiros,
  `getResumoPessoas`) e a fatura do banco cobra uma vez; a Conciliação vai listar o valor como
  "Falta aparecer na fatura" até casar. É o mesmo efeito de criar 2 contas com vírgula pelo modal de
  criar (M2), não um defeito novo.
- **"Dividir conta"** só existe no menu de contexto das Últimas Adições (`modals.ejs:34`,
  `ui.js:534-553`); nos caminhos de edição (modal do cartão por pessoa e modal Editar Conta) não há
  atalho. Quem quer dividir o valor precisa selecionar a linha em Últimas Adições e usar o botão direito.
- **Mês da conta nova:** herda o vencimento da editada. Editando um item de outro mês pelas Últimas
  Adições, a conta nova fica naquele mês (e não aparece na tela do mês aberto).
- **API v1:** `PUT /api/v1/integracao/lancamentos/:id` (`integrationRoutes.js:226,252`) continua sem
  expandir vírgula (fora do escopo).
- **Mês fechado:** o PUT de edição normal nunca consultou mês fechado; só o caminho de lote passa a
  consultar. Editar descrição/valor/terceiro único em mês fechado continua permitido como hoje.
- **Idempotência:** só o guard de irmão idêntico; não existe chave de idempotência no payload.
- **Vínculo de captura** (`compras_capturadas.lancamento_id`) é 1:1: se a linha editada estava
  vinculada, a conta nova nasce sem vínculo (limitação já registrada em `docs/features/pendentes-rateio-captura.md`).
- **Linhas novas sem vínculo:** nascem com `DataCriacao` de agora, `Conferido` falso, `RecorrenciaId`
  nulo e `Status` PENDENTE, por desenho.

## 8. Implementado (27/12/2026)

Veredito do Arbiter: APPROVED (19/19 objeções fechadas, 0 abertas).

Arquivos: `src/repositories/LancamentoRepository.js` (`updateLancamentoComTerceiros` + export),
`src/routes/lancamentos/lancamentosRoutes.js` (PUT + `terceirosDaLista`),
`public/js/modules/lancamentos.js` (contador, mensagem, `_enviandoLancamento`, erro não-ok),
`src/views/partials/modals.ejs` (placeholder), `docs/API.md`, `docs/FLOWS.md`,
`__tests__/routes/lancamentosRoutes.test.js` (novo), `__tests__/repositories/LancamentoRepository.test.js`.
Fora do repo: skill `contas-a-pagar-app` ganhou `references/lancamento-virgula-lote.md`.

Medição em `contas_teste_lote` (rota + repo + SQL reais, `src/` da árvore):

| Caso | Resposta | Linhas depois |
|---|---|---|
| `123, 321` na conta de terceiro `123` | 200 `criados:1, existentes:0, total:2, valor:500` | 2: editada `123` (id 12), nova `321` (id 13), 500 cada, PENDENTE, venc 2026-12-10, mesvencimento 12 / anovencimento 2026 |
| reenvio de `123, 321` | 200 `criados:0, existentes:1, total:2` | continua 2 (não duplica) |
| `321, 123` | 200 `criados:0, existentes:1` | a linha antiga continua `123`; nada novo |
| `111, 999` (atual `999`) | 200 `criados:1` | linha antiga continua `999`; nova `111` |
| `,` | 200 `{success:true}` | 1 linha, `nometerceiro` null |
| `Eu, Casa` | 200 `criados:1, total:2` | linha editada null; nova `Casa` |
| mês fechado (12/2026) | 403 frase da tela | 1 linha, nada criado |
| FIXA `Vo, Casa` | 200 `criados:1` | nova linha `FIXA` `Casa` |

Suíte: 51 suítes, 546 testes passando (eram 520; +26), 1 skipped; depois das correções da revisão:
550 testes (+4).

Verificação do JS de UI (sem harness no projeto): módulo copiado para `.mjs` com os imports reescritos e
`document`/`fetch`/`window` stubados em Node; 20 asserts OK cobrindo contador (dedupe, Eu/Casa, valor,
sem valor), as quatro mensagens de sucesso, o 403, o 404, o payload do criar (bulk_mode) e o guard
`_enviandoLancamento` (segunda chamada em voo não dispara outro fetch e libera depois do erro).

Defeito que só a medição real pegou: o `INSERT ... SELECT ... WHERE NOT EXISTS` com o parâmetro
compartilhado entre SELECT e WHERE deu `inconsistent types deduced for parameter $2` até os casts
explícitos (`$2::varchar`, `$3::numeric`, `$1::int`); o teste com mock do jest passava mesmo assim.

Deploy: imagem rebuildada e container recriado; `/health` 200; `lancamentos.js` servido em
`127.0.0.1:3000` com a mensagem nova e hash novo em `app.js` (`lancamentos.js?v=f2c442b9`).

### Correções da revisão (`/codereviewer`, mesma data)

- `src/repositories/LancamentoRepository.js:37`: `normalizarTerceiro` passou a coagir número/array a
  texto. Antes `nome_terceiro: 123` num JSON derrubava com `TypeError: .trim is not a function`
  (500); agora vira `'123'`, como já era quando o número ia direto para o Postgres. Testes:
  `__tests__/repositories/LancamentoRepository.test.js:25-41` e
  `__tests__/routes/lancamentosRoutes.test.js:247-253`.
- `src/routes/lancamentos/lancamentosRoutes.js:16-17`: os limites viraram constantes nomeadas
  (`LIMITE_TERCEIROS_LOTE`, `TAMANHO_MAX_NOME_TERCEIRO`) em vez de `20` e `100` soltos.
- `docs/BUSINESS_LOGIC.md` §5.5: ganhou o parágrafo do lote no PUT, que só estava em API e FLOWS.
