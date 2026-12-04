import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  calculateLinkBudget,
  getRegulatoryProfile,
  loraSensitivityDbm,
  freeSpacePathLossDb,
  fresnelMidpointRadiusM,
  radioHorizonKm,
} from "../lib/rf.mjs";
import { MeshStore, parseImportedData } from "../lib/sources.mjs";
import { createAppServer } from "../server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

describe("RF Physics & Regional Spectrum Rules", () => {
  it("calculates Vellinge -> Malmö link budget within 14–17 km and positive margin", () => {
    const budget = calculateLinkBudget({
      lat1: 55.4712,
      lon1: 13.0195,
      lat2: 55.6132,
      lon2: 12.9765,
      freqMhz: 869.525,
      bwKhz: 125,
      sf: 9,
      txPowerDbm: 17,
    });

    assert.ok(budget.distanceKm >= 14 && budget.distanceKm <= 17, `Expected 14-17 km, got ${budget.distanceKm}`);
    assert.ok(budget.marginDb > 0, `Expected positive margin, got ${budget.marginDb}`);
    assert.equal(budget.regulatoryA.status, "open");
    assert.equal(budget.regulatoryB.status, "open");
    assert.ok(budget.fresnelMidpointM > 10);
    assert.ok(budget.horizonKm > 25);
  });

  it("returns open regulatory profile for Skåne and restricted for Dubai", () => {
    const skane = getRegulatoryProfile(55.4712, 13.0195);
    assert.equal(skane.status, "open");
    assert.match(skane.authority, /ETSI/i);

    const dubai = getRegulatoryProfile(25.0888, 55.1489);
    assert.equal(dubai.status, "restricted");
    assert.match(dubai.authority, /TDRA/i);

    const us = getRegulatoryProfile(37.7749, -122.4194);
    assert.equal(us.status, "open");
    assert.match(us.authority, /FCC/i);

    const uk = getRegulatoryProfile(51.5074, -0.1278);
    assert.equal(uk.status, "open");
    assert.match(uk.authority, /Ofcom/i);

    const jp = getRegulatoryProfile(35.6762, 139.6503);
    assert.equal(jp.status, "open");
    assert.match(jp.authority, /TELEC/i);

    const au = getRegulatoryProfile(-33.8688, 151.2093);
    assert.equal(au.status, "open");
    assert.match(au.authority, /ACMA/i);

    const india = getRegulatoryProfile(19.076, 72.8777);
    assert.equal(india.status, "open");
    assert.match(india.authority, /WPC/i);
  });

  it("computes Semtech SX1262 sensitivity, FSPL, Fresnel, and radio horizon accurately", () => {
    const sens = loraSensitivityDbm(9, 125);
    assert.ok(sens < -128 && sens > -131, `Unexpected SF9/125kHz sensitivity: ${sens}`);
    assert.ok(freeSpacePathLossDb(10, 869.525) > 110);
    assert.ok(fresnelMidpointRadiusM(10, 869.525) > 25);
    assert.ok(radioHorizonKm(25, 25) > 40);
  });
});

