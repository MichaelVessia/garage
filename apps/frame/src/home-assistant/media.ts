import * as Arr from 'effect/Array'
import * as Data from 'effect/Data'
import * as Function from 'effect/Function'
import * as Hash from 'effect/Hash'
import * as Match from 'effect/Match'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'

import { MusicPreset } from '#shared'
import type { MediaAction, MediaControl, MediaPlayer, MediaPlayerStatus, SpeakerZone } from '#shared'

import type { EntityStateResponse } from './api-schema.js'

export interface MediaPlayerConfig {
  readonly entityId: string
  readonly controls: Option.Option<ReadonlyArray<MediaControl>>
}

export const spotifyPlayerConfig = (entityId: string): MediaPlayerConfig => ({
  entityId,
  controls: Option.some(['playback', 'source']),
})

export type MediaSlot = Data.TaggedEnum<{
  readonly Player: { readonly player: MediaPlayerConfig }
  readonly Zones: Record<never, never>
}>

const MediaSlot = Data.taggedEnum<MediaSlot>()

export interface MediaConfig {
  readonly slots: ReadonlyArray<MediaSlot>
  readonly zones: ReadonlyArray<string>
  readonly allOn: Option.Option<string>
  readonly allOff: Option.Option<string>
  readonly spotify: Option.Option<string>
  readonly quickPlay: Option.Option<QuickPlayConfig>
}

const ConfiguredPreset = MusicPreset.mapFields((fields) => ({
  ...fields,
  mediaId: Schema.Trimmed.check(Schema.isNonEmpty()),
  mediaType: Schema.optionalKey(
    Schema.Literals(['album', 'artist', 'audiobook', 'folder', 'playlist', 'podcast', 'radio', 'track'])
  ),
}))

interface QuickPlayConfig {
  readonly script: string
  readonly presets: ReadonlyArray<typeof ConfiguredPreset.Type>
}

const decodePresets = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Array(ConfiguredPreset)))

export const parseQuickPlay = ({
  script,
  presets,
}: {
  readonly script: string
  readonly presets: string
}): Result.Result<Option.Option<QuickPlayConfig>, string> => {
  if (script === '' && presets === '') {
    return Result.succeed(Option.none())
  }

  if (!/^script\.[a-z0-9_]+$/u.test(script)) {
    return Result.fail('Configure a script entity for Quick Play')
  }

  return decodePresets(presets).pipe(
    Result.mapError(() => 'Quick Play requires a JSON array of presets'),
    Result.flatMap((items) =>
      items.length === 0 || Arr.dedupe(Arr.map(items, ({ id }) => id)).length !== items.length
        ? Result.fail('Quick Play requires at least one preset and unique preset IDs')
        : Result.succeed(Option.some({ script: Str.slice('script.'.length)(script), presets: items }))
    )
  )
}

export const publicMusicPresets = (config: MediaConfig): ReadonlyArray<MusicPreset> =>
  Option.match(config.quickPlay, {
    onNone: () => [],
    onSome: ({ presets }) => Arr.map(presets, ({ id, label }) => ({ id, label })),
  })

const CONTROLS: ReadonlyArray<MediaControl> = ['power', 'playback', 'volume', 'mute', 'source']

const ZONES_SLOT = 'zones'

const isControl = (token: string): token is MediaControl => Arr.some(CONTROLS, (control) => control === token)

const splitList = (raw: string): ReadonlyArray<string> =>
  Arr.filter(Arr.map(Str.split(',')(raw), Str.trim), (entry) => entry !== '')

const parseSlot = (entry: string): Result.Result<MediaSlot, string> => {
  if (entry === ZONES_SLOT) {
    return Result.succeed(MediaSlot.Zones())
  }

  const [entityId, overrides] = Str.split('=')(entry)

  if (!Str.startsWith('media_player.')(entityId)) {
    return Result.fail(`"${entityId}" is not a media_player entity`)
  }

  if (overrides === undefined) {
    return Result.succeed(MediaSlot.Player({ player: { entityId, controls: Option.none() } }))
  }

  const tokens = Arr.filter(Str.split('+')(overrides), (token) => token !== '')
  const unknown = Arr.filter(tokens, (token) => !isControl(token))

  return Arr.isReadonlyArrayNonEmpty(unknown)
    ? Result.fail(`unknown controls for ${entityId}: ${Arr.join(unknown, ', ')}`)
    : Result.succeed(
        MediaSlot.Player({
          player: { entityId, controls: Option.some(Arr.filter(CONTROLS, (control) => tokens.includes(control))) },
        })
      )
}

export const parseMediaSlots = (raw: string): Result.Result<ReadonlyArray<MediaSlot>, string> =>
  Result.all(Arr.map(splitList(raw), parseSlot))

