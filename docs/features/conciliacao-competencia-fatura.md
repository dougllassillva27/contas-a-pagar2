# Conciliação: comparar a fatura certa (competência, não mês-calendário)

Status: **APPROVED** (15 objeções fechadas, 0 abertas) · Autor: Designer · Data: 02/12/2026
Revisores: Skeptic, Constraint Guardian, User Advocate (3 rodadas isoladas) · Árbitro: agente separado

## 1. Problema

A tela de Conciliação recorta os lançamentos do app pelo mês do seletor do dashboard e o lado do
banco pelo cache da fatura aberta, sem recorte. Os dois recortes não são a mesma coisa: em
02/12/2026 a tela mostra 74 itens em "Falta lançar" que já foram lançados (48 compras de outubro e
58 de novembro).

Medido no banco real (`psql` no `postgres-contas`, 02/12/2026):

| Lado | Recorte | Volume |
|---|---|---|
| Banco (fatura aberta) | vence 08/12/2026, compras de 21/10 a 29/11 | 131 transações, R$ 13.050,77 |
| App, dezembro | `DataVencimento` em 12/2026 | 60 lançamentos, R$ 6.635,19 |
| App, novembro | `DataVencimento` em 11/2026 | 146 lançamentos, R$ 13.093,72 |

O total da fatura (R$ 13.050,77) anda com o app de **novembro** (R$ 13.093,72), não com dezembro.
Rodando o motor real (`conciliar`) com cada recorte:

| Recorte do lado app | itens | residual | casados | rateios | falta | sobra | previstos |
|---|---|---|---|---|---|---|---|
| dezembro (atual) | 60 | -2,09 | 51 | 3 | **74** | 0 | 0 |
| **novembro** | 146 | -0,47 | 117 | 10 | **2** | 1 | 0 |
| janela da fatura 21/10-29/11 | 163 | -0,47 | 117 | 10 | 2 | **17** | 1 |
| janela 30/10-29/11 | 147 | -0,47 | 117 | 10 | 2 | 2 | 0 |
| novembro + dezembro | 207 | -0,23 | 117 | 8 | 4 | 47 | 21 |

O 0,47 de residual é tolerância de centavos de parcela, não erro de lançamento.

## 2. Causa no código

- `src/routes/conciliacao/conciliacaoRoutes.js:191-232` lê `month`/`year` da query e chama
  `repo.getLancamentosCartaoMes(userId, mes, ano)`.
- `src/repositories/LancamentoRepository.js:95-107` filtra `DataVencimento` pelo mês.
- O lado do banco vem inteiro do cache (`pluggy_sync.transacoes`), que é a janela móvel de 45 dias
  filtrada por `PENDING`/sem `billId` (`conciliacaoRoutes.js:22`, `:45-51`, `:150`).
- `public/js/modules/conciliacao.js:19-24` e `:367` mandam o mês/ano de `<body data-month>`.

## 3. Alternativas

**A. Competência derivada do vencimento da fatura (recomendada).** `faturaVencimento` já vem da
Pluggy (08/12/2026). Competência = **mês anterior ao vencimento** (novembro). Determinístico, não
depende do conteúdo do cache. O conteúdo do cache serve só para **conferir**: se o mês com mais
compras divergir da competência calculada, a tela mostra aviso em vez de trocar o recorte sozinha.

**B. Filtrar o app pela janela `min..max` das transações.** Mais fiel ao ciclo, mas mediu pior: 17
itens em "Sobra no app" contra 1 do recorte mensal, porque 17 lançamentos de 21 a 29/10 existem no
app e o banco só cobrou 3 nessa faixa (as parcelas aparecem no lote de 30/10).

**C. Gravar a competência no lançamento.** Correto no longo prazo (inclusive faturas fechadas), mas
é migração + backfill de ~530 lançamentos e não muda o resultado de hoje.

**D. Seletor de fatura** alimentado por `pluggy_faturas` (8 faturas gravadas). Coerente com o
domínio, porém o histórico foi gravado por mês-calendário, então só fica comparável após backfill.

## 4. Desenho recomendado (fase 1)

1. `conciliacaoService.js` ganha duas funções puras:
   - `competenciaDoVencimento(vencimentoISO)` → `{ mes, ano }` = mês anterior ao vencimento;
   - `mesDominante(transacoes)` → `{ mes, ano, contagemPorMes, de, ate }`, só para conferência.
