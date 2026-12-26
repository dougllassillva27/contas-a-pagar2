package br.com.dodo.contas.captura

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Tela de ajustes. Não tem tela de compras: a classificação acontece na
 * notificação e, no que sobrar, na tela Entrada do app web.
 *
 * Escolha única nesta tela: o BANCO lido. O usuário destino é o dono do banco
 * (registro no servidor), mostrado só como leitura ("As compras vão para: X").
 *
 * Visual: AMOLED (preto puro), superfícies quase preto e elevação por fio de
 * 1px, no vocabulário do hedesign. Sem sombra, que em fundo preto desaparece.
 */
class MainActivity : Activity() {

    private lateinit var campoServidor: EditText
    private lateinit var campoToken: EditText
    private lateinit var spinnerBanco: Spinner
    private lateinit var textoDestino: TextView
    private lateinit var pillAcesso: TextView
    private lateinit var mensagemTeste: TextView
    private lateinit var linhasStatus: LinearLayout

    private var catalogo: Catalogo? = null
    private var suprimindoSelecao = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        Config.migrarLegado(this)

        campoServidor = findViewById(R.id.campoServidor)
        campoToken = findViewById(R.id.campoToken)
        spinnerBanco = findViewById(R.id.spinnerBanco)
        textoDestino = findViewById(R.id.textoDestino)
        pillAcesso = findViewById(R.id.pillAcesso)
        mensagemTeste = findViewById(R.id.mensagemTeste)
        linhasStatus = findViewById(R.id.linhasStatus)

        campoServidor.setText(Config.servidor(this))
        campoToken.setText(Config.token(this))

