import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "..", "dist");
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "0.0.0.0";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

let latestStageState = null;
const stageClients = new Set();
const commandClients = new Set();

function broadcast(clients, payload) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    try {
      res.write(data);
    } catch {
      clients.delete(res);
    }
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 25 * 1024 * 1024) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function setupSse(req, res, clients, initialPayload) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  clients.add(res);
  if (initialPayload) {
    res.write(`data: ${JSON.stringify(initialPayload)}\n\n`);
  }
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 20000);
  req.on("close", () => {
    clearInterval(heartbeat);
    clients.delete(res);
  });
}

function getLanAddresses() {
  const out = [];
  for (const iface of Object.values(os.networkInterfaces())) {
    for (const addr of iface ?? []) {
      if (addr.family === "IPv4" && !addr.internal) out.push(addr.address);
    }
  }
  return out;
}

function isAllowedLanHost(hostname) {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]") return true;
  const parts = h.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  // LAN-only MJPEG CORS proxy so DroidCam Wi-Fi streams draw onto Canvas2D & record cleanly
  if (pathname === "/api/droidcam-proxy" && req.method === "GET") {
    const rawTarget = url.searchParams.get("url") || "";
    let target;
    try {
      target = new URL(rawTarget);
    } catch {
      res.writeHead(400).end("Invalid target URL");
      return;
    }
    if (target.protocol !== "http:" || !isAllowedLanHost(target.hostname)) {
      res.writeHead(403).end("Only private LAN HTTP streams are allowed");
      return;
    }
    const upstreamReq = http.request(
      target,
      { method: "GET", headers: { Accept: "multipart/x-mixed-replace,image/*,*/*" } },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 200, {
          "Content-Type": upstreamRes.headers["content-type"] || "multipart/x-mixed-replace; boundary=frame",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        upstreamRes.pipe(res);
      },
    );
    upstreamReq.on("error", () => {
      if (!res.headersSent) res.writeHead(502).end("DroidCam stream unreachable");
      else res.end();
    });
    req.on("close", () => upstreamReq.destroy());
    upstreamReq.end();
    return;
  }

  if (pathname === "/api/stage/stream" && req.method === "GET") {
    setupSse(req, res, stageClients, latestStageState);
    return;
  }
  if (pathname === "/api/command/stream" && req.method === "GET") {
    setupSse(req, res, commandClients, null);
    return;
  }
  if (pathname === "/api/stage" && req.method === "POST") {
    try {
      latestStageState = await readJsonBody(req);
      broadcast(stageClients, latestStageState);
      res.writeHead(204).end();
    } catch {
      res.writeHead(400).end("Invalid JSON");
    }
    return;
  }
  if (pathname === "/api/stage" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(latestStageState));
    return;
  }
  if (pathname === "/api/command" && req.method === "POST") {
    try {
      const cmd = await readJsonBody(req);
      broadcast(commandClients, cmd);
      res.writeHead(204).end();
    } catch {
      res.writeHead(400).end("Invalid JSON");
    }
    return;
  }
  if (pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, stageClients: stageClients.size, commandClients: commandClients.size }));
    return;
  }

  // Static SPA serving from dist/
  if (!fs.existsSync(DIST_DIR)) {
    res.writeHead(503, { "Content-Type": "text/plain" });
    res.end("dist/ not found. Run `npm run build` first.");
    return;
  }

  let filePath = path.join(DIST_DIR, decodeURIComponent(pathname === "/" ? "/index.html" : pathname));
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, "index.html");
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`\nStageDesk Web Studio running at:`);
  console.log(`  Local:    http://127.0.0.1:${PORT}/`);
  for (const ip of getLanAddresses()) {
    console.log(`  Network:  http://${ip}:${PORT}/`);
  }
  console.log(`\nDedicated Output URLs:`);
  console.log(`  Audience: http://127.0.0.1:${PORT}/?stage=audience`);
  console.log(`  Monitor:  http://127.0.0.1:${PORT}/?stage=monitor`);
  console.log(`  OBS:      http://127.0.0.1:${PORT}/?stage=obs`);
  console.log(`  Remote:   http://127.0.0.1:${PORT}/?stage=remote\n`);
});

