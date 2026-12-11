import { defineNitroConfig } from 'nitropack/config';

export default defineNitroConfig({
  srcDir: 'server',
  compatibilityDate: '2025-01-01',
  preset: process.env.VERCEL ? 'vercel' : 'node-server',
  publicAssets: [
    {
      dir: '../public',
      maxAge: 60 * 60 * 24 * 7,
    },
  ],
  experimental: {
    tasks: true,
  },
  scheduledTasks: {
    '0 0 * * *': ['pipeline:daily'],
  },
  routeRules: {
    '/api/admin/**': {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    },
  },
  externals: {
    external: ['better-sqlite3'],
  },
});
