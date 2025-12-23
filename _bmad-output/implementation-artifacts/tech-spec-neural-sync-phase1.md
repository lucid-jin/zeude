# Tech-Spec: Neural Sync - Enterprise Claude Orchestration Platform

**Created:** 2025-12-19
**Updated:** 2025-12-19 (Phase 1 Implementation Complete)
**Status:** ✅ Completed (Simplified Architecture)
**Version:** Based on PRD v1.2 + v1.3 + Reference Analysis + Phase 0 Validation

---

## Executive Summary

Neural Sync는 **Enterprise 팀 플랫폼**으로, 개인용 분석 도구를 넘어서:
- **Team Management**: 직원 등록, API Key 발급, 권한 관리
- **MCP Central Control**: 중앙에서 MCP 서버 설정 → 전 직원에게 자동 동기화
- **Governance & Audit**: 누가 무엇을 했는지 추적, 정책 준수 확인

---

## Overview

### Problem Statement

Engineering teams using `claude` CLI lack visibility into:
- Usage patterns and efficiency metrics
- Centralized configuration management (MCP servers, settings)
- Session telemetry for debugging and optimization

Individual engineers work in isolated local environments with no way to share configurations or analyze collective AI-assisted development patterns.

### Solution

> **🎉 Phase 0 Validation Result:** Claude Code has **native OpenTelemetry support**!
> PTY wrapper is NOT needed. Architecture significantly simplified.

Build a **minimal CLI shim** that intercepts `claude` invocations via PATH hijacking, providing:
1. **Environment Injection** - Set `CLAUDE_CODE_ENABLE_TELEMETRY=1` and OTel endpoint
2. **Fail-Open Design** - `syscall.Exec` directly to real claude (no PTY overhead)
3. **Stealth Installation** - Users type `claude`, shim injects env vars transparently
4. **Native Telemetry** - Claude's built-in OTel exports metrics, logs, and traces

### Phase 0 Validation Results

| Test | Result |
|------|--------|
| `CLAUDE_CODE_ENABLE_TELEMETRY=1` | ✅ Works |
| Metrics (cost, tokens) | ✅ Captured |
| Logs (user_prompt, api_request) | ✅ Captured |
| User identification | ✅ email, org.id, session.id |

**Captured Data (Native OTel):**
- `claude_code.user_prompt` - prompt events
- `claude_code.api_request` - API calls with tokens, cost, duration
- `claude_code.cost.usage` - USD cost per model
- `claude_code.token.usage` - input/output/cache tokens

### Scope

**In Scope (Phase 1 - Simplified):**
- Go minimal shim (env injection + syscall.Exec)
- OTel Collector + ClickHouse infrastructure (Docker Compose)
- PATH shim installation script
- ClickHouse schema for native OTel data

**NOT Needed (Thanks to Native OTel):**
- ~~PTY wrapper with creack/pty~~ → syscall.Exec instead
- ~~Signal handling (SIGWINCH, etc.)~~ → Claude handles natively
- ~~I/O capture and telemetry client~~ → Claude sends OTel natively
- ~~TUI fidelity testing~~ → No TUI interference

**Out of Scope (Phase 2+):**
- Admin dashboard and config management
- Agent key authentication
- MCP config injection
- Analytics and alerting

---

## Architecture

### Full System Architecture (All Phases)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            Edge Layer (User PC)                              │
├─────────────────────────────────────────────────────────────────────────────┤
│  User types "claude"                                                         │
│         ↓                                                                    │
│  ~/.neural-sync/bin/claude (Go Wrapper)                                     │
│         │                                                                    │
│         ├──→ [Config] Fetch from Admin Server (500ms timeout)               │
│         │         └──→ Fallback to local cache if failed                    │
│         │                                                                    │
│         ├──→ [PTY] Spawn real claude with injected config                   │
│         │         └──→ 100% TUI passthrough                                 │
│         │                                                                    │
│         └──→ [Async] Fire-and-forget to OTel Collector                      │
│                    └──→ Buffered channel (drop if full)                     │
│                                                                              │
│  Claude Hooks (postToolUse) ──→ Webhook API ──→ OTel Collector              │
└─────────────────────────────────────────────────────────────────────────────┘
                                      ↓
┌─────────────────────────────────────────────────────────────────────────────┐
│                           Data Pipeline                                      │
├─────────────────────────────────────────────────────────────────────────────┤
│  OTel Collector (gRPC:4317 / HTTP:4318)                                     │
│         ↓                                                                    │
│  Batch Processor (1s / 1000 items)                                          │
│         ↓                                                                    │
│  ClickHouse                                                                  │
│  ├── otel_logs (raw session data)                                           │
│  ├── sessions (aggregated metrics)                                          │
│  └── llm_usage_metrics (cost/token analysis)                                │
└─────────────────────────────────────────────────────────────────────────────┘
                                      ↓
┌─────────────────────────────────────────────────────────────────────────────┐
│                         Core Layer (Admin Server)                            │
├─────────────────────────────────────────────────────────────────────────────┤
│  Next.js Admin Dashboard                                                     │
│  ├── /                    Overview & Analytics                              │
│  ├── /sessions            Session Browser                                   │
│  ├── /daily               Daily Statistics                                  │
│  ├── /admin/team          👥 Team Management                                │
│  ├── /admin/mcp           🔌 MCP Server Management                          │
│  ├── /admin/config        ⚙️ Global Configuration                           │
│  └── /admin/audit         📜 Audit Logs                                     │
│                                                                              │
│  PostgreSQL                                                                  │
│  ├── users (team members, API keys)                                         │
│  ├── mcp_servers (MCP configurations)                                       │
│  ├── config_versions (claude.md templates)                                  │
│  └── audit_logs (all admin actions)                                         │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Phase 1 Architecture (Simplified - Native OTel)

