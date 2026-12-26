package br.com.dodo.contas.captura

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import androidx.core.app.RemoteInput
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * A notificação de pergunta é do NOSSO app: a do banco não pode ser alterada.
 * Três ações é o limite prático da bandeja, então:
 *   [dono 1] [dono 2] [✎]
 * No ✎ o dono digita "Mãe mercado" ou "Davi 3x" e o servidor interpreta.
 */
object Pergunta {
    const val CANAL = "perguntas"
    const val EXTRA_ID = "captura_id"
    const val EXTRA_DONO = "dono"
    const val EXTRA_VALOR = "valor"
    const val KEY_REPLY = "resposta_livre"
    const val ACAO = "br.com.dodo.contas.captura.CONFIRMAR"

    private const val CANAL_FALHA = "falhas"
    private const val TAG = "pergunta"

    fun criarCanais(c: Context) {
        val gerente = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        gerente.createNotificationChannel(
            NotificationChannel(CANAL, "Compras para classificar", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Pergunta de quem é cada compra capturada"
            }
        )
        gerente.createNotificationChannel(
            NotificationChannel(CANAL_FALHA, "Falhas de captura", NotificationManager.IMPORTANCE_DEFAULT)
        )
    }

    private fun brl(valor: Double?): String =
        if (valor == null) "valor não lido"
        // Formata em Locale.US (vírgula de milhar, ponto decimal) e troca para o
        // padrão brasileiro. Formatar no locale do aparelho (pt-BR já usa vírgula)
        // e depois trocar invertia os separadores e mostrava "R$ 10.97".
        else "R$ " + String.format(java.util.Locale.US, "%,.2f", valor)
            .replace(",", "X").replace(".", ",").replace("X", ".")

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

    private fun pendenteConfirmar(c: Context, id: Int, dono: String?, requestCode: Int, mutavel: Boolean = false): PendingIntent {
        val intent = Intent(c, Acoes::class.java).apply {
            action = ACAO
            putExtra(EXTRA_ID, id)
            if (dono != null) putExtra(EXTRA_DONO, dono)
        }
        // RemoteInput exige PendingIntent MUTÁVEL (o sistema escreve a resposta nele).
        // Com IMMUTABLE o notify() lança e a pergunta nunca aparece.
        val flag = if (mutavel) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(c, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or flag)
    }

    fun mostrar(c: Context, registro: Api.Registro, cap: Captura) {
        val id = registro.id ?: return
        criarCanais(c)

        val estabelecimento = registro.estabelecimento ?: cap.titulo.ifBlank { "Compra no cartão" }
        val final = registro.cartaoFinal?.let { " · final $it" } ?: ""
        // O servidor manda ISO em UTC (2026-11-28T14:34:00.000Z). Cortar a string
        // mostrava 14:34 em vez de 11:34; formata no fuso do aparelho.
        val quando = quandoLocal(registro.ocorridaEm).let { if (it.isNotBlank()) " · $it" else "" }
        // Quando o banco é de outro usuário (Nubank lido no celular do Dodo), o
        // aviso deixa claro para qual conta a compra vai. Se é o mesmo dono do
        // aparelho, fica como antes (sem ruído).
        val base = "De quem é esta compra?$final$quando"
        val padrao = Config.usuarioPadraoNome(c)
        val destino = registro.destinoNome.orEmpty()
        val outraConta = destino.isNotBlank() && padrao.isNotBlank() &&
            !destino.equals(padrao, ignoreCase = true)
        val resumo = if (outraConta) "$base · Vai para: $destino" else base
        val texto = if (outraConta) "$base\nVai para a conta: $destino" else base

        val construtor = NotificationCompat.Builder(c, CANAL)
            .setSmallIcon(R.drawable.ic_contas)
            .setContentTitle("${brl(registro.valor)} · $estabelecimento")
            .setContentText(resumo)
            .setStyle(NotificationCompat.BigTextStyle().bigText(texto))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)

        var codigo = id * 10
        registro.donos.take(2).forEach { dono ->
            construtor.addAction(
                NotificationCompat.Action.Builder(
                    android.R.drawable.ic_menu_save,
                    dono,
                    pendenteConfirmar(c, id, dono, codigo++)
                ).build()
            )
        }

        val resposta = RemoteInput.Builder(KEY_REPLY)
            .setLabel("dono, descrição ou 3x")
            .build()
        construtor.addAction(
            NotificationCompat.Action.Builder(
                android.R.drawable.ic_menu_edit,
                "✎",
                pendenteConfirmar(c, id, null, codigo + 500, mutavel = true)
            ).addRemoteInput(resposta).build()
        )

        // Falha de notify some em silêncio se for engolida: grava no estado do app,
        // que é onde o dono consegue ver o motivo.
        try {
            NotificationManagerCompat.from(c).notify(TAG, id, construtor.build())
            Config.anotar(c, "ultima_pergunta", System.currentTimeMillis().toString())
        } catch (erro: Exception) {
            Config.anotar(c, "ultimo_erro", "pergunta: ${erro.message ?: erro.javaClass.simpleName}")
        }
    }

    /** Atualiza a própria notificação depois da ação (fecha o campo de resposta). */
    fun marcarConfirmada(c: Context, id: Int, resposta: String, ok: Boolean) {
        val gerente = NotificationManagerCompat.from(c)
        if (!ok) {
            val falha = NotificationCompat.Builder(c, CANAL_FALHA)
                .setSmallIcon(R.drawable.ic_contas)
                .setContentTitle("Não deu para lançar")
                .setContentText("A compra continua na tela Entrada. Verifique a conexão.")
                .setAutoCancel(true)
                .build()
            runCatching { gerente.notify(TAG + "-falha", id + 100000, falha) }
            return
        }

        val confirmada = NotificationCompat.Builder(c, CANAL)
            .setSmallIcon(R.drawable.ic_contas)
            .setContentTitle("✓ Lançado: $resposta")
            .setContentText("Compra classificada e gravada no app.")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setTimeoutAfter(8000)
            .setAutoCancel(true)
            .build()
        runCatching { gerente.notify(TAG, id, confirmada) }
    }

    fun cancelar(c: Context, id: Int) {
        runCatching { NotificationManagerCompat.from(c).cancel(TAG, id) }
    }

    /** Notificação mínima para o serviço de escuta não ser morto em silêncio. */
    fun servicoAtivo(c: Context): Notification {
        criarCanais(c)
        return NotificationCompat.Builder(c, CANAL_FALHA)
            .setSmallIcon(R.drawable.ic_contas)
            .setContentTitle("Captura de compras ativa")
            .setContentText("Lendo apenas as notificações do banco.")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .build()
    }
}
