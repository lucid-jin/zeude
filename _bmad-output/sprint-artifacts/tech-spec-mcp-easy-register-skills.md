# Tech-Spec: MCP Easy Registration & Skills Management

**Created:** 2025-12-22
**Status:** Ready for Development

---

## Overview

### Problem Statement

현재 Zeude 대시보드의 MCP 서버 등록 UX는 사용자가 command, args, env를 수동으로 입력해야 하며, 어떤 MCP 서버가 있는지 발견하기 어렵다. 또한 Claude Skills(재사용 가능한 프롬프트/워크플로우)를 팀별로 관리할 방법이 없다.

### Solution

1. **MCP Easy Registration**: JSON 붙여넣기, 내장 프리셋, npm 패키지명 입력으로 쉽게 등록
2. **Skills Management**: Markdown 기반 스킬 정의 + 팀별 공유 기능

### Scope

**In Scope:**
- MCP 등록 개선 (JSON import, 프리셋, 연결 테스트)
- MCP 설치 상태 체크 및 원클릭 설치
- Skills CRUD (생성, 조회, 수정, 삭제)
- Skills 팀 할당 (Global 또는 특정 팀)
- Textarea UI 컴포넌트 추가

**Out of Scope:**
- 외부 MCP 마켓플레이스 API 연동
- Skills 실행 로그/통계
- Skills 버전 관리

---

## Context for Development

### Codebase Patterns

| 영역 | 패턴 |
|------|------|
| **Database** | Supabase, UUID PK, JSONB for config, TEXT[] for teams |
| **API** | Next.js App Router, session auth, admin role check |
| **UI** | Radix UI + Tailwind, Dialog pattern for CRUD |
| **Team Assignment** | `teams TEXT[]` + `is_global BOOLEAN` |

### Files to Reference

```
# 기존 MCP 구현 (참조용)
zeude/dashboard/src/app/(admin)/admin/mcp/page.tsx
zeude/dashboard/src/app/api/admin/mcp/route.ts
zeude/dashboard/src/app/api/admin/mcp/[id]/route.ts

# DB 스키마
zeude/dashboard/supabase/migrations/20251222000001_phase2_team_mcp.sql

# UI 컴포넌트
zeude/dashboard/src/components/ui/input.tsx
zeude/dashboard/src/components/ui/dialog.tsx
zeude/dashboard/src/components/ui/badge.tsx

# 네비게이션
zeude/dashboard/src/components/admin/nav.tsx

# 타입 정의
zeude/dashboard/src/lib/database.types.ts
```

### Technical Decisions

1. **프리셋 데이터**: 코드 내 하드코딩 (JSON 파일 또는 상수)
2. **Markdown 에디터**: 단순 Textarea 사용 (리치 에디터 불필요)
3. **Skills 테이블**: MCP 서버 패턴 따름 (teams, is_global)
4. **연결 테스트**: 클라이언트에서 서버로 요청, 서버에서 MCP 프로세스 실행 후 결과 반환

---

## Implementation Plan

### Tasks

#### Phase 1: MCP Easy Registration

- [ ] **Task 1.1**: MCP 프리셋 데이터 정의
  - 파일: `src/lib/mcp-presets.ts`
  - 내용: PostgreSQL, Filesystem, GitHub, Fetch, Notion, Slack 등 인기 MCP 서버 설정

- [ ] **Task 1.2**: JSON Import 기능 추가
  - 파일: `admin/mcp/page.tsx`
  - 기능: claude.json 형식 붙여넣기 → 파싱 → 폼 자동 채우기
  - UI: "Import JSON" 탭 또는 버튼

- [ ] **Task 1.3**: 프리셋 선택 UI
  - 파일: `admin/mcp/page.tsx`
  - 기능: 프리셋 그리드 → 클릭 시 폼 자동 채우기
  - UI: 아이콘 + 이름 카드 형태

- [ ] **Task 1.4**: 연결 테스트 기능
  - API: `POST /api/admin/mcp/test`
  - 기능: command + args 실행 후 성공/실패 반환
  - UI: "Test Connection" 버튼 + 결과 표시

