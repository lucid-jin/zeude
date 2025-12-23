# Tech-Spec: Zeude Phase 2.2 - Team Management & MCP Central Control

**Created:** 2025-12-22
**Status:** Completed
**Version:** 1.0
**Implemented:** 2025-12-22

---

## Overview

### Problem Statement

Phase 2.1에서 개인 대시보드가 완성되었지만:
- 어드민이 팀원을 중앙에서 관리할 방법이 없음
- MCP 서버를 팀원 개별 설정 필요 (10명 × 5개 MCP = 50번 설정)
- 팀/파트별 사용량 인사이트를 볼 수 없음
- 새 팀원 온보딩이 수동적 (agent key 직접 전달)

### Solution

1. **직원 관리**: 어드민이 팀원을 등록/관리하고 Agent Key 발급
2. **초대 링크 시스템**: 랜덤 링크 생성 → 수신자가 클릭 → API Key 자동 발급
3. **MCP Central Control**: 어드민이 1번 등록 → 전 팀원 `claude` 실행 시 자동 동기화
4. **팀/파트 필수 등록**: 추후 팀별 사용량 인사이트 분석용

### Scope

**In Scope (Phase 2.2):**
- 직원 CRUD (team 필수)
- Agent Key 발급/폐기
- 권한 레벨 (admin/member)
- 초대 링크 시스템 (single-use, 1시간 만료)
- MCP 서버 등록/수정/삭제
- 팀별 MCP 할당
- CLI Config Sync (claude 실행 시 fetch & merge)

**Out of Scope (Phase 2.3+):**
- Audit Logging
- 리더보드
- 프롬프트 전체 보기
- Linear 연동

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            Admin Dashboard                                   │
├─────────────────────────────────────────────────────────────────────────────┤
│  Routes:                                                                     │
│  ├── /admin/team           직원 목록, CRUD, Agent Key 관리                  │
│  ├── /admin/team/invite    초대 링크 생성                                   │
│  ├── /admin/mcp            MCP 서버 관리                                    │
│  └── /invite/[token]       초대 수락 페이지 (public)                        │
│                                                                              │
│  API Routes:                                                                 │
│  ├── /api/admin/users      GET/POST/PATCH/DELETE                            │
│  ├── /api/admin/users/[id]/key   POST (generate) / DELETE (revoke)          │
│  ├── /api/admin/invites    POST (create invite)                             │
│  ├── /api/invite/[token]   GET (validate) / POST (accept)                   │
│  ├── /api/admin/mcp        GET/POST/PATCH/DELETE                            │
│  └── /api/config/[agentKey]   GET (CLI config fetch)                        │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                            CLI Layer (Shim)                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│  claude 실행 시:                                                             │
│  1. ~/.zeude/credentials에서 agent_key 읽기                                 │
│  2. GET /api/config/{agent_key} (500ms timeout)                             │
│  3. 응답의 mcpServers를 ~/.claude.json에 merge                              │
│  4. 실패 시 캐시된 config 사용 (fail-open)                                  │
│  5. syscall.Exec(realClaude)                                                │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Context for Development

### Technology Stack

| Component | Technology | Rationale |
|-----------|------------|-----------|
| Dashboard | Next.js 16 (App Router) | 기존 Phase 2.1 스택 유지 |
| Database | Supabase (PostgreSQL) | 기존 연동 |
| CLI Shim | Go 1.21+ | 기존 shim 확장 |
| Config Merge | Go (encoding/json) | ~/.claude.json 조작 |

### Codebase Patterns

**기존 프로젝트 구조:**
```
zeude/
├── dashboard/
│   ├── src/app/
│   │   ├── (auth)/auth/page.tsx       # OTT 인증 (기존)
│   │   ├── (dashboard)/               # 개인 대시보드 (기존)
│   │   │   ├── page.tsx               # Overview
│   │   │   ├── sessions/page.tsx
│   │   │   └── daily/page.tsx
│   │   ├── (admin)/                   # 🆕 어드민 섹션
│   │   │   ├── admin/team/page.tsx    # 직원 관리
│   │   │   └── admin/mcp/page.tsx     # MCP 관리
│   │   ├── invite/[token]/page.tsx    # 🆕 초대 수락 (public)
│   │   └── api/
│   │       ├── auth/ott/route.ts      # 기존
│   │       ├── admin/                 # 🆕 어드민 API
│   │       │   ├── users/route.ts
│   │       │   ├── users/[id]/route.ts
│   │       │   ├── users/[id]/key/route.ts
│   │       │   ├── invites/route.ts
│   │       │   └── mcp/route.ts
│   │       ├── invite/[token]/route.ts  # 🆕 초대 수락
│   │       └── config/[agentKey]/route.ts # 🆕 CLI config
│   └── src/lib/
│       ├── supabase.ts                # 기존
│       ├── session.ts                 # 기존
│       └── database.types.ts          # 🆕 확장 필요
├── cmd/claude/main.go                 # 🆕 config fetch 추가
└── internal/config/
    └── endpoint.go                    # 기존
```