2. `conciliacaoRoutes.js` ganha `resolverRecorte({ query, transacoes, faturaVencimento, hoje })`,
   **uma** função com a precedência explícita:

   | Entrada | Recorte | `origem` |
   |---|---|---|
   | `?competencia=YYYY-MM` válida | a pedida | `pedida` |
   | sem `?competencia`, com `faturaVencimento` | mês anterior ao vencimento | `derivada` |
   | sem `?competencia`, sem `faturaVencimento`, com transações | `mesDominante` | `derivada_por_cache` |
   | sem `?competencia`, sem vencimento, sem transações | mês corrente do dashboard | `fallback_hoje` |

   `month`/`year` deixam de participar do recorte: durante o rollout um cliente com bundle velho
   ainda envia o par, e ele é ignorado (não é erro, não muda a resposta). `origem` volta na resposta
   e aparece na tela. Nenhum `undefined` chega ao SQL.
3. Estados de borda explícitos (hoje inexistentes):

   | Estado | Resposta | Tela |
   |---|---|---|
   | `transacoes = []` (fatura fechada, ciclo vazio) | `estado: 'sem_cobrancas'` | "A fatura fechou e ainda não há compras no novo ciclo"; não lista sobras |
   | cache velho (> 15 min, com `aviso` do sync) | normal + `desatualizado: true` | aviso ao lado do carimbo |
   | `faturaVencimento` no passado | normal + `fatura_vencida: true` | aviso "esta fatura já venceu, sincronize" |

4. Front: para de mandar `month/year` nesta tela. Cabeçalho passa a mostrar
   `Fatura 08/12 · competência novembro · compras de 21/10 a 29/11` e o carimbo de sincronização com
   aviso quando desatualizado. O seletor de mês do dashboard não muda.
5. Nota no rodapé da coluna Fatura: `N compras desta fatura estão fora da competência (R$ X)`, para
   o usuário não procurar em vão uma compra de 25/10.
6. Ajuste no resumo: a linha verde "Confere (centavos)" só aparece quando **não há pendências**; com
   pendência vira "Soma confere, com N pendências" em cor neutra.
7. O motor não muda: continua recebendo lançamentos já filtrados por mês.

## 5. Critérios de aceite

- Abrir a Conciliação em 02/12/2026 mostra **2** em "Falta lançar" e o cabeçalho diz qual fatura,
  qual competência e qual faixa de datas.
- Testes de unidade (novos): `competenciaDoVencimento` (vencimento 08/12 → novembro; 08/01 →
  dezembro) e `resolverRecorte` com as 4 linhas da tabela, incluindo `transacoes = []` e mês
  explícito divergente.
- Teste de integração: `transacoes = []` não pode produzir erro de data nem listar sobras.
- Regressão: `?competencia=2026-11` devolve o mesmo resultado da competência derivada hoje.
- Orçamento de latência: p95 do `conciliar` no recorte novo ≤ 40 ms (medido: p50 18,7 / p95 27,4 ms
  com 131×146; o recorte atual, errado, custa p50 45 ms por gerar 74 não casados).

## 6. Riscos e limitações aceitas

- **Regra de parcela e de valor não têm portão de data.** Medido no recorte de novembro: dos 117
  casados, 44 estão a mais de 4 dias e 37 a mais de 10 (p50 0, p75 11, máx 24; motivos: 53 parcela,
  61 valor+descrição, 3 valor). Para parcela o par é identificado por número+valor, então a distância
  não invalida o par; mas "0 divergentes" não é prova de que todo par está certo. Fora do escopo
  desta mudança, vai como limitação no README.
- **Parcela futura sem banco vira "sobra".** Com `transacoes = []`, o motor classifica parcelas como
  sobra (medido: 43 itens, R$ 5.320,22 em dezembro) porque só recorrência cadastrada vira
  "previsto" (`conciliacaoService.js:530-550`). Por isso o estado `sem_cobrancas` da §4 é
  obrigatório.
- **`pluggy_sync.data_fechamento` vem nulo** nesse cartão: a faixa de datas é inferida das
  transações, nunca do metadado.
- **`billId` nunca vem preenchido** (0 de 131): o cache não sabe a qual fatura cada transação
  pertence, e é por isso que a competência sai do vencimento, não do cache.
