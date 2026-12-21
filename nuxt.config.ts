const siteUrl = process.env.NUXT_PUBLIC_SITE_URL || 'https://portfolio.elioflowra.com/'

// Security headers for every route (Microsoft Clarity is allowed because the GTM container loads it). The CSP is Report-Only for now (violations show in the browser console, nothing is blocked); promote it to
// `Content-Security-Policy` once a pass over all pages in three languages shows no violations. 'unsafe-inline' is needed by the inline theme/intro script in app.head.
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Content-Security-Policy-Report-Only': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://*.google-analytics.com https://www.clarity.ms https://scripts.clarity.ms",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://lh3.googleusercontent.com https://*.google-analytics.com https://*.googletagmanager.com https://*.clarity.ms",
    "font-src 'self' data:",
    "connect-src 'self' https://api.emailjs.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://*.clarity.ms",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
}

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  modules: ['@nuxtjs/i18n', '@nuxt/scripts', '@nuxt/content', '@nuxtjs/tailwindcss', '@nuxtjs/sitemap', '@nuxt/image', '@nuxt/eslint'],
  // Lint only: no stylistic rules (the code base has its own, deliberately dense formatting) and no dev-time checker overlay.
  eslint: { config: { stylistic: false }, checker: false },
  // 中文維持原網址，英文 /en/...、日文 /ja/...。不做瀏覽器語言自動轉址：首頁有 ISR 快取，轉址會讓快取錯亂。
  // 文案：介面字串在 i18n/locales/*.json；頁面資料在 app/data/{,en/,ja/}；筆記在 content/{,en/,ja/}blog。
  i18n: {
    baseUrl: siteUrl.replace(/\/$/, ''),
    defaultLocale: 'zh',
    strategy: 'prefix_except_default',
    detectBrowserLanguage: false,
    locales: [
      { code: 'zh', language: 'zh-Hant', name: '中文', file: 'zh.json' },
      { code: 'en', language: 'en', name: 'English', file: 'en.json' },
      { code: 'ja', language: 'ja', name: '日本語', file: 'ja.json' },
    ],
  },
  image: {
    // <NuxtPicture> emits AVIF first, then WebP, then the original format as the fallback.
    format: ['avif', 'webp'],
    quality: 70, // AVIF at ~70 is visually close to the source for screenshots
    // The Vercel provider only serves widths listed here and rounds a request UP to the next one. With the defaults alone (smallest 320) an
    // 80px thumbnail was served at 320 and the 320px portrait at 640; 160, 240 and 560 give those a closer fit.
    screens: { thumb: 160, thumb2: 240, xs: 320, photo: 560, sm: 640, md: 768, lg: 1024, xl: 1280, xxl: 1536, '2xl': 2560 },
    // Remote images that may be optimised (the profile photo); local images come from /public.
    domains: ['lh3.googleusercontent.com'],
  },
  content: {
    experimental: { nativeSqlite: true }, // node:sqlite (Node >= 22.5); avoids native better-sqlite3
    // Code blocks sit on a dark (#09090B) container in both themes, so use a dark theme only. github-dark-default (not github-dark): its comment colour passes 4.5:1 on that container.
    build: { markdown: { highlight: { theme: 'github-dark-default' } } },
  },
  // Route changes run inside document.startViewTransition (skipped for reduced motion / unsupported browsers).
  // Project covers morph between home, /projects and the case study via `view-transition-name`.
  experimental: { viewTransition: true },
  // All fonts are self-hosted from public/fonts (no external font CSS): scripts/fetch-fonts.py (Latin + icons), scripts/subset-font.py (Noto Sans TC).
  css: ['~/assets/css/theme.css', '~/assets/css/latin-fonts.generated.css', '~/assets/css/noto-sans-tc.generated.css', '~/assets/css/main.css'],
  tailwindcss: { cssPath: '~/assets/css/main.css' },

  site: { url: siteUrl, name: '李柏偉 Elio Lee' },
  // EmailJS keys are public by design; filled from NUXT_PUBLIC_EMAILJS_* (see .env.example).
  // gtmId / ga4Id are public by design and can be overridden with NUXT_PUBLIC_GTM_ID / NUXT_PUBLIC_GA4_ID. Never leave them
  // empty: @nuxt/scripts skips a script with invalid options (dev: only an info log), which looks like "not loading".
  runtimeConfig: { public: { siteUrl, gtmId: 'GTM-KT7VR4Q3', ga4Id: 'G-6P4Z8FF93C', emailjs: { serviceId: '', templateId: '', publicKey: '' } } },
  sitemap: { sources: ['/api/__sitemap__/urls'] },

  // ISR: needs a host preset that supports it (vercel / netlify); a no-op on `node-server`.
  routeRules: {
    '/**': { headers: securityHeaders },
    '/': { isr: 3600 },
    '/blog': { isr: 3600 },
    '/blog/**': { isr: 3600 },
    ...Object.fromEntries(['en', 'ja'].flatMap(l => [`/${l}`, `/${l}/blog`, `/${l}/blog/**`].map(r => [r, { isr: 3600 }]))),
  },

  // Precompress /_nuxt assets (gzip + brotli) so `node-server` previews match what a CDN would serve.
  nitro: { compressPublicAssets: true },

  hooks: {
    // The 3D scenes only run on capable screens; stop Nuxt from prefetching three.js (~570 KB) and them on every visit
    // (it competes with the page for bandwidth). They are still fetched on demand. With two scenes importing it, three is a
    // shared chunk keyed by hash, so match the chunk name too.
    'build:manifest': (manifest) => {
      for (const [key, entry] of Object.entries(manifest)) {
        if (/space-scene|hero-ruin|node_modules\/three\/|^three\./.test(`${key} ${entry.name}`) || entry.name === 'three.module') entry.prefetch = entry.preload = false
      }
    },
  },

  app: {
    head: {
      // Theme before first paint (no flash of the wrong theme): saved choice, else the OS preference. Keep in sync with useTheme.ts.
      script: [{
        // Opening sequence on the home page (see Space.vue): every full load of the home page, never for reduced motion, a hash or a query (so coming back from a case study does not replay it).
        // `data-intro="1"` on <html> switches the CSS animations on; Space.vue sets it to "done" when they have finished (or on the first input), and this timer does so after 4.5 s at the latest.
        innerHTML: "(function(){try{var p=location.pathname.replace(/\\/$/,'');if(['','/en','/ja'].indexOf(p)<0||location.hash||location.search||matchMedia('(prefers-reduced-motion: reduce)').matches)return;var d=document.documentElement;d.dataset.intro='1';setTimeout(function(){d.dataset.intro='done'},4500)}catch(e){}})()",
        tagPosition: 'head',
      }, {
        innerHTML: "(function(){var t;try{t=localStorage.getItem('theme')}catch(e){}if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t})()",
        tagPosition: 'head',
      }],
      link: [
        // Files in public/: a 96px PNG and an ICO for browser tabs (the old favicon.svg was a 1.7 MB PNG inside an SVG wrapper), apple-touch-icon for iOS home screens.
        { rel: 'icon', type: 'image/png', sizes: '96x96', href: '/favicon-96x96.png' },
        { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
      ],
    },
  },
})
