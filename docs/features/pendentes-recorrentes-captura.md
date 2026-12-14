# Pendentes: compra que já é recorrência lançada sai da fila

Tela Pendentes (`#modalEntrada`, `public/js/modules/entrada.js`). Design e medições completas em `../design/pendentes-recorrentes.md` (fora do repo).

## Regra

`src/services/capturaRecorrenteService.js` decide se uma captura aberta já está coberta por lançamento recorrente do mês:

1. Agrupa os lançamentos `CARTAO` do mês civil da captura em obrigações recorrentes: `recorrenciaid`, ou reconhecida por `recorrenciaDoLancamento` (`conciliacaoService.js`), ou legado `totalparcelas >= 99`. Recorrência sem lançamento no mês não gera obrigação.
2. A captura precisa casar com o TOTAL da obrigação (`toleranciaPara`, máx. R$ 0,10 / 0,5%), nunca com partes de rateio.
3. Âncora obrigatória: descrição (`similaridade >= 0,5` com o lançamento ou a recorrência) ou parcela (`Parc N` == `parcelaatual` + prefixo compacto comum >= 3, que YelumSeg x Yellum cumpre com `yel` e Loja X x Amil não).
4. Candidato único (irmãs de mesmo valor como Claro Flex Dodo x Morr R$ 19,99 ficam pendentes) e lançamento ainda não consumido por outra captura `recorrente`.

Casos reais: `YelumSeg Parc10` R$ 185,53 -> `Seguro Voyage`/lançamento 6520 (parcela 10/12); `BMB CITTA` R$ 303,04 -> `Estácio`/lançamento 6548 (descrição 0,667). Falso positivo bloqueado: `COSTERO` R$ 20,00 x `Claro Flex` R$ 19,99 (sem âncora) e capturas de R$ 0,00.

## Fluxo

- `comprasCapturadasService.registrar` chama `capturaRecorrenteService.classificarCaptura` depois de `capturas.criar`. Erro nunca derruba a captura.
- `ComprasCapturadasRepository.marcarRecorrente` grava `status = 'recorrente'`, `lancamento_id` e `confirmado_em` com guarda de status aberto e de consumo 1:1 (`NOT EXISTS` outra captura recorrente no mesmo lançamento). Não há DDL: `status` é varchar sem constraint.
- `listar`/`resumo` seguem por status: `recorrente` sai da fila e do badge, inclusive no app Android (`GET /api/v1/integracao/notificacao/pendentes`). `expurgar` apaga `recorrente` após 30 dias. `restaurar` aceita `ignorada` e `recorrente` (limpa `lancamento_id`).
- Script de backfill: `node src/scripts/classificarRecorrentes.js` (dry-run) e `--aplicar`.

## Tela

- Botão `Já lançadas (N)` no cabeçalho (`resumo.porStatus.recorrente`), ao lado de `Ignoradas (N)` (ambos com inicial maiúscula).
- Modo "Já lançadas": título continua Pendentes; subtítulo `N já lançadas · estão no mês como lançamento recorrente`; cada linha mostra a captura e `Já lançada como: <lançamento> · R$ X`, mais `Devolver para pendentes` (`POST /:id/restaurar`). Sem `Lançar` nesta lista (evita duplicar despesa).
- Ao devolver a última, o modo volta sozinho para Pendentes. Estado vazio: `Nada para classificar. Nenhuma compra esperando.`

## Limitações declaradas

- Irmãs de mesmo valor (Dodo/Morr R$ 19,99; mãe/negão R$ 49,99) ficam pendentes.
- Soma de recorrências numa cobrança só (2 x 19,99 = 39,99) não é coberta.
- Cobrança em partes (só a parte de um dono) não casa.
- Lançamento criado depois da captura deixa a captura pendente (fluxo manual).
- Virada de mês não casa. Recorrência sem nome relacionado ao banco não casa (fase 2: apelidos).
- As ignoradas antigas não são reclassificadas.
