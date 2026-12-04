/* Bifrost Mesh Map — Global viewport Leaflet client, Canvas mode, Nominatim city search, & browser-local public storage */

const PROTOCOL_COLORS = {
  rns: "#14b8a6",
  meshcore: "#f59e0b",
  meshtastic: "#38bdf8",
};

const INFRA_ROLES = new Set(["gateway", "backbone", "repeater", "router"]);
const LOCAL_STORAGE_KEY = "bifrost_local_custom_nodes_v1";

const REGIONS = {
  skane: {
    center: [55.62, 12.92],
    zoom: 9,
    authority: "EU ETSI EN 300 220",
    region: "Skåne & Øresund",
    status: "open",
    summary:
      "Standard EU868 ISM band. 869.525 MHz permits up to 27 dBm ERP (10% duty cycle); 868.0–868.6 MHz permits 14 dBm (1% DC).",
  },
  dubai: {
    center: [25.18, 55.38],
    zoom: 9,
    authority: "UAE TDRA Restricted",
    region: "Dubai & UAE",
    status: "restricted",
    summary:
      "868 MHz is heavily restricted under UAE TDRA short-range device rules. Sovereign Bifrost deployments rely on 433 MHz or 2.4 GHz (SX1280) plus encrypted RNS IP backhaul.",
  },
  europe: {
    center: [50.1, 10.4],
    zoom: 6,
    authority: "EU ETSI EN 300 220",
    region: "Central Europe (EU868)",
    status: "open",
    summary:
      "EU868 ISM band across DACH & Central Europe. 869.525 MHz permits up to 27 dBm ERP (10% DC); 868.0–868.6 MHz permits 14 dBm (1% DC).",
  },
  uk: {
    center: [53.4, -2.2],
    zoom: 6,
    authority: "UK Ofcom IR 2030 / ETSI",
    region: "UK & Ireland",
    status: "open",
    summary:
      "Ofcom IR 2030 license-exempt SRD band aligned with EU868. 869.525 MHz supports up to 500 mW (27 dBm) ERP at 10% duty cycle.",
  },
  northAmerica: {
    center: [39.5, -98.35],
    zoom: 4,
    authority: "FCC Part 15.247 / ISED",
    region: "North America (US915)",
    status: "open",
    summary:
      "FCC Part 15.247 / ISED US915 ISM band (902–928 MHz) open for spread-spectrum LoRa links up to 30 dBm conducted.",
  },
  japan: {
    center: [35.68, 139.69],
    zoom: 6,
    authority: "TELEC / ARIB STD-T108",
    region: "Japan (AS923)",
    status: "open",
    summary:
      "Japan AS923 (920.6–923.4 MHz) requires Listen-Before-Talk (LBT), 20 mW (13 dBm) ceiling, and TELEC-certified modules.",
  },
  australia: {
    center: [-33.86, 151.2],
    zoom: 6,
    authority: "ACMA / RSM (AU915)",
    region: "Australia & NZ (AU915)",
    status: "open",
    summary:
      "ACMA LIPD Class Licence allows 915–928 MHz spread-spectrum LoRa up to 1 W (30 dBm) EIRP.",
  },
  india: {
    center: [21.15, 79.09],
    zoom: 5,
    authority: "WPC India (IN865)",
    status: "open",
    region: "India (IN865)",
    summary:
      "India WPC license-exempt band operates strictly within 865–867 MHz (IN865). Avoid EU868 869.525 MHz channels.",
  },
  global: {
    center: [32.0, 15.0],
    zoom: 3,
    authority: "Multi-Region Spectrum",
    region: "Global Overview",
    status: "open",
    summary:
      "Viewing global RNS, MeshCore, and Meshtastic deployments. Pan, zoom, or search any city to load local nodes and regional spectrum rules.",
  },
};

const BASEMAPS = {
  osmDark: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19,
    className: "tile-dark-filter",
  },
  topo: {
    url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors, SRTM | Style: &copy; OpenTopoMap (CC-BY-SA)",
    maxZoom: 17,
    className: "",
  },
  osm: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19,
    className: "",
  },
  esriSat: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri",
    maxZoom: 19,
    className: "",
  },
};

const state = {
  serverNodes: [],
  localNodes: [],
  filteredNodes: [],
  protocolCounts: { rns: 0, meshcore: 0, meshtastic: 0 },
  totalInScope: 0,
  truncated: false,
  publicReadOnly: false,
  feeds: {},
  protocols: new Set(["rns", "meshcore", "meshtastic"]),
  search: "",
  showCoverage: true,
  showLinks: true,
  infraOnly: false,
  includeSeed: true,
  selectedNodeId: null,
  linkMode: false,
  linkA: null,
  linkB: null,
};

// Leaflet map init with Canvas renderer for high-density global layers
const canvasRenderer = L.canvas({ padding: 0.8 });

const map = L.map("map", {
  center: REGIONS.skane.center,
  zoom: REGIONS.skane.zoom,
  zoomControl: true,
  preferCanvas: true,
  fadeAnimation: false,
  zoomAnimationThreshold: 4,
});

function createTileLayer(cfg) {
  return L.tileLayer(cfg.url, {
    attribution: cfg.attribution,
    maxZoom: cfg.maxZoom || 19,
    className: cfg.className || "",
    keepBuffer: 6,
    updateWhenIdle: false,
    updateWhenZooming: false,
  });
}

