/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@kivora/ui', '@kivora/types', '@kivora/validation'],
  images: {
    unoptimized: true,
  },
};

module.exports = nextConfig;
