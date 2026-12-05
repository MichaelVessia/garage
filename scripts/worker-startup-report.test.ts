import { assert, it } from '@effect/vitest'
import * as Arr from 'effect/Array'

import { analyzeWorkerBundle, formatWorkerBundleReport } from './worker-startup-report.js'

const entrypoint = 'apps/subq/server/src/SubqWorker.ts'
const mebibyte = 1024 ** 2

it('reports sizes above half the limit and flags sizes above the full limit', () => {
  const analyses = Arr.map([32 * mebibyte, 32 * mebibyte + 1, 64 * mebibyte, 65 * mebibyte], (bytes) =>
    analyzeWorkerBundle({ entrypoint, bytes, importPaths: [] })
  )

  assert.deepStrictEqual(
    Arr.map(analyses, ({ sizeStatus }) => sizeStatus),
    ['within-limit', 'warning', 'warning', 'over-limit']
  )
  assert.strictEqual(
    formatWorkerBundleReport(analyses),
    Arr.join(
      [
        `${entrypoint}: 32.00 MiB / 64 MiB (50.00%)`,
        `${entrypoint}: 32.00 MiB / 64 MiB (50.00%) [WARNING: above 50%]`,
        `${entrypoint}: 64.00 MiB / 64 MiB (100.00%) [WARNING: above 50%]`,
        `${entrypoint}: 65.00 MiB / 64 MiB (101.56%) [ERROR: exceeds size limit]`,
      ],
      '\n'
    )
  )
})

it('flags forbidden specifiers and resolved packages without matching similar names', () => {
  const analysis = analyzeWorkerBundle({
    entrypoint,
    bytes: mebibyte,
    importPaths: [
      '@effect/vitest',
      'vitest/config',
      'node_modules/vitest/dist/index.js',
      '/repo/node_modules/.bun/happy-dom@20.0.0/node_modules/happy-dom/lib/index.js',
      String.raw`C:\repo\node_modules\oxlint\dist\index.js`,
      '/repo/node_modules/@ast-grep/cli/index.js',
      'fallow',
      '/repo/node_modules/alchemy/lib/test.js',
      'alchemy/test/fixture',
    ],
  })

  assert.deepStrictEqual(analysis.forbiddenImports, [
    '@effect/vitest',
    'vitest',
    'happy-dom',
    'oxlint',
    '@ast-grep/cli',
    'fallow',
    'alchemy/test',
  ])
  assert.strictEqual(
    formatWorkerBundleReport([analysis]),
    `${entrypoint}: 1.00 MiB / 64 MiB (1.56%) [ERROR: forbidden imports: @effect/vitest, vitest, happy-dom, oxlint, @ast-grep/cli, fallow, alchemy/test]`
  )
  assert.deepStrictEqual(
    analyzeWorkerBundle({
      entrypoint,
      bytes: mebibyte,
      importPaths: ['vitest-helper', 'alchemy/testbed', '/repo/src/fallow.ts', 'node_modules/alchemy/lib/testing.js'],
    }).forbiddenImports,
    []
  )
})
