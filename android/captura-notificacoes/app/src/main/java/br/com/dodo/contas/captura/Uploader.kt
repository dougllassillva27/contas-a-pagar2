package br.com.dodo.contas.captura

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Sobe a fila local para o servidor. Roda em duas situações: logo depois de uma
 * captura (urgente) e a cada 30 min como rede de segurança (fila que sobrou de
 * um período sem rede).
 */
class UploadWorker(contexto: Context, params: WorkerParameters) : CoroutineWorker(contexto, params) {

    override suspend fun doWork(): Result {
        val contexto = applicationContext
        if (!Config.configurado(contexto)) return Result.success()

        val pendentes = Spool.listar(contexto)
        for (captura in pendentes) {
            val registro = Api.registrar(contexto, captura)
            if (registro == null) {
                // Servidor fora ou sem rede: tenta de novo depois.
                return Result.retry()
            }
            Spool.remover(contexto, captura)
            Config.anotar(contexto, "ultimo_envio", System.currentTimeMillis().toString())

            when {
                !registro.aceito -> Config.anotar(contexto, "ultimo_ignorado", registro.motivo ?: "?")
                registro.id == null -> Config.anotar(contexto, "ultimo_duplicado", "já existia no servidor")
                registro.criado -> Pergunta.mostrar(contexto, registro, captura)
                else -> Config.anotar(contexto, "ultimo_duplicado", "reenvio do aparelho")
            }
        }
        return Result.success()
    }

    companion object {
        private const val IMEDIATO = "captura-imediata"
        private const val PERIODICO = "captura-periodica"

        fun agendar(contexto: Context, urgente: Boolean) {
            val trabalho = OneTimeWorkRequestBuilder<UploadWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()

            WorkManager.getInstance(contexto)
                .enqueueUniqueWork(IMEDIATO, ExistingWorkPolicy.APPEND_OR_REPLACE, trabalho)

            if (urgente) agendarPeriodico(contexto)
        }

        fun agendarPeriodico(contexto: Context) {
            val periodico = PeriodicWorkRequestBuilder<UploadWorker>(30, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(contexto)
                .enqueueUniquePeriodicWork(PERIODICO, ExistingPeriodicWorkPolicy.KEEP, periodico)
        }
    }
}

/** Nome curto usado pelos pontos de chamada (listener e tela de ajustes). */
object Uploader {
    fun agendar(contexto: Context, urgente: Boolean) = UploadWorker.agendar(contexto, urgente)
    fun agendarPeriodico(contexto: Context) = UploadWorker.agendarPeriodico(contexto)
}
