import * as BunRuntime from '@effect/platform-bun/BunRuntime'
import * as BunServices from '@effect/platform-bun/BunServices'
import * as Arr from 'effect/Array'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as R from 'effect/Record'
import * as Stream from 'effect/Stream'
import * as Str from 'effect/String'

const run = Effect.fn('precommit.run')(function* (
  command: string,
  args: ReadonlyArray<string>,
  options: ChildProcess.CommandOptions = {}
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(
    ChildProcess.make(command, args, { stderr: 'inherit', forceKillAfter: '5 seconds', ...options })
  )
  const output = yield* child.stdout.pipe(Stream.decodeText, Stream.mkString)
  const code = yield* child.exitCode
  if (code !== 0) {
    return yield* new Cause.UnknownError(code, `${command} ${Arr.join(args, ' ')} exited with status ${code}.`)
  }
  return output
}, Effect.scoped)

type FileError = Effect.Error<ReturnType<FileSystem.FileSystem['lstat']>>

const reuseDependencies = Effect.fn('precommit.reuseDependencies')(function* (
  roots: { working: string; staged: string },
  directory: string
): Effect.fn.Return<void, FileError, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const source = path.join(roots.working, directory)
  const target = path.join(roots.staged, directory)
  if (!(yield* fs.exists(source))) {
    return
  }

  yield* fs.makeDirectory(target, { recursive: true })
  const entries = yield* fs.readDirectoryEntries(source)
  yield* Effect.forEach(
    entries,
    (entry) =>
      Effect.gen(function* () {
        const { name } = entry
        const from = path.join(source, name)
        const to = path.join(target, name)
        if (entry.type === 'SymbolicLink') {
          const link = yield* fs.readLink(from)
          const resolved = path.resolve(source, link)
          const destination = Str.startsWith(`${roots.working}${path.sep}`)(resolved)
            ? path.join(roots.staged, path.relative(roots.working, resolved))
            : resolved
          yield* fs.symlink(destination, to)
        } else if (entry.type === 'Directory' && (Str.startsWith('@')(name) || name === '.bin')) {
          yield* reuseDependencies(roots, path.join(directory, name))
        } else if (!Str.startsWith('.')(name) || name === '.bun') {
          yield* fs.symlink(from, to)
        }
      }),
    { concurrency: 16, discard: true }
  )
})

function validationEnv(gitVars: string) {
  const excluded = Str.split('\n')(gitVars)
  return R.filter(Bun.env, (_, name) => !excluded.includes(name))
}

const validateStagedIndex = Effect.fn('precommit.validateStagedIndex')(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const working = yield* run('git', ['rev-parse', '--show-toplevel']).pipe(Effect.map(Str.trimEnd))
  const tree = yield* run('git', ['write-tree']).pipe(Effect.map(Str.trim))
  const workspace = yield* fs.makeTempDirectoryScoped({ prefix: 'garage-precommit-' })
  const staged = path.join(workspace, 'staged')
  yield* fs.makeDirectory(staged)
  const gitVars = yield* run('git', ['rev-parse', '--local-env-vars'])
  const env = validationEnv(gitVars)
  const temporaryIndex = { cwd: working, extendEnv: true, env: { GIT_INDEX_FILE: path.join(workspace, 'index') } }

  yield* run('git', ['read-tree', tree], temporaryIndex)
  yield* run(
    'git',
    [`--work-tree=${staged}`, 'checkout-index', '--all', '--ignore-skip-worktree-bits', `--prefix=${staged}/`],
    temporaryIndex
  )
  const files = yield* run('git', ['ls-files', '-z'], temporaryIndex)

  yield* Effect.forEach(
    Arr.filter(Str.split('\0')(files), (file) => path.basename(file) === 'package.json'),
    (manifest) => reuseDependencies({ working, staged }, path.join(path.dirname(manifest), 'node_modules')),
    { concurrency: 4, discard: true }
  )
  yield* run('bun', ['run', 'validate'], { cwd: staged, env, stdin: 'inherit', stdout: 'inherit' })
}, Effect.scoped)

if (import.meta.main) {
  BunRuntime.runMain(validateStagedIndex().pipe(Effect.provide(BunServices.layer)))
}
