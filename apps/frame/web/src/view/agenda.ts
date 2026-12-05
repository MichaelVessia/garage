import * as Arr from 'effect/Array'
import type * as DateTime from 'effect/DateTime'
import * as Function from 'effect/Function'
import * as Option from 'effect/Option'
import type { Html } from 'foldkit/html'

import { addCalendarDays, calendarDateOf } from '#shared'
import type { CalendarDate, CalendarEvent, IanaTimezone } from '#shared'

import { icon } from '../icons.js'
import type { IconName } from '../icons.js'
import { calendarFrom } from '../main.js'
import type { Model } from '../main.js'
import { Message } from '../message.js'
import {
  clockParts,
  dayOfMonth,
  formatTime,
  hasEnded,
  isAllDay,
  isHappening,
  isTimed,
  monthDay,
  occursOn,
  today,
  weekdayName,
  weekdayShort,
} from '../time.js'
import { viewReadyPill } from './ready-to-watch.js'
import type { H } from './shared.js'
import {
  classes,
  colorAttributes,
  colorClass,
  eventTime,
  nextTimed,
  untilLabel,
  viewClockDigits,
  viewNotice,
} from './shared.js'
import { viewWeather } from './weather.js'

// Every event opens its detail sheet.
const tapEvent = (h: H, event: CalendarEvent) => [h.Role('button'), h.OnClick(Message.ClickedEvent({ event }))]

const eventsOn = (events: ReadonlyArray<CalendarEvent>, date: CalendarDate, timezone: IanaTimezone) =>
  Arr.filter(events, (event) => occursOn(event, date, timezone))

const viewChip = (h: H, event: CalendarEvent) =>
  h.li(
    [
      h.Key(event.id),
      h.Class(classes('chip tap', colorClass(event))),
      ...colorAttributes(h, event),
      ...tapEvent(h, event),
    ],
    [h.span([h.Class('chip-text')], [event.title])]
  )

const viewEventRow = (
  h: H,
  event: CalendarEvent,
  timezone: IanaTimezone,
  now: DateTime.DateTime,
  options: { readonly isNext: boolean; readonly day: Option.Option<string> }
) =>
  h.li(
    [
      h.Key(event.id),
      h.Class(classes('row tap', colorClass(event), options.isNext && 'is-next', hasEnded(event, now) && 'is-past')),
      ...colorAttributes(h, event),
      ...tapEvent(h, event),
    ],
    [
      h.span([h.Class('row-time num')], [eventTime(event, timezone)]),
      h.span(
        [h.Class('row-main')],
        [
          h.span([h.Class('row-title')], [event.title]),
          ...Arr.map(
            Arr.filter([Option.getOrNull(options.day), event.location], (part): part is string => part !== null),
            (part) => h.span([h.Class('row-where')], [part])
          ),
        ]
      ),
      ...viewNextBadge(h, event, now, options.isNext),
    ]
  )

const viewNextBadge = (h: H, event: CalendarEvent, now: DateTime.DateTime, isNext: boolean): ReadonlyArray<Html> =>
  isNext ? [h.span([h.Class('badge num')], [untilLabel(event, now)])] : []

const viewChips = (h: H, events: ReadonlyArray<CalendarEvent>) =>
  Arr.isReadonlyArrayNonEmpty(events)
    ? [
        h.ul(
          [h.Class('chips')],
          Arr.map(events, (event) => viewChip(h, event))
        ),
      ]
    : []

const viewMore = (h: H, hidden: number, date: CalendarDate) =>
  hidden > 0
    ? [
        h.button(
          [h.Class('more'), h.Type('button'), h.OnClick(Message.ClickedDate({ date, mode: 'day' }))],
          [`+${hidden} more`]
        ),
      ]
    : []

// Timed rows that fit the card: upcoming first, then the latest past ones while space remains.
// "+n more" counts only upcoming rows that did not fit; past rows that do not fit are simply left out.
const visibleRows = (timed: ReadonlyArray<CalendarEvent>, now: DateTime.DateTime, budget: number) => {
  const upcoming = Arr.filter(timed, (event) => !hasEnded(event, now))
  const past = Arr.filter(timed, (event) => hasEnded(event, now))
  const room = Math.max(1, budget)

  const shown =
    upcoming.length >= room ? Arr.take(upcoming, room) : [...Arr.takeRight(past, room - upcoming.length), ...upcoming]

  return { shown, hidden: Math.max(0, upcoming.length - room) }
}