- Fora de escopo, registrado: 🟨 "Sobra no app" continua dentro da coluna 🟥 "Falta lançar"; e
  `sincronizar` roda dentro do GET, com até 40 páginas de `listarTransacoes` a 25 s cada
  (`pluggyService.js:18` e `:144-165`), então o pior caso passa de 15 minutos de request.

## 7. Decision Log

| # | Decisão | Alternativas | Racional |
|---|---|---|---|
| D1 | Competência = novembro para a fatura de 08/12 | dezembro, janela da fatura | medido: novembro dá 2 faltando e residual -0,47; dezembro dá 74 |
| D2 | Derivar do `faturaVencimento`, não do conteúdo do cache | `mesDominante`, `data_fechamento` | o cache é janela móvel de 45 dias e `billId` é nulo; o vencimento é estável |
| D3 | `mesDominante` só confere e avisa, nunca decide | usar como fonte | evita que a competência mude entre dois GETs |
| D4 | Fase 1 não mexe no motor | alterar regras de casamento | o problema é de recorte, não de regra |
| D5 | `resolverRecorte` como função única, com 4 estados e `origem` na resposta | precedência espalhada na rota | era a causa-raiz de manutenibilidade apontada no review |
| D6 | Estado `sem_cobrancas` explícito | deixar o motor decidir | com cache vazio o motor acusa 43 sobras falsas |
| D7 | Front para de enviar `month/year` | manter e ignorar no servidor | aba antiga continuaria mandando o recorte errado durante o rollout |
| D8 | "Confere (centavos)" só sem pendências | manter como está | com 2 pendências e residual -0,47 a tela mostrava verde e vermelho juntos |
| D9 | Seletor de fatura (alternativa D) fica para a fase 2 | implementar agora | histórico de `pluggy_faturas` está gravado por mês |

## 8. Objeções do review e resolução

| # | Revisor | Objeção | Resolução | Status |
|---|---|---|---|---|
| O1 | Skeptic | Cache vazio leva `undefined` ao `getMesRange` e vira 500 | §4.3 estado `sem_cobrancas` + fallback no `resolverRecorte` + teste de integração | FECHADA |
| O2 | Skeptic | Primeiro dia do ciclo com banco vazio gera 43 sobras / R$ 5.320,22 | mesmo estado `sem_cobrancas`, que não lista sobras | FECHADA |
| O3 | Skeptic | Competência derivada da janela de 45 dias rotularia a fatura de 08/01 como novembro | D2: deriva do `faturaVencimento`; cache só confere (§3A) | FECHADA |
| O4 | Skeptic | 44/117 casados a mais de 4 dias; "0 divergentes" não valida os pares | documentado em §6 como limitação aceita | ACEITA (não bloqueia) |
| O5 | Skeptic | `?month` mantém o bug como modo suportado; rollout meio-feito | D7: front para de enviar; `?competencia` substitui; `origem` na resposta | FECHADA |
| O6 | Skeptic | Cabeçalho promete janela que a lista não cobre | §4.5 nota "N compras fora da competência" | FECHADA |
| O7 | Constraint | Competência de cache velho sem gate de idade nem aviso | §4.3 `desatualizado` + `fatura_vencida` no cabeçalho | FECHADA |
| O8 | Constraint | Custo de CPU por GET sem orçamento | §5 orçamento p95 ≤ 40 ms; memoização por `(userId, competencia, atualizadoEm)` se passar | FECHADA |
| O9 | Constraint | `sincronizar` síncrono no GET com 3×25 s | fora do escopo desta mudança, registrado em §6 | REJEITADA (registrada) |
| O10 | Constraint | Precedência sem nome e sem teste | D5 + testes da §5 | FECHADA |
| O11 | User Advocate | A tela não diz qual fatura nem qual período | §4.4 cabeçalho com fatura, competência e faixa | FECHADA |
| O12 | User Advocate | "Falta lançar" acusa trabalho não feito | resolvido pelo número (74 → 2) + rótulo de competência | FECHADA |
| O13 | User Advocate | Coluna Fatura mistura fatura aberta e mês do app (R$ 13.050 x R$ 6.635) | com a competência certa os dois lados passam a ser o mesmo universo (13.050,77 x 13.093,72; os R$ 42,95 de diferença o motor já separa em 1 sobra + centavos de tolerância, residual -0,47) | FECHADA |
| O14 | User Advocate | 🟨 "Sobra no app" dentro da coluna 🟥 | dívida de UI conhecida, fora do escopo (§6) | ACEITA (não bloqueia) |
| O15 | User Advocate | Selo vermelho "N pendências" convivendo com "Confere (centavos)" verde | D8 | FECHADA |

