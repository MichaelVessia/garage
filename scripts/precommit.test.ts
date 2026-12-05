import * as BunServices from '@effect/platform-bun/BunServices'
import { assert, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as Stream from 'effect/Stream'
import * as Str from 'effect/String'

it.effect('validates the staged files and resolves workspace links inside the staged tree', () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const repo = yield* fs.makeTempDirectoryScoped({ prefix: 'garage-precommit-test-' })
    const index = path.join(repo, '.git', 'index')
    const git = Effect.fnUntraced(function* (...args: Array<string>) {
      const code = yield* spawner.exitCode(
        ChildProcess.make('git', args, { cwd: repo, stderr: 'inherit', forceKillAfter: '5 seconds' })
      )
      assert.strictEqual(Number(code), 0)
    })
    const write = (file: string, content: string) => fs.writeFileString(path.join(repo, file), content)
    const check = Effect.fnUntraced(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make(
          'sh',
          ['-c', String.raw`script=$(git show :scripts/precommit.ts) && printf "%s\n" "$script" | bun run -`],
          {
            cwd: repo,
            env: { GIT_INDEX_FILE: index },
            extendEnv: true,
            stderr: 'inherit',
            forceKillAfter: '5 seconds',
          }
        )
      )
      const output = yield* child.stdout.pipe(Stream.decodeText, Stream.mkString)
      const code = yield* child.exitCode
      return { code: Number(code), output }
    })

    yield* git('init', '--quiet')
    yield* fs.makeDirectory(path.join(repo, 'apps/example'), { recursive: true })
    yield* fs.makeDirectory(path.join(repo, 'node_modules/@fixture'), { recursive: true })
    yield* fs.makeDirectory(path.join(repo, 'node_modules/@effect'))
    yield* fs.makeDirectory(path.join(repo, 'scripts'))
    const script = yield* path.fromFileUrl(new URL('./precommit.ts', import.meta.url))
    yield* fs.copyFile(script, path.join(repo, 'scripts/precommit.ts'))
    yield* Effect.forEach(
      ['effect', '@effect/platform-bun'],
      (name) =>
        Effect.gen(function* () {
          const source = yield* path.fromFileUrl(new URL(`../node_modules/${name}`, import.meta.url))
          yield* fs.symlink(source, path.join(repo, 'node_modules', name))
        }),
      { concurrency: 2, discard: true }
    )
    yield* fs.symlink('../../apps/example', path.join(repo, 'node_modules/@fixture/example'))
    yield* write('.gitignore', 'node_modules/\n')
    yield* write('package.json', '{"scripts":{"validate":"bun run check.ts"}}')
    yield* write('apps/example/package.json', '{"name":"@fixture/example","main":"./value.ts"}')
    yield* write(
      'check.ts',
      "import value from '@fixture/example'; console.log(value); if (value !== 'valid') process.exit(22)"
    )

    yield* write('apps/example/value.ts', "export default 'broken'")
    yield* git('add', '.')
    yield* write('apps/example/value.ts', "export default 'valid'")
    yield* write('scripts/precommit.ts', "throw new Error('unstaged runner')")
    const broken = yield* check()
    assert.strictEqual(broken.code, 1, broken.output)
    assert.strictEqual(Str.split('\n')(broken.output)[0], 'broken')

    yield* git('add', 'apps/example/value.ts')
    yield* write('apps/example/value.ts', "export default 'broken'")
    yield* write('package.json', '{"scripts":{"validate":"exit 33"}}')
    const clean = yield* check()
    assert.strictEqual(clean.code, 0, clean.output)
    assert.strictEqual(Str.trim(clean.output), 'valid')
    const workingFile = yield* fs.readFileString(path.join(repo, 'apps/example/value.ts'))
    assert.strictEqual(workingFile, "export default 'broken'")
  }).pipe(Effect.provide(BunServices.layer))
)
