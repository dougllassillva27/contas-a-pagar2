package br.com.dodo.contas.captura

import android.content.ComponentName
import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Escuta as notificações do aparelho. O sistema entrega TODAS; o filtro por
 * pacote é nosso e acontece antes de qualquer leitura do texto.
 *
 * Nada aqui decide dono nem cria lançamento: só grava o fato bruto na fila local
 * e enfileira o envio. A pergunta ("de quem é?") aparece depois da resposta do
 * servidor, que é quem tem o id da compra.
 */
class NotifListener : NotificationListenerService() {

    override fun onListenerConnected() {
        super.onListenerConnected()
        Uploader.agendar(this, urgente = true)
        Config.anotar(this, "listener", "conectado ${System.currentTimeMillis()}")
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        Config.anotar(this, "listener", "desconectado ${System.currentTimeMillis()}")
        // O sistema às vezes solta o listener (update do app, economia de bateria).
        val componente = ComponentName(this, NotifListener::class.java)
        runCatching { NotificationListenerService.requestRebind(componente) }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val aviso = sbn ?: return
        val pacote = aviso.packageName ?: return
        if (pacote !in Config.pacotes(this)) return
        if (aviso.isOngoing) return

        val extras = aviso.notification?.extras ?: return
        val titulo = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val textoSimples = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        val textoGrande = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty()
        val texto = if (textoGrande.length > textoSimples.length) textoGrande else textoSimples

        if (!pareceCompra(titulo, texto)) return

        val chave = aviso.key ?: "$pacote-${aviso.postTime}-${texto.hashCode()}"
        val captura = Captura(
            chave = chave,
            pacote = pacote,
            titulo = titulo,
            texto = texto,
            ocorrida = aviso.postTime
        )

        // Disco antes de rede: se o processo morrer agora, a compra não se perde.
        Spool.enfileirar(this, captura)
        Config.anotar(this, "ultima_captura", System.currentTimeMillis().toString())
        Uploader.agendar(this, urgente = true)
    }

    /** Filtro barato: ignora fatura, oferta, saldo e aviso genérico do banco. */
    private fun pareceCompra(titulo: String, texto: String): Boolean {
        val junto = "$titulo $texto".lowercase()
        val temCompra = junto.contains("compra") || junto.contains("compra aprovada")
        val temValor = Regex("""r\$\s*\d""").containsMatchIn(junto)
        val temCartao = junto.contains("cartão") || junto.contains("cartao") || junto.contains("final")
        return temCompra && temValor && temCartao
    }
}
