import type { NextConfig } from 'next';

// Product photos in the cartas are up to 5 MB as uploaded, so Next resizes them
// for the phone. Only our own bucket is allowed: an open pattern would let
// anyone use this server as an image proxy. Read at start-up, not baked in.
const r2 = process.env.R2_PUBLIC_BASE_URL;

const nextConfig: NextConfig = {
  images: {
    remotePatterns: r2 ? [new URL(`${r2.replace(/\/$/, '')}/**`)] : [],
    // Our photo names carry a content hash (engine storage.ts): a new photo is a
    // new URL, so phones may keep each one for a month instead of a minute.
    minimumCacheTTL: 31 * 24 * 3600,
    // Fewer sizes = fewer resizes on the server and more cache hits.
    deviceSizes: [640, 828, 1200, 1920],
    imageSizes: [128, 256, 384],
    qualities: [75],
  },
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
