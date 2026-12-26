package br.com.dodo.contas.captura

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Cliente HTTP do servidor do app. Sem biblioteca externa: HttpURLConnection
 * basta para 5 requisições por dia e não engorda o APK.
 *
 * Diferencia status: 2xx ok, 401 token recusado, 4xx do item é definitivo (o
 * Uploader descarta o item da fila local e registra o motivo) e 5xx/rede volta
 * como falha transitória para tentar de novo.
 */
object Api {

    data class Registro(
        val aceito: Boolean,
        val criado: Boolean,
        val id: Int?,
        val valor: Double?,
        val estabelecimento: String?,
        val ocorridaEm: String?,
        val cartaoFinal: String?,
        val donos: List<String>,
        val motivo: String?,
        val destinoNome: String? = null
    )

    sealed class Envio {
        data class Ok(val registro: Registro?) : Envio()
        data class Definitivo(val status: Int, val motivo: String?) : Envio()
        object TokenRecusado : Envio()
        object Falha : Envio()
    }

    sealed class ResultadoCatalogo {
        data class Ok(val catalogo: Catalogo) : ResultadoCatalogo()
        object TokenRecusado : ResultadoCatalogo()
        object SemCatalogo : ResultadoCatalogo()
        object Falha : ResultadoCatalogo()
    }

    data class Pendentes(val itens: List<Registro>, val destinoNome: String?)

    private data class Resposta(val status: Int, val corpo: JSONObject?)

    private fun iso(millis: Long): String {
        val formato = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSZ", Locale.US)
        formato.timeZone = TimeZone.getDefault()
        return formato.format(Date(millis))
    }

