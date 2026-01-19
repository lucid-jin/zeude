# Skill Suggester 요구사항 명세

## Overview

사용자 프롬프트를 분석하여 관련 스킬을 자동으로 제안/실행하는 기능.

## Original Requirement

> "openrouter key에서 x-ai/grok-code-fast-1 이 모델을 이용해서 빠르게 프롬프트가 어떤 스킬과 연관되어있는지 체크하고, threshold 를 만들어서 0.7 이상이 넘으면 호출할 수 있게 진행해줘. 너무 많이 제안하면 dx가 안좋아질거고, skill이 하나만 매칭된다면 바로 skill 호출, 여러개라면 최대 4개를 리스트업하고 마지막보기는 skill 사용하지 않기 옵션이 하나 있으면 좋겠어."

## Clarified Specification

### Goal
사용자 프롬프트 분석 후 관련 스킬 자동 제안/실행

### Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    사용자 프롬프트 입력                        │
└─────────────────────────────────────────────────────────────┘
                              │
              ┌───────────────┴───────────────┐
              ▼                               ▼
┌─────────────────────────┐     ┌─────────────────────────┐
│  경로 1: Skill Suggester │     │  경로 2: Claude 자체 판단  │
│  (UserPromptSubmit 훅)   │     │  (System Prompt 기반)    │
│                         │     │                         │
│  confidence >= 0.7      │     │  항상 동작               │
│  → 제안/자동실행         │     │  → Claude가 적절하다고    │
│                         │     │    판단하면 Skill 도구    │
│  confidence < 0.7       │     │    자체적으로 호출        │
│  → 패스 (Claude에 위임)  │     │                         │
└─────────────────────────┘     └─────────────────────────┘
```

### Execution Flow

```
사용자 프롬프트 입력
       ↓
스킬 목록 로드 (캐시 또는 파일 스캔)
       ↓
LLM 분석 (x-ai/grok-code-fast-1 via OpenRouter)
       ↓
┌─────────────────────────────────────┐
│ confidence >= 0.7 & 매칭 1개       │ → 바로 실행 (확인 없이)
│ confidence >= 0.7 & 매칭 2-4개     │ → AskUserQuestion (선택)
│ confidence < 0.7 or 매칭 0개       │ → 패스 (일반 처리)
└─────────────────────────────────────┘
```

### Decisions

| Question | Decision |
|----------|----------|
| 단일 매칭 시 처리 | 바로 실행 (확인 없이) |
| 스킬 목록 소스 | 실제 스킬 파일 스캔 (`~/.claude/commands/*.md`, plugins) |
| 구현 위치 | UserPromptSubmit 훅 |
| 비용 관리 | 모든 프롬프트에 적용, grok-code-fast-1 (빠름) |
| LLM Provider | OpenRouter (OPENROUTER_API_KEY) |
| Model | x-ai/grok-code-fast-1 |
| Threshold | 0.7 |

### Implementation Details

#### 1. 스킬 목록 스캔

```bash
get_skills() {
  # User commands
  for f in ~/.claude/commands/*.md; do
    [ -f "$f" ] || continue
    name=$(basename "$f" .md)
    desc=$(grep -A1 "^description:" "$f" | tail -1 | sed 's/description: //')
    echo "$name|$desc"
  done

  # Plugin skills
  find ~/.claude/plugins -name "SKILL.md" -exec sh -c '
    name=$(echo "$1" | sed "s|.*/skills/||;s|/SKILL.md||")
    desc=$(grep -A1 "^description:" "$1" | tail -1 | sed "s/description: //")
    echo "$name|$desc"
  ' _ {} \;
}
```

#### 2. LLM Prompt

```
Given the user prompt and available skills, return matching skills with confidence scores.

User prompt: "{prompt}"

Available skills:
{skills_list}

Return JSON:
{
  "matches": [
    {"skill": "skill-name", "confidence": 0.85, "reason": "why this skill matches"}
  ]
}

Only include skills with confidence >= 0.7
```

#### 3. Response Handling

- **1 match (>= 0.7)**: Auto-execute skill
- **2-4 matches (>= 0.7)**: Show selection via stdout/hook output
- **0 matches or all < 0.7**: Pass through to Claude

### Future Enhancements

1. **캐시 레이어**: 스킬 목록 변경 시에만 재스캔
2. **Rate limiting**: 연속 제안 방지
3. **학습 데이터**: 사용자 선택 기록 → 개인화
4. **Fallback**: OpenRouter 실패 시 Claude에 위임

## Files to Create/Modify

1. `supabase/migrations/YYYYMMDD_skill_suggester_hook.sql` - Hook definition
2. `.claude/hooks/skill-suggester.sh` (optional local testing)

## Related Commits

- `d77cb9c` - feat(hooks): detect Skill tool invocation for natural language skill tracking
- `9168ddf` - fix(analytics): include mcp_tool in dashboard queries