describe("Payload Parsers & Normalizers (parseImportedData)", () => {
  it("parses GeoJSON FeatureCollection", () => {
    const geojson = JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [13.02, 55.47, 30] },
          properties: {
            id: "bifrost-test-geo",
            name: "GeoJSON Test Relay",
            protocol: "rns",
            role: "repeater",
            freqMhz: 869.525,
          },
        },
      ],
    });
    const res = parseImportedData(geojson);
    assert.equal(res.format, "geojson");
    assert.equal(res.nodes.length, 1);
    assert.equal(res.nodes[0].lat, 55.47);
    assert.equal(res.nodes[0].lon, 13.02);
    assert.equal(res.nodes[0].protocol, "rns");
  });

  it("parses MeshCore payload with adv_lat/adv_lon and Hz normalization", () => {
    const mc = JSON.stringify([
      {
        public_key: "4a92f1e08c73ff",
        adv_name: "Malmo-MC-Test",
        adv_lat: 55.5635,
        adv_lon: 12.9768,
        type: 2,
        params: { freq: 869525000, bw: 62500, sf: 10 },
      },
    ]);
    const res = parseImportedData(mc);
    assert.equal(res.format, "meshcore");
    assert.equal(res.nodes.length, 1);
    assert.equal(res.nodes[0].role, "repeater");
    assert.equal(res.nodes[0].freqMhz, 869.525);
    assert.equal(res.nodes[0].bwKhz, 62.5);
    assert.equal(res.nodes[0].syncWord, "0x12");
  });

  it("parses Meshtastic payload with 1e7 integer coordinates and object-keyed map", () => {
    const mt = JSON.stringify({
      "!a28f4c10": {
        long_name: "Skane LongFast Router",
        short_name: "SKN1",
        role_name: "ROUTER",
        position: { latitudeI: 555955000, longitudeI: 130038000, altitude: 58 },
      },
    });
    const res = parseImportedData(mt);
    assert.equal(res.format, "meshtastic");
    assert.equal(res.nodes.length, 1);
    assert.equal(res.nodes[0].protocol, "meshtastic");
    assert.equal(res.nodes[0].role, "router");
    assert.equal(res.nodes[0].syncWord, "0x2B");
    assert.ok(Math.abs(res.nodes[0].lat - 55.5955) < 0.001);
    assert.ok(Math.abs(res.nodes[0].lon - 13.0038) < 0.001);
  });

  it("parses rnpath -t output lines", () => {
    const rnpath = [
      "<a94c1f7e28b0d39104e85c6b12f90a3d> is 1 hop away via <3d81e5c2a0f4917b62c8e14a9d0b5e21> on RNodeInterface[Skane]",
      "<7c2f90e4b1a3d85c4e6f012a98b7c4d0> is 2 hops away via <3d81e5c2a0f4917b62c8e14a9d0b5e21> on TCPClientInterface[rmap.world]",
    ].join("\n");
    const res = parseImportedData(rnpath);
    assert.equal(res.format, "rnpath");
    assert.equal(res.nodes.length, 2);
    assert.equal(res.nodes[0].protocol, "rns");
    assert.equal(res.nodes[0].role, "repeater");
    assert.equal(res.nodes[1].role, "backbone");
  });

  it("parses rmap.world ?json=1 format with string MHz/kHz units", () => {
    const rmap = JSON.stringify({
      node_count: 1,
      nodes: [
        {
          hash: "36ebf40b329f3d75e652bc35f3a1511e",
          node_type: "RNode_LoRa",
          iface_type: "RNodeInterface",
          display_name: "Gothenburg SE Public RNode LoRa",
          lat: 57.714,
          lon: 11.917,
          frequency: "869.431 MHz",
          bandwidth: "62.5 kHz",
          spreading_factor: 7,
          coding_rate: 5,
          altitude: 30,
        },
      ],
    });
    const res = parseImportedData(rmap);
    assert.equal(res.format, "rmap");
    assert.equal(res.nodes.length, 1);
    assert.equal(res.nodes[0].freqMhz, 869.431);
    assert.equal(res.nodes[0].bwKhz, 62.5);
    assert.equal(res.nodes[0].sf, 7);
    assert.equal(res.nodes[0].cr, "4/5");
    assert.equal(res.nodes[0].role, "repeater");
  });
});

