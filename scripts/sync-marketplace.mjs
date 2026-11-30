#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const checkOnly = process.argv.slice(2).includes("--check");
const metadataRoots = [
  "extensions/ipc",
  "extensions/remote-desktop",
  "extensions/mcp-helper",
  "extensions/acp-agent",
  "extensions/composite",
  "extensions/tools",
  "extensions/wasm",
  "extensions/language",
  "extensions/language-bundle",
];
const bundledLanguageIds = new Set(loadBundledLanguageIds());
const manifestPath = path.join(repoRoot, "manifest.json");
const marketplace = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const entries = loadExtensions();
const byManifest = new Map(entries.map((entry) => [`${entry.metadata.id}/manifest.json`, entry]));
const seen = new Set();
const synchronized = marketplace.extensions.flatMap((entry) => {
  const source = byManifest.get(entry.manifest);
  if (!source) return [entry];
  seen.add(entry.manifest);
  return source.metadata.published === false ? [] : [{ ...entry, ...marketplaceEntry(source, entry) }];
});
for (const entry of entries) {
  const key = `${entry.metadata.id}/manifest.json`;
  if (entry.metadata.published !== false && !seen.has(key)) synchronized.push(marketplaceEntry(entry));
}
const output = `${JSON.stringify({ ...marketplace, extensions: synchronized }, null, 2)}\n`;
const current = fs.readFileSync(manifestPath, "utf8");
if (checkOnly) {
  if (current !== output) throw new Error("manifest.json is stale; run npm run sync:marketplace");
  process.stdout.write("manifest.json is synchronized\n");
} else if (current !== output) {
  fs.writeFileSync(manifestPath, output);
  process.stdout.write("manifest.json updated\n");
} else {
  process.stdout.write("manifest.json already synchronized\n");
}

function loadExtensions() {
  const result = [];
  for (const root of metadataRoots) {
    const directory = path.join(repoRoot, root);
    if (!fs.existsSync(directory)) continue;
    for (const name of fs.readdirSync(directory)) {
      const metadataPath = path.join(directory, name, "extension.build.json");
      if (!fs.existsSync(metadataPath)) continue;
      const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
      const sourcePath = path.join(repoRoot, metadata.path, manifestFileForKind(metadata.kind));
      if (metadata.kind === "language" && bundledLanguageIds.has(metadata.id)) continue;
      result.push({ metadata, source: JSON.parse(fs.readFileSync(sourcePath, "utf8")) });
    }
  }
  return result.sort((left, right) => left.metadata.id.localeCompare(right.metadata.id));
}

function marketplaceEntry({ metadata, source }, previous = {}) {
  return {
    id: source.id,
    kind: metadata.kind,
    name: source.name,
    version: source.version,
    release_tag: `${metadata.releaseTagPrefix ?? `${metadata.id}-v`}${source.version}`,
    description: source.description,
    file_extensions: metadata.kind === "language_bundle"
      ? mergeStrings(previous.file_extensions ?? [], source.file_extensions)
      : (source.file_extensions ?? []),
    manifest: `${metadata.id}/manifest.json`,
  };
}

function loadBundledLanguageIds() {
  const bundleRoot = path.join(repoRoot, "extensions/language-bundle");
  if (!fs.existsSync(bundleRoot)) return [];
  return fs.readdirSync(bundleRoot).flatMap((name) => {
    const sourcePath = path.join(bundleRoot, name, "manifest.json");
    return fs.existsSync(sourcePath)
      ? (JSON.parse(fs.readFileSync(sourcePath, "utf8")).languages ?? [])
      : [];
  });
}

function mergeStrings(...lists) {
  return [...new Set(lists.flat())];
}

function manifestFileForKind(kind) {
  if (kind === "database_driver") return "driver.json";
  if (kind === "remote_desktop_provider") return "remote_desktop_provider.json";
  if (kind === "mcp_helper") return "mcp_helper.json";
  if (kind === "acp_agent") return "acp_agent.json";
  if (kind === "composite") return "extension.json";
  if (kind === "language" || kind === "language_bundle") return "manifest.json";
  throw new Error(`unsupported extension kind: ${kind}`);
}
