package br.com.dodo.contas.captura

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

data class Captura(
    val chave: String,
    val pacote: String,
    val titulo: String,
    val texto: String,
    val ocorrida: Long
)

/**
 * Fila local em disco. Grava ANTES de qualquer chamada de rede: o Android pode
 * matar o processo entre a notificação e o envio, e compra perdida é dinheiro
 * que o dono não vê.
 */
object Spool {
    private const val DIR = "spool"

    private fun dir(c: Context): File = File(c.filesDir, DIR).apply { mkdirs() }

    private fun nome(chave: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(chave.toByteArray())
        return digest.joinToString("") { "%02x".format(it) }.take(40) + ".json"
    }

    fun enfileirar(c: Context, cap: Captura) {
        val json = JSONObject()
            .put("chave", cap.chave)
            .put("pacote", cap.pacote)
            .put("titulo", cap.titulo)
            .put("texto", cap.texto)
            .put("ocorrida", cap.ocorrida)
        File(dir(c), nome(cap.chave)).writeText(json.toString())
    }

    fun listar(c: Context): List<Captura> =
        (dir(c).listFiles() ?: emptyArray())
            .sortedBy { it.lastModified() }
            .mapNotNull { arquivo ->
                runCatching {
                    val json = JSONObject(arquivo.readText())
                    Captura(
                        chave = json.getString("chave"),
                        pacote = json.getString("pacote"),
                        titulo = json.optString("titulo"),
                        texto = json.optString("texto"),
                        ocorrida = json.optLong("ocorrida")
                    )
                }.getOrNull()
            }

    fun remover(c: Context, cap: Captura) {
        File(dir(c), nome(cap.chave)).delete()
    }

    fun total(c: Context): Int = dir(c).listFiles()?.size ?: 0
}
