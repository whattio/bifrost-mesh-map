# Contributing to Bifrost Mesh Map

Thank you for contributing to the **whatt.io / Asgaard** open-source ecosystem!

## Licensing & Contributor License Agreement (CLA)

This project is dual-licensed under **GNU AGPLv3** and a **Commercial License** (see [`COMMERCIAL-LICENSE.md`](./COMMERCIAL-LICENSE.md)).

- Before we can merge any external pull request, you must sign our **Contributor License Agreement (CLA)** via the automated PR check.
- You retain copyright to your contributions while granting **Asgaard Technology / whatt.io** the rights necessary to distribute your contribution under both AGPLv3 and our commercial license.

## Contribution Guidelines

1. **Keep it sovereign & zero-dependency:** Keep the Node.js backend free of external npm runtime dependencies so Docker images remain small and run cleanly on `x86_64`, `arm64`, and edge appliances (including offline/air-gapped enclaves).
2. **Preserve MCP compatibility:** Any new core capability should be exposed cleanly via `POST /api/mcp` (JSON-RPC 2.0, `protocolVersion: "2025-11-05"`) with strict input/output JSON schemas and unit tests.
3. **Zero secrets or real private infrastructure:** Never commit `.env` files, private LAN IPs, operator private keys, or real personal/customer locations. Use only synthetic fixtures in tests and seed files.
4. **Third-party dependencies:** Only add browser or optional dependencies with AGPLv3-compatible open-source licenses and update [`NOTICE`](./NOTICE) if attribution is required.

## Ideas for Community Contributions

- Additional regional spectrum compliance profiles in `lib/rf.mjs` (UK Ofcom, AU915, JP920, IN865, KR920, etc.)
- Optional terrain elevation profile / LOS obstruction checks for the A → B Link Calculator
- Self-hosted offline PMTiles / OpenFreeMap vector tile mode for 100% air-gapped deployments
- Optional live MQTT ingestion worker (`lib/mqtt.mjs`, gated by `ENABLE_MQTT=true`) for regional Meshtastic/MeshCore brokers
- Additional Reticulum (`rnstatus` / `rnpath`) and MeshCore config exporters

## Pull Request Checklist

- [ ] `npm test` passes with zero failures.
- [ ] `docker compose up --build` starts cleanly with default `.env.example` values.
- [ ] `/api/mcp` smoke test passes (`initialize` and `tools/list`).
- [ ] `asgaard.app.json` remains valid JSON and reflects any new ports/egress/contracts.
- [ ] CLA check is signed and green.
