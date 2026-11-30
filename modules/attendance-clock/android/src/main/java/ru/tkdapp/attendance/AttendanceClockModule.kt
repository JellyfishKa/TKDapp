package ru.tkdapp.attendance

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ResultReceiver
import expo.modules.core.arguments.ReadableArguments
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.notifications.notifications.ArgumentsNotificationContentBuilder
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.service.NotificationsService

class AttendanceClockModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TkdAttendanceClock")
    AsyncFunction("scheduleFollowUp") { id: String, content: ReadableArguments, channel: String, dueAt: Double, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val request = NotificationRequest(id, ArgumentsNotificationContentBuilder(context).setPayload(content).build(), FollowUpTrigger(channel, dueAt.toLong()))
      NotificationsService.schedule(context, request, object : ResultReceiver(Handler(Looper.getMainLooper())) {
        override fun onReceiveResult(resultCode: Int, resultData: Bundle?) {
          if (resultCode == NotificationsService.SUCCESS_CODE) promise.resolve(id)
          else promise.reject("ERR_SCHEDULE_FOLLOW_UP", "Не удалось назначить ежедневное напоминание", null)
        }
      })
    }
  }
}
