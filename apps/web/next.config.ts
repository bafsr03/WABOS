import type { NextConfig } from 'next';

// Product photos in the cartas are up to 5 MB as uploaded, so Next resizes them
// for the phone. Only our own bucket is allowed: an open pattern would let
// anyone use this server as an image proxy. Read at start-up, not baked in.
const r2 = process.env.R2_PUBLIC_BASE_URL;

const nextConfig: NextConfig = {
  images: { remotePatterns: r2 ? [new URL(`${r2.replace(/\/$/, '')}/**`)] : [] },
  async headers() {
    return [
      {
        // Film and poster filenames carry a content hash (lib/films.ts), so
        // they never change in place: cache them for a year.
        source: '/films/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
};

export default nextConfig;
