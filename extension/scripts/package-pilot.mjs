import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pilotOrigin } from "./origins.mjs";

const origin = pilotOrigin(process.env.PILOT_APP_ORIGIN);
const root = fileURLToPath(new URL("../../", import.meta.url));
const build = resolve(root, "extension/.output/chrome-mv3-hosted");
const dist = resolve(root, "dist");
const manifest = JSON.parse(await readFile(join(build, "manifest.json"), "utf8"));
const config = JSON.parse(await readFile(join(root, "lib/extension/config.json"), "utf8"));
const release = JSON.parse(await readFile(join(root, "extension/package.json"), "utf8"));
assert.deepEqual(manifest.externally_connectable.matches, [origin + "/*"]);
assert.equal(manifest.key, config.publicKey);
assert.equal(manifest.version, release.version);

// Only the two progress assets referenced by the compiled page may vary between builds.
const html = await readFile(join(build, "progress.html"), "utf8");
const assets = [...html.matchAll(/(?:src|href)="\/?((?:chunks|assets)\/progress-[\w-]+\.(?:js|css))"/g)].map(m => m[1]);
assert.equal(assets.length, 2, "Unexpected progress page assets");
assert.ok(assets.some(name => name.endsWith(".js")) && assets.some(name => name.endsWith(".css")));
const files = ["manifest.json", "background.js", "preparing.html", "progress.html", ...assets].sort();
const entries = await readdir(build, { recursive: true, withFileTypes: true });
assert.deepEqual(entries.filter(entry => !entry.isDirectory()).map(entry =>
  join(entry.parentPath, entry.name).slice(build.length + 1)).sort(), files, "Unexpected files in hosted build");
await mkdir(dist, { recursive: true });
const staging = await mkdtemp(join(dist, ".pilot-"));
const name = `ricambi-chiari-extension-${manifest.version}.zip`;
const zip = join(staging, name);
const archive = join(dist, name);
try {
  const options = { cwd: build, env: { PATH: process.env.PATH } };
  execFileSync("zip", ["-Xq", zip, ...files], options);
  execFileSync("unzip", ["-tq", zip], options);
  const contents = execFileSync("unzip", ["-Z1", zip], options).toString().trim().split("\n");
  assert.deepEqual(contents.sort(), files);
  for (const file of files) {
    const bytes = await readFile(join(build, file));
    assert.ok(bytes.length && execFileSync("unzip", ["-p", zip, file], options).equals(bytes), file);
  }
  await rename(zip, archive);
  console.log(`Verified ${archive}\nVersion ${manifest.version}\nOrigin ${origin}\nID ${config.extensionId}\nProtocol ${config.protocolVersion}`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
