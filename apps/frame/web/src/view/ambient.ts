import * as Arr from 'effect/Array'
import * as Option from 'effect/Option'
import type { Html } from 'foldkit/html'

import { addCalendarDays, ambientPhotoPath } from '#shared'
import type { IanaTimezone } from '#shared'

import { nextPhoto } from '../ambient-photos.js'
import { icon } from '../icons.js'
import type { Model } from '../main.js'
import { Message } from '../message.js'
import { clockParts, isHappening, monthDay, occursOn, today, weekdayName } from '../time.js'
import type { H } from './shared.js'
import { classes, colorAttributes, colorClass, eventTime, nextTimed, viewClockDigits } from './shared.js'
import { conditionIcon, conditionLabel, degrees } from './weather.js'

export const viewAmbient = ({ h, model, timezone }: { h: H; model: Model; timezone: IanaTimezone }) => {
  const date = today(model.now, timezone)
  const { time, meridiem } = clockParts(model.now, timezone)
  const next = Option.flatMap(model.upcoming.data, (events) => nextTimed(events, model.now))

  const deck = Option.getOrUndefined(model.photoDeck)
  const shown = deck?.shown ?? null
  const nextId = deck === undefined || deck.preload === 'failed' ? Option.none() : nextPhoto(deck)

  return h.div(
    [h.Class(classes('ambient', shown !== null && 'has-photo'))],
    [
      ...(shown === null
        ? []
        : [
            h.img([
              h.Key(`backdrop-${shown}`),
              h.Class('amb-backdrop'),
              h.Src(ambientPhotoPath + shown),
              h.Alt(''),
              h.AriaHidden(true),
            ]),
            h.img([h.Key(shown), h.Class('amb-image'), h.Src(ambientPhotoPath + shown), h.Alt('')]),
          ]),
      ...(Option.isNone(nextId)
        ? []
        : [
            h.img([
              h.Key(nextId.value),
              h.Class('amb-image amb-preload'),
              h.Alt(''),
              h.OnLoad(Message.SettledAmbientPhoto({ id: nextId.value, loaded: true })),
              h.OnError(Message.SettledAmbientPhoto({ id: nextId.value, loaded: false })),
              h.Src(ambientPhotoPath + nextId.value),
            ]),
          ]),
      h.div([h.Class('amb-time')], [...viewClockDigits(h, time), h.span([h.Class('amb-meridiem')], [meridiem])]),
      h.div([h.Class('amb-date')], [`${weekdayName(date)}, ${monthDay(date)}`]),
      ...Arr.map(Arr.fromOption(next), (event) => {
        const nextChildren: Array<Html> = [
          h.span([h.Class('amb-when num')], [isHappening(event, model.now) ? 'Now' : eventTime(event, timezone)]),
          h.span([], [event.title]),
        ]

        if (!occursOn(event, date, timezone)) {
          nextChildren.push(h.span([h.Class('amb-day')], [weekdayName(addCalendarDays(date, 1))]))
        }

        return h.div([h.Class(classes('amb-next', colorClass(event))), ...colorAttributes(h, event)], nextChildren)
      }),
      ...Arr.map(Arr.fromOption(model.weather.data), (weather) =>
        h.div(
          [h.Class('amb-wx')],
          [
            icon(h, conditionIcon(weather.condition), 'amb-icon'),
            h.span([h.Class('num')], [degrees(Option.fromNullishOr(weather.temperature))]),
            h.span([], [conditionLabel(weather.condition)]),
          ]
        )
      ),
    ]
  )
}
