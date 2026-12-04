// MeshStore, concurrent public feed adapters (with gzip + cooldown), normalizers, and local RNS CLI ingestion.
// Zero external npm dependencies (uses built-in node:http, node:https, node:zlib, node:fs/promises, node:child_process).

import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const VALID_PROTOCOLS = new Set(["rns", "meshcore", "meshtastic"]);
const VALID_ROLES = new Set([
  "gateway",
  "backbone",
  "repeater",
  "router",
  "room_server",
  "sensor",
  "client",
]);
const INFRA_PRIORITY_ROLES = new Set([
  "gateway",
  "backbone",
  "repeater",
  "router",
  "room_server",
]);
const VALID_ARCHITECTURES = new Set([
  "pure-rns",
  "dual-radio-gateway",
  "rns-over-meshcore",
  "standalone",
]);
const VALID_STATUSES = new Set(["online", "degraded", "offline"]);

const RNPATH_LINE_REGEX =
  /<([0-9a-fA-F]{16,32})>\s+is\s+(\d+)\s+hops?\s+away\s+via\s+<([0-9a-fA-F]{16,32})>\s+on\s+(.+)/;

export function makeShortName(name, fallback = "NODE") {
  const clean = String(name || fallback)
    .replace(/[^a-zA-Z0-9-]/g, "")
    .toUpperCase();
  if (clean.length >= 4) return clean.slice(0, 5);
  return (clean || fallback).padEnd(4, "0").slice(0, 6);
}

export function isValidCoordinate(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return false;
  if (Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6) return false;
  return true;
}

export function normalizeCoordPair(rawLat, rawLon) {
  let lat = Number(rawLat);
  let lon = Number(rawLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    lat /= 1e7;
    lon /= 1e7;
  }
  if (!isValidCoordinate(lat, lon)) return null;
  return { lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) };
}

function parseNumericUnit(val) {
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    const m = val.trim().match(/^(-?\d+(?:\.\d+)?)\s*(ghz|mhz|khz|hz)?/i);
    if (!m) return NaN;
    const num = Number(m[1]);
    const unit = (m[2] || "").toLowerCase();
    if (unit === "ghz") return num * 1e9;
    if (unit === "mhz") return num * 1e6;
    if (unit === "khz") return num * 1e3;
    return num;
  }
  return NaN;
}

