import fs from 'fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(import.meta.dirname, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return String(pkg.version || '6.0.3').trim() || '6.0.3';
  } catch {
    return '6.0.3';
  }
}

function buildVersionStamp(command: 'build' | 'serve'): {
  version: string;
  buildId: string;
  buildDate: string;
} {
  const version = readPackageVersion();
  const buildDate = new Date().toISOString();
  if (command === 'serve') {
    return {
      version,
      buildId: `${version}+dev`,
      buildDate,
    };
  }
  const compactUtc = buildDate.replace(/[-:T]/g, '').slice(0, 14);
  const gitSha = String(process.env.GITHUB_SHA || '').trim().slice(0, 7);
  const suffix = gitSha ? `${compactUtc}-${gitSha}` : compactUtc;
  return {
    version,
    buildId: `${version}+${suffix}`,
    buildDate,
  };
}

function abasSathiVersionManifestPlugin(manifest: {
  appName: string;
  version: string;
  buildId: string;
  buildDate: string;
}): Plugin {
  const payload = `${JSON.stringify(manifest, null, 2)}\n`;
  return {
    name: 'abas-sathi-version-manifest',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = String(req.url || '').split('?')[0];
        if (cleanUrl === '/version.json' || cleanUrl === '/abas-sathi/version.json') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
          res.end(payload);
          return;
        }
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = String(req.url || '').split('?')[0];
        if (cleanUrl === '/version.json' || cleanUrl === '/abas-sathi/version.json') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
          res.end(payload);
          return;
        }
        next();
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: payload,
      });
    },
  };
}

export default defineConfig(({ command }) => {
  const stamp = buildVersionStamp(command);
  const manifestData = {
    appName: 'ABAS SATHI',
    version: stamp.version,
    buildId: stamp.buildId,
    buildDate: stamp.buildDate,
  };

  return {
    base: '/abas-sathi/',
    define: {
      __ABAS_APP_VERSION__: JSON.stringify(stamp.version),
      __ABAS_BUILD_ID__: JSON.stringify(stamp.buildId),
      __ABAS_BUILD_DATE__: JSON.stringify(stamp.buildDate),
    },
    plugins: [
      react(),
      tailwindcss(),
      abasSathiVersionManifestPlugin(manifestData),
      VitePWA({
        registerType: 'prompt',
        filename: 'service-worker.js',
        manifestFilename: 'manifest.json',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'offline.html',
        ],
        manifest: {
          id: '/abas-sathi/',
          name: 'ABAS SATHI (আবাসসাথী)',
          short_name: 'ABAS SATHI',
          description: 'Smart Living. Better Community. Modern Bengali residential apartment management app and website.',
          theme_color: '#536B4D',
          background_color: '#F7F4EC',
          display: 'standalone',
          orientation: 'any',
          start_url: '/abas-sathi/',
          scope: '/abas-sathi/',
          categories: ['lifestyle', 'productivity', 'finance'],
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: ['**/assets/aistudio/**', '**/version.json'],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          navigateFallback: '/abas-sathi/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/abas-sathi\/api\//, /\/version\.json(?:\?.*)?$/i],
          runtimeCaching: [
            {
              urlPattern: /\/version\.json(?:\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/script\.google(?:usercontent)?\.com\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      hmr: process.env.ENABLE_HMR === 'true',
      ws: process.env.ENABLE_HMR === 'true' ? undefined : (false as const),
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

