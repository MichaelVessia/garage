import { AssetId, LinkId, PendingWorkId, ScheduleId, WarrantyId } from '@garage/logbook-domain/Asset/Asset.id'
import { ActivityEntry } from '@garage/logbook-domain/Asset/AssetActivity.view'
import { AssetDetail } from '@garage/logbook-domain/Asset/AssetDetail.view'
import { AssetMetadata } from '@garage/logbook-domain/Asset/AssetMetadata'
import { HomeCatalog } from '@garage/logbook-domain/Home/HomeCatalog.view'
import { LogbookApi } from '@garage/logbook-domain/LogbookApi.api'
import { Unauthorized } from '@garage/logbook-domain/Session.middleware'
import { IsoDate, MeterUnit } from '@garage/logbook-domain/Values'
import * as Arr from 'effect/Array'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'
import * as UiSchema from 'effect/ui/UiSchema'

import { LogbookRoutes } from './Route.ts'

export const SaveFailure = Schema.TaggedUnion({
  Rejected: {
    rejection: Schema.toType(Schema.Union(Arr.map(LogbookApi.commands, (command) => command.rpc.errorSchema))),
  },
  Denied: { error: Schema.toType(Unauthorized) },
  Unknown: {},
})
const SaveResult = Schema.Struct({
  commandId: Schema.String,
  failure: Schema.optionalKey(SaveFailure),
})
export type SaveResult = typeof SaveResult.Type
export type CatalogAsset = NonNullable<Model['catalog']>['assets'][AssetId]
export type AssetDetails = Exclude<NonNullable<Model['detail']>, { readonly status: 'unregistered' }>

export const Screen = Schema.Literals(['Due', 'Assets', 'Quick Log'])
export const QuickMode = Schema.Literals(['RecordMeter', 'LogService', 'RegisterAsset'])
export const AssetSetupAction = Schema.TaggedUnion({
  AddSchedule: { replacesScheduleId: Schema.optionalKey(ScheduleId) },
  ArchiveSchedule: { scheduleId: ScheduleId },
  RecordWarranty: { replacesWarrantyId: Schema.optionalKey(WarrantyId) },
  RemoveWarranty: { warrantyId: WarrantyId },
  SetSpec: { previousKey: Schema.optionalKey(Schema.String) },
  RemoveSpec: { key: Schema.String },
  AttachLink: { replacesLinkId: Schema.optionalKey(LinkId) },
  RemoveLink: { linkId: LinkId },
})
export type AssetSetupAction = typeof AssetSetupAction.Type
export const dollarsFromCents = (cents: number): string => {
  const digits = Str.padStart(3, '0')(String(cents))
  return `${Str.slice(0, -2)(digits)}.${Str.slice(-2)(digits)}`
}

const Field = Schema.Literals([
  'asset',
  'name',
  'category',
  'make',
  'model',
  'serialNumber',
  'purchasedOn',
  'purchasePrice',
  'location',
  'title',
  'dueOn',
  'reading',
  'cost',
  'performedBy',
  'performedOn',
  'parts',
  'vendor',
  'notes',
  'unit',
  'correction',
  'cadence',
  'days',
  'every',
  'month',
  'day',
  'lastCompletedOn',
  'lastCompletedMeter',
  'label',
  'expiresOn',
  'coverage',
  'key',
  'value',
  'url',
])
export type Field = typeof Field.Type
export const Editor = Schema.TaggedUnion({
  CompleteTask: { assetId: AssetId, scheduleId: ScheduleId },
  AddPendingWork: { assetId: AssetId },
  CompletePendingWork: { assetId: AssetId, workId: PendingWorkId },
  RecordMeter: {},
  LogService: {},
  RegisterAsset: {},
  AssetSetup: {
    assetId: AssetId,
    action: AssetSetupAction,
    subject: Schema.optionalKey(Schema.String),
    meterUnit: Schema.optionalKey(MeterUnit),
  },
  UpdateAsset: { assetId: AssetId, original: AssetMetadata },
})
export type Editor = typeof Editor.Type
export type AssetSetupEditor = typeof Editor.cases.AssetSetup.Type

const Catalog = (HomeCatalog.definition.state ?? Schema.Never).pipe(Schema.toType, Schema.NullOr)
const Detail = (AssetDetail.definition.state ?? Schema.Never).pipe(Schema.toType, Schema.NullOr)
const Activity = Schema.toType(ActivityEntry)
const Read = Schema.Literals(['catalog', 'detail', 'activity'])
export const Props = Schema.Struct({ session: Schema.String, today: IsoDate, route: LogbookRoutes })
export const Model = Schema.Struct({
  route: LogbookRoutes,
  today: IsoDate,
  catalog: Catalog,
  query: Schema.String,
  detail: Detail,
  activity: Schema.Array(Activity),
  activityCursor: Schema.Option(Schema.Int),
  activityCaughtUp: Schema.Boolean,
  readFailures: Schema.Record(Read, Schema.Boolean),
  editor: Schema.NullOr(Editor),
  fields: Schema.Record(Field, Schema.optionalKey(Schema.String)),
  attempt: Schema.NullOr(Schema.Struct({ id: Schema.String, status: Schema.Literals(['saving', 'unknown']) })),
  problem: Schema.NullOr(Schema.String),
  correctionOffered: Schema.Boolean,
  notice: Schema.NullOr(Schema.String),
  sessionExpired: Schema.Boolean,
  commandIds: Schema.Struct({ session: Schema.String, sent: Schema.Int }),
})
export type Model = typeof Model.Type

export const Message = UiSchema.TaggedEnum({
  ChangedRoute: { route: LogbookRoutes },
  SearchedAssets: { query: Schema.String },
  OpenedCompletion: { assetId: AssetId, scheduleId: ScheduleId },
  OpenedPendingWork: {},
  OpenedPendingWorkCompletion: { assetId: AssetId, workId: PendingWorkId },
  OpenedAssetSetup: { action: AssetSetupAction },
  OpenedAssetEdit: {},
  ChoseQuickMode: { mode: QuickMode },
  ClosedEditor: {},
  EditedField: { field: Field, value: Schema.String },
  Submitted: {},
  ReceivedResult: { result: SaveResult },
  ReceivedCatalog: { catalog: Catalog },
  ReceivedDetail: { detail: Detail },
  ReceivedActivity: { entry: Activity, cursor: Schema.Int },
  ActivityCaughtUp: {},
  ReadFailed: { read: Read },
  SessionExpired: {},
  ChangedDate: { today: IsoDate },
})
export type Message = typeof Message.Type

export const init = ({ session, today, route }: typeof Props.Type): Model => ({
  route,
  today,
  catalog: null,
  query: '',
  detail: null,
  activity: [],
  activityCursor: Option.none(),
  activityCaughtUp: false,
  readFailures: { catalog: false, detail: false, activity: false },
  editor: LogbookRoutes.guards['Quick Log'](route) ? Editor.cases.RecordMeter.make({}) : null,
  fields: {},
  attempt: null,
  problem: null,
  correctionOffered: false,
  notice: null,
  sessionExpired: false,
  commandIds: { session, sent: 0 },
})