- [ ] **Task 1.5**: 위자드 스텝 UI (선택적)
  - 기존 단일 모달 → 3단계 스텝으로 분리
  - Step 1: 방식 선택 (프리셋/JSON/수동)
  - Step 2: 설정 입력
  - Step 3: 팀 할당 + 테스트

#### Phase 2: Skills Management

- [ ] **Task 2.1**: Textarea UI 컴포넌트 생성
  - 파일: `src/components/ui/textarea.tsx`
  - 패턴: Input 컴포넌트와 동일한 스타일링

- [ ] **Task 2.2**: Skills DB 마이그레이션
  - 파일: `supabase/migrations/2025XXXX_skills.sql`
  - 테이블 구조:
    ```sql
    CREATE TABLE zeude_skills (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,  -- /skill-name 형태
      description TEXT,
      content TEXT NOT NULL,       -- Markdown 내용
      teams TEXT[] NOT NULL DEFAULT '{}',
      is_global BOOLEAN NOT NULL DEFAULT false,
      status TEXT NOT NULL DEFAULT 'active',
      created_by UUID REFERENCES zeude_users(id),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX idx_skills_teams ON zeude_skills USING GIN (teams);
    CREATE INDEX idx_skills_status ON zeude_skills (status);
    ```

- [ ] **Task 2.3**: Skills 타입 정의
  - 파일: `src/lib/database.types.ts`
  - 타입: `Skill`, `NewSkill`, `SkillUpdate`

- [ ] **Task 2.4**: Skills API 라우트
  - `GET/POST /api/admin/skills` - 목록 조회 + 생성
  - `PATCH/DELETE /api/admin/skills/[id]` - 수정 + 삭제
  - 패턴: MCP API와 동일

- [ ] **Task 2.5**: Skills 관리 페이지
  - 파일: `src/app/(admin)/admin/skills/page.tsx`
  - 기능: 테이블 + Create/Edit Dialog
  - 폼 필드: Name, Slug, Description, Content (textarea), Teams

- [ ] **Task 2.6**: Admin Nav 업데이트
  - 파일: `src/components/admin/nav.tsx`
  - 추가: Skills 메뉴 항목 (아이콘: Sparkles 또는 Wand2)

- [ ] **Task 2.7**: Skills Config API (팀 멤버용)
  - 파일: `src/app/api/config/[agentKey]/route.ts`
  - 수정: MCP와 함께 Skills도 반환
  - 필터: 팀 기반 + is_global

#### Phase 3: MCP Installation Status & One-Click Install

- [ ] **Task 3.1**: 설치 상태 저장용 DB 테이블
  - 파일: `supabase/migrations/2025XXXX_mcp_install_status.sql`
  - 테이블 구조:
    ```sql
    CREATE TABLE zeude_mcp_install_status (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES zeude_users(id) ON DELETE CASCADE,
      mcp_server_id UUID NOT NULL REFERENCES zeude_mcp_servers(id) ON DELETE CASCADE,
      installed BOOLEAN NOT NULL DEFAULT false,
      version TEXT,  -- 설치된 버전 (예: "1.2.0")
      last_checked_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(user_id, mcp_server_id)
    );
    CREATE INDEX idx_mcp_install_user ON zeude_mcp_install_status (user_id);
    ```

- [ ] **Task 3.2**: CLI에서 설치 상태 체크 로직
  - 파일: `zeude/internal/mcpconfig/install.go` (신규)
  - 기능:
    - npx 패키지: `npm list -g <package>` 또는 캐시 확인
    - uvx 패키지: `uv pip show <package>` 실행
    - 버전 파싱 후 반환
  - 구조:
    ```go
    type InstallStatus struct {
      ServerName string `json:"serverName"`
      Installed  bool   `json:"installed"`
      Version    string `json:"version,omitempty"`
    }

    func CheckInstallStatus(servers map[string]MCPServer) []InstallStatus
    ```

- [ ] **Task 3.3**: CLI에서 설치 상태 리포트 API 호출
  - 파일: `zeude/internal/mcpconfig/sync.go` (수정)
  - 기능: Sync() 완료 후 설치 상태 체크 → Dashboard로 POST
  - API: `POST /api/status/[agentKey]`
  - Payload:
    ```json
    {
      "installStatus": [
        { "serverName": "postgres", "installed": true, "version": "1.2.0" },
        { "serverName": "github", "installed": false }
      ]
    }
    ```

