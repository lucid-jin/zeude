# Tech-Spec: Neural Sync Phase 2 - Dashboard & Zeude Launcher

**Created:** 2025-12-19
**Status:** Completed
**Version:** 1.0
**Completed:** 2025-12-19

---

## Overview

### Problem Statement

Phase 1 설치 후 CLI에서 telemetry가 ClickHouse로 수집되지만:
- 수집된 데이터를 시각화할 방법이 없음
- 사용자가 자신의 사용량/비용을 확인할 수 없음
- CLI에서 대시보드로 쉽게 접근할 수 없음

### Solution

1. **`/zeude` CLI 명령어**: Claude Code에서 `/zeude` 입력 → 브라우저에서 자동 로그인
2. **Monitoring Dashboard**: ClickHouse 데이터 시각화 (세션, 비용, 토큰 사용량)
3. **API Key Auth**: 간단한 agent key 기반 인증 (OTT 방식)

### Scope

**In Scope (Phase 2.1 - MVP):**
- `/zeude` slash command (Claude Code skill)
- OTT (One-Time Token) 인증 시스템
- 모니터링 대시보드 (Overview, Sessions, Daily Stats)
- Supabase 연동 (User, OTT 테이블)
- Docker Compose for Coolify

**Out of Scope (Phase 2.2+):**
- Team Management (CRUD)
- MCP Server Management
- Audit Logging
- SSO Integration

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            CLI Layer                                         │
├─────────────────────────────────────────────────────────────────────────────┤
│  User types: /zeude                                                          │
│         ↓                                                                    │
│  Claude Code Skill (zeude.md)                                               │
│         │                                                                    │
│         ├──→ Read ~/.neural-sync/credentials (agent_key)                    │
│         │                                                                    │
│         ├──→ POST /api/auth/ott { agentKey }                                │
│         │         ↓                                                          │
│         │    Server returns { token: "abc123" }                             │
│         │                                                                    │
│         └──→ open "https://dashboard.neural-sync.io/auth?ott=abc123"        │
│                    ↓                                                         │
│              Browser opens → OTT validated → Session cookie → Dashboard     │
└─────────────────────────────────────────────────────────────────────────────┘
                                      ↓