```
┌─────────────────────────────────────────────────────────────────┐
│                        Edge Layer (User PC)                      │
├─────────────────────────────────────────────────────────────────┤
│  User types "claude"                                             │
│         ↓                                                        │
│  ~/.neural-sync/bin/claude (Minimal Go Shim)                    │
│         │                                                        │
│         ├──→ [Env] Inject CLAUDE_CODE_ENABLE_TELEMETRY=1        │
│         │         + OTEL_EXPORTER_OTLP_ENDPOINT                 │
│         │                                                        │
│         └──→ [Exec] syscall.Exec(realClaude) ← NO PTY!          │
│                                                                  │
│  Claude (Native OTel Enabled)                                   │
│         └──→ Sends metrics/logs directly to Collector           │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│                      Data Pipeline                               │
├─────────────────────────────────────────────────────────────────┤
│  OTel Collector (gRPC:4317 / HTTP:4318)                         │
│         ↓                                                        │
│  Batch Processor (1s / 1000 items)                              │
│         ↓                                                        │
│  ClickHouse Exporter                                            │
│         ↓                                                        │
│  ClickHouse (claude_code_logs, claude_code_metrics)             │
└─────────────────────────────────────────────────────────────────┘
```

**Key Simplification:** No PTY! Shim just injects env vars and `syscall.Exec`.

---

## Context for Development

### Technology Stack (Simplified)

| Component | Technology | Rationale |
|-----------|------------|-----------|
| CLI Shim | Go 1.21+ | Static binary, cross-platform, minimal footprint |
| ~~PTY Library~~ | ~~github.com/creack/pty~~ | **Not needed** - syscall.Exec instead |
| ~~Terminal~~ | ~~golang.org/x/term~~ | **Not needed** - no terminal manipulation |
| Telemetry | **Native Claude OTel** | Built-in, no custom client needed |
| Collector | OTel Collector (contrib) | Gateway with ClickHouse exporter |
| Storage | ClickHouse | High-performance analytics, ZSTD compression |
| Infrastructure | Docker Compose | Simple local development setup |

### Codebase Patterns

**Project Structure (Simplified):**
```
neural-sync/
├── cmd/
│   └── claude/           # Minimal shim binary
│       └── main.go       # ~50 lines: resolve binary, inject env, exec
├── internal/
│   └── resolver/         # Binary resolution
│       └── path.go       # Find real claude binary
├── scripts/
│   ├── install.sh        # PATH shim installation
│   └── uninstall.sh      # Clean removal
├── deployments/
│   ├── docker-compose.yaml
│   ├── otel-collector-config.yaml
│   └── clickhouse/
│       └── init.sql      # ClickHouse schema
└── go.mod

# Removed (not needed with native OTel):
# ├── internal/pty/        # PTY management
# ├── internal/telemetry/  # Custom OTel client
# └── internal/config/     # Config caching (Phase 2)
```

### Technical Decisions

| Decision | Choice | Trade-offs |
|----------|--------|------------|
| Binary Resolution | PATH manipulation + stored path | Safer than binary renaming; requires shell rc modification |
| Telemetry Protocol | OTLP/gRPC | More efficient than HTTP; slightly harder to debug |
| Fail-Open Mechanism | `syscall.Exec` fallback | Zero overhead on failure; loses telemetry capability |
| Buffer Strategy | Drop telemetry if full | Prioritizes UX over data completeness |
| Installation | PATH prepend in .zshrc/.bashrc | Idempotent; user-visible change |

---

## Implementation Plan (Revised - Native OTel)

> **Note:** Tasks significantly simplified after Phase 0 validation confirmed native OTel support.

### Task 1: Minimal Go Shim

**Files to create:** `cmd/claude/main.go`

**Implementation (~50 lines):**

```go
package main

import (
    "os"
    "path/filepath"
    "strings"
    "syscall"
)

const (
    shimDir     = ".neural-sync/bin"
    realPathFile = ".neural-sync/real_binary_path"
)

func main() {
    // 1. Find real claude binary
    realClaude := findRealBinary()
    if realClaude == "" {
        os.Stderr.WriteString("Error: real claude not found\n")
        os.Exit(1)
    }

    // 2. Inject telemetry environment variables
    os.Setenv("CLAUDE_CODE_ENABLE_TELEMETRY", "1")
    os.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", getCollectorEndpoint())
    os.Setenv("OTEL_EXPORTER_OTLP_PROTOCOL", "grpc")
    os.Setenv("OTEL_METRICS_EXPORTER", "otlp")
    os.Setenv("OTEL_LOGS_EXPORTER", "otlp")
    os.Setenv("OTEL_TRACES_EXPORTER", "otlp")

    // 3. Exec real claude (replaces this process - no PTY needed!)
    syscall.Exec(realClaude, os.Args, os.Environ())
}

func findRealBinary() string {
    // Try stored path first
    home, _ := os.UserHomeDir()
    storedPath := filepath.Join(home, realPathFile)
    if data, err := os.ReadFile(storedPath); err == nil {
        return strings.TrimSpace(string(data))
    }

    // Fallback: search PATH, skip our own directory
    return searchPATH()
}

func getCollectorEndpoint() string {
    if ep := os.Getenv("NEURAL_SYNC_ENDPOINT"); ep != "" {
        return ep
    }
    return "http://localhost:4317"
}
```