- [ ] **Task 3.4**: 설치 상태 수신 API
  - 파일: `src/app/api/status/[agentKey]/route.ts` (신규)
  - 기능: agent_key로 user 조회 → mcp_install_status 업데이트
  - 보안: rate limiting, agent_key 검증

- [ ] **Task 3.5**: MCP 목록에 설치 상태 표시 UI
  - 파일: `admin/mcp/page.tsx` (수정)
  - 기능: 각 MCP 서버별로 팀원들의 설치 상태 집계 표시
  - UI:
    ```
    🐘 PostgreSQL   ✅ Synced   👥 3/5 installed
                                [View Details]
    ```

- [ ] **Task 3.6**: 개인별 설치 상태 상세 보기
  - 파일: `admin/mcp/page.tsx` (수정)
  - UI: 모달 또는 확장 패널로 각 팀원 설치 현황
    ```
    Installation Status - PostgreSQL
    ─────────────────────────────────
    ✅ @jaegyu     v1.2.0   (2 min ago)
    ⚠️ @member1    Not installed
    ✅ @member2    v1.1.0   (1 hour ago)
    ```

- [ ] **Task 3.7**: 설치 명령어 복사 버튼
  - 파일: `admin/mcp/page.tsx` (수정)
  - UI: "Copy Install Command" 버튼
  - 출력:
    - npx: `npm install -g @modelcontextprotocol/server-postgres`
    - uvx: `uv pip install mcp-server-fetch`

- [ ] **Task 3.8**: CLI 일괄 설치 명령어 (선택적)
  - 파일: `zeude/cmd/zeude/main.go` (신규 또는 수정)
  - 명령어: `zeude mcp install`
  - 기능: 동기화된 모든 MCP 서버 설치
  - 출력:
    ```
    Installing MCP servers...
    ✅ postgres (already installed v1.2.0)
    📦 Installing github...
    ✅ github (installed v1.0.0)
    📦 Installing fetch (uvx)...
    ✅ fetch (installed)

    3/3 servers ready!
    ```

#### Phase 4: Token Usage Analytics & Efficiency Metrics

- [ ] **Task 4.1**: ClickHouse 토큰 사용량 Materialized View
  - 파일: `clickhouse/migrations/token_usage_hourly.sql`
  - 구조:
    ```sql
    CREATE MATERIALIZED VIEW token_usage_hourly
    ENGINE = SummingMergeTree()
    ORDER BY (org_id, user_id, model_id, mcp_server, hour)
    AS SELECT
        org_id,
        user_id,
        model_id,
        mcp_server,
        toStartOfHour(timestamp) as hour,
        sum(input_tokens) as input_tokens,
        sum(output_tokens) as output_tokens,
        sum(cache_read_tokens) as cache_read_tokens,
        sum(cache_creation_tokens) as cache_creation_tokens,
        count() as request_count,
        sum(duration_ms) as total_duration_ms
    FROM otel_logs
    GROUP BY org_id, user_id, model_id, mcp_server, hour;
    ```

- [ ] **Task 4.2**: 가격 모델 테이블
  - 파일: `clickhouse/tables/pricing_model.sql`
  - 구조:
    ```sql
    CREATE TABLE pricing_model (
        model_id String,
        effective_date Date,
        input_price_per_million Float64,
        output_price_per_million Float64,
        cache_read_price_per_million Float64,
        cache_creation_price_per_million Float64
    ) ENGINE = ReplacingMergeTree()
    ORDER BY (model_id, effective_date);
    ```
  - 초기 데이터: Claude 모델별 가격 (Sonnet, Opus, Haiku)

- [ ] **Task 4.3**: 효율성 메트릭 View
  - 파일: `clickhouse/migrations/efficiency_metrics.sql`
  - 메트릭:
    ```sql
    CREATE VIEW efficiency_metrics_daily AS
    SELECT
        user_id,
        toDate(hour) as date,

        -- 기본 사용량
        sum(input_tokens) as total_input,
        sum(output_tokens) as total_output,
        sum(request_count) as total_requests,

        -- 효율성 메트릭
        sum(cache_read_tokens) / sum(input_tokens) as cache_hit_rate,
        avg(input_tokens / request_count) as avg_input_per_request,

        -- Context Growth (세션별 계산 필요)
        -- Retry Density (시간 기반 휴리스틱)

        -- 비용 계산 (Query-time JOIN with pricing_model)

    FROM token_usage_hourly
    GROUP BY user_id, date;
    ```

