// Single-package JinSB source. Writes deterministic UTF-8 (LF even on Windows).
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import assert from "node:assert/strict";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const dir = "source/tweaks/LandscapeBanner";
const read = name => readFileSync(name, "utf8").replace(/\r\n/g, "\n");
const source = JSON.parse(read("source/source.json"));
const { prefs, ...info } = JSON.parse(read(dir + "/package.json"));
const script = read(dir + "/tweak.js");
new Script(script);
assert.match(info.id, /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/);
assert.match(info.version, /^\d+\.\d+\.\d+$/);
const keys = new Set();
for (const p of prefs) {
  if (p.kind === "note") continue;
  assert(["switch", "choice", "slider", "text"].includes(p.kind));
  assert(p.key && !keys.has(p.key));
  keys.add(p.key);
}
const file = "packages/" + info.id + "-" + info.version + ".json";
const data = JSON.stringify({ ...info, prefs, script }, null, 1);
const sha256 = createHash("sha256").update(data).digest("hex");
const repo = { ...source, packages: [{ ...info, file, sha256, icon: source.icon }] };
mkdirSync("packages", { recursive: true });
copyFileSync("source/" + source.icon, source.icon);
writeFileSync(file, data);
writeFileSync("repo.json", JSON.stringify(repo, null, 1) + "\n");
console.log(file, sha256);
