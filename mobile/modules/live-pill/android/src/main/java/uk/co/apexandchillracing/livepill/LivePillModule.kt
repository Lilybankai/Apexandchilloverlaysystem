package uk.co.apexandchillracing.livepill

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** One notification, by one tag. Its words are made in card.ts; nothing is decided here. */
private const val TAG = "apex-live-pill"
private const val ID = 4646

class Pill : Record {
  @Field val channelId: String = ""
  @Field val title: String = ""
  @Field val text: String = ""
  /** The opened card. */
  @Field val lines: String = ""
  /** What fits beside the clock: Android shows up to 7 characters. */
  @Field val chip: String = ""
  @Field val color: String = "#26bbf4"
  @Field val url: String = ""
  /** When the race clock runs out, epoch ms, or null for no clock. */
  @Field val endsAt: Double? = null
  @Field val timeoutMs: Double = 0.0
  /** False for the last word on a race that is over: an ordinary notification, no pill. */
  @Field val live: Boolean = true
}

/** "Take it off". The app sees that it has gone at the next update, and tells the server. */
class TakeOffReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    NotificationManagerCompat.from(context).cancel(TAG, ID)
  }
}

class LivePillModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("ApexLivePill")

    // Android 16. Before it there is no pill, and the drawn card is the better one.
    Function("supported") { Build.VERSION.SDK_INT >= 36 }

    Function("showing") { showing() }

    Function("post") { p: Pill -> post(p) }

    Function("cancel") { NotificationManagerCompat.from(context).cancel(TAG, ID) }
  }

  private fun showing() = NotificationManagerCompat.from(context).activeNotifications.any { it.tag == TAG && it.id == ID }

  private fun post(p: Pill) {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return
    val b = NotificationCompat.Builder(context, p.channelId)
      .setSmallIcon(smallIcon())
      .setContentTitle(p.title)
      .setContentText(p.text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(p.lines.ifEmpty { p.text }))
      .setColor(runCatching { Color.parseColor(p.color) }.getOrDefault(Color.CYAN))
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setOngoing(p.live)
      .setAutoCancel(!p.live)
      .setContentIntent(open(p.url))
    if (p.timeoutMs > 0) b.setTimeoutAfter(p.timeoutMs.toLong())
    if (p.live) {
      b.setRequestPromotedOngoing(true)
      if (p.chip.isNotEmpty()) b.setShortCriticalText(p.chip)
      b.addAction(0, "Take it off", takeOff())
    }
    val ends = p.endsAt?.toLong()
    if (p.live && ends != null && ends > System.currentTimeMillis()) {
      // The phone counts down by itself, so the clock is right between updates.
      b.setWhen(ends).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
    } else {
      b.setShowWhen(false)
    }
    // The driver can turn notifications off between the check and here.
    try { manager.notify(TAG, ID, b.build()) } catch (_: SecurityException) { }
  }

  private fun open(url: String): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return PendingIntent.getActivity(context, ID, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun takeOff(): PendingIntent =
    PendingIntent.getBroadcast(context, ID, Intent(context, TakeOffReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

  /** The white mark the expo-notifications plugin puts in the app. */
  @Suppress("DEPRECATION")
  private fun smallIcon(): Int {
    val info = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
    return info.metaData?.getInt("expo.modules.notifications.default_notification_icon", 0)?.takeIf { it != 0 } ?: info.icon
  }
}
