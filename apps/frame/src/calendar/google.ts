import type { Event, EventDateTime, EventLabel } from '@distilled.cloud/google-workspace/calendar_v3'
import * as Arr from 'effect/Array'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Function from 'effect/Function'
import * as HashMap from 'effect/HashMap'
import * as Match from 'effect/Match'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as R from 'effect/Record'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'

import { AllDayEvent, CalendarDate, EventColor, TimedEvent, calendarDateStartUtc } from '#shared'
import type { CalendarEvent, IanaTimezone } from '#shared'

import { calendarDecodeError } from '../errors.js'
import type { InstantRange } from './services.js'

const CLASSIC_COLORS = HashMap.fromIterable<string, EventColor>(
  R.toEntries({
    '1': '#7986cb',
    '2': '#33b679',
    '3': '#8e24aa',
    '4': '#e67c73',
    '5': '#f6bf26',
    '6': '#f4511e',
    '7': '#039be5',
    '8': '#616161',
    '9': '#3f51b5',
    '10': '#0b8043',
    '11': '#d50000',
  })
)

export interface CalendarPalette {
  readonly labels: HashMap.HashMap<string, EventColor>
  readonly calendarColor: Option.Option<EventColor>
}

const decodeColor = Schema.decodeUnknownOption(EventColor)

export const labelColors = (labels: ReadonlyArray<EventLabel>): HashMap.HashMap<string, EventColor> =>
  HashMap.fromIterable(
    Arr.flatMap(labels, (label) =>
      Arr.fromOption(
        Option.all([
          Option.fromNullishOr(label.id),
          Option.flatMap(Option.fromNullishOr(label.backgroundColor), (color) => decodeColor(Str.toLowerCase(color))),
        ])
      )
    )
  )

const colorOf = (event: Event, palette: CalendarPalette): Option.Option<EventColor> =>
  Option.fromNullishOr(event.eventLabelId).pipe(
    Option.flatMap((labelId) => HashMap.get(palette.labels, labelId)),
    Option.orElse(() =>
      Option.flatMap(Option.fromNullishOr(event.colorId), (colorId) => HashMap.get(CLASSIC_COLORS, colorId))
    ),
    Option.orElse(() => palette.calendarColor)
  )

const text = (value: Option.Option<string>): Option.Option<string> =>
  Option.filter(Option.map(value, Str.trim), (trimmed) => trimmed !== '')

const HTML_TO_TEXT: ReadonlyArray<readonly [RegExp, string]> = [
  [/<br\s*\/?>|<(?:p|div)(?:\s[^>]*)?>/giu, '\n'],
  [/<li(?:\s[^>]*)?>/giu, '\n• '],
  [/<[^>]*>/gu, ''],
  [/&nbsp;/gu, ' '],
  [/&lt;/gu, '<'],
  [/&gt;/gu, '>'],
  [/&quot;/gu, '"'],
  [/&#39;/gu, "'"],
  [/&amp;/gu, '&'],
  [/[ \t]+\n/gu, '\n'],
  [/\n{3,}/gu, '\n\n'],
]

const plainText = (html: string): string =>
  Arr.reduce(HTML_TO_TEXT, html, (result, [pattern, replacement]) => Str.replace(pattern, replacement)(result))

const decodeDate = Schema.decodeUnknownOption(CalendarDate)

const instantOf = (time: Option.Option<EventDateTime>): Option.Option<DateTime.Utc> =>
  Option.flatMap(
    Option.flatMap(time, (value) => Option.fromNullishOr(value.dateTime)),
    (iso) => DateTime.make(iso)
  )

const dateOf = (time: Option.Option<EventDateTime>): Option.Option<CalendarDate> =>
  Option.flatMap(
    Option.flatMap(time, (value) => Option.fromNullishOr(value.date)),
    decodeDate
  )

const toCalendarEvent = (event: Event, palette: CalendarPalette): Option.Option<CalendarEvent> =>
  Option.flatMap(Option.fromNullishOr(event.id), (id) => {
    const details = {
      id,
      title: Option.fromNullishOr(event.summary).pipe(
        text,
        Option.getOrElse(() => '(No title)')
      ),
      location: Option.fromNullishOr(event.location).pipe(text, Option.getOrNull),
      description: Option.fromNullishOr(event.description).pipe(Option.map(plainText), text, Option.getOrNull),
      color: Option.getOrNull(colorOf(event, palette)),
    }

    const startTime = Option.fromNullishOr(event.start)
    const endTime = Option.fromNullishOr(event.end)
    const timed = Option.all({ start: instantOf(startTime), end: instantOf(endTime) })
    const allDay = Option.all({ startDate: dateOf(startTime), endDate: dateOf(endTime) })

    return Option.orElse(
      Option.map(timed, ({ start, end }): TimedEvent => TimedEvent.make({ ...details, start, end })),
      () =>
        Option.map(allDay, ({ startDate, endDate }): AllDayEvent =>
          AllDayEvent.make({ ...details, startDate, endDate })
        )
    )
  })

const startOf = (event: CalendarEvent, timezone: IanaTimezone): DateTime.Utc =>
  Match.valueTags(event, {
    TimedEvent: (timed) => timed.start,
    AllDayEvent: (allDay) => calendarDateStartUtc(allDay.startDate, timezone),
  })

const byStart = (timezone: IanaTimezone): Order.Order<CalendarEvent> =>
  Order.mapInput(DateTime.Order, (event: CalendarEvent) => startOf(event, timezone))

interface ListWindow {
  readonly timeMin: string
  readonly timeMax: string
}

export const listWindow = (range: InstantRange): ListWindow => ({
  timeMin: DateTime.formatIso(range.start),
  timeMax: DateTime.formatIso(range.end),
})

type OccurrencesEffect = Effect.Effect<ReadonlyArray<CalendarEvent>, ReturnType<typeof calendarDecodeError>>

export interface OccurrenceContext {
  readonly timezone: IanaTimezone
  readonly palette: CalendarPalette
}

export const toOccurrences: {
  (context: OccurrenceContext): (events: ReadonlyArray<Event>) => OccurrencesEffect
  (events: ReadonlyArray<Event>, context: OccurrenceContext): OccurrencesEffect
} = Function.dual(2, (events: ReadonlyArray<Event>, context: OccurrenceContext): OccurrencesEffect =>
  Effect.forEach(
    Arr.filter(events, (event) => event.status !== 'cancelled'),
    (event) =>
      Effect.fromOption(toCalendarEvent(event, context.palette)).pipe(
        Effect.mapError(() =>
          calendarDecodeError({ message: 'Google Calendar returned an event without a usable time' })
        )
      ),
    { concurrency: 1 }
  ).pipe(Effect.map((occurrences) => Arr.sort(occurrences, byStart(context.timezone))))
)