### Files to Reference

| File | Purpose |
|------|---------|
| `zeude/dashboard/src/lib/session.ts` | Auth 패턴 (getUser, requireAuth) |
| `zeude/dashboard/src/lib/database.types.ts` | 기존 DB 타입 |
| `zeude/dashboard/src/app/api/auth/ott/route.ts` | API Route 패턴 |
| `zeude/cmd/claude/main.go` | Shim 구조 |
| `zeude/internal/config/endpoint.go` | Config 읽기 패턴 |

### Technical Decisions

| Decision | Choice | Trade-offs |
|----------|--------|------------|
| 초대 링크 만료 | 1시간 | 보안 vs 편의성 - 보안 우선 |
| 초대 링크 사용 | Single-use | 재사용 방지 |
| Config Merge | Server-additive | 서버 MCP 추가, 로컬 우선 |
| Config Timeout | 500ms | UX vs 데이터 - UX 우선 |
| Team 필드 | Required | 팀 인사이트 분석용 |
| Role | admin/member | 단순화 (manager는 Phase 3) |

---

## Implementation Plan

### Task 1: Database Schema 확장

**New Tables & Columns:**

```sql
-- 1. zeude_users 확장
ALTER TABLE zeude_users
ADD COLUMN team TEXT NOT NULL DEFAULT 'default',
ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
ADD COLUMN invited_by UUID REFERENCES zeude_users(id);

-- 2. 초대 링크 테이블
CREATE TABLE zeude_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT UNIQUE NOT NULL,
  team TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  created_by UUID REFERENCES zeude_users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by UUID REFERENCES zeude_users(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_invites_token ON zeude_invites(token);
CREATE INDEX idx_invites_expires ON zeude_invites(expires_at);

-- 3. MCP 서버 테이블
CREATE TABLE zeude_mcp_servers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  command TEXT NOT NULL,
  args JSONB NOT NULL DEFAULT '[]',
  env JSONB DEFAULT '{}',
  teams TEXT[] NOT NULL DEFAULT '{}',
  is_global BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by UUID REFERENCES zeude_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_mcp_teams ON zeude_mcp_servers USING GIN(teams);
```

- [x] **1.1** Create Supabase migration for users table extension
- [x] **1.2** Create zeude_invites table
- [x] **1.3** Create zeude_mcp_servers table
- [x] **1.4** Update database.types.ts with new types

---

### Task 2: 초대 링크 시스템

**Flow:**
```
Admin: [Generate Invite] → token 생성 → 링크 복사
                                ↓
Recipient: /invite/[token] → 이름/이메일 입력 → Agent Key 발급 → 복사
```

**POST /api/admin/invites:**
```typescript
// Request
{ team: "backend", role: "member" }

// Response
{
  token: "abc123...",
  url: "https://zeude.io/invite/abc123...",
  expiresAt: "2025-12-22T12:00:00Z"
}
```

**GET /api/invite/[token]:**
```typescript
// Response (valid)
{ valid: true, team: "backend", expiresAt: "..." }

// Response (invalid/expired/used)
{ valid: false, reason: "expired" | "used" | "not_found" }
```

**POST /api/invite/[token]:**
```typescript
// Request
{ name: "John Kim", email: "john@company.com" }

// Response
{
  agentKey: "zd_xxxxxxxxxxxxxx",
  message: "Save this key - it won't be shown again"
}
```

- [x] **2.1** Create POST /api/admin/invites (admin only)
- [x] **2.2** Create GET /api/invite/[token] (public, validate)
- [x] **2.3** Create POST /api/invite/[token] (public, accept)
- [x] **2.4** Create /invite/[token] page UI
- [x] **2.5** Add invite link generation UI in admin/team

---

### Task 3: 직원 관리 API

**Endpoints:**

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | /api/admin/users | List all users | Admin |
| GET | /api/admin/users/[id] | Get user details | Admin |
| PATCH | /api/admin/users/[id] | Update user (team, role, status) | Admin |
| DELETE | /api/admin/users/[id] | Soft delete (status=inactive) | Admin |
| POST | /api/admin/users/[id]/key | Generate new agent key | Admin |
| DELETE | /api/admin/users/[id]/key | Revoke agent key | Admin |

**Admin Check Middleware:**
```typescript
async function requireAdmin() {
  const user = await getUser()
  if (user.role !== 'admin') {
    redirect('/unauthorized')
  }
  return user
}
```

