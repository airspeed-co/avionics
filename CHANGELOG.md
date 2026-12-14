# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Preflight can check an origin behind Cloudflare Access (a gated preview). `runPreflight` takes an `access` option, a service token (`{ clientId, clientSecret }`) sent only to the origin being checked, never to another host such as a CDN or the production `www` check. With a token set, preflight follows redirects itself, so a redirect off the origin does not carry the token with it (fetch forwards custom headers across hosts). `accessFromEnv` reads it from `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET`, so every caller uses the same two names; `avionics preflight` reads them from the site's `.env` or the environment.
- A run that lands on the Access login page now stops with one failure that says so, instead of failing every check against the login page.

### Adopting it in a site

Nothing to do for a public preview. For a gated one, create a service token in Zero Trust (Access > Service credentials), add a Service Auth policy with it to the preview's Access application, and put the two values in `.env` as `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET`.

## [0.23.2] - 2026-12-13

### Fixed

- Turnstile's warm-up watched the widget container, which a site hides while it is empty (`.form-turnstile:empty { display: none }`) so it adds no gap. An element without a box never intersects, so on those sites the widget only loaded at submit time, slowing the first send and risking a verification error. The warm-up now watches the form the container sits in.

### Adopting it in a site

Nothing to do. Sites that hide the empty container get the warm-up back; the rest see no change.

## [0.23.1] - 2026-12-04

### Fixed

- The breakpoints plugin prepended its `@custom-media` definitions to stylesheets imported with `?raw` or `?url`, which Vite loads as JavaScript, so any such import (a dev tool reading a site's CSS source, say) failed with a syntax error. Those imports are now left alone; ordinary and `?inline` CSS still get the breakpoints.

### Adopting it in a site

Nothing to do.

## [0.23.0] - 2026-11-22

### Added

- `@airspeed-co/avionics/blocks` exports `useForm` and `useTurnstile`, the logic behind the `Form` block. A form whose shape differs from `Form`'s stacked field list (an inline signup, say) builds its own markup on them instead of fighting `Form`'s with CSS. `Form` itself is unchanged.
- `createContactHandler` takes a `message` option: body text for a form whose field list carries no message of its own, written on the server rather than sent by the browser.

### Fixed

- `createContactHandler` left a bare `Name:` line in the email when the form did not collect a name. The name now follows the same rule the email and phone lines already did, so a one-field signup arrives without empty labels above its body.

### Adopting it in a site

Nothing to do: both changes are additions, and the `Name:` line only disappears for a form that never collected one.

## [0.22.0] - 2026-11-19

### Added

- `@airspeed-co/avionics/stylelint`: the CSS property order every site shared as its own copy of `stylelint.config.mjs`. `stylelint-order` and `stylelint-config-recess-order` ship with this package, so a site only keeps `stylelint` itself.

### Adopting it in a site

1. Replace `stylelint.config.mjs` with `export { default } from "@airspeed-co/avionics/stylelint";`, or spread it to keep the site's own rules (see the README).
2. Drop `stylelint-order` and `stylelint-config-recess-order` from the site's `devDependencies`.
3. Run `npm run lint:css` and confirm it still reports what it did before.

## [0.21.0] - 2026-11-12

### Added

- A `site` section in `avionics.config.mjs`: the one place a site's name, domain, contact email, phone, and locales are written.
- With a `site` section, the Vite preset emits `robots.txt`, injects the site-wide Open Graph and Twitter tags, and defaults the sitemap's origin and locale prefixes.
- `@airspeed-co/avionics/site` exports the resolved `site` to site code, in the browser bundle and the Worker. `avionicsSite()` from `@airspeed-co/avionics/vite` supplies it in tests.
- The `avionics` command, replacing the scripts each site copied: `preflight`, `pagespeed`, `screens`, `favicons`, `build`, `confirm-deploy`, and the new `placeholders` check.
- `runPreflight` takes `analyticsMeasurementId` and verifies a deployed bundle carries it.

### Fixed

- `screens` no longer hangs on pages with lazy images far below the fold.

### Adopting it in a site

Sites without a `site` section build as before, so each site adopts this on its own schedule:

1. Add `site` (and `analytics`, `preflight`) to `avionics.config.mjs`. The README has an example.
2. In `src/config/site.ts`, read the name, origin, email, phone, and measurement id from `site` (`import { site } from "@airspeed-co/avionics/site"`). `site.email` and `site.phone` are optional, so a site that shows them either renders them only when present or keeps its own constants.
3. Delete `public/robots.txt` and the Open Graph and Twitter tags in `index.html`.
4. In `vite.config.ts`, pass only `sitemap: { paths }`.
5. In `vitest.config.ts`, add `avionicsSite()` to the plugins.
6. Point the `package.json` scripts at the `avionics` commands (see the README), then delete `scripts/preflight.mjs`, `pagespeed.mjs`, `screens.*`, `generate-favicons.mjs`, `build.mjs`, and `confirm-deploy.mjs`. `comment-json` can go too if nothing else uses it.

## [0.2.0] - 2026-08-02

### Added

- Airframe entry point (`./airframe`): the shared container layer for prerendered MPA sites with instant client-side navigation.
  - `createSiteEntry` wires a site's entry module: hydrates the app, enables client navigation, and returns the `prerender` function with head baking.
  - `enableClientNavigation` intercepts internal page-link clicks and re-renders the app in place; non-page links, downloads, modified clicks, and external origins keep browser behavior. Swaps land at the top instantly like a real page load; hash links then scroll to their target with the site's CSS scroll-behavior deciding the feel. The html lang follows the locale across swaps (`localeOf`).
  - `definePages` builds `resolvePage`/`isPageRoute` from a pathname → component map.
- `preact-iso` is now a peer dependency (used by `createSiteEntry` for prerendering).

## [0.1.0] - 2026-08-01

Initial release, extracted from the airspeed.co website.

### Added

- `Button`, `Form`, `FormField`, and `Picture` blocks with functional CSS only; visual styling stays with the site (see the class contract in the README).
- Form domain: `FieldConfig`, `validateForm`, and the contact form config (`buildContactFormFields`, per-locale `ContactFormCopy`).
- Validation factories: required, email, length, and words (spam gibberish filter).
- Prerender head baking hooks: `useTitle`, `useDescription`, `useJsonLd`, `useNoindex`, `useAlternateLanguage`, plus server capture helpers.
- Cloudflare Worker contact handler: `createContactHandler`, `sendEmail` (Resend), `rewriteOpenGraph`.
- Five entry points, one level deep, one per runtime concern: `./blocks`, `./domain`, `./hooks`, `./utils`, `./worker`.

[0.23.2]: https://github.com/airspeed-co/avionics/releases/tag/v0.23.2
[0.23.1]: https://github.com/airspeed-co/avionics/releases/tag/v0.23.1
[0.23.0]: https://github.com/airspeed-co/avionics/releases/tag/v0.23.0
[0.22.0]: https://github.com/airspeed-co/avionics/releases/tag/v0.22.0
[0.21.0]: https://github.com/airspeed-co/avionics/releases/tag/v0.21.0
[0.2.0]: https://github.com/airspeed-co/avionics/releases/tag/v0.2.0
[0.1.0]: https://github.com/airspeed-co/avionics/releases/tag/v0.1.0
