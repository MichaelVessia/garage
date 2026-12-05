import * as Schema from 'effect/Schema'

const MediaControl = Schema.Literals(['power', 'playback', 'volume', 'mute', 'source'])

export type MediaControl = typeof MediaControl.Type

const MediaPlayerStatus = Schema.Literals(['off', 'on', 'idle', 'playing', 'paused', 'unavailable'])

export type MediaPlayerStatus = typeof MediaPlayerStatus.Type

const NowPlaying = Schema.Struct({
  title: Schema.String,
  artist: Schema.NullOr(Schema.String),
  artVersion: Schema.NullOr(Schema.String),
})

const MediaPlayer = Schema.Struct({
  entityId: Schema.String,
  name: Schema.String,
  status: MediaPlayerStatus,
  controls: Schema.Array(MediaControl),
  canSkip: Schema.Boolean,
  isMuted: Schema.Boolean,
  volume: Schema.NullOr(Schema.Finite),
  source: Schema.NullOr(Schema.String),
  sources: Schema.Array(Schema.String),
  nowPlaying: Schema.NullOr(NowPlaying),
})

export type MediaPlayer = typeof MediaPlayer.Type

const SpeakerZone = Schema.Struct({
  entityId: Schema.String,
  name: Schema.String,
  isOn: Schema.Boolean,
  isAvailable: Schema.Boolean,
})

export type SpeakerZone = typeof SpeakerZone.Type

const SpeakerZones = Schema.Struct({
  zones: Schema.Array(SpeakerZone),
  hasAllOn: Schema.Boolean,
  hasAllOff: Schema.Boolean,
})

export type SpeakerZones = typeof SpeakerZones.Type

export const MediaCard = Schema.TaggedUnion({
  PlayerCard: { player: MediaPlayer },
  ZonesCard: { speakers: SpeakerZones },
})

export type MediaCard = typeof MediaCard.Type

export const MusicPresetId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/u)).pipe(
  Schema.brand('MusicPresetId')
)

export const MusicPreset = Schema.Struct({
  id: MusicPresetId,
  label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(48)),
})

export type MusicPreset = typeof MusicPreset.Type

export class MediaSnapshot extends Schema.Class<MediaSnapshot, { readonly brand: unique symbol }>('MediaSnapshot')({
  spotify: Schema.NullOr(MediaPlayer),
  cards: Schema.Array(MediaCard),
  presets: Schema.Array(MusicPreset),
}) {}

const Entity = { entityId: Schema.String }

export const MediaAction = Schema.TaggedUnion({
  TurnOn: Entity,
  TurnOff: Entity,
  PlayPause: Entity,
  PreviousTrack: Entity,
  NextTrack: Entity,
  VolumeUp: Entity,
  VolumeDown: Entity,
  SetMute: { ...Entity, muted: Schema.Boolean },
  SelectSource: { ...Entity, source: Schema.NonEmptyString },
  ZoneOn: Entity,
  ZoneOff: Entity,
  AllZonesOn: {},
  AllZonesOff: {},
  PlayMusicPreset: { presetId: MusicPresetId },
})

export type MediaAction = typeof MediaAction.Type
