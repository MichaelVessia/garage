import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'

import { MediaAction, MusicPresetId } from '#shared'

import type { EntityStateResponse } from '../src/home-assistant/api-schema.js'
import {
  authorizeMediaAction,
  mediaLayout,
  parseEntityList,
  parseMediaSlots,
  parseQuickPlay,
  toMediaPlayer,
} from '../src/home-assistant/media.js'
import type { MediaConfig, MediaPlayerConfig } from '../src/home-assistant/media.js'
import { duplicatePresetJson, preset, presetJson, presetScript } from './fixtures/music-presets.js'

// TURN_ON + TURN_OFF + VOLUME_SET + VOLUME_STEP + VOLUME_MUTE + SELECT_SOURCE + PLAY_MEDIA + SOUND_MODE
const RECEIVER_FEATURES = 69_516

// PAUSE + PLAY + PREVIOUS + NEXT + VOLUME_SET + SELECT_SOURCE
const MUSIC_FEATURES = 18_485

const slotsOf = (raw: string) => Result.getOrThrow(parseMediaSlots(raw))

const config: MediaConfig = {
  slots: slotsOf('media_player.den_tv, media_player.receiver=power+volume+mute'),
  zones: ['switch.zone_a'],
  allOn: Option.some('button.zones_on'),
  allOff: Option.none(),
  spotify: Option.some('media_player.music'),
  quickPlay: Result.getOrThrow(parseQuickPlay({ script: presetScript, presets: presetJson })),
}

const authorize = (action: MediaAction) => authorizeMediaAction(config, action)

describe('media configuration', () => {
  it('requires both Quick Play settings and unique preset IDs when enabled', () => {
    assert.deepStrictEqual(parseQuickPlay({ script: '', presets: '' }), Result.succeed(Option.none()))
    assert.isTrue(Result.isFailure(parseQuickPlay({ script: 'switch.zone_a', presets: presetJson })))
    assert.isTrue(Result.isFailure(parseQuickPlay({ script: presetScript, presets: '' })))
    assert.isTrue(Result.isFailure(parseQuickPlay({ script: presetScript, presets: '[{"id":"bad/id"}]' })))
    assert.isTrue(
      Result.isFailure(
        parseQuickPlay({
          script: presetScript,
          presets: duplicatePresetJson,
        })
      )
    )
  })

  it('allows preset IDs only when Quick Play is configured and the ID exists', () => {
    const action = MediaAction.cases.PlayMusicPreset.make({ presetId: preset.id })

    assert.isTrue(Result.isSuccess(authorize(action)))
    assert.isTrue(Result.isFailure(authorizeMediaAction({ ...config, quickPlay: Option.none() }, action)))
    assert.isTrue(
      Result.isFailure(authorize(MediaAction.cases.PlayMusicPreset.make({ presetId: MusicPresetId.make('unknown') })))
    )
  })

  it('parses ordered players, control overrides, and the zone card position', () => {
    assert.deepStrictEqual(
      parseMediaSlots(' media_player.den_tv , zones, media_player.receiver=power+volume+mute '),
      Result.succeed(slotsOf('media_player.den_tv,zones,media_player.receiver=power+volume+mute'))
    )
    assert.deepStrictEqual(parseMediaSlots(''), Result.succeed([]))
  })

  it('rejects entities from other domains and unknown controls', () => {
    assert.isTrue(Result.isFailure(parseMediaSlots('switch.zone_a')))
    assert.isTrue(Result.isFailure(parseMediaSlots('media_player.den_tv=power+eject')))
    assert.isTrue(Result.isFailure(parseEntityList('switch.zone_a,light.lamp', 'switch')))
  })

  it('appends the zone card when zones exist but no position is given', () => {
    assert.deepStrictEqual(
      Array.from(mediaLayout(config), (slot) => slot._tag),
      ['Player', 'Player', 'Zones']
    )
    assert.deepStrictEqual(
      Array.from(mediaLayout({ ...config, zones: [], slots: slotsOf('zones') }), (slot) => slot._tag),
      []
    )
  })
})

