# Tech-Spec: Prompt Tracker & AI Chatbot

**Created:** 2025-12-25
**Status:** Implementation Complete (Core Features)

---

## Overview

### Problem Statement

Claude Code 사용자들의 프롬프트 데이터가 활용되지 않고 있음. 팀 전체가 어떤 프롬프트를 사용하는지, 어떻게 개선할 수 있는지에 대한 인사이트가 없음.

### Solution

1. **Hook Sync System** - 기존 MCP/Skill 동기화 패턴으로 훅 중앙 관리 및 배포
2. **Prompt Logging Hook** - `UserPromptSubmit` 훅으로 모든 프롬프트를 ClickHouse에 저장
3. **AI Chatbot** - OpenRouter를 통해 프롬프트 개선 제안 + 팀 트렌드 분석
4. **Floating Widget** - 대시보드 우측 하단에 플로팅 챗봇 버튼

### Scope

**In Scope:**
- **훅 동기화 시스템** (기존 MCP/Skill 패턴 활용)
  - `zeude_hooks` 테이블 (훅 정의 저장)
  - `zeude_hook_install_status` 테이블 (설치 상태 추적)
  - `/api/config/[agentKey]` 확장 (훅 포함)
  - Admin UI (훅 관리 페이지)
- Claude Code 훅 스크립트 (프롬프트 → ClickHouse)
- ClickHouse 테이블 스키마 (`ai_prompts`)
- 플로팅 챗봇 UI 컴포넌트
- OpenRouter API 통합
- 개인 + 팀 프롬프트 분석

**Out of Scope:**
- 프롬프트 편집/삭제 기능
- 실시간 스트리밍 응답 (1차 버전에서는 제외)

---

## Context for Development

### Codebase Patterns

| 패턴 | 적용 방식 |
|------|-----------|
| UI Components | Radix UI + Tailwind CSS, `'use client'` 디렉티브 |
| State Management | Custom hooks (`use-*-state.ts` 패턴) |
| API Routes | Next.js App Router, session 체크 우선 |
| ClickHouse | `LogAttributes` map, `unstable_cache` 캐싱 |
| Auth | Supabase session, `getSession()` |

### Files to Reference

```
# 기존 동기화 패턴 (핵심 참조)
src/app/api/config/[agentKey]/route.ts     # CLI 설정 동기화 API
src/app/api/status/[agentKey]/route.ts     # CLI 설치 상태 리포트 API
src/app/api/admin/mcp/route.ts             # MCP CRUD API 패턴
src/app/(admin)/admin/mcp/page.tsx         # MCP 관리 UI
src/app/(admin)/admin/mcp/use-mcp-state.ts # 상태 관리 훅 패턴
src/app/(admin)/admin/skills/page.tsx      # Skills 관리 UI

# UI 컴포넌트
src/components/ui/dialog.tsx     # Portal, 애니메이션 패턴
src/components/ui/button.tsx     # 버튼 스타일
src/components/ui/textarea.tsx   # 입력 컴포넌트

# 데이터/인증
src/lib/clickhouse.ts            # ClickHouse 쿼리 패턴
src/lib/session.ts               # 인증 패턴
src/lib/rate-limit.ts            # Rate limiting
```

### Technical Decisions

1. **OpenRouter API** - 다양한 모델 선택 가능, 비용 효율적
2. **ClickHouse 직접 저장** - 기존 OTel 스키마와 일관성 유지
3. **Portal 기반 플로팅** - z-index 충돌 방지, 기존 Dialog 패턴 활용
4. **비동기 훅 로깅** - 프롬프트 제출 지연 방지

---

## Implementation Plan

### Tasks

#### Phase 0: Hook Sync System (기존 MCP/Skill 패턴 확장)
- [x] Task 0.1: Supabase 마이그레이션 - `zeude_hooks` 테이블 생성
- [x] Task 0.2: Supabase 마이그레이션 - `zeude_hook_install_status` 테이블 생성
- [x] Task 0.3: `/api/admin/hooks` CRUD API 라우트 생성
- [x] Task 0.4: `/api/config/[agentKey]` 확장 - hooks 필드 추가
- [x] Task 0.5: `/api/status/[agentKey]` 확장 - hook 설치 상태 리포트
- [x] Task 0.6: Admin UI - 훅 관리 페이지 (`/admin/hooks`)
- [x] Task 0.7: 프롬프트 로깅 훅을 시드 데이터로 추가

#### Phase 1: Prompt Logging Hook
- [x] Task 1.1: ClickHouse 테이블 생성 (`ai_prompts`)
- [x] Task 1.2: 프롬프트 로깅 API + 훅 스크립트 작성
- [ ] Task 1.3: CLI에서 훅 동기화 테스트
- [ ] Task 1.4: 테스트 및 검증