describe("HTTP REST API & Asgaard MCP JSON-RPC 2.0", () => {
  let server;
  let baseUrl;
  let tmpDir;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "bifrost-mesh-test-"));
    const store = new MeshStore({
      seedPath: path.join(REPO_ROOT, "data", "seed-nodes.json"),
      customPath: path.join(tmpDir, "custom-nodes.json"),
    });
    await store.init();
    server = createAppServer({ store, publicDir: path.join(REPO_ROOT, "public") });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("serves GET /api/health, GET /api/nodes, and GET /api/link-check", async () => {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.status, "ok");
    assert.equal(health.app, "bifrost-mesh-map");
    assert.equal(health.mcp, "/api/mcp");

    const nodes = await fetch(`${baseUrl}/api/nodes`).then((r) => r.json());
    assert.ok(nodes.count >= 18, `Expected seed nodes >= 18, got ${nodes.count}`);
    assert.ok(nodes.feeds.rmap);

    const link = await fetch(
      `${baseUrl}/api/link-check?lat1=55.4712&lon1=13.0195&lat2=55.6132&lon2=12.9765&freqMhz=869.525&bwKhz=125&sf=9&txPowerDbm=17`
    ).then((r) => r.json());
    assert.ok(link.distanceKm >= 14 && link.distanceKm <= 17);
    assert.ok(link.marginDb > 0);
    assert.equal(link.regulatoryA.status, "open");
  });

  it("supports POST /api/custom-nodes and DELETE /api/custom-nodes/:id", async () => {
    const createRes = await fetch(`${baseUrl}/api/custom-nodes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Bifrost-Test-Tower",
        protocol: "rns",
        role: "repeater",
        lat: 55.5123,
        lon: 13.0456,
        freqMhz: 869.525,
        hardware: "VENTUNO Q + RAK4631",
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.node.id.startsWith("custom-"));

    const delRes = await fetch(
      `${baseUrl}/api/custom-nodes/${encodeURIComponent(created.node.id)}`,
      { method: "DELETE" }
    );
    assert.equal(delRes.status, 200);

    const delMissing = await fetch(
      `${baseUrl}/api/custom-nodes/${encodeURIComponent(created.node.id)}`,
      { method: "DELETE" }
    );
    assert.equal(delMissing.status, 404);
  });

  it("supports Asgaard MCP initialize, tools/list (5 tools), and tools/call find_nearby_nodes in Dubai", async () => {
    const init = await fetch(`${baseUrl}/api/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-05" },
      }),
    }).then((r) => r.json());
    assert.equal(init.result.protocolVersion, "2025-11-05");
    assert.equal(init.result.serverInfo.name, "bifrost-mesh-map");

    const list = await fetch(`${baseUrl}/api/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    }).then((r) => r.json());
    assert.equal(list.result.tools.length, 5);
    const toolNames = list.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, [
      "list_nodes",
      "find_nearby_nodes",
      "calculate_rf_link",
      "add_custom_node",
      "get_feed_status",
    ]);

    const nearby = await fetch(`${baseUrl}/api/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "find_nearby_nodes",
          arguments: { lat: 25.09, lon: 55.15, radiusKm: 120 },
        },
      }),
    }).then((r) => r.json());

    const parsed = JSON.parse(nearby.result.content[0].text);
    assert.equal(parsed.regulatory.status, "restricted");
    assert.ok(parsed.count >= 4, `Expected >= 4 UAE seed nodes within 120 km, got ${parsed.count}`);
    assert.equal(parsed.nodes[0].id, "bifrost-ae-marina-core");
  });

  it("enforces PUBLIC_READONLY write locks and disables local rnsd probing", async () => {
    const roStore = new MeshStore({
      seedPath: path.join(REPO_ROOT, "data", "seed-nodes.json"),
      customPath: path.join(tmpDir, "ro-custom-nodes.json"),
    });
    await roStore.init();
    const roServer = createAppServer({
      store: roStore,
      publicDir: path.join(REPO_ROOT, "public"),
      publicReadOnly: true,
    });
    await new Promise((resolve) => roServer.listen(0, "127.0.0.1", resolve));
    const roBase = `http://127.0.0.1:${roServer.address().port}`;

    try {
      const health = await fetch(`${roBase}/api/health`).then((r) => r.json());
      assert.equal(health.publicReadOnly, true);

      const postCustom = await fetch(`${roBase}/api/custom-nodes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Spam", protocol: "rns", lat: 55.5, lon: 13.0 }),
      });
      assert.equal(postCustom.status, 403);

      const postImport = await fetch(`${roBase}/api/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ raw: "[]" }),
      });
      assert.equal(postImport.status, 403);

      const localRns = await fetch(`${roBase}/api/rns/local`).then((r) => r.json());
      assert.equal(localRns.available, false);
      assert.equal(localRns.disabledInPublicMode, true);

      const mcpWrite = await fetch(`${roBase}/api/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: {
            name: "add_custom_node",
            arguments: { name: "Blocked", protocol: "rns", lat: 55.5, lon: 13.0 },
          },
        }),
      }).then((r) => r.json());
      assert.equal(mcpWrite.result.isError, true);
    } finally {
      await new Promise((resolve) => roServer.close(resolve));
    }
  });
});