function normalizeFreqMhz(val, fallback = 0) {
  const n = parseNumericUnit(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  if (n > 1e5) return Number((n / 1e6).toFixed(4));
  return Number(n.toFixed(4));
}

function normalizeBwKhz(val, fallback = 0) {
  const n = parseNumericUnit(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  if (n > 1000) return Number((n / 1000).toFixed(2));
  return Number(n.toFixed(2));
}

function normalizeCodingRate(val, fallback = "4/5") {
  if (val === undefined || val === null || val === "") return fallback;
  if (typeof val === "number" && Number.isFinite(val)) {
    return val >= 5 && val <= 8 ? `4/${val}` : fallback;
  }
  const str = String(val).trim();
  if (/^[5-8]$/.test(str)) return `4/${str}`;
  return str;
}

function prefixFor(protocol, source) {
  if (source === "custom") return "custom-";
  if (protocol === "rns") return "rns-";
  if (protocol === "meshcore") return "mc-";
  if (protocol === "meshtastic") return "mt-";
  return "bifrost-";
}

function ensurePrefixedId(rawId, protocol, source) {
  const str = String(rawId || "")
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, "-")
    .slice(0, 64);
  if (/^(rns-|mc-|mt-|bifrost-|custom-)/.test(str) && str.length > 5) {
    return str;
  }
  const base = str || crypto.randomBytes(4).toString("hex");
  return `${prefixFor(protocol, source)}${base}`;
}

export function normalizeNode(raw, defaults = {}) {
  const coords = normalizeCoordPair(
    raw?.lat ?? raw?.latitude ?? defaults.lat,
    raw?.lon ?? raw?.lng ?? raw?.longitude ?? defaults.lon
  );
  if (!coords) return null;

  const protocolRaw = String(raw?.protocol || defaults.protocol || "rns").toLowerCase();
  const protocol = VALID_PROTOCOLS.has(protocolRaw) ? protocolRaw : "rns";

  const roleRaw = String(raw?.role || defaults.role || "client").toLowerCase();
  const role = VALID_ROLES.has(roleRaw) ? roleRaw : "client";

  const archRaw = String(
    raw?.architecture || defaults.architecture || (protocol === "rns" ? "pure-rns" : "standalone")
  ).toLowerCase();
  const architecture = VALID_ARCHITECTURES.has(archRaw) ? archRaw : "standalone";

  const statusRaw = String(raw?.status || defaults.status || "online").toLowerCase();
  const status = VALID_STATUSES.has(statusRaw) ? statusRaw : "online";

  const source = String(raw?.source || defaults.source || "custom");
  const name = String(raw?.name || defaults.name || "Unnamed Node")
    .trim()
    .slice(0, 80);

  const shortName = String(raw?.shortName || defaults.shortName || makeShortName(name))
    .trim()
    .slice(0, 6);

  const freqMhz = normalizeFreqMhz(
    raw?.freqMhz ?? raw?.frequency ?? defaults.freqMhz,
    defaults.freqMhz ?? 0
  );
  const bwKhz = normalizeBwKhz(
    raw?.bwKhz ?? raw?.bandwidth ?? defaults.bwKhz,
    defaults.bwKhz ?? 0
  );
  const sf = Number.isFinite(Number(raw?.sf))
    ? Number(raw.sf)
    : Number(defaults.sf ?? (freqMhz > 0 ? 9 : 0));
  const cr = normalizeCodingRate(
    raw?.cr ?? defaults.cr,
    freqMhz > 0 ? "4/5" : "TCP/4242"
  );
  const txPowerDbm = Number.isFinite(Number(raw?.txPowerDbm))
    ? Number(raw.txPowerDbm)
    : Number(defaults.txPowerDbm ?? (freqMhz > 0 ? 17 : 0));

  const defaultSync =
    freqMhz === 0 ? "TCP" : protocol === "meshtastic" ? "0x2B" : "0x12";
  const syncWord = String(raw?.syncWord || defaults.syncWord || defaultSync);

  const id = ensurePrefixedId(raw?.id ?? defaults.id, protocol, source);
  const lastSeen =
    raw?.lastSeen || defaults.lastSeen || new Date().toISOString();

  return {
    id,
    name,
    shortName,
    protocol,
    role,
    architecture,
    status,
    source,
    lat: coords.lat,
    lon: coords.lon,
    altitudeM: Number.isFinite(Number(raw?.altitudeM ?? raw?.altitude))
      ? Number(raw.altitudeM ?? raw.altitude)
      : Number(defaults.altitudeM ?? 15),
    freqMhz,
    bwKhz,
    sf,
    cr,
    txPowerDbm,
    syncWord,
    hardware: String(raw?.hardware || defaults.hardware || "Unknown Hardware").slice(0, 120),
    hops: Number.isFinite(Number(raw?.hops)) ? Number(raw.hops) : Number(defaults.hops ?? 0),
    address: String(raw?.address || defaults.address || "").slice(0, 128),
    lastSeen: String(lastSeen),
    notes: String(raw?.notes || defaults.notes || "").slice(0, 600),
    linksTo: Array.isArray(raw?.linksTo)
      ? raw.linksTo.map((x) => String(x)).filter(Boolean)
      : [],
  };
}

export function normalizeRmapPayload(payload, source = "rmap") {
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.nodes)
      ? payload.nodes
      : payload && typeof payload === "object"
        ? Object.entries(payload).map(([k, v]) => ({ id: k, ...(v && typeof v === "object" ? v : {}) }))
        : [];

  const nodes = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const typeHint = String(
      item.node_type || item.iface_type || item.type || item.interface || item.interface_type || item.mode || ""
    ).toLowerCase();
    const freqMhz = normalizeFreqMhz(item.freqMhz ?? item.frequency ?? item.freq, 0);
    const isRf = typeHint.includes("rnode") || typeHint.includes("lora") || freqMhz > 0;
    const role = isRf ? "repeater" : "backbone";
    const bwKhz = normalizeBwKhz(item.bwKhz ?? item.bandwidth ?? item.bw, isRf ? 125 : 0);

    const hwParts = [
      item.iface_type || item.interface_type || item.node_type,
      item.transport_software && item.transport_version
        ? `${item.transport_software} ${item.transport_version}`
        : "",
    ].filter(Boolean);

    const node = normalizeNode(
      {
        id: item.id || item.hash || item.destination_hash || item.display_name || item.name,
        name: item.display_name || item.name || item.hash || "RNS Node",
        shortName: item.shortName || item.short_name,
        protocol: "rns",
        role,
        architecture: "pure-rns",
        status: item.online === false ? "offline" : item.status || "online",
        source,
        lat: item.lat ?? item.latitude ?? item.location?.lat,
        lon: item.lon ?? item.lng ?? item.longitude ?? item.location?.lon ?? item.location?.lng,
        altitudeM: item.altitudeM ?? item.altitude ?? item.alt ?? 20,
        freqMhz,
        bwKhz,
        sf: item.sf ?? item.spreading_factor ?? (freqMhz > 0 ? 9 : 0),
        cr: normalizeCodingRate(
          item.cr ?? item.coding_rate,
          freqMhz > 0 ? "4/5" : `TCP/${item.port || 4242}`
        ),
        txPowerDbm: item.txPowerDbm ?? item.tx_power ?? item.txpower ?? (freqMhz > 0 ? 17 : 0),
        syncWord: freqMhz > 0 ? "0x12" : "TCP",
        hardware: item.hardware || hwParts.join(" · ") || (isRf ? "RNode LoRa" : "RNS Backbone"),
        hops: item.hops ?? 1,
        address:
          item.address ||
          (item.host ? `${item.host}:${item.port || 4242}` : "") ||
          item.destination_hash ||
          item.hash ||
          "",
        lastSeen: item.lastSeen || item.last_seen || item.updated_at,
        notes:
          item.notes ||
          item.description ||
          `Public Reticulum node via rmap.world (${item.node_type || item.iface_type || "RNS"}).`,
        linksTo: Array.isArray(item.linksTo) ? item.linksTo : [],
      },
      { protocol: "rns", source }
    );
    if (node) nodes.push(node);
  }
  return nodes;
}

