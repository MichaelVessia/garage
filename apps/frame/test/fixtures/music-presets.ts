import { MusicPresetId } from '#shared'

export const presetScript = 'script.play_demo_preset'
export const presetId = MusicPresetId.make('morning')
export const preset = { id: presetId, label: 'Morning Mix' }
export const presetMediaId = 'library://playlist/101'
const presetEntry = `{"id":"${preset.id}","label":"${preset.label}","mediaId":"${presetMediaId}"}`
export const presetJson = `[${presetEntry}]`
export const duplicatePresetJson = `[${presetEntry},${presetEntry}]`