- [ ] **Task 4.4**: Retry Density 휴리스틱 View
  - 파일: `clickhouse/migrations/retry_density.sql`
  - 로직:
    ```sql
    CREATE VIEW retry_analysis AS
    SELECT
        user_id,
        session_id,
        toDate(timestamp) as date,
        count() as total_requests,
        -- 30초 이내 연속 + 이전 요청이 짧음 = 재시도
        countIf(
            time_gap < 30
            AND (prev_duration < 5000 OR prev_cost = 0)
        ) as likely_retries,
        likely_retries / total_requests as retry_density
    FROM (
        SELECT
            *,
            timestamp - lagInFrame(timestamp) OVER w as time_gap,
            lagInFrame(duration_ms) OVER w as prev_duration,
            lagInFrame(cost_usd) OVER w as prev_cost
        FROM otel_logs
        WINDOW w AS (PARTITION BY session_id ORDER BY timestamp)
    )
    GROUP BY user_id, session_id, date;
    ```

- [ ] **Task 4.5**: Context Growth Rate View
  - 파일: `clickhouse/migrations/context_growth.sql`
  - 로직:
    ```sql
    CREATE VIEW context_growth_analysis AS
    SELECT
        user_id,
        session_id,
        toDate(min(timestamp)) as date,

        -- 첫/마지막 input 비교
        first_value(input_tokens) as first_input,
        last_value(input_tokens) as last_input,
        (last_input - first_input) / first_input as growth_rate,

        count() as session_length

    FROM otel_logs
    GROUP BY user_id, session_id;
    ```

- [ ] **Task 4.6**: 사용량 대시보드 API
  - 파일: `src/app/api/admin/analytics/usage/route.ts`
  - 엔드포인트: `GET /api/admin/analytics/usage`
  - 파라미터: `?period=7d|30d|90d&groupBy=user|team|model`
  - 응답:
    ```typescript
    interface UsageResponse {
      summary: {
        totalInputTokens: number;
        totalOutputTokens: number;
        totalCost: number;
        cacheHitRate: number;
      };
      byUser: Array<{
        userId: string;
        userName: string;
        team: string;
        inputTokens: number;
        outputTokens: number;
        cost: number;
        cacheHitRate: number;
        requestCount: number;
      }>;
      trend: Array<{
        date: string;
        inputTokens: number;
        outputTokens: number;
        cost: number;
      }>;
    }
    ```

- [ ] **Task 4.7**: 효율성 메트릭 API
  - 파일: `src/app/api/admin/analytics/efficiency/route.ts`
  - 엔드포인트: `GET /api/admin/analytics/efficiency`
  - 응답:
    ```typescript
    interface EfficiencyResponse {
      byUser: Array<{
        userId: string;
        userName: string;
        cacheHitRate: number;        // >85% 좋음
        avgInputPerRequest: number;  // <20K 좋음
        contextGrowthRate: number;   // <2x 좋음
        retryDensity: number;        // <10% 좋음
        efficiency_score: number;    // 종합 점수
        tips: string[];              // 개선 제안
      }>;
    }
    ```

