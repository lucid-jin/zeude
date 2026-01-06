# Zeude 시스템 데이터 흐름 문서

> 이 문서는 Zeude 시스템의 전체 데이터 흐름을 설명합니다.
> Dashboard API, Zeude CLI Shim, Claude Code, ClickHouse, Supabase 간의 데이터 이동을 포함합니다.

## 목차

1. [핵심 식별자 매핑](#1-핵심-식별자-매핑)
2. [전체 데이터 흐름 다이어그램](#2-전체-데이터-흐름-다이어그램)
3. [컴포넌트별 상세 설명](#3-컴포넌트별-상세-설명)
4. [Bedrock 유저 처리 흐름](#4-bedrock-유저-이메일-없음-처리-흐름)
5. [데이터베이스 스키마](#5-데이터베이스-스키마)
6. [API 엔드포인트](#6-api-엔드포인트)
7. [환경 변수](#7-환경-변수)
8. [주요 파일 위치](#8-주요-파일-위치)
9. [Rate Limiting & 보안](#9-rate-limiting--보안)
10. [데이터 보존 정책](#10-데이터-보존-정책-ttl)
11. [스킬/커맨드/에이전트 사용량 추적](#11-스킬커맨드에이전트-사용량-추적)

---

## 1. 핵심 식별자 매핑

| 식별자 | 출처 | 저장소 | 용도 |
|--------|------|--------|------|
| **Supabase UUID** | 유저 생성시 | `zeude_users.id`, `ResourceAttributes['zeude.user.id']` | 시스템 전반의 주요 식별자 |
| **Agent Key** | 유저 생성시 생성 | `zeude_users.agent_key` | API 인증 (`zd_[64 hex chars]` 형식) |
| **Claude User ID** | Claude Code 네이티브 텔레메트리 | `LogAttributes['user.id']` | Claude 내부 사용자 ID (Supabase UUID와 다름) |
| **User Email** | Auth/OTEL | `zeude_users.email`, `LogAttributes['user.email']`, `ResourceAttributes['zeude.user.email']` | 표시 이름, Bedrock 폴백 |
| **Session ID** | Claude Code | `LogAttributes['session.id']` | 세션 내 이벤트 그룹화 |
| **Team** | Config | `zeude_users.team`, `ResourceAttributes['zeude.team']` | 접근 제어 & 필터링 |
| **Org ID** | Claude Code | `LogAttributes['organization.id']` | 멀티테넌트 격리 |

---

## 2. 전체 데이터 흐름 다이어그램

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         사용자: claude [command]                         │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                           Zeude CLI Shim                                │
│                        (~/.zeude/bin/claude)                            │
│  ┌────────────────────────────────────────────────────────────────────┐ │
│  │ 1. Check Updates (autoupdate.Check())                              │ │
│  │ 2. Find Real Claude Binary (resolver.FindRealBinary())            │ │
│  │ 3. Sync MCP Config (mcpconfig.Sync())                             │ │
│  │ 4. Inject OTEL Environment Variables                               │ │
│  │ 5. Execute Real Claude (syscall.Exec())                           │ │
│  └────────────────────────────────────────────────────────────────────┘ │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
         ┌──────────────────────────┼──────────────────────────┐
         │                          │                          │
         ▼                          ▼                          ▼
┌─────────────────┐    ┌─────────────────────┐    ┌─────────────────────┐
│ Config Fetch    │    │ OTEL Injection      │    │ Hook Installation   │
│                 │    │                     │    │                     │
│ GET /api/config │    │ OTEL_RESOURCE_      │    │ ~/.claude.json      │
│ Auth: Bearer    │    │ ATTRIBUTES:         │    │ ~/.claude/hooks/    │
│ zd_xxx          │    │ • zeude.user.id     │    │ ~/.claude/settings  │
│                 │    │ • zeude.user.email  │    │                     │
└────────┬────────┘    │ • zeude.team        │    └─────────────────────┘
         │             └──────────┬──────────┘
         │                        │
         ▼                        ▼
┌─────────────────┐    ┌─────────────────────────────────────────────────┐
│ Supabase        │    │ Claude Code (Real Binary)                       │
│                 │    │                                                  │
│ • zeude_users   │    │  ┌───────────────────────────────────────────┐  │
│ • zeude_mcp_    │    │  │ Native OTEL Telemetry:                    │  │
│   servers       │    │  │ • LogAttributes['user.id'] (Claude ID)   │  │
│ • zeude_hooks   │    │  │ • LogAttributes['user.email']            │  │
│ • zeude_skills  │    │  │ • LogAttributes['input_tokens']          │  │
│                 │    │  │ • LogAttributes['output_tokens']         │  │
└─────────────────┘    │  │ • LogAttributes['model']                 │  │
                       │  │ • LogAttributes['session.id']            │  │
                       │  └───────────────────────────────────────────┘  │
                       │                                                  │
                       │  ┌───────────────────────────────────────────┐  │
                       │  │ Zeude Resource Attributes (주입됨):       │  │
                       │  │ • zeude.user.id (Supabase UUID)          │  │
                       │  │ • zeude.user.email                        │  │
                       │  │ • zeude.team                              │  │
                       │  └───────────────────────────────────────────┘  │
                       └────────────────────┬────────────────────────────┘
                                            │
              ┌─────────────────────────────┴─────────────────────────────┐
              │                                                           │
              ▼                                                           ▼
┌───────────────────────────────┐              ┌──────────────────────────────┐
│ Hook: UserPromptSubmit        │              │ OTEL Collector               │
│                               │              │ otel2.zep.us:4318            │
│ POST /api/prompts             │              │                              │
│ {sessionId, prompt, cwd}      │              │ Protocol: http/protobuf      │
│                               │              └──────────────┬───────────────┘
│ Env Variables:                │                             │
│ • ZEUDE_AGENT_KEY            │                             │
│ • ZEUDE_USER_EMAIL           │                             │
│ • ZEUDE_TEAM                 │                             │
└───────────────┬───────────────┘                             │
                │                                             │
                ▼                                             ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                            ClickHouse                                    │
│  ┌────────────────────────────────┐  ┌────────────────────────────────┐ │
│  │ claude_code_logs (Raw OTEL)    │  │ ai_prompts (Hook Data)         │ │
│  │                                │  │                                │ │
│  │ • LogAttributes (JSON)         │  │ • session_id                   │ │
│  │   - user.id (Claude ID)       │  │ • user_id (Supabase UUID)      │ │
│  │   - user.email                │  │ • user_email                   │ │
│  │   - input_tokens              │  │ • team                         │ │
│  │   - output_tokens             │  │ • prompt_text                  │ │
│  │   - model                     │  │ • timestamp                    │ │
│  │                                │  │                                │ │
│  │ • ResourceAttributes (JSON)    │  │ TTL: 180 days                  │ │
│  │   - zeude.user.id (Supabase)  │  └────────────────────────────────┘ │
│  │   - zeude.user.email          │                                     │
│  │   - zeude.team                │                                     │
│  │                                │                                     │
│  │ TTL: 90 days                   │                                     │
│  └────────────────┬───────────────┘                                     │
│                   │                                                      │
│                   ▼                                                      │
│  ┌────────────────────────────────────────────────────────────────────┐ │
│  │ token_usage_hourly (Materialized View - SummingMergeTree)          │ │
│  │                                                                     │ │
│  │ ORDER BY: (org_id, user_id, model_id, mcp_server, hour)           │ │
│  │                                                                     │ │
│  │ user_email: anyIf(email, email != '') - 비어있지 않은 값 선호      │ │
│  │                                                                     │ │
│  │ Aggregated: SUM(input_tokens, output_tokens, cache_tokens, cost)  │ │
│  │                                                                     │ │
│  │ TTL: 90 days                                                       │ │
│  └────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                       Dashboard API (Next.js)                           │
│                                                                          │
│  ┌────────────────────────────────────────────────────────────────────┐ │
│  │ GET /api/leaderboard                                               │ │
│  │                                                                     │ │
│  │ 1. Query token_usage_hourly (GROUP BY user_id)                    │ │
│  │ 2. If user_email is empty:                                         │ │
│  │    - Lookup ResourceAttributes['zeude.user.id'] from logs         │ │
│  │    - Query Supabase zeude_users with that UUID                    │ │
│  │    - Get email from Supabase                                       │ │
│  │ 3. Return top 10 by tokens + top 10 by cache efficiency           │ │
│  └────────────────────────────────────────────────────────────────────┘ │
│                                                                          │
│  ┌────────────────────────────────────────────────────────────────────┐ │
│  │ POST /api/chat (AI Agent)                                          │ │
│  │                                                                     │ │
│  │ Uses UserIdentifier: { userId?, userEmail? }                       │ │
│  │ Query ai_prompts with buildUserWhereClause()                       │ │
│  │ - Bedrock: user_id = {userId}                                     │ │
│  │ - Others: user_email = {userEmail}                                │ │
│  └────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 3. 컴포넌트별 상세 설명

### 3.1 Zeude CLI Shim

**위치**: `/zeude/cmd/claude/main.go`

CLI Shim은 사용자가 `claude` 명령을 실행할 때 가장 먼저 실행되는 래퍼입니다.

**실행 순서:**

1. **Update Check** - 새 버전 확인
2. **Find Real Binary** - 실제 Claude 실행 파일 찾기
3. **Sync MCP Config** - Dashboard에서 설정 동기화
4. **Show Banner** - 인터랙티브 모드에서 환영 메시지 표시
5. **Inject OTEL** - 텔레메트리 환경변수 주입
6. **Exec Claude** - 실제 Claude 바이너리 실행 (프로세스 교체)

### 3.2 Config Sync Module

**위치**: `/zeude/internal/mcpconfig/sync.go`

```
┌─────────────────────────┐
│ getAgentKey()           │ Read ~/.zeude/credentials
└────────────┬────────────┘
             │
             ▼
┌─────────────────────────────────┐
│ fetchConfig(agentKey)           │ GET /api/config/[agentKey]
│ Authorization: Bearer zd_xxx    │ Rate limit: 10 req/min
└────────────┬────────────────────┘
             │
             ├─ Success: Save to cache (48h TTL)
             │
             ├─ Network Error: Load from cache
             │
             └─ Auth Error: Clear cache & return
```

**생성/수정되는 파일:**

| 파일 | 용도 |
|------|------|
| `~/.zeude/credentials` | Agent key 저장 (0600 권한) |
| `~/.zeude/config-cache.json` | 캐시된 설정 (48시간 TTL) |
| `~/.zeude/managed-keys.json` | 관리되는 MCP 키 추적 |
| `~/.zeude/managed-hooks.json` | 관리되는 Hook 추적 |
| `~/.claude.json` | MCP 서버 설정 |
| `~/.claude/hooks/{event}/` | Hook 스크립트 |
| `~/.claude/settings.json` | Hook 등록 |

### 3.3 OTEL Collector

**엔드포인트**: `otel2.zep.us:4318`
**프로토콜**: `http/protobuf`

Claude Code의 네이티브 텔레메트리를 수집하여 ClickHouse로 전달합니다.

---

## 4. Bedrock 유저 (이메일 없음) 처리 흐름

Bedrock 유저는 Claude Code 네이티브 텔레메트리에 이메일이 포함되지 않습니다.

```
Bedrock User (no email in Claude telemetry)
         │
         ▼
┌────────────────────────────────────────────────┐
│ Claude Code emits:                             │
│ • LogAttributes['user.id'] = "abc123..." (hash)│
│ • LogAttributes['user.email'] = "" (empty!)   │
└────────────────────────────────────────────────┘
         │
         │ Zeude CLI shim injects:
         ▼
┌────────────────────────────────────────────────┐
│ ResourceAttributes:                            │
│ • zeude.user.id = "uuid-from-supabase"        │
│ • zeude.user.email = "user@example.com"       │
│ • zeude.team = "engineering"                   │
└────────────────────────────────────────────────┘
         │
         ▼
┌────────────────────────────────────────────────┐
│ Leaderboard Query:                             │
│                                                │
│ 1. Query token_usage_hourly                   │
│    - user_email may be empty                   │
│                                                │
│ 2. For users without email:                    │
│    SELECT ResourceAttributes['zeude.user.id'] │
│    FROM claude_code_logs                       │
│                                                │
│ 3. Query Supabase:                            │
│    SELECT email FROM zeude_users               │
│    WHERE id = zeude.user.id (UUID)            │
│                                                │
│ 4. Display email instead of hash              │
└────────────────────────────────────────────────┘
```

---

## 5. 데이터베이스 스키마

### 5.1 Supabase (PostgreSQL)

#### zeude_users
```sql
CREATE TABLE zeude_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  name TEXT,
  agent_key TEXT UNIQUE,  -- zd_[64 hex chars]
  team TEXT,
  role TEXT DEFAULT 'member',  -- 'admin' | 'member'
  status TEXT DEFAULT 'active',  -- 'active' | 'inactive'
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  invited_by UUID REFERENCES zeude_users(id)
);
```

#### zeude_mcp_servers
```sql
CREATE TABLE zeude_mcp_servers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  command TEXT NOT NULL,
  args JSONB DEFAULT '[]',
  env JSONB DEFAULT '{}',
  teams TEXT[] DEFAULT '{}',
  is_global BOOLEAN DEFAULT false,
  status TEXT DEFAULT 'active',
  created_by UUID REFERENCES zeude_users(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
```

#### zeude_hooks
```sql
CREATE TABLE zeude_hooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  event TEXT NOT NULL,  -- UserPromptSubmit, Stop, PreToolUse, PostToolUse
  description TEXT,
  script_content TEXT NOT NULL,
  script_type TEXT DEFAULT 'bash',  -- bash, python, node
  env JSONB DEFAULT '{}',
  teams TEXT[] DEFAULT '{}',
  is_global BOOLEAN DEFAULT false,
  status TEXT DEFAULT 'active',
  created_by UUID REFERENCES zeude_users(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
```

#### zeude_skills
```sql
CREATE TABLE zeude_skills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,  -- /skill-name for CLI
  description TEXT,
  content TEXT NOT NULL,
  teams TEXT[] DEFAULT '{}',
  is_global BOOLEAN DEFAULT false,
  status TEXT DEFAULT 'active',
  created_by UUID REFERENCES zeude_users(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
```

### 5.2 ClickHouse

#### claude_code_logs (Raw OTEL)
```sql
CREATE TABLE claude_code_logs (
  Timestamp DateTime64(9),
  TraceId String,
  SpanId String,
  TraceFlags UInt32,
  SeverityText LowCardinality(String),
  SeverityNumber Int32,
  ServiceName LowCardinality(String),
  Body String,
  ResourceSchemaUrl String,
  ResourceAttributes Map(LowCardinality(String), String),
  ScopeSchemaUrl String,
  ScopeName String,
  ScopeVersion String,
  ScopeAttributes Map(LowCardinality(String), String),
  LogAttributes Map(LowCardinality(String), String)
)
ENGINE = MergeTree()
PARTITION BY toDate(Timestamp)
ORDER BY (Timestamp)
TTL toDateTime(Timestamp) + INTERVAL 90 DAY DELETE;
```

**주요 LogAttributes:**
- `user.id` - Claude Code 사용자 ID (해시)
- `user.email` - 이메일 (Bedrock은 빈 문자열)
- `session.id` - 세션 UUID
- `model` - 모델명
- `organization.id` - 조직 ID
- `input_tokens`, `output_tokens` - 토큰 수
- `cache_read_tokens`, `cache_creation_tokens` - 캐시 토큰
- `cost_usd` - 비용
- `duration_ms` - 요청 시간
- `mcp.server` - MCP 서버명

**주요 ResourceAttributes:**
- `zeude.user.id` - Supabase UUID (CLI가 주입)
- `zeude.user.email` - 이메일 (CLI가 주입)
- `zeude.team` - 팀명 (CLI가 주입)

#### token_usage_hourly (Materialized View)
```sql
CREATE MATERIALIZED VIEW token_usage_hourly
ENGINE = SummingMergeTree()
ORDER BY (org_id, user_id, model_id, mcp_server, hour)
TTL toDateTime(hour) + INTERVAL 90 DAY DELETE
AS SELECT
    LogAttributes['organization.id'] as org_id,
    LogAttributes['user.id'] as user_id,
    anyIf(LogAttributes['user.email'], LogAttributes['user.email'] != '') as user_email,
    LogAttributes['model'] as model_id,
    LogAttributes['mcp.server'] as mcp_server,
    toStartOfHour(Timestamp) as hour,
    sum(toInt64OrZero(LogAttributes['input_tokens'])) as input_tokens,
    sum(toInt64OrZero(LogAttributes['output_tokens'])) as output_tokens,
    sum(toInt64OrZero(LogAttributes['cache_read_tokens'])) as cache_read_tokens,
    sum(toInt64OrZero(LogAttributes['cache_creation_tokens'])) as cache_creation_tokens,
    sum(toFloat64OrZero(LogAttributes['cost_usd'])) as cost_usd,
    count() as request_count,
    sum(toInt64OrZero(LogAttributes['duration_ms'])) as total_duration_ms
FROM claude_code_logs
WHERE toInt64OrZero(LogAttributes['input_tokens']) > 0
   OR toInt64OrZero(LogAttributes['output_tokens']) > 0
GROUP BY org_id, user_id, model_id, mcp_server, hour;
```

#### ai_prompts
```sql
CREATE TABLE ai_prompts (
    prompt_id UUID DEFAULT generateUUIDv4(),
    session_id String,
    user_id String,  -- Supabase UUID (works for Bedrock)
    user_email LowCardinality(String),  -- May be empty for Bedrock
    team LowCardinality(String) DEFAULT 'default',
    timestamp DateTime64(3) DEFAULT now64(3),
    prompt_text String,
    prompt_length UInt32 MATERIALIZED length(prompt_text),
    project_path String DEFAULT '',
    working_directory String DEFAULT ''
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (user_id, timestamp)
TTL toDateTime(timestamp) + INTERVAL 180 DAY DELETE;
```

---

## 6. API 엔드포인트

### GET /api/config/[agentKey]

MCP 설정 및 사용자 정보 조회

**인증**: `Authorization: Bearer zd_xxx`
**Rate Limit**: 10 req/min per agent key

**응답:**
```typescript
{
  mcpServers: {
    [key: string]: {
      command: string
      args: string[]
      env?: Record<string, string>
    }
  },
  skills: Array<{
    name: string
    slug: string
    description: string
    content: string
  }>,
  hooks: Array<{
    id: string
    name: string
    event: string
    description: string
    script: string
    scriptType: string
    env: Record<string, string>
  }>,
  configVersion: string,
  serverCount: number,
  skillCount: number,
  hookCount: number,
  userId: string,      // Supabase UUID
  userEmail: string,
  team: string
}
```

### POST /api/prompts

프롬프트 저장 (Hook에서 호출)

**인증**: `Authorization: Bearer zd_xxx`
**Rate Limit**: 60 req/min per agent key

**요청:**
```typescript
{
  sessionId: string
  prompt: string
  cwd?: string
  timestamp?: string
}
```

### GET /api/leaderboard

리더보드 조회

**인증**: Session required
**Query Params**: `period=7d|30d|90d`

**응답:**
```typescript
{
  topTokenUsers: Array<{
    rank: number
    userName: string
    value: number
    formattedValue: string
  }>,
  topEfficiencyUsers: Array<{...}>,
  period: string,
  updatedAt: string
}
```

### POST /api/status/[agentKey]

설치 상태 보고

**인증**: `Authorization: Bearer zd_xxx`
**Rate Limit**: 5 req/min per agent key

---

## 7. 환경 변수

### CLI가 주입하는 OTEL 환경변수

```bash
CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel2.zep.us/
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_METRICS_EXPORTER=otlp
OTEL_LOGS_EXPORTER=otlp
OTEL_TRACES_EXPORTER=otlp
OTEL_RESOURCE_ATTRIBUTES=zeude.user.id=<uuid>,zeude.user.email=<email>,zeude.team=<team>
```

### Hook에 주입되는 환경변수

```bash
ZEUDE_API_URL=https://cc.zep.works
ZEUDE_AGENT_KEY=zd_xxx...
ZEUDE_USER_EMAIL=user@example.com
ZEUDE_TEAM=engineering
```

### Dashboard 환경변수

```bash
SUPABASE_URL=...
SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
CLICKHOUSE_URL=https://clickhouse.zep.us
CLICKHOUSE_USER=...
CLICKHOUSE_PASSWORD=...
CLICKHOUSE_DATABASE=default
```

---

## 8. 주요 파일 위치

| 컴포넌트 | 파일 경로 |
|---------|----------|
| **CLI Entrypoint** | `/zeude/cmd/claude/main.go` |
| **OTEL Injection** | `/zeude/cmd/claude/main.go:injectTelemetryEnv()` |
| **Config Sync** | `/zeude/internal/mcpconfig/sync.go` |
| **Auto Update** | `/zeude/internal/autoupdate/check.go` |
| **Config API** | `/zeude/dashboard/src/app/api/config/[agentKey]/route.ts` |
| **Leaderboard API** | `/zeude/dashboard/src/app/api/leaderboard/route.ts` |
| **Prompt Ingest** | `/zeude/dashboard/src/app/api/prompts/route.ts` |
| **Chat API** | `/zeude/dashboard/src/app/api/chat/route.ts` |
| **Prompt Analytics** | `/zeude/dashboard/src/lib/prompt-analytics.ts` |
| **ClickHouse Client** | `/zeude/dashboard/src/lib/clickhouse.ts` |
| **Supabase Client** | `/zeude/dashboard/src/lib/supabase.ts` |
| **ClickHouse Tables** | `/zeude/dashboard/clickhouse/tables/` |
| **ClickHouse Migrations** | `/zeude/dashboard/clickhouse/migrations/` |

---

## 9. Rate Limiting & 보안

| 엔드포인트 | Limit | Window | 기준 |
|----------|-------|--------|------|
| `/api/config` | 10 req | 1분 | Agent key |
| `/api/prompts` | 60 req | 1분 | Agent key |
| `/api/status` | 5 req | 1분 | Agent key |

**Agent Key 형식**: `zd_` + 64 hexadecimal characters
**검증 정규식**: `/^zd_[a-f0-9]{64}$/`

---

## 10. 데이터 보존 정책 (TTL)

| 테이블 | TTL | 용도 |
|-------|-----|------|
| `claude_code_logs` | 90일 | Raw OTEL 데이터 |
| `token_usage_hourly` | 90일 | 시간별 집계 |
| `ai_prompts` | 180일 | 사용자 프롬프트 |

---

## 부록: 데이터 변환 파이프라인

### A. 사용자 식별 파이프라인

```
Claude Code User (may not have email)
    │
    ├─→ LogAttributes['user.id'] (Claude ID) → ClickHouse
    │
    ├─→ LogAttributes['user.email'] (may be empty)
    │
    └─→ ResourceAttributes['zeude.user.id'] (Supabase UUID)
             │
             ├─ Injected by CLI shim
             └─ Used to cross-reference Supabase table
                 → Retrieve email for Bedrock users
                 → Map Claude ID to Supabase UUID
```

### B. 프롬프트 수집 파이프라인

```
Claude Code Hook (UserPromptSubmit event)
    │
    └─→ Hook script receives: {session_id, prompt, cwd}
         │
         ├─ Injects env vars: ZEUDE_USER_EMAIL, ZEUDE_TEAM, etc.
         │
         └─→ POST /api/prompts
             │
             ├─ Lookup user.id from Supabase (by agent_key)
             │
             └─→ INSERT INTO ai_prompts (ClickHouse)
                 {session_id, user_id, user_email, team, prompt_text, timestamp}
```

### C. 설정 배포 파이프라인

```
Zeude Dashboard
    │
    └─→ zeude_users × zeude_mcp_servers × zeude_hooks
         │
         ├─ Filter: is_global OR team ∈ user.team
         │
         ├─ Transform: server names → kebab-case keys
         │
         └─→ Inject environment variables:
             {ZEUDE_API_URL, ZEUDE_AGENT_KEY, ZEUDE_USER_EMAIL, ZEUDE_TEAM}
                 │
                 └─→ Write to ~/.claude.json, ~/.claude/hooks/
```

---

## 11. 스킬/커맨드/에이전트 사용량 추적

사용자가 자연어 프롬프트를 사용하는지, 정의된 워크플로우(스킬, 커맨드, 에이전트)를 사용하는지 추적합니다.

### 11.1 프롬프트 타입 분류

| 타입 | 설명 | 예시 |
|------|------|------|
| **natural** | 일반 자연어 프롬프트 | "이 함수를 리팩토링해줘" |
| **skill** | 정의된 스킬 호출 (`/skill-name`) | `/commit`, `/bmad:workflow` |
| **command** | 내장 커맨드 호출 | `/help`, `/clear`, `/status` |
| **agent** | MCP 에이전트 호출 | (향후 지원 예정) |

### 11.2 데이터 흐름 다이어그램

```
┌─────────────────────────────────────────────────────────────────────────┐
│                    사용자 프롬프트 입력                                  │
│                                                                          │
│  자연어: "이 코드 수정해줘"    vs    스킬: "/commit -m 'fix bug'"        │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    UserPromptSubmit Hook                                │
│                                                                          │
│  프롬프트 텍스트를 캡처하여 Dashboard API로 전송                         │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    POST /api/prompts                                    │
│  ┌────────────────────────────────────────────────────────────────────┐ │
│  │ detectPromptType(prompt) 함수 실행:                                │ │
│  │                                                                     │ │
│  │ 1. /skill-name 패턴 매칭 → prompt_type = 'skill'                  │ │
│  │ 2. /help, /clear 등 내장 커맨드 → prompt_type = 'command'         │ │
│  │ 3. 그 외 → prompt_type = 'natural'                                │ │
│  │                                                                     │ │
│  │ invoked_name = 추출된 스킬/커맨드 이름 (예: "commit", "bmad:workflow") │ │
│  └────────────────────────────────────────────────────────────────────┘ │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    ClickHouse ai_prompts 테이블                         │
│                                                                          │
│  INSERT INTO ai_prompts (                                               │
│    session_id, user_id, user_email, team, timestamp,                    │
│    prompt_text, prompt_length,                                          │
│    prompt_type,    ← NEW: 'natural' | 'skill' | 'command' | 'agent'    │
│    invoked_name,   ← NEW: 스킬/커맨드 이름 (예: "commit")              │
│    project_path, working_directory                                      │
│  )                                                                      │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    Analytics Functions                                  │
│                                                                          │
│  ┌────────────────────────────────────────────────────────────────────┐ │
│  │ getUserPromptTypeStats()   - 유저별 프롬프트 타입 분포             │ │
│  │ getUserTopSkills()         - 유저별 자주 사용하는 스킬 Top N       │ │
│  │ getTeamPromptTypeStats()   - 팀별 프롬프트 타입 분포               │ │
│  │ getTeamTopSkills()         - 팀별 자주 사용하는 스킬 Top N         │ │
│  │ getSkillUsageTrend()       - 시간별 스킬 사용 트렌드               │ │
│  │ getSkillAdoptionRate()     - 스킬 채택률 (스킬 사용 유저 비율)     │ │
│  └────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────┘
```

### 11.3 프롬프트 타입 감지 로직

```typescript
// /api/prompts/route.ts

const SKILL_PATTERN = /^\/([a-zA-Z0-9_:-]+)/

function detectPromptType(prompt: string): { promptType: string; invokedName: string } {
  const trimmed = prompt.trim()
  const match = trimmed.match(SKILL_PATTERN)

  if (match) {
    const name = match[1]

    // 콜론 포함 (예: /bmad:workflow) → 스킬
    if (name.includes(':')) {
      return { promptType: 'skill', invokedName: name }
    }

    // 내장 커맨드 목록
    const builtinCommands = [
      'help', 'clear', 'compact', 'config', 'cost',
      'doctor', 'init', 'login', 'logout', 'memory',
      'model', 'permissions', 'review', 'status', 'tasks', 'vim'
    ]

    if (builtinCommands.includes(name.toLowerCase())) {
      return { promptType: 'command', invokedName: name }
    }

    // 그 외 /xxx → 스킬
    return { promptType: 'skill', invokedName: name }
  }

  return { promptType: 'natural', invokedName: '' }
}
```

### 11.4 ClickHouse 스키마 (Migration 007)

```sql
-- ai_prompts 테이블에 추가된 컬럼

-- 프롬프트 타입: 'natural', 'skill', 'command', 'agent'
prompt_type LowCardinality(String) DEFAULT 'natural'

-- 호출된 스킬/커맨드 이름 (예: "commit", "bmad:workflow")
invoked_name String DEFAULT ''

-- 인덱스 추가
INDEX idx_prompt_type (prompt_type) TYPE bloom_filter GRANULARITY 1
```

### 11.5 분석 쿼리 예시

#### 프롬프트 타입 분포
```sql
SELECT
  prompt_type,
  count() as count,
  round(count() * 100.0 / sum(count()) OVER (), 1) as percentage
FROM ai_prompts
WHERE team = 'engineering'
  AND timestamp >= now() - INTERVAL 30 DAY
GROUP BY prompt_type
ORDER BY count DESC

-- 결과 예시:
-- natural  | 1500 | 75%
-- skill    | 400  | 20%
-- command  | 100  | 5%
```

#### 인기 스킬 Top 10
```sql
SELECT
  invoked_name,
  count() as usage_count,
  count(DISTINCT user_id) as unique_users
FROM ai_prompts
WHERE team = 'engineering'
  AND timestamp >= now() - INTERVAL 30 DAY
  AND prompt_type IN ('skill', 'command')
  AND invoked_name != ''
GROUP BY invoked_name
ORDER BY usage_count DESC
LIMIT 10

-- 결과 예시:
-- commit          | 250 | 15
-- bmad:workflow   | 120 | 8
-- review-pr       | 80  | 12
```

#### 스킬 채택률
```sql
SELECT
  count(DISTINCT user_id) as total_users,
  count(DISTINCT CASE WHEN prompt_type IN ('skill', 'command') THEN user_id END) as skill_users,
  round(skill_users * 100.0 / total_users, 1) as adoption_rate
FROM ai_prompts
WHERE team = 'engineering'
  AND timestamp >= now() - INTERVAL 30 DAY

-- 결과 예시:
-- total_users: 20
-- skill_users: 12
-- adoption_rate: 60%
```

#### 일별 스킬 사용 트렌드
```sql
SELECT
  toDate(timestamp) as date,
  countIf(prompt_type = 'natural') as natural,
  countIf(prompt_type = 'skill') as skill,
  countIf(prompt_type = 'command') as command
FROM ai_prompts
WHERE team = 'engineering'
  AND timestamp >= now() - INTERVAL 14 DAY
GROUP BY date
ORDER BY date ASC
```

### 11.6 Analytics API (prompt-analytics.ts)

| 함수 | 설명 | 캐시 |
|------|------|------|
| `getUserPromptTypeStats()` | 유저별 프롬프트 타입 분포 | 60초 |
| `getUserTopSkills()` | 유저별 자주 사용하는 스킬 | 60초 |
| `getTeamPromptTypeStats()` | 팀별 프롬프트 타입 분포 | 60초 |
| `getTeamTopSkills()` | 팀별 자주 사용하는 스킬 | 60초 |
| `getSkillUsageTrend()` | 일별 스킬 사용 트렌드 | 60초 |
| `getSkillAdoptionRate()` | 팀의 스킬 채택률 | 120초 |

### 11.7 주요 파일

| 파일 | 용도 |
|------|------|
| `clickhouse/migrations/007_prompt_type_tracking.sql` | 스키마 마이그레이션 |
| `clickhouse/tables/ai_prompts.sql` | 테이블 정의 |
| `src/app/api/prompts/route.ts` | 프롬프트 타입 감지 및 저장 |
| `src/lib/prompt-analytics.ts` | 분석 쿼리 함수 |

---

*마지막 업데이트: 2025-01-06*
