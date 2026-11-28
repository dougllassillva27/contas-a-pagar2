package br.com.dodo.contas.captura

import android.content.Context

/**
 * Configuração local do app: endereço do servidor, token do aparelho e quais
 * pacotes podem ser lidos. Nada de segredo embutido no APK.
 */
object Config {
    private const val PREFS = "captura"
    private const val PADRAO_SERVIDOR = "https://contas.dougllassillva.com.br"
    const val PADRAO_PACOTES = "com.santander.app,br.com.santander.way"

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun servidor(c: Context): String =
        (prefs(c).getString("servidor", PADRAO_SERVIDOR) ?: PADRAO_SERVIDOR).trimEnd('/')

    fun token(c: Context): String = (prefs(c).getString("token", "") ?: "").trim()

    fun pacotes(c: Context): List<String> =
        (prefs(c).getString("pacotes", PADRAO_PACOTES) ?: PADRAO_PACOTES)
            .split(',')
            .map { it.trim() }
            .filter { it.isNotEmpty() }

    fun salvar(c: Context, servidor: String, token: String, pacotes: String) {
        prefs(c).edit()
            .putString("servidor", servidor.trim().trimEnd('/'))
            .putString("token", token.trim())
            .putString("pacotes", pacotes.trim())
            .apply()
    }

    fun configurado(c: Context): Boolean =
        servidor(c).startsWith("http") && token(c).length >= 20

    fun anotar(c: Context, chave: String, valor: String) {
        prefs(c).edit().putString(chave, valor).apply()
    }

    fun ler(c: Context, chave: String): String = prefs(c).getString(chave, "") ?: ""
}
