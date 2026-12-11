package org.silo.tablet

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

/**
 * 교정이 도는 동안 앱을 내려도(유튜브를 봐도, 화면이 꺼져도) 멈추지 않게 붙잡아 두는 서비스.
 *
 * 안드로이드는 화면에서 내려간 앱을 얼마 뒤 얼리거나(멈춤) 끈다. 알림줄에 "Silo 교정 중"을 띄운
 * 포그라운드 서비스가 있으면 앱이 "일하는 중"으로 대접받아 얼지 않고 인터넷도 계속 쓴다.
 * 화면이 꺼져도 CPU가 잠들지 않게 부분 깨우기(PARTIAL_WAKE_LOCK)도 함께 쥔다.
 *
 * 패널이 교정을 시작할 때 start, 끝나거나 멈추면 stop (MainActivity "run.keep").
 * 웹뷰 쪽 처리(숨겨져도 보이는 것처럼, 렌더러 우선순위)는 MainActivity.keepRunning 이 한다.
 */
class RunService : Service() {
    private var lock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        running = true
        val n = runningNotice(this)
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTICE_RUN, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(NOTICE_RUN, n)
        if (lock == null) {
            lock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "silo:run")
                .apply { setReferenceCounted(false); acquire(12 * 3600 * 1000L) } // 아무리 길어도 12시간이면 놓음
        }
        // 앱이 꺼졌다가 시스템이 서비스만 되살리면 할 일이 없으므로 다시 시작하지 않음
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = false
        note = ""
        lock?.let { if (it.isHeld) it.release() }
        lock = null
        super.onDestroy()
    }

    // 최근 앱 목록에서 앱을 밀어 없애면 교정도 끝난 것: 알림도 치움
    override fun onTaskRemoved(rootIntent: Intent?) {
        stopSelf()
        super.onTaskRemoved(rootIntent)
    }

    companion object {
        const val CH_RUN = "silo_run"
        const val CH_DONE = "silo_done"           // 0.5.7까지 (소리 없이 조용히): 지움
        const val CH_ALARM = "silo_done_alarm"    // 0.5.8부터: 끝나면 소리·진동 (채널 중요도는 만든 뒤 못 바꾸므로 새 채널)
        const val NOTICE_RUN = 1
        const val NOTICE_DONE = 2

        fun channels(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CH_RUN, "교정 중 표시", NotificationManager.IMPORTANCE_LOW).apply {
                description = "교정이 도는 동안 앱을 내려도 멈추지 않게 알림줄에 띄워 둡니다"
                setShowBadge(false)
            })
            nm.deleteNotificationChannel(CH_DONE)
            nm.createNotificationChannel(NotificationChannel(CH_ALARM, "교정 끝 알림", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "교정이 끝나거나 멈추면 소리나 진동으로 알려 줍니다"
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 400, 200, 400)
                setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
                )
            })
        }

        /** 알림을 누르면 Silo 화면으로 돌아옴 (새로 켜지 않고 그대로) */
        private fun openApp(ctx: Context): PendingIntent = PendingIntent.getActivity(
            ctx, 0,
            Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        /** 알림줄 제목: 패널이 쪽마다 "5/15 교정 중"으로 바꿈 (run.note). 비어 있으면 "Silo 교정 중" */
        @Volatile var note = ""
        @Volatile var running = false

        fun runningNotice(ctx: Context): Notification {
            channels(ctx)
            return Notification.Builder(ctx, CH_RUN)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle(if (note.isBlank()) "Silo 교정 중" else "Silo $note")
                .setContentText("앱을 내려 둬도 계속 교정해요. 누르면 돌아가요.")
                .setContentIntent(openApp(ctx))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_PROGRESS)
                .apply { if (Build.VERSION.SDK_INT >= 31) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE) }
                .build()
        }

        /** 교정 중 알림의 글을 바꿈 ("5/15 교정 중"). 서비스가 돌 때만 */
        fun updateNote(ctx: Context, text: String) {
            note = text
            if (!running) return
            try { ctx.getSystemService(NotificationManager::class.java).notify(NOTICE_RUN, runningNotice(ctx)) } catch (_: SecurityException) {}
        }

        /**
         * 교정이 끝났을 때 한 번 소리·진동 알림. 화면을 보고 있을 때(foreground)는 잠깐 뒤 알림줄에서 저절로 사라짐.
         */
        fun doneNotice(ctx: Context, text: String, foreground: Boolean = false) {
            channels(ctx)
            val n = Notification.Builder(ctx, CH_ALARM)
                .setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle("Silo 교정이 끝났어요")
                .setContentText(text)
                .setStyle(Notification.BigTextStyle().bigText(text))
                .setContentIntent(openApp(ctx))
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_STATUS)
                .apply { if (foreground) setTimeoutAfter(10_000) }
                .build()
            try { ctx.getSystemService(NotificationManager::class.java).notify(NOTICE_DONE, n) } catch (_: SecurityException) {}
        }
    }
}
