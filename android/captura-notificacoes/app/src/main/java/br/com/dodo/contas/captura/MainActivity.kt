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
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Tela de ajustes. Não tem tela de compras: a classificação acontece na
 * notificação e, no que sobrar, na tela Entrada do app web.
 *
 * Visual: AMOLED (preto puro), superfícies quase preto e elevação por fio de
 * 1px, no vocabulário do hedesign. Sem sombra, que em fundo preto desaparece.
 */
class MainActivity : Activity() {

    private lateinit var campoServidor: EditText
    private lateinit var campoToken: EditText
    private lateinit var campoPacotes: EditText
    private lateinit var pillAcesso: TextView
    private lateinit var mensagemTeste: TextView
    private lateinit var linhasStatus: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        campoServidor = findViewById(R.id.campoServidor)
        campoToken = findViewById(R.id.campoToken)
        campoPacotes = findViewById(R.id.campoPacotes)
        pillAcesso = findViewById(R.id.pillAcesso)
        mensagemTeste = findViewById(R.id.mensagemTeste)
        linhasStatus = findViewById(R.id.linhasStatus)

        campoServidor.setText(Config.servidor(this))
        campoToken.setText(Config.token(this))
        campoPacotes.setText(Config.pacotes(this).joinToString(","))

        findViewById<Button>(R.id.btnSalvar).setOnClickListener {
            Config.salvar(
                this,
                campoServidor.text.toString(),
                campoToken.text.toString(),
                campoPacotes.text.toString()
            )
            Uploader.agendarPeriodico(this)
            avisar("Configuração salva.")
            mostrarEstado()
        }

        findViewById<Button>(R.id.btnTestar).setOnClickListener {
            avisar("testando…")
            Thread {
                val resultado = Api.testar(applicationContext)
                runOnUiThread { avisar("Teste: $resultado") }
            }.start()
        }

        findViewById<Button>(R.id.btnAcesso).setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }

        findViewById<Button>(R.id.btnPendentes).setOnClickListener {
            avisar("buscando pendentes…")
            Thread {
                val pendentes = Api.pendentes(applicationContext)
                var publicadas = 0
                pendentes?.forEach { registro ->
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
                    val texto = when {
                        pendentes == null -> "não consegui falar com o servidor"
                        publicadas == 0 -> "nada pendente"
                        else -> "$publicadas pergunta(s) publicada(s)"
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

    private fun pedirPermissaoNotificacao() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
            }
        }
    }

    private fun quando(millis: String?): String {
        val valor = millis?.toLongOrNull() ?: return "nunca"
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

    private fun mostrarEstado() {
        val acesso = acessoLigado()
        pillAcesso.text = getString(if (acesso) R.string.pill_ligado else R.string.pill_desligado)
        pillAcesso.setBackgroundResource(if (acesso) R.drawable.bg_pill_ok else R.drawable.bg_pill_warn)
        pillAcesso.setTextColor(getColor(if (acesso) R.color.ok else R.color.warn))

        linhasStatus.removeAllViews()
        adicionarLinha("Servidor", if (Config.configurado(this)) Config.servidor(this) else "não configurado")
        adicionarLinha("Última captura lida", quando(Config.ler(this, "ultima_captura")))
        adicionarLinha("Último envio aceito", quando(Config.ler(this, "ultimo_envio")))
        adicionarLinha("Última pergunta na tela", quando(Config.ler(this, "ultima_pergunta")))
        adicionarLinha("Fila local", "${Spool.total(this)} compra(s)")

        val erro = Config.ler(this, "ultimo_erro")
        if (erro.isNotBlank()) adicionarLinha("Último erro", erro, R.color.danger)
        val ignorado = Config.ler(this, "ultimo_ignorado")
        if (ignorado.isNotBlank()) adicionarLinha("Ignorada pelo servidor", ignorado)
        val duplicado = Config.ler(this, "ultimo_duplicado")
        if (duplicado.isNotBlank()) adicionarLinha("Repetida", duplicado)
    }
}