// A full day's agenda for the calendar's day view: all-day chips, then every timed row.
const viewAgenda = (
  h: H,
  items: ReadonlyArray<CalendarEvent>,
  timezone: IanaTimezone,
  now: DateTime.DateTime,
  options: { readonly markNext: boolean; readonly empty: string }
) => {
  const allDay = Arr.filter(items, (event) => isAllDay(event))
  const timed = Arr.filter(items, (event) => isTimed(event))
  const next = options.markNext ? Option.map(nextTimed(timed, now), (event) => event.id) : Option.none<string>()

  const timedItems: ReadonlyArray<Html> = Arr.isReadonlyArrayNonEmpty(timed)
    ? [
        h.ul(
          [h.Class('rows')],
          Arr.map(timed, (event) =>
            viewEventRow(h, event, timezone, now, { isNext: Option.contains(next, event.id), day: Option.none() })
          )
        ),
      ]
    : [viewNotice(h, Arr.isReadonlyArrayNonEmpty(allDay) ? 'No timed events' : options.empty)]

  const tailNotice: ReadonlyArray<Html> =
    options.markNext && Arr.isReadonlyArrayNonEmpty(timed) && Option.isNone(next)
      ? [viewNotice(h, 'Nothing else today')]
      : []

  return [...viewChips(h, allDay), ...timedItems, ...tailNotice]
}

// ============================================
// Today
// ============================================

// Today: the next event always shows, even when it falls on a later day.
const viewTodayAgenda = (
  h: H,
  events: ReadonlyArray<CalendarEvent>,
  timezone: IanaTimezone,
  now: DateTime.DateTime
) => {
  const date = today(now, timezone)
  const items = eventsOn(events, date, timezone)
  const allDay = Arr.filter(items, (event) => isAllDay(event))
  const timed = Arr.filter(items, (event) => isTimed(event))
  const nextToday = nextTimed(timed, now)

  // A next event tomorrow is marked on the Tomorrow card instead, so it shows only once.
  const nextLater = Option.isNone(nextToday)
    ? Option.filter(
        Arr.findFirst(
          Arr.filter(events, isTimed),
          (event): boolean => !hasEnded(event, now) && !occursOn(event, date, timezone)
        ),
        (event) => !occursOn(event, addCalendarDays(date, 1), timezone)
      )
    : Option.none()

  const budget = 4 - (Arr.isReadonlyArrayNonEmpty(allDay) ? 1 : 0)
  // Once nothing remains today, the past rows give way to the next event on a later day.
  const { shown, hidden } = Option.isSome(nextToday) ? visibleRows(timed, now, budget) : { shown: [], hidden: 0 }
  const nextId = Option.map(nextToday, (event) => event.id)

  const shownRows: ReadonlyArray<Html> = Arr.isReadonlyArrayNonEmpty(shown)
    ? [
        h.ul(
          [h.Class('rows')],
          Arr.map(shown, (event) =>
            viewEventRow(h, event, timezone, now, { isNext: Option.contains(nextId, event.id), day: Option.none() })
          )
        ),
      ]
    : []

  const emptyNotice: ReadonlyArray<Html> = Option.isNone(nextToday) ? [viewNotice(h, 'Nothing else today')] : []

  return [
    ...viewChips(h, allDay),
    ...shownRows,
    ...viewMore(h, hidden, date),
    ...emptyNotice,
    ...Arr.map(Arr.fromOption(nextLater), (event) =>
      h.ul(
        [h.Class('rows')],
        [
          viewEventRow(h, event, timezone, now, {
            isNext: true,
            day: Option.some(event.start.pipe(calendarDateOf(timezone), weekdayName)),
          }),
        ]
      )
    ),
  ]
}

