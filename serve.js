"use strict";
// Local-only static server for trying the browser UI without extra dependencies.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const root = __dirname;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png",
  ".ico": "image/x-icon", ".woff": "font/woff", ".svg": "image/svg+xml", ".eot": "application/vnd.ms-fontobject" };
const server = http.createServer((request, response) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname); }
  catch (_) { response.writeHead(400).end("Bad request"); return; }
  if (pathname === "/") pathname = "/index.html";
  if (request.method !== "GET" || !(/^\/(index\.html|favicon\.ico|(?:js|style|meta)\/[a-zA-Z0-9_./-]+|models\/current-model\.json)$/.test(pathname)) || pathname.split("/").includes("..")) {
    response.writeHead(404).end("Not found"); return;
  }
  const filename = path.join(root, pathname.slice(1));
  fs.readFile(filename, (error, data) => {
    if (error) { response.writeHead(404).end("Not found"); return; }
    response.writeHead(200, { "Content-Type": types[path.extname(filename)] || "application/octet-stream" });
    response.end(data);
  });
});
server.listen(8000, "127.0.0.1", () => console.log("Open http://localhost:8000/ (Ctrl+C to stop)"));
