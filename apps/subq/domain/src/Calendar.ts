import * as DateTime from 'effect/DateTime'
import * as Function from 'effect/Function'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'

const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u

const DATE_TIME_INPUT_PATTERN = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hours>\d{2}):(?<minutes>\d{2})$/u

const isRealCalendarDate = Schema.makeFilter(
  (value: string) => {
    if (!CALENDAR_DATE_PATTERN.test(value)) {
      return false
    }

    return Option.exists(DateTime.make(value), (date) => DateTime.formatIsoDateUtc(date) === value)
  },
  {
    description: 'A real Gregorian calendar date in YYYY-MM-DD format',
    expected: 'a real calendar date in YYYY-MM-DD format',
    identifier: 'CalendarDateCheck',
    title: 'Calendar date check',
  }
)

const isNamedTimezone = Schema.makeFilter(
  (value: string) => !/^[+-]/u.test(value) && Option.isSome(DateTime.zoneMakeNamed(value)),
  {
    description: 'A runtime-supported IANA named timezone identifier',
    expected: 'an IANA named timezone',
    identifier: 'IanaTimezoneCheck',
    title: 'IANA timezone check',
  }
)

export const CalendarDate = Schema.String.check(isRealCalendarDate).pipe(Schema.brand('CalendarDate'))

export type CalendarDate = typeof CalendarDate.Type

export const IanaTimezone = Schema.String.check(isNamedTimezone).pipe(Schema.brand('IanaTimezone'))

export type IanaTimezone = typeof IanaTimezone.Type

const pad = (value: number, width = 2): string => Str.padStart(width, '0')(String(value))

const calendarDateParts = (date: CalendarDate): Partial<DateTime.DateTime.Parts> => ({
  day: Number(Str.slice(8, 10)(date)),
  month: Number(Str.slice(5, 7)(date)),
  year: Number(Str.slice(0, 4)(date)),
})

export const addCalendarDays: {
  (days: number): (date: CalendarDate) => CalendarDate
  (date: CalendarDate, days: number): CalendarDate
} = Function.dual(2, (date: CalendarDate, days: number): CalendarDate =>
  CalendarDate.make(
    DateTime.makeUnsafe(calendarDateParts(date)).pipe(DateTime.add({ days }), DateTime.formatIsoDateUtc)
  )
)

export const addCalendarMonths: {
  (months: number): (date: CalendarDate) => CalendarDate
  (date: CalendarDate, months: number): CalendarDate
} = Function.dual(2, (date: CalendarDate, months: number): CalendarDate =>
  CalendarDate.make(
    DateTime.makeUnsafe(calendarDateParts(date)).pipe(DateTime.add({ months }), DateTime.formatIsoDateUtc)
  )
)

export const calendarDaysBetween: {
  (end: CalendarDate): (start: CalendarDate) => number
  (start: CalendarDate, end: CalendarDate): number
} = Function.dual(
  2,
  (start: CalendarDate, end: CalendarDate): number =>
    (DateTime.toEpochMillis(DateTime.makeUnsafe(calendarDateParts(end))) -
      DateTime.toEpochMillis(DateTime.makeUnsafe(calendarDateParts(start)))) /
    (24 * 60 * 60 * 1000)
)

export const projectInstantToCalendarDate: {
  (timezone: IanaTimezone): (instant: DateTime.Utc) => CalendarDate
  (instant: DateTime.Utc, timezone: IanaTimezone): CalendarDate
} = Function.dual(2, (instant: DateTime.Utc, timezone: IanaTimezone): CalendarDate =>
  CalendarDate.make(DateTime.setZoneNamedUnsafe(instant, timezone).pipe(DateTime.formatIsoDate))
)

export const calendarDateStartUtc: {
  (timezone: IanaTimezone): (date: CalendarDate) => DateTime.Utc
  (date: CalendarDate, timezone: IanaTimezone): DateTime.Utc
} = Function.dual(2, (date: CalendarDate, timezone: IanaTimezone): DateTime.Utc =>
  DateTime.makeZonedUnsafe(calendarDateParts(date), {
    adjustForTimeZone: true,
    timeZone: timezone,
  }).pipe(DateTime.toUtc)
)

export const parseDateTimeInputInTimezone: {
  (timezone: IanaTimezone): (value: string) => Option.Option<DateTime.Utc>
  (value: string, timezone: IanaTimezone): Option.Option<DateTime.Utc>
} = Function.dual(2, (value: string, timezone: IanaTimezone): Option.Option<DateTime.Utc> => {
  const groups = DATE_TIME_INPUT_PATTERN.exec(value)?.groups

  if (groups === undefined) {
    return Option.none()
  }

  const { year, month, day, hours, minutes } = groups

  if (year === undefined || month === undefined || day === undefined || hours === undefined || minutes === undefined) {
    return Option.none()
  }

  const calendarDate = `${year}-${month}-${day}`
  const hour = Number(hours)
  const minute = Number(minutes)

  if (!Schema.is(CalendarDate)(calendarDate) || hour > 23 || minute > 59) {
    return Option.none()
  }

  return DateTime.makeZoned(
    {
      ...calendarDateParts(calendarDate),
      hour,
      minute,
    },
    {
      adjustForTimeZone: true,
      disambiguation: 'reject',
      timeZone: timezone,
    }
  ).pipe(Option.map(DateTime.toUtc))
})

export const formatInstantForDateTimeInput: {
  (timezone: IanaTimezone): (instant: DateTime.Utc) => string
  (instant: DateTime.Utc, timezone: IanaTimezone): string
} = Function.dual(2, (instant: DateTime.Utc, timezone: IanaTimezone): string => {
  const parts = DateTime.setZoneNamedUnsafe(instant, timezone).pipe(DateTime.toParts)

  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`
})
