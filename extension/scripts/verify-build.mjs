import { buildAppOrigins } from "./origins.mjs";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const extensionRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repositoryRoot = dirname(extensionRoot);
const mode = process.argv[2] ?? "pilot";
assert(["pilot", "hosted", "production"].includes(mode), "Unknown extension build target.");
const enabled = mode !== "production";
const outputTarget = mode === "production" ? "chrome-mv3" : `chrome-mv3-${mode}`;
const outputDirectory = join(extensionRoot, ".output", outputTarget);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    assert(entry.isFile() || entry.isDirectory(), "Unexpected symlink or special file in extension build.");
    return entry.isDirectory() ? listFiles(path) : [path];
  }));
  return nested.flat();
}

const [manifestText, configText, packageText] = await Promise.all([
  readFile(join(outputDirectory, "manifest.json"), "utf8"),
  readFile(join(repositoryRoot, "lib", "extension", "config.json"), "utf8"),
  readFile(join(extensionRoot, "package.json"), "utf8"),
]);
const manifest = JSON.parse(manifestText);
const config = JSON.parse(configText);
const packageJson = JSON.parse(packageText);
const origins = buildAppOrigins(mode, config);
assert(config.protocolVersion === 1, "Review compatibility before changing the shared protocol.");
if (mode === "hosted") assert(config.pilotBatchLimit === 10, "Hosted release requires the ten-code pilot limit.");

const keyBytes = Buffer.from(config.publicKey, "base64");
const idHex = createHash("sha256").update(keyBytes).digest("hex").slice(0, 32);
const derivedId = Array.from(idHex, (character) =>
  String.fromCharCode(97 + Number.parseInt(character, 16)),
).join("");

assert(derivedId === config.extensionId, "The configured extension ID does not match the public key.");
assert(manifest.manifest_version === 3, "The build must use Manifest V3.");
assert(manifest.version === packageJson.version, "The manifest version must match package.json.");
assert(manifest.key === config.publicKey, "The stable development public key is missing.");
assert(manifest.background?.service_worker === "background.js", "The service worker entrypoint is missing.");
assert(JSON.stringify([...(manifest.permissions ?? [])].sort()) ===
  (enabled ? '["alarms","storage"]' : "[]"), "Unexpected extension permissions found.");
assert(!manifest.host_permissions || manifest.host_permissions.length === 0, "Unexpected host permissions found.");
assert(!manifest.content_scripts, "Supplier code must only be injected into owned tabs.");

if (enabled) {
  assert(JSON.stringify([...(manifest.optional_permissions ?? [])].sort()) === '["scripting","webRequest"]',
    "The pilot must only declare the two optional lookup permissions.");
  assert(JSON.stringify([...(manifest.optional_host_permissions ?? [])].sort()) ===
    '["https://errezetagarden.com/*","https://www.granit-parts.it/*","https://www.kramp.com/*","https://www.tecnogarden.com/*"]',
  "The pilot must only request optional access to the four implemented supplier origins.");
  const expectedMatches = origins.map((origin) => `${origin}/*`).sort();
  const actualMatches = [...(manifest.externally_connectable?.matches ?? [])].sort();
  assert(
    JSON.stringify(actualMatches) === JSON.stringify(expectedMatches),
    "The extension build does not expose exactly the configured app origins.",
  );
  assert(
    Object.keys(manifest.externally_connectable).sort().join() === "accepts_tls_channel_id,matches" &&
    manifest.externally_connectable.accepts_tls_channel_id === false,
    "TLS channel IDs must remain disabled.",
  );
} else {
  assert(!manifest.externally_connectable, "Production builds must not expose local development origins.");
  assert(!manifest.optional_permissions?.length && !manifest.optional_host_permissions?.length,
    "Production builds must not request supplier permissions.");
}

const outputFiles = await listFiles(outputDirectory);
const javascript = (
  await Promise.all(
    outputFiles
      .filter((file) => file.endsWith(".js"))
      .map((file) => readFile(file, "utf8")),
  )
).join("\n");
if (mode === "hosted") {
  assert(javascript.includes(origins[0]), "The hosted service worker lacks the configured origin.");
  assert(!/localhost|127\.0\.0\.1/i.test(javascript), "Local origins found in hosted code.");
}
const forbiddenBundleReferences = [
  "node:fs",
  "node:path",
  "node:crypto",
  "playwright",
  "openai",
];
for (const reference of forbiddenBundleReferences) {
  assert(!javascript.includes(reference), `Forbidden extension bundle reference: ${reference}`);
}

console.log(JSON.stringify({
  mode,
  extensionId: derivedId,
  protocolVersion: config.protocolVersion,
  version: manifest.version,
  outputDirectory,
  externallyConnectable: manifest.externally_connectable?.matches ?? [],
  permissions: manifest.permissions ?? [],
  hostPermissions: manifest.host_permissions ?? [],
  optionalPermissions: manifest.optional_permissions ?? [],
  optionalHostPermissions: manifest.optional_host_permissions ?? [],
}, null, 2));