const receiver = (controls: MediaPlayerConfig['controls']) =>
  toMediaPlayer(
    { entityId: 'media_player.receiver', controls },
    Option.some({
      entity_id: 'media_player.receiver',
      state: 'on',
      attributes: { supported_features: RECEIVER_FEATURES, source_list: ['AUX', 'NETWORK'] },
    })
  ).controls

describe('media players', () => {
  it('offers what Home Assistant supports, narrowed by the configured override', () => {
    const music = toMediaPlayer(
      { entityId: 'media_player.music', controls: Option.none() },
      Option.some({
        entity_id: 'media_player.music',
        state: 'idle',
        attributes: { supported_features: MUSIC_FEATURES },
      })
    )

    assert.deepStrictEqual(receiver(Option.none()), ['power', 'volume', 'mute', 'source'])
    assert.deepStrictEqual(receiver(Option.some(['power', 'volume', 'mute'])), ['power', 'volume', 'mute'])
    assert.deepStrictEqual(music.controls, ['playback', 'volume'])
  })

  it.effect('maps state and hides the artwork URL behind a version', () =>
    Effect.gen(function* () {
      const state: EntityStateResponse = {
        entity_id: 'media_player.music',
        state: 'playing',
        attributes: {
          friendly_name: 'Music',
          supported_features: MUSIC_FEATURES,
          volume_level: 0.4,
          source_list: ['Kitchen speaker'],
          media_title: 'Song',
          media_artist: 'Band',
          entity_picture: '/api/media_player_proxy/media_player.music?token=art-token&cache=1',
        },
      }

      const player = toMediaPlayer({ entityId: 'media_player.music', controls: Option.none() }, Option.some(state))

      assert.strictEqual(player.status, 'playing')
      assert.isTrue(player.canSkip)
      assert.strictEqual(player.nowPlaying?.title, 'Song')
      const encoded = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(player)
      assert.notInclude(encoded, 'art-token')
      assert.isString(player.nowPlaying?.artVersion)
    })
  )

  it('shows a missing entity as unavailable with no controls', () => {
    const player = toMediaPlayer({ entityId: 'media_player.gone', controls: Option.none() }, Option.none())

    assert.strictEqual(player.status, 'unavailable')
    assert.deepStrictEqual(player.controls, [])
  })
})

describe('media action allowlist', () => {
  it('maps allowed actions to their Home Assistant service calls', () => {
    assert.deepStrictEqual(
      authorize(MediaAction.cases.SetMute.make({ entityId: 'media_player.receiver', muted: true })),
      Result.succeed({
        domain: 'media_player',
        service: 'volume_mute',
        data: { entity_id: 'media_player.receiver', is_volume_muted: true },
      })
    )
    assert.deepStrictEqual(
      authorize(MediaAction.cases.SelectSource.make({ entityId: 'media_player.music', source: 'Kitchen speaker' })),
      Result.succeed({
        domain: 'media_player',
        service: 'select_source',
        data: { entity_id: 'media_player.music', source: 'Kitchen speaker' },
      })
    )
    assert.deepStrictEqual(
      authorize(MediaAction.cases.ZoneOff.make({ entityId: 'switch.zone_a' })),
      Result.succeed({ domain: 'switch', service: 'turn_off', data: { entity_id: 'switch.zone_a' } })
    )
    assert.deepStrictEqual(
      authorize(MediaAction.cases.AllZonesOn.make({})),
      Result.succeed({ domain: 'button', service: 'press', data: { entity_id: 'button.zones_on' } })
    )
  })

  it('refuses unconfigured entities, overridden controls, and missing buttons', () => {
    assert.isTrue(Result.isFailure(authorize(MediaAction.cases.TurnOn.make({ entityId: 'media_player.garage' }))))
    assert.isTrue(
      Result.isFailure(
        authorize(MediaAction.cases.SelectSource.make({ entityId: 'media_player.receiver', source: 'AUX' }))
      )
    )
    assert.isTrue(Result.isFailure(authorize(MediaAction.cases.ZoneOn.make({ entityId: 'switch.porch_light' }))))
    assert.isTrue(Result.isFailure(authorize(MediaAction.cases.AllZonesOff.make({}))))
  })
})
