package br.com.dodo.contas.captura

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Aviso de compra recebida: apenas informa e abre o site.
 *
 * Nao existe mais pergunta ("de quem e esta compra?"), botao de dono, campo de
 * resposta nem classificacao no celular: a compra fica na fila Pendentes do site
 * e so vira lancamento quando o dono classifica na web.
 */
object Aviso {
    const val CANAL = "compras"
    private const val LEGADO_CLASSIFICAR = "perguntas"
    private const val LEGADO_FALHAS = "falhas"
    private const val TAG = "compra"
    private const val PREF_LIMPEZA = "limpeza_aviso_1_3"

    fun criarCanais(c: Context) {
        val gerente = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        gerente.createNotificationChannel(
            NotificationChannel(CANAL, "Compras recebidas", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Aviso de compra capturada; toque para abrir o site"
            }
        )
        // Canais da versao antiga (pergunta e falhas) saem das configuracoes.
        gerente.deleteNotificationChannel(LEGADO_CLASSIFICAR)
        gerente.deleteNotificationChannel(LEGADO_FALHAS)

        // Uma unica limpeza apos o update: tira da bandeja os avisos antigos da
        // pergunta, cujos botoes apontam para um receiver que nao existe mais.
        if (Config.ler(c, PREF_LIMPEZA).isBlank()) {
            NotificationManagerCompat.from(c).cancelAll()
            Config.anotar(c, PREF_LIMPEZA, System.currentTimeMillis().toString())
        }
    }

    private fun brl(valor: Double?): String? {
        if (valor == null) return null
        // Formata em Locale.US (virgula de milhar, ponto decimal) e troca para o
        // padrao brasileiro. Formatar no locale do aparelho (pt-BR ja usa virgula)
        // e depois trocar invertia os separadores e mostrava "R$ 10.97".
        return "R$ " + String.format(java.util.Locale.US, "%,.2f", valor)
            .replace(",", "X").replace(".", ",").replace("X", ".")
    }

    /** ISO em UTC vindo do servidor -> "dd/MM HH:mm" no fuso do aparelho. */
    private fun quandoLocal(iso: String?): String {
        if (iso.isNullOrBlank()) return ""
        return try {
            java.time.Instant.parse(iso)
                .atZone(java.time.ZoneId.systemDefault())
                .format(java.time.format.DateTimeFormatter.ofPattern("dd/MM HH:mm"))
        } catch (erro: Exception) {
            ""
        }
    }

    /**
     * Intent do atalho fixado no navegador padrao (CATEGORY_BROWSABLE + setPackage).
     * Devolve null quando nao ha navegador que resolva https.
     */
    private fun intentSite(c: Context, url: String): Intent? {
        val alvo = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addCategory(Intent.CATEGORY_BROWSABLE)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val pacote = alvo.resolveActivity(c.packageManager)?.packageName ?: return null
        return Intent(alvo).setPackage(pacote)
    }

    fun mostrar(c: Context, registro: Api.Registro, cap: Captura) {
        val id = registro.id ?: return
        criarCanais(c)

        val valor = brl(registro.valor)
        val valorTexto = valor ?: "Valor não lido"
        val estabelecimento = registro.estabelecimento ?: cap.titulo.ifBlank { "Compra no cartão" }
        val quando = quandoLocal(registro.ocorridaEm)
        val cartaoFinal = registro.cartaoFinal?.takeIf { it.isNotBlank() }
        val padrao = Config.usuarioPadraoNome(c)
        val destino = registro.destinoNome.orEmpty()
        val outraConta = destino.isNotBlank() && padrao.isNotBlank() &&
            !destino.equals(padrao, ignoreCase = true)

        // Corpo compacto (colapsado), ordem: valor, estabelecimento, data/hora, cartao final.
        val resumo = buildList {
            add(valorTexto)
            add(estabelecimento)
            if (quando.isNotBlank()) add(quando)
            if (cartaoFinal != null) add("cartão final $cartaoFinal")
            if (outraConta) add("Vai para: $destino")
        }.joinToString(" · ")

        val url = Config.urlSite(c)
        val site = url?.let { intentSite(c, it) }

        val linhas = buildList {
            add(valorTexto)
            add(estabelecimento)
            val dataFinal = buildList {
                if (quando.isNotBlank()) add(quando)
                if (cartaoFinal != null) add("Cartão final $cartaoFinal")
            }.joinToString(" · ")
            if (dataFinal.isNotBlank()) add(dataFinal)
            if (valor == null) add("Ajuste o valor na tela Pendentes.")
            if (outraConta) add("Vai para a conta: $destino. Abra o site na conta dela.")
            when {
                url == null -> add("Configure o servidor em https para abrir o site.")
                site == null -> add(c.getString(R.string.nenhum_navegador))
            }
        }

        val construtor = NotificationCompat.Builder(c, CANAL)
            .setSmallIcon(R.drawable.ic_contas)
            .setContentTitle("Compra recebida")
            .setContentText(resumo)
            .setStyle(NotificationCompat.BigTextStyle().bigText(linhas.joinToString("\n")))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)

        if (site != null) {
            val pendente = PendingIntent.getActivity(
                c,
                id,
                site,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            construtor.setContentIntent(pendente)
            // Acao padrao do Android, alinhada a esquerda (modelo do sistema).
            construtor.addAction(0, c.getString(R.string.abrir_site), pendente)
        }

        // Falha de notify some em silencio se for engolida: grava no estado do app,
        // que e onde o dono consegue ver o motivo.
        try {
            NotificationManagerCompat.from(c).notify(TAG, id, construtor.build())
            Config.anotar(c, "ultimo_aviso", System.currentTimeMillis().toString())
        } catch (erro: Exception) {
            Config.anotar(c, "ultimo_erro", "aviso: ${erro.message ?: erro.javaClass.simpleName}")
        }
    }
}
