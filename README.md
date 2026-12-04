<p align="left">
  <a href="https://whatt.io"><img src="./public/whattio-logo.svg" alt="whatt.io" height="32" /></a>
</p>

# Bifrost Mesh Map

> Unified RF operations map, LoRa link budget calculator, regional spectrum HUD, and Model Context Protocol (MCP) server for **Pure Reticulum (RNS)**, **MeshCore**, and **Meshtastic** networks — with zero external npm runtime dependencies.

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](./LICENSE)
[![Commercial License](https://img.shields.io/badge/Commercial_License-Available-gold.svg)](./COMMERCIAL-LICENSE.md)
[![MCP Ready](https://img.shields.io/badge/MCP-JSON--RPC_2025--11--05-00c853.svg)](#model-context-protocol-mcp)
[![Try Live Web App](https://img.shields.io/badge/Try_Live_Web_App-mesh.whattio.me-14b8a6.svg)](https://mesh.whattio.me)

[![Bifrost Mesh Map — Live Global Feeds Across Øresund & Skåne](./docs/screenshots/bifrost-mesh-map-live-global.jpg)](https://mesh.whattio.me)

*Live view on [mesh.whattio.me](https://mesh.whattio.me) (`v1.2.3`) with ~99,000 real-world RNS, MeshCore, and Meshtastic nodes, adaptive wireframe RF reach rings, unified Map Layers, and the EU ETSI EN 300 220 regional spectrum HUD.*

### More Screenshots

| Pure Reticulum (RNS) RF Planning View | Interactive Radio & Mesh Field Guide |
| :---: | :---: |
| [![Pure RNS RF Planning View](./docs/screenshots/bifrost-mesh-map-rns-clean.jpg)](https://mesh.whattio.me) | [![Long-Range Radio & Sovereign Mesh Field Guide](./docs/screenshots/bifrost-mesh-map-field-guide.jpg)](https://mesh.whattio.me) |
| *Clean Reticulum planning view with translucent RF reach circles and cross-strait links.* | *Built-in searchable RF glossary, protocol comparison, radio history, and the whatt.io BIFROST story.* |

---

## Ways to Use Bifrost Mesh Map

| Mode | Availability | Best For |
| :--- | :--- | :--- |
| **Free Web App (Live)** | [mesh.whattio.me](https://mesh.whattio.me) · [apps.whattio.me/apps/bifrost-mesh-map/](https://apps.whattio.me/apps/bifrost-mesh-map/) | Instant browser tryout with live public RF feeds and MCP endpoint. |
| **Free Self-Hosted (Docker / Node 20+)** | `docker compose up` or `npm start` | Air-gapped servers, local workstations, Raspberry Pi, and edge appliances (`x86_64`, `arm64`, Ventuno Q). |
| **Open Source Code (GitHub)** | This repository (**AGPLv3**) | Auditing, forking, contributing new RF/spectrum rules, and integrating via MCP. |
| **Asgaard Agentic OS** | [asgaard.whattio.me](https://asgaard.whattio.me) | Multi-agent orchestration (Heimdal & Bot Council), sovereign enclaves, and enterprise deployments. |

> Need proprietary embedding or commercial deployment without AGPLv3 copyleft obligations? See [Commercial Licensing](./COMMERCIAL-LICENSE.md) or [Asgaard Agentic OS](https://asgaard.whattio.me).

---

## Key Features

- **Unified Multi-Protocol Map (Zero API Keys):** Visualizes **Pure RNS** (`#14b8a6`), **MeshCore** (`#f59e0b`), and **Meshtastic** (`#38bdf8`) nodes on one Leaflet map with keyless **Dark OSM**, **OpenTopoMap RF Terrain**, **OSM Light**, and **Esri Satellite** basemaps.
- **Interactive A → B LoRa Link Budget Calculator:** Click any two nodes or map coordinates to compute Haversine distance, true bearing, Free-Space Path Loss (FSPL), 1st Fresnel zone midpoint radius, 4/3 Earth radio horizon, Semtech SX1262 receiver sensitivity, link margin, and verdict.
- **Regional Spectrum Compliance HUD:** Built-in awareness for **EU ETSI EN 300 220** (869.525 MHz @ 27 dBm 10% DC / 868.0–868.6 MHz @ 14 dBm 1% DC), **UAE TDRA** (868 MHz restricted; 433 MHz & 2.4 GHz SX1280 guidance), and **FCC Part 15.247** (US915).
- **Resilient Live Feed Aggregation & Local RNS CLI Ingestion:** On-demand concurrent fetchers for `rmap.world`, `map.meshcore.dev`, `meshtastic.liamcottle.net`, and `meshmap.net`, plus GeoJSON / MeshCore / Meshtastic (`1e7` coords) / `rnpath -t` import and local `rnstatus` probing.
- **RNS & Bridge Config Generator:** One-click copyable `RNodeInterface`, `TCPClientInterface`, and `scottrhoyt/rns-meshcore-interface` configuration snippets in the Node Inspector.
- **Native Model Context Protocol (MCP):** Exposes structured RF operations tools over HTTP JSON-RPC 2.0 at `/api/mcp` for autonomous AI agents.

---

## Quick Start (Standalone — Zero External Dependencies)

### Docker Compose

```bash
git clone https://github.com/whattio/bifrost-mesh-map.git
cd bifrost-mesh-map
cp .env.example .env
docker compose up --build
```

### Node.js (20+ / 22+)

```bash
git clone https://github.com/whattio/bifrost-mesh-map.git
cd bifrost-mesh-map
npm start
```

Open `http://localhost:3868` in your browser. A toggleable synthetic planning seed dataset (Skåne/Øresund, Dubai/UAE, and `rmap.world`) is preloaded out of the box so the app works immediately offline.

### Run Automated Tests

```bash
npm test
```

---

## REST API

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service & MCP health status |
| `GET` | `/api/nodes` | Query nodes (`seed`, `protocol`, `role`, `q`, `bbox`) |
| `GET` | `/api/feeds` | Current sync status, counts, timestamps, and errors for all 4 feeds |
| `POST` | `/api/feeds/refresh` | Trigger live sync (`{ "feeds": ["rmap", "meshcore"] }` or all) |
| `POST` | `/api/custom-nodes` | Create and persist a custom sovereign node in `data/custom-nodes.json` |
| `DELETE` | `/api/custom-nodes/:id` | Delete a custom or imported node |
| `POST` | `/api/import` | Import GeoJSON, MeshCore JSON, Meshtastic JSON, or `rnpath -t` lines |
| `GET` | `/api/link-check` | Compute A → B LoRa link budget + regulatory profiles |
| `GET` | `/api/rns/local` | Probe host `rnstatus` and `rnpath -t` if installed |
| `POST` | `/api/mcp` | Asgaard MCP JSON-RPC 2.0 endpoint (`2025-11-05`) |

---

## Model Context Protocol (MCP)

`Bifrost Mesh Map` exposes a Streamable HTTP JSON-RPC 2.0 MCP endpoint at:

```text
POST http://localhost:3868/api/mcp
```

### Exposed Tools

| Tool Name | Purpose |
| :--- | :--- |
| `list_nodes` | Filter RNS, MeshCore, and Meshtastic nodes by protocol, role, search text, and limit |
| `find_nearby_nodes` | Find nodes within `radiusKm` sorted by Haversine distance + regional spectrum profile |
| `calculate_rf_link` | Compute full A → B LoRa link budget, Fresnel radius, horizon, and regulatory status |
| `add_custom_node` | Create and persist a custom sovereign mesh node |
| `get_feed_status` | Return sync status, counts, and error diagnostics for public RF directories |

### Quick Smoke Test

```bash
curl -s -X POST http://localhost:3868/api/mcp \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-05"}}'

curl -s -X POST http://localhost:3868/api/mcp \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

---

## Standalone (Free) vs. Asgaard Agentic OS

> **Asgaard is the Sovereign Agentic OS & MCP Fabric that turns any open-source app into an agent-driven, DPP-connected workspace citizen—running on hardware you own.** Built by **whatt.io** with a core focus on **Digital Product Passports (DPP)** and **Product Content Management (PCM)**, it unifies EU ESPR compliance, structured product content, and autonomous multi-agent workflows across your own infrastructure.

| Capability | Standalone (This Repo — Free AGPLv3) | Inside **Asgaard Agentic OS** (Commercial) |
| :--- | :---: | :---: |
| Full Web UI & Local Docker Deployment | ✅ | ✅ |
| Native `/api/mcp` Tool Server | ✅ | ✅ |
| Planning Seed & On-Demand Public Feeds | ✅ | ✅ |
| Heimdal & Bot Council Orchestration | — | ✅ |
| Sovereign Enclave (CUDA / Ventuno Q / Spark Fleet) | — | ✅ |

Learn more at **[asgaard.whattio.me](https://asgaard.whattio.me)** · Try free hosted apps at **[whattio.app](https://whattio.app)**.

---

## License & Contributing

We welcome community PRs for new regional spectrum profiles, terrain/elevation LOS profiles, offline vector tiles, and protocol adapters!

- **Open Source:** [GNU AGPLv3](./LICENSE)
- **Commercial / OEM / SaaS License:** [COMMERCIAL-LICENSE.md](./COMMERCIAL-LICENSE.md)
- **Third-Party Notices:** [NOTICE](./NOTICE)
- **Security Policy:** [SECURITY.md](./SECURITY.md)
- **Contributing:** Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.