    private fun requisitar(
        c: Context,
        servidor: String,
        token: String,
        caminho: String,
        metodo: String,
        corpo: JSONObject?
    ): Resposta? {
        var conexao: HttpURLConnection? = null
        return try {
            val url = URL(servidor.trim().trimEnd('/') + caminho)
            conexao = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = metodo
                connectTimeout = 15000
                readTimeout = 20000
                setRequestProperty("content-type", "application/json; charset=utf-8")
                setRequestProperty("accept", "application/json")
                setRequestProperty("x-device-token", token)
                if (corpo != null) doOutput = true
            }
            if (corpo != null) {
                conexao.outputStream.use { it.write(corpo.toString().toByteArray(Charsets.UTF_8)) }
            }
            val codigo = conexao.responseCode
            val texto = (if (codigo in 200..299) conexao.inputStream else conexao.errorStream)
                ?.bufferedReader()?.use { it.readText() } ?: ""
            val json = runCatching { JSONObject(texto) }.getOrNull()
            Resposta(codigo, json)
        } catch (erro: Exception) {
            Config.anotar(c, "ultimo_erro", erro.message ?: erro.javaClass.simpleName)
            null
        } finally {
            conexao?.disconnect()
        }
    }

    private fun parseRegistro(resposta: JSONObject?): Registro? {
        if (resposta == null) return null
        val donos = resposta.optJSONArray("donos")
        val listaDonos = buildList {
            if (donos != null) for (i in 0 until donos.length()) add(donos.optString(i))
        }
        val destino = resposta.optJSONObject("destino")
        return Registro(
            aceito = resposta.optBoolean("aceito", false),
            criado = resposta.optBoolean("criado", false),
            id = if (resposta.has("id") && !resposta.isNull("id")) resposta.optInt("id") else null,
            valor = if (resposta.has("valor") && !resposta.isNull("valor")) resposta.optDouble("valor") else null,
            estabelecimento = resposta.optString("estabelecimento").takeIf { it.isNotBlank() },
            ocorridaEm = if (resposta.has("ocorrida_em") && !resposta.isNull("ocorrida_em")) resposta.optString("ocorrida_em") else null,
            cartaoFinal = if (resposta.has("cartao_final") && !resposta.isNull("cartao_final")) resposta.optString("cartao_final") else null,
            donos = listaDonos,
            motivo = if (resposta.has("motivo")) resposta.optString("motivo") else null,
            destinoNome = destino?.optString("nome")?.takeIf { it.isNotBlank() }
        )
    }

    /** Registra a captura e classifica o resultado por status HTTP. */
    fun registrar(c: Context, cap: Captura): Envio {
        val corpo = JSONObject()
            .put("fonte", cap.pacote)
            .put("origem_id", cap.chave)
            .put("titulo", cap.titulo)
            .put("texto", cap.texto)
            .put("recebido_em", iso(cap.ocorrida))

        val resposta = requisitar(c, Config.servidor(c), Config.token(c), "/api/v1/integracao/notificacao", "POST", corpo)
            ?: return Envio.Falha
        return when {
            resposta.status in 200..299 -> Envio.Ok(parseRegistro(resposta.corpo))
            resposta.status == 401 -> Envio.TokenRecusado
            resposta.status in 400..499 -> Envio.Definitivo(
                resposta.status,
                resposta.corpo?.optString("error")?.takeIf { it.isNotBlank() }
            )
            else -> Envio.Falha
        }
    }

    fun confirmar(c: Context, id: Int, corpo: JSONObject): Boolean {
        val resposta = requisitar(
            c,
            Config.servidor(c),
            Config.token(c),
            "/api/v1/integracao/notificacao/$id/confirmar",
            "POST",
            corpo
        ) ?: return false
        val ok = resposta.status in 200..299 && resposta.corpo?.optBoolean("success", false) == true
        if (!ok) {
            val motivo = resposta.corpo?.optString("error")?.takeIf { it.isNotBlank() }
            Config.anotar(c, "ultimo_erro", "confirmar: HTTP ${resposta.status} ${motivo ?: ""}".trim())
        }
        return ok
    }

    /** Catálogo (bancos + dono de cada banco + usuário padrão do aparelho). */
    fun obterCatalogo(c: Context, servidor: String, token: String): ResultadoCatalogo {
        val resposta = requisitar(c, servidor, token, "/api/v1/integracao/notificacao/catalogo", "GET", null)
            ?: return ResultadoCatalogo.Falha
        return when {
            resposta.status in 200..299 -> {
                val corpo = resposta.corpo ?: return ResultadoCatalogo.Falha
                val padrao = corpo.optJSONObject("aparelho")?.optJSONObject("usuario_padrao")
                val pacotesJson = corpo.optJSONArray("pacotes") ?: JSONArray()
                val lista = buildList {
                    for (i in 0 until pacotesJson.length()) {
                        val item = pacotesJson.optJSONObject(i) ?: continue
                        val ids = item.optJSONArray("pacotes") ?: JSONArray()
                        val pacotesAndroid = buildList {
                            for (j in 0 until ids.length()) add(ids.optString(j))
                        }
                        val destino = item.optJSONObject("destino")
                        add(
                            PacoteCatalogo(
                                id = item.optString("id"),
                                nome = item.optString("nome"),
                                pacotes = pacotesAndroid,
                                destinoId = if (destino != null && !destino.isNull("id")) destino.optInt("id") else null,
                                destinoNome = destino?.optString("nome") ?: ""
                            )
                        )
                    }
                }
                if (lista.isEmpty()) return ResultadoCatalogo.Falha
                ResultadoCatalogo.Ok(
                    Catalogo(
                        usuarioPadraoId = if (padrao != null && !padrao.isNull("id")) padrao.optInt("id") else null,
                        usuarioPadraoNome = padrao?.optString("nome") ?: "",
                        pacotes = lista
                    )
                )
            }
            resposta.status == 401 -> ResultadoCatalogo.TokenRecusado
            resposta.status == 404 -> ResultadoCatalogo.SemCatalogo
            else -> ResultadoCatalogo.Falha
        }
    }

    /** Teste de conexão da tela de ajustes (usa o catálogo com o que está nos campos). */
    fun testar(c: Context, servidor: String, token: String): String =
        when (obterCatalogo(c, servidor, token)) {
            is ResultadoCatalogo.Ok -> "conectado"
            ResultadoCatalogo.TokenRecusado -> "Token recusado pelo servidor"
            ResultadoCatalogo.SemCatalogo -> "Servidor sem catálogo: atualize o servidor"
            ResultadoCatalogo.Falha -> "Sem conexão com o servidor"
        }

    /**
     * Compras que já estão na fila do servidor (capturadas antes da correção ou
     * com a pergunta dispensada). `bancoId` define a fila do dono do banco.
     */
    fun pendentes(c: Context, bancoId: String): Pendentes? {
        val caminho = "/api/v1/integracao/notificacao/pendentes" +
            if (bancoId.isNotBlank()) "?banco=" + URLEncoder.encode(bancoId, "UTF-8") else ""
        val resposta = requisitar(c, Config.servidor(c), Config.token(c), caminho, "GET", null) ?: return null
        if (resposta.status !in 200..299) {
            Config.anotar(c, "ultimo_erro", "HTTP ${resposta.status} ao listar pendentes")
            return null
        }
        val corpo = resposta.corpo ?: return null
        val itens = corpo.optJSONArray("itens") ?: JSONArray()
        val donosJson = corpo.optJSONArray("donos")
        val donos = buildList {
            if (donosJson != null) for (i in 0 until donosJson.length()) add(donosJson.optString(i))
        }
        val destinoNome = corpo.optJSONObject("destino")?.optString("nome")?.takeIf { it.isNotBlank() }
        val lista = buildList {
            for (i in 0 until itens.length()) {
                val item = itens.optJSONObject(i) ?: continue
                add(
                    Registro(
                        aceito = true,
                        criado = true,
                        id = item.optInt("id"),
                        valor = if (item.isNull("valor")) null else item.optDouble("valor"),
                        estabelecimento = item.optString("estabelecimento").takeIf { it.isNotBlank() },
                        ocorridaEm = item.optString("ocorrida_em").takeIf { it.isNotBlank() },
                        cartaoFinal = item.optString("cartao_final").takeIf { it.isNotBlank() },
                        donos = donos,
                        motivo = null,
                        destinoNome = destinoNome
                    )
                )
            }
        }
        return Pendentes(lista, destinoNome)
    }
}
