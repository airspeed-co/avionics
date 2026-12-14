import { afterEach, describe, expect, it, vi } from "vitest";

import { runPreflight } from "./index.mjs";

const ORIGIN = "https://preview.a.test";
const ACCESS = { clientId: "id", clientSecret: "secret" };

/**
 * A Response whose url reads as given, the way fetch reports where a
 * followed redirect ended up.
 *
 * @param {string} body
 * @param {string} url
 * @param {ResponseInit} [init]
 */
function respond(body, url, init = { status: 200 }) {
  const response = new Response(body, {
    ...init,
    headers: { "content-type": "text/html", ...init.headers },
  });

  Object.defineProperty(response, "url", { value: url });

  return response;
}

/** The headers fetch was called with for each URL, in call order. */
function headersByUrl() {
  return vi
    .mocked(fetch)
    .mock.calls.map(([url, init]) => [
      String(url),
      /** @type {Record<string, string> | undefined} */ (init?.headers),
    ]);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runPreflight behind Cloudflare Access", () => {
  it("sends the service token to the checked origin only", async () => {
    const home =
      '<h1>A</h1><title>A</title><meta property="og:image" content="https://cdn.b.test/og.png">';

    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => respond(home, String(url))),
    );

    await runPreflight({
      productionHost: "a.test",
      origin: ORIGIN,
      access: ACCESS,
    });

    const calls = headersByUrl();
    const own = calls.filter(([url]) => url.startsWith(ORIGIN));
    const foreign = calls.filter(([url]) => !url.startsWith(ORIGIN));

    expect(own.length).toBeGreaterThan(0);
    expect(foreign.length).toBeGreaterThan(0);

    for (const [, headers] of own) {
      expect(headers).toMatchObject({
        "cf-access-client-id": "id",
        "cf-access-client-secret": "secret",
      });
    }

    for (const [, headers] of foreign) {
      expect(headers ?? {}).not.toHaveProperty("cf-access-client-id");
    }
  });

  it("keeps the token off a redirect to another host", async () => {
    const elsewhere = "https://elsewhere.b.test/landing";

    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) =>
        String(url) === `${ORIGIN}/`
          ? respond("", String(url), {
              status: 302,
              headers: { location: elsewhere },
            })
          : respond("<h1>A</h1><title>A</title>", String(url)),
      ),
    );

    await runPreflight({
      productionHost: "a.test",
      origin: ORIGIN,
      access: ACCESS,
    });

    const calls = headersByUrl();
    const [, homeHeaders] = calls.find(([url]) => url === `${ORIGIN}/`) ?? [];
    const elsewhereCall = calls.find(([url]) => url === elsewhere);

    // Preflight follows the redirect itself rather than leaving it to
    // fetch, which would forward the token to the other host.
    expect(elsewhereCall).toBeDefined();
    expect(homeHeaders).toMatchObject({ "cf-access-client-secret": "secret" });
    expect(elsewhereCall?.[1] ?? {}).not.toHaveProperty(
      "cf-access-client-secret",
    );
  });

  it("says the token was refused without sending it to the login page", async () => {
    const login =
      "https://team.cloudflareaccess.com/cdn-cgi/access/login/preview.a.test";
    const lines = /** @type {string[]} */ ([]);

    vi.spyOn(console, "log").mockImplementation((line) => lines.push(line));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) =>
        String(url) === login
          ? respond("<title>Sign in</title>", login)
          : respond("", String(url), {
              status: 302,
              headers: { location: login },
            }),
      ),
    );

    const failures = await runPreflight({
      productionHost: "a.test",
      origin: ORIGIN,
      access: ACCESS,
    });

    const [, loginHeaders] =
      headersByUrl().find(([url]) => url === login) ?? [];

    expect(failures).toBe(1);
    expect(lines.join("\n")).toMatch(/service token was refused/);
    expect(loginHeaders ?? {}).not.toHaveProperty("cf-access-client-secret");
  });

  it("stops with the reason when it lands on the Access login page", async () => {
    const lines = /** @type {string[]} */ ([]);

    vi.spyOn(console, "log").mockImplementation((line) => lines.push(line));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respond(
          "<title>Sign in</title>",
          "https://team.cloudflareaccess.com/cdn-cgi/access/login/preview.a.test",
        ),
      ),
    );

    const failures = await runPreflight({
      productionHost: "a.test",
      origin: ORIGIN,
    });

    expect(failures).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(lines.join("\n")).toMatch(/CF_ACCESS_CLIENT_ID/);
  });
});
