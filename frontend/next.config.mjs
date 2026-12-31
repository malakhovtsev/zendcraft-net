/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: 'http://localhost:4000/api/:path*',
      },
      // Dev only (a static export has no rewrites): the real map and live
      // heads from the site, so the map shows without a local copy.
      {
        source: '/map-tiles/:path*',
        destination: 'https://zendcraft.net/map-tiles/:path*',
      },
      {
        source: '/live/:path*',
        destination: 'https://zendcraft.net/live/:path*',
      },
    ];
  },
  output: 'export',
  trailingSlash: true,
};

export default nextConfig;