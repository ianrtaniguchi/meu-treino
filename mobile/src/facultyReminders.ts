import * as Notifications from 'expo-notifications'
import type { FacultyDeadline } from '../../src/lib/faculty'

export async function replaceFacultyDeadlineReminders(deadline: FacultyDeadline, course: string, previousIds: string[] = []) {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync()
  const localIds = new Set(scheduled.map(item => item.identifier))
  await Promise.all(previousIds.filter(id => localIds.has(id)).map(id => Notifications.cancelScheduledNotificationAsync(id)))
  if (deadline.status !== 'pendente' || !(await Notifications.getPermissionsAsync()).granted) return []
  const date = new Date(deadline.date + 'T' + deadline.time + ':00-03:00')
  const dates = [new Date(date.getTime() - 172_800_000), date]
  return Promise.all(dates.filter(value => value.getTime() > Date.now()).map(value =>
    Notifications.scheduleNotificationAsync({
      content: { title: deadline.type + ' · ' + course, body: course },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: value },
    }),
  ))
}