- [x] **3.1** Create admin middleware (requireAdmin)
- [x] **3.2** Implement GET /api/admin/users (with filters)
- [x] **3.3** Implement PATCH /api/admin/users/[id]
- [x] **3.4** Implement DELETE /api/admin/users/[id]
- [x] **3.5** Implement POST /api/admin/users/[id]/key
- [x] **3.6** Implement DELETE /api/admin/users/[id]/key

---

### Task 4: 직원 관리 UI

**Admin Team Page (/admin/team):**
```
┌─────────────────────────────────────────────────────────────────┐
│  👥 Team Members                    [+ Generate Invite Link]    │
├─────────────────────────────────────────────────────────────────┤
│  Filter: [All Teams ▼]  [All Roles ▼]  Search: [__________]    │
│                                                                  │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ Name        │ Email           │ Team    │ Role  │ Actions   ││
│  ├─────────────────────────────────────────────────────────────┤│
│  │ Jaegyu Lee  │ jg@company.com  │ Backend │ Admin │ [⚙️] [🔑] ││
│  │ John Kim    │ jk@company.com  │ Frontend│ Member│ [⚙️] [🔑] ││
│  │ Sara Park   │ sp@company.com  │ DevOps  │ Member│ [⚙️] [🔑] ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                  │
│  Showing 3 of 3 members                                         │
└─────────────────────────────────────────────────────────────────┘
```

**Invite Modal:**
```
┌─────────────────────────────────────────────────────────────────┐
│  Generate Invite Link                                      [X]  │
├─────────────────────────────────────────────────────────────────┤
│  Team:  [Backend        ▼]                                      │
│  Role:  [Member         ▼]                                      │
│                                                                  │
│  ⚠️ Link expires in 1 hour and can only be used once           │
│                                                                  │
│  [Generate Link]                                                │
│                                                                  │
│  ─────────────────────────────────────────────────────────────  │
│  📋 https://zeude.io/invite/abc123...              [Copy]       │
└─────────────────────────────────────────────────────────────────┘
```

- [x] **4.1** Create /admin/team page layout
- [x] **4.2** Build user list table with filters
- [x] **4.3** Add edit user modal (team, role, status)
- [x] **4.4** Add generate/revoke key actions
- [x] **4.5** Build invite link generation modal

---

### Task 5: MCP 서버 관리 API

**Endpoints:**

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/admin/mcp | List all MCP servers |
| POST | /api/admin/mcp | Create MCP server |
| PATCH | /api/admin/mcp/[id] | Update MCP server |
| DELETE | /api/admin/mcp/[id] | Delete MCP server |

**MCP Server Object:**
```typescript
interface MCPServer {
  id: string
  name: string
  command: string
  args: string[]
  env: Record<string, string>
  teams: string[]      // Empty = none, ['*'] = all
  isGlobal: boolean    // true = all teams
  status: 'active' | 'inactive'
  createdBy: string
  createdAt: string
  updatedAt: string
}
```

- [x] **5.1** Implement GET /api/admin/mcp
- [x] **5.2** Implement POST /api/admin/mcp
- [x] **5.3** Implement PATCH /api/admin/mcp/[id]
- [x] **5.4** Implement DELETE /api/admin/mcp/[id]

---

### Task 6: MCP 관리 UI

**Admin MCP Page (/admin/mcp):**
```
┌─────────────────────────────────────────────────────────────────┐
│  🔌 MCP Servers                               [+ Add Server]    │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ Name          │ Command        │ Teams       │ Status │ Act ││
│  ├─────────────────────────────────────────────────────────────┤│
│  │ Postgres DB   │ npx @mcp/pg... │ All         │ 🟢     │ [⚙️]││
│  │ Linear        │ npx @linear... │ Dev, PM     │ 🟢     │ [⚙️]││
│  │ Slack         │ npx @slack/... │ All         │ 🟡     │ [⚙️]││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                  │
│  ℹ️ Changes sync to team members on next 'claude' execution     │
└─────────────────────────────────────────────────────────────────┘
```

**Add/Edit MCP Modal:**
```
┌─────────────────────────────────────────────────────────────────┐
│  Add MCP Server                                            [X]  │
├─────────────────────────────────────────────────────────────────┤
│  Name:     [Postgres DB____________]                            │
│  Command:  [npx___________________]                             │
│  Args:                                                          │
│    [@modelcontextprotocol/server-postgres]              [+ Add] │
│    [postgresql://user:pass@host:5432/db  ]                      │
│                                                                  │
│  Environment Variables:                                         │
│    [PGPASSWORD] = [secret123]                           [+ Add] │
│                                                                  │
│  Teams:    [x] All Teams                                        │
│            [ ] Backend  [ ] Frontend  [ ] DevOps                │
│                                                                  │
│  [Cancel]                                          [Save]       │
└─────────────────────────────────────────────────────────────────┘
```

