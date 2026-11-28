package br.com.dodo.contas.captura

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Cliente HTTP do servidor do app. Sem biblioteca externa: HttpURLConnection
 * basta para 5 requisições por dia e não engorda o APK.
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
        val motivo: String?
    )

    private fun iso(millis: Long): String {
        val formato = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSZ", Locale.US)
        formato.timeZone = TimeZone.getDefault()
        return formato.format(Date(millis))
    }

    private fun header(c: Context) = mapOf(
        "content-type" to "application/json; charset=utf-8",
        "accept" to "application/json",
        "x-device-token" to Config.token(c)
    )

    private fun chamar(c: Context, caminho: String, corpo: JSONObject): JSONObject? {
        var conexao: HttpURLConnection? = null
        return try {
            val url = URL(Config.servidor(c) + caminho)
            conexao = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 15000
                readTimeout = 20000
                doOutput = true
                header(c).forEach { (chave, valor) -> setRequestProperty(chave, valor) }
            }
            conexao.outputStream.use { it.write(corpo.toString().toByteArray(Charsets.UTF_8)) }

            val codigo = conexao.responseCode
            val texto = (if (codigo in 200..299) conexao.inputStream else conexao.errorStream)
                ?.bufferedReader()?.use { it.readText() } ?: ""
            if (codigo !in 200..299) {
                Config.anotar(c, "ultimo_erro", "HTTP $codigo: ${texto.take(200)}")
                return null
            }
            JSONObject(texto)
        } catch (erro: Exception) {
            Config.anotar(c, "ultimo_erro", erro.message ?: erro.javaClass.simpleName)
            null
        } finally {
            conexao?.disconnect()
        }
    }

    /** null = falha de rede ou servidor fora; o item continua na fila local. */
    fun registrar(c: Context, cap: Captura): Registro? {
        val corpo = JSONObject()
            .put("fonte", cap.pacote)
            .put("origem_id", cap.chave)
            .put("titulo", cap.titulo)
            .put("texto", cap.texto)
            .put("recebido_em", iso(cap.ocorrida))

        val resposta = chamar(c, "/api/v1/integracao/notificacao", corpo) ?: return null
        val donos = resposta.optJSONArray("donos")
        val listaDonos = buildList {
            if (donos != null) for (i in 0 until donos.length()) add(donos.optString(i))
        }
        return Registro(
            aceito = resposta.optBoolean("aceito", false),
            criado = resposta.optBoolean("criado", false),
            id = if (resposta.has("id") && !resposta.isNull("id")) resposta.optInt("id") else null,
            valor = if (resposta.has("valor") && !resposta.isNull("valor")) resposta.optDouble("valor") else null,
            estabelecimento = if (resposta.has("estabelecimento")) resposta.optString("estabelecimento") else null,
            ocorridaEm = if (resposta.has("ocorrida_em") && !resposta.isNull("ocorrida_em")) resposta.optString("ocorrida_em") else null,
            cartaoFinal = if (resposta.has("cartao_final") && !resposta.isNull("cartao_final")) resposta.optString("cartao_final") else null,
            donos = listaDonos,
            motivo = if (resposta.has("motivo")) resposta.optString("motivo") else null
        )
    }

    fun confirmar(c: Context, id: Int, corpo: JSONObject): Boolean {
        val resposta = chamar(c, "/api/v1/integracao/notificacao/$id/confirmar", corpo) ?: return false
        return resposta.optBoolean("success", false)
    }

    /** Teste de conexão da tela de ajustes. */
    fun testar(c: Context): String {
        var conexao: HttpURLConnection? = null
        return try {
            val url = URL(Config.servidor(c) + "/api/v1/integracao/notificacao/pendentes")
            conexao = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 10000
                readTimeout = 15000
                header(c).forEach { (chave, valor) -> setRequestProperty(chave, valor) }
            }
            val codigo = conexao.responseCode
            if (codigo == 200) "conectado" else "HTTP $codigo"
        } catch (erro: Exception) {
            erro.message ?: "falha de rede"
        } finally {
            conexao?.disconnect()
        }
    }

    private fun get(c: Context, caminho: String): JSONObject? {
        var conexao: HttpURLConnection? = null
        return try {
            val url = URL(Config.servidor(c) + caminho)
            conexao = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 15000
                readTimeout = 20000
                header(c).forEach { (chave, valor) -> setRequestProperty(chave, valor) }
            }
            val codigo = conexao.responseCode
            val texto = (if (codigo in 200..299) conexao.inputStream else conexao.errorStream)
                ?.bufferedReader()?.use { it.readText() } ?: ""
            if (codigo !in 200..299) {
                Config.anotar(c, "ultimo_erro", "HTTP $codigo ao listar pendentes")
                return null
            }
            JSONObject(texto)
        } catch (erro: Exception) {
            Config.anotar(c, "ultimo_erro", erro.message ?: erro.javaClass.simpleName)
            null
        } finally {
            conexao?.disconnect()
        }
    }

    /**
     * Compras que já estão na fila do servidor (capturadas antes da correção ou
     * com a pergunta dispensada). Permite classificar pelo celular sem abrir o web.
     */
    fun pendentes(c: Context): List<Registro>? {
        val resposta = get(c, "/api/v1/integracao/notificacao/pendentes") ?: return null
        val itens = resposta.optJSONArray("itens") ?: return emptyList()
        val donosJson = resposta.optJSONArray("donos")
        val donos = buildList {
            if (donosJson != null) for (i in 0 until donosJson.length()) add(donosJson.optString(i))
        }
        return buildList {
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
                        motivo = null
                    )
                )
            }
        }
    }
}