const viewTomorrowAgenda = (
  h: H,
  events: ReadonlyArray<CalendarEvent>,
  timezone: IanaTimezone,
  now: DateTime.DateTime
) => {
  const date = today(now, timezone)
  const items = eventsOn(events, addCalendarDays(date, 1), timezone)
  const allDay = Arr.filter(items, (event) => isAllDay(event))
  const timed = Arr.filter(items, (event) => isTimed(event))
  const budget = 5 - (Arr.isReadonlyArrayNonEmpty(allDay) ? 1 : 0)
  const { shown, hidden } = visibleRows(timed, now, budget)
  const isTodayDone = Option.isNone(nextTimed(Arr.filter(eventsOn(events, date, timezone), isTimed), now))
  const nextId = isTodayDone ? Option.map(nextTimed(timed, now), (event) => event.id) : Option.none<string>()

  if (!Arr.isReadonlyArrayNonEmpty(items)) {
    return [viewNotice(h, 'Nothing planned')]
  }

  return [
    ...viewChips(h, allDay),
    h.ul(
      [h.Class('rows')],
      Arr.map(shown, (event) =>
        viewEventRow(h, event, timezone, now, { isNext: Option.contains(nextId, event.id), day: Option.none() })
      )
    ),
    ...viewMore(h, hidden, addCalendarDays(date, 1)),
  ]
}

const viewCalendarCard = (
  h: H,
  model: Model,
  options: { readonly title: string; readonly className: string; readonly date: CalendarDate },
  body: (events: ReadonlyArray<CalendarEvent>) => ReadonlyArray<Html>
) =>
  h.section(
    [h.Class(`card ${options.className}`)],
    [
      h.h2(
        [h.Class('card-title')],
        [
          h.button(
            [
              h.Class('card-link'),
              h.Type('button'),
              h.OnClick(Message.ClickedDate({ date: options.date, mode: 'day' })),
            ],
            [options.title, icon(h, 'chevronRight', 'card-link-icon')]
          ),
        ]
      ),
      ...Option.match(model.upcoming.data, {
        onNone: () => [viewNotice(h, model.upcoming.failed ? 'Calendar unavailable' : 'Loading calendar…')],
        onSome: body,
      }),
    ]
  )

export const viewToday: {
  (model: Model, timezone: IanaTimezone): (h: H) => Html
  (h: H, model: Model, timezone: IanaTimezone): Html
} = Function.dual(3, (h: H, model: Model, timezone: IanaTimezone): Html => {
  const date = today(model.now, timezone)
  const tomorrow = addCalendarDays(date, 1)
  const { time, meridiem } = clockParts(model.now, timezone)

  return h.div(
    [h.Class('today')],
    [
      h.div(
        [h.Class('t-clock')],
        [
          h.button(
            [
              h.Class('t-clock-button'),
              h.Type('button'),
              h.AriaLabel('Open this week'),
              h.OnClick(Message.ClickedDate({ date, mode: 'week' })),
            ],
            [
              h.div([h.Class('t-time')], [...viewClockDigits(h, time), h.span([h.Class('t-meridiem')], [meridiem])]),
              h.div([h.Class('t-date')], [`${weekdayName(date)}, ${monthDay(date)}`]),
            ]
          ),
          ...viewReadyPill({ h, model }),
        ]
      ),
      viewWeather(h, model),
      viewCalendarCard(h, model, { title: 'Today', className: 't-today', date }, (events) =>
        viewTodayAgenda(h, events, timezone, model.now)
      ),
      viewCalendarCard(
        h,
        model,
        { title: `Tomorrow · ${weekdayName(tomorrow)}`, className: 't-tomorrow', date: tomorrow },
        (events) => viewTomorrowAgenda(h, events, timezone, model.now)
      ),
    ]
  )
})

// ============================================
// Calendar
// ============================================

const iconButton = (h: H, name: IconName, label: string, message: Message) =>
  h.button([h.Class('icon-btn'), h.Type('button'), h.AriaLabel(label), h.OnClick(message)], [icon(h, name)])