- [x] **6.1** Create /admin/mcp page layout
- [x] **6.2** Build MCP server list table
- [x] **6.3** Add/Edit MCP server modal
- [x] **6.4** Delete confirmation

---

### Task 7: CLI Config Fetch API

**GET /api/config/[agentKey]:**
```typescript
// Response
{
  "mcpServers": {
    "postgres-db": {
      "command": "npx",
      "args": ["@modelcontextprotocol/server-postgres", "postgresql://..."]
    },
    "linear": {
      "command": "npx",
      "args": ["@linear/mcp-server"]
    }
  },
  "configVersion": "2025-12-22T10:30:00Z"
}
```

**Logic:**
1. Validate agent key
2. Get user's team
3. Query MCP servers where `isGlobal=true` OR `user.team` in `teams`
4. Return formatted config

- [x] **7.1** Create GET /api/config/[agentKey]
- [x] **7.2** Add rate limiting (10 req/min per key)
- [x] **7.3** Add configVersion for cache invalidation

---

### Task 8: CLI Shim Update (Go)

**New Flow in main.go:**
```go
func main() {
    realClaude, _ := resolver.FindRealBinary()

    // 🆕 Fetch and merge config
    if agentKey := getAgentKey(); agentKey != "" {
        mergeServerConfig(agentKey)
    }

    injectTelemetryEnv()
    syscall.Exec(realClaude, os.Args, os.Environ())
}

func mergeServerConfig(agentKey string) {
    // 1. Fetch with 500ms timeout
    cfg, err := fetchConfig(agentKey)
    if err != nil {
        // Fail-open: use cached config
        cfg = loadCachedConfig()
    }

    // 2. Cache for offline use
    saveCachedConfig(cfg)

    // 3. Merge into ~/.claude.json
    mergeClaudeConfig(cfg.MCPServers)
}
```

**Merge Strategy:**
- Read existing `~/.claude.json`
- Add server MCP entries to `mcpServers`
- If same key exists locally, **keep local** (user override)
- Write back to file

- [x] **8.1** Add fetchConfig() with 500ms timeout
- [x] **8.2** Implement config caching (~/.zeude/config-cache.json)
- [x] **8.3** Implement mergeClaudeConfig()
- [x] **8.4** Add getAgentKey() helper
- [x] **8.5** Test end-to-end flow

---

### Acceptance Criteria

- [ ] **AC 1:** Given admin, When generating invite link, Then link is created with 1-hour expiry
- [ ] **AC 2:** Given valid invite link, When user submits name/email, Then agent key is generated and displayed once
- [ ] **AC 3:** Given used/expired invite, When accessing link, Then show error message
- [ ] **AC 4:** Given admin, When adding MCP server, Then server appears in list
- [ ] **AC 5:** Given MCP assigned to team, When team member runs `claude`, Then MCP is in their config
- [ ] **AC 6:** Given dashboard down, When user runs `claude`, Then cached config is used (fail-open)
- [ ] **AC 7:** Given team member registered, When querying ClickHouse by team, Then usage is aggregated correctly

---

## Additional Context

### Dependencies

| Package | Version | Purpose |
|---------|---------|---------|
| @supabase/supabase-js | 2.x | Database client |
| crypto (node) | - | Token generation |
| encoding/json (go) | - | Config merge |

### Testing Strategy

1. **API Tests:**
   - Invite creation/validation/acceptance
   - Admin permission checks
   - Config fetch with valid/invalid keys

2. **Integration Tests:**
   - Full invite → register → login flow
   - MCP config sync end-to-end
   - Cache fallback when server down

3. **Manual Testing:**
   - Generate invite, share, accept
   - Add MCP, run `claude`, verify config
   - Revoke key, verify access denied

### Security Considerations

| Risk | Mitigation |
|------|------------|
| Invite link brute force | 64-char hex token + 1-hour expiry + single-use |
| Unauthorized admin access | Role check middleware on all /admin/* routes |
| Config endpoint abuse | Rate limit 10 req/min per agent key |
| Agent key exposure | HTTPS only, never log keys |

### Notes

- Config fetch timeout: 500ms (prioritize UX)
- Invite token: 32 bytes hex (cryptographically secure)
- Agent key format: `zd_` + 32 bytes hex
- Cache location: `~/.zeude/config-cache.json`
- Merge strategy: Server-additive, local override

---

## Definition of Done (Phase 2.2)

1. Admin can generate invite links and manage team members
2. Users can self-register via invite link and get agent key
3. Admin can CRUD MCP servers and assign to teams
4. CLI fetches and merges MCP config on every `claude` execution
5. Team field is required and used for analytics aggregation
