import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone', // minimal Docker image
  poweredByHeader: false,
  transpilePackages: ['@vrumbora/contracts', '@vrumbora/i18n'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
