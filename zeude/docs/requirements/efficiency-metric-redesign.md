# Efficiency Metric Redesign

## Original Requirement
> "Most Efficient Users 탭 수치가 비정상적으로 높아. 다시 기준에 대해 생각해봐야 할 것 같아."

## Problem Statement

현재 "Most Efficient Users"는 단순 cache hit rate로 측정됨:
```sql
cache_hit_rate = sum(cache_read_tokens) / sum(input_tokens)
```

### 문제점
- 큰 문서 하나만 계속 로드해도 높은 cache hit
- 같은 프로젝트에서만 작업해도 높은 cache hit
- 실제 유용성/생산성과 무관한 false positive 발생
- "캐시 히트가 많다 ≠ 효율적이다"

## Goals

1. **비용 효율성 측정**: 적은 토큰으로 많은 결과
2. **컨텍스트 활용력 측정**: 적절한 문서/코드 참조
3. **작업 완료율 측정**: 시도한 작업 대부분 완료

## Target Users
- 팀 리드/관리자: 팀원들의 AI 사용 패턴 파악
- 개인 사용자: 본인의 사용 패턴 개선
- 문서 관리자: 프로젝트 문서 구조 최적화

## Solution

### Phase 1: 현재 데이터로 v1 구현

**복합 점수 (0-100)** = 균등 가중치 적용

| 지표 | 계산 방식 | 가중치 | 의미 |
|------|----------|--------|------|
| 비용 효율성 | `output_tokens / cost_usd` | 33% | 비용당 생산량 |
| 작업 품질 | `1 - retry_density` | 33% | 재시도 적을수록 좋음 |
| 컨텍스트 효율성 | `1 / context_growth_rate` | 33% | 컨텍스트 폭발 없이 작업 완료 |

**Cache hit rate는 보조 지표로 별도 표시** (메인 점수에서 제외)

### Phase 2: 추가 데이터 수집

| 수집 대상 | 목적 | 우선순위 |
|-----------|------|----------|
| 파일 참조 로그 | 컨텍스트 정확도 측정 | High |
| 작업 완료 플래그 | 명시적 성공/실패 측정 | Medium |
| 문서별 캐시 히트 | false hit 감지, 문서 최적화 힌트 | Medium |

## Data Sources (ClickHouse)

### 현재 사용 가능
- `token_usage_hourly`: 토큰 사용량, 비용, 요청 수
- `ai_prompts`: 프롬프트 텍스트, 타입, 프로젝트 경로
- `retry_analysis`: 재시도 횟수, retry_density
- `context_growth_analysis`: 세션별 컨텍스트 성장률

### 수집 필요
- 파일 참조 로그 (어떤 파일을 참조했는지)
- 작업 완료 여부 (성공/실패 플래그)

## Success Criteria

이상적인 고득점자 특징:
1. 적은 토큰으로 많은 결과 생성
2. 필요한 문서만 정확히 참조
3. 시도한 작업 대부분 완료 (낮은 retry rate)
4. 컨텍스트 폭발 없이 세션 완료

## Implementation Notes

- 최소 10개 요청 이상 있어야 점수 산출
- 점수는 0-100 범위로 정규화
- 각 지표별 백분위 기반 점수화 고려

---

*Created: 2026-01-07*
*Status: Clarified, Ready for Implementation*
