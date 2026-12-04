// Bifrost Mesh Map HTTP server: static UI + REST API + Asgaard MCP JSON-RPC 2.0 (/api/mcp).
// Zero external npm dependencies.

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { calculateLinkBudget } from "./lib/rf.mjs";
import { MeshStore } from "./lib/sources.mjs";
import { handleMcpRequest } from "./lib/mcp.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY_BYTES = 10 * 1024 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });

    req.on("error", reject);
  });
}

async function serveStatic(res, publicDir, pathname) {
  let reqPath = pathname === "/" ? "/index.html" : pathname;
  try {
    reqPath = decodeURIComponent(reqPath);
  } catch {
    res.writeHead(400);
    res.end("Bad Request");
    return;
  }

  const normalized = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = path.resolve(publicDir, "." + (normalized.startsWith("/") ? normalized : "/" + normalized));
  const resolvedRoot = path.resolve(publicDir);

  if (!filePath.startsWith(resolvedRoot)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Content-Length": content.length,
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
    });
    res.end(content);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  }
}

export function createAppServer({ store, publicDir = DEFAULT_PUBLIC_DIR } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const { pathname, searchParams } = url;
      const method = (req.method || "GET").toUpperCase();

      if (method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        });
        res.end();
        return;
      }

      // 1. Health
      if (method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, {
          status: "ok",
          app: "bifrost-mesh-map",
          version: "1.0.0",
          mcp: "/api/mcp",
        });
        return;
      }

      // 2. Nodes query
      if (method === "GET" && pathname === "/api/nodes") {
        const seedParam = searchParams.get("seed");
        const nodes = store.listNodes({
          seed: seedParam === null ? true : seedParam !== "false",
          protocol: searchParams.get("protocol") || "all",
          role: searchParams.get("role") || "",
          q: searchParams.get("q") || "",
          bbox: searchParams.get("bbox") || "",
        });
        sendJson(res, 200, {
          count: nodes.length,
          feeds: store.getFeedStatus(),
          nodes,
        });
        return;
      }

      // 3. Feeds status
      if (method === "GET" && pathname === "/api/feeds") {
        sendJson(res, 200, { feeds: store.getFeedStatus() });
        return;
      }

      // 4. Refresh feeds
      if (method === "POST" && pathname === "/api/feeds/refresh") {
        const body = await readJsonBody(req);
        const feeds = await store.refreshAllFeeds(body?.feeds);
        sendJson(res, 200, { feeds });
        return;
      }

      // 5. Add custom node
      if (method === "POST" && pathname === "/api/custom-nodes") {
        const body = await readJsonBody(req);
        const node = await store.addCustomNode(body);
        sendJson(res, 201, { node });
        return;
      }

      // 6. Delete custom node
      if (method === "DELETE" && pathname.startsWith("/api/custom-nodes/")) {
        const id = decodeURIComponent(pathname.slice("/api/custom-nodes/".length));
        const deleted = await store.deleteCustomNode(id);
        if (!deleted) {
          sendJson(res, 404, { error: "Custom node not found", id });
          return;
        }
        sendJson(res, 200, { deleted: true, id });
        return;
      }

      // 7. Import GeoJSON / MeshCore / Meshtastic / rnpath -t
      if (method === "POST" && pathname === "/api/import") {
        const body = await readJsonBody(req);
        const raw = body?.raw !== undefined ? body.raw : body;
        const result = await store.importRaw(raw, {
          baseLat: body?.baseLat,
          baseLon: body?.baseLon,
        });
        sendJson(res, 200, result);
        return;
      }

      // 8. A -> B LoRa Link Check
      if (method === "GET" && pathname === "/api/link-check") {
        const lat1 = Number(searchParams.get("lat1"));
        const lon1 = Number(searchParams.get("lon1"));
        const lat2 = Number(searchParams.get("lat2"));
        const lon2 = Number(searchParams.get("lon2"));

        if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) {
          sendJson(res, 400, {
            error: "lat1, lon1, lat2, and lon2 query parameters are required numbers",
          });
          return;
        }

        const budget = calculateLinkBudget({
          lat1,
          lon1,
          lat2,
          lon2,
          freqMhz: searchParams.has("freqMhz") ? Number(searchParams.get("freqMhz")) : 869.525,
          bwKhz: searchParams.has("bwKhz") ? Number(searchParams.get("bwKhz")) : 125,
          sf: searchParams.has("sf") ? Number(searchParams.get("sf")) : 9,
          txPowerDbm: searchParams.has("txPowerDbm") ? Number(searchParams.get("txPowerDbm")) : 17,
          h1Meters: searchParams.has("h1Meters") ? Number(searchParams.get("h1Meters")) : 15,
          h2Meters: searchParams.has("h2Meters") ? Number(searchParams.get("h2Meters")) : 15,
        });
        sendJson(res, 200, budget);
        return;
      }

      // 9. Local RNS CLI inspection
      if (method === "GET" && pathname === "/api/rns/local") {
        const localRns = await store.queryLocalRns();
        sendJson(res, 200, localRns);
        return;
      }

      // 10. Asgaard MCP JSON-RPC 2.0 endpoint
      if (method === "POST" && pathname === "/api/mcp") {
        const body = await readJsonBody(req);
        const rpcResponse = await handleMcpRequest(body, store);
        if (rpcResponse === null) {
          res.writeHead(204, { "Access-Control-Allow-Origin": "*" });
          res.end();
          return;
        }
        sendJson(res, 200, rpcResponse);
        return;
      }

      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: "API route not found", path: pathname });
        return;
      }

      if (method === "GET" || method === "HEAD") {
        await serveStatic(res, publicDir, pathname);
        return;
      }

      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
    } catch (err) {
      sendJson(res, 400, { error: err.message || "Bad Request" });
    }
  });
}

async function startMain() {
  const port = Number(process.env.PORT) || 3868;
  const host = process.env.HOST || "0.0.0.0";
  const store = new MeshStore({ dataDir: path.join(__dirname, "data") });
  await store.init();

  const server = createAppServer({ store, publicDir: DEFAULT_PUBLIC_DIR });
  server.listen(port, host, () => {
    console.log(`[bifrost-mesh-map] listening on http://${host}:${port} (MCP: /api/mcp)`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startMain().catch((err) => {
    console.error("[bifrost-mesh-map] fatal startup error:", err);
    process.exit(1);
  });
}
