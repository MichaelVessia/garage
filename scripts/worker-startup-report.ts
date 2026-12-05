import * as BunRuntime from '@effect/platform-bun/BunRuntime'
import * as Arr from 'effect/Array'
import * as Cause from 'effect/Cause'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Record from 'effect/Record'
import * as Str from 'effect/String'

const workerEntries = [
  'apps/subq/server/src/SubqWorker.ts',
  'apps/logbook/server/src/LogbookWorker.ts',
  'apps/battleblocks/server/src/BattleblocksWorker.ts',
  'apps/beltworks/server/src/BeltworksWorker.ts',
]

const forbiddenPackages = ['@effect/vitest', 'vitest', 'happy-dom', 'oxlint', '@ast-grep/cli', 'fallow', 'alchemy/test']
const mebibyte = 1024 ** 2
const sizeLimit = 64 * mebibyte
const sizeNotices = {
  'within-limit': '',
  warning: ' [WARNING: above 50%]',
  'over-limit': ' [ERROR: exceeds size limit]',
}

interface WorkerBundle {
  readonly entrypoint: string
  readonly bytes: number
  readonly importPaths: ReadonlyArray<string>
}

interface WorkerBundleAnalysis {
  readonly entrypoint: string
  readonly bytes: number
  readonly sizeStatus: 'within-limit' | 'warning' | 'over-limit'
  readonly forbiddenImports: ReadonlyArray<string>
}

const isPackagePath = (path: string, name: string) => path === name || Str.startsWith(`${name}/`)(path)

export const analyzeWorkerBundle = ({ entrypoint, bytes, importPaths }: WorkerBundle): WorkerBundleAnalysis => {
  const packagePaths = Arr.map(importPaths, (path) => {
    const normalizedPath = Str.replaceAll('\\', '/')(path)
    const installedPath = Str.split('/node_modules/')(normalizedPath).at(-1) ?? normalizedPath
    return Str.replace(/^node_modules\//u, '')(installedPath)
  })
  const forbiddenImports = Arr.filter(forbiddenPackages, (name) =>
    Arr.some(
      packagePaths,
      (path) =>
        isPackagePath(path, name) ||
        (name === 'alchemy/test' && /^alchemy\/(?:src|lib)\/test(?:\/|\.[cm]?[jt]s$)/u.test(path))
    )
  )
  const sizeStatus = bytes > sizeLimit ? 'over-limit' : bytes > sizeLimit / 2 ? 'warning' : 'within-limit'
  return { entrypoint, bytes, sizeStatus, forbiddenImports }
}

export const formatWorkerBundleReport = (analyses: ReadonlyArray<WorkerBundleAnalysis>): string =>
  Arr.join(
    Arr.map(analyses, ({ entrypoint, bytes, sizeStatus, forbiddenImports }) => {
      const size = `${(bytes / mebibyte).toFixed(2)} MiB / 64 MiB (${((bytes / sizeLimit) * 100).toFixed(2)}%)`
      const importNotice = Arr.isReadonlyArrayNonEmpty(forbiddenImports)
        ? ` [ERROR: forbidden imports: ${Arr.join(forbiddenImports, ', ')}]`
        : ''
      return `${entrypoint}: ${size}${sizeNotices[sizeStatus]}${importNotice}`
    }),
    '\n'
  )

const buildWorker = Effect.fn('workerStartupReport.buildWorker')(function* (entrypoint: string) {
  const build = yield* Effect.tryPromise({
    try: () =>
      Bun.build({
        entrypoints: [entrypoint],
        target: 'node',
        conditions: ['worker'],
        define: { 'globalThis.__ALCHEMY_RUNTIME__': 'true' },
        external: ['cloudflare:*', '@alchemy.run/frontend-frameworks/*', 'react-devtools-core'],
        metafile: true,
        minify: true,
        throw: false,
      }),
    catch: (cause) => new Cause.UnknownError(cause, `Could not bundle ${entrypoint}`),
  })
  if (build.success === false || build.metafile === undefined) {
    return yield* Effect.die(
      `Could not bundle ${entrypoint}\n${Arr.join(
        Arr.map(build.logs, (log) => log.message),
        '\n'
      )}`
    )
  }

  const inputs = Record.toEntries(build.metafile.inputs)
  const importPaths = Arr.flatMap(inputs, ([path, input]) => [
    path,
    ...Arr.flatMap(input.imports, (item) => (item.original === undefined ? [item.path] : [item.path, item.original])),
  ])
  const bytes = Arr.reduce(build.outputs, 0, (total, output) => total + output.size)
  return analyzeWorkerBundle({ entrypoint, bytes, importPaths })
})

const report = Effect.gen(function* () {
  const analyses = yield* Effect.forEach(workerEntries, buildWorker, { concurrency: 1 })
  yield* Console.log(formatWorkerBundleReport(analyses))
  if (
    Arr.some(
      analyses,
      ({ sizeStatus, forbiddenImports }) => sizeStatus === 'over-limit' || Arr.isReadonlyArrayNonEmpty(forbiddenImports)
    )
  ) {
    return yield* Effect.die('Worker bundle checks failed')
  }
})

if (import.meta.main) {
  BunRuntime.runMain(report)
}
