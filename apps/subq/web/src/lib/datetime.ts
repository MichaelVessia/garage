import {
  formatInstantForDateTimeInput,
  parseDateTimeInputInTimezone,
  projectInstantToCalendarDate,
} from '@garage/subq-domain/Calendar'
import type { CalendarDate, IanaTimezone } from '@garage/subq-domain/Calendar'
import * as DateTime from 'effect/DateTime'
import * as Function from 'effect/Function'
import type * as Option from 'effect/Option'

export const fromLocalDatetimeString: {
  (timezone: IanaTimezone): (value: string) => Option.Option<DateTime.Utc>
  (value: string, timezone: IanaTimezone): Option.Option<DateTime.Utc>
} = Function.dual(2, (value: string, timezone: IanaTimezone): Option.Option<DateTime.Utc> =>
  parseDateTimeInputInTimezone(value, timezone)
)

export const utcToLocalDatetimeString: {
  (timezone: IanaTimezone): (instant: DateTime.Utc) => string
  (instant: DateTime.Utc, timezone: IanaTimezone): string
} = Function.dual(2, (instant: DateTime.Utc, timezone: IanaTimezone): string =>
  formatInstantForDateTimeInput(instant, timezone)
)

export const utcToLocalDateString: {
  (timezone: IanaTimezone): (instant: DateTime.Utc) => CalendarDate
  (instant: DateTime.Utc, timezone: IanaTimezone): CalendarDate
} = Function.dual(2, (instant: DateTime.Utc, timezone: IanaTimezone): CalendarDate =>
  projectInstantToCalendarDate(instant, timezone)
)

export const epochToDate = (milliseconds: number): Date => DateTime.toDate(DateTime.makeUnsafe(milliseconds))

export const dateToCalendarDate: {
  (timezone: IanaTimezone): (date: Date) => CalendarDate
  (date: Date, timezone: IanaTimezone): CalendarDate
} = Function.dual(2, (date: Date, timezone: IanaTimezone): CalendarDate =>
  projectInstantToCalendarDate(DateTime.makeUnsafe(date), timezone)
)

export const calendarDateToDate = (date: CalendarDate): Date => DateTime.toDate(DateTime.makeUnsafe(date))

export const formatDateTime: {
  (timezone: IanaTimezone): (instant: DateTime.Utc) => string
  (instant: DateTime.Utc, timezone: IanaTimezone): string
} = Function.dual(2, (instant: DateTime.Utc, timezone: IanaTimezone): string =>
  new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  }).format(DateTime.toDate(instant))
)

export const formatDate = (date: CalendarDate): string =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(calendarDateToDate(date))

export const formatShortDate = (date: CalendarDate): string =>
  new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(calendarDateToDate(date))
