import * as Arr from 'effect/Array'
import * as DateTime from 'effect/DateTime'
import * as Option from 'effect/Option'

import { addCalendarDays, readyPosterPath } from '#shared'
import type { IanaTimezone, ReadyTitle, ReadyToWatch } from '#shared'

import { icon } from '../icons.js'
import type { Model } from '../main.js'
import { Message } from '../message.js'
import { monthDay, today } from '../time.js'
import type { H } from './shared.js'

const TWO_DAYS = 48 * 60 * 60 * 1000

const isRecent = (title: ReadyTitle, now: DateTime.Utc): boolean => {
  const age = DateTime.toEpochMillis(now) - DateTime.toEpochMillis(title.availableAt)

  return age >= 0 && age <= TWO_DAYS
}

const addedLabel = (title: ReadyTitle, now: DateTime.Utc, timezone: IanaTimezone): string => {
  const date = today(title.availableAt, timezone)
  const current = today(now, timezone)
  if (date === current) {
    return 'Added today'
  }
  if (date === addCalendarDays(current, -1)) {
    return 'Yesterday'
  }

  return monthDay(date)
}

export const viewReadyPill = ({ h, model }: { h: H; model: Model }) =>
  Option.exists(model.ready.data, (titles) => Arr.some(titles, (title) => isRecent(title, model.now)))
    ? [
        h.button(
          [h.Class('ready-pill'), h.Type('button'), h.OnClick(Message.ClickedScreen({ screen: 'media' }))],
          [icon(h, 'media'), 'Ready to Watch', icon(h, 'chevronRight')]
        ),
      ]
    : []

export const viewReadyStrip = ({
  h,
  titles,
  now,
  timezone,
}: {
  h: H
  titles: ReadyToWatch
  now: DateTime.Utc
  timezone: IanaTimezone
}) =>
  h.section(
    [h.Key('ready-to-watch'), h.Class('card ready-strip')],
    [
      h.h2([], ['Ready to Watch']),
      h.ul(
        [h.Class('ready-titles')],
        Arr.map(titles, (title) =>
          h.li(
            [h.Key(title.id), h.Class('ready-title')],
            [
              h.div(
                [h.Class('ready-poster')],
                [
                  icon(h, 'media'),
                  ...(title.hasPoster
                    ? [h.img([h.Src(readyPosterPath + title.id), h.Alt(''), h.Loading('lazy')])]
                    : []),
                ]
              ),
              h.div(
                [h.Class('ready-copy')],
                [
                  h.h3([], [title.title]),
                  h.div(
                    [h.Class('ready-meta')],
                    [
                      h.span([h.Class('ready-type')], [title.type === 'movie' ? 'Movie' : 'Series']),
                      ...(title.year === null ? [] : [h.span([h.Class('num')], [String(title.year)])]),
                    ]
                  ),
                  h.p([], [addedLabel(title, now, timezone)]),
                ]
              ),
            ]
          )
        )
      ),
    ]
  )
