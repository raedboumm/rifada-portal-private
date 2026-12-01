import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Argon2 ships a native binding; keep it out of the bundle.
  serverExternalPackages: ["@node-rs/argon2"],
  poweredByHeader: false,
  // Baseline security headers (the app sits behind Caddy, which does not add these).
  // HSTS is ignored by browsers over plain HTTP (dev).
  async headers() {
    // Enforced. script-src/style-src allow inline because Next streams its RSC payload in inline
    // <script> tags and the theme/text-size/contrast bootstraps in app/layout.tsx are inline too.
    // This policy therefore does NOT contain inline-script injection; it does block off-origin
    // script/style/font/frame loads, object/embed, <base> hijacking, cross-origin form posts and
    // off-origin fetch/img exfiltration. Nonce-based script-src needs dynamic rendering (it
    // conflicts with cacheComponents) — tracked separately.
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:", // data: for the CSS mask in globals.css, blob: for image previews
      "font-src 'self'",
      "connect-src 'self'", // includes the SSE notification stream
      "frame-ancestors 'none'",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Content-Security-Policy", value: csp },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), midi=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
        ],
      },
    ];
  },
  turbopack: {
    root: import.meta.dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