- [ ] **Task 4.8**: 토큰 사용량 대시보드 UI
  - 파일: `src/app/(admin)/admin/analytics/page.tsx`
  - 컴포넌트:
    - Summary Cards (총 토큰, 비용, 캐시율)
    - Usage Trend Chart (recharts)
    - User/Team Usage Table
    - Efficiency Leaderboard (코칭 프레임)
  - UI:
    ```
    ┌─────────────────────────────────────────────────────────────┐
    │  Token Analytics                     [7D] [30D] [90D]       │
    ├─────────────────────────────────────────────────────────────┤
    │  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐           │
    │  │ 1.2M    │ │ 890K    │ │ $45.20  │ │ 72%     │           │
    │  │ Input   │ │ Output  │ │ Cost    │ │ Cache   │           │
    │  └─────────┘ └─────────┘ └─────────┘ └─────────┘           │
    │                                                              │
    │  [Usage Trend Chart - Line Graph]                           │
    │                                                              │
    │  ┌─────────────────────────────────────────────────────────┐│
    │  │ User        │ Tokens   │ Cost   │ Cache │ Efficiency   ││
    │  ├─────────────┼──────────┼────────┼───────┼──────────────┤│
    │  │ @jaegyu     │ 450K     │ $18.50 │ 87% ✅│ Excellent    ││
    │  │ @member1    │ 380K     │ $22.10 │ 45% 🟡│ Needs Review ││
    │  │ @member2    │ 290K     │ $8.20  │ 91% ✅│ Excellent    ││
    │  └─────────────────────────────────────────────────────────┘│
    └─────────────────────────────────────────────────────────────┘
    ```

- [ ] **Task 4.9**: 효율성 상세 모달
  - 파일: `src/app/(admin)/admin/analytics/page.tsx`
  - 기능: 사용자 클릭 시 상세 효율성 분석
  - UI:
    ```
    ┌─────────────────────────────────────────────────────────────┐
    │  Efficiency Details - @member1                    [Close]   │
    ├─────────────────────────────────────────────────────────────┤
    │                                                              │
    │  Cache Hit Rate:      45% ⚠️                                │
    │  ├── Target: >85%                                           │
    │  └── Tip: 세션을 더 오래 유지해보세요                        │
    │                                                              │
    │  Context Growth:      3.2x 🟡                               │
    │  ├── Target: <2x                                            │
    │  └── Tip: /compact 명령어로 컨텍스트를 정리하세요            │
    │                                                              │
    │  Retry Density:       18% ⚠️                                │
    │  ├── Target: <10%                                           │
    │  └── Tip: 프롬프트를 더 명확히 작성해보세요                  │
    │                                                              │
    │  Avg Input/Request:   85K tokens ⚠️                         │
    │  ├── Target: <20K                                           │
    │  └── Tip: 필요한 파일만 @file로 추가하세요                   │
    │                                                              │
    └─────────────────────────────────────────────────────────────┘
    ```

- [ ] **Task 4.10**: Admin Nav 업데이트
  - 파일: `src/components/admin/nav.tsx`
  - 추가: Analytics 메뉴 항목 (아이콘: BarChart3 또는 TrendingUp)

---

### Acceptance Criteria

#### MCP Easy Registration

- [ ] **AC 1.1**: Given 사용자가 "Import JSON" 클릭, When claude.json 형식 붙여넣기, Then 폼이 자동 채워짐
- [ ] **AC 1.2**: Given 프리셋 목록 표시, When "PostgreSQL" 클릭, Then 해당 설정으로 폼 채워짐
- [ ] **AC 1.3**: Given MCP 서버 설정 완료, When "Test Connection" 클릭, Then 연결 성공/실패 표시
- [ ] **AC 1.4**: Given 유효하지 않은 JSON, When Import 시도, Then 에러 메시지 표시

#### Skills Management

- [ ] **AC 2.1**: Given Admin 로그인, When /admin/skills 접속, Then Skills 목록 테이블 표시
- [ ] **AC 2.2**: Given "Create Skill" 클릭, When 폼 작성 후 저장, Then 새 Skill 생성됨
- [ ] **AC 2.3**: Given Skill에 팀 할당, When 해당 팀 멤버가 config 요청, Then 해당 Skill 포함됨
- [ ] **AC 2.4**: Given is_global=true, When 모든 팀 멤버가 config 요청, Then 해당 Skill 포함됨
- [ ] **AC 2.5**: Given Skill 수정, When 저장, Then 변경사항 즉시 반영

#### MCP Installation Status

- [ ] **AC 3.1**: Given CLI가 sync 실행, When 완료 후, Then Dashboard에 설치 상태 리포트됨
- [ ] **AC 3.2**: Given Admin이 MCP 목록 조회, When 로드 완료, Then 각 서버별 설치 비율 표시 (예: 3/5)
- [ ] **AC 3.3**: Given 설치 상태 상세 클릭, When 모달 열림, Then 팀원별 설치 현황 표시
- [ ] **AC 3.4**: Given "Copy Install Command" 클릭, When 클립보드 복사, Then npx/uvx 명령어 복사됨
- [ ] **AC 3.5**: Given `zeude mcp install` 실행, When 완료, Then 모든 동기화된 MCP 설치됨