## 9. Implementação (02/12/2026)

Fase 1 entregue e verificada em produção:

- `src/services/conciliacaoService.js`: `competenciaDoVencimento`, `mesDominante`, `resolverRecorte`,
  `faixaDeDatas`, `foraDaCompetencia` (funções puras, exportadas).
- `src/routes/conciliacao/conciliacaoRoutes.js`: recorte resolvido no handler, `estado`
  (`ok` | `sem_cobrancas`), `fatura` com `de`/`ate`/`competencia`/`origem`/`desatualizado`/`vencida`/
  `cache`/`foraDaCompetencia`.
- `public/js/modules/conciliacao.js`: sem `month/year` no fetch, cabeçalho com fatura e competência,
  avisos, nota de fora da competência, "Confere" só sem pendências.
- `src/views/partials/modals.ejs`: linha do cabeçalho (`#conciliacaoFatura`).
- Testes: 424 passando (15 novos: 9 de unidade no serviço, 6 de rota). Nenhum teste antigo mudou.

Resposta real da API depois do deploy (02/12/2026 14:2x):

```json
{"estado":"ok","fatura":{"vencimento":"2026-12-08","de":"2026-10-21","ate":"2026-11-29",
 "competencia":{"mes":11,"ano":2026},"origem":"derivada","vencida":false,"desatualizado":false,
 "foraDaCompetencia":{"quantidade":48,"valor":6943.88}},
 "resumo":{"casados":117,"rateios":10,"divergentes":0,"faltando":2,"sobrando":1,"previstos":0},
 "totais":{"banco":13050.77,"app":13093.72,"esperado":13094.19,"residual":-0.47}}
```

Na tela: `Fatura 08/12 · competência nov/2026 · compras de 21/10 a 29/11`, 🟥 Falta lançar **2**
(R$ 12,05), sobrando 1 (OpenCode R$ 55,43), residual -0,47 com o rótulo "Soma confere, com 3
pendências" em vez do verde "Confere (centavos)".

Observação registrada, fora do escopo: o selo de pendências do cabeçalho do modal nunca fica
vermelho porque o `color` está inline no `modals.ejs` e vence a classe `.vermelho` que o JS aplica.

## 10. Correção: compra no exterior (02/12/2026, mesmo dia)

Depois do deploy, sobraram 3 itens na tela (IOF R$ 2,15 e MP*MELIMAIS R$ 9,90 em "falta lançar",
OpenCode R$ 55,43 em "sobra no app"). Medido com o motor real, eram duas coisas diferentes:

1. **O motor lia a moeda errada.** A compra no exterior vem com `amount` na moeda original (USD
   10,00) e o valor que de fato entra na fatura em `amountInAccountCurrency` (R$ 61,46). Comparando
   com 10,00, o OpenCode casou com o estacionamento de R$ 10,00 e sobraram os dois lados.
2. **Esse par falso arrastou o resto.** Com o estacionamento consumido pelo OpenCode, o
   `BPG*Stacione` de R$ 10,00 casou com o MP*MELIMAIS de R$ 9,90 (tolerância de 10 centavos, regra
   de valor), e o MELIMAIS da fatura ficou sem par.

Correção: `valorEmBrl(t)` (usa `amountInAccountCurrency` quando existe) aplicada em `valorDe`, na
soma de `foraDaCompetencia`, em `apresentarTransacao`, no total da fatura em `sincronizar` e no
script de backfill. A linha de divergente passou a mostrar a moeda original (`USD 10,00`).

Medido depois do deploy:

| | antes | depois |
|---|---|---|
| total da fatura | R$ 13.050,77 | **R$ 13.102,23** |
| falta lançar | 2 (R$ 12,05) | **1 (IOF R$ 2,15)** |
| valor diferente | 0 | **1 (OpenCode R$ 61,46 x R$ 55,43, dif -6,03)** |
| sobra no app | 1 (R$ 55,43) | **0** |
| residual | -0,47 | -6,40 (o câmbio do OpenCode) |

O que sobra na tela agora é verdade: o IOF de R$ 2,15 não tem lançamento no app, e o OpenCode foi
lançado com cotação 5,5430 enquanto o banco cobrou 6,1460 (diferença de R$ 6,03 a decidir).