export const parseEntityList: {
  (domain: string): (raw: string) => Result.Result<ReadonlyArray<string>, string>
  (raw: string, domain: string): Result.Result<ReadonlyArray<string>, string>
} = Function.dual(2, (raw: string, domain: string): Result.Result<ReadonlyArray<string>, string> => {
  const entities = splitList(raw)
  const foreign = Arr.filter(entities, (entity) => !Str.startsWith(`${domain}.`)(entity))

  return Arr.isReadonlyArrayNonEmpty(foreign)
    ? Result.fail(`not ${domain} entities: ${Arr.join(foreign, ', ')}`)
    : Result.succeed(entities)
})

const isZones = (slot: MediaSlot) => Match.valueTags(slot, { Player: () => false, Zones: () => true })

export const mediaLayout = (config: MediaConfig): ReadonlyArray<MediaSlot> => {
  const hasZones = Arr.isReadonlyArrayNonEmpty(config.zones)
  const slots = Arr.filter(config.slots, (slot) => hasZones || !isZones(slot))

  return hasZones && !Arr.some(slots, isZones) ? [...slots, MediaSlot.Zones()] : slots
}

const FEATURE = {
  pause: 1,
  volumeSet: 4,
  volumeMute: 8,
  previousTrack: 16,
  nextTrack: 32,
  turnOn: 128,
  turnOff: 256,
  volumeStep: 1024,
  selectSource: 2048,
  play: 16_384,
} as const

const supports = (features: number, ...bits: ReadonlyArray<number>) =>
  Arr.some(bits, (bit) => Math.floor(features / bit) % 2 === 1)

const controlsFor = (
  features: number,
  sources: ReadonlyArray<string>,
  override: Option.Option<ReadonlyArray<MediaControl>>
): ReadonlyArray<MediaControl> => {
  const supported = {
    power: supports(features, FEATURE.turnOn, FEATURE.turnOff),
    playback: supports(features, FEATURE.pause, FEATURE.play),
    volume: supports(features, FEATURE.volumeSet, FEATURE.volumeStep),
    mute: supports(features, FEATURE.volumeMute),
    source: supports(features, FEATURE.selectSource) && Arr.isReadonlyArrayNonEmpty(sources),
  } satisfies Record<MediaControl, boolean>

  return Arr.filter(
    CONTROLS,
    (control) =>
      supported[control] &&
      Option.match(override, { onNone: () => true, onSome: (allowed) => allowed.includes(control) })
  )
}

const statusOf = (state: string): MediaPlayerStatus =>
  Match.value(state).pipe(
    Match.whenOr('off', 'standby', (): MediaPlayerStatus => 'off'),
    Match.when('idle', (): MediaPlayerStatus => 'idle'),
    Match.when('playing', (): MediaPlayerStatus => 'playing'),
    Match.when('paused', (): MediaPlayerStatus => 'paused'),
    Match.whenOr('unavailable', 'unknown', (): MediaPlayerStatus => 'unavailable'),
    Match.orElse((): MediaPlayerStatus => 'on')
  )

const artVersion = (picture: Option.Option<string>) =>
  Option.getOrNull(Option.map(picture, (value) => Math.abs(Hash.string(value)).toString(36)))

export const toMediaPlayer: {
  (state: Option.Option<EntityStateResponse>): (player: MediaPlayerConfig) => MediaPlayer
  (player: MediaPlayerConfig, state: Option.Option<EntityStateResponse>): MediaPlayer
} = Function.dual(2, (player: MediaPlayerConfig, state: Option.Option<EntityStateResponse>): MediaPlayer =>
  Option.match(state, {
    onNone: (): MediaPlayer => ({
      entityId: player.entityId,
      name: player.entityId,
      status: 'unavailable',
      controls: [],
      canSkip: false,
      isMuted: false,
      volume: null,
      source: null,
      sources: [],
      nowPlaying: null,
    }),
    onSome: (state): MediaPlayer => {
      const { state: raw, attributes } = state
      const features = attributes.supported_features ?? 0
      const sources = attributes.source_list ?? []
      const status = statusOf(raw)
      const title = attributes.media_title ?? null

      return {
        entityId: player.entityId,
        name: attributes.friendly_name ?? player.entityId,
        status,
        controls: controlsFor(features, sources, player.controls),
        canSkip: supports(features, FEATURE.previousTrack, FEATURE.nextTrack),
        isMuted: attributes.is_volume_muted ?? false,
        volume: attributes.volume_level ?? null,
        source: attributes.source ?? null,
        sources,
        nowPlaying:
          title === null || status === 'off' || status === 'unavailable'
            ? null
            : {
                title,
                artist: attributes.media_artist ?? null,
                artVersion: artVersion(artworkPath(state)),
              },
      }
    },
  })
)

export const toSpeakerZone: {
  (state: Option.Option<EntityStateResponse>): (entityId: string) => SpeakerZone
  (entityId: string, state: Option.Option<EntityStateResponse>): SpeakerZone
} = Function.dual(2, (entityId: string, state: Option.Option<EntityStateResponse>): SpeakerZone =>
  Option.match(state, {
    onNone: (): SpeakerZone => ({ entityId, name: entityId, isOn: false, isAvailable: false }),
    onSome: ({ state: raw, attributes }): SpeakerZone => ({
      entityId,
      name: attributes.friendly_name ?? entityId,
      isOn: raw === 'on',
      isAvailable: raw !== 'unavailable' && raw !== 'unknown',
    }),
  })
)

