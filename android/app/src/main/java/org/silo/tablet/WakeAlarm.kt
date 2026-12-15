package org.silo.tablet

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import java.util.Calendar

/**
 * 평일 정해진 시각(기본 19:00)에 Silo 켜기 (책 자동 가져오기).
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
    fun hour(ctx: Context) = prefs(ctx).getInt("hour", 19)
    fun minute(ctx: Context) = prefs(ctx).getInt("minute", 0)

    fun set(ctx: Context, on: Boolean, hour: Int, minute: Int) {
        prefs(ctx).edit().putBoolean("on", on).putInt("hour", hour.coerceIn(0, 23)).putInt("minute", minute.coerceIn(0, 59)).apply()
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

    private fun launchIntent(ctx: Context): PendingIntent {
        val i = Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_WAKE, true)
        return PendingIntent.getActivity(ctx, REQ, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** 켜져 있으면 다음 평일 알람을 걸고, 꺼져 있으면 지운다 */
    fun schedule(ctx: Context) {
        val am = ctx.getSystemService(AlarmManager::class.java)
        val pi = launchIntent(ctx)
        am.cancel(pi)
        if (!isOn(ctx)) return
        val at = nextAt(Calendar.getInstance(), hour(ctx), minute(ctx)).timeInMillis
        try {
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) // 몇 분 늦을 수 있음
            } else {
                am.setAlarmClock(AlarmManager.AlarmClockInfo(at, pi), pi)
            }
        } catch (e: SecurityException) {
            Log.w("Silo", "알람을 걸지 못함", e)
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }
}

/** 기기를 다시 켜거나 앱을 업데이트하면 알람이 사라지므로 다시 건다 */
class WakeBoot : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (WakeAlarm.isOn(ctx)) WakeAlarm.schedule(ctx)
    }
}