        spinnerBanco.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (!suprimindoSelecao) atualizarTextoDestino()
            }

            override fun onNothingSelected(parent: AdapterView<*>?) {}
        }

        val emCache = Catalogo.parse(Config.catalogoJson(this))
        if (emCache != null) {
            popularBancos(emCache, Config.bancoId(this))
        } else {
            atualizarTextoDestino()
        }

        findViewById<Button>(R.id.btnSalvar).setOnClickListener {
            val servidor = campoServidor.text.toString()
            val token = campoToken.text.toString()
            Config.salvarCredenciais(this, servidor, token)
            carregarCatalogo(servidor, token, salvar = true)
        }

        findViewById<Button>(R.id.btnTestar).setOnClickListener {
            carregarCatalogo(
                campoServidor.text.toString(),
                campoToken.text.toString(),
                salvar = false
            )
        }

        findViewById<Button>(R.id.btnAcesso).setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }

        findViewById<Button>(R.id.btnPendentes).setOnClickListener {
            val bancoId = Config.bancoId(this)
            if (bancoId.isBlank()) {
                avisar("Escolha o banco e salve primeiro.")
                return@setOnClickListener
            }
            avisar("Buscando pendentes…")
            Thread {
                val pendentes = Api.pendentes(applicationContext, bancoId)
                var publicadas = 0
                val destinoNome = pendentes?.destinoNome?.takeIf { it.isNotBlank() }
                    ?: Config.destinoNome(applicationContext)
                pendentes?.itens?.forEach { registro ->
                    if (registro.id != null) {
                        Pergunta.mostrar(
                            applicationContext,
                            registro,
                            Captura(chave = "", pacote = "", titulo = "", texto = "", ocorrida = 0)
                        )
                        publicadas++
                    }
                }
                runOnUiThread {
                    val sufixo = if (destinoNome.isNotBlank()) " ($destinoNome)" else ""
                    val texto = when {
                        pendentes == null -> "Não consegui falar com o servidor"
                        publicadas == 0 -> "Nada pendente$sufixo"
                        else -> "$publicadas pergunta(s) publicada(s)$sufixo"
                    }
                    avisar(texto)
                    mostrarEstado()
                }
            }.start()
        }

        pedirPermissaoNotificacao()
        Pergunta.criarCanais(this)
        Uploader.agendarPeriodico(this)
        Uploader.agendar(this, urgente = false)
    }

    override fun onResume() {
        super.onResume()
        mostrarEstado()
    }

    /** Busca o catálogo com o servidor/token digitados (não os das preferências). */
    private fun carregarCatalogo(servidor: String, token: String, salvar: Boolean) {
        avisar(if (salvar) "Conectando…" else "Testando conexão…")
        Thread {
            val resultado = Api.obterCatalogo(applicationContext, servidor, token)
            runOnUiThread {
                when (resultado) {
                    is Api.ResultadoCatalogo.Ok -> {
                        val cat = resultado.catalogo
                        Config.salvarCatalogo(applicationContext, cat.json(), cat.usuarioPadraoNome)
                        val preferido = if (salvar) {
                            pacoteSelecionado()?.id ?: Config.bancoId(this)
                        } else {
                            Config.bancoId(this).ifBlank { pacoteSelecionado()?.id.orEmpty() }
                        }
                        popularBancos(cat, preferido)
                        if (salvar) {
                            val pacote = pacoteSelecionado()
                            if (pacote == null) {
                                avisar("Escolha o banco e salve.")
                            } else {
                                Config.salvarBanco(
                                    applicationContext,
                                    pacote.id,
                                    pacote.nome,
                                    pacote.pacotes,
                                    pacote.destinoNome
                                )
                                Uploader.agendarPeriodico(applicationContext)
                                avisar("Configuração salva.")
                            }
                        } else {
                            avisar("Teste: conectado")
                        }
                    }
                    Api.ResultadoCatalogo.TokenRecusado -> avisar("Token recusado pelo servidor")
                    Api.ResultadoCatalogo.SemCatalogo -> avisar("Servidor sem catálogo: atualize o servidor")
                    Api.ResultadoCatalogo.Falha -> avisar("Sem conexão com o servidor")
                }
                mostrarEstado()
            }
        }.start()
    }

    private fun popularBancos(cat: Catalogo, idPreferido: String) {
        catalogo = cat
        suprimindoSelecao = true
        val nomes = cat.pacotes.map { it.nome.ifBlank { it.id } }
        val adaptador = ArrayAdapter(this, android.R.layout.simple_spinner_item, nomes)
        adaptador.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        spinnerBanco.adapter = adaptador
        val alvo = cat.pacotes.indexOfFirst { it.id == idPreferido }
        spinnerBanco.setSelection(if (alvo >= 0) alvo else 0, false)
        suprimindoSelecao = false
        atualizarTextoDestino()
    }

    private fun pacoteSelecionado(): PacoteCatalogo? {
        val cat = catalogo ?: return null
        return cat.pacotes.getOrNull(spinnerBanco.selectedItemPosition)
    }

    private fun atualizarTextoDestino() {
        val pacote = pacoteSelecionado()
        textoDestino.text = if (pacote == null) {
            getString(R.string.destino_indefinido)
        } else {
            getString(R.string.destino_formato, pacote.destinoNome.ifBlank { "-" })
        }
    }

    private fun pedirPermissaoNotificacao() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
            }
        }
    }

    private fun quando(millis: String?): String {
        val valor = millis?.toLongOrNull() ?: return "Nunca"
        return SimpleDateFormat("dd/MM HH:mm", Locale.getDefault()).format(Date(valor))
    }

    private fun acessoLigado(): Boolean = try {
        val habilitados = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: ""
        habilitados.contains(packageName)
    } catch (erro: Exception) {
        false
    }

    private fun avisar(texto: String) {
        mensagemTeste.text = texto
        mensagemTeste.visibility = View.VISIBLE
        val conectado = texto.contains("conectado", ignoreCase = true)
        mensagemTeste.setTextColor(getColor(if (conectado) R.color.ok else R.color.muted))
    }

    private fun dp(valor: Int): Int = (valor * resources.displayMetrics.density).toInt()

    /** Linha de rótulo e valor, separada por fio de 1px. */
    private fun adicionarLinha(rotulo: String, valor: String, corValor: Int = R.color.ink_soft) {
        val linha = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(11), 0, dp(11))
        }
        val esquerda = TextView(this).apply {
            text = rotulo
            setTextColor(getColor(R.color.muted))
            textSize = 13f
        }
        val direita = TextView(this).apply {
            text = valor
            setTextColor(getColor(corValor))
            textSize = 13.5f
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            gravity = Gravity.END
            setPadding(dp(12), 0, 0, 0)
        }
        linha.addView(esquerda, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        linha.addView(direita, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        linhasStatus.addView(linha)

        linhasStatus.addView(
            View(this).apply { setBackgroundColor(getColor(R.color.line)) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1))
        )
    }

    private fun formatarEvento(bruto: String): String {
        val partes = bruto.split("|", limit = 2)
        if (partes.size == 2) return "${quando(partes[0])} · ${partes[1]}"
        return Motivos.humanos(bruto)
    }

    private fun mostrarEstado() {
        val acesso = acessoLigado()
        val pronto = Config.capturaPronta(this)
        when {
            !acesso -> {
                pillAcesso.text = getString(R.string.pill_desligado)
                pillAcesso.setBackgroundResource(R.drawable.bg_pill_warn)
                pillAcesso.setTextColor(getColor(R.color.warn))
            }
            !pronto -> {
                pillAcesso.text = getString(R.string.pill_parado)
                pillAcesso.setBackgroundResource(R.drawable.bg_pill_warn)
                pillAcesso.setTextColor(getColor(R.color.warn))
            }
            else -> {
                pillAcesso.text = getString(R.string.pill_ligado)
                pillAcesso.setBackgroundResource(R.drawable.bg_pill_ok)
                pillAcesso.setTextColor(getColor(R.color.ok))
            }
        }

        linhasStatus.removeAllViews()
        adicionarLinha("Versão", getString(R.string.versao_app))
        adicionarLinha("Servidor", if (Config.configurado(this)) Config.servidor(this) else "Não configurado")
        adicionarLinha("Banco", Config.bancoNome(this).ifBlank { "Não escolhido" })
        adicionarLinha("Destino", Config.destinoNome(this).ifBlank { "Não definido" })

        val motivoParada = when {
            !acesso -> ""
            !Config.configurado(this) -> "Configure servidor e token"
            Config.bancoId(this).isBlank() || Config.pacotes(this).isEmpty() -> "Escolha o banco e salve"
            else -> ""
        }
        if (motivoParada.isNotBlank()) adicionarLinha("Captura parada", motivoParada, R.color.warn)

        adicionarLinha("Última captura lida", quando(Config.ler(this, "ultima_captura")))
        adicionarLinha("Último envio aceito", quando(Config.ler(this, "ultimo_envio")))
        adicionarLinha("Última pergunta na tela", quando(Config.ler(this, "ultima_pergunta")))
        adicionarLinha("Fila local", "${Spool.total(this)} compra(s)")

        val tokenRecusado = Config.ler(this, "token_recusado")
        if (tokenRecusado.isNotBlank()) adicionarLinha("Token recusado", quando(tokenRecusado), R.color.danger)
        val erro = Config.ler(this, "ultimo_erro")
        if (erro.isNotBlank()) adicionarLinha("Último erro", erro, R.color.danger)
        val ignorado = Config.ler(this, "ultimo_ignorado")
        if (ignorado.isNotBlank()) adicionarLinha("Última ignorada", formatarEvento(ignorado))
        val duplicado = Config.ler(this, "ultimo_duplicado")
        if (duplicado.isNotBlank()) adicionarLinha("Última repetida", duplicado)
        val descarte = Config.ler(this, "ultimo_descarte")
        if (descarte.isNotBlank()) adicionarLinha("Último descarte", formatarEvento(descarte), R.color.warn)
    }
}
