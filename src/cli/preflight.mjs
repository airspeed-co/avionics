/*
 * Post-deploy smoke checks: the shared suite (see ../preflight) run with the
 * site's domain from the config's `site` section and the inputs in its
 * `preflight` section. Checks production by default, any origin passed as an
 * argument (a pull request preview URL), or the standing preview deployment
 * with --preview. An origin behind Cloudflare Access is reached with the
 * service token in CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET (from the
 * site's .env or the environment).
 *
 * Usage: avionics preflight [origin | --preview]
 */

import path from "node:path";

import { accessFromEnv, runPreflight } from "../preflight/index.mjs";

/**
 * The runPreflight options for a config and command-line arguments.
 *
 * @param {import("../config/index.mjs").AvionicsConfig} config
 * @param {import("../config/index.mjs").Site} site
 * @param {string[]} args
 * @param {Record<string, string | undefined>} [env]
 * @returns {import("../preflight/index.mjs").PreflightOptions}
 */
export function preflightOptions(config, site, args, env = process.env) {
  const { previewOrigin, ...options } = config.preflight ?? {};
  const preview = args.includes("--preview");

  if (preview && !previewOrigin) {
    throw new Error(
      "avionics preflight --preview needs preflight.previewOrigin in avionics.config.mjs",
    );
  }

  return {
    ...options,
    productionHost: site.domain,
    origin: preview
      ? previewOrigin
      : args.find((argument) => !argument.startsWith("--")),
    // A config with an analytics section must ship its id; one without has
    // no analytics to verify.
    ...(config.analytics && {
      analyticsMeasurementId: config.analytics.measurementId ?? "",
    }),
    access: accessFromEnv(env),
  };
}

/**
 * @param {object} context
 * @param {string} context.cwd
 * @param {import("../config/index.mjs").AvionicsConfig} context.config
 * @param {import("../config/index.mjs").Site} context.site
 * @param {string[]} context.args
 */
export async function preflight({ cwd, config, site, args }) {
  try {
    process.loadEnvFile(path.join(cwd, ".env"));
  } catch {
    // No .env; the token may still be in the environment, or not needed.
  }

  const failures = await runPreflight(preflightOptions(config, site, args));

  return failures === 0 ? 0 : 1;
}