#### Phase 2: Chatbot Backend
- [x] Task 2.1: OpenRouter API 클라이언트 설정 (`src/lib/openrouter.ts`)
- [x] Task 2.2: 프롬프트 분석 쿼리 함수 (`src/lib/prompt-analytics.ts`)
- [x] Task 2.3: Chat API 라우트 (`src/app/api/chat/route.ts`)
- [x] Task 2.4: 시스템 프롬프트 설계 (프롬프트 개선 + 트렌드 분석)

#### Phase 3: Floating Chatbot UI
- [x] Task 3.1: Chat 컴포넌트 디렉토리 구조 생성
- [x] Task 3.2: ChatWidget 메인 컴포넌트 (플로팅 버튼 + 패널)
- [x] Task 3.3: ChatMessage 컴포넌트 (user/assistant 스타일)
- [x] Task 3.4: ChatInput 컴포넌트 (textarea + 전송 버튼)
- [x] Task 3.5: useChatState 훅 (메시지 상태, API 호출)
- [x] Task 3.6: 대시보드 레이아웃에 ChatWidget 통합

#### Phase 4: Integration & Polish
- [x] Task 4.1: Admin 네비게이션에 Hooks 페이지 추가
- [x] Task 4.2: 에러 핸들링 및 로딩 상태
- [ ] Task 4.3: 모바일 반응형 처리
- [ ] Task 4.4: E2E 테스트

---

### Acceptance Criteria

**Hook Sync System:**
- [ ] AC0.1: Admin이 대시보드에서 훅을 생성/수정/삭제할 수 있음
- [ ] AC0.2: CLI가 `/api/config/[agentKey]` 호출 시 hooks 필드에 훅 목록 수신
- [ ] AC0.3: CLI가 훅 설치 후 `/api/status/[agentKey]`로 상태 리포트 가능
- [ ] AC0.4: Admin 대시보드에서 사용자별 훅 설치 상태 확인 가능

**Prompt Logging:**
- [ ] AC1: Claude Code에서 프롬프트 제출 시 ClickHouse `ai_prompts` 테이블에 저장됨

**Chatbot:**
- [ ] AC2: 대시보드 우측 하단에 플로팅 버튼이 표시됨
- [ ] AC3: 버튼 클릭 시 챗봇 패널이 열림 (애니메이션)
- [ ] AC4: "내 프롬프트 분석해줘" 입력 시 OpenRouter를 통해 분석 결과 반환
- [ ] AC5: "팀 트렌드 보여줘" 입력 시 팀 전체 프롬프트 통계 + 인사이트 반환
- [ ] AC6: 프롬프트 개선 제안 요청 시 구체적인 개선안 제시

---

## Additional Context

### Dependencies

**New Packages:**
```json
{
  "openai": "^4.x"  // OpenRouter는 OpenAI SDK 호환
}
```

**Environment Variables:**
```env
OPENROUTER_API_KEY=sk-or-...
OPENROUTER_MODEL=anthropic/claude-3.5-sonnet  # 또는 다른 모델
```

---

### Hook Sync System Architecture

**기존 패턴과 일관성 유지:**
```
┌─────────────────────────────────────────────────────────────────────┐
│                         Dashboard (Admin)                            │
├─────────────────────────────────────────────────────────────────────┤
│  zeude_mcp_servers    zeude_skills        zeude_hooks (NEW)         │
│  zeude_mcp_install_status                 zeude_hook_install_status │
└─────────────────────────────────────────────────────────────────────┘
                              │
                              ▼
                    /api/config/[agentKey]
                              │
              ┌───────────────┼───────────────┐
              ▼               ▼               ▼
         mcpServers       skills          hooks (NEW)
              │               │               │
              └───────────────┴───────────────┘
                              │
                              ▼
                    CLI (Claude Code)
                    ├─ .mcp.json
                    ├─ .claude/commands/
                    └─ .claude/hooks/     (NEW)
```

**Supabase Schema:**
```sql
-- zeude_hooks 테이블
CREATE TABLE zeude_hooks (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    name VARCHAR(255) NOT NULL,           -- 훅 이름 (예: "prompt-logger")
    event VARCHAR(100) NOT NULL,          -- Claude 훅 이벤트 (UserPromptSubmit, Stop 등)
    description TEXT,
    script_content TEXT NOT NULL,         -- 훅 스크립트 내용
    script_type VARCHAR(50) DEFAULT 'bash', -- bash, python 등
    is_global BOOLEAN DEFAULT false,
    teams TEXT[] DEFAULT '{}',
    env JSONB DEFAULT '{}',               -- 필요한 환경변수
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- zeude_hook_install_status 테이블
CREATE TABLE zeude_hook_install_status (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES zeude_users(id) ON DELETE CASCADE,
    hook_id UUID REFERENCES zeude_hooks(id) ON DELETE CASCADE,
    installed BOOLEAN DEFAULT false,
    version VARCHAR(50),
    last_checked_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, hook_id)
);
```