export function normalizeMeshCorePayload(payload, source = "meshcore") {
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.nodes)
      ? payload.nodes
      : Array.isArray(payload?.data)
        ? payload.data
        : payload && typeof payload === "object"
          ? Object.entries(payload).map(([k, v]) => ({ id: k, ...(v && typeof v === "object" ? v : {}) }))
          : [];

  const nodes = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const typeNum = Number(item.type ?? item.node_type ?? 1);
    let role = "client";
    if (typeNum === 2 || String(item.role || "").toLowerCase() === "repeater") role = "repeater";
    else if (typeNum === 3 || String(item.role || "").toLowerCase() === "room_server") role = "room_server";
    else if (typeNum === 4 || String(item.role || "").toLowerCase() === "sensor") role = "sensor";

    const params = item.params || {};
    const freqMhz = normalizeFreqMhz(
      params.freq ?? item.freq ?? item.freqMhz ?? item.frequency,
      869.525
    );
    const bwKhz = normalizeBwKhz(params.bw ?? item.bw ?? item.bwKhz ?? item.bandwidth, 62.5);
    const sf = Number(params.sf ?? item.sf ?? 10);
    const cr = normalizeCodingRate(params.cr ?? item.cr, "4/5");
    const pubkey = item.public_key || item.pubkey || item.key || item.address || "";

    const node = normalizeNode(
      {
        id: item.id || pubkey || item.adv_name || item.name,
        name: item.adv_name || item.name || (pubkey ? `MC-${String(pubkey).slice(0, 6)}` : "MeshCore Node"),
        shortName: item.shortName || item.short_name,
        protocol: "meshcore",
        role,
        architecture: "standalone",
        status: item.status || "online",
        source,
        lat: item.adv_lat ?? item.lat ?? item.latitude,
        lon: item.adv_lon ?? item.lon ?? item.lng ?? item.longitude,
        altitudeM: item.altitudeM ?? item.altitude ?? item.elev ?? 25,
        freqMhz,
        bwKhz,
        sf,
        cr,
        txPowerDbm: item.txPowerDbm ?? params.tx_power ?? 20,
        syncWord: "0x12",
        hardware: item.hardware || item.model || "MeshCore Radio",
        hops: item.hops ?? 1,
        address: pubkey ? `mc:${String(pubkey).slice(0, 24)}` : "",
        lastSeen: item.last_advert || item.lastSeen || item.updated_at,
        notes: item.notes || "Ingested from MeshCore network.",
      },
      { protocol: "meshcore", source }
    );
    if (node) nodes.push(node);
  }
  return nodes;
}

function mapMeshtasticRole(rawRole) {
  const r = String(rawRole || "").toUpperCase();
  if (r.includes("REPEATER")) return "repeater";
  if (r.includes("ROUTER")) return "router";
  if (r.includes("SENSOR") || r.includes("TRACKER")) return "sensor";
  return "client";
}

