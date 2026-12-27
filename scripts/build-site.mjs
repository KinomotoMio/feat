// Produce a single page that also works if opened from a file or mounted at
// a subpath. Keep real traces and runnable recipes in one place in the repo.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { validateTrace } from "../site/trace.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = filename => fs.readFileSync(path.join(root, filename), "utf8");
const clean = text => text.replaceAll("<", "\\u003c");
const uri = filename => {
  const mime = { webp: "image/webp", woff2: "font/woff2", mp4: "video/mp4", mp3: "audio/mpeg" }[filename.split(".").pop()];
  const bytes = fs.readFileSync(path.join(root, "site/assets", filename));
  return "data:" + mime + ";base64," + bytes.toString("base64");
};

export function render(trace) {
  const sessions = ["triage", "studio"].map(id => ({
    events: JSON.parse(read("examples/traces/" + id + ".json")),
    recipe: read("examples/" + id + ".mjs").trim(),
  }));
  if (trace) sessions.push({ name: trace.name, events: validateTrace(trace.events) });
  const tracks = {
    levels: JSON.parse(read("site/assets/audio/levels.json")),
    samples: JSON.parse(read("site/assets/audio/palette.json")),
    palette: uri("audio/palette.mp3"),
  };
  for (const side of ["a", "b"]) {
    for (const mode of ["tape", "orchestra"]) {
      const key = side + "-" + mode;
      tracks[key] = uri("audio/" + key + ".mp3");
    }
  }
  const styles = ["style", "stage"].map(name => read("site/" + name + ".css")).join("\n").replace(/url\(assets\/([\w./-]+)\)/g, (_, asset) => "url(" + uri(asset) + ")");
  const notices = ["bricolage-grotesque", "dm-sans", "ibm-plex-mono"]
    .map(font => read("site/assets/fonts/" + font + ".txt")).join("\n");
  return read("site/index.html")
    .replace(/src="assets\/([\w.-]+\.(?:webp|mp4))"/g, (_, image) => 'src="' + uri(image) + '"')
    .replace("<!-- styles -->", () => "<style>\n" + styles + "</style>")
    .replace("<!-- sessions -->", () => '<script type="application/json" id="sessions">' + clean(JSON.stringify({ sessions, hello: read("examples/hello.mjs").trim() })) + '</script>')
    .replace("<!-- audio -->", () => '<script type="application/json" id="score-audio">' + clean(JSON.stringify(tracks)) + '</script>')
    .replace("<!-- script -->", () => ["trace.mjs", "arrange.mjs", "score.js", "player.js", "app.js"]
      .map(name => "<script>\n" + read("site/" + name).replace(/^export /gm, "") + "\n</script>").join("\n"))
    .replace("<!-- notices -->", () => '<script type="text/plain" id="font-notices">\n' + notices + '\n</script>');
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? "")) {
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
