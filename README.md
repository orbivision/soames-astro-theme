<p align="center">
  <a href="https://soames.app">
    <img alt="Soames" src="https://raw.githubusercontent.com/orbivision/soames-astro-theme/main/assets/soames-mark.svg" width="60" />
  </a>
</p>
<h1 align="center">
  Soames Astro Theme
</h1>

[![npm version](https://img.shields.io/npm/v/soames-astro-theme.svg?style=flat-square)](https://www.npmjs.com/package/soames-astro-theme)
[![license](https://img.shields.io/npm/l/soames-astro-theme.svg?style=flat-square)](./LICENSE)

Shared **Astro** theme for the Soames ecosystem — WordPress as a headless CMS,
static output, React islands. Successor to `soames-gatsby-theme` (see ORBI-23/24/25).

## Quick start

Starting a new site? Don't wire this up by hand — use
**[`soames-astro-starter`](https://github.com/orbivision/soames-astro-starter)** and click
*Use this template*. It's this theme already configured, and nothing else.

The instructions below are for adding the theme to an Astro project you already have.

## Install

```
npm install soames-astro-theme
```

## Usage

```js
// astro.config.mjs
import { defineConfig } from 'astro/config';
import soamesTheme from 'soames-astro-theme';

export default defineConfig({
  output: 'static',
  integrations: [
    soamesTheme({ wordpressUrl: process.env.WORDPRESS_GRAPHQL_URL }),
  ],
});
```

The integration registers `@astrojs/react`, sources content from WordPress at
build time, injects the page routes (front page, WP pages, blog archive,
blog posts), authorizes WP image domains, and installs the **theme-shadow**
resolver.

The Knowledge Base routes (`/docs/`, its articles and `/docs/search-index.json`) are injected
only when WordPress has at least one article. On a site with none, `/docs/` is not generated at
all. When WordPress can't be asked (it's unreachable or returns an error), the routes are kept,
so a failed request never removes a real Knowledge Base. The check runs once per build or per
`astro dev` start: after publishing a site's *first* article, restart the dev server. (Publishing
in WordPress triggers a production rebuild anyway.)

A hero with no image set shows `--soames-hero-fallback`, a gradient defined in
`src/styles/soames/base.css` with a light and a dark value. It never loads an external image.
A site can restyle it like any other page colour (see `colorScheme` below).

### `siteUrl`

Pass the site's public origin, e.g. `siteUrl: 'https://example.com'`, to turn on everything that
needs absolute URLs: a self-referencing canonical and `og:url` on every page, the blog post share
image (`og:image`), and `/sitemap.xml`. Without it the build writes none of these.

The sitemap lists every page the build rendered — WordPress pages, blog posts, the blog index,
the docs — with `<lastmod>` from WordPress's modified date. It leaves out `/preview/`, blog
pagination, IDX shells, and any page that is a redirect, `noindex`, or canonicalised elsewhere.
A `Sitemap:` line for it is merged into `robots.txt` (the site's own `public/robots.txt` is kept
and only appended to).

### `yoast`

Enable `yoast: true` alongside `siteUrl` to read resolved SEO fields from Yoast SEO
and WPGraphQL Yoast SEO Addon. Leave it off on sites without the extension.
Use Soames plugin 2.0.2 or later to restrict GraphQL focus keyphrases to editors
of each item. The theme never requests focus keyphrases.

On WordPress pages, posts and documents, the theme uses Yoast titles and descriptions,
with separate Open Graph and Twitter overrides. Empty fields fall back to the site's
normal values. Only localized social images are published. The rendered public URL
remains canonical because the addon also supplies backend URLs as defaults. Explicit
Yoast canonical overrides and JSON-LD are unsupported. Restrictive robots directives
are preserved. The sitemap omits noindex pages.

Rebuild after changing SEO settings. An enabled build fails if the SEO query fails or
a rendered item is missing its SEO record. Check indexing rules before disabling the
option or removing either dependency.

### `colorScheme`

`colorScheme: 'dark'` renders the whole site dark. It sets `data-bs-theme="dark"` on `<html>`,
which switches Bootstrap 5.3's components and the theme's own page colours together, and adds a
`color-scheme` meta so scrollbars and form controls follow. The default, `'light'`, emits
nothing, so a site that doesn't pass it is unaffected.

The page colours are CSS custom properties defined at the top of `src/styles/soames/base.css`:
`--soames-ink`, `--soames-surface`, `--soames-link`, `--soames-accent` and the rest, each with a
light value and a dark one. A site can retune either scheme from its `site-overrides.css`, which
loads last and so wins at equal specificity:

```css
:root[data-bs-theme="dark"] {
  --soames-link: #ef9455; /* >= 4.5:1 on every dark surface */
}
```

Check a new dark value against `--soames-surface`, `--soames-surface-alt` and
`--soames-surface-sunken`, not just the page: a brand colour that passes on the page
background can fail on the code-block grey.

Button, hero, footer, gallery and carousel colours are not tokens: they mean "this colour on
that background" and don't change with the scheme. Neither do colours WordPress content carries
itself (an editor-set text colour, an image with a baked-in white background), so check a dark
site's content as well as its CSS.

## Component overrides (the shadowing successor)

Astro has no built-in component shadowing. This theme provides it via a Vite
resolver: theme files are imported as `@theme/<path>`, and a site overrides any
of them by creating a file at the matching path under `src/overrides/`.

```
src/overrides/components/Footer.tsx   → replaces the theme's components/Footer.tsx
src/overrides/layouts/Base.astro      → replaces the theme's layouts/Base.astro
```

Whole-file replacement, resolved at build time, zero changes at the import site —
the direct successor to Gatsby component shadowing.

## Optima Express (IDX)

When the WordPress site has the Optima Express plugin active, registered and in Kestrel mode
(the Soames plugin reports this in `soames/v1/settings`), the build adds one static shell per
IDX page type and merges a rewrite for every IDX URL pattern into `dist/_redirects`. Sites
without it build exactly as before.

Two options improve what search engines see:

```js
soamesTheme({
  wordpressUrl,
  // Self-referencing canonicals on every page. Also used as the IDX pages' canonical origin.
  siteUrl: 'https://example.com',
  optimaExpress: {
    // Netlify only. Serves each indexable IDX page with its own title, description and
    // canonical, real 404s for listings that don't exist, and a 301 for a wrong address slug.
    edge: true,
  },
}),
```

`edge` needs Soames plugin **1.5.0+** with an **Edge secret** set (Soames → Settings), and the
same value as the `SOAMES_EDGE_SECRET` environment variable on the Netlify site. It generates a
Netlify edge function and a cached function into `.netlify/v1/` at build time, with no
`netlify.toml` entry needed. Add `.netlify/` to `.gitignore`. Each response carries an
`X-Soames-IHF` header that says what the edge did. It also serves `/sitemap-idx.xml`, listed in `robots.txt`, with the
pages Optima Express's own sitemap lists (saved-search reports and agents; it lists no listings).
That needs Soames plugin **1.6.0+**.

`edge` also takes an object:
- `split: true` serves odd-numbered listings with the browser-side head only, for comparing the
  two approaches;
- `displayability: { url, headers, tokenCheck }` is an optional status check per listing, where a
  404 makes the page a real 404. `{listingNumber}`, `{boardId}` and `{authenticationToken}` (Optima
  Express's public token; needs Soames plugin **2.0.0+**) are filled in. If a placeholder has no
  value, the check is skipped. `tokenCheck: { url }` is a URL that answers 200 only while the token
  is valid. With it set, a listing 404 is trusted only after the token has checked out, so a revoked
  token can't turn every listing into a 404. The registration key is never used: Optima Express
  9.0.2+ treats it as a secret;
- `headTimeoutMs` sets how long the edge waits for WordPress (default 8000).

Without `edge`, a small script in each shell fills in the title, description and canonical in
the browser once the listing has rendered.

## WordPress sourcing notes

- Sources via WPGraphQL (`fetch()`), with Site Assets from the Soames plugin REST
  endpoint (`/wp-json/soames/v1/settings`).
- **Wordfence gotcha:** some WP installs' WAF 403-blocks GraphQL whose first
  selection-set field is `pages`/`posts`. `lib/wp.ts` aliases the root field
  (e.g. `wpPages: pages`) to pass; the durable fix is a Wordfence allowlist rule.

## Status

Published to npm (ORBI-25). Under active migration — routing/URL parity, menu
interactivity, and remaining shortcodes are being completed phase by phase.
