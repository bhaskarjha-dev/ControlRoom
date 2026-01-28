import { existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { extname, join, resolve } from "node:path";

const outDir = resolve(process.argv[2] ?? "out");
const port = Number.parseInt(process.argv[3] ?? "3105", 10);

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const srv = http.createServer((req, res) => {
  const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  let filePath = join(outDir, reqUrl.pathname === "/" ? "index.html" : reqUrl.pathname);
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    const htmlCandidate = `${filePath}.html`;
    const indexCandidate = join(filePath, "index.html");
    filePath = existsSync(htmlCandidate)
      ? htmlCandidate
      : existsSync(indexCandidate)
        ? indexCandidate
        : join(outDir, "index.html");
  } else if (!existsSync(filePath)) {
    const htmlCandidate = `${filePath}.html`;
    filePath = existsSync(htmlCandidate) ? htmlCandidate : join(outDir, "index.html");
  }

  const ext = extname(filePath);
  res.writeHead(200, {
    "Content-Type": mime[ext] ?? "application/octet-stream",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(readFileSync(filePath));
});

srv.listen(port, "127.0.0.1", () => {
  console.log(`Static replay server listening on http://127.0.0.1:${port}`);
});
