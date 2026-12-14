/*
 * Post-deploy smoke checks shared by avionics sites: fetches a running
 * deployment and verifies the things unit tests cannot see, like redirects,
 * meta tags, sitemap coverage, and whether every referenced asset actually
 * resolves. A site's scripts/preflight.mjs calls runPreflight with its
 * production host and API endpoints, then exits on the returned failure
 * count; production-only checks (www redirect, indexability) apply
 * automatically when the target origin is the production host.
 */

/**
 * @typedef {object} PreflightContext
 * @property {string} origin the origin being checked, no trailing slash
 * @property {boolean} isProduction whether the target is the production host
 * @property {string} html the home page HTML
 * @property {(ok: boolean, label: string, detail?: string) => void} report
 *   records and prints one check result
 * @property {(url: string) => Promise<Response>} head fetch without
 *   following redirects, so redirect checks see the 3xx
 * @property {(html: string, key: string) => string} metaContent content of
 *   the first meta tag whose property or name matches
 */

/**
 * @typedef {object} PreflightOptions
 * @property {string} productionHost apex host of the production deployment
 *   ("airspeed.co"); production-only checks apply when the target origin's
 *   host matches
 * @property {string} [origin] origin to check, defaulting to
 *   `https://${productionHost}` (pass a preview URL to check a preview)
 * @property {string[]} [apiEndpoints] POST-only API paths that must reject
 *   GET with 405
 * @property {string[]} [wellKnownFiles] paths that must return 200,
 *   defaulting to robots.txt, sitemap.xml, and favicon.svg
 * @property {Record<string, string[]>} [redirects] launch redirects to
 *   verify, current path -> previous paths (the same map the site's Worker
 *   passes to createRedirects): every previous path must 301 to its current
 *   path, and the current path itself must resolve 200
 * @property {string[]} [allowedScriptHosts] hosts, besides the origin's own,
 *   that the served home page may load scripts from; empty by default,
 *   since avionics sites inject their third-party scripts (gtag) at runtime
 *   and any other script in the HTML was added at the edge by a dashboard
 *   toggle (Cloudflare Web Analytics, Rocket Loader) that nobody reviewed
 * @property {string} [analyticsMeasurementId] GA4 measurement id the
 *   deployed bundle must carry; pass "" to fail until one is set, omit to
 *   skip the check
 * @property {AccessCredentials} [access] a Cloudflare Access service token,
 *   for an origin behind Access (a gated preview); sent only to the origin
 *   being checked
 * @property {(context: PreflightContext) => Promise<void> | void} [extraChecks]
 *   site-specific checks, run with the shared helpers before the summary
 */

/**
 * @typedef {object} AccessCredentials
 * @property {string} clientId the service token's Client ID
 * @property {string} clientSecret the service token's Client Secret
 */

/**
 * The Access service token from CF_ACCESS_CLIENT_ID and
 * CF_ACCESS_CLIENT_SECRET, or undefined when neither is set. One alone is a
 * mistake, so it throws rather than running unauthenticated.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {AccessCredentials | undefined}
 */
export function accessFromEnv(env = process.env) {
  const clientId = env.CF_ACCESS_CLIENT_ID;
  const clientSecret = env.CF_ACCESS_CLIENT_SECRET;

  if (!clientId && !clientSecret) {
    return undefined;
  }

  if (!clientId || !clientSecret) {
    throw new Error(
      "Set both CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET, or neither.",
    );
  }

  return { clientId, clientSecret };
}

/** fetch's own limit, kept when preflight follows redirects itself. */
const MAX_REDIRECTS = 20;

/**
 * What a browser sends for a page navigation. Edge features that rewrite
 * HTML (Cloudflare's analytics beacon injection, for one) key on the Accept
 * header, so a plain fetch would see a page the browser never gets.
 */
const NAVIGATION_HEADERS = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

/**
 * Extracts `content` from the first meta tag whose property or name attribute
 * matches, tolerating either attribute order.
 *
 * @param {string} html
 * @param {string} key
 */
