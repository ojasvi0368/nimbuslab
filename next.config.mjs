/** @type {import('next').NextConfig} */
const nextConfig = {
  // The API reads cookies and the database on every request, so nothing in
  // this app may be pre-rendered into a static page at build time.
  reactStrictMode: true,

  // pg must stay a real Node module rather than being bundled, because it
  // loads native-ish internals at runtime.
  serverExternalPackages: ['pg'],
};

export default nextConfig;
