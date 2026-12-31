import type { AstroIntegration } from 'astro';
// Returns react() alongside the theme integration; Astro flattens integration arrays.
import react from '@astrojs/react';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { themeShadow } from './theme-shadow.js';
import { configureLocalizer } from './lib/localizeImages.js';
import { downloadImages } from './lib/localizeDownload.js';
import { isKestrel, publicKestrelConfig, writeRedirects, SHELL_BASE, type OptimaExpressSettings } from './lib/optimaExpress.js';
import { writeRobots } from './lib/robots.js';
import { writeSitemap, fetchLastmod } from './lib/sitemap.js';
import { writeEdge, removeEdge, type OptimaExpressEdgeOptions } from './lib/ihfEdge.js';

// html-react-parser is CommonJS and pulls a CJS subtree; these must be bundled
// (noExternal) AND pre-bundled (optimizeDeps) so React dedupes to one copy and
// dev SSR doesn't choke on CJS (`exports is not defined`).
const PARSER_CJS_DEPS = [
  'html-react-parser',
  'html-dom-parser',
  'domhandler',
  'domelementtype',
  'domutils',
  'dom-serializer',
  'htmlparser2',
  'entities',
  'style-to-js',
  'style-to-object',
  'inline-style-parser',
  'react-property',
];

