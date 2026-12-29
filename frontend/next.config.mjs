import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { version } = require("./package.json");

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Emit a self-contained server bundle for the Docker runtime image.
  output: "standalone",
  images: {
    // Avatars can be arbitrary http(s) URLs or small uploaded data URLs.
    unoptimized: true,
  },
  env: {
    // Bumped through scripts/version.mjs; shown in the UI footer.
    NEXT_PUBLIC_APP_VERSION: version,
  },
  /* config options here */
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'DENY', // Prevents site from being framed (clickjacking protection)
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff', // Prevents the browser from guessing the content type
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin', // Controls how much referrer info is passed
          }
        ]
      },
    ];
  },
};

export default nextConfig;
