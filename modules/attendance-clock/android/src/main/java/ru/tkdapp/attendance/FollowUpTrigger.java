package ru.tkdapp.attendance;

import android.os.Bundle;
import android.os.Parcel;
import android.os.Parcelable;
import expo.modules.notifications.notifications.interfaces.SchedulableNotificationTrigger;
import java.util.Calendar;
import java.util.Date;

/** The first summary follows the lesson's calendar day. Every later occurrence stays at 20:00 local time. */
public final class FollowUpTrigger implements SchedulableNotificationTrigger {
  private static final long serialVersionUID = 1L;
  private final String channel;
  private final long dueAt;

  public FollowUpTrigger(String channel, long dueAt) {
    this.channel = channel;
    this.dueAt = dueAt;
  }

  @Override public String getNotificationChannel() { return channel; }

  @Override public Bundle toBundle() {
    Bundle bundle = new Bundle();
    bundle.putString("channelId", channel);
    bundle.putString("type", "daily");
    bundle.putInt("hour", 20);
    bundle.putInt("minute", 0);
    return bundle;
  }

  @Override public Date nextTriggerDate() {
    long now = System.currentTimeMillis();
    Calendar first = evening(dueAt);
    first.add(Calendar.DAY_OF_MONTH, 1);
    Calendar next = evening(now);
    if (next.getTimeInMillis() <= now) next.add(Calendar.DAY_OF_MONTH, 1);
    return new Date(Math.max(first.getTimeInMillis(), next.getTimeInMillis()));
  }

  private static Calendar evening(long time) {
    Calendar value = Calendar.getInstance();
    value.setTimeInMillis(time);
    value.set(Calendar.HOUR_OF_DAY, 20);
    value.set(Calendar.MINUTE, 0);
    value.set(Calendar.SECOND, 0);
    value.set(Calendar.MILLISECOND, 0);
    return value;
  }

  @Override public int describeContents() { return 0; }

  @Override public void writeToParcel(Parcel dest, int flags) {
    dest.writeString(channel);
    dest.writeLong(dueAt);
  }

  public static final Parcelable.Creator<FollowUpTrigger> CREATOR = new Parcelable.Creator<FollowUpTrigger>() {
    @Override public FollowUpTrigger createFromParcel(Parcel in) {
      return new FollowUpTrigger(in.readString(), in.readLong());
    }
    @Override public FollowUpTrigger[] newArray(int size) { return new FollowUpTrigger[size]; }
  };
}
