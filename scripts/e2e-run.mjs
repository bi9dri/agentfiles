#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import {
  E2E_PACKAGE,
  E2E_WEB_PACKAGE,
  recordActiveE2eVersion,
  resolveE2ePackages,
} from "./e2e-version.mjs";

async function runCli() {
  const args = process.argv.slice(2);
  const noCache = args.includes("--refresh-version");
  const printOnly = args.includes("--print-version");
  const forwardArgs = args.filter((arg) => arg !== "--refresh-version" && arg !== "--print-version");

  const resolved = await resolveE2ePackages({ noCache });
  if (!resolved?.cli?.version || !resolved?.web?.version) {
    console.error("Failed to resolve safe e2e and @e2e-dev/web versions meeting the 7-day release age policy.");
    process.exit(1);
  }

  if (printOnly) {
    console.log(JSON.stringify(resolved));
    return;
  }

  recordActiveE2eVersion(resolved.cli.version);

  const npxBin = process.platform === "win32" ? "npx.cmd" : "npx";
  const env = {
    E2E_TELEMETRY_DISABLED: "1",
    ...process.env,
  };
  const result = spawnSync(
    npxBin,
    [
      "-y",
      "-p",
      `${E2E_PACKAGE}@${resolved.cli.version}`,
      "-p",
      `${E2E_WEB_PACKAGE}@${resolved.web.version}`,
      E2E_PACKAGE,
      ...forwardArgs,
    ],
    {
      stdio: "inherit",
      env,
    },
  );

  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