// Browser-ish UA — this WP install's Wordfence 403s some default UAs (see lib/wp.ts).
const WP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// Resolve the blog's base slug from the WP "Posts page" (Settings → Reading) at
// config time, so the blog archive route can be injected at that slug. Falls back
// to 'blog' if unset or WP is unreachable, so builds never hang or break on it.
async function fetchPostsSlug(graphqlUrl: string): Promise<string> {
  if (!graphqlUrl) return 'blog';
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(graphqlUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': WP_UA },
      body: JSON.stringify({ query: '{ wpPages: pages(first: 100) { nodes { slug isPostsPage } } }' }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return 'blog';
    const json = (await res.json()) as {
      data?: { wpPages?: { nodes?: Array<{ slug: string; isPostsPage: boolean }> } };
    };
    const pp = (json?.data?.wpPages?.nodes ?? []).find((n) => n.isPostsPage);
    return pp?.slug || 'blog';
  } catch {
    return 'blog';
  }
}

// ORBI-95: whether the site has any Knowledge Base articles, decided at config time so the /docs
// routes can be left out entirely on a site without them (it used to publish an empty "coming
// soon" page, in its sitemap). THREE answers, on purpose: 'unknown' (WP unreachable, an HTTP or
// GraphQL error, a timeout) is NOT 'none' — a blip during a build must never delete a real
// Knowledge Base, so the caller keeps the routes for anything but a successful empty answer.
// getDocs() can't be reused for this: it turns every failure into [].
export type DocsPresence = 'some' | 'none' | 'unknown';
async function fetchDocsPresence(graphqlUrl: string): Promise<DocsPresence> {
  if (!graphqlUrl) return 'unknown';
  try {
    const res = await fetch(graphqlUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': WP_UA },
      // Aliased root field: Wordfence 403s a query body that leads with some bare field names.
      body: JSON.stringify({ query: '{ wpDocs: documents(first: 1) { nodes { databaseId } } }' }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return 'unknown';
    const json = (await res.json()) as { data?: { wpDocs?: { nodes?: unknown[] } | null }; errors?: unknown };
    const nodes = json?.errors ? undefined : json?.data?.wpDocs?.nodes;
    if (!Array.isArray(nodes)) return 'unknown';
    return nodes.length > 0 ? 'some' : 'none';
  } catch {
    return 'unknown';
  }
}

// ORBI-82: the Optima Express payload decides at config time whether IDX shell routes are
// injected at all. null (the normal case for every site without it) means inert.
async function fetchOptimaExpress(baseUrl: string): Promise<OptimaExpressSettings | null> {
  if (!baseUrl) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    const res = await fetch(`${baseUrl}/wp-json/soames/v1/settings`, {
      headers: { 'User-Agent': WP_UA },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = (await res.json()) as { optimaExpress?: OptimaExpressSettings | null };
    return json.optimaExpress ?? null;
  } catch {
    return null;
  }
}

export interface SoamesThemeOptions {
  /** WordPress GraphQL endpoint, e.g. http://soames.orbivision.net/graphql */
  wordpressUrl?: string;
  /** Optional WordPress base URL (defaults to wordpressUrl minus /graphql). */
  wordpressBaseUrl?: string;
  /** Hostnames whose images Astro may optimize. */
  imageDomains?: string[];
  /**
   * Public origin of the static site, e.g. "https://darst.app". When set, every page
   * gets a self-referencing `<link rel="canonical">` and `og:url`. Opt-in on purpose
   * (ORBI-82): a site that doesn't pass it keeps byte-identical output.
   */
  siteUrl?: string;
  /** Require Yoast SEO and WPGraphQL Yoast SEO Addon on this site. */
  yoast?: boolean;
  /**
   * ORBI-84. `'dark'` renders the site dark: sets `data-bs-theme="dark"` on `<html>`, which flips
   * Bootstrap 5.3's components and redefines the Soames page tokens (`--soames-ink`,
   * `--soames-surface`, … in soames/base.css) in one move. Default `'light'` emits nothing, so a
   * site that doesn't pass it keeps byte-identical output.
   */
  colorScheme?: 'light' | 'dark';
  /** Optima Express (ORBI-82). Only acts when the WordPress site has it registered in Kestrel mode. */
  optimaExpress?: {
    /**
     * Netlify edge function that serves each indexable IDX page with its own head (title,
     * description, canonical) from WordPress, real 404s and slug redirects. Needs Soames plugin
     * 1.5.0+ with an Edge secret, and the same value in the site's SOAMES_EDGE_SECRET.
     * `true` for the defaults, or an options object. Off by default.
     */
    edge?: boolean | OptimaExpressEdgeOptions;
  };
}

// The Soames Astro theme integration — successor to the Gatsby theme.
// Responsibilities:
//   1) register @astrojs/react (React islands),
//   2) install the theme-shadow resolver so sites override via src/overrides/,
//   3) inject the page-template routes the theme provides,
//   4) authorize WP image domains,
//   5) expose WP config to the theme via env + make the package transpilable.
export default function soamesTheme(options: SoamesThemeOptions = {}): AstroIntegration[] {
  const themeSrc = fileURLToPath(new URL('.', import.meta.url)); // <pkg>/src/
  const wpUrl = options.wordpressUrl || process.env.WORDPRESS_GRAPHQL_URL || '';
  const wpBase =
    options.wordpressBaseUrl ||
    process.env.WORDPRESS_BASE_URL ||
    wpUrl.replace(/\/graphql\/?$/, '');
  const imageHost = (() => {
    try {
      return wpBase ? new URL(wpBase).hostname : undefined;
    } catch {
      return undefined;
    }
  })();
  const imageDomains = options.imageDomains ?? (imageHost ? [imageHost] : []);
  if (options.yoast && !options.siteUrl) throw new Error("[soames] yoast requires siteUrl");
  const siteUrl = (options.siteUrl ?? '').replace(/\/+$/, '');
  const colorScheme = options.colorScheme === 'dark' ? 'dark' : 'light';
  let optimaExpress: OptimaExpressSettings | null = null;
  let postsSlug = 'blog';
  let root = process.cwd();
  const edgeOptions: OptimaExpressEdgeOptions | null = options.optimaExpress?.edge
    ? options.optimaExpress.edge === true
      ? {}
      : options.optimaExpress.edge
    : null;

  const theme: AstroIntegration = {
    name: 'soames-astro-theme',
    hooks: {
      'astro:config:setup': async ({ command, config, updateConfig, injectRoute, logger }) => {
        const overrideDir = path.join(fileURLToPath(config.srcDir), 'overrides');
        root = fileURLToPath(config.root);

        // ORBI-51: enable image localization on `astro build` only. In `astro dev`
        // it's a no-op (WP URLs pass through) so editors keep seeing live WP edits
        // on refresh without a download step. Hosts = the authorized WP image host.
        configureLocalizer({ enabled: command === 'build', hosts: imageDomains });

        updateConfig({
          image: { domains: imageDomains },
          vite: {
            plugins: [themeShadow({ themeDir: themeSrc, overrideDir })],
            // Ship source from this package; bundle it AND the html-react-parser
            // subtree so everything is transpiled, shares the deduped React, and
            // the parser's CJS deps (domelementtype et al.) get proper interop
            // under SSR (otherwise "does not provide an export named 'default'").
            ssr: {
              noExternal: ['soames-astro-theme', ...PARSER_CJS_DEPS],
              // SSR dep pre-bundling — without this, dev SSR throws "exports is
              // not defined" on the CommonJS parser modules.
              optimizeDeps: { include: PARSER_CJS_DEPS },
            },
            // Client-side pre-bundle too (for the parser when used in islands).
            optimizeDeps: { include: PARSER_CJS_DEPS },
            // Force a single React copy — the theme ships html-react-parser, which
            // must build elements with the SAME React the renderer uses (otherwise
            // "Objects are not valid as a React child" under file:/linked installs).
            resolve: { dedupe: ['react', 'react-dom'] },
            define: {
              'import.meta.env.WORDPRESS_GRAPHQL_URL': JSON.stringify(wpUrl),
              'import.meta.env.WORDPRESS_BASE_URL': JSON.stringify(wpBase),
              'import.meta.env.SOAMES_YOAST': JSON.stringify(options.yoast === true),
              'import.meta.env.SOAMES_SITE_URL': JSON.stringify(siteUrl),
              'import.meta.env.SOAMES_COLOR_SCHEME': JSON.stringify(colorScheme),
            },
          },
        });

        // Blog base slug from the WP "Posts page" (Settings → Reading), or 'blog'.
        postsSlug = await fetchPostsSlug(wpUrl);

        // Theme-provided routes. A site file at the same path takes precedence
        // over an injected route, so sites can still override pages directly.
        injectRoute({ pattern: '/', entrypoint: 'soames-astro-theme/routes/index.astro' });
        injectRoute({ pattern: '/[...uri]', entrypoint: 'soames-astro-theme/routes/[...uri].astro' });
        // ORBI-85: WordPress Preview lands here (the plugin 302s to /preview/?token=…). A static
        // route outranks the /[...uri] catch-all, and a WP page with the uri `preview` would collide.
        injectRoute({ pattern: '/preview', entrypoint: 'soames-astro-theme/routes/preview.astro' });
        // Blog archive lives at the Posts-page slug (default /blog/). Individual
        // posts stay at /blog/post/<slug>/ regardless.
        injectRoute({ pattern: `/${postsSlug}/[...page]`, entrypoint: 'soames-astro-theme/routes/blog/[...page].astro' });
        injectRoute({ pattern: '/blog/post/[...slug]', entrypoint: 'soames-astro-theme/routes/blog/post/[...slug].astro' });
        // Knowledge Base (the plugin's `docs` CPT). ORBI-95: only when the site has articles — a
        // site with none gets no /docs routes at all, so /docs/ is a 404 (or a WP page with that
        // URI, through the catch-all) and nothing reaches the sitemap. 'unknown' keeps them.
        // Decided once per build/dev-server start: a first article needs a rebuild (WP publishing
        // triggers one) or a dev restart.
        const docsPresence = await fetchDocsPresence(wpUrl);
        if (docsPresence === 'none') {
          logger.info('No Knowledge Base articles in WordPress — /docs/ not generated.');
        } else {
          if (docsPresence === 'unknown') {
            logger.warn('Could not tell whether WordPress has Knowledge Base articles — generating /docs/ as usual.');
          }
          injectRoute({ pattern: '/docs', entrypoint: 'soames-astro-theme/routes/docs/index.astro' });
          // ORBI-50: static search index (before the [...slug] catch-all so the
          // named endpoint wins). Feeds the client-side DocsSearch island.
          injectRoute({ pattern: '/docs/search-index.json', entrypoint: 'soames-astro-theme/routes/docs/search-index.json.ts' });
          injectRoute({ pattern: '/docs/[...slug]', entrypoint: 'soames-astro-theme/routes/docs/[...slug].astro' });
        }

        // ORBI-82: Optima Express IDX — one static shell per virtual-page type, only when
        // the WP site has it active, registered and in Kestrel mode.
        const oe = await fetchOptimaExpress(wpBase);
        if (isKestrel(oe)) {
          optimaExpress = oe;
          injectRoute({ pattern: '/_ihf/[type]', entrypoint: 'soames-astro-theme/routes/ihf/[type].astro' });
        }

        // When the blog moved off /blog/, redirect the old base path to it.
        if (postsSlug !== 'blog') {
          updateConfig({ redirects: { '/blog': `/${postsSlug}` } });
        }
      },
      // ORBI-51: after the static build renders (registry now populated by the
      // rewrite pass in lib/wp), download every WP image into dist/wp-media/.
      'astro:build:done': async ({ dir, pages, logger }) => {
        const distDir = fileURLToPath(dir);
        await downloadImages(distDir, WP_UA, logger);
        // Always reconcile: a local .netlify/ survives between builds, so a site that turns the
        // edge off (or loses Optima Express) must not keep deploying the last generated one.
        let sitemaps: string[] = [];
        if (optimaExpress && edgeOptions) {
          sitemaps = await writeEdge(root, optimaExpress, edgeOptions, { siteUrl, wpBase }, logger);
        } else {
          await removeEdge(root);
        }
        if (optimaExpress) await writeRedirects(distDir, optimaExpress, logger);
        // ORBI-91: an older plugin sends only the registration key, which then sits in every IDX
        // page. Optima Express 9.0.2+ refuses a key once it has been public. Say so on every build.
        if (optimaExpress && publicKestrelConfig(optimaExpress).legacyKey) {
          logger.warn(
            'Optima Express: WordPress sent the registration key and no public authentication token, so the key is being published in every IDX page. Upgrade the Soames plugin to 2.0.0+ and rebuild.',
          );
        }

        // ORBI-89: the site's own pages. Needs absolute URLs, so only with siteUrl — and so does
        // every Sitemap: line in robots.txt.
        const ownSitemap = siteUrl
          ? await writeSitemap(distDir, pages, { siteUrl, postsSlug, lastmod: await fetchLastmod(wpUrl, WP_UA) }, logger)
          : null;
        // Optima Express shells stay out of search results WITHOUT a noindex: the same HTML is
        // served for every real listing URL through the rewrites, so a noindex in it would
        // deindex every listing. Disallow blocks only fetches OF /_ihf/ URLs.
        const disallow = optimaExpress ? [`${SHELL_BASE}/`] : [];
        const allSitemaps = siteUrl ? [...(ownSitemap ? [ownSitemap] : []), ...sitemaps.map((p) => `${siteUrl}${p}`)] : [];
        if (disallow.length || allSitemaps.length) await writeRobots(distDir, { disallow, sitemaps: allSitemaps });
      },
    },
  };

  // react() first so its renderer is registered; Astro flattens this array.
  return [react(), theme];
}