export function normalizeMeshtasticPayload(payload, source = "meshtastic_liam") {
  let list = [];
  if (Array.isArray(payload)) {
    list = payload;
  } else if (Array.isArray(payload?.nodes)) {
    list = payload.nodes;
  } else if (payload && typeof payload === "object") {
    list = Object.entries(payload).map(([key, val]) => ({
      _mapKey: key,
      ...(val && typeof val === "object" ? val : {}),
    }));
  }

  const nodes = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const pos = item.position || {};
    const rawLat =
      item.latitude ??
      item.lat ??
      pos.latitude ??
      pos.latitudeI ??
      pos.latitude_i;
    const rawLon =
      item.longitude ??
      item.lon ??
      item.lng ??
      pos.longitude ??
      pos.longitudeI ??
      pos.longitude_i;

    const hexId =
      item.node_id_hex ||
      item.id ||
      item._mapKey ||
      (item.node_id ? `!${Number(item.node_id).toString(16)}` : "");

    const longName =
      item.long_name ||
      item.longName ||
      item.user?.longName ||
      item.name ||
      hexId ||
      "Meshtastic Node";
    const shortName =
      item.short_name ||
      item.shortName ||
      item.user?.shortName ||
      makeShortName(longName);

    const role = mapMeshtasticRole(
      item.role_name || item.role || item.user?.role
    );
    const freqMhz = normalizeFreqMhz(
      item.freqMhz ?? item.frequency ?? item.lora_freq,
      869.525
    );

    const node = normalizeNode(
      {
        id: hexId || longName,
        name: longName,
        shortName,
        protocol: "meshtastic",
        role,
        architecture: "standalone",
        status: item.status || "online",
        source,
        lat: rawLat,
        lon: rawLon,
        altitudeM: item.altitude ?? pos.altitude ?? item.altitudeM ?? 20,
        freqMhz,
        bwKhz: normalizeBwKhz(item.bwKhz ?? item.bandwidth, 250),
        sf: Number(item.sf ?? 11),
        cr: normalizeCodingRate(item.cr, "4/5"),
        txPowerDbm: Number(item.txPowerDbm ?? 20),
        syncWord: "0x2B",
        hardware:
          item.hardware_model_name ||
          item.hwModel ||
          item.user?.hwModel ||
          item.hardware ||
          "Meshtastic Device",
        hops: Number(item.hops ?? item.hopsAway ?? 1),
        address: String(hexId || ""),
        lastSeen:
          item.updated_at ||
          item.lastHeard ||
          item.lastSeen ||
          new Date().toISOString(),
        notes: item.notes || `Ingested from ${source}.`,
      },
      { protocol: "meshtastic", source }
    );
    if (node) nodes.push(node);
  }
  return nodes;
}

export function parseGeoJson(geojson, source = "import") {
  const features =
    geojson?.type === "FeatureCollection" && Array.isArray(geojson.features)
      ? geojson.features
      : geojson?.type === "Feature"
        ? [geojson]
        : [];

  const nodes = [];
  for (const feat of features) {
    if (!feat?.geometry || feat.geometry.type !== "Point") continue;
    const [lon, lat, alt] = feat.geometry.coordinates || [];
    const props = feat.properties || {};
    const node = normalizeNode(
      {
        ...props,
        id: props.id || feat.id,
        lat,
        lon,
        altitudeM: props.altitudeM ?? alt ?? 20,
        source,
      },
      { protocol: props.protocol || "rns", source }
    );
    if (node) nodes.push(node);
  }
  return nodes;
}

export function parseRnpathOutput(rawText, options = {}) {
  const baseLat = Number.isFinite(Number(options.baseLat))
    ? Number(options.baseLat)
    : 55.4712;
  const baseLon = Number.isFinite(Number(options.baseLon))
    ? Number(options.baseLon)
    : 13.0195;

  const lines = String(rawText || "").split(/\r?\n/);
  const nodes = [];

  for (const line of lines) {
    const match = line.match(RNPATH_LINE_REGEX);
    if (!match) continue;
    const [, destHash, hopsStr, viaHash, ifaceRaw] = match;
    const hops = Number(hopsStr) || 0;
    const iface = ifaceRaw.trim();

    const seedVal = parseInt(destHash.slice(0, 6), 16) || nodes.length + 1;
    const angle = ((seedVal % 360) * Math.PI) / 180;
    const radiusDeg = 0.015 + Math.min(hops, 8) * 0.02 + ((seedVal % 100) / 100) * 0.01;
    const lat = baseLat + Math.cos(angle) * radiusDeg;
    const lon = baseLon + Math.sin(angle) * radiusDeg;

    const isRnode = /rnode|lora/i.test(iface);
    const node = normalizeNode(
      {
        id: `rns-path-${destHash.slice(0, 12).toLowerCase()}`,
        name: `RNS ${destHash.slice(0, 10)} (${hops}h)`,
        shortName: destHash.slice(0, 5).toUpperCase(),
        protocol: "rns",
        role: isRnode ? "repeater" : "backbone",
        architecture: "pure-rns",
        status: "online",
        source: "rnpath",
        lat,
        lon,
        altitudeM: 25,
        freqMhz: isRnode ? 869.525 : 0,
        bwKhz: isRnode ? 125 : 0,
        sf: isRnode ? 9 : 0,
        cr: isRnode ? "4/5" : "TCP/4242",
        txPowerDbm: isRnode ? 17 : 0,
        syncWord: isRnode ? "0x12" : "TCP",
        hardware: iface,
        hops,
        address: destHash.toLowerCase(),
        notes: `Imported from rnpath -t: ${hops} hop(s) via <${viaHash}> on ${iface}.`,
      },
      { protocol: "rns", source: "rnpath" }
    );
    if (node) nodes.push(node);
  }
  return nodes;
}