export interface ServiceCall {
  readonly domain: 'media_player' | 'switch' | 'button' | 'script'
  readonly service: string
  readonly data: Readonly<Record<string, string | boolean>>
}

const playerConfigs = (config: MediaConfig): ReadonlyArray<MediaPlayerConfig> => [
  ...Arr.map(Option.toArray(config.spotify), spotifyPlayerConfig),
  ...Arr.filterMap(config.slots, (slot) =>
    Match.valueTags(slot, {
      Player: ({ player }): Result.Result<MediaPlayerConfig, void> => Result.succeed(player),
      Zones: (): Result.Result<MediaPlayerConfig, void> => Result.failVoid,
    })
  ),
]

const playerCall = (
  config: MediaConfig,
  entityId: string,
  control: MediaControl,
  service: string,
  data: Readonly<Record<string, string | boolean>> = {}
): Result.Result<ServiceCall, string> =>
  Option.match(
    Arr.findFirst(playerConfigs(config), (player) => player.entityId === entityId),
    {
      onNone: () => Result.fail(`${entityId} is not a configured media player`),
      onSome: (player) =>
        Option.exists(player.controls, (allowed) => !allowed.includes(control))
          ? Result.fail(`${control} is not enabled for ${entityId}`)
          : Result.succeed({ domain: 'media_player', service, data: { entity_id: entityId, ...data } }),
    }
  )

const zoneCall = (config: MediaConfig, entityId: string, service: string): Result.Result<ServiceCall, string> =>
  config.zones.includes(entityId)
    ? Result.succeed({ domain: 'switch', service, data: { entity_id: entityId } })
    : Result.fail(`${entityId} is not a configured speaker zone`)

const buttonCall = (button: Option.Option<string>, label: string): Result.Result<ServiceCall, string> =>
  Option.match(button, {
    onNone: () => Result.fail(`no ${label} button is configured`),
    onSome: (entityId) => Result.succeed({ domain: 'button', service: 'press', data: { entity_id: entityId } }),
  })

export const authorizeMediaAction: {
  (action: MediaAction): (config: MediaConfig) => Result.Result<ServiceCall, string>
  (config: MediaConfig, action: MediaAction): Result.Result<ServiceCall, string>
} = Function.dual(2, (config: MediaConfig, action: MediaAction): Result.Result<ServiceCall, string> =>
  Match.valueTags(action, {
    TurnOn: ({ entityId }) => playerCall(config, entityId, 'power', 'turn_on'),
    TurnOff: ({ entityId }) => playerCall(config, entityId, 'power', 'turn_off'),
    PlayPause: ({ entityId }) => playerCall(config, entityId, 'playback', 'media_play_pause'),
    PreviousTrack: ({ entityId }) => playerCall(config, entityId, 'playback', 'media_previous_track'),
    NextTrack: ({ entityId }) => playerCall(config, entityId, 'playback', 'media_next_track'),
    VolumeUp: ({ entityId }) => playerCall(config, entityId, 'volume', 'volume_up'),
    VolumeDown: ({ entityId }) => playerCall(config, entityId, 'volume', 'volume_down'),
    SetMute: ({ entityId, muted }) => playerCall(config, entityId, 'mute', 'volume_mute', { is_volume_muted: muted }),
    SelectSource: ({ entityId, source }) => playerCall(config, entityId, 'source', 'select_source', { source }),
    ZoneOn: ({ entityId }) => zoneCall(config, entityId, 'turn_on'),
    ZoneOff: ({ entityId }) => zoneCall(config, entityId, 'turn_off'),
    AllZonesOn: () => buttonCall(config.allOn, 'all-zones-on'),
    AllZonesOff: () => buttonCall(config.allOff, 'all-zones-off'),
    PlayMusicPreset: ({ presetId }) => {
      if (Option.isSome(config.quickPlay)) {
        const { script, presets } = config.quickPlay.value
        const preset = Arr.findFirst(presets, ({ id }) => id === presetId)

        if (Option.isSome(preset)) {
          return Result.succeed<ServiceCall>({
            domain: 'script',
            service: script,
            data: { media_id: preset.value.mediaId, media_type: preset.value.mediaType ?? 'playlist' },
          })
        }
      }

      return Result.fail('This music preset is not configured')
    },
  })
)

export const isArtworkEntity: {
  (entityId: string): (config: MediaConfig) => boolean
  (config: MediaConfig, entityId: string): boolean
} = Function.dual(2, (config: MediaConfig, entityId: string): boolean =>
  Arr.some(playerConfigs(config), (player) => player.entityId === entityId)
)

const ARTWORK_PREFIX = '/api/media_player_proxy/'

export const artworkPath = (state: EntityStateResponse): Option.Option<string> =>
  Arr.findFirst(
    [state.attributes.entity_picture_local, state.attributes.entity_picture],
    (path): path is string => typeof path === 'string' && Str.startsWith(ARTWORK_PREFIX)(path)
  )
