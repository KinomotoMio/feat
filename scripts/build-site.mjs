// Produce a single page that also works if opened from a file or mounted at
// a subpath. Keep real traces and runnable recipes in one place in the repo.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = filename => fs.readFileSync(path.join(root, filename), "utf8");
const clean = text => text.replaceAll("<", "\\u003c");
const uri = filename => {
  const mime = filename.endsWith(".webp") ? "image/webp" : "font/woff2";
  const bytes = fs.readFileSync(path.join(root, "site/assets", filename));
  return "data:" + mime + ";base64," + bytes.toString("base64");
};

export function render() {
  const sessions = ["triage", "studio"].map(id => ({
    events: JSON.parse(read("examples/traces/" + id + ".json")),
    recipe: read("examples/" + id + ".mjs").trim(),
  }));
  const styles = read("site/style.css").replace(/url\(assets\/([\w./-]+)\)/g, (_, asset) => "url(" + uri(asset) + ")");
  const notices = ["bricolage-grotesque", "dm-sans", "ibm-plex-mono"]
    .map(font => read("site/assets/fonts/" + font + ".txt")).join("\n");
  return read("site/index.html")
    .replace(/src="assets\/(tape-[AB]\.webp)"/g, (_, image) => 'src="' + uri(image) + '"')
    .replace("<!-- styles -->", () => "<style>\n" + styles + "</style>")
    .replace("<!-- sessions -->", () => '<script type="application/json" id="sessions">' + clean(JSON.stringify({ sessions, hello: read("examples/hello.mjs").trim() })) + '</script>')
    .replace("<!-- script -->", () => "<script>\n" + read("site/app.js") + "\n</script>")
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
