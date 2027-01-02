// Produce a single page that also works if opened from a file or mounted at
// a subpath. Keep real traces and runnable recipes in one place in the repo.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { createHash } from "node:crypto";
import { validateTrace } from "../site/trace.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = filename => fs.readFileSync(path.join(root, filename), "utf8");
const clean = text => text.replaceAll("<", "\\u003c");
const uri = filename => {
  const mime = { webp: "image/webp", woff2: "font/woff2", mp4: "video/mp4", mp3: "audio/mpeg", wasm: "application/wasm" }[filename.split(".").pop()];
  const bytes = fs.readFileSync(path.join(root, "site/assets", filename));
  return "data:" + mime + ";base64," + bytes.toString("base64");
};

// Personal replays and the public demo deliberately have separate entry points.
// The public build never accepts a trace, a run directory or an input glob.
export function render(trace) {
  return assemble(trace, uri, false);
}

export function pages() {
  const files = new Map([[".nojekyll", ""], ["LICENSE", read("LICENSE")]]);
  function asset(filename) {
    if (!/^(?:audio\/|fonts\/)?[\w-]+\.(webp|mp4|mp3|woff2|wasm)$/.test(filename)) throw new Error("Unexpected asset: " + filename);
    const bytes = fs.readFileSync(path.join(root, "site/assets", filename));
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    const name = "assets/" + filename.replace(/\.([^.]+)$/, "." + hash + ".$1");
    files.set(name, bytes);
    return name;
  }
  files.set("index.html", assemble(null, asset, true));
  return files;
}

function assemble(trace, asset, pagesBuild) {
  const sessions = ["triage", "studio"].map(id => ({
    events: JSON.parse(read("examples/traces/" + id + ".json")),
    recipe: read("examples/" + id + ".mjs").trim(),
  }));
  if (trace) sessions.push({ name: trace.name, events: validateTrace(trace.events) });
  const tracks = {
    levels: JSON.parse(read("site/assets/audio/levels.json")),
    samples: JSON.parse(read("site/assets/audio/palette.json")),
    palette: asset("audio/palette.mp3"),
    renderer: asset("audio/renderer.wasm"),
    bebopScore: JSON.parse(read("site/assets/audio/bebop.json")),
    bebop: asset("audio/bebop.mp3"),
  };
  for (const side of ["a", "b"]) {
    for (const mode of ["tape", "orchestra"]) {
      const key = side + "-" + mode;
      tracks[key] = asset("audio/" + key + ".mp3");
    }
  }
  const styles = ["style", "stage", "bebop", "review", "menu", "motion"].map(name => read("site/" + name + ".css")).join("\n").replace(/url\(assets\/([\w./-]+)\)/g, (_, filename) => "url(" + asset(filename) + ")");
  const notices = ["bricolage-grotesque", "dm-sans", "ibm-plex-mono"]
    .map(font => read("site/assets/fonts/" + font + ".txt")).join("\n");
  const mark = read("assets/feat.svg").trim();
  const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22"><rect width="22" height="22" rx="4" fill="#ff5427"/><g transform="translate(2 2)">${mark}</g></svg>`;
  return read("site/index.html")
    .replace("<!-- favicon -->", () => `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(favicon)}">`)
    .replace("<!-- menu icon -->", () => mark.replace("<svg ", '<svg aria-hidden="true" '))
    .replace(/src="assets\/([\w.-]+\.(?:webp|mp4))"/g, (_, image) => 'src="' + asset(image) + '"')
    .replace("<!-- metadata -->", () => pagesBuild ? `<link rel="canonical" href="https://kinomotomio.github.io/feat/">
  <meta property="og:title" content="feat. — Let coding agents improvise">
  <meta property="og:description" content="Who gets to ask whom? Change the rules, hear the difference, and see the Code Mode script behind it.">
  <meta property="og:type" content="website">
  <meta property="og:url" content="https://kinomotomio.github.io/feat/">
  <meta property="og:image" content="https://kinomotomio.github.io/feat/${asset("bebop.webp")}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="preload" as="font" type="font/woff2" crossorigin href="${asset("fonts/display.woff2")}">` : "")
    .replace("<!-- styles -->", () => "<style>\n" + styles + "</style>")
    .replace("<!-- sessions -->", () => '<script type="application/json" id="sessions">' + clean(JSON.stringify({ sessions, pages: pagesBuild, hello: read("examples/hello.mjs").trim() })) + '</script>')
    .replace("<!-- audio -->", () => '<script type="application/json" id="score-audio">' + clean(JSON.stringify(tracks)) + '</script>')
    .replace("<!-- script -->", () => ["trace.mjs", "arrange.mjs", "renderer.mjs", "score.js", "player.js", "bebop.mjs", "ensemble.mjs", "trio.js", "jam.js", "review.mjs", "stories.js", "review.js", "../lib/music/player.mjs", "device.js", "review-timeline.mjs", "menu.js", "snap.mjs", "app.js"]
      .map(name => "<script>\n" + read("site/" + name).replace(/^export /gm, "") + "\n</script>").join("\n"))
    .replace("<!-- notices -->", () => '<script type="text/plain" id="font-notices">\n' + notices + '\n</script>\n'
      + '<script type="text/plain" id="music-notices">\n' + read("site/assets/audio/renderer.txt") + '</script>');
}

function buildPages() {
  const directory = path.join(root, "dist/pages");
  const files = pages();
  fs.rmSync(directory, { recursive: true, force: true });
  for (const [name, bytes] of files) {
    const output = path.join(directory, name);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, bytes);
  }
  console.log("Built", directory, "(" + files.size + " files)");
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? "")) {
  if (process.argv.includes("--pages")) {
    buildPages();
  } else {
    buildOffline();
  }
}

function buildOffline() {
  fs.mkdirSync(path.join(root, "dist"), { recursive: true });
  const file = path.join(root, "dist/index.html");
  fs.writeFileSync(file, render());
  console.log("Built", file);
  if (process.argv.includes("--serve")) {
    const server = http.createServer((request, response) => {
      if (!/^\/(index\.html)?(\?|$)/.test(request.url)) {
        response.writeHead(404).end();
        return;
      }
      try {
        const html = render();
        response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(html);
      } catch (error) { response.writeHead(500).end(error.message); }
    });
    server.listen(Number(process.env.PORT ?? 4173), "127.0.0.1", () => {
      console.log("http://127.0.0.1:" + server.address().port);
    });
  }
}