let activeTileLayer = createTileLayer(BASEMAPS.osmDark).addTo(map);

const coverageLayer = L.layerGroup().addTo(map);
const linksLayer = L.layerGroup().addTo(map);
const markersLayer = L.layerGroup().addTo(map);
const linkCheckLayer = L.layerGroup().addTo(map);

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function loadLocalBrowserNodes() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    state.localNodes = Array.isArray(parsed) ? parsed : [];
  } catch {
    state.localNodes = [];
  }
}

function saveLocalBrowserNodes() {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state.localNodes));
  } catch {
    // Ignore storage quota errors
  }
}

function estimateCoverageRadiusM(node) {
  if (!node.freqMhz || node.freqMhz <= 0) return 0;
  const freqFactor = node.freqMhz >= 2000 ? 0.35 : node.freqMhz <= 500 ? 1.25 : 1.0;
  const sfBonus = Math.max(0, (Number(node.sf) || 9) - 7) * 0.22;
  const powerFactor = Math.max(0.5, (Number(node.txPowerDbm) || 14) / 17);
  const altKm = 4.12 * Math.sqrt(Math.max(5, Number(node.altitudeM) || 20));
  const estKm = Math.min(48, Math.max(2.5, altKm * 0.55 * freqFactor * (1 + sfBonus) * powerFactor));
  return Math.round(estKm * 1000);
}

function updateSpectrumBannerForRegion(key) {
  const cfg = REGIONS[key] || REGIONS.global;
  const banner = document.getElementById("spectrum-banner");
  banner.classList.toggle("status-restricted", cfg.status === "restricted");
  document.getElementById("spectrum-authority").textContent = cfg.authority;
  document.getElementById("spectrum-region").textContent = cfg.region;
  document.getElementById("spectrum-summary").textContent = cfg.summary;
}

function updateSpectrumBannerFromCenter() {
  const { lat, lng } = map.getCenter();
  if (lat >= 22.5 && lat <= 26.5 && lng >= 51.0 && lng <= 56.6) {
    updateSpectrumBannerForRegion("dubai");
  } else if (lat >= 49.5 && lat <= 61.0 && lng >= -11.0 && lng <= 2.0) {
    updateSpectrumBannerForRegion("uk");
  } else if (lat >= 54.8 && lat <= 56.6 && lng >= 11.8 && lng <= 14.4) {
    updateSpectrumBannerForRegion("skane");
  } else if (lat >= 35.0 && lat <= 71.5 && lng >= -11.0 && lng <= 32.0) {
    updateSpectrumBannerForRegion("europe");
  } else if (lat >= 24.0 && lat <= 60.0 && lng >= -130.0 && lng <= -60.0) {
    updateSpectrumBannerForRegion("northAmerica");
  } else if (lat >= 24.0 && lat <= 46.0 && lng >= 122.0 && lng <= 146.5) {
    updateSpectrumBannerForRegion("japan");
  } else if (lat >= -47.5 && lat <= -10.0 && lng >= 112.0 && lng <= 179.0) {
    updateSpectrumBannerForRegion("australia");
  } else if (lat >= 6.5 && lat <= 35.5 && lng >= 68.0 && lng <= 97.5) {
    updateSpectrumBannerForRegion("india");
  } else {
    updateSpectrumBannerForRegion("global");
  }
}

function getCurrentBboxParam() {
  const b = map.getBounds();
  const sw = b.getSouthWest();
  const ne = b.getNorthEast();
  const minLon = Math.max(-180, sw.lng - 0.15).toFixed(4);
  const minLat = Math.max(-90, sw.lat - 0.15).toFixed(4);
  const maxLon = Math.min(180, ne.lng + 0.15).toFixed(4);
  const maxLat = Math.min(90, ne.lat + 0.15).toFixed(4);
  return `${minLon},${minLat},${maxLon},${maxLat}`;
}

let fetchSeq = 0;

async function fetchNodes() {
  const seq = ++fetchSeq;
  const params = new URLSearchParams();
  params.set("seed", String(state.includeSeed));
  params.set("limit", "2000");

  const q = state.search.trim();
  if (q) {
    params.set("q", q);
  } else {
    params.set("bbox", getCurrentBboxParam());
  }

  if (state.infraOnly) {
    params.set("role", "gateway,backbone,repeater,router");
  }

  const res = await fetch(`/api/nodes?${params.toString()}`);
  const data = await res.json();
  if (seq !== fetchSeq) return;

  state.serverNodes = Array.isArray(data.nodes) ? data.nodes : [];
  state.feeds = data.feeds || {};
  state.protocolCounts = data.protocolCounts || { rns: 0, meshcore: 0, meshtastic: 0 };
  state.totalInScope = Number(data.total ?? state.serverNodes.length);
  state.truncated = Boolean(data.truncated);

  applyFiltersAndRender();
  renderFeedStatus();
}

