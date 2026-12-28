// Optional macOS client of the same CLI shipped on other platforms.
// A local build records the exact Node executable and checkout so it also
// works from Finder, where a shell's PATH and nvm are usually missing.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  console.log("The optional menu app builds on macOS only.");
  process.exit(0);
}
const root = fileURLToPath(new URL("../", import.meta.url));
const run = (name, args, options) => execFileSync(name, args, { cwd: root, stdio: "inherit", ...options });
const arch = process.arch === "arm64" ? "arm64" : "x86_64";
const app = path.join(root, "dist", "feat.app");
const contents = path.join(app, "Contents");
const binary = path.join(contents, "MacOS", "feat-menu");
const sources = ["MenuApp", "MusicClient", "Panel", "Sleeve"].map(name => "apps/menubar/" + name + ".swift");

run("npm", ["run", "build:audio"]);
fs.mkdirSync(path.dirname(binary), { recursive: true });
run("xcrun", ["swiftc", "-O", "-swift-version", "6", "-target", arch + "-apple-macosx13.0", ...sources, "-o", binary]);
const resources = path.join(contents, "Resources");
fs.mkdirSync(resources, { recursive: true });
fs.copyFileSync(path.join(root, "assets/feat.svg"), path.join(resources, "feat.svg"));
const plist = {
  CFBundleExecutable: "feat-menu",
  CFBundleIdentifier: "io.github.kinomotomio.feat.menu",
  CFBundleName: "feat",
  CFBundlePackageType: "APPL",
  CFBundleShortVersionString: "0.1.0",
  CFBundleVersion: "1",
  CFBundleDevelopmentRegion: "en",
  CFBundleLocalizations: ["en", "zh-Hans", "zh-Hant"],
  LSMinimumSystemVersion: "13.0",
  LSUIElement: true,
  NSHighResolutionCapable: true,
  FeatNode: process.execPath,
  FeatCLI: path.join(root, "bin", "feat.mjs"),
};
run("plutil", ["-convert", "xml1", "-o", path.join(contents, "Info.plist"), "-"], {
  input: JSON.stringify(plist), stdio: ["pipe", "inherit", "inherit"],
});
run("codesign", ["--force", "--sign", "-", app]);
console.log("Built " + app);
if (process.argv.includes("--open")) run("open", [app]);
