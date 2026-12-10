import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  // `next build` writes a self-contained server to .next/standalone, which is
  // what the image runs. Tracing starts at the repository root, because the
  // app imports @tracker/core from outside its own folder.
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  // @tracker/core is TypeScript source, not built JavaScript.
  transpilePackages: ['@tracker/core'],
  turbopack: {
    rules: { '*.css': { loaders: ['@tailwindcss/turbopack'] } },
  },
  poweredByHeader: false,
};

export default config;
