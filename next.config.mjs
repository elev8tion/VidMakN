/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      // Supabase CDN — outfit and scene thumbnails
      { protocol: 'https', hostname: 'lugfcahmpvajonmzhqcd.supabase.co' },
    ],
  },
};

export default nextConfig;
