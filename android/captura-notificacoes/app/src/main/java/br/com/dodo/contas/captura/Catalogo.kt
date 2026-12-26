package br.com.dodo.contas.captura

import org.json.JSONArray
import org.json.JSONObject

data class PacoteCatalogo(
    val id: String,
    val nome: String,
    val pacotes: List<String>,
    val destinoId: Int?,
    val destinoNome: String
)

/**
 * Catálogo devolvido pelo servidor: bancos disponíveis (com os pacotes Android de
 * cada um e o dono do banco) e o usuário padrão do aparelho. Guardado em JSON nas
 * preferências para a tela funcionar offline depois do primeiro carregamento.
 */
data class Catalogo(
    val usuarioPadraoId: Int?,
    val usuarioPadraoNome: String,
    val pacotes: List<PacoteCatalogo>
) {
    fun json(): String {
        val raiz = JSONObject()
        raiz.put("usuario_padrao_id", usuarioPadraoId ?: JSONObject.NULL)
        raiz.put("usuario_padrao_nome", usuarioPadraoNome)
        val lista = JSONArray()
        pacotes.forEach { p ->
            val item = JSONObject()
            item.put("id", p.id)
            item.put("nome", p.nome)
            item.put("pacotes", JSONArray(p.pacotes))
            item.put("destino_id", p.destinoId ?: JSONObject.NULL)
            item.put("destino_nome", p.destinoNome)
            lista.put(item)
        }
        raiz.put("pacotes", lista)
        return raiz.toString()
    }

    companion object {
        fun parse(texto: String?): Catalogo? {
            if (texto.isNullOrBlank()) return null
            return try {
                val raiz = JSONObject(texto)
                val lista = raiz.optJSONArray("pacotes") ?: JSONArray()
                val pacotes = buildList {
                    for (i in 0 until lista.length()) {
                        val item = lista.optJSONObject(i) ?: continue
                        val ids = item.optJSONArray("pacotes") ?: JSONArray()
                        val pacotesAndroid = buildList {
                            for (j in 0 until ids.length()) add(ids.optString(j))
                        }
                        add(
                            PacoteCatalogo(
                                id = item.optString("id"),
                                nome = item.optString("nome"),
                                pacotes = pacotesAndroid,
                                destinoId = if (item.isNull("destino_id")) null else item.optInt("destino_id"),
                                destinoNome = item.optString("destino_nome")
                            )
                        )
                    }
                }
                if (pacotes.isEmpty()) return null
                Catalogo(
                    usuarioPadraoId = if (raiz.isNull("usuario_padrao_id")) null else raiz.optInt("usuario_padrao_id"),
                    usuarioPadraoNome = raiz.optString("usuario_padrao_nome"),
                    pacotes = pacotes
                )
            } catch (erro: Exception) {
                null
            }
        }
    }
}