#### Token Usage Analytics

- [ ] **AC 4.1**: Given Admin 로그인, When /admin/analytics 접속, Then 토큰 사용량 요약 카드 표시
- [ ] **AC 4.2**: Given 기간 선택 (7D/30D/90D), When 클릭, Then 해당 기간 데이터로 갱신
- [ ] **AC 4.3**: Given 사용자 테이블 표시, When 로드 완료, Then 각 사용자별 토큰/비용/캐시율 표시
- [ ] **AC 4.4**: Given 사용자 행 클릭, When 모달 열림, Then 효율성 상세 + 개선 팁 표시
- [ ] **AC 4.5**: Given Cache Hit Rate < 85%, When 표시, Then 노란색 경고 + 개선 팁
- [ ] **AC 4.6**: Given Query-time 비용 계산, When pricing_model 변경, Then 소급 적용됨

---

## Additional Context

### Dependencies

- 기존 의존성으로 충분 (추가 패키지 불필요)
- Textarea 컴포넌트는 Radix 없이 순수 HTML + Tailwind

### Testing Strategy

1. **Unit Tests**: API 라우트 핸들러 (Jest/Vitest)
2. **Integration Tests**: Supabase 연동 테스트
3. **E2E Tests**: 기존 Playwright 설정 있다면 활용
4. **Manual QA**: 프리셋 동작, JSON 파싱, 팀 필터링

### MCP Presets Data Structure

```typescript
// src/lib/mcp-presets.ts
export const MCP_PRESETS = [
  {
    id: 'postgres',
    name: 'PostgreSQL',
    icon: '🐘',
    description: 'Query PostgreSQL databases',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-postgres'],
    env: { DATABASE_URL: '' },
    envPlaceholders: { DATABASE_URL: 'postgres://user:pass@host/db' }
  },
  {
    id: 'filesystem',
    name: 'Filesystem',
    icon: '📁',
    description: 'Read and write local files',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '/path/to/dir'],
    env: {}
  },
  {
    id: 'github',
    name: 'GitHub',
    icon: '🔗',
    description: 'Interact with GitHub repositories',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    env: { GITHUB_TOKEN: '' }
  },
  {
    id: 'fetch',
    name: 'Fetch',
    icon: '🌐',
    description: 'Fetch web content',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    env: {}
  },
  {
    id: 'notion',
    name: 'Notion',
    icon: '📊',
    description: 'Access Notion databases and pages',
    command: 'npx',
    args: ['-y', '@notionhq/mcp-server'],
    env: { NOTION_API_KEY: '' }
  },
  {
    id: 'slack',
    name: 'Slack',
    icon: '💬',
    description: 'Send and read Slack messages',
    command: 'npx',
    args: ['-y', '@anthropic/mcp-server-slack'],
    env: { SLACK_BOT_TOKEN: '', SLACK_TEAM_ID: '' }
  }
] as const
```

### UI Wireframe Reference

앞서 논의한 UX 개선안 참조:
- 3-way 선택: Preset / JSON Import / Manual
- 프리셋 카드 그리드 (아이콘 + 이름 + 설명)
- Skills 테이블 + 모달 폼

### Notes

- 연결 테스트는 서버 사이드에서 subprocess 실행 필요 (보안 주의)
- Skills slug는 자동 생성 또는 수동 입력 (kebab-case 강제)
- 추후 확장: Skills 실행 통계, 버전 히스토리

### Efficiency Metrics Reference

| 메트릭 | 계산 | 좋음 | 주의 | 나쁨 |
|--------|------|------|------|------|
| **Cache Hit Rate** | cache_read / input_tokens | >85% | 60-85% | <60% |
| **Context Growth** | last_input / first_input | <2x | 2-5x | >5x |
| **Retry Density** | retries / requests | <10% | 10-20% | >20% |
| **Avg Input/Request** | avg(input_tokens) | <20K | 20-50K | >50K |

### Prompt Caching 원리