function applyFiltersAndRender() {
  const q = state.search.trim().toLowerCase();
  const merged = new Map();
  for (const n of state.serverNodes) merged.set(n.id, n);

  // Merge browser-local custom nodes (used in PUBLIC_READONLY mode)
  for (const n of state.localNodes) {
    if (state.infraOnly && !INFRA_ROLES.has(n.role)) continue;
    if (q) {
      const hay = [n.id, n.name, n.shortName, n.hardware, n.address, n.notes, String(n.freqMhz), n.role]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) continue;
    }
    merged.set(n.id, n);
  }

  const allInView = Array.from(merged.values());
  const counts = { ...state.protocolCounts };
  for (const n of state.localNodes) {
    if (!state.serverNodes.some((s) => s.id === n.id) && counts[n.protocol] !== undefined) {
      counts[n.protocol] += 1;
    }
  }

  document.getElementById("count-rns").textContent = String(counts.rns || 0);
  document.getElementById("count-meshcore").textContent = String(counts.meshcore || 0);
  document.getElementById("count-meshtastic").textContent = String(counts.meshtastic || 0);

  state.filteredNodes = allInView.filter((n) => state.protocols.has(n.protocol));

  const countLabel = state.truncated
    ? `${state.filteredNodes.length} of ${state.totalInScope} in view`
    : `${state.filteredNodes.length} in view`;
  document.getElementById("total-node-count").textContent = countLabel;

  renderMapLayers();
  renderDirectory();
}

