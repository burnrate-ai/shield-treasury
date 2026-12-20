// npm run web: rebuild the members' page from out/run (or examples/run) on every request and serve it on localhost.
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, normalize } from "node:path";
import { buildApp as build } from "./build-app.js";

const PORT = Number(process.env.PORT ?? 8787);
createServer((req, res) => {
  try {
    build(process.argv[2]);
    const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const rel = normalize(url === "/" ? "index.html" : url.slice(1));
    if (rel.includes("..")) throw new Error("bad path");
    const p = join("web/dist", rel);
    if (!existsSync(p)) {
      res.writeHead(404).end("not found");
      return;
    }
    const type = p.endsWith(".html") ? "text/html; charset=utf-8" : p.endsWith(".pdf") ? "application/pdf" : p.endsWith(".csv") ? "text/csv" : "application/octet-stream";
    res.writeHead(200, { "content-type": type }).end(readFileSync(p));
  } catch (e) {
    res.writeHead(500).end(String((e as Error).message));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Shield Treasury members' page: http://127.0.0.1:${PORT}`));
