import * as Arr from 'effect/Array'
import * as Function from 'effect/Function'
import * as Match from 'effect/Match'
import * as Option from 'effect/Option'
import type { Html } from 'foldkit/html'

import type { IanaTimezone } from '#shared'

import { icon } from './icons.js'
import type { IconName } from './icons.js'
import type { Model } from './main.js'
import { Message } from './message.js'
import type { Screen } from './message.js'
import { clockParts, isDarkHour } from './time.js'
import { viewCalendar, viewToday } from './view/agenda.js'
import { viewAmbient } from './view/ambient.js'
import { viewEventDetail } from './view/event.js'
import { logbookCount, viewLogbook } from './view/logbook.js'
import { viewMedia } from './view/media.js'
import type { H } from './view/shared.js'
import { classes, viewClockDigits } from './view/shared.js'
import { viewShopping } from './view/shopping.js'
import { viewWeatherDetail } from './view/weather.js'

// ============================================
// Rail
// ============================================

const RAIL: ReadonlyArray<readonly [Screen, string, IconName]> = [
  ['today', 'Today', 'today'],
  ['calendar', 'Calendar', 'calendar'],
  ['shopping', 'Shopping', 'shopping'],
  ['media', 'Media', 'media'],
  ['logbook', 'Logbook', 'logbook'],
]

const railBadge = (h: H, model: Model, screen: Screen): ReadonlyArray<Html> => {
  if (screen === 'logbook' && Option.isSome(model.logbook)) {
    const report = model.logbook.value
    const count = logbookCount(report)

    return count > 0
      ? [h.span([h.Class(classes('rail-badge num', report.overdue.length > 0 && 'is-overdue'))], [String(count)])]
      : []
  }

  if (screen !== 'shopping') {
    return []
  }

  const open = Option.match(model.shopping.data, {
    onNone: () => 0,
    onSome: (items) => Arr.filter(items, (item) => item.status === 'needs_action').length,
  })

  return open > 0 ? [h.span([h.Class('rail-badge num')], [String(open)])] : []
}

const viewRail = (h: H, model: Model) =>
  h.nav(
    [h.Class('rail'), h.AriaLabel('Screens')],
    [
      ...Arr.map(RAIL, ([screen, label, name]) =>
        h.button(
          [
            h.Key(screen),
            h.Class(model.screen === screen ? 'rail-item is-active' : 'rail-item'),
            h.AriaPressed(model.screen === screen ? 'true' : 'false'),
            h.OnClick(Message.ClickedScreen({ screen })),
          ],
          [icon(h, name, 'rail-icon'), h.span([h.Class('rail-label')], [label]), ...railBadge(h, model, screen)]
        )
      ),
      h.div([h.Class('rail-fill')], []),
      ...Arr.match(model.isOffline ? [true] : [], {
        onEmpty: () => [],
        onNonEmpty: () => [
          h.div([h.Class('rail-offline'), h.Role('status')], [icon(h, 'offline', 'rail-icon'), 'Offline']),
        ],
      }),
      // Today shows the large clock, so the rail clock appears only on the other screens.
      ...viewRailClock(h, model),
    ]
  )

const viewRailClock = (h: H, model: Model): ReadonlyArray<Html> =>
  model.screen === 'today'
    ? []
    : [
        h.button(
          [
            h.Class('rail-clock'),
            h.Type('button'),
            h.AriaLabel('Today'),
            h.OnClick(Message.ClickedScreen({ screen: 'today' })),
          ],
          Option.match(model.timezone, {
            onNone: () => [],
            onSome: (timezone) => {
              const { time, meridiem } = clockParts(model.now, timezone)

              return [h.b([], viewClockDigits(h, time)), h.span([], [meridiem])]
            },
          })
        ),
      ]

// ============================================
// Root
// ============================================

const viewDetail = (h: H, model: Model, timezone: IanaTimezone): ReadonlyArray<Html> =>
  Arr.map(Arr.fromOption(model.detail), (detail) =>
    Match.valueTags(detail, {
      WeatherDetail: () => viewWeatherDetail(h, model, timezone),
      EventDetail: ({ event }) => viewEventDetail(h, event, timezone, model.now),
    })
  )

const viewScreen = (h: H, model: Model, timezone: IanaTimezone) =>
  Match.value(model.screen).pipe(
    Match.when('today', () => viewToday(h, model, timezone)),
    Match.when('calendar', () => viewCalendar(h, model, timezone)),
    Match.when('shopping', () => viewShopping(h, model)),
    Match.when('media', () => viewMedia({ h, model, timezone })),
    Match.when('logbook', () => viewLogbook({ h, model })),
    Match.exhaustive
  )

export const view: {
  (h: H): (model: Model) => Html
  (model: Model, h: H): Html
} = Function.dual(2, (model: Model, h: H): Html =>
  Option.match(model.timezone, {
    onNone: () => h.div([h.Class('stage theme-light')], [h.div([h.Class('booting')], ['Starting…'])]),
    onSome: (timezone) => {
      const children: Array<Html> = [
        viewRail(h, model),
        h.main([h.Class('view')], [viewScreen(h, model, timezone)]),
        ...viewDetail(h, model, timezone),
      ]

      if (model.isAmbient) {
        children.push(viewAmbient({ h, model, timezone }))
      }

      return h.div([h.Class(isDarkHour(model.now, timezone) ? 'stage theme-dark' : 'stage theme-light')], children)
    },
  })
)
