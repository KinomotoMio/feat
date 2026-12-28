// Rebuild the checked-in preview after changing the renderer. The CLI and
// ordinary site builds don't need a WebAssembly toolchain.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = "wasm32-unknown-unknown";
const mappings = [os.homedir(), process.env.CARGO_HOME, process.env.RUSTUP_HOME, root].filter(Boolean);
execFileSync("cargo", [
  "rustc", "--manifest-path", "crates/feat-audio/Cargo.toml", "--lib", "--locked",
  "--target-dir", "target", "--target", target, "--release", "--crate-type", "cdylib",
], {
  cwd: root, stdio: "inherit",
  env: {
    ...process.env,
    CARGO_PROFILE_RELEASE_OPT_LEVEL: "s", CARGO_PROFILE_RELEASE_PANIC: "abort",
    CARGO_PROFILE_RELEASE_LTO: "true", CARGO_PROFILE_RELEASE_CODEGEN_UNITS: "1",
    CARGO_ENCODED_RUSTFLAGS: mappings.map(p => "--remap-path-prefix=" + p + "=/build").join("\x1f"),
  },
});
const bytes = fs.readFileSync(path.join(root, "target", target, "release/feat_audio.wasm"));
if (mappings.some(p => bytes.includes(p)) || /\/(Users|home|private\/tmp)\//.test(bytes.toString("latin1"))) {
  throw Error("Local path in WebAssembly module");
}
if (WebAssembly.Module.imports(new WebAssembly.Module(bytes)).length) throw Error("Unexpected host imports");
// Keep the exact dependency notices beside the checked-in artifact. Use the
// filtered Cargo graph so the native device stack isn't part of this bundle.
const { packages } = JSON.parse(execFileSync("cargo", [
  "metadata", "--format-version", "1", "--manifest-path", "crates/feat-audio/Cargo.toml",
  "--locked", "--filter-platform", target,
], { cwd: root, encoding: "utf8" }));
const notices = ["feat music · WebAssembly renderer", fs.readFileSync(path.join(root, "LICENSE"), "utf8").trim()];
const mpl = [];
for (const { name, version, license, manifest_path } of packages) {
  if (name === "feat-audio") continue;
  const source = "https://crates.io/api/v1/crates/" + name + "/" + version + "/download";
  if (license === "MPL-2.0") {
    mpl.push(name + " " + version + " · " + source);
    continue;
  }
  if (!license.includes("MIT")) throw Error("Review the license of " + name);
  const files = ["LICENSE-MIT"];
  if (name === "encoding_rs") files.push("LICENSE-WHATWG");
  if (name === "unicode-ident") files.push("LICENSE-UNICODE");
  notices.push(name + " " + version, ...files.map(f => fs.readFileSync(path.join(path.dirname(manifest_path), f), "utf8").trim()));
}
if (mpl.length) notices.push("Unmodified source under the Mozilla Public License 2.0\nhttps://mozilla.org/MPL/2.0/\n" + mpl.join("\n"));
const notice = notices.join("\n\n").replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "") + "\n";
if (/<\/script/i.test(notice)) throw Error("Invalid embedded notice");
fs.writeFileSync(path.join(root, "site/assets/audio/renderer.txt"), notice);
fs.writeFileSync(path.join(root, "site/assets/audio/renderer.wasm"), bytes);
console.log("Built the browser renderer (" + bytes.length + " bytes)");
