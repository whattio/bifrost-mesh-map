// Asgaard MCP JSON-RPC 2.0 handler (protocolVersion: "2025-11-05")

import {
  calculateLinkBudget,
  getRegulatoryProfile,
  haversineKm,
} from "./rf.mjs";

const PROTOCOL_VERSION = "2025-11-05";
const SERVER_INFO = {
  name: "bifrost-mesh-map",
  version: "1.1.0",
};

const TOOLS = [
  {
    name: "list_nodes",
    description:
      "List Reticulum (RNS), MeshCore, and Meshtastic nodes with optional protocol, role, search query, and limit filters.",
    inputSchema: {
      type: "object",
      properties: {
        protocol: {
          type: "string",
          enum: ["all", "rns", "meshcore", "meshtastic"],
          description: "Filter by mesh protocol",
        },
        role: {
          type: "string",
          description: "Filter by node role (gateway, backbone, repeater, router, room_server, sensor, client)",
        },
        search: {
          type: "string",
          description: "Search substring matched against name, hardware, frequency, address, or notes",
        },
        limit: {
          type: "number",
          description: "Maximum number of nodes to return (default 100)",
        },
      },
    },
  },
  {
    name: "find_nearby_nodes",
    description:
      "Find mesh nodes within radiusKm of a WGS84 coordinate, sorted by distance, along with the regional spectrum regulatory profile.",
    inputSchema: {
      type: "object",
      required: ["lat", "lon"],
      properties: {
        lat: { type: "number", description: "Latitude in decimal degrees" },
        lon: { type: "number", description: "Longitude in decimal degrees" },
        radiusKm: {
          type: "number",
          description: "Search radius in kilometers (default 50)",
        },
        protocol: {
          type: "string",
          enum: ["all", "rns", "meshcore", "meshtastic"],
        },
      },
    },
  },
  {
    name: "calculate_rf_link",
    description:
      "Calculate an A -> B LoRa RF link budget including Haversine distance, bearing, FSPL, Fresnel midpoint radius, radio horizon, sensitivity, margin, verdict, and regional spectrum profiles.",
    inputSchema: {
      type: "object",
      required: ["lat1", "lon1", "lat2", "lon2"],
      properties: {
        lat1: { type: "number" },
        lon1: { type: "number" },
        lat2: { type: "number" },
        lon2: { type: "number" },
        freqMhz: { type: "number", description: "Carrier frequency in MHz (default 869.525)" },
        bwKhz: { type: "number", description: "LoRa bandwidth in kHz (default 125)" },
        sf: { type: "number", description: "Spreading factor 7..12 (default 9)" },
        txPowerDbm: { type: "number", description: "Transmit power in dBm (default 17)" },
      },
    },
  },
  {
    name: "add_custom_node",
    description:
      "Create and persist a custom sovereign mesh node in data/custom-nodes.json (disabled on public read-only instances).",
    inputSchema: {
      type: "object",
      required: ["name", "lat", "lon", "protocol"],
      properties: {
        name: { type: "string" },
        lat: { type: "number" },
        lon: { type: "number" },
        protocol: { type: "string", enum: ["rns", "meshcore", "meshtastic"] },
        role: { type: "string" },
        freqMhz: { type: "number" },
        hardware: { type: "string" },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "get_feed_status",
    description:
      "Return live sync status, counts, timestamps, and error states for all public RF mesh feeds.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

function jsonRpcError(id, code, message) {
  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message },
  };
}

function toolResult(id, data, isError = false) {
  return {
    jsonrpc: "2.0",
    id,
    result: {
      content: [
        {
          type: "text",
          text: JSON.stringify(data, null, 2),
        },
      ],
      ...(isError ? { isError: true } : {}),
    },
  };
}

export async function handleMcpRequest(payload, store, { readOnly = false } = {}) {
  if (!payload || typeof payload !== "object" || payload.jsonrpc !== "2.0" || !payload.method) {
    return jsonRpcError(payload?.id ?? null, -32600, "Invalid JSON-RPC 2.0 request");
  }

  const { id, method, params = {} } = payload;

  if (method === "notifications/initialized") {
    return null;
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: TOOLS },
    };
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments || {};

    try {
      if (toolName === "list_nodes") {
        const limit = Math.min(500, Math.max(1, Number(args.limit) || 100));
        const res = store.queryNodes({
          protocol: args.protocol || "all",
          role: args.role || "",
          q: args.search || "",
          limit,
        });
        return toolResult(id, {
          total: res.total,
          returned: res.count,
          nodes: res.nodes,
        });
      }

      if (toolName === "find_nearby_nodes") {
        const lat = Number(args.lat);
        const lon = Number(args.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          return toolResult(id, { error: "lat and lon are required numeric parameters" }, true);
        }
        const radiusKm = Number(args.radiusKm) > 0 ? Number(args.radiusKm) : 50;
        const candidates = store.listNodes({
          protocol: args.protocol || "all",
        });

        const matches = candidates
          .map((node) => ({
            ...node,
            distanceKm: Math.round(haversineKm(lat, lon, node.lat, node.lon) * 100) / 100,
          }))
          .filter((n) => n.distanceKm <= radiusKm)
          .sort((a, b) => a.distanceKm - b.distanceKm)
          .slice(0, 200);

        return toolResult(id, {
          origin: { lat, lon },
          radiusKm,
          regulatory: getRegulatoryProfile(lat, lon),
          count: matches.length,
          nodes: matches,
        });
      }

      if (toolName === "calculate_rf_link") {
        const required = ["lat1", "lon1", "lat2", "lon2"];
        for (const key of required) {
          if (!Number.isFinite(Number(args[key]))) {
            return toolResult(id, { error: `Missing numeric parameter: ${key}` }, true);
          }
        }
        const budget = calculateLinkBudget({
          lat1: Number(args.lat1),
          lon1: Number(args.lon1),
          lat2: Number(args.lat2),
          lon2: Number(args.lon2),
          freqMhz: args.freqMhz ?? 869.525,
          bwKhz: args.bwKhz ?? 125,
          sf: args.sf ?? 9,
          txPowerDbm: args.txPowerDbm ?? 17,
        });
        return toolResult(id, budget);
      }

      if (toolName === "add_custom_node") {
        if (readOnly) {
          return toolResult(
            id,
            {
              error:
                "Server persistence is disabled in PUBLIC_READONLY mode. Self-host via Docker or authenticate with x-admin-key.",
            },
            true
          );
        }
        if (
          !args.name ||
          !args.protocol ||
          !Number.isFinite(Number(args.lat)) ||
          !Number.isFinite(Number(args.lon))
        ) {
          return toolResult(id, { error: "name, lat, lon, and protocol are required" }, true);
        }
        const node = await store.addCustomNode({
          name: args.name,
          lat: Number(args.lat),
          lon: Number(args.lon),
          protocol: args.protocol,
          role: args.role || "gateway",
          freqMhz: args.freqMhz,
          hardware: args.hardware,
          notes: args.notes,
        });
        return toolResult(id, { created: true, node });
      }

      if (toolName === "get_feed_status") {
        return toolResult(id, {
          feeds: store.getFeedStatus(),
        });
      }

      return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
    } catch (err) {
      return toolResult(id, { error: err.message }, true);
    }
  }

  return jsonRpcError(id, -32601, `Method not found: ${method}`);
}