function renderMapLayers() {
  coverageLayer.clearLayers();
  linksLayer.clearLayers();
  markersLayer.clearLayers();

  const zoom = map.getZoom();
  const useLabeledMarkers = zoom >= 9 && state.filteredNodes.length <= 250;
  const allowCoverage = state.showCoverage && state.filteredNodes.length <= 350;

  const byId = new Map(state.filteredNodes.map((n) => [n.id, n]));
  const drawnLinks = new Set();

  for (const node of state.filteredNodes) {
    const color = PROTOCOL_COLORS[node.protocol] || "#14b8a6";
    const isInfra = INFRA_ROLES.has(node.role);

    if (allowCoverage && isInfra && node.freqMhz > 0) {
      const radius = estimateCoverageRadiusM(node);
      if (radius > 0) {
        L.circle([node.lat, node.lon], {
          radius,
          color,
          weight: 1,
          opacity: 0.3,
          fillColor: color,
          fillOpacity: 0.05,
          interactive: false,
          renderer: canvasRenderer,
        }).addTo(coverageLayer);
      }
    }

    if (state.showLinks && Array.isArray(node.linksTo) && node.linksTo.length > 0) {
      for (const peerId of node.linksTo) {
        const peer = byId.get(peerId);
        if (!peer) continue;
        const pairKey = [node.id, peer.id].sort().join("--");
        if (drawnLinks.has(pairKey)) continue;
        drawnLinks.add(pairKey);

        const isBackhaul = Math.abs(node.lat - peer.lat) > 5;
        L.polyline(
          [
            [node.lat, node.lon],
            [peer.lat, peer.lon],
          ],
          {
            color,
            weight: isBackhaul ? 1.5 : 2,
            opacity: isBackhaul ? 0.5 : 0.72,
            dashArray: isBackhaul ? "6 6" : null,
            interactive: false,
            renderer: canvasRenderer,
          }
        ).addTo(linksLayer);
      }
    }

    if (useLabeledMarkers) {
      const icon = L.divIcon({
        className: "mesh-marker-wrapper",
        html: `<div class="mesh-marker">
          <span class="mesh-dot ${isInfra ? "is-infra" : ""}" style="background:${color}"></span>
          <span class="mesh-label">${escapeHtml(node.shortName)}</span>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([node.lat, node.lon], { icon });
      marker.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        if (state.linkMode) assignLinkPointFromNode(node);
        else openInspector(node);
      });
      marker.addTo(markersLayer);
    } else {
      const marker = L.circleMarker([node.lat, node.lon], {
        radius: isInfra ? 5.5 : 3.8,
        color: "#0b0f14",
        weight: 1,
        fillColor: color,
        fillOpacity: isInfra ? 0.92 : 0.75,
        renderer: canvasRenderer,
      });
      marker.bindTooltip(`${node.name} (${node.protocol.toUpperCase()})`, { direction: "top" });
      marker.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        if (state.linkMode) assignLinkPointFromNode(node);
        else openInspector(node);
      });
      marker.addTo(markersLayer);
    }
  }
}

function renderDirectory() {
  const ul = document.getElementById("node-directory");
  const capNote = document.getElementById("directory-cap-note");
  const maxRows = 250;
  const slice = state.filteredNodes.slice(0, maxRows);

  capNote.textContent =
    state.filteredNodes.length > maxRows
      ? `Showing ${maxRows} of ${state.filteredNodes.length}`
      : `${slice.length} items`;

  ul.innerHTML = "";
  const frag = document.createDocumentFragment();

  for (const node of slice) {
    const li = document.createElement("li");
    li.className = `dir-item${node.id === state.selectedNodeId ? " is-selected" : ""}`;
    const dotClass =
      node.protocol === "rns" ? "dot-rns" : node.protocol === "meshcore" ? "dot-mc" : "dot-mt";
    const rfSummary =
      node.freqMhz > 0 ? `${node.freqMhz} MHz · SF${node.sf}` : node.cr || "IP Backbone";

    li.innerHTML = `
      <div class="dir-row-top">
        <span class="dir-name-wrap">
          <span class="dot ${dotClass}"></span>
          <span class="dir-name">${escapeHtml(node.name)}</span>
        </span>
        <span class="dir-role">${escapeHtml(node.role)}</span>
      </div>
      <div class="dir-row-sub">
        <span>${escapeHtml(rfSummary)}</span>
        <span>${escapeHtml(node.source)}</span>
      </div>
    `;

    li.addEventListener("click", () => {
      map.flyTo([node.lat, node.lon], Math.max(map.getZoom(), 11), { duration: 0.6 });
      openInspector(node);
    });

    frag.appendChild(li);
  }

  ul.appendChild(frag);
}

function renderFeedStatus() {
  const container = document.getElementById("feed-status-list");
  container.innerHTML = "";

  const entries = Object.values(state.feeds);
  for (const feed of entries) {
    const row = document.createElement("div");
    row.className = "feed-row";
    row.title = feed.error ? `${feed.label}: ${feed.error}` : `${feed.label} (${feed.url})`;

    const badgeText =
      feed.status === "ok"
        ? `${feed.count.toLocaleString()}`
        : feed.status === "error"
          ? "offline"
          : feed.status;

    row.innerHTML = `
      <span class="feed-name">${escapeHtml(feed.id.replace("meshtastic_", "mt_"))}</span>
      <span class="feed-badge ${escapeHtml(feed.status)}">${escapeHtml(badgeText)}</span>
    `;
    container.appendChild(row);
  }
}

function buildConfigSnippet(node) {
  if (node.architecture === "rns-over-meshcore" || node.protocol === "meshcore") {
    return `# RNS-over-MeshCore Tunnel (scottrhoyt/rns-meshcore-interface)
# Low-frequency telemetry/C2 only (~37% Base64 overhead, ~7 chunks/500B MTU)
[[MeshCore Bridge - ${node.shortName}]]
  type = MeshCoreInterface
  enabled = yes
  port = /dev/ttyUSB0
  frequency = ${Math.round((node.freqMhz || 869.525) * 1e6)}
  bandwidth = ${Math.round((node.bwKhz || 62.5) * 1000)}
  sf = ${node.sf || 10}
  # Peer: ${node.address || node.id}`;
  }

  if (node.protocol === "rns" && node.freqMhz === 0) {
    const [host = "rmap.world", port = "4242"] = String(node.address || "rmap.world:4242").split(":");
    return `# ~/.reticulum/config — TCP Backbone Peer
[[${node.name}]]
  type = TCPClientInterface
  enabled = yes
  target_host = ${host}
  target_port = ${port}
  # Add discoverable = yes + static_transport_identity = yes for RMAP`;
  }

  if (node.protocol === "rns") {
    return `# ~/.reticulum/config — Pure RNode Interface (Sync Word 0x12)
[[${node.name}]]
  type = RNodeInterface
  interface_enabled = yes
  port = /dev/ttyACM0
  frequency = ${Math.round((node.freqMhz || 869.525) * 1e6)}
  bandwidth = ${Math.round((node.bwKhz || 125) * 1000)}
  txpower = ${node.txPowerDbm || 17}
  spreadingfactor = ${node.sf || 9}
  codingrate = ${String(node.cr || "4/5").split("/")[1] || 5}`;
  }

  return `# Bifrost Dual-Radio Gateway Reference (Meshtastic Side)
# Keep primary RNode on Pure RNS (0x12); bridge Meshtastic (0x2B) via local daemon
meshtastic --set lora.region EU_868 \\
  --set lora.modem_preset LONG_FAST \\
  --set lora.override_frequency ${node.freqMhz || 869.525}
# Target Node: ${node.address || node.id}`;
}

function openInspector(node) {
  state.selectedNodeId = node.id;
  renderDirectory();

  const drawer = document.getElementById("inspector-drawer");
  const badge = document.getElementById("insp-badge");
  const title = document.getElementById("insp-name");
  const body = document.getElementById("inspector-body");

  badge.textContent = `${node.protocol} · ${node.role}`;
  badge.className = `proto-pill proto-${node.protocol}`;
  title.textContent = node.name;

  const rfCarrier =
    node.freqMhz > 0
      ? `${node.freqMhz} MHz / ${node.bwKhz} kHz / SF${node.sf} (${node.cr})`
      : `IP/TCP (${node.cr || "TCP/4242"})`;

  const txSync =
    node.freqMhz > 0 ? `${node.txPowerDbm} dBm · Sync ${node.syncWord}` : `Sync ${node.syncWord}`;

  const snippet = buildConfigSnippet(node);
  const isBrowserLocal = state.localNodes.some((n) => n.id === node.id);
  const canDelete =
    isBrowserLocal || (!state.publicReadOnly && ["custom", "import", "rnpath"].includes(node.source));

  body.innerHTML = `
    <div class="kv-grid">
      <div class="kv-box span-2">
        <div class="kv-label">RF Carrier / Transport</div>
        <div class="kv-value">${escapeHtml(rfCarrier)}</div>
      </div>
      <div class="kv-box">
        <div class="kv-label">TX / Sync Word</div>
        <div class="kv-value">${escapeHtml(txSync)}</div>
      </div>
      <div class="kv-box">
        <div class="kv-label">Architecture</div>
        <div class="kv-value">${escapeHtml(node.architecture)}</div>
      </div>
      <div class="kv-box">
        <div class="kv-label">Coordinates</div>
        <div class="kv-value">${node.lat.toFixed(5)}, ${node.lon.toFixed(5)}</div>
      </div>
      <div class="kv-box">
        <div class="kv-label">Altitude / Hops</div>
        <div class="kv-value">${node.altitudeM} m · ${node.hops} hop(s)</div>
      </div>
      <div class="kv-box span-2">
        <div class="kv-label">Hardware</div>
        <div class="kv-value">${escapeHtml(node.hardware)}</div>
      </div>
      <div class="kv-box span-2">
        <div class="kv-label">Address / Identifier</div>
        <div class="kv-value">${escapeHtml(node.address || node.id)}</div>
      </div>
    </div>

    ${node.notes ? `<div class="notes-box">${escapeHtml(node.notes)}</div>` : ""}

    <div class="snippet-wrap">
      <div class="section-head">
        <span class="section-label">RNS / Bridge Config Snippet</span>
        <button type="button" id="btn-copy-snippet" class="btn-ghost">Copy</button>
      </div>
      <pre class="snippet-code">${escapeHtml(snippet)}</pre>
    </div>

    <div class="inspector-actions">
      <button type="button" id="btn-set-link-a" class="btn btn-secondary">Set as Link A</button>
      <button type="button" id="btn-set-link-b" class="btn btn-secondary">Set as Link B</button>
      ${canDelete ? `<button type="button" id="btn-delete-node" class="btn btn-danger">Delete</button>` : ""}
    </div>
  `;

  drawer.classList.remove("hidden");

  document.getElementById("btn-copy-snippet")?.addEventListener("click", async (e) => {
    try {
      await navigator.clipboard.writeText(snippet);
      e.target.textContent = "Copied";
      setTimeout(() => (e.target.textContent = "Copy"), 1400);
    } catch {
      e.target.textContent = "Copy failed";
    }
  });

  document.getElementById("btn-set-link-a")?.addEventListener("click", () => {
    setLinkMode(true);
    state.linkA = {
      label: node.name,
      lat: node.lat,
      lon: node.lon,
      altitudeM: node.altitudeM,
      freqMhz: node.freqMhz,
      bwKhz: node.bwKhz,
      sf: node.sf,
      txPowerDbm: node.txPowerDbm,
    };
    syncLinkInputsFromNode(node);
    renderLinkOverlayAndCalc();
  });

  document.getElementById("btn-set-link-b")?.addEventListener("click", () => {
    setLinkMode(true);
    state.linkB = {
      label: node.name,
      lat: node.lat,
      lon: node.lon,
      altitudeM: node.altitudeM,
    };
    renderLinkOverlayAndCalc();
  });

  document.getElementById("btn-delete-node")?.addEventListener("click", async () => {
    if (isBrowserLocal) {
      state.localNodes = state.localNodes.filter((n) => n.id !== node.id);
      saveLocalBrowserNodes();
      drawer.classList.add("hidden");
      state.selectedNodeId = null;
      applyFiltersAndRender();
      return;
    }

    const res = await fetch(`/api/custom-nodes/${encodeURIComponent(node.id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      drawer.classList.add("hidden");
      state.selectedNodeId = null;
      await fetchNodes();
    }
  });
}

function syncLinkInputsFromNode(node) {
  if (node.freqMhz > 0) document.getElementById("link-freq").value = String(node.freqMhz);
  if (node.bwKhz > 0) {
    const sel = document.getElementById("link-bw");
    if ([...sel.options].some((o) => Number(o.value) === Number(node.bwKhz))) {
      sel.value = String(node.bwKhz);
    }
  }
  if (node.sf >= 7 && node.sf <= 12) document.getElementById("link-sf").value = String(node.sf);
  if (node.txPowerDbm > 0) document.getElementById("link-tx").value = String(node.txPowerDbm);
}

function setLinkMode(enabled) {
  state.linkMode = enabled;
  document.getElementById("btn-link-mode").classList.toggle("is-active", enabled);
  document.getElementById("link-panel").classList.toggle("hidden", !enabled);
  if (!enabled) {
    linkCheckLayer.clearLayers();
  }
}

function assignLinkPointFromNode(node) {
  const pt = {
    label: node.name,
    lat: node.lat,
    lon: node.lon,
    altitudeM: node.altitudeM || 15,
  };
  if (!state.linkA || (state.linkA && state.linkB)) {
    state.linkA = pt;
    state.linkB = null;
    syncLinkInputsFromNode(node);
  } else {
    state.linkB = pt;
  }
  renderLinkOverlayAndCalc();
}

function assignLinkPointFromMap(latlng) {
  const pt = {
    label: `${latlng.lat.toFixed(4)}, ${latlng.lng.toFixed(4)}`,
    lat: latlng.lat,
    lon: latlng.lng,
    altitudeM: 15,
  };
  if (!state.linkA || (state.linkA && state.linkB)) {
    state.linkA = pt;
    state.linkB = null;
  } else {
    state.linkB = pt;
  }
  renderLinkOverlayAndCalc();
}

async function renderLinkOverlayAndCalc() {
  linkCheckLayer.clearLayers();

  document.getElementById("link-point-a").textContent = state.linkA
    ? `${state.linkA.label}`
    : "Not selected";
  document.getElementById("link-point-b").textContent = state.linkB
    ? `${state.linkB.label}`
    : "Not selected";

  if (state.linkA) {
    L.circleMarker([state.linkA.lat, state.linkA.lon], {
      radius: 8,
      color: "#14b8a6",
      weight: 2,
      fillOpacity: 0.25,
    }).addTo(linkCheckLayer);
  }
  if (state.linkB) {
    L.circleMarker([state.linkB.lat, state.linkB.lon], {
      radius: 8,
      color: "#f59e0b",
      weight: 2,
      fillOpacity: 0.25,
    }).addTo(linkCheckLayer);
  }

  const resultsBox = document.getElementById("link-results");
  if (!state.linkA || !state.linkB) {
    resultsBox.innerHTML = `<div class="empty-note">Select both Point A and Point B to compute LoRa link budget.</div>`;
    return;
  }

  L.polyline(
    [
      [state.linkA.lat, state.linkA.lon],
      [state.linkB.lat, state.linkB.lon],
    ],
    { color: "#f59e0b", weight: 2.5, dashArray: "5 5" }
  ).addTo(linkCheckLayer);

  const params = new URLSearchParams({
    lat1: String(state.linkA.lat),
    lon1: String(state.linkA.lon),
    lat2: String(state.linkB.lat),
    lon2: String(state.linkB.lon),
    freqMhz: document.getElementById("link-freq").value || "869.525",
    bwKhz: document.getElementById("link-bw").value || "125",
    sf: document.getElementById("link-sf").value || "9",
    txPowerDbm: document.getElementById("link-tx").value || "17",
    h1Meters: String(state.linkA.altitudeM || 15),
    h2Meters: String(state.linkB.altitudeM || 15),
  });

  const res = await fetch(`/api/link-check?${params.toString()}`);
  const b = await res.json();

  const verdictClass =
    b.marginDb >= 5 && b.distanceKm <= b.horizonKm
      ? "verdict-good"
      : b.marginDb >= 0
        ? "verdict-warn"
        : "verdict-bad";

  resultsBox.innerHTML = `
    <div class="verdict-row">
      <span class="verdict-pill ${verdictClass}">${escapeHtml(b.verdict)}</span>
      <span class="meta-mono">${b.distanceKm} km · ${b.bearingDeg}°</span>
    </div>
    <div class="metric-grid">
      <div class="metric-cell">
        <span>LoRa Margin</span>
        <strong>${b.marginDb > 0 ? "+" : ""}${b.marginDb} dB</strong>
      </div>
      <div class="metric-cell">
        <span>RX / Sens</span>
        <strong>${b.rxPowerDbm} / ${b.sensitivityDbm} dBm</strong>
      </div>
      <div class="metric-cell">
        <span>FSPL / Total Loss</span>
        <strong>${b.fsplDb} / ${b.totalLossDb} dB</strong>
      </div>
      <div class="metric-cell">
        <span>1st Fresnel / Horizon</span>
        <strong>${b.fresnelMidpointM} m / ${b.horizonKm} km</strong>
      </div>
    </div>
    <div class="reg-note">
      <strong>A:</strong> ${escapeHtml(b.regulatoryA.authority)} (${escapeHtml(b.regulatoryA.status)}) ·
      <strong>B:</strong> ${escapeHtml(b.regulatoryB.authority)} (${escapeHtml(b.regulatoryB.status)})
    </div>
  `;
}

// Region quick-jump tabs + dropdown
function jumpToRegion(key) {
  const cfg = REGIONS[key];
  if (!cfg) return;
  map.flyTo(cfg.center, cfg.zoom, { duration: 0.7 });
  updateSpectrumBannerForRegion(key);
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.dataset.region;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    document.getElementById("region-select").value = "";
    jumpToRegion(key);
  });
});

document.getElementById("region-select").addEventListener("change", (e) => {
  const key = e.target.value;
  if (!key) return;
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("is-active"));
  jumpToRegion(key);
});

// Global City / Place Search (OpenStreetMap Nominatim — keyless)
const placeForm = document.getElementById("place-search-form");
const placeInput = document.getElementById("place-search-input");
const placeResults = document.getElementById("place-results");

placeForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = placeInput.value.trim();
  if (!q) {
    placeResults.classList.add("hidden");
    return;
  }

  placeResults.innerHTML = `<div class="place-option">Searching "${escapeHtml(q)}"…</div>`;
  placeResults.classList.remove("hidden");

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) {
      placeResults.innerHTML = `<div class="place-option">No places found</div>`;
      return;
    }

    placeResults.innerHTML = "";
    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "place-option";
      btn.textContent = item.display_name;
      btn.addEventListener("click", () => {
        const lat = Number(item.lat);
        const lon = Number(item.lon);
        const targetZoom = item.type === "country" ? 5 : item.type === "administrative" ? 7 : 10;
        map.flyTo([lat, lon], targetZoom, { duration: 0.7 });
        placeResults.classList.add("hidden");
      });
      placeResults.appendChild(btn);
    }
  } catch {
    placeResults.innerHTML = `<div class="place-option">Place search unavailable offline</div>`;
  }
});

document.addEventListener("click", (e) => {
  if (!placeForm.contains(e.target)) {
    placeResults.classList.add("hidden");
  }
});

// Basemap switcher
document.querySelectorAll(".basemap-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.dataset.basemap;
    const cfg = BASEMAPS[key];
    if (!cfg) return;
    document.querySelectorAll(".basemap-btn").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    map.removeLayer(activeTileLayer);
    activeTileLayer = createTileLayer(cfg).addTo(map);
  });
});

let searchTimer = null;
document.getElementById("search-input").addEventListener("input", (e) => {
  state.search = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => fetchNodes(), 220);
});

document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    const proto = chip.dataset.protocol;
    if (state.protocols.has(proto)) {
      state.protocols.delete(proto);
      chip.classList.remove("is-active");
    } else {
      state.protocols.add(proto);
      chip.classList.add("is-active");
    }
    applyFiltersAndRender();
  });
});

document.getElementById("toggle-coverage").addEventListener("change", (e) => {
  state.showCoverage = e.target.checked;
  renderMapLayers();
});

document.getElementById("toggle-links").addEventListener("change", (e) => {
  state.showLinks = e.target.checked;
  renderMapLayers();
});

document.getElementById("toggle-infra-only").addEventListener("change", () => {
  state.infraOnly = document.getElementById("toggle-infra-only").checked;
  fetchNodes();
});

document.getElementById("toggle-seed").addEventListener("change", () => {
  state.includeSeed = document.getElementById("toggle-seed").checked;
  fetchNodes();
});

document.getElementById("btn-sync-feeds").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = "Syncing…";
  try {
    const res = await fetch("/api/feeds/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    state.feeds = data.feeds || {};
    renderFeedStatus();
    await fetchNodes();

    if (data.throttled && data.retryAfterSec > 0) {
      const mins = Math.ceil(data.retryAfterSec / 60);
      btn.textContent = `Fresh (${mins}m cooldown)`;
      setTimeout(() => (btn.textContent = "Sync Live Feeds"), 2600);
      return;
    }
  } finally {
    btn.disabled = false;
    if (btn.textContent === "Syncing…") {
      btn.textContent = "Sync Live Feeds";
    }
  }
});

document.getElementById("btn-link-mode").addEventListener("click", () => {
  setLinkMode(!state.linkMode);
});

document.getElementById("btn-link-close").addEventListener("click", () => {
  setLinkMode(false);
});

document.getElementById("btn-link-clear").addEventListener("click", () => {
  state.linkA = null;
  state.linkB = null;
  renderLinkOverlayAndCalc();
});

["link-freq", "link-bw", "link-sf", "link-tx"].forEach((id) => {
  document.getElementById(id).addEventListener("change", () => {
    if (state.linkA && state.linkB) renderLinkOverlayAndCalc();
  });
});

map.on("click", (ev) => {
  if (state.linkMode) {
    assignLinkPointFromMap(ev.latlng);
  }
});

let moveTimer = null;
map.on("moveend", () => {
  updateSpectrumBannerFromCenter();
  clearTimeout(moveTimer);
  moveTimer = setTimeout(() => {
    if (!state.search.trim()) {
      fetchNodes();
    } else {
      renderMapLayers();
    }
  }, 220);
});

document.getElementById("btn-inspector-close").addEventListener("click", () => {
  document.getElementById("inspector-drawer").classList.add("hidden");
  state.selectedNodeId = null;
  renderDirectory();
});

// Native Modals (Add Node & Import/Export)
function setupDialogDismiss(dialog) {
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
}

const addModal = document.getElementById("add-node-modal");
const importModal = document.getElementById("import-export-modal");
setupDialogDismiss(addModal);
setupDialogDismiss(importModal);

document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = document.getElementById(btn.dataset.closeModal);
    target?.close();
  });
});

document.getElementById("btn-add-node").addEventListener("click", () => {
  const center = map.getCenter();
  document.getElementById("add-lat").value = center.lat.toFixed(6);
  document.getElementById("add-lon").value = center.lng.toFixed(6);
  if (center.lat >= 22.5 && center.lat <= 26.5 && center.lng >= 51.0 && center.lng <= 56.6) {
    document.getElementById("add-freq").value = "433.775";
  } else if (center.lat >= 24.0 && center.lat <= 60.0 && center.lng >= -130.0 && center.lng <= -60.0) {
    document.getElementById("add-freq").value = "906.875";
  } else {
    document.getElementById("add-freq").value = "869.525";
  }
  document.getElementById("add-node-error").classList.add("hidden");
  document
    .getElementById("add-node-storage-note")
    .classList.toggle("hidden", !state.publicReadOnly);
  addModal.showModal();
});

function buildBrowserLocalNode(payload) {
  const lat = Number(payload.lat);
  const lon = Number(payload.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) {
    throw new Error("Valid non-zero latitude and longitude are required.");
  }
  const name = String(payload.name || "Custom Node").trim().slice(0, 80);
  const shortName = name.replace(/[^a-zA-Z0-9-]/g, "").toUpperCase().slice(0, 5) || "LOCAL";
  const protocol = payload.protocol || "rns";
  const freqMhz = Number(payload.freqMhz) || 0;
  return {
    id: `custom-local-${Date.now().toString(36)}`,
    name,
    shortName,
    protocol,
    role: payload.role || "repeater",
    architecture: payload.architecture || "pure-rns",
    status: "online",
    source: "browser",
    lat,
    lon,
    altitudeM: Number(payload.altitudeM) || 20,
    freqMhz,
    bwKhz: Number(payload.bwKhz) || (freqMhz > 0 ? 125 : 0),
    sf: Number(payload.sf) || (freqMhz > 0 ? 9 : 0),
    cr: freqMhz > 0 ? "4/5" : "TCP/4242",
    txPowerDbm: Number(payload.txPowerDbm) || (freqMhz > 0 ? 17 : 0),
    syncWord: freqMhz === 0 ? "TCP" : protocol === "meshtastic" ? "0x2B" : "0x12",
    hardware: String(payload.hardware || "Custom Hardware").slice(0, 120),
    hops: 0,
    address: String(payload.address || "").slice(0, 128),
    lastSeen: new Date().toISOString(),
    notes: String(payload.notes || "").slice(0, 600),
    linksTo: [],
  };
}

document.getElementById("add-node-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const payload = Object.fromEntries(fd.entries());
  const errEl = document.getElementById("add-node-error");
  errEl.classList.add("hidden");

  if (state.publicReadOnly) {
    try {
      const localNode = buildBrowserLocalNode(payload);
      state.localNodes.push(localNode);
      saveLocalBrowserNodes();
      addModal.close();
      e.target.reset();
      applyFiltersAndRender();
      openInspector(localNode);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    }
    return;
  }

  const res = await fetch("/api/custom-nodes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    errEl.textContent = data.error || "Failed to create node";
    errEl.classList.remove("hidden");
    return;
  }

  addModal.close();
  e.target.reset();
  await fetchNodes();
  if (data.node) openInspector(data.node);
});

document.getElementById("btn-import-export").addEventListener("click", () => {
  document.getElementById("import-status").classList.add("hidden");
  importModal.showModal();
});

function parseLocalGeoJsonOrSimple(raw) {
  const parsed = JSON.parse(raw);
  const features =
    parsed?.type === "FeatureCollection" && Array.isArray(parsed.features)
      ? parsed.features
      : parsed?.type === "Feature"
        ? [parsed]
        : [];
  const out = [];
  for (const f of features) {
    if (f?.geometry?.type !== "Point") continue;
    const [lon, lat, alt] = f.geometry.coordinates || [];
    out.push(
      buildBrowserLocalNode({
        ...(f.properties || {}),
        lat,
        lon,
        altitudeM: f.properties?.altitudeM ?? alt ?? 20,
      })
    );
  }
  return out;
}

document.getElementById("btn-run-import").addEventListener("click", async () => {
  const raw = document.getElementById("import-textarea").value;
  const statusEl = document.getElementById("import-status");
  const center = map.getCenter();

  if (state.publicReadOnly) {
    statusEl.classList.remove("hidden");
    try {
      const nodes = parseLocalGeoJsonOrSimple(raw);
      if (nodes.length === 0) {
        statusEl.textContent = "Public demo mode supports browser-local GeoJSON import (self-host for full server persistence).";
        return;
      }
      state.localNodes.push(...nodes);
      saveLocalBrowserNodes();
      statusEl.textContent = `Imported ${nodes.length} GeoJSON node(s) privately into your browser.`;
      applyFiltersAndRender();
    } catch {
      statusEl.textContent = "Public demo mode imports valid GeoJSON into your browser (self-host for server-side rnpath/feed import).";
    }
    return;
  }

  const res = await fetch("/api/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ raw, baseLat: center.lat, baseLon: center.lng }),
  });
  const data = await res.json();
  statusEl.classList.remove("hidden");

  if (!res.ok || !data.importedCount) {
    statusEl.textContent = data.error || `No valid nodes parsed (detected format: ${data.format || "unknown"}).`;
    return;
  }

  statusEl.textContent = `Imported ${data.importedCount} node(s) (${data.format}).`;
  await fetchNodes();
});

document.getElementById("btn-probe-rns").addEventListener("click", async () => {
  const metaEl = document.getElementById("local-rns-meta");
  metaEl.textContent = "Querying rnstatus & rnpath -t…";
  const res = await fetch("/api/rns/local");
  const data = await res.json();
  if (data.disabledInPublicMode) {
    metaEl.textContent = "Disabled on public hosted demo (available when self-hosting)";
    return;
  }
  if (!data.available) {
    metaEl.textContent = "Local rnsd CLI not installed on this host";
    return;
  }
  metaEl.textContent = `rnsd active (${data.parsedPaths?.length || 0} path entries)`;
  if (data.rnpath) {
    document.getElementById("import-textarea").value = data.rnpath;
  }
});

document.getElementById("btn-export-geojson").addEventListener("click", () => {
  const geojson = {
    type: "FeatureCollection",
    features: state.filteredNodes.map((n) => ({
      type: "Feature",
      id: n.id,
      geometry: {
        type: "Point",
        coordinates: [n.lon, n.lat, n.altitudeM || 0],
      },
      properties: { ...n },
    })),
  };

  const blob = new Blob([JSON.stringify(geojson, null, 2)], {
    type: "application/geo+json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `bifrost-mesh-nodes-${new Date().toISOString().slice(0, 10)}.geojson`;
  a.click();
  URL.revokeObjectURL(url);
});

// Boot
async function boot() {
  loadLocalBrowserNodes();
  try {
    const health = await fetch("/api/health").then((r) => r.json());
    state.publicReadOnly = Boolean(health.publicReadOnly);
    if (state.publicReadOnly) {
      const metaEl = document.getElementById("local-rns-meta");
      if (metaEl) metaEl.textContent = "Self-hosted mode only (disabled on public demo)";
    }
  } catch {
    // Ignore health fetch error
  }
  await fetchNodes();
}

boot().catch((err) => {
  console.error("Initial load failed:", err);
});