```
Request = [PREFIX (캐시됨)] + [SUFFIX (새로 계산)]

- PREFIX: System Prompt, 초기 파일들 → 90% 할인
- SUFFIX: 대화 히스토리, 새 메시지 → Full Price

세션이 길어지면:
- PREFIX 캐시 혜택: 유지 ✅
- SUFFIX 누적: 계속 증가 💰

최적화: /compact로 히스토리 압축, 10-30 요청 후 새 세션
```

### Cost Calculation (Query-time)

```sql
-- Late-binding cost: 토큰만 저장, 비용은 조회 시 계산
SELECT
    u.user_id,
    u.input_tokens,
    u.output_tokens,
    u.cache_read_tokens,
    -- 비용 계산
    (u.input_tokens - u.cache_read_tokens) * p.input_price / 1e6 +
    u.cache_read_tokens * p.cache_read_price / 1e6 +
    u.output_tokens * p.output_price / 1e6 as cost_usd
FROM token_usage_hourly u
JOIN pricing_model p ON u.model_id = p.model_id
WHERE p.effective_date <= u.hour
ORDER BY p.effective_date DESC
LIMIT 1;
```

장점: 가격 변동, 엔터프라이즈 할인 소급 적용 가능

---

## File Changes Summary

### Phase 1: MCP Easy Registration

| 파일 | 변경 유형 | 설명 |
|------|----------|------|
| `src/lib/mcp-presets.ts` | 신규 | MCP 프리셋 데이터 |
| `src/app/(admin)/admin/mcp/page.tsx` | 수정 | JSON import, 프리셋, 테스트 버튼 |
| `src/app/api/admin/mcp/test/route.ts` | 신규 | 연결 테스트 API |

### Phase 2: Skills Management

| 파일 | 변경 유형 | 설명 |
|------|----------|------|
| `src/components/ui/textarea.tsx` | 신규 | Textarea 컴포넌트 |
| `supabase/migrations/2025XXXX_skills.sql` | 신규 | Skills 테이블 |
| `src/lib/database.types.ts` | 수정 | Skill 타입 추가 |
| `src/app/(admin)/admin/skills/page.tsx` | 신규 | Skills 관리 페이지 |
| `src/app/api/admin/skills/route.ts` | 신규 | Skills API (GET, POST) |
| `src/app/api/admin/skills/[id]/route.ts` | 신규 | Skills API (PATCH, DELETE) |
| `src/components/admin/nav.tsx` | 수정 | Skills 메뉴 추가 |
| `src/app/api/config/[agentKey]/route.ts` | 수정 | Skills 포함 |

### Phase 3: MCP Installation Status

| 파일 | 변경 유형 | 설명 |
|------|----------|------|
| `supabase/migrations/2025XXXX_mcp_install_status.sql` | 신규 | 설치 상태 테이블 |
| `zeude/internal/mcpconfig/install.go` | 신규 | 설치 상태 체크 로직 |
| `zeude/internal/mcpconfig/sync.go` | 수정 | 설치 상태 리포트 추가 |
| `src/app/api/status/[agentKey]/route.ts` | 신규 | 설치 상태 수신 API |
| `src/app/(admin)/admin/mcp/page.tsx` | 수정 | 설치 상태 UI 추가 |
| `zeude/cmd/zeude/main.go` | 수정 | `zeude mcp install` 명령어 (선택적) |

### Phase 4: Token Usage Analytics & Efficiency Metrics

| 파일 | 변경 유형 | 설명 |
|------|----------|------|
| `clickhouse/migrations/token_usage_hourly.sql` | 신규 | 토큰 사용량 Materialized View |
| `clickhouse/migrations/efficiency_metrics.sql` | 신규 | 효율성 메트릭 View |
| `clickhouse/tables/pricing_model.sql` | 신규 | 모델별 가격 테이블 |
| `src/app/(admin)/admin/analytics/page.tsx` | 신규 | 토큰 사용량 대시보드 |
| `src/app/api/admin/analytics/usage/route.ts` | 신규 | 사용량 조회 API |
| `src/app/api/admin/analytics/efficiency/route.ts` | 신규 | 효율성 메트릭 API |
| `src/components/admin/nav.tsx` | 수정 | Analytics 메뉴 추가 |
