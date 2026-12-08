import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(), 
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'logo.svg', 'icons.svg'],
      manifest: {
        name: 'Typhoon Resilience Vault',
        short_name: 'TyphoonVault',
        description: 'Decentralized disaster resilience for Filipino farmers',
        theme_color: '#059669',
        background_color: '#064e3b',
        display: 'standalone',
        icons: [
          {
            src: 'logo.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
            purpose: 'any maskable'
          },
          {
            src: 'logo.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        // Pre-cache only the app shell. Pre-caching every chunk downloaded ~7 MB in the
        // background on first visit (including the desktop-only 3D globe), which is
        // costly on prepaid mobile data. Other chunks are cached the first time they load.
        globPatterns: ["index.html", "assets/index-*.{js,css}", "*.{svg,ico,webmanifest}"],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            // Hashed build chunks never change, so serve them from cache once fetched.
            urlPattern: /\/assets\/.+\.(?:js|css|woff2?|png|jpg|svg)$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "tyfi-chunks",
              expiration: { maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\/.*/i,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "google-fonts",
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] }
            }
          },
          {
            urlPattern: /^https:\/\/api\.open-meteo\.com\/v1\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'weather-api-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 // 24 hours
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/api\.openweathermap\.org\/data\/2\.5\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'openweathermap-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ],
  optimizeDeps: {
    include: ['firebase/app', 'firebase/messaging', 'firebase/firestore']
  }
})
