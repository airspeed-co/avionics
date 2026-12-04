/*
 * Breakpoint injection: Lightning CSS resolves @custom-media per stylesheet,
 * so the site's shared definitions are prepended to every CSS module before
 * transform. Stylesheets imported with ?raw or ?url are left alone: Vite loads
 * those as JavaScript, not CSS.
 */

import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * @param {string} breakpoints stylesheet of shared @custom-media definitions
 *   (the config's `breakpoints` value), resolved against the Vite root
 * @returns {import("vite").Plugin}
 */
export function breakpointsPlugin(breakpoints) {
  /** @type {string} */
  let breakpointsPath;

  return {
    name: "avionics:breakpoints",
    enforce: "pre",
    configResolved(resolved) {
      breakpointsPath = path.resolve(resolved.root, breakpoints);
    },
    transform(code, id) {
      const [file, query = ""] = id.split("?");

      // ?raw and ?url imports of a stylesheet load as JavaScript (a string or
      // an asset URL), not CSS, so prepending to them would corrupt them.
      const loadsAsJavaScript = /(^|&)(raw|url)(&|=|$)/.test(query);

      if (!file.endsWith(".css") || loadsAsJavaScript) return;

      if (file === breakpointsPath) return;

      return readFileSync(breakpointsPath, "utf8") + code;
    },
  };
}
