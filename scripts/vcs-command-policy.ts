import * as Arr from 'effect/Array'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import * as Str from 'effect/String'

type ShellToken = { kind: 'word'; value: string } | { kind: 'redirect'; writes: boolean } | { kind: 'separator' }

const fenceMessage =
  'This command bypasses or changes Git hooks. Git hooks check commits before they enter the repository. Fix: Run `git commit` with the hooks enabled.'

function shellWord(token: string): string {
  let value = ''
  for (const [part, single, double, escaped] of Str.matchAll(
    /'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\([\s\S])|[^'"\\]+/gu
  )(token)) {
    if (double !== undefined) {
      value += Str.replaceAll(/\\([$"`\\])/gu, '$1')(Str.replaceAll('\\\n', '')(double))
    } else {
      value += single ?? (escaped === '\n' ? '' : (escaped ?? part))
    }
  }
  return value
}

function* shellTokens(command: string): Generator<ShellToken> {
  const tokens =
    /[ \t\r]+|#[^\n]*|(?:&>>?|[0-9]*(?:>\||>&|>>?|<>|<&|<<<|<<-?|<))|\n|[;|&()]+|(?:\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[^ \t\r\n;|&<>()'"\\])+/gy
  const line = /[^\n]*(?:\n|$)/y
  const heredocs: Array<{ delimiter: string; stripTabs: boolean }> = []
  let heredoc = Option.none<{ stripTabs: boolean }>()

  for (let match = tokens.exec(command); match !== null; match = tokens.exec(command)) {
    const [token] = match
    if (/^[ \t\r#]/u.test(token)) {
      continue
    }
    if (/^(?:[0-9]*[<>]|&>)/u.test(token)) {
      if (/^[0-9]*<<-?$/u.test(token)) {
        heredoc = Option.some({ stripTabs: Str.endsWith('-')(token) })
      }
      yield { kind: 'redirect', writes: /^(?:[0-9]*(?:>|<>)|&>)/u.test(token) }
      continue
    }
    if (/^[\n;|&()]/u.test(token)) {
      if (token === '\n') {
        for (const { delimiter, stripTabs } of heredocs) {
          line.lastIndex = tokens.lastIndex
          while (line.lastIndex < command.length) {
            const text = line.exec(command)?.[0] ?? ''
            const value = Str.replace(/\n$/u, '')(text)
            if ((stripTabs ? Str.replace(/^\t+/u, '')(value) : value) === delimiter) {
              break
            }
          }
          tokens.lastIndex = line.lastIndex
        }
        heredocs.length = 0
      }
      yield { kind: 'separator' }
      continue
    }

    const value = shellWord(token)
    if (Option.isSome(heredoc)) {
      heredocs.push({ delimiter: value, ...heredoc.value })
      heredoc = Option.none()
    }
    yield { kind: 'word', value }
  }
}

const hookSetting = /^core\.hookspath(?:=|$)/iu
const bypassEnv = /^(?:LEFTHOOK=0$|HUSKY=0$|LEFTHOOK_EXCLUDE=)/u
const assignment = /^[A-Za-z_][A-Za-z0-9_]*=/u
const gitGlobalOptionsWithValue = HashSet.fromIterable([
  '-C',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--super-prefix',
  '--attr-source',
])
const commitOptionsWithValue = HashSet.fromIterable([
  '--message',
  '--file',
  '--author',
  '--date',
  '--cleanup',
  '--reuse-message',
  '--reedit-message',
  '--fixup',
  '--squash',
  '--template',
  '--trailer',
  '--pathspec-from-file',
])
const hookWriters = HashSet.fromIterable([
  'chmod',
  'chown',
  'cp',
  'dd',
  'install',
  'ln',
  'mkdir',
  'mv',
  'patch',
  'rm',
  'rmdir',
  'tee',
  'touch',
  'truncate',
  'unlink',
])

function writesHookPath(value: string): boolean {
  const segments: Array<string> = []
  for (const segment of Str.split('/')(Str.replace(/^of=/u, '')(value))) {
    if (segment === '..' && segments.at(-1) !== '..' && segments.length > 0) {
      segments.pop()
    } else if (segment !== '' && segment !== '.') {
      segments.push(segment)
    }
  }
  return Arr.some(segments, (segment, index) => segment === '.git' && segments[index + 1] === 'hooks')
}

function bypassesGitHooks(args: ReadonlyArray<string>): boolean {
  let index = 0
  while (index < args.length) {
    const arg = args[index] ?? ''
    if (!Str.startsWith('-')(arg)) {
      break
    }
    if (arg === '-c' || arg === '--config-env') {
      if (hookSetting.test(args[index + 1] ?? '')) {
        return true
      }
      index += 2
      continue
    }
    if (/^(?:-c|--config-env=)core\.hookspath=/iu.test(arg)) {
      return true
    }
    index += HashSet.has(gitGlobalOptionsWithValue, arg) ? 2 : 1
  }

  const action = args[index]
  const options = args.slice(index + 1)
  if (action === 'config') {
    const operands = Arr.filter(options, (arg) => !Str.startsWith('-')(arg))
    const [operation, key] = operands
    if (operation === 'get' || Arr.some(options, (arg) => /^--get(?:-|$)/u.test(arg))) {
      return false
    }
    if (operation !== undefined && ['set', 'unset', 'rename-section', 'remove-section'].includes(operation)) {
      return hookSetting.test(key ?? '') || (Str.endsWith('-section')(operation) && operands.includes('core'))
    }
    return (
      hookSetting.test(operation ?? '') &&
      (operands.length > 1 || Arr.some(options, (arg) => /^--(?:unset|add|replace-all)/u.test(arg)))
    )
  }
  if (action === undefined) {
    return false
  }

  for (let offset = 0; offset < options.length; offset += 1) {
    const arg = options[offset] ?? ''
    if (arg === '--') {
      break
    }
    if (Str.startsWith('--no-v')(arg) && Str.startsWith(arg)('--no-verify')) {
      return true
    }
    if (action !== 'commit') {
      continue
    }
    if (HashSet.has(commitOptionsWithValue, arg)) {
      offset += 1
      continue
    }
    if (/^-[^-]/u.test(arg)) {
      for (const [index, option] of Array.from(Str.slice(1)(arg)).entries()) {
        if (option === 'n') {
          return true
        }
        if (Str.includes(option)('mFCSctu')) {
          offset += Number(index === arg.length - 2 && option !== 'u' && option !== 'S')
          break
        }
      }
    }
  }
  return false
}

const envOptionsWithValue = HashSet.fromIterable(['-u', '--unset', '-C', '--chdir', '-S', '--split-string'])
const bunxOptionsWithValue = HashSet.fromIterable(['-p', '--package', '--cwd'])
const npxOptionsWithValue = HashSet.fromIterable(['-p', '--package', '-c', '--call', '--userconfig'])
const bunOptionsWithValue = HashSet.fromIterable(['--cwd', '-c', '--config', '--env-file', '--preload', '-r'])

function stripWrapperOptions(
  args: ReadonlyArray<string>,
  optionsWithValue: HashSet.HashSet<string>
): ReadonlyArray<string> {
  let index = 0
  while (index < args.length) {
    const arg = args[index] ?? ''
    if (arg === '--') {
      return args.slice(index + 1)
    }
    if (!Str.startsWith('-')(arg)) {
      return args.slice(index)
    }
    index += HashSet.has(optionsWithValue, arg) ? 2 : 1
  }
  return []
}

function bypassesHooks(words: ReadonlyArray<string>): boolean {
  const [first, ...args] = words
  if (first === undefined) {
    return false
  }
  if (assignment.test(first)) {
    return bypassEnv.test(first) || bypassesHooks(args)
  }

  const executable = Str.split('/')(first).at(-1)
  switch (executable) {
    case 'env':
      return bypassesHooks(stripWrapperOptions(args, envOptionsWithValue))
    case 'bunx':
      return bypassesHooks(stripWrapperOptions(args, bunxOptionsWithValue))
    case 'npx':
      return bypassesHooks(stripWrapperOptions(args, npxOptionsWithValue))
    case 'command':
      return bypassesHooks(stripWrapperOptions(args, HashSet.empty()))
    case 'exec':
      return bypassesHooks(stripWrapperOptions(args, HashSet.fromIterable(['-a'])))
    case 'bun': {
      const rest = stripWrapperOptions(args, bunOptionsWithValue)
      return (rest[0] === 'x' || rest[0] === 'run') && bypassesHooks(rest.slice(1))
    }
    case 'eval': {
      const script = Arr.join(args[0] === '--' ? args.slice(1) : args, ' ')
      return Option.isSome(applyCommandPolicy(script))
    }
    case 'export':
    case 'declare':
    case 'readonly':
      return Arr.some(args, (arg) => bypassEnv.test(arg))
    case 'git':
      return bypassesGitHooks(args)
    case 'sh':
    case 'bash':
    case 'dash':
    case 'zsh': {
      const option = Arr.findFirstIndex(args, (arg) => /^-[^-]*c/u.test(arg))
      return Option.isSome(option) && Option.isSome(applyCommandPolicy(args[option.value + 1] ?? ''))
    }
    case 'lefthook':
      return Option.contains(
        Arr.findFirst(args, (arg) => !Str.startsWith('-')(arg)),
        'uninstall'
      )
    case 'sed':
    case 'perl':
      return Arr.some(args, (arg) => /^-i/u.test(arg)) && Arr.some(args, writesHookPath)
    default:
      return executable !== undefined && HashSet.has(hookWriters, executable) && Arr.some(args, writesHookPath)
  }
}

export function applyCommandPolicy(command: string): Option.Option<string> {
  let words: Array<string> = []
  let redirect = Option.none<Extract<ShellToken, { kind: 'redirect' }>>()
  for (const token of shellTokens(command)) {
    if (token.kind === 'separator') {
      if (bypassesHooks(words)) {
        return Option.some(fenceMessage)
      }
      words = []
      redirect = Option.none()
      continue
    }
    if (token.kind === 'redirect') {
      redirect = Option.some(token)
      continue
    }
    if (Option.isSome(redirect)) {
      if (redirect.value.writes && writesHookPath(token.value)) {
        return Option.some(fenceMessage)
      }
      redirect = Option.none()
      continue
    }
    if (words.length === 0 && ['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{'].includes(token.value)) {
      continue
    }
    words.push(token.value)
  }
  return bypassesHooks(words) ? Option.some(fenceMessage) : Option.none()
}