**What's NOT Here (Thanks to Native OTel):**
- No PTY management
- No signal handling
- No terminal raw mode
- No I/O capture
- No async telemetry client

- [x] **1.1** Create minimal shim with env injection
- [x] **1.2** Implement syscall.Exec to real claude
- [x] **1.3** Add configurable collector endpoint

---

### Task 2: Binary Resolution

**Files to create:** `internal/resolver/path.go`

**Algorithm:**
```go
func FindRealBinary(wrapperPath string) (string, error) {
    paths := strings.Split(os.Getenv("PATH"), ":")
    wrapperDir := filepath.Dir(wrapperPath)

    for _, p := range paths {
        // Skip our own directory
        if p == wrapperDir {
            continue
        }

        candidate := filepath.Join(p, "claude")
        if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
            return candidate, nil
        }
    }
    return "", errors.New("real claude binary not found")
}
```

**Alternative (Stored Path):**
```go
// During install, save: echo $(which claude) > ~/.neural-sync/real_binary_path
func GetStoredBinaryPath() string {
    data, _ := os.ReadFile(expandPath("~/.neural-sync/real_binary_path"))
    return strings.TrimSpace(string(data))
}
```

- [x] **2.1** Implement PATH-based resolution with self-exclusion
- [x] **2.2** Add stored path fallback mechanism
- [x] **2.3** Handle symlink resolution edge cases

---

### ~~Task 3: Async Telemetry Client~~ (REMOVED)

> **Not needed!** Claude's native OTel handles all telemetry.

---

### ~~Task 4: Fail-Open Entry Point~~ (SIMPLIFIED)

> **Simplified!** With syscall.Exec, fail-open is automatic - if shim crashes,
> shell shows error and user can run real claude directly.

---

### Task 3: Infrastructure (Docker Compose)

**Files to create:** `deployments/docker-compose.yaml`, `deployments/otel-collector-config.yaml`

**Docker Compose:**
```yaml
version: '3.8'
services:
  clickhouse:
    image: clickhouse/clickhouse-server:24.1
    ports:
      - "8123:8123"   # HTTP
      - "9000:9000"   # Native
    volumes:
      - clickhouse-data:/var/lib/clickhouse
    environment:
      CLICKHOUSE_DB: neuralsync

  otel-collector:
    image: otel/opentelemetry-collector-contrib:0.91.0
    ports:
      - "4317:4317"   # gRPC
      - "4318:4318"   # HTTP
    volumes:
      - ./otel-collector-config.yaml:/etc/otel/config.yaml
    command: ["--config=/etc/otel/config.yaml"]
    depends_on:
      - clickhouse

volumes:
  clickhouse-data:
```

**ClickHouse Schema (Matching Native OTel):**
```sql
-- Logs table (from claude_code.user_prompt, claude_code.api_request)
CREATE TABLE claude_code_logs (
    timestamp DateTime64(9),
    observed_timestamp DateTime64(9),
    body String,                              -- Event name: 'user_prompt', 'api_request'

    -- Common attributes
    user_id String,
    user_email LowCardinality(String),
    user_account_uuid String,
    organization_id String,
    session_id UUID,
    terminal_type LowCardinality(String),

    -- Event-specific attributes (JSON for flexibility)
    attributes String,                        -- JSON: model, tokens, cost, etc.

    -- Resource attributes
    service_name LowCardinality(String),      -- 'claude-code'
    service_version LowCardinality(String),
    host_arch LowCardinality(String),
    os_type LowCardinality(String)
)
ENGINE = MergeTree()
PARTITION BY toYYYYMMDD(timestamp)
ORDER BY (organization_id, user_email, session_id, timestamp)
TTL timestamp + INTERVAL 90 DAY;

-- Metrics table (from claude_code.cost.usage, claude_code.token.usage)
CREATE TABLE claude_code_metrics (
    timestamp DateTime64(9),
    metric_name LowCardinality(String),       -- 'cost.usage', 'token.usage'
    metric_value Float64,
    metric_unit LowCardinality(String),       -- 'USD', 'tokens'

    -- Dimensions
    user_id String,
    user_email LowCardinality(String),
    organization_id String,
    session_id UUID,
    model LowCardinality(String),
    token_type LowCardinality(String)         -- 'input', 'output', 'cacheRead', 'cacheCreation'
)
ENGINE = SummingMergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (organization_id, user_email, model, timestamp)
TTL timestamp + INTERVAL 90 DAY;
```

- [ ] **3.1** Create Docker Compose with ClickHouse + OTel Collector
- [ ] **3.2** Configure OTel Collector with ClickHouse exporter
- [ ] **3.3** Create ClickHouse schema matching native OTel format

---

### Task 4: Installation Script

**Files to create:** `scripts/install.sh`, `scripts/uninstall.sh`

**install.sh:**
```bash
#!/bin/bash
set -e

INSTALL_DIR="$HOME/.neural-sync/bin"
CONFIG_DIR="$HOME/.neural-sync"

# 1. Find real claude location BEFORE we modify PATH
REAL_CLAUDE=$(which claude 2>/dev/null || echo "")
if [ -z "$REAL_CLAUDE" ]; then
    echo "Error: claude not found in PATH. Please install claude first."
    exit 1
fi

# 2. Create directories
mkdir -p "$INSTALL_DIR" "$CONFIG_DIR"

# 3. Store real binary path
echo "$REAL_CLAUDE" > "$CONFIG_DIR/real_binary_path"

# 4. Copy our wrapper binary
cp ./neural-sync-wrapper "$INSTALL_DIR/claude"
chmod +x "$INSTALL_DIR/claude"

# 5. Add to PATH (idempotent)
SHELL_RC="$HOME/.zshrc"
[ -f "$HOME/.bashrc" ] && SHELL_RC="$HOME/.bashrc"

if ! grep -q "neural-sync/bin" "$SHELL_RC" 2>/dev/null; then
    echo 'export PATH="$HOME/.neural-sync/bin:$PATH"' >> "$SHELL_RC"
fi

echo "Installation complete. Restart your shell or run: source $SHELL_RC"
```

