/* Local web server for the exam app: http://localhost:8080
   Sign-in only works from an allowed web address, never from file://.
   Usage: node tools/serve.js [port]   (or double-click start-app.cmd) */
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const port = Number(process.argv[2]) || 8080;
const host = "127.0.0.1";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/* Never serve hidden files, server code, docs, tests or project settings. */
const BLOCKED_TOP = new Set(["supabase", "tools", "tests", "docs", "node_modules"]);

function blocked(relative) {
  const parts = relative.split(path.sep).filter(Boolean);
  if (parts.some((part) => part.startsWith("."))) return true;
  if (parts.length && BLOCKED_TOP.has(parts[0].toLowerCase())) return true;
  return /\.(iml|md|ts|sql|toml|env)$/i.test(relative);
}

function send(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, `http://${host}`).pathname);
  } catch (e) {
    return send(res, 400, "Bad request");
  }

  let file = path.resolve(root, "." + pathname);
  const relative = path.relative(root, file);
  if (relative.startsWith("..") || path.isAbsolute(relative) || blocked(relative)) {
    return send(res, 404, "Not found");
  }

  fs.stat(file, (err, stat) => {
    if (!err && stat.isDirectory()) {
      if (!pathname.endsWith("/")) {
        res.writeHead(301, { Location: encodeURI(pathname + "/") });
        return res.end();
      }
      file = path.join(file, "index.html");
    }
    fs.stat(file, (err2, stat2) => {
      if (err2 || !stat2.isFile()) return send(res, 404, "Not found");
      res.writeHead(200, {
        "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Content-Length": stat2.size,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file).pipe(res);
    });
  });
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`Port ${port} is already in use. If the app is already running, open http://localhost:${port}/`);
  } else {
    console.error(err.message);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`ICCT Exam app running at http://localhost:${port}/`);
  console.log("Keep this window open while using the app. Press Ctrl+C to stop.");
});