export function parseImportedData(raw, options = {}) {
  const text = typeof raw === "string" ? raw.trim() : JSON.stringify(raw ?? "");
  if (!text) return { format: "empty", nodes: [] };

  if (text.startsWith("{") || text.startsWith("[")) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Fall through to rnpath text parsing
    }

    if (parsed !== undefined) {
      if (parsed?.type === "FeatureCollection" || parsed?.type === "Feature") {
        return { format: "geojson", nodes: parseGeoJson(parsed, "import") };
      }

      const sample = Array.isArray(parsed)
        ? parsed[0]
        : Array.isArray(parsed?.nodes)
          ? parsed.nodes[0]
          : parsed && typeof parsed === "object"
            ? Object.values(parsed)[0]
            : null;

      if (sample && typeof sample === "object") {
        if ("adv_lat" in sample || "adv_lon" in sample || "adv_name" in sample || "public_key" in sample) {
          return { format: "meshcore", nodes: normalizeMeshCorePayload(parsed, "import") };
        }
        if (
          "latitudeI" in sample ||
          "longitudeI" in sample ||
          "long_name" in sample ||
          "role_name" in sample ||
          sample.position?.latitudeI !== undefined ||
          sample.user?.longName !== undefined ||
          Math.abs(Number(sample.latitude ?? sample.lat ?? 0)) > 90
        ) {
          return { format: "meshtastic", nodes: normalizeMeshtasticPayload(parsed, "import") };
        }
        if ("protocol" in sample && ("lat" in sample || "latitude" in sample)) {
          const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.nodes) ? parsed.nodes : [parsed];
          const nodes = arr
            .map((item) => normalizeNode({ ...item, source: "import" }, { source: "import" }))
            .filter(Boolean);
          return { format: "bifrost-json", nodes };
        }
        return { format: "rmap", nodes: normalizeRmapPayload(parsed, "import") };
      }

      if (parsed && typeof parsed === "object" && "lat" in parsed && "lon" in parsed) {
        const single = normalizeNode({ ...parsed, source: "import" }, { source: "import" });
        return { format: "bifrost-json", nodes: single ? [single] : [] };
      }
    }
  }

  const rnpathNodes = parseRnpathOutput(text, options);
  if (rnpathNodes.length > 0) {
    return { format: "rnpath", nodes: rnpathNodes };
  }

  return { format: "unknown", nodes: [] };
}

