package br.com.dodo.contas.captura

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import org.json.JSONObject

/**
 * Recebe o toque nos botões da pergunta (dono) e a resposta digitada no ✎.
 * O trabalho de rede roda em thread própria com goAsync(): o sistema mata o
 * receiver em ~10 s e a resposta digitada não pode se perder nesse meio.
 */
class Acoes : BroadcastReceiver() {

    override fun onReceive(contexto: Context, intent: Intent) {
        if (intent.action != Pergunta.ACAO) return
        val id = intent.getIntExtra(Pergunta.EXTRA_ID, 0)
        if (id <= 0) return

        val dono = intent.getStringExtra(Pergunta.EXTRA_DONO)
        val digitado = RemoteInput.getResultsFromIntent(intent)
            ?.getCharSequence(Pergunta.KEY_REPLY)
            ?.toString()
            ?.trim()

        val pendente = goAsync()
        val app = contexto.applicationContext

        Thread {
            try {
                val corpo = JSONObject()
                val rotulo = when {
                    !digitado.isNullOrEmpty() -> {
                        corpo.put("resposta", digitado)
                        digitado
                    }
                    !dono.isNullOrEmpty() -> {
                        corpo.put("terceiro", dono)
                        dono
                    }
                    else -> "?"
                }

                val ok = Api.confirmar(app, id, corpo)
                Pergunta.marcarConfirmada(app, id, rotulo, ok)
            } catch (erro: Exception) {
                Config.anotar(app, "ultimo_erro", erro.message ?: "falha ao confirmar")
                Pergunta.marcarConfirmada(app, id, "erro", false)
            } finally {
                pendente.finish()
            }
        }.start()
    }
}