const viewCalendarHeader = (h: H, model: Model, anchor: CalendarDate) => {
  const from = calendarFrom(model.calendarMode, anchor)

  const title =
    model.calendarMode === 'week'
      ? `${monthDay(from)} – ${monthDay(addCalendarDays(from, 6))}`
      : `${weekdayName(anchor)}, ${monthDay(anchor)}`

  return h.header(
    [h.Class('toolbar')],
    [
      h.div(
        [h.Class('toolbar-nav')],
        [
          iconButton(h, 'chevronLeft', 'Previous', Message.ClickedShift({ direction: -1 })),
          h.button([h.Class('btn'), h.Type('button'), h.OnClick(Message.ClickedToday())], ['Today']),
          iconButton(h, 'chevronRight', 'Next', Message.ClickedShift({ direction: 1 })),
        ]
      ),
      h.h1([h.Class('screen-title')], [title]),
      h.div(
        [h.Class('seg'), h.Role('group'), h.AriaLabel('View')],
        Arr.map(['day', 'week'] as const, (mode) =>
          h.button(
            [
              h.Key(mode),
              h.Type('button'),
              h.Class(model.calendarMode === mode ? 'seg-item is-active' : 'seg-item'),
              h.AriaPressed(model.calendarMode === mode ? 'true' : 'false'),
              h.OnClick(Message.ClickedCalendarMode({ mode })),
            ],
            [mode === 'day' ? 'Day' : 'Week']
          )
        )
      ),
    ]
  )
}

const viewWeekEvent = (h: H, event: CalendarEvent, timezone: IanaTimezone, now: DateTime.DateTime) =>
  h.li(
    [
      h.Key(event.id),
      h.Class(
        classes(
          'wk-ev',
          colorClass(event),
          isAllDay(event) && 'is-allday',
          isHappening(event, now) && 'is-now',
          hasEnded(event, now) && 'is-past'
        )
      ),
      ...colorAttributes(h, event),
      ...tapEvent(h, event),
    ],
    isTimed(event)
      ? [
          h.span([h.Class('wk-time num')], [formatTime(event.start, timezone)]),
          h.span([h.Class('wk-title')], [event.title]),
        ]
      : [h.span([h.Class('wk-title')], [event.title])]
  )

const viewWeekColumn = (
  h: H,
  model: Model,
  events: ReadonlyArray<CalendarEvent>,
  date: CalendarDate,
  timezone: IanaTimezone
) => {
  const items = eventsOn(events, date, timezone)
  const ordered = [...Arr.filter(items, (event) => isAllDay(event)), ...Arr.filter(items, (event) => isTimed(event))]

  return h.section(
    [h.Key(date), h.Class(date === today(model.now, timezone) ? 'wk-day is-today' : 'wk-day')],
    [
      h.button(
        [
          h.Class('wk-head'),
          h.Type('button'),
          h.AriaLabel(`Open ${weekdayName(date)}, ${monthDay(date)}`),
          h.OnClick(Message.ClickedDate({ date, mode: 'day' })),
        ],
        [
          h.span([h.Class('wk-name')], [weekdayShort(date)]),
          h.span([h.Class('wk-date num')], [String(dayOfMonth(date))]),
        ]
      ),
      h.ul(
        [h.Class('wk-list')],
        Arr.map(ordered, (event) => viewWeekEvent(h, event, timezone, model.now))
      ),
    ]
  )
}

const viewCalendarBody = (h: H, model: Model, anchor: CalendarDate, timezone: IanaTimezone) =>
  Option.match(model.week.data, {
    onNone: () =>
      h.div(
        [h.Class('card cal-body')],
        [viewNotice(h, model.week.failed ? 'Calendar unavailable' : 'Loading calendar…')]
      ),
    onSome: (events) =>
      model.calendarMode === 'day'
        ? h.div(
            [h.Class('card cal-day')],
            viewAgenda(h, eventsOn(events, anchor, timezone), timezone, model.now, {
              markNext: anchor === today(model.now, timezone),
              empty: 'Nothing scheduled',
            })
          )
        : h.div(
            [h.Class('card cal-body cal-week')],
            Arr.map(
              Arr.makeBy(7, (offset) => addCalendarDays(calendarFrom('week', anchor), offset)),
              (date) => viewWeekColumn(h, model, events, date, timezone)
            )
          ),
  })

export const viewCalendar: {
  (model: Model, timezone: IanaTimezone): (h: H) => Html
  (h: H, model: Model, timezone: IanaTimezone): Html
} = Function.dual(3, (h: H, model: Model, timezone: IanaTimezone): Html =>
  Option.match(model.anchor, {
    onNone: () => viewNotice(h, 'Loading calendar…'),
    onSome: (anchor) =>
      h.div(
        [h.Class('screen cal')],
        [viewCalendarHeader(h, model, anchor), viewCalendarBody(h, model, anchor, timezone)]
      ),
  })
)
