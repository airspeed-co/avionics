// @vitest-environment node
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { breakpointsPlugin } from "./breakpoints.mjs";

const definitions = "@custom-media --small (max-width: 48rem);\n";

const root = mkdtempSync(path.join(tmpdir(), "avionics-breakpoints-"));
const breakpointsPath = path.join(root, "breakpoints.css");

writeFileSync(breakpointsPath, definitions);

const plugin = breakpointsPlugin("breakpoints.css");

// @ts-expect-error -- only the field the plugin reads
plugin.configResolved({ root });

/**
 * @param {string} code
 * @param {string} id
 * @returns {string | undefined}
 */
// @ts-expect-error -- the plugin's transform is a plain function
const transform = (code, id) => plugin.transform(code, id);

describe("breakpointsPlugin", () => {
  it("prepends the definitions to stylesheets, including ?inline ones", () => {
    const css = ".a { color: red; }";

    expect(transform(css, "/site/a.css")).toBe(definitions + css);
    expect(transform(css, "/site/a.css?inline")).toBe(definitions + css);
    expect(transform(css, "/site/a.css?direct")).toBe(definitions + css);
  });

  it("leaves ?raw and ?url imports alone, since they load as JavaScript", () => {
    const module = 'export default ".a { color: red; }"';

    expect(transform(module, "/site/a.css?raw")).toBeUndefined();
    expect(transform(module, "/site/a.css?url")).toBeUndefined();
    expect(transform(module, "/site/a.css?import&raw")).toBeUndefined();
  });

  it("skips non-CSS modules and the breakpoints file itself", () => {
    expect(transform("export {}", "/site/a.ts")).toBeUndefined();
    expect(transform(definitions, breakpointsPath)).toBeUndefined();
  });
});
