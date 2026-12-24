/** @type {import('next').NextConfig} */
const nextConfig = {
  // Image Docker légère : le serveur Node autonome est copié seul (voir Dockerfile).
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
};
export default nextConfig;
