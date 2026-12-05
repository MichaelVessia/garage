// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest'
import * as DateTime from 'effect/DateTime'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'
import { Scene, Story } from 'foldkit'

import { IanaTimezone, ReadyTitle, ambientPhotoPath, readyPosterPath } from '#shared'

import { otherPhoto, photo, unlistedPhoto } from '../../test/fixtures/gallery.js'
import { FetchAmbientPhotos, FetchMedia } from '../src/command.js'
import { init, update } from '../src/main.js'
import type { Model } from '../src/main.js'
import { Message } from '../src/message.js'
import { view } from '../src/view.js'

const at = DateTime.makeUnsafe
const tick = (instant: string) => Message.TickedClock({ now: at(instant) })
const loaded = (id: typeof photo) => Message.SettledAmbientPhoto({ id, loaded: true })

const start = (instant: string): Model => ({
  ...init({ now: at(instant), bootVersion: Option.none() }).model,
  timezone: Option.some(IanaTimezone.make('America/New_York')),
})

const render = (model: Model) => {
  let html = ''
  Scene.scene(
    { update, view },
    Scene.given(model),
    Scene.tap((simulation) => {
      html = Option.getOrThrow(Schema.encodeOption(Schema.fromJsonString(Schema.Unknown))(simulation.html))
    })
  )
  return html
}

describe('daytime ambient photos', () => {
  it('starts at 07:00 in the Frame timezone, shows a photo with its backdrop, and preloads one photo', () => {
    Story.story(
      update,
      Story.given(start('2026-11-24T11:53:00.000Z')),
      Story.message(tick('2026-11-24T11:59:45.000Z')),
      Story.Command.expectNone(),
      Story.model((model) => {
        assert.isTrue(model.isAmbient)
        assert.notInclude(render(model), ambientPhotoPath)
      }),
      Story.message(tick('2026-11-24T12:00:00.000Z')),
      Story.Command.expectExact(FetchAmbientPhotos({ session: 1 })),
      Story.Command.resolve(
        FetchAmbientPhotos,
        Message.SucceededFetchAmbientPhotos({
          photos: [photo, otherPhoto, unlistedPhoto],
          session: 1,
        })
      ),
      Story.model((model) => {
        assert.include(render(model), 'amb-preload')
        assert.notInclude(render(model), 'has-photo')
      }),
      Story.message(loaded(photo)),
      Story.model((model) => {
        Scene.scene(
          { update, view },
          Scene.given(model),
          Scene.expect(Scene.selector('.ambient.has-photo img.amb-image:not(.amb-preload)')).toHaveAttr(
            'src',
            ambientPhotoPath + photo
          ),
          Scene.expect(Scene.selector('.ambient img.amb-backdrop[aria-hidden="true"]')).toHaveAttr(
            'src',
            ambientPhotoPath + photo
          ),
          Scene.expect(Scene.selector('.ambient img.amb-preload')).toHaveAttr('src', ambientPhotoPath + otherPhoto)
        )
        assert.notInclude(render(model), ambientPhotoPath + unlistedPhoto)
      }),
      Story.message(loaded(otherPhoto)),
      Story.message(tick('2026-11-24T12:01:14.000Z')),
      Story.model((model) => assert.notInclude(render(model), ambientPhotoPath + unlistedPhoto)),
      Story.message(tick('2026-11-24T12:01:15.000Z')),
      Story.model((model) => {
        const html = render(model)
        assert.notInclude(html, ambientPhotoPath + photo)
        assert.include(html, ambientPhotoPath + unlistedPhoto)
      }),
      Story.message(Message.Interacted()),
      Story.model((model) => {
        assert.isFalse(model.isAmbient)
        assert.notInclude(render(model), ambientPhotoPath)
      })
    )
  })

  it('keeps the clock if an image fails and discards photos at 21:00', () => {
    Story.story(
      update,
      Story.given(start('2026-11-25T01:53:00.000Z')),
      Story.message(tick('2026-11-25T01:58:00.000Z')),
      Story.Command.resolve(
        FetchAmbientPhotos,
        Message.SucceededFetchAmbientPhotos({
          photos: [photo, otherPhoto, unlistedPhoto],
          session: 1,
        })
      ),
      Story.message(loaded(photo)),
      Story.message(Message.SettledAmbientPhoto({ id: otherPhoto, loaded: false })),
      Story.message(tick('2026-11-25T01:59:15.000Z')),
      Story.model((model) => {
        const html = render(model)
        assert.include(html, ambientPhotoPath + photo)
        assert.notInclude(html, ambientPhotoPath + otherPhoto)
        assert.include(html, ambientPhotoPath + unlistedPhoto)
      }),
      Story.message(loaded(unlistedPhoto)),
      Story.message(tick('2026-11-25T02:00:00.000Z')),
      Story.Command.expectNone(),
      Story.model((model) => {
        assert.isTrue(model.isAmbient)
        assert.notInclude(render(model), ambientPhotoPath)
        assert.include(render(model), 'amb-time')
      })
    )
  })
})

const titleAt = (availableAt: string) =>
  ReadyTitle.make({
    id: 'movie-101',
    title: 'The Paper Kite',
    type: 'movie',
    year: 2024,
    availableAt: at(availableAt),
    hasPoster: true,
  })

describe('Ready to Watch', () => {
  it.each([
    ['2026-11-22T15:00:00.000Z', true],
    ['2026-11-22T14:59:59.000Z', false],
    ['2026-11-24T15:00:01.000Z', false],
  ])('shows the Today pill for availability at %s only inside 48 hours', (availableAt, visible) => {
    const initial = start('2026-11-24T15:00:00.000Z')
    const { model } = update(initial, Message.SucceededFetchReadyToWatch({ titles: [titleAt(availableAt)] }))
    assert.strictEqual(Str.includes('ready-pill')(render(model)), visible)
  })

  it('opens Media from the pill and shows local poster URLs and calendar-day freshness', () => {
    const initial = start('2026-11-24T15:00:00.000Z')
    const { model } = update(
      initial,
      Message.SucceededFetchReadyToWatch({
        titles: [
          titleAt('2026-11-24T14:00:00.000Z'),
          ReadyTitle.make({
            id: 'tv-102',
            title: 'Library Club',
            type: 'tv',
            year: null,
            availableAt: at('2026-11-24T03:00:00.000Z'),
            hasPoster: false,
          }),
        ],
      })
    )

    Scene.scene(
      { update, view },
      Scene.given(model),
      Scene.click(Scene.role('button', { name: 'Ready to Watch' })),
      Scene.expect(Scene.role('heading', { name: 'Media', level: 1 })).toExist(),
      Scene.Command.expectExact(FetchMedia),
      Scene.Command.resolve(FetchMedia, Message.FailedFetchMedia({ isServerReachable: true }))
    )
    const opened = update(model, Message.ClickedScreen({ screen: 'media' })).model
    assert.include(render(opened), 'Loading media controls')
    assert.notInclude(render(opened), 'The Paper Kite')
    const media = render(update(opened, Message.FailedFetchMedia({ isServerReachable: true })).model)
    assert.include(media, 'The Paper Kite')
    assert.include(media, readyPosterPath + 'movie-101')
    assert.notInclude(media, readyPosterPath + 'tv-102')
    assert.include(media, 'Series')
    assert.include(media, 'Added today')
    assert.include(media, 'Yesterday')
  })
})