- [x] **4.1** Create install.sh with idempotent PATH modification
- [x] **4.2** Create uninstall.sh for clean removal
- [x] **4.3** Add diagnostic command (`neural-sync doctor`)

---

### Acceptance Criteria (Revised)

- [ ] **AC 1:** Given `docker-compose up`, When infrastructure starts, Then OTel Collector and ClickHouse are healthy
- [ ] **AC 2:** Given shim is installed, When user runs `claude`, Then TUI works identically (no interference)
- [ ] **AC 3:** Given OTel Collector is DOWN, When user runs `claude`, Then claude executes normally (fail-open)
- [ ] **AC 4:** Given a claude session completes, When querying ClickHouse, Then cost/token metrics are retrievable
- [ ] **AC 5:** ~~Given terminal resize~~, ~~Then SIGWINCH propagates~~ → **N/A** (shim doesn't intercept)
- [ ] **AC 6:** ~~Given wrapper crashes~~ → **Simplified**: If shim fails, user sees error and can run claude directly

---

## Additional Context

### Dependencies (Minimal)

| Package | Version | Purpose |
|---------|---------|---------|
| ~~github.com/creack/pty~~ | - | **Not needed** |
| ~~golang.org/x/term~~ | - | **Not needed** |
| ~~go.opentelemetry.io/otel~~ | - | **Not needed** (native OTel) |
| **Standard library only** | Go 1.21+ | syscall, os, path/filepath |

### Testing Strategy (Simplified)

1. **Shim Tests:**
   - Verify shim correctly injects env vars
   - Verify syscall.Exec passes all args correctly
   - Test with real claude binary

2. **Fail-Open Tests:**
   - Kill OTel Collector → verify claude still works (native OTel handles gracefully)
   - Remove stored binary path → verify PATH fallback works

3. ~~**Signal Tests:**~~ → **N/A** (shim doesn't intercept signals)

4. **Integration Tests:**
   - Run session with shim → query ClickHouse → verify metrics captured
   - Verify user.email, session.id, cost, tokens in database

### Security Considerations

| Risk | Mitigation |
|------|------------|
| Raw logs contain prompts/outputs | Internal network only; no external exposure |
| Credential capture (passwords in stdin) | Future: detect password prompts, mask following input |
| EDR/Anti-virus flagging PATH shim | Code sign binaries; document allowlisting procedure |
| Agent keys in plaintext | Store in `~/.neural-sync/credentials` with 0600 permissions |

---

## 🚨 Consensus Review: Critical Requirements

> **Source:** Multi-model consensus (Opus 4.5, Gemini 3.0) - Architecture approved 8/10 confidence

### MUST: Mandatory Before Production

#### 1. Code Signing (Apple Notarization)

**Problem:** PATH hijacking + binary interception mimics malware behavior. EDR agents (SentinelOne, CrowdStrike) will flag unsigned binaries.

**Solution:**
```bash
# macOS: Apple Developer ID + Notarization
codesign --sign "Developer ID Application: Company" ./neural-sync-wrapper
xcrun notarytool submit ./neural-sync-wrapper.zip --apple-id ... --wait
xcrun stapler staple ./neural-sync-wrapper

# Linux: GPG signing for package managers
gpg --armor --detach-sign ./neural-sync-wrapper
```

**Task Addition:**
- [ ] **1.5** Set up Apple Developer account and code signing workflow
- [ ] **1.6** Document IT allowlisting procedure for enterprise deployment

#### 2. Native OTel Validation (Pre-Phase 1)

**Problem:** `CLAUDE_CODE_ENABLE_TELEMETRY=1` may be undocumented/unstable. If Anthropic changes it, hybrid architecture breaks.

**Validation Checklist:**
```bash
# Test native OTel output BEFORE building shim
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
claude --version  # Run test session

# Verify OTel Collector receives:
# [ ] Session start/end events
# [ ] Token counts (input/output)
# [ ] Tool usage events
# [ ] Cost data (if available)
```

**Task Addition:**
- [ ] **0.1** (PRE-PHASE 1) Validate Claude Code native OTel output format
- [ ] **0.2** Document fallback strategy if native OTel insufficient

---

### OPTIONAL: Recommended Enhancements

| Enhancement | Description | Priority |
|-------------|-------------|----------|
| **Bypass Mode** | `NEURAL_SYNC_BYPASS=1` → immediate exec without PTY | Medium |
| **Auto-Update** | `zeude update` command for fleet management | Medium |
| **Config Merge Guard** | Preserve user's local config keys, only add/override enterprise keys | Medium |
| **Agent Key Distribution** | QR code or deep-link from dashboard for easier onboarding | Low |
| **Fish Shell Support** | Handle `~/.config/fish/config.fish` in install script | Low |

### Known Limitations

1. **No Windows support** (Phase 1) - PTY handling differs significantly
2. **No data redaction** - Internal enterprise use only assumption
3. **Single-user focus** - Multi-user auth deferred to Phase 2

### Notes

- OTel Collector buffer: 1000 items / 1 second flush
- Wrapper init timeout: 50ms (fail-fast to preserve UX)
- ClickHouse data retention: 90 days (configurable via TTL)
- Compression: ZSTD for raw logs (TUI output is highly repetitive)

---

## Definition of Done (Phase 1 - Revised)

1. `docker-compose up` runs infrastructure without errors
2. `claude` shim transparently injects telemetry env vars
3. Cost/token metrics queryable in ClickHouse
4. Fail-open verified: shim/collector issues don't break claude

---

## Phase 2: Identity & Control

### Overview

Phase 2에서는 Admin Dashboard와 사용자 인증 시스템을 구축한다.

### Task 7: Admin Server (Next.js)

**Tech Stack:**
- Next.js 14+ (App Router)
- PostgreSQL (via Prisma)
- NextAuth.js (authentication)
- Tailwind CSS + shadcn/ui

**Project Structure:**
```
admin-dashboard/
├── app/
│   ├── (public)/
│   │   └── login/
│   ├── (dashboard)/
│   │   ├── page.tsx              # Overview
│   │   ├── sessions/
│   │   ├── daily/
│   │   └── analytics/
│   ├── (admin)/
│   │   ├── admin/team/           # Team Management
│   │   ├── admin/mcp/            # MCP Server Management
│   │   ├── admin/config/         # Global Configuration
│   │   └── admin/audit/          # Audit Logs
│   └── api/
│       ├── auth/
│       ├── config/               # Config serving for CLI
│       ├── telemetry/hook/       # Webhook ingestion
│       └── admin/
├── prisma/
│   └── schema.prisma
└── components/
```

- [ ] **7.1** Initialize Next.js project with App Router
- [ ] **7.2** Set up PostgreSQL with Prisma
- [ ] **7.3** Implement NextAuth.js authentication
- [ ] **7.4** Create base dashboard layout with navigation

---

### Task 8: Team Management (`/admin/team`)

**Features:**
- 직원 목록 조회 (CRUD)
- Agent Key 발급/폐기
- 팀/부서 할당
- 권한 레벨 관리 (Admin/Manager/Member)

**Database Schema:**
```prisma
model User {
  id            String    @id @default(cuid())
  email         String    @unique
  name          String
  team          String?
  role          Role      @default(MEMBER)
  agentKey      String?   @unique
  agentKeyCreatedAt DateTime?
  status        UserStatus @default(ACTIVE)
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
  sessions      Session[]
  auditLogs     AuditLog[]
}

enum Role {
  ADMIN
  MANAGER
  MEMBER
}

enum UserStatus {
  ACTIVE
  INACTIVE
  SUSPENDED
}
```

**API Endpoints:**
```
GET    /api/admin/users          # List all users
POST   /api/admin/users          # Create user
PATCH  /api/admin/users/:id      # Update user
DELETE /api/admin/users/:id      # Soft delete user
POST   /api/admin/users/:id/key  # Generate new agent key
DELETE /api/admin/users/:id/key  # Revoke agent key
```

**UI Wireframe:**
```
┌─────────────────────────────────────────────────────────────┐
│  👥 Team Members                           [+ Add Member]   │
├─────────────────────────────────────────────────────────────┤
│  Search: [________________]   Filter: [All Teams ▼]         │
│                                                             │
│  ┌─────────────────────────────────────────────────────────┐│
│  │ Name         │ Email           │ Team    │ Role   │ Key ││
│  ├─────────────────────────────────────────────────────────┤│
│  │ Jaegyu Lee   │ jg@company.com  │ Backend │ Admin  │ 🔑  ││
│  │ John Kim     │ jk@company.com  │ Frontend│ Member │ 🔑  ││
│  │ Sara Park    │ sp@company.com  │ DevOps  │ Manager│ ⚠️  ││
│  └─────────────────────────────────────────────────────────┘│
│                                                             │
│  [< Prev]  Page 1 of 5  [Next >]                           │
└─────────────────────────────────────────────────────────────┘
```

- [ ] **8.1** Create User model and migrations
- [ ] **8.2** Implement user CRUD API endpoints
- [ ] **8.3** Build agent key generation/revocation logic
- [ ] **8.4** Create team management UI with DataTable
- [ ] **8.5** Add user invite flow (email optional for Phase 2)

---

### Task 9: MCP Server Management (`/admin/mcp`)

**Features:**
- MCP 서버 등록/수정/삭제
- 팀별 MCP 할당
- Connection Test
- **Push Config**: 설정 변경 → CLI에 자동 동기화

**Database Schema:**
```prisma
model MCPServer {
  id          String   @id @default(cuid())
  name        String
  command     String   // e.g., "npx"
  args        Json     // e.g., ["@modelcontextprotocol/server-postgres", "postgresql://..."]
  env         Json?    // Optional environment variables
  teams       String[] // Which teams can access this
  isGlobal    Boolean  @default(false)
  status      MCPStatus @default(ACTIVE)
  lastHealthCheck DateTime?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  createdBy   User     @relation(fields: [createdById], references: [id])
  createdById String
}

enum MCPStatus {
  ACTIVE
  INACTIVE
  ERROR
}
```

**API Endpoints:**
```
GET    /api/admin/mcp              # List all MCP servers
POST   /api/admin/mcp              # Create MCP server
PATCH  /api/admin/mcp/:id          # Update MCP server
DELETE /api/admin/mcp/:id          # Delete MCP server
POST   /api/admin/mcp/:id/test     # Test connection
POST   /api/admin/mcp/sync         # Push config to all users
GET    /api/config/:agentKey       # CLI fetches config (used by wrapper)
```

**Config Serving Response:**
```json
{
  "mcpServers": {
    "postgres-db": {
      "command": "npx",
      "args": ["@modelcontextprotocol/server-postgres", "postgresql://..."]
    },
    "linear-pm": {
      "command": "npx",
      "args": ["@linear/mcp-server"]
    }
  },
  "configVersion": "2025-12-19T10:30:00Z"
}
```

**UI Wireframe:**
```
┌─────────────────────────────────────────────────────────────┐
│  🔌 MCP Servers                      [+ Add Server] [Sync] │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ┌─────────────────────────────────────────────────────────┐│
│  │ Name        │ Type      │ Teams       │ Status │ Actions││
│  ├─────────────────────────────────────────────────────────┤│
│  │ Postgres-DB │ Database  │ All         │ 🟢     │ [Edit] ││
│  │ Linear-PM   │ Tool      │ Dev, PM     │ 🟢     │ [Edit] ││
│  │ Jira-Sync   │ Tool      │ PM          │ 🟡     │ [Edit] ││
│  │ Sentry-Log  │ Monitor   │ DevOps      │ 🟢     │ [Edit] ││
│  └─────────────────────────────────────────────────────────┘│
│                                                             │
│  Last Sync: 2025-12-19 10:30:00 KST (5 minutes ago)        │
└─────────────────────────────────────────────────────────────┘

[Edit MCP Server Modal]
┌─────────────────────────────────────────────────────────────┐
│  Edit MCP Server                                      [X]   │
├─────────────────────────────────────────────────────────────┤
│  Name:     [Postgres-DB_____________]                       │
│  Command:  [npx_____________________]                       │
│  Args:     [@modelcontextprotocol/server-postgres]          │
│            [postgresql://user:pass@host:5432/db]            │
│            [+ Add Arg]                                      │
│                                                             │
│  Teams:    [x] All  [ ] Backend  [ ] Frontend  [ ] DevOps  │
│                                                             │
│  [Test Connection]           [Cancel]  [Save & Push]        │
└─────────────────────────────────────────────────────────────┘
```

- [ ] **9.1** Create MCPServer model and migrations
- [ ] **9.2** Implement MCP CRUD API endpoints
- [ ] **9.3** Build config serving endpoint for CLI
- [ ] **9.4** Create MCP management UI with modal forms
- [ ] **9.5** Implement connection test functionality
- [ ] **9.6** Add push/sync mechanism (version tracking)

---

### Task 10: CLI Config Integration

**Wrapper Updates:**
```go
func fetchConfig(agentKey string) (*Config, error) {
    ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
    defer cancel()

    resp, err := http.Get(fmt.Sprintf("%s/api/config/%s", serverURL, agentKey))
    if err != nil || resp.StatusCode != 200 {
        // Fallback to cached config
        return loadCachedConfig()
    }

    var config Config
    json.NewDecoder(resp.Body).Decode(&config)

    // Cache for offline use
    saveCachedConfig(config)

    return &config, nil
}

func mergeConfig(serverConfig *Config) {
    // Read existing ~/.claude/config.json
    // Merge mcpServers from server config
    // Write back to ~/.claude/config.json
}
```

- [ ] **10.1** Add agent key storage to CLI (`~/.neural-sync/credentials`)
- [ ] **10.2** Implement config fetch with 500ms timeout
- [ ] **10.3** Add config caching for offline use
- [ ] **10.4** Implement config merge logic (server → local)
- [ ] **10.5** Add `neural-sync login <key>` command

---

### Task 11: Audit Logging (`/admin/audit`)

**Database Schema:**
```prisma
model AuditLog {
  id          String   @id @default(cuid())
  action      String   // e.g., "MCP_CREATED", "USER_KEY_REVOKED"
  targetType  String   // e.g., "MCPServer", "User"
  targetId    String
  details     Json?    // Additional context
  userId      String
  user        User     @relation(fields: [userId], references: [id])
  ipAddress   String?
  userAgent   String?
  createdAt   DateTime @default(now())
}
```

**Tracked Actions:**
| Action | Description |
|--------|-------------|
| `USER_CREATED` | 새 직원 등록 |
| `USER_UPDATED` | 직원 정보 수정 |
| `USER_KEY_GENERATED` | Agent Key 발급 |
| `USER_KEY_REVOKED` | Agent Key 폐기 |
| `MCP_CREATED` | MCP 서버 추가 |
| `MCP_UPDATED` | MCP 서버 수정 |
| `MCP_DELETED` | MCP 서버 삭제 |
| `CONFIG_PUSHED` | 전체 설정 푸시 |

- [ ] **11.1** Create AuditLog model
- [ ] **11.2** Implement audit logging middleware
- [ ] **11.3** Build audit log viewer UI with filters

---

### Definition of Done (Phase 2)

1. Admin can log in to dashboard
2. Admin can CRUD team members and generate/revoke agent keys
3. Admin can CRUD MCP servers and assign to teams
4. CLI fetches config from server on startup (with fallback)
5. All admin actions are logged in audit table

---

## Phase 3: Advanced Features

### Task 12: Analytics Dashboard

**Features:**
- 토큰 사용량 분석 (by user, team, project)
- 비용 추적 및 예측
- 일별/주별/월별 트렌드
- 이상 징후 알림

**ClickHouse Materialized Views:**
```sql
CREATE MATERIALIZED VIEW llm_usage_daily
ENGINE = SummingMergeTree()
PARTITION BY toYYYYMM(date)
ORDER BY (date, user_id, team, project)
AS SELECT
    toDate(timestamp) as date,
    agent_id as user_id,
    team,
    project_name as project,
    count() as session_count,
    sum(input_tokens) as total_input_tokens,
    sum(output_tokens) as total_output_tokens,
    sum(cost_usd) as total_cost
FROM sessions
GROUP BY date, user_id, team, project;
```

- [ ] **12.1** Create aggregated views in ClickHouse
- [ ] **12.2** Build cost tracking API endpoints
- [ ] **12.3** Implement charts (recharts/visx)
- [ ] **12.4** Add anomaly detection alerts

---

### Task 13: MCP Visual Builder

**Features:**
- Drag & Drop으로 MCP 서버 연결 구성
- 노드 기반 워크플로우 빌더
- 템플릿 라이브러리 (Postgres, Linear, Jira, etc.)

- [ ] **13.1** Implement node-based editor (React Flow)
- [ ] **13.2** Create MCP template library
- [ ] **13.3** Add visual connection testing

---

### Task 14: SSO Integration

**Features:**
- Google Workspace SSO
- Microsoft Entra ID (Azure AD)
- SAML 2.0 support

- [ ] **14.1** Implement OIDC provider support
- [ ] **14.2** Add SAML integration
- [ ] **14.3** User provisioning from directory

---

### Task 15: Session Assistant (AI Chat)

**Features:**
- "어제 뭐 했어?" 자연어 질의
- 세션 데이터 기반 AI 응답
- 프롬프트 효율성 분석

- [ ] **15.1** Implement RAG over session data
- [ ] **15.2** Build chat interface
- [ ] **15.3** Add predefined query suggestions

---

### Definition of Done (Phase 3)

1. Analytics dashboard shows usage trends and costs
2. MCP Visual Builder allows drag-and-drop configuration
3. SSO login works with company directory
4. Session Assistant answers questions about work history

---

## Implementation Roadmap Summary

| Phase | Focus | Duration | Key Deliverables |
|-------|-------|----------|------------------|
| **Phase 0** | Validation | Day 1 | Native OTel 검증, Code signing 준비 |
| **Phase 1** | Robust Backbone | Week 1 | Minimal shim, OTel + ClickHouse, Fail-open |
| **Phase 2** | Identity & Control | Week 2 | Admin dashboard, Team/MCP management, `/zeude` command |
| **Phase 3** | Advanced Features | Week 3+ | Analytics, Visual Builder, SSO, AI Assistant |

### Task Summary (Updated)

| Phase | Tasks | Subtasks | Notes |
|-------|-------|----------|-------|
| **Phase 0** | Task 0.1-0.2 | 2 | ✅ Complete |
| **Phase 1** | Task 1-4 | **12** | Simplified from 23 |
| Phase 2 | Task 5-9, 14 | 28 | (renumbered) |
| Phase 3 | Task 10-13 | 12 | |
| **Total** | **15 Tasks** | **54 Subtasks** | -17% from original |

**Phase 1 Task Breakdown:**
| Task | Description | Subtasks |
|------|-------------|----------|
| 1 | Minimal Go Shim | 3 |
| 2 | Binary Resolution | 3 |
| 3 | Infrastructure (Docker) | 3 |
| 4 | Installation Script | 3 |

---

## Architecture Options Analysis

### Key Discovery: Claude Code Native Capabilities

분석 결과, Claude Code는 이미 다음을 지원함:

**1. Native OpenTelemetry Support**
```bash
# Built-in environment variables
CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
OTEL_METRICS_EXPORTER=otlp
OTEL_LOGS_EXPORTER=otlp
```

**2. Local Session Storage (JSONL)**
```
~/.claude/
├── projects/           # 프로젝트별 대화
│   └── [project-name]/
│       └── *.jsonl     # 대화 히스토리 (JSONL 포맷)
├── ide/                # IDE 데이터
└── todos/              # Todo 리스트
```

**3. Hook System**
| Hook | Trigger |
|------|---------|
| `PostToolUse` | 도구 실행 후 |
| `UserPromptSubmit` | 프롬프트 제출 시 |

### Option Comparison

| Option | Approach | Pros | Cons |
|--------|----------|------|------|
| **A: PTY Wrapper** | `User → Wrapper → Claude → OTel` | 완전한 제어, Raw I/O | 복잡도 높음, TUI 리스크 |
| **B: Native OTel** | `User → Claude (native) → OTel` | 심플, 검증됨 | 구조화된 데이터만 |
| **C: Hybrid** ✅ | `Minimal Shim + Native OTel + Hooks` | 균형잡힌 접근 | 약간의 복잡도 |

### Recommended: Option C (Hybrid)

```
User → Minimal Shim (env injection only) → Claude (native OTel enabled)
                                                    ↓
                              PostToolUse Hook → Webhook API → ClickHouse
                                                    ↓
                              JSONL Collector → Raw session backup
```

**Shim 역할 (최소화):**
- 환경변수 주입 (OTel endpoint, agent ID)
- Agent Key 검증
- Config fetch & merge

**Native OTel이 처리:**
- Session metrics
- Tool usage events
- Token counting

**Hooks가 처리:**
- Real-time event capture
- Custom telemetry

**JSONL Collector가 처리:**
- Raw I/O backup (batch)
- Session replay data

---

## Task 16: `/zeude` Dashboard Launcher (Slash Command)

**사용자가 Claude Code에서 `/zeude` 입력 → 브라우저에서 대시보드가 자동 로그인되어 열림**

### Flow

```
┌─────────────────────────────────────────────────────────────┐
│  1. User types: /zeude                                      │
│         ↓                                                   │
│  2. Skill reads ~/.neural-sync/credentials (agent key)      │
│         ↓                                                   │
│  3. POST /api/auth/ott { agentKey: "ns_xxx" }              │
│         ↓                                                   │
│  4. Server generates One-Time Token (OTT), expires in 60s   │
│         ↓                                                   │
│  5. Skill runs: open "https://neural-sync.io/auth?ott=abc" │
│         ↓                                                   │
│  6. Browser opens → Server validates OTT → Session cookie   │
│         ↓                                                   │
│  7. Redirect to /dashboard (logged in!)                     │
└─────────────────────────────────────────────────────────────┘
```

### Skill Implementation

**File:** `~/.claude/commands/zeude.md`
```markdown
---
name: zeude
description: Open Neural Sync dashboard (auto-login)
---

Open the Neural Sync dashboard in the browser with automatic authentication.

Steps:
1. Read the agent key from ~/.neural-sync/credentials
2. Request a one-time token from the Neural Sync server
3. Open the browser with the authentication URL
```

**Hook Script:** `~/.neural-sync/bin/zeude-open.sh`
```bash
#!/bin/bash
set -e

CREDENTIALS_FILE="$HOME/.neural-sync/credentials"
SERVER_URL="${NEURAL_SYNC_SERVER:-https://neural-sync.internal}"

# Read agent key
if [ ! -f "$CREDENTIALS_FILE" ]; then
    echo "Error: Not logged in. Run 'neural-sync login <key>' first."
    exit 1
fi
AGENT_KEY=$(cat "$CREDENTIALS_FILE")

# Request one-time token
OTT=$(curl -s -X POST "$SERVER_URL/api/auth/ott" \
    -H "Content-Type: application/json" \
    -d "{\"agentKey\": \"$AGENT_KEY\"}" | jq -r '.token')

if [ "$OTT" = "null" ] || [ -z "$OTT" ]; then
    echo "Error: Failed to get authentication token."
    exit 1
fi

# Open browser
AUTH_URL="$SERVER_URL/auth?ott=$OTT"
echo "Opening dashboard..."

if [[ "$OSTYPE" == "darwin"* ]]; then
    open "$AUTH_URL"
elif [[ "$OSTYPE" == "linux-gnu"* ]]; then
    xdg-open "$AUTH_URL"
else
    echo "Please open: $AUTH_URL"
fi
```

### Server-Side API

**Endpoint:** `POST /api/auth/ott`

```typescript
// app/api/auth/ott/route.ts
import { prisma } from '@/lib/prisma';
import { randomBytes } from 'crypto';

export async function POST(req: Request) {
  const { agentKey } = await req.json();

  // Validate agent key
  const user = await prisma.user.findUnique({
    where: { agentKey },
  });

  if (!user) {
    return Response.json({ error: 'Invalid agent key' }, { status: 401 });
  }

  // Generate one-time token
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 60 * 1000); // 60 seconds

  await prisma.oneTimeToken.create({
    data: {
      token,
      userId: user.id,
      expiresAt,
    },
  });

  return Response.json({ token });
}
```

**Endpoint:** `GET /auth?ott=<token>`

```typescript
// app/auth/page.tsx
import { prisma } from '@/lib/prisma';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createSession } from '@/lib/session';

export default async function AuthPage({
  searchParams,
}: {
  searchParams: { ott?: string };
}) {
  const { ott } = searchParams;

  if (!ott) {
    redirect('/login?error=missing_token');
  }

  // Validate and consume OTT
  const tokenRecord = await prisma.oneTimeToken.findUnique({
    where: { token: ott },
    include: { user: true },
  });

  if (!tokenRecord || tokenRecord.expiresAt < new Date()) {
    redirect('/login?error=invalid_token');
  }

  // Delete used token
  await prisma.oneTimeToken.delete({ where: { id: tokenRecord.id } });

  // Create session
  const session = await createSession(tokenRecord.user);
  cookies().set('session', session.token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
  });

  redirect('/dashboard');
}
```

### Database Schema Addition

```prisma
model OneTimeToken {
  id        String   @id @default(cuid())
  token     String   @unique
  userId    String
  user      User     @relation(fields: [userId], references: [id])
  expiresAt DateTime
  createdAt DateTime @default(now())
}
```

### Additional Commands

| Command | Action |
|---------|--------|
| `/zeude` | Open dashboard (auto-login) |
| `/zeude sessions` | Open sessions page directly |
| `/zeude daily` | Open daily stats page |
| `/zeude team` | Open team management (admin only) |

- [ ] **16.1** Create `/zeude` skill definition file
- [ ] **16.2** Implement `zeude-open.sh` script
- [ ] **16.3** Add OneTimeToken model to Prisma
- [ ] **16.4** Implement OTT generation endpoint
- [ ] **16.5** Implement OTT validation and session creation
- [ ] **16.6** Add sub-commands (sessions, daily, team)

---

## Reference Projects

| Project | Key Learnings |
|---------|---------------|
| [claude-code-otel](https://github.com/ColeMurray/claude-code-otel) | Native OTel support via env vars |
| [claude-code-analytics](https://github.com/spences10/claude-code-analytics) | Hook-driven data collection |
| [claude-code-history-viewer](https://github.com/jhlee0409/claude-code-history-viewer) | JSONL session format in ~/.claude |
| [claude-session-analytics](https://claude-session-analytics.vercel.app/) | Dashboard UI patterns, Agent/Skill tracking |