**API Response 확장 (`/api/config/[agentKey]`):**
```json
{
  "mcpServers": { ... },
  "skills": [ ... ],
  "hooks": [
    {
      "name": "prompt-logger",
      "event": "UserPromptSubmit",
      "script": "#!/bin/bash\n...",
      "scriptType": "bash",
      "env": {
        "CLICKHOUSE_URL": "..."
      }
    }
  ],
  "configVersion": "2025-12-25T...",
  "serverCount": 3,
  "skillCount": 5,
  "hookCount": 1
}
```

---

### ClickHouse Schema

```sql
-- 기존 claude_code_logs 테이블과 별도로 프롬프트 전용 테이블
CREATE TABLE ai_prompts (
    prompt_id UUID DEFAULT generateUUIDv4(),
    session_id String,
    user_email LowCardinality(String),
    team LowCardinality(String),

    timestamp DateTime64(3),
    prompt_text String,
    prompt_length UInt32,

    -- Context
    project_path String,
    working_directory String,

    -- Indexing
    INDEX idx_user_time (user_email, timestamp) TYPE minmax GRANULARITY 1,
    INDEX idx_team (team) TYPE bloom_filter GRANULARITY 1,
    INDEX idx_prompt_text (prompt_text) TYPE tokenbf_v1(10240, 3, 0) GRANULARITY 1
)
ENGINE = MergeTree()
PARTITION BY toYYYYMMDD(timestamp)
ORDER BY (user_email, timestamp)
TTL timestamp + INTERVAL 180 DAY;
```

### Hook Script Architecture

```
.claude/hooks/log-prompt.sh
├── stdin: JSON { session_id, prompt, cwd, timestamp }
├── Parse with jq
├── Async POST to ClickHouse HTTP interface
└── Exit 0 (don't block prompt)
```

### Chatbot System Prompt (Draft)

```
You are a prompt engineering expert for Claude Code users.
You have access to the user's prompt history and team-wide prompt trends.

Your capabilities:
1. Analyze individual prompts and suggest improvements
2. Show team prompt trends and patterns
3. Recommend best practices based on successful prompts

When analyzing prompts:
- Identify vague or unclear instructions
- Suggest specific improvements
- Reference successful patterns from team history

Format responses in Korean, be concise and actionable.
```

### File Structure

```
src/
├── components/
│   ├── chat/
│   │   ├── chat-widget.tsx      # 플로팅 버튼 + 패널
│   │   ├── chat-message.tsx     # 메시지 버블
│   │   ├── chat-input.tsx       # 입력 영역
│   │   └── use-chat-state.ts    # 상태 관리 훅
│   └── admin/
│       └── hooks/               # 훅 관리 컴포넌트 (MCP 패턴 따름)
│           ├── hooks-table.tsx
│           └── hooks-dialog.tsx
├── lib/
│   ├── openrouter.ts            # OpenRouter 클라이언트
│   └── prompt-analytics.ts      # 프롬프트 분석 쿼리
└── app/
    ├── (admin)/admin/
    │   └── hooks/
    │       ├── page.tsx         # 훅 관리 페이지
    │       └── use-hooks-state.ts
    └── api/
        ├── admin/hooks/
        │   ├── route.ts         # 훅 CRUD
        │   └── [id]/route.ts    # 개별 훅 수정/삭제
        ├── config/[agentKey]/
        │   └── route.ts         # hooks 필드 추가 (기존 파일 수정)
        ├── status/[agentKey]/
        │   └── route.ts         # hook 상태 리포트 (기존 파일 수정)
        └── chat/
            └── route.ts         # Chat API endpoint

supabase/migrations/
└── YYYYMMDD_add_hooks_tables.sql  # 훅 테이블 마이그레이션
```

### Testing Strategy

1. **Hook Sync Testing**:
   - Admin UI에서 훅 CRUD 동작 확인
   - `/api/config/[agentKey]` 응답에 hooks 포함 확인
   - CLI 시뮬레이션으로 훅 동기화 테스트
2. **Prompt Logging Testing**: 수동으로 프롬프트 제출 후 ClickHouse 확인
3. **API Testing**: curl로 `/api/chat` 엔드포인트 테스트
4. **UI Testing**: 브라우저에서 플로팅 버튼 동작 확인
5. **E2E**: 전체 흐름 (훅 설치 → 프롬프트 제출 → 분석 요청 → 응답 확인)

### Notes

- OpenRouter 모델은 설정에서 변경 가능하도록 구현
- 프롬프트 길이 제한 고려 (ClickHouse 컬럼 크기)
- Rate limiting 적용 (남용 방지)
- 민감 정보 필터링 고려 (API 키 등)
- 훅 스크립트는 MCP 테스트와 유사하게 보안 검증 필요
- 훅 이벤트 타입: `UserPromptSubmit`, `Stop`, `PreToolUse`, `PostToolUse` 등 지원