function metaContent(html, key) {
  for (const tag of html.match(/<meta\s[^>]*>/g) ?? []) {
    if (
      new RegExp(`(?:property|name)=["']${key}["']`).test(tag) &&
      tag.match(/content=["']([^"']*)["']/)
    ) {
      return tag.match(/content=["']([^"']*)["']/)?.[1] ?? "";
    }
  }

  return "";
}

/**
 * Runs the shared checks, printing one line per check and a summary.
 *
 * @param {PreflightOptions} options
 * @returns {Promise<number>} the number of failed checks
 */
export async function runPreflight({
  productionHost,
  origin: originOption,
  apiEndpoints = [],
  wellKnownFiles = ["/robots.txt", "/sitemap.xml", "/favicon.svg"],
  redirects = {},
  allowedScriptHosts = [],
  analyticsMeasurementId,
  access,
  extraChecks,
}) {
  const origin = (originOption ?? `https://${productionHost}`).replace(
    /\/+$/,
    "",
  );
  const isProduction = new URL(origin).hostname === productionHost;
  const accessHeaders = access
    ? {
        "cf-access-client-id": access.clientId,
        "cf-access-client-secret": access.clientSecret,
      }
    : {};

  /**
   * The headers for one request: the given ones, plus the Access service
   * token when the URL is on the checked origin.
   *
   * @param {string} url
   * @param {Record<string, string>} [headers]
   */
  function headersFor(url, headers) {
    const sameOrigin = new URL(url).origin === origin;

    return sameOrigin ? { ...accessHeaders, ...headers } : headers;
  }

  /**
   * fetch, with the Access service token on requests to the checked origin
   * only: another host (an og:image on a CDN, the production www check)
   * never sees it.
   *
   * fetch keeps custom headers when it follows a redirect to another host
   * (it strips only Authorization), so a followed redirect off the origin
   * would carry the token with it. With a token set, redirects are followed
   * here instead, one hop at a time, and each hop gets the token only if it
   * is on the origin.
   *
   * @param {string} url
   * @param {RequestInit & { headers?: Record<string, string> }} [init]
   */
  async function request(url, init = {}) {
    if (!access || init.redirect === "manual") {
      return fetch(url, { ...init, headers: headersFor(url, init.headers) });
    }

    let target = url;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(target, {
        ...init,
        redirect: "manual",
        headers: headersFor(target, init.headers),
      });
      const location = response.headers.get("location");
      const isRedirect =
        response.status >= 300 && response.status < 400 && location !== null;

      if (!isRedirect) {
        return response;
      }

      target = new URL(location, target).href;
    }

    throw new Error(`More than ${MAX_REDIRECTS} redirects from ${url}`);
  }

  /**
   * Fetches without following redirects, so redirect checks see the 3xx.
   *
   * @param {string} url
   */
  function head(url) {
    return request(url, { method: "GET", redirect: "manual" });
  }

  let failures = 0;

  /**
   * @param {boolean} ok
   * @param {string} label
   * @param {string} [detail] shown when the check fails
   */
  function report(ok, label, detail = "") {
    if (!ok) {
      failures += 1;
    }

    console.log(
      `${ok ? "✅" : "❌"} ${label}${ok || !detail ? "" : `: ${detail}`}`,
    );
  }

  /** Prints the summary line and returns the failure count. */
  function summarize() {
    console.log(
      failures === 0
        ? `\nAll checks passed against ${origin}`
        : `\n${failures} check(s) failed against ${origin}`,
    );

    return failures;
  }

  // --- Home page ---
  const homeResponse = await request(`${origin}/`, {
    headers: NAVIGATION_HEADERS,
  });
  const html = await homeResponse.text();

  // Access answers an unauthenticated request with a redirect to its login
  // page, which fetch follows to a 200. Every check after this one would
  // then fail against the login page instead of the site, so stop here
  // with the reason.
  const blockedByAccess =
    homeResponse.url !== "" &&
    new URL(homeResponse.url).hostname.endsWith(".cloudflareaccess.com");

  if (blockedByAccess) {
    report(
      false,
      "reached the site past Cloudflare Access",
      access
        ? "the service token was refused; is it in the application's Service Auth policy?"
        : "the origin is behind Access; set CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET",
    );

    return summarize();
  }

  report(
    homeResponse.status === 200,
    "home page returns 200",
    `${homeResponse.status}`,
  );
  report(
    (homeResponse.headers.get("content-type") ?? "").includes("text/html"),
    "home page is text/html",
  );

  const h1Count = (html.match(/<h1[\s>]/g) ?? []).length;

  report(h1Count === 1, "exactly one h1", `found ${h1Count}`);
  report(/<title>[^<]+<\/title>/.test(html), "title tag present");

  // --- Open Graph and Twitter ---
  report(
    metaContent(html, "og:url") === `${origin}/`,
    "og:url matches served origin",
    `got "${metaContent(html, "og:url")}", expected "${origin}/"`,
  );

  for (const key of ["og:image", "twitter:image"]) {
    const imageUrl = metaContent(html, key);

    if (!imageUrl) {
      report(false, `${key} present`);
      continue;
    }

    const image = await request(imageUrl);
    const type = image.headers.get("content-type") ?? "";

    report(
      image.status === 200 && type.startsWith("image/"),
      `${key} loads (${imageUrl})`,
      `${image.status} ${type}`,
    );
  }

  // --- No third-party scripts slipped into the served HTML ---
  // The build emits only same-origin scripts and injects gtag at runtime, so
  // a cross-origin script tag in the page as served can only come from an
  // edge feature switched on in a dashboard (Cloudflare Web Analytics'
  // beacon, Rocket Loader). Those never show up in a diff, and each one is
  // another script competing with the page's first seconds, so the
  // deployment fails until the toggle is turned off or the host is listed
  // in allowedScriptHosts on purpose.
  const originHost = new URL(origin).hostname;
  const foreignScriptHosts = new Set();

  for (const [, src] of html.matchAll(
    /<script\s[^>]*src=["']((?:https?:)?\/\/[^"']+)["']/g,
  )) {
    const host = new URL(src, origin).hostname;

    if (host !== originHost && !allowedScriptHosts.includes(host)) {
      foreignScriptHosts.add(host);
    }
  }

  report(
    foreignScriptHosts.size === 0,
    "no unexpected third-party scripts in the served HTML",
    `found ${[...foreignScriptHosts].join(", ")} (an edge toggle such as Cloudflare Web Analytics? pass allowedScriptHosts if intended)`,
  );

  // --- Indexability: production must be indexable, previews must not be ---
  // Either signal counts: the header is what the preview environments set,
  // and it covers non-HTML responses that a meta tag cannot reach.
  const noindex =
    /<meta\s[^>]*content=["']noindex["']/.test(html) ||
    (homeResponse.headers.get("x-robots-tag") ?? "").includes("noindex");

  report(
    isProduction ? !noindex : noindex,
    isProduction
      ? "production is indexable (no noindex tag)"
      : "preview is noindexed",
  );

  // --- Referenced assets all resolve ---
  const assetPaths = new Set();

  for (const [, path] of html.matchAll(/(?:src|href)=["'](\/[^"']+)["']/g)) {
    assetPaths.add(path);
  }

  for (const [, srcset] of html.matchAll(/srcset=["']([^"']+)["']/g)) {
    for (const candidate of srcset.split(",")) {
      const path = candidate.trim().split(/\s+/)[0];

      if (path.startsWith("/")) {
        assetPaths.add(path);
      }
    }
  }

  let brokenAssets = 0;

  for (const path of assetPaths) {
    const response = await request(`${origin}${path}`);

    if (response.status !== 200) {
      brokenAssets += 1;
      report(false, `asset ${path}`, `${response.status}`);
    }
  }

  report(
    brokenAssets === 0,
    `all ${assetPaths.size} referenced assets load`,
    `${brokenAssets} broken`,
  );

  // --- Well-known files ---
  for (const path of wellKnownFiles) {
    const response = await request(`${origin}${path}`);

    report(
      response.status === 200,
      `${path} returns 200`,
      `${response.status}`,
    );
  }

  // --- Every sitemap URL resolves on this deployment ---
  // The sitemap states the pages that should exist (generated by the Vite
  // preset's sitemap option), so a listed page that fails to prerender is
  // caught here instead of going unnoticed until Search Console flags it.
  const sitemapXml = await (await request(`${origin}/sitemap.xml`)).text();
  const sitemapPaths = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    ([, loc]) => new URL(loc).pathname,
  );

  let brokenSitemapUrls = 0;

  for (const path of sitemapPaths) {
    const response = await request(`${origin}${path}`);

    if (response.status !== 200) {
      brokenSitemapUrls += 1;
      report(false, `sitemap URL ${path}`, `${response.status}`);
    }
  }

  report(
    sitemapPaths.length > 0 && brokenSitemapUrls === 0,
    `all ${sitemapPaths.length} sitemap URLs return 200`,
    `${brokenSitemapUrls} broken`,
  );

  // --- Launch redirects: every previous path 301s to its current page ---
  // The map states where the old site's URLs moved (the same data the
  // Worker serves), so a dropped or mistyped entry is caught against the
  // deployment instead of decaying into 404s in search indexes.
  let brokenRedirects = 0;
  let redirectCount = 0;

  for (const [target, previousPaths] of Object.entries(redirects)) {
    const destination = new URL(target, origin).href;
    const targetPage = new URL(target, origin);

    targetPage.hash = "";

    const targetResponse = await request(targetPage.href);

    if (targetResponse.status !== 200) {
      brokenRedirects += 1;
      report(false, `redirect target ${target}`, `${targetResponse.status}`);
    }

    for (const previous of previousPaths) {
      redirectCount += 1;

      const response = await head(`${origin}${previous}`);
      const location = response.headers.get("location") ?? "";

      if (response.status !== 301 || location !== destination) {
        brokenRedirects += 1;
        report(
          false,
          `301 ${previous} -> ${target}`,
          `${response.status} -> ${location}`,
        );
      }
    }
  }

  if (redirectCount > 0) {
    report(
      brokenRedirects === 0,
      `all ${redirectCount} launch redirects 301 to live pages`,
      `${brokenRedirects} broken`,
    );
  }

  // --- Unknown paths are hard 404s ---
  const missing = await request(`${origin}/definitely-not-a-page`);

  report(
    missing.status === 404,
    "unknown path returns a real 404",
    `${missing.status}`,
  );

  // --- Form APIs reject non-POST ---
  for (const path of apiEndpoints) {
    const response = await request(`${origin}${path}`);

    report(
      response.status === 405,
      `GET ${path} returns 405`,
      `${response.status}`,
    );
  }

  // --- Production-only: www and http redirect into the canonical origin ---
  if (isProduction) {
    const www = await head(`https://www.${productionHost}/?q=1`);
    const location = www.headers.get("location") ?? "";

    report(
      www.status === 301 && location === `https://${productionHost}/?q=1`,
      "www 301s to apex with query preserved",
      `${www.status} → ${location}`,
    );

    const insecure = await head(`http://${productionHost}/`);

    report(
      [301, 308].includes(insecure.status) &&
        (insecure.headers.get("location") ?? "").startsWith("https://"),
      "http upgrades to https",
      `${insecure.status} → ${insecure.headers.get("location")}`,
    );
  }

  // --- Analytics: the deployed bundle carries the measurement id ---
  // The gtag script is injected at runtime, so a served JS bundle
  // containing the id is the only server-side-visible proof that analytics
  // deployed configured (a blanked id or a dropped module would otherwise
  // fail silently forever).
  if (analyticsMeasurementId !== undefined) {
    const scripts = [...html.matchAll(/src="(\/[^"]+\.js)"/g)].map(
      ([, path]) => path,
    );

    let found = false;

    for (const path of scripts) {
      if (!analyticsMeasurementId) break;

      const body = await (await request(`${origin}${path}`)).text();

      if (body.includes(analyticsMeasurementId)) {
        found = true;
        break;
      }
    }

    report(
      found,
      "analytics measurement id shipped in a bundle",
      analyticsMeasurementId
        ? `not found in ${scripts.length} script(s)`
        : "the measurement id is unset",
    );
  }

  if (extraChecks) {
    await extraChecks({
      origin,
      isProduction,
      html,
      report,
      head,
      metaContent,
    });
  }

  return summarize();
}
