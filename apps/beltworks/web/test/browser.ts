import type { Window } from 'happy-dom'

declare const happyDOM: Window['happyDOM']

export const browser = happyDOM

type BeforeRequest = NonNullable<
  NonNullable<Window['happyDOM']['settings']['fetch']['interceptor']>['beforeAsyncRequest']
>

export function interceptRequests(beforeAsyncRequest?: BeforeRequest): void {
  browser.settings.fetch.interceptor = beforeAsyncRequest === undefined ? null : { beforeAsyncRequest }
}
