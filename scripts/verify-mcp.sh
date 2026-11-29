#!/usr/bin/env bash
# Smoke-test a running HealthForge instance end-to-end over MCP.
#   scripts/verify-mcp.sh [base-url]   (default http://localhost:8091)
set -euo pipefail

BASE="${1:-http://localhost:8091}"
MCP="$BASE/mcp"
HDRS=(-H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H 'mcp-protocol-version: 2025-06-18')

json_of() { tr -d '\r' | grep '^data:' | head -1 | sed 's/^data: //'; }

echo "==> initialize"
INIT=$(curl -sf -X POST "$MCP" "${HDRS[@]}" -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"verify-mcp","version":"0.0.0"}}}' | json_of)
echo "$INIT" | grep -q '"serverInfo"' && echo "    ok: $(echo "$INIT" | grep -o '"name": *"healthforge"' | head -1)"

echo "==> tools/list"
TOOLS=$(curl -sf -X POST "$MCP" "${HDRS[@]}" -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | json_of)
echo "$TOOLS" | grep -q '"get_app_info"' || { echo "MISSING TOOL: get_app_info"; exit 1; }
echo "    ok: placeholder tool present (the real Coach tools land in P2)"

echo "==> get_app_info"
INFO=$(curl -sf -X POST "$MCP" "${HDRS[@]}" -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_app_info","arguments":{}}}' | json_of)
# the payload is JSON pretty-printed inside the tool result's text string —
# strip the escape backslashes so the assertions see plain JSON
INFO_PLAIN=$(echo "$INFO" | sed 's/\\//g')
echo "$INFO_PLAIN" | grep -q '"name": *"healthforge"' || { echo "CALL FAILED: $INFO"; exit 1; }
echo "    ok: app info returned ($(echo "$INFO_PLAIN" | grep -o '"appUrl": *"[^"]*"' | head -1))"

echo
echo "All checks passed against $BASE"
