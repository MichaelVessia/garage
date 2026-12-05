import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    target: 'chrome106',
    cssTarget: 'chrome61',
  },
  server: {
    port: 5173,
    proxy: {
      '/api/immich': { target: 'http://127.0.0.1:8080' },
      '/api/media-feed': { target: 'http://127.0.0.1:8080' },
      '/rpc': { target: 'http://127.0.0.1:8080' },
    },
  },
})
