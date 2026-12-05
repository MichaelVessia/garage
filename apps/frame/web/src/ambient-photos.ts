import * as DateTime from 'effect/DateTime'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'

import { AmbientPhotos, PhotoId } from '#shared'
import type { IanaTimezone } from '#shared'

import { localHour } from './time.js'

export const PhotoDeck = Schema.Struct({
  ids: AmbientPhotos,
  nextIndex: Schema.Int,
  shown: Schema.NullOr(PhotoId),
  preload: Schema.Literals(['loading', 'ready', 'failed']),
  swapAt: Schema.DateTimeUtc,
})

export type PhotoDeck = typeof PhotoDeck.Type

export const isPhotoHour = ({ now, timezone }: { now: DateTime.Utc; timezone: IanaTimezone }): boolean => {
  const hour = localHour(now, timezone)

  return hour >= 7 && hour < 21
}

export const newPhotoDeck = ({ ids, now }: { ids: ReadonlyArray<PhotoId>; now: DateTime.Utc }): PhotoDeck => ({
  ids,
  nextIndex: 0,
  shown: null,
  preload: 'loading',
  swapAt: now,
})

export const nextPhoto = (deck: PhotoDeck): Option.Option<PhotoId> => {
  const id = deck.ids[deck.nextIndex]
  return id === deck.shown ? Option.none() : Option.fromUndefinedOr(id)
}

export const advancePhoto = ({ deck, now }: { deck: PhotoDeck; now: DateTime.Utc }): PhotoDeck => {
  const next = nextPhoto(deck)
  if (Option.isNone(next) || deck.preload === 'loading' || DateTime.isLessThan(now, deck.swapAt)) {
    return deck
  }

  return {
    ...deck,
    shown: deck.preload === 'ready' ? next.value : deck.shown,
    nextIndex: (deck.nextIndex + 1) % deck.ids.length,
    preload: 'loading',
    swapAt: DateTime.add(now, { seconds: deck.preload === 'ready' ? 75 : 15 }),
  }
}

export const settlePhoto = ({
  deck,
  photo,
  loaded,
  now,
}: {
  deck: PhotoDeck
  photo: PhotoId
  loaded: boolean
  now: DateTime.Utc
}): PhotoDeck => {
  if (!Option.contains(nextPhoto(deck), photo)) {
    return deck
  }
  if (!loaded) {
    return { ...deck, preload: 'failed' }
  }

  return advancePhoto({ deck: { ...deck, preload: 'ready' }, now })
}
