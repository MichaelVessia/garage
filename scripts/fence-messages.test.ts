import * as BunServices from '@effect/platform-bun/BunServices'
import { assert, it } from '@effect/vitest'
import * as Arr from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'

const FenceMessages = Schema.Struct({ message: Schema.optional(Schema.String) }).pipe(
  Schema.Array,
  Schema.fromJsonString
)
const fenceMessage =
  /^(?=\S)(?:`[^`\n]+`|[^.`\n]|\.(?! ))+\. (?=\S)(?:`[^`\n]+`|[^.`\n]|\.(?! ))+\. Fix: (?=\S)[^`\n]*`[^`\n]+`[^\n]*$/u

it.effect('gives each structural rule a finding, reason, and fix with a code span', () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const entries = yield* fs.readDirectory('rules', { recursive: true })
    const files = Arr.filter(entries, Str.endsWith('.yml'))
    assert.isNotEmpty(files)
    const json = yield* spawner.string(
      ChildProcess.make(
        'bun',
        [
          '-e',
          'const rules = await Promise.all(Bun.argv.slice(1).map(async (file) => Bun.YAML.parse(await Bun.file("rules/" + file).text()))); console.log(JSON.stringify(rules))',
          ...files,
        ],
        { stderr: 'inherit', forceKillAfter: '5 seconds' }
      )
    )
    const rules = yield* Schema.decodeEffect(FenceMessages)(json)
    assert.strictEqual(rules.length, files.length)
    const invalid = Arr.filter(files, (_, index) => !fenceMessage.test(Str.trim(rules[index]?.message ?? '')))
    assert.deepStrictEqual(invalid, [])
  }).pipe(Effect.provide(BunServices.layer))
)
