package br.com.dodo.contas.captura

import android.content.Context
import android.net.Uri

/**
 * Configuração local do app: endereço do servidor, token do aparelho, banco
 * escolhido (com os pacotes Android dele) e o último catálogo recebido.
 *
 * O usuário destino NÃO fica aqui: ele é o dono do banco, decidido no servidor
 * (Santander -> Dodo, Nubank -> Vitoria). O app só mostra o nome que o catálogo
 * devolve. Nada de segredo embutido no APK.
 */
object Config {
    private const val PREFS = "captura"
    private const val PADRAO_SERVIDOR = "https://contas.dougllassillva.com.br"
    private const val CHAVE_PACOTES_LEGADO = "pacotes"

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun servidor(c: Context): String =
        (prefs(c).getString("servidor", PADRAO_SERVIDOR) ?: PADRAO_SERVIDOR)
            .trim().trimEnd('/').ifBlank { PADRAO_SERVIDOR }

    /** URL do site para o atalho do aviso: so https com host; senao null. */
    fun urlSite(c: Context): String? = try {
        val uri = Uri.parse("${servidor(c)}/?entrada=1")
        if (uri.scheme.equals("https", ignoreCase = true) && !uri.host.isNullOrBlank()) {
            uri.toString()
        } else {
            null
        }
    } catch (erro: Exception) {
        null
    }

    fun token(c: Context): String = (prefs(c).getString("token", "") ?: "").trim()

    fun salvarCredenciais(c: Context, servidor: String, token: String) {
        prefs(c).edit()
            .putString("servidor", servidor.trim().trimEnd('/'))
            .putString("token", token.trim())
            .apply()
    }

    /**
     * Migração do app antigo (campo texto livre "pacotes"): só roda quando a chave
     * EXISTIA. Instalação nova não tem a chave, e `Config.pacotes()` devolve vazio
     * de propósito (o listener não lê nada até escolher e salvar um banco).
     */
    fun migrarLegado(c: Context) {
        val p = prefs(c)
        if (p.contains("bancoId")) return
        if (!p.contains(CHAVE_PACOTES_LEGADO)) return
        val legado = p.getString(CHAVE_PACOTES_LEGADO, "")?.trim().orEmpty()
        if (legado.isEmpty()) return
        val pacotes = legado.split(',').map { it.trim() }.filter { it.isNotEmpty() }
        val santander = listOf("com.santander.app", "br.com.santander.way")
        if (pacotes.any { it in santander }) {
            salvarBanco(c, "santander", "Santander", pacotes, "")
        }
    }

    fun bancoId(c: Context): String {
        migrarLegado(c)
        return (prefs(c).getString("bancoId", "") ?: "").trim()
    }

    fun bancoNome(c: Context): String {
        migrarLegado(c)
        return (prefs(c).getString("bancoNome", "") ?: "").trim()
    }

    fun destinoNome(c: Context): String = (prefs(c).getString("bancoDestinoNome", "") ?: "").trim()

    /** Pacotes Android cuja notificação é lida: os do banco escolhido. */
    fun pacotes(c: Context): List<String> {
        migrarLegado(c)
        return (prefs(c).getString("bancoPacotes", "") ?: "")
            .split(',')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
    }

    fun salvarBanco(c: Context, id: String, nome: String, pacotes: List<String>, destinoNome: String) {
        prefs(c).edit()
            .putString("bancoId", id.trim())
            .putString("bancoNome", nome.trim())
            .putString("bancoPacotes", pacotes.joinToString(","))
            .putString("bancoDestinoNome", destinoNome.trim())
            .apply()
    }

    fun catalogoJson(c: Context): String = prefs(c).getString("catalogo", "") ?: ""

    fun salvarCatalogo(c: Context, json: String, usuarioPadraoNome: String) {
        prefs(c).edit()
            .putString("catalogo", json)
            .putString("usuarioPadraoNome", usuarioPadraoNome.trim())
            .apply()
    }

    fun usuarioPadraoNome(c: Context): String = (prefs(c).getString("usuarioPadraoNome", "") ?: "").trim()

    fun configurado(c: Context): Boolean =
        servidor(c).startsWith("http") && token(c).length >= 20

    /** Captura só está pronta com acesso (verificado na tela) + credencial + banco. */
    fun capturaPronta(c: Context): Boolean =
        configurado(c) && bancoId(c).isNotBlank() && pacotes(c).isNotEmpty()

    fun anotar(c: Context, chave: String, valor: String) {
        prefs(c).edit().putString(chave, valor).apply()
    }

    fun ler(c: Context, chave: String): String = prefs(c).getString(chave, "") ?: ""
}

/** Motivos de erro/descarte em português para a tela (código fica só na resposta). */
object Motivos {
    fun humanos(codigo: String?): String = when (codigo?.trim()?.lowercase()) {
        "nao_e_compra" -> "Aviso do banco ignorado: não parece compra"
        "fonte_nao_permitida" -> "Banco não configurado no servidor"
        "banco_invalido" -> "Banco inválido na configuração"
        "captura_nao_encontrada" -> "Compra não encontrada"
        "destino_nao_permitido" -> "Destino não permitido para este aparelho"
        "valor_obrigatorio" -> "Compra sem valor"
        "mes_fechado" -> "Mês fechado: reabra o mês para lançar"
        "ja_confirmada" -> "Compra já confirmada ou ignorada"
        "erro_interno" -> "Erro no servidor"
        null, "" -> "Motivo não informado"
        else -> codigo!!.replace('_', ' ').replaceFirstChar { it.uppercase() }
    }
}
