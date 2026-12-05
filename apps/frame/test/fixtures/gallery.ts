import * as Arr from 'effect/Array'
import * as Option from 'effect/Option'

import { PhotoId } from '#shared'

export const album = PhotoId.make('00000000-0000-4000-8000-000000000001')
export const photo = PhotoId.make('00000000-0000-4000-8000-000000000002')
export const video = PhotoId.make('00000000-0000-4000-8000-000000000003')
export const otherPhoto = PhotoId.make('00000000-0000-4000-8000-000000000004')
export const unlistedPhoto = PhotoId.make('00000000-0000-4000-8000-000000000005')

export const galleryConfig = {
  IMMICH_URL: 'https://photos.example.test',
  IMMICH_API_KEY: 'synthetic-photos-key',
  IMMICH_ALBUM_ID: album,
  SEERR_URL: 'https://requests.example.test',
  SEERR_API_KEY: 'synthetic-requests-key',
}

const available = (tmdbId: number, updatedAt: string) => ({
  type: 'movie',
  updatedAt,
  is4k: false,
  media: { tmdbId, status: 5, status4k: 1 },
})

export const requests = {
  results: [
    available(101, '2026-11-24T10:00:00.000Z'),
    {
      ...available(102, '2026-11-24T12:00:00.000Z'),
      type: 'tv',
      is4k: true,
      media: { tmdbId: 102, status: 1, status4k: 5 },
    },
    { ...available(101, '2026-11-24T14:00:00.000Z'), availableAt: '2026-11-24T13:00:00.000Z' },
    { ...available(999, '2026-11-24T15:00:00.000Z'), media: { tmdbId: 999, status: 4, status4k: 5 } },
    ...Arr.map([103, 104, 105, 106, 107], (id) => available(id, '2026-11-23T12:00:00.000Z')),
  ],
}

export const albumPage = (page: number) => ({
  assets:
    page === 1
      ? {
          items: [
            { id: photo, type: 'IMAGE' },
            { id: video, type: 'VIDEO' },
          ],
          nextPage: '2',
        }
      : {
          items: [
            { id: otherPhoto, type: 'IMAGE' },
            { id: photo, type: 'IMAGE' },
          ],
          nextPage: null,
        },
})

export const galleryResponse = ({ url, page = 2 }: { url: URL; page?: number }): Option.Option<Response> => {
  if (url.hostname === 'photos.example.test' && url.pathname === '/api/search/metadata') {
    return Option.some(Response.json(albumPage(page)))
  }
  if (url.hostname === 'photos.example.test' && url.pathname === `/api/assets/${photo}/thumbnail`) {
    return Option.some(new Response('preview', { headers: { 'content-type': 'image/jpeg' } }))
  }
  if (url.hostname === 'requests.example.test' && url.pathname === '/api/v1/request') {
    return Option.some(Response.json(requests))
  }
  if (url.hostname === 'requests.example.test' && url.pathname === '/api/v1/movie/101') {
    return Option.some(
      Response.json({ title: 'The Paper Kite', releaseDate: '2024-04-12', posterPath: '/paper-kite.jpg' })
    )
  }
  if (url.hostname === 'requests.example.test' && url.pathname === '/api/v1/tv/102') {
    return Option.some(
      Response.json({
        name: 'Library Club',
        firstAirDate: '2025-01-03',
        posterPath: '//outside.example.test/poster.jpg',
      })
    )
  }
  if (url.hostname === 'requests.example.test' && /^\/api\/v1\/movie\/10[3-5]$/u.test(url.pathname)) {
    return Option.some(Response.json({ title: 'Playground', posterPath: null }))
  }
  if (url.href === 'https://image.tmdb.org/t/p/w185/paper-kite.jpg') {
    return Option.some(new Response('poster', { headers: { 'content-type': 'image/jpeg' } }))
  }

  return Option.none()
}
