# Tech-Spec: Efficiency Metric Redesign

**Created:** 2026-01-07
**Status:** Ready for Development

## Overview

### Problem Statement

현재 "Most Efficient Users"는 단순 cache hit rate로 측정됨. 이는 실제 효율성을 반영하지 않음:
- 큰 문서 하나만 계속 로드해도 높은 cache hit
- 같은 프로젝트에서만 작업해도 높은 cache hit
- 실제 유용성/생산성과 무관한 false positive 발생

또한 현재 효율성 API(`/api/admin/analytics/efficiency`)에서 `contextGrowthRate`와 `retryDensity`가 하드코딩되어 있어 실제 데이터를 반영하지 않음.

### Solution

**Phase 1: 복합 점수 (0-100) 도입**

| 지표 | 계산 방식 | 가중치 | 의미 |
|------|----------|--------|------|
| 비용 효율성 | `output_tokens / cost_usd` | 33% | 비용당 생산량 |
| 작업 품질 | `1 - retry_density` | 33% | 재시도 적을수록 좋음 |
| 컨텍스트 규율 | `1 / context_growth_rate` | 33% | 컨텍스트 폭발 없이 작업 완료 |

> **Note:** "컨텍스트 규율"은 컨텍스트 크기 관리(context discipline)를 측정하며, 파일 참조 정확성(context utilization)과는 다른 개념입니다.
>
> **Phase 2 계획:** 파일 참조 로그 수집 후 진짜 "컨텍스트 활용력" (적절한 문서/코드 참조 능력) 측정 예정

- Cache hit rate는 보조 지표로 별도 표시 (메인 점수에서 제외)
- 최소 10개 요청 이상 있어야 점수 산출

### Scope

**In Scope:**
- 효율성 API 쿼리 수정 (실제 retry_density, context_growth_rate 조회)
- 새로운 복합 점수 계산 로직
- 리더보드 순위 기준 변경 (cache_hit_rate → composite_score)
- UI 텍스트 업데이트

**Out of Scope:**
- Phase 2 기능 (파일 참조 로그, 작업 완료 플래그)
- 새로운 ClickHouse 마이그레이션 (기존 뷰 활용)

## Context for Development

### Codebase Patterns

- Next.js App Router API routes
- ClickHouse client via `@/lib/clickhouse`
- Supabase for user lookup
- TypeScript interfaces for response types

### Files to Reference

```
zeude/dashboard/src/app/api/admin/analytics/efficiency/route.ts  # 메인 수정 대상
zeude/dashboard/src/app/api/leaderboard/route.ts                 # 리더보드 수정
zeude/dashboard/src/app/(admin)/admin/analytics/page.tsx         # Admin UI
zeude/dashboard/src/app/(dashboard)/leaderboard/page.tsx         # Leaderboard UI
zeude/dashboard/clickhouse/migrations/003_retry_density.sql      # retry_analysis 뷰 참고
zeude/dashboard/clickhouse/migrations/004_context_growth.sql     # context_growth_analysis 뷰 참고
```

### Technical Decisions

1. **점수 정규화 방식**: 각 지표를 백분위 기반이 아닌 threshold 기반 정규화 사용 (현재 패턴 유지)
2. **데이터 조인 전략**: retry_analysis와 context_growth_analysis는 세션 기반이므로 user_id로 집계
3. **최소 요청 기준**: 10개 이상 (현재와 동일)

## Implementation Plan

### Tasks

- [ ] Task 1: Update efficiency API query to fetch real retry_density and context_growth_rate
- [ ] Task 2: Implement new composite score calculation (costEfficiency, workQuality, contextEfficiency)
- [ ] Task 3: Update leaderboard API to use composite score instead of cache_hit_rate
- [ ] Task 4: Update UI labels and descriptions

### Acceptance Criteria

- [ ] AC 1: Given a user with 10+ requests, When efficiency API is called, Then real retry_density and context_growth_rate are returned (not hardcoded)
- [ ] AC 2: Given a user's metrics, When efficiency score is calculated, Then score = (costEfficiency + workQuality + contextEfficiency) / 3 * 100
- [ ] AC 3: Given the leaderboard page, When "Most Efficient Users" is displayed, Then ranking is by composite efficiencyScore (not cache_hit_rate)
- [ ] AC 4: Given the admin analytics page, When efficiency table is shown, Then cache_hit_rate is displayed as supplementary info (not in main score)

## Additional Context

### Dependencies

- 기존 ClickHouse 뷰 (`retry_analysis`, `context_growth_analysis`) 활용
- `token_usage_hourly` MV의 `cost_usd` 컬럼 활용

### Testing Strategy

1. API 테스트: 실제 데이터가 있는 사용자의 efficiency 조회
2. 점수 계산 검증: 극단적인 케이스 (cost=0, growth=0 등) 핸들링 확인
3. UI 확인: 새로운 점수가 올바르게 표시되는지 확인

### Notes

**점수 계산 공식 상세:**

```typescript
// 비용 효율성 (output_tokens / cost_usd, 정규화)
const costEfficiency = cost_usd > 0
  ? Math.min(output_tokens / cost_usd / TARGET_OUTPUT_PER_DOLLAR, 1)
  : 0.5  // neutral score when cost is zero

// 작업 품질 (1 - retry_density)
const workQuality = Math.max(0, 1 - retry_density)

// 컨텍스트 규율 (1 / growth_rate, 정규화)
const contextDiscipline = growth_rate > 0
  ? Math.min(1 / Math.max(growth_rate, 1), 1)
  : 0

// 복합 점수
const efficiencyScore = Math.round((costEfficiency + workQuality + contextDiscipline) / 3 * 100)
```

### Edge Case Handling

- `cost_usd = 0`: Use neutral score (0.5) for cost efficiency component
- `retry_density > 1.0`: Clamp to `Math.max(0, 1 - retry_density)`
- `growth_rate < 1.0`: Clamp to `Math.min(1, 1 / Math.max(growth_rate, 1))`

**TARGET_OUTPUT_PER_DOLLAR 설정:**
- Anthropic 가격 기준 output $15/1M tokens → 1달러당 ~66,666 tokens
- 타겟 효율: 50,000 tokens/$1 (75% 효율 기준)