export function fetchJsonWithRedirect(
  url,
  { timeoutMs = 15000, maxBytes = 120 * 1024 * 1024, insecureTls = false, maxRedirects = 5 } = {}
) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      reject(new Error(`Invalid URL: ${url}`));
      return;
    }

    const client = parsedUrl.protocol === "http:" ? http : https;
    const req = client.request(
      parsedUrl,
      {
        method: "GET",
        timeout: timeoutMs,
        rejectUnauthorized: insecureTls ? false : true,
        headers: {
          "User-Agent": "Bifrost-Mesh-Map/1.1 (+https://github.com/whattio/bifrost-mesh-map)",
          Accept: "application/json, text/plain, */*",
          "Accept-Encoding": "gzip, deflate",
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location && maxRedirects > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsedUrl).toString();
          fetchJsonWithRedirect(nextUrl, {
            timeoutMs,
            maxBytes,
            insecureTls,
            maxRedirects: maxRedirects - 1,
          }).then(resolve, reject);
          return;
        }

        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`HTTP ${status} from ${parsedUrl.hostname}`));
          return;
        }

        const encoding = String(res.headers["content-encoding"] || "").toLowerCase();
        let stream = res;
        if (encoding === "gzip") {
          stream = res.pipe(zlib.createGunzip());
        } else if (encoding === "deflate") {
          stream = res.pipe(zlib.createInflate());
        }

        const chunks = [];
        let total = 0;

        stream.on("data", (chunk) => {
          total += chunk.length;
          if (total > maxBytes) {
            req.destroy(new Error(`Response exceeded ${maxBytes} byte cap`));
            stream.destroy();
            return;
          }
          chunks.push(chunk);
        });

        stream.on("error", (err) => {
          reject(new Error(`Stream error from ${parsedUrl.hostname}: ${err.message}`));
        });

        stream.on("end", () => {
          try {
            const body = Buffer.concat(chunks).toString("utf8");
            resolve(JSON.parse(body));
          } catch (err) {
            reject(new Error(`Invalid JSON from ${parsedUrl.hostname}: ${err.message}`));
          }
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms (${parsedUrl.hostname})`));
    });
    req.on("error", reject);
    req.end();
  });
}

export class MeshStore {
  constructor(options = {}) {
    const dataDir = options.dataDir || path.resolve(process.cwd(), "data");
    this.seedPath = options.seedPath || path.join(dataDir, "seed-nodes.json");
    this.customPath = options.customPath || path.join(dataDir, "custom-nodes.json");
    this.refreshCooldownMs =
      options.refreshCooldownMs !== undefined
        ? Number(options.refreshCooldownMs)
        : Number(process.env.FEED_REFRESH_COOLDOWN_MS || 0);
    this.lastFullRefreshAt = 0;
    this._inFlightRefresh = null;

    this.seedNodes = [];
    this.customNodes = [];
    this.feedNodes = new Map([
      ["rmap", []],
      ["meshcore", []],
      ["meshtastic_liam", []],
      ["meshtastic_meshmap", []],
    ]);

    this.feedConfigs = {
      rmap: {
        id: "rmap",
        label: "rmap.world (RNS)",
        protocol: "rns",
        urls: [
          options.rmapUrl || process.env.RMAP_NODES_URL || "https://rmap.world/?json=1",
          "https://rmap.world/api/nodes.json",
        ],
        insecureTls: (process.env.RMAP_INSECURE_TLS ?? "true") !== "false",
        normalizer: (data) => normalizeRmapPayload(data, "rmap"),
      },
      meshcore: {
        id: "meshcore",
        label: "map.meshcore.io",
        protocol: "meshcore",
        urls: [
          options.meshcoreUrl ||
            process.env.MESHCORE_NODES_URL ||
            "https://map.meshcore.io/api/v1/nodes",
          "https://map.meshcore.dev/api/v1/nodes",
        ],
        insecureTls: false,
        normalizer: (data) => normalizeMeshCorePayload(data, "meshcore"),
      },
      meshtastic_liam: {
        id: "meshtastic_liam",
        label: "meshtastic.liamcottle.net",
        protocol: "meshtastic",
        urls: [
          options.meshtasticLiamUrl ||
            process.env.MESHTASTIC_LIAM_URL ||
            "https://meshtastic.liamcottle.net/api/v1/nodes",
        ],
        insecureTls: false,
        normalizer: (data) => normalizeMeshtasticPayload(data, "meshtastic_liam"),
      },
      meshtastic_meshmap: {
        id: "meshtastic_meshmap",
        label: "meshmap.net",
        protocol: "meshtastic",
        urls: [
          options.meshtasticMeshmapUrl ||
            process.env.MESHTASTIC_MESHMAP_URL ||
            "https://meshmap.net/nodes.json",
        ],
        insecureTls: false,
        normalizer: (data) => normalizeMeshtasticPayload(data, "meshtastic_meshmap"),
      },
    };

    this.feedStatus = {};
    for (const [id, cfg] of Object.entries(this.feedConfigs)) {
      this.feedStatus[id] = {
        id,
        label: cfg.label,
        protocol: cfg.protocol,
        url: cfg.urls[0],
        status: "idle",
        count: 0,
        lastSync: null,
        error: null,
      };
    }
  }

  async init() {
    try {
      const seedRaw = await fs.readFile(this.seedPath, "utf8");
      const parsed = JSON.parse(seedRaw);
      this.seedNodes = Array.isArray(parsed)
        ? parsed.map((n) => normalizeNode(n, { source: "seed" })).filter(Boolean)
        : [];
    } catch {
      this.seedNodes = [];
    }

    try {
      const customRaw = await fs.readFile(this.customPath, "utf8");
      const parsed = JSON.parse(customRaw);
      this.customNodes = Array.isArray(parsed)
        ? parsed.map((n) => normalizeNode(n, { source: n.source || "custom" })).filter(Boolean)
        : [];
    } catch {
      this.customNodes = [];
    }
  }

  async saveCustomNodes() {
    await fs.mkdir(path.dirname(this.customPath), { recursive: true });
    await fs.writeFile(
      this.customPath,
      JSON.stringify(this.customNodes, null, 2) + "\n",
      "utf8"
    );
  }

  async refreshFeed(feedId) {
    const cfg = this.feedConfigs[feedId];
    if (!cfg) return null;

    this.feedStatus[feedId].status = "syncing";
    this.feedStatus[feedId].error = null;

    let lastErr = null;
    for (const url of cfg.urls) {
      try {
        const data = await fetchJsonWithRedirect(url, {
          timeoutMs: 18000,
          maxBytes: 120 * 1024 * 1024,
          insecureTls: cfg.insecureTls,
        });
        const nodes = cfg.normalizer(data);
        this.feedNodes.set(feedId, nodes);
        this.feedStatus[feedId] = {
          id: feedId,
          label: cfg.label,
          protocol: cfg.protocol,
          url,
          status: "ok",
          count: nodes.length,
          lastSync: new Date().toISOString(),
          error: null,
        };
        return this.feedStatus[feedId];
      } catch (err) {
        lastErr = err;
      }
    }

    this.feedStatus[feedId] = {
      ...this.feedStatus[feedId],
      status: "error",
      lastSync: new Date().toISOString(),
      error: lastErr ? lastErr.message : "Feed unreachable",
    };
    return this.feedStatus[feedId];
  }

  getRefreshCooldownRemainingSec() {
    if (!this.refreshCooldownMs || !this.lastFullRefreshAt) return 0;
    const elapsed = Date.now() - this.lastFullRefreshAt;
    if (elapsed >= this.refreshCooldownMs) return 0;
    return Math.ceil((this.refreshCooldownMs - elapsed) / 1000);
  }

  async refreshAllFeeds(selectedIds, { bypassCooldown = false } = {}) {
    if (this._inFlightRefresh) {
      await this._inFlightRefresh;
      return { feeds: this.getFeedStatus(), throttled: false, retryAfterSec: 0 };
    }

    if (!bypassCooldown) {
      const remaining = this.getRefreshCooldownRemainingSec();
      if (remaining > 0) {
        return {
          feeds: this.getFeedStatus(),
          throttled: true,
          retryAfterSec: remaining,
        };
      }
    }

    const ids =
      Array.isArray(selectedIds) && selectedIds.length > 0
        ? selectedIds.filter((id) => Boolean(this.feedConfigs[id]))
        : Object.keys(this.feedConfigs);

    this._inFlightRefresh = Promise.allSettled(ids.map((id) => this.refreshFeed(id)))
      .finally(() => {
        this.lastFullRefreshAt = Date.now();
        this._inFlightRefresh = null;
      });

    await this._inFlightRefresh;
    return { feeds: this.getFeedStatus(), throttled: false, retryAfterSec: 0 };
  }

  getFeedStatus() {
    return Object.fromEntries(
      Object.entries(this.feedStatus).map(([k, v]) => [k, { ...v }])
    );
  }

  getAllNodes({ includeSeed = true, includeLive = true } = {}) {
    const byId = new Map();
    if (includeSeed) {
      for (const n of this.seedNodes) byId.set(n.id, n);
    }
    if (includeLive) {
      for (const nodes of this.feedNodes.values()) {
        for (const n of nodes) byId.set(n.id, n);
      }
    }
    for (const n of this.customNodes) {
      byId.set(n.id, n);
    }
    return Array.from(byId.values());
  }

  queryNodes({ seed = true, live = true, protocol = "all", role = "", q = "", bbox = "", limit = 0 } = {}) {
    let nodes = this.getAllNodes({
      includeSeed: seed !== false && seed !== "false",
      includeLive: live !== false && live !== "false",
    });

    if (role && role !== "all") {
      const roleSet = new Set(
        String(role)
          .toLowerCase()
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
      nodes = nodes.filter((n) => roleSet.has(n.role));
    }

    if (q && String(q).trim()) {
      const needle = String(q).trim().toLowerCase();
      nodes = nodes.filter((n) =>
        [
          n.id,
          n.name,
          n.shortName,
          n.hardware,
          n.address,
          n.notes,
          String(n.freqMhz),
          n.protocol,
          n.role,
        ]
          .join(" ")
          .toLowerCase()
          .includes(needle)
      );
    }

    if (bbox && String(bbox).trim()) {
      const parts = String(bbox).split(",").map(Number);
      if (parts.length === 4 && parts.every(Number.isFinite)) {
        const [minLon, minLat, maxLon, maxLat] = parts;
        nodes = nodes.filter(
          (n) =>
            n.lon >= minLon &&
            n.lon <= maxLon &&
            n.lat >= minLat &&
            n.lat <= maxLat
        );
      }
    }

    const protocolCounts = { rns: 0, meshcore: 0, meshtastic: 0 };
    for (const n of nodes) {
      if (protocolCounts[n.protocol] !== undefined) protocolCounts[n.protocol] += 1;
    }

    if (protocol && protocol !== "all") {
      const protoSet = new Set(
        String(protocol)
          .toLowerCase()
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
      nodes = nodes.filter((n) => protoSet.has(n.protocol));
    }

    const total = nodes.length;
    let truncated = false;
    const maxLimit = Number(limit) > 0 ? Number(limit) : 0;

    if (maxLimit > 0 && nodes.length > maxLimit) {
      truncated = true;
      const scoreNode = (n) =>
        (n.source === "seed" || n.source === "custom" ? 4 : 0) +
        (INFRA_PRIORITY_ROLES.has(n.role) ? 2 : 0);

      // Partition by protocol and allocate viewport quota fairly so one large network
      // (e.g. 75k MeshCore nodes) never crowds out RNS or Meshtastic nodes in view.
      const buckets = new Map();
      for (const n of nodes) {
        if (!buckets.has(n.protocol)) buckets.set(n.protocol, []);
        buckets.get(n.protocol).push(n);
      }
      for (const arr of buckets.values()) {
        arr.sort((a, b) => scoreNode(b) - scoreNode(a));
      }

      const selected = [];
      const activeKeys = Array.from(buckets.keys());
      const indices = Object.fromEntries(activeKeys.map((k) => [k, 0]));
      let remaining = maxLimit;

      while (remaining > 0) {
        let progressed = false;
        const perBucket = Math.max(1, Math.floor(remaining / activeKeys.length));
        for (const k of activeKeys) {
          const arr = buckets.get(k);
          const start = indices[k];
          if (start >= arr.length) continue;
          const take = Math.min(perBucket, remaining, arr.length - start);
          for (let i = 0; i < take; i++) {
            selected.push(arr[start + i]);
          }
          indices[k] = start + take;
          remaining -= take;
          progressed = true;
          if (remaining <= 0) break;
        }
        if (!progressed) break;
      }

      nodes = selected;
    }

    return { total, count: nodes.length, truncated, protocolCounts, nodes };
  }

  listNodes(params = {}) {
    return this.queryNodes(params).nodes;
  }

  async addCustomNode(input) {
    const node = normalizeNode(
      {
        ...input,
        source: input?.source || "custom",
      },
      {
        protocol: input?.protocol || "rns",
        role: input?.role || "gateway",
        source: "custom",
      }
    );
    if (!node) {
      throw new Error("Invalid node coordinates or payload (lat/lon required, 0,0 rejected)");
    }

    const idx = this.customNodes.findIndex((n) => n.id === node.id);
    if (idx >= 0) {
      this.customNodes[idx] = node;
    } else {
      this.customNodes.push(node);
    }
    await this.saveCustomNodes();
    return node;
  }

  async deleteCustomNode(id) {
    const before = this.customNodes.length;
    this.customNodes = this.customNodes.filter((n) => n.id !== id);
    if (this.customNodes.length === before) return false;
    await this.saveCustomNodes();
    return true;
  }

  async importRaw(raw, options = {}) {
    const result = parseImportedData(raw, options);
    if (result.nodes.length === 0) {
      return { format: result.format, importedCount: 0, nodes: [] };
    }

    const byId = new Map(this.customNodes.map((n) => [n.id, n]));
    for (const node of result.nodes) {
      byId.set(node.id, node);
    }
    this.customNodes = Array.from(byId.values());
    await this.saveCustomNodes();
    return {
      format: result.format,
      importedCount: result.nodes.length,
      nodes: result.nodes,
    };
  }

  async queryLocalRns() {
    const runCmd = async (cmd, args) => {
      try {
        const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: 3000 });
        return { ok: true, output: (stdout || stderr || "").trim() };
      } catch (err) {
        return { ok: false, error: err.code === "ENOENT" ? `${cmd} not installed` : err.message };
      }
    };

    const [rnstatus, rnpath] = await Promise.all([
      runCmd("rnstatus", []),
      runCmd("rnpath", ["-t"]),
    ]);

    const available = rnstatus.ok || rnpath.ok;
    const parsedPaths = rnpath.ok ? parseRnpathOutput(rnpath.output) : [];

    return {
      available,
      rnstatus: rnstatus.ok ? rnstatus.output : null,
      rnpath: rnpath.ok ? rnpath.output : null,
      parsedPaths,
      errors: {
        rnstatus: rnstatus.ok ? null : rnstatus.error,
        rnpath: rnpath.ok ? null : rnpath.error,
      },
    };
  }
}
