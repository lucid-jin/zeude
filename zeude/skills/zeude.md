---
name: zeude
description: Open Zeude dashboard (auto-login)
allowed-tools: Bash, Read
---

Open the Zeude monitoring dashboard in your browser with automatic authentication.

## Steps

1. **Read Agent Key**
   - Read the agent key from `~/.zeude/credentials`
   - The file contains `agent_key=zd_xxxxxxxx`

2. **Get Dashboard URL**
   - Read the server URL from `~/.zeude/config`
   - Look for `dashboard_url=` line, default to `http://localhost:3000`

3. **Request One-Time Token**
   - POST to `{dashboard_url}/api/auth/ott` with JSON body: `{"agentKey": "<agent_key>"}`
   - Extract the `token` from the response

4. **Open Browser**
   - Open `{dashboard_url}/auth?ott={token}` in the default browser
   - Use `open` on macOS, `xdg-open` on Linux, or `start` on Windows

## Example Bash Commands

```bash
# Read agent key
AGENT_KEY=$(grep "^agent_key=" ~/.zeude/credentials | cut -d'=' -f2)

# Read dashboard URL (with default)
DASHBOARD_URL=$(grep "^dashboard_url=" ~/.zeude/config 2>/dev/null | cut -d'=' -f2)
DASHBOARD_URL=${DASHBOARD_URL:-http://localhost:3000}

# Get OTT
OTT=$(curl -s -X POST "$DASHBOARD_URL/api/auth/ott" \
  -H "Content-Type: application/json" \
  -d "{\"agentKey\": \"$AGENT_KEY\"}" | jq -r '.token')

# Open browser
open "$DASHBOARD_URL/auth?ott=$OTT"
```

Execute these steps now using bash commands. If any step fails, explain the error to the user.
