import * as BunServices from '@effect/platform-bun/BunServices'
import { assert, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'

import claudeSettings from '../.claude/settings.json' with { type: 'json' }
import { hookDecision } from './hooks/block-git-no-verify.js'
import { applyCommandPolicy } from './vcs-command-policy.js'

it.each([
  'git commit --no-verify',
  'git commit --no-ver',
  'git commit --no-"verify"',
  'git commit --no-\\\nverify',
  'git commit -n',
  'git commit -nm "message"',
  'git commit -anm message',
  'git commit -an -m message',
  'git -C "../repo with spaces" commit -n',
  'git commit <message.txt -n',
  'git push --no-verify',
  'LEFTHOOK=0 git commit -m message',
  'env LEFTHOOK_EXCLUDE="lint,format" git commit',
  "env -i HUSKY='0' git commit",
  'env -u FOO git commit --no-verify',
  'command -p git commit -n',
  'export HUSKY=0; git commit',
  'git -c core.hooksPath=/dev/null commit',
  'git -c "CORE.hooksPath=/dev/null" commit',
  'git -ccore.hooksPath=/dev/null commit',
  'git config --local core.hooksPath /dev/null',
  'git config set core.hooksPath /dev/null',
  'git config --unset core.hooksPath',
  'lefthook uninstall',
  'bunx lefthook uninstall',
  'bunx --bun lefthook uninstall',
  'npx --yes lefthook uninstall',
  'bun --cwd . x lefthook uninstall',
  'eval "git commit -n"',
  'rm -rf .git/hooks',
  'cp replacement .git//hooks/pre-commit',
  "sed -i 's/a/b/' .git/hooks/pre-commit",
  'echo body > ./.git/hooks/pre-commit',
  'echo body 2>> "../repo with spaces/.git/hooks/pre-commit"',
  'echo body >| folder/../.git/hooks/pre-commit',
  'printf body | tee .git/hooks/pre-commit',
  'printf body >& .git/hooks/pre-commit',
  'cat <<EOF\ndata\nEOF\ngit commit -n',
  'cat <<EOF > .git/hooks/pre-commit\ndata\nEOF',
  'if true; then git commit -n; fi',
  'echo first && ( git commit -n )',
  'bash -lc "sh -c \'git commit -n\'"',
])('denies %s', (command) => {
  assert.match(
    Option.getOrElse(applyCommandPolicy(command), () => ''),
    /Git hooks\. [^.]+\. Fix: .*`git commit`/u
  )
})

it.each([
  'git commit -m "mentions -n and --no-verify"',
  'git commit -m --no-verify',
  'git commit --message --no-verify',
  'git commit --message=--no-verify',
  'git commit -am"mentions -n"',
  'git commit -amn',
  'git commit -mn',
  'git commit -m ""',
  'git commit -m "cat > .git/hooks/pre-commit; git commit -n"',
  'git commit -- --no-verify',
  'git commit # --no-verify',
  "cat <<'EOF' > example.txt\ngit commit -n\nEOF",
  "cat <<-EOF <<'END'\n\tgit commit -n\n\tEOF\ngit commit --no-verify\nEND",
  "cat <<< 'git commit -n'",

  'git config --get core.hooksPath',
  'git config get core.hooksPath',
  'git config core.hooksPath',
  'git config user.name "core.hooksPath"',
  'git -c core.editor=vim commit',
  'git merge --no-ff topic',
  'echo "LEFTHOOK=0 HUSKY=0"',
  'LEFTHOOK=1 git commit',
  'lefthook run pre-commit',
  'cat < .git/hooks/pre-commit',
  'ls .git/hooks',
  'echo body > .git/hooks-backup',
  'bash -c \'git commit -m "mentions -n and --no-verify"\'',
])('allows %s', (command) => {
  assert.isTrue(Option.isNone(applyCommandPolicy(command)))
})

const Json = Schema.fromJsonString(Schema.Unknown)

it.effect('uses the configured Claude Bash hook to allow or deny a tool call', () =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const project = yield* path.fromFileUrl(new URL('..', import.meta.url))
    const [hook] = claudeSettings.hooks.PreToolUse
    assert.strictEqual(hook?.matcher, 'Bash')
    const command = hook?.hooks[0]?.command ?? ''

    yield* Effect.forEach(
      [
        { input: 'git commit -n', decision: 'deny' },
        { input: 'git commit -m "mentions --no-verify"', decision: undefined },
      ],
      ({ input, decision }) =>
        Effect.gen(function* () {
          const payload = yield* Schema.encodeEffect(Json)({ tool_name: 'Bash', tool_input: { command: input } })
          const child = yield* spawner.spawn(
            ChildProcess.make('sh', ['-c', command], {
              env: { CLAUDE_PROJECT_DIR: project },
              extendEnv: true,
              stderr: 'inherit',
              forceKillAfter: '5 seconds',
              stdin: Stream.make(new TextEncoder().encode(payload)),
            })
          )
          const stdout = yield* child.stdout.pipe(Stream.decodeText, Stream.mkString)
          const code = yield* child.exitCode
          assert.strictEqual(Number(code), 0)
          const expected = hookDecision(payload)
          assert.strictEqual(expected.hookSpecificOutput?.permissionDecision, decision)
          const output = yield* Schema.decodeEffect(Json)(stdout)
          assert.deepStrictEqual(output, expected)
        }),
      { concurrency: 2, discard: true }
    )
  }).pipe(Effect.provide(BunServices.layer))
)
