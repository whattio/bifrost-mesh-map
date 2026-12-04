# Security Policy

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately via:
- **GitHub Security Advisories** ("Report a vulnerability" in the Security tab of this repository), or
- **Email:** `security@whatt.io` (or `info@whatt.io` with subject `[SECURITY] bifrost-mesh-map`)

Please include:
1. Affected version / commit SHA
2. Reproduction steps or proof of concept
3. Potential impact (especially any air-gap egress bypass, MCP tool injection, SSRF in feed fetchers, or static file-path traversal)

We aim to acknowledge reports within **48 hours** and provide a remediation timeline within **5 business days**.

## Sovereign & Air-Gap Security Invariants

This application is designed to run inside air-gapped environments and Asgaard Sovereign Enclaves:
- No silent outbound telemetry or phone-home requests.
- Public RF mesh feeds are fetched only when explicitly triggered via `POST /api/feeds/refresh` (UI "Sync Live Feeds").
- Strict input validation on all `/api/mcp` JSON-RPC tool arguments and static path traversal protection in `server.mjs`.
- Custom sovereign nodes and imported `rnpath -t` tables are stored locally in `data/custom-nodes.json` and never transmitted externally.