┌─────────────────────────────────────────────────────────────────────────────┐
│                         Dashboard (Next.js)                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│  Routes:                                                                     │
│  ├── /auth?ott=xxx          OTT validation & session creation               │
│  ├── /                      Overview (today's stats, quick metrics)         │
│  ├── /sessions              Session browser (list, search, filter)          │
│  ├── /daily                 Daily statistics (charts, trends)               │
│  └── /settings              User settings (API key management)              │
│                                                                              │
│  Data Sources:                                                               │
│  ├── Supabase (PostgreSQL)  → Users, OTT tokens, settings                   │
│  └── ClickHouse             → Telemetry data (metrics, logs)                │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Context for Development

### Technology Stack

| Component | Technology | Rationale |
|-----------|------------|-----------|
| Framework | Next.js 15 (App Router) | Server components, API routes |
| Database | Supabase (PostgreSQL) | Already deployed, easy auth |
| Analytics DB | ClickHouse | Already running (Phase 1) |
| UI | Tailwind CSS + shadcn/ui | Fast development |
| Charts | Recharts | Simple, React-native |
| Deployment | Docker Compose → Coolify | User's preference |

### Codebase Patterns

**Project Structure:**
```
neural-sync/
├── dashboard/                    # Next.js app
│   ├── app/
│   │   ├── (auth)/
│   │   │   └── auth/page.tsx    # OTT validation
│   │   ├── (dashboard)/
│   │   │   ├── layout.tsx       # Dashboard layout with nav
│   │   │   ├── page.tsx         # Overview
│   │   │   ├── sessions/
│   │   │   │   └── page.tsx     # Session browser
│   │   │   └── daily/
│   │   │       └── page.tsx     # Daily stats
│   │   └── api/
│   │       └── auth/
│   │           └── ott/route.ts # OTT generation
│   ├── lib/
│   │   ├── supabase.ts          # Supabase client
│   │   ├── clickhouse.ts        # ClickHouse client
│   │   └── session.ts           # Session management
│   ├── components/
│   │   ├── ui/                  # shadcn components
│   │   ├── charts/              # Chart components
│   │   └── dashboard/           # Dashboard-specific
│   ├── Dockerfile
│   └── docker-compose.yaml
├── cmd/                          # Go CLI (Phase 1)
├── internal/                     # Go packages (Phase 1)
└── scripts/
    └── install.sh               # Updated to install skill
```

### Files to Reference

| File | Purpose |
|------|---------|
| `neural-sync/internal/config/endpoint.go` | Config patterns |
| `neural-sync/phase0-validation/VALIDATION-RESULTS.md` | ClickHouse data schema |
| Phase 1 tech-spec (Task 16) | `/zeude` flow design |

### Technical Decisions

| Decision | Choice | Trade-offs |
|----------|--------|------------|
| Auth Method | API Key + OTT | Simple; no password management needed |
| Session Storage | HTTP-only cookie | Secure; 7-day expiry |
| ClickHouse Client | @clickhouse/client | Official, well-maintained |
| Supabase Client | @supabase/supabase-js | Official SDK |
| Chart Library | Recharts | Simple API; good React integration |

---

## Implementation Plan

### Task 1: Project Setup

- [x] **1.1** Initialize Next.js 15 project with App Router
- [x] **1.2** Configure Tailwind CSS + shadcn/ui
- [x] **1.3** Set up Supabase client with env vars
- [x] **1.4** Set up ClickHouse client
- [x] **1.5** Create Docker Compose for local dev

---

### Task 2: Database Schema (Supabase)

**Schema:**
```sql
-- Users table
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  name TEXT,
  agent_key TEXT UNIQUE NOT NULL,  -- ns_xxxxxxxx format
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- One-time tokens for /zeude auth
CREATE TABLE one_time_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT UNIQUE NOT NULL,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Sessions
CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT UNIQUE NOT NULL,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_users_agent_key ON users(agent_key);
CREATE INDEX idx_ott_token ON one_time_tokens(token);
CREATE INDEX idx_ott_expires ON one_time_tokens(expires_at);
CREATE INDEX idx_sessions_token ON sessions(token);
```

- [x] **2.1** Create Supabase migration files
- [x] **2.2** Run migrations on Supabase
- [x] **2.3** Generate TypeScript types from schema

---

### Task 3: OTT Authentication API

**POST /api/auth/ott**
```typescript
// app/api/auth/ott/route.ts
import { createClient } from '@/lib/supabase/server'
import { randomBytes } from 'crypto'

export async function POST(req: Request) {
  const { agentKey } = await req.json()

  if (!agentKey) {
    return Response.json({ error: 'Agent key required' }, { status: 400 })
  }

  const supabase = createClient()

  // Find user by agent key
  const { data: user, error } = await supabase
    .from('users')
    .select('id, email, name')
    .eq('agent_key', agentKey)
    .single()

  if (error || !user) {
    return Response.json({ error: 'Invalid agent key' }, { status: 401 })
  }

  // Generate OTT (64 chars hex)
  const token = randomBytes(32).toString('hex')
  const expiresAt = new Date(Date.now() + 60 * 1000) // 60 seconds

  // Store OTT
  await supabase.from('one_time_tokens').insert({
    token,
    user_id: user.id,
    expires_at: expiresAt.toISOString(),
  })

  return Response.json({ token })
}
```

**GET /auth?ott=xxx**
```typescript
// app/(auth)/auth/page.tsx
import { createClient } from '@/lib/supabase/server'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { randomBytes } from 'crypto'

export default async function AuthPage({
  searchParams,
}: {
  searchParams: Promise<{ ott?: string }>
}) {
  const { ott } = await searchParams

  if (!ott) {
    redirect('/?error=missing_token')
  }

  const supabase = createClient()

  // Validate OTT
  const { data: ottRecord } = await supabase
    .from('one_time_tokens')
    .select('*, user:users(*)')
    .eq('token', ott)
    .gt('expires_at', new Date().toISOString())
    .single()

  if (!ottRecord) {
    redirect('/?error=invalid_token')
  }

  // Delete used OTT
  await supabase.from('one_time_tokens').delete().eq('id', ottRecord.id)

  // Create session (7 days)
  const sessionToken = randomBytes(32).toString('hex')
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

  await supabase.from('sessions').insert({
    token: sessionToken,
    user_id: ottRecord.user_id,
    expires_at: expiresAt.toISOString(),
  })

  // Set cookie
  const cookieStore = await cookies()
  cookieStore.set('session', sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    expires: expiresAt,
  })

  redirect('/')
}
```

- [x] **3.1** Create OTT generation endpoint
- [x] **3.2** Create OTT validation page
- [x] **3.3** Implement session creation and cookie management
- [x] **3.4** Add session middleware for protected routes

---

### Task 4: `/zeude` CLI Skill

**File:** `~/.claude/commands/zeude.md`
```markdown
---
name: zeude
description: Open Neural Sync dashboard (auto-login)
allowed-tools: Bash
---

Open the Neural Sync monitoring dashboard in your browser with automatic authentication.

Steps:
1. Read agent key from ~/.neural-sync/credentials
2. Request one-time token from Neural Sync server
3. Open browser with authentication URL

Execute these steps using bash commands.
```

**Updated install.sh** - adds skill installation:
```bash
# Install /zeude skill
SKILL_DIR="$HOME/.claude/commands"
mkdir -p "$SKILL_DIR"
cat > "$SKILL_DIR/zeude.md" << 'EOF'
---
name: zeude
description: Open Neural Sync dashboard (auto-login)
allowed-tools: Bash
---

Open the Neural Sync monitoring dashboard with automatic authentication.

1. Read the agent key from ~/.neural-sync/credentials
2. Request a one-time token from the Neural Sync server
3. Open the browser with the authentication URL

Use bash to execute these steps. The server URL is in ~/.neural-sync/config or defaults to http://localhost:3000.
EOF
```

- [x] **4.1** Create zeude.md skill file
- [x] **4.2** Update install.sh to install skill
- [x] **4.3** Add `neural-sync login <agent_key>` command to Go CLI
- [x] **4.4** Test end-to-end flow

---

### Task 5: ClickHouse Client & Queries

**ClickHouse Connection:**
```typescript
// lib/clickhouse.ts
import { createClient } from '@clickhouse/client'

export const clickhouse = createClient({
  url: process.env.CLICKHOUSE_URL || 'http://localhost:8123',
  username: process.env.CLICKHOUSE_USER || 'default',
  password: process.env.CLICKHOUSE_PASSWORD || '',
  database: process.env.CLICKHOUSE_DATABASE || 'default',
})

// Query helpers
export async function getSessionsToday(userEmail: string) {
  const result = await clickhouse.query({
    query: `
      SELECT
        session_id,
        min(timestamp) as started_at,
        max(timestamp) as ended_at,
        count() as event_count,
        sum(JSONExtractFloat(attributes, 'cost_usd')) as total_cost,
        sum(JSONExtractInt(attributes, 'input_tokens')) as input_tokens,
        sum(JSONExtractInt(attributes, 'output_tokens')) as output_tokens
      FROM claude_code_logs
      WHERE user_email = {userEmail:String}
        AND timestamp >= today()
      GROUP BY session_id
      ORDER BY started_at DESC
    `,
    query_params: { userEmail },
    format: 'JSONEachRow',
  })
  return result.json()
}

export async function getDailyStats(userEmail: string, days: number = 30) {
  const result = await clickhouse.query({
    query: `
      SELECT
        toDate(timestamp) as date,
        count(DISTINCT session_id) as sessions,
        sum(JSONExtractFloat(attributes, 'cost_usd')) as cost,
        sum(JSONExtractInt(attributes, 'input_tokens')) as input_tokens,
        sum(JSONExtractInt(attributes, 'output_tokens')) as output_tokens
      FROM claude_code_logs
      WHERE user_email = {userEmail:String}
        AND timestamp >= today() - {days:Int32}
      GROUP BY date
      ORDER BY date DESC
    `,
    query_params: { userEmail, days },
    format: 'JSONEachRow',
  })
  return result.json()
}
```

- [x] **5.1** Create ClickHouse client with connection pooling
- [x] **5.2** Implement query helpers (sessions, daily stats, overview)
- [x] **5.3** Add error handling and timeouts

---

### Task 6: Dashboard Pages

**Overview Page (/):**
```typescript
// app/(dashboard)/page.tsx
import { getSessionsToday, getDailyStats } from '@/lib/clickhouse'
import { getUser } from '@/lib/session'
import { StatsCard } from '@/components/dashboard/stats-card'
import { RecentSessions } from '@/components/dashboard/recent-sessions'

export default async function OverviewPage() {
  const user = await getUser()
  const sessions = await getSessionsToday(user.email)
  const stats = await getDailyStats(user.email, 7)

  const todayStats = stats[0] || { sessions: 0, cost: 0, input_tokens: 0, output_tokens: 0 }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Overview</h1>

      <div className="grid grid-cols-4 gap-4">
        <StatsCard title="Sessions Today" value={todayStats.sessions} />
        <StatsCard title="Cost Today" value={`$${todayStats.cost.toFixed(4)}`} />
        <StatsCard title="Input Tokens" value={todayStats.input_tokens.toLocaleString()} />
        <StatsCard title="Output Tokens" value={todayStats.output_tokens.toLocaleString()} />
      </div>

      <RecentSessions sessions={sessions.slice(0, 10)} />
    </div>
  )
}
```

**Sessions Page (/sessions):**
- Session list with pagination
- Filter by date range
- Search by session ID
- Click to view session details (future)

**Daily Page (/daily):**
- Line chart: cost over time
- Bar chart: token usage by day
- Table: daily breakdown

- [x] **6.1** Create dashboard layout with navigation
- [x] **6.2** Build Overview page with stats cards
- [x] **6.3** Build Sessions page with table and filters
- [x] **6.4** Build Daily page with charts
- [x] **6.5** Add loading states and error handling

---

### Task 7: Docker Compose for Coolify

```yaml
# dashboard/docker-compose.yaml
version: '3.8'

services:
  dashboard:
    build:
      context: .
      dockerfile: Dockerfile
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - SUPABASE_URL=${SUPABASE_URL}
      - SUPABASE_ANON_KEY=${SUPABASE_ANON_KEY}
      - SUPABASE_SERVICE_ROLE_KEY=${SUPABASE_SERVICE_ROLE_KEY}
      - CLICKHOUSE_URL=${CLICKHOUSE_URL}
      - CLICKHOUSE_USER=${CLICKHOUSE_USER}
      - CLICKHOUSE_PASSWORD=${CLICKHOUSE_PASSWORD}
      - CLICKHOUSE_DATABASE=${CLICKHOUSE_DATABASE}
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:3000/api/health"]
      interval: 30s
      timeout: 10s
      retries: 3
```

```dockerfile
# dashboard/Dockerfile
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
EXPOSE 3000
CMD ["node", "server.js"]
```

- [x] **7.1** Create Dockerfile with multi-stage build
- [x] **7.2** Create docker-compose.yaml with env vars
- [x] **7.3** Add health check endpoint
- [x] **7.4** Test local Docker build

---

### Acceptance Criteria

- [x] **AC 1:** Given agent key in credentials, When `/zeude` is typed, Then browser opens with logged-in dashboard
- [x] **AC 2:** Given invalid/expired OTT, When accessing /auth, Then redirect to error page
- [x] **AC 3:** Given logged-in user, When viewing Overview, Then today's sessions and costs are displayed
- [x] **AC 4:** Given logged-in user, When viewing Sessions, Then can browse/filter session list
- [x] **AC 5:** Given logged-in user, When viewing Daily, Then see charts with 30-day history
- [x] **AC 6:** Given docker-compose.yaml, When deployed to Coolify, Then dashboard is accessible

---

## Additional Context

### Dependencies

| Package | Version | Purpose |
|---------|---------|---------|
| next | 15.x | Framework |
| @supabase/supabase-js | 2.x | Database client |
| @clickhouse/client | 1.x | Analytics DB |
| tailwindcss | 3.x | Styling |
| recharts | 2.x | Charts |
| lucide-react | latest | Icons |

### Testing Strategy

1. **API Tests:**
   - OTT generation with valid/invalid agent key
   - OTT validation and session creation
   - Session middleware authentication

2. **Integration Tests:**
   - End-to-end `/zeude` flow
   - ClickHouse query responses
   - Dashboard page rendering

3. **Manual Testing:**
   - Install shim, run `/zeude`, verify login
   - Check all dashboard pages load correctly
   - Test Docker deployment locally

### Security Considerations

| Risk | Mitigation |
|------|------------|
| OTT replay attack | 60-second expiry + single use (deleted after validation) |
| Session hijacking | HTTP-only cookie, Secure flag in production |
| ClickHouse injection | Parameterized queries only |
| API key exposure | Never log agent keys, use server-side only |

### Environment Variables

```env
# Supabase
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_ANON_KEY=xxx
SUPABASE_SERVICE_ROLE_KEY=xxx

# ClickHouse
CLICKHOUSE_URL=http://localhost:8123
CLICKHOUSE_USER=default
CLICKHOUSE_PASSWORD=
CLICKHOUSE_DATABASE=default

# App
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

---

## Definition of Done (Phase 2.1)

1. `/zeude` command opens browser with auto-login
2. Overview page shows today's stats
3. Sessions page lists sessions with filters
4. Daily page shows charts with trends
5. Docker Compose deploys to Coolify successfully
