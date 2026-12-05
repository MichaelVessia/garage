import { afterEach, assert, it, vi } from '@effect/vitest'
import { RuntimeContext } from 'alchemy/RuntimeContext'
import { Stage } from 'alchemy/Stage'
import { makeWorkerBridge, workerdBuildOptions } from 'alchemy/Workers/Workerd/WorkerBridge'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Predicate from 'effect/Predicate'
import * as Schema from 'effect/Schema'

afterEach(() => vi.unstubAllGlobals())

it.effect(
  'serves GET /health after Worker runtime initialization',
  () =>
    Effect.gen(function* () {
      vi.stubGlobal('__ALCHEMY_RUNTIME__', true)
      const { default: entrypoint } = yield* Effect.promise(() => import('../src/LogbookWorker.ts'))
      const namespace = { getByName: () => ({}) }
      const env = {
        'Logbook.DomainBackfill': {},
        'Logbook.DomainDirectory': namespace,
        'Logbook.AssetAggregate': namespace,
        'Logbook.AssetDetailView': namespace,
        'Logbook.AssetDetailViewRun': namespace,
        'Logbook.AssetActivityView': namespace,
        'Logbook.AssetActivityViewRun': namespace,
        'Logbook.HomeCatalogViewV2': namespace,
        'Logbook.HomeCatalogViewV2Run': namespace,
      }
      const Worker = makeWorkerBridge(class {}, {
        entrypoint: Effect.updateContext(entrypoint, (context: Context.Context<Effect.Services<typeof entrypoint>>) =>
          Context.omit(Stage)(context)
        ),
        stack: { name: 'logbook', stage: 'test' },
        buildOptions: { ...workerdBuildOptions, env: Effect.succeed(env) },
        handlers: ['fetch'],
        services: (_context, _env, built) => Layer.succeed(RuntimeContext, built.runtimeContext),
      })
      const pending: Array<Promise<unknown>> = []
      const worker = new Worker({ waitUntil: (promise: Promise<unknown>) => pending.push(promise) }, env)

      if (!Predicate.hasProperty(worker, 'fetch') || !Predicate.isFunction(worker.fetch)) {
        return yield* Effect.die('Alchemy did not install the fetch handler')
      }

      const { fetch } = worker
      const response = yield* Effect.promise(() =>
        Promise.resolve(fetch.call(worker, new Request('https://worker.test/health')))
      ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.instanceOf(Response))))
      assert.strictEqual(response.status, 200)
      const text = yield* Effect.promise(() => response.text())
      const body = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(text)
      assert.deepStrictEqual(body, { status: 'ok' })
      yield* Effect.forEach(pending, (promise) => Effect.promise(() => promise), { concurrency: 1, discard: true })
    }),
  15_000
)
