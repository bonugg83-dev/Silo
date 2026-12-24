package org.silo.tablet

import android.app.ActivityOptions
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import java.util.Calendar

/**
 * 평일 정해진 시각(기본 19:00, 여러 개 가능)에 Silo 켜기 (책 자동 가져오기).
 * 패널 설정 → 작업 → "평일 19시에 Silo 켜기"를 켜면 platform.wake.set 으로 여기에 맡긴다.
 * 알람은 알람 시계 알람(setAlarmClock)이라 절전 중에도 제시간에 울리고, 울리면 MainActivity 를 EXTRA_WAKE 로 연다.
 * MainActivity 는 화면을 켜고(잠금 화면 위에도) 패널에 'wake'를 알리고, 다음 평일 알람을 다시 건다.
 * 기기를 다시 켜면 알람이 사라지므로 WakeBoot 가 다시 건다.
 * 안드로이드 10부터 뒤에 있는 앱은 화면을 마음대로 열 수 없어서, "다른 앱 위에 표시" 허락을 한 번 받는다(설정에서 켤 때).
 */
object WakeAlarm {
    const val EXTRA_WAKE = "org.silo.tablet.WAKE"
    private const val PREFS = "silo-wake"
    private const val REQ = 4119

    fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    fun isOn(ctx: Context) = prefs(ctx).getBoolean("on", false)

    /** 켜는 시각들 (시, 분). "times" 가 없으면 0.5.23까지 쓰던 한 시각(hour·minute) */
    fun times(ctx: Context): List<Pair<Int, Int>> {
        val p = prefs(ctx)
        val list = (p.getString("times", "") ?: "").split(",").mapNotNull { s ->
            val hm = s.split(":")
            val h = hm.getOrNull(0)?.toIntOrNull()
            val m = hm.getOrNull(1)?.toIntOrNull()
            if (h != null && m != null && h in 0..23 && m in 0..59) h to m else null
        }
        return list.ifEmpty { listOf(p.getInt("hour", 19) to p.getInt("minute", 0)) }
    }

    fun set(ctx: Context, on: Boolean, times: List<Pair<Int, Int>>) {
        val e = prefs(ctx).edit().putBoolean("on", on)
        if (times.isNotEmpty()) e.putString("times", times.joinToString(",") { "${it.first}:${it.second}" })
        e.apply()
        schedule(ctx)
    }

    /** 다음 평일 hour:minute (지금보다 뒤) */
    fun nextAt(now: Calendar, hour: Int, minute: Int): Calendar {
        val c = now.clone() as Calendar
        c.set(Calendar.HOUR_OF_DAY, hour); c.set(Calendar.MINUTE, minute); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0)
        if (!c.after(now)) c.add(Calendar.DAY_OF_MONTH, 1)
        while (c.get(Calendar.DAY_OF_WEEK) == Calendar.SATURDAY || c.get(Calendar.DAY_OF_WEEK) == Calendar.SUNDAY) c.add(Calendar.DAY_OF_MONTH, 1)
        return c
    }

    /**
     * Silo 화면을 여는 PendingIntent. 안드로이드 15(targetSdk 35)부터는 만든 앱이 "뒤에서 화면 열기" 권한을 넘겨준다고
     * 밝혀야 그 권한(다른 앱 위에 표시)이 쓰인다: setPendingIntentCreatorBackgroundActivityStartMode.
     * 0.5.13까지는 이걸 안 해서, 알람이 울려도 앱이 꺼져 있으면 화면이 열리지 않았다.
     */
    fun openPending(ctx: Context, req: Int = REQ): PendingIntent {
        val i = Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_WAKE, true)
        val opts = if (Build.VERSION.SDK_INT >= 34) ActivityOptions.makeBasic()
            .setPendingIntentCreatorBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED).toBundle() else null
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE, opts)
    }

    /** 알람이 울리면 WakeFire 가 받는다 (앱이 꺼져 있어도) */
    private fun firePending(ctx: Context): PendingIntent =
        PendingIntent.getBroadcast(ctx, REQ, Intent(ctx, WakeFire::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    /** 켜져 있으면 다음 평일 알람을 걸고, 꺼져 있으면 지운다 */
    fun schedule(ctx: Context) {
        val am = ctx.getSystemService(AlarmManager::class.java)
        val pi = firePending(ctx)
        am.cancel(pi)
        am.cancel(openPending(ctx)) // 0.5.12~0.5.13 에 건 예전 알람
        if (!isOn(ctx)) return
        // 가장 가까운 시각 하나만 건다. 울리면 WakeFire 가 그다음 것을 다시 건다
        val now = Calendar.getInstance()
        val at = times(ctx).minOf { (h, m) -> nextAt(now, h, m).timeInMillis }
        try {
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            } else {
                am.setAlarmClock(AlarmManager.AlarmClockInfo(at, openPending(ctx, REQ + 1)), pi)
            }
        } catch (e: SecurityException) {
            Log.w("Silo", "알람을 걸지 못함", e)
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }

    const val CH_WAKE = "silo_wake"
    const val NOTICE_WAKE = 3

    /**
     * 화면 열기가 막혀도 놓치지 않게 알림을 같이 띄운다: 전체 화면 알림(잠금 화면에서 화면을 켜고 Silo 를 엶)이 되면 그걸로,
     * 안 되면 소리·진동 알림을 눌러 열기. Silo 가 열리면 MainActivity 가 이 알림을 지운다.
     */
    fun notice(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CH_WAKE, "책 가져오기 시각", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "정한 시각에 Silo 를 켜서 책을 가져와요"
            enableVibration(true)
        })
        val open = openPending(ctx, REQ + 2)
        val n = Notification.Builder(ctx, CH_WAKE)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Silo 책 가져오기 시각이에요")
            .setContentText("화면이 안 열렸으면 눌러서 Silo 를 열어 주세요.")
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
            .setCategory(Notification.CATEGORY_ALARM)
            .setAutoCancel(true)
            .build()
        try { nm.notify(NOTICE_WAKE, n) } catch (e: SecurityException) { Log.w("Silo", "알림 못 띄움", e) }
    }
}

/** 알람이 울림: 다음 평일 알람을 걸고, Silo 화면을 열고(다른 앱 위에 표시 허락이 있으면 바로), 알림도 띄운다 */
class WakeFire : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        WakeAlarm.schedule(ctx)
        WakeAlarm.notice(ctx)
        try {
            ctx.startActivity(Intent(ctx, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(WakeAlarm.EXTRA_WAKE, true))
        } catch (e: Exception) {
            Log.w("Silo", "알람으로 화면을 열지 못함 (알림으로 대신)", e)
        }
    }
}

/** 기기를 다시 켜거나 앱을 업데이트하면 알람이 사라지므로 다시 건다 */
class WakeBoot : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (WakeAlarm.isOn(ctx)) WakeAlarm.schedule(ctx)
    }
}
