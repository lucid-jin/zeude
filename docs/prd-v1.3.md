**사용자의 습관을 100% 존중(Shim)**하면서도 **어떤 경로로든 데이터가 들어오면 수용(Universal Ingestion)**하는 **PRD v1.3 (Final Blueprint)**을 확정했습니다.

이 설계의 핵심은 **"강제하지 않음(Non-Intrusive)"**과 **"유연함(Flexibility)"**입니다.

1. **Stealth Shim:** 사용자가 `claude`를 쳐도 우리 래퍼가 실행되도록 시스템 경로(`PATH`)를 안전하게 덮어씌웁니다. (바이너리 변조 X)
2. **Webhook Ingestion:** 래퍼를 거치지 않은 `postToolUse` 이벤트나 스크립트 실행 결과도, HTTP 요청만 보내면 로그로 적재되는 '개방형 파이프라인'을 구축합니다.

---

# 📄 Project Neural Sync: Enterprise Claude Orchestration Platform

**Product Requirements Document (Final)**

| 항목 | 내용 |
| --- | --- |
| **Project Name** | Neural Sync |
| **Version** | **v1.3.0 (Transparent Shim & Universal Ingestion)** |
| **Target Audience** | Engineering Teams (Internal Use Only) |
| **Tech Stack** | **Go (Shim/PTY)**, OpenTelemetry, ClickHouse, Next.js |
| **Goal** | **`claude` 명령어의 투명한 하이재킹**, Native TUI 보존, HTTP API를 통한 범용 데이터 수집 |

---

## 1. Executive Summary

기존 v1.2의 아키텍처(OTel + ClickHouse)를 기반으로 **Edge Layer(사용자 접점)**를 고도화한다.
사용자가 터미널에 `claude`를 입력하면, 시스템은 **"Transparent Overlay(투명 래퍼)"**를 통해 인증/로깅을 수행한 후 원본 바이너리를 실행한다.
또한, CLI 래퍼 외에도 `postToolUse` 훅이나 외부 스크립트에서 **단순 HTTP 요청(Webhook)**만 보내면, 즉시 중앙 로그에 통합되도록 수집 채널을 확장한다.

---

## 2. System Architecture (Dual Path)

데이터 수집 경로는 **Wrapper(Path A)**와 **Direct Webhook(Path B)** 두 갈래로 나뉩니다.

```mermaid
graph LR
    User[Engineer] -->|Types 'claude'| Shell[Terminal Shell]
    
    subgraph Edge Layer (User PC)
        Shell -->|PATH Lookup| Shim[Go Wrapper (~/.neural-sync/bin/claude)]
        
        Shim -->|1. PTY Exec| RealBin[Original Claude Binary]
        Shim -->|2. Async Log| OTel[OTel Collector]
        
        RealBin -.->|3. postToolUse| HookScript[Curl Command]
        HookScript -->|4. HTTP POST| IngestAPI[Admin Server API]
    end

    subgraph Infrastructure
        IngestAPI -->|Forward| OTel
        OTel -->|Batch| CH[ClickHouse]
    end

```

---

## 3. Core Modules Specification

### 3.1 Module A: The Stealth Shim (`claude` Wrapper)

**"설치하는 순간, 래퍼가 곧 `claude`가 된다."**

* **Installation Strategy (PATH Hijacking):**
* 원본 바이너리를 수정/이동하는 위험한 방식(Renaming) 대신, **`PATH` 우선순위**를 활용한다.
* `install.sh` 수행 시:
1. Go 래퍼를 `~/.neural-sync/bin/claude`로 복사.
2. 사용자의 쉘 설정(`.zshrc` 등) 최상단에 `export PATH=$HOME/.neural-sync/bin:$PATH` 추가.


* **결과:** 사용자가 `claude` 입력 시, 시스템 경로(`/usr/local/bin`)보다 래퍼가 먼저 실행됨.


* **Safe Execution (Loop Prevention):**
* 래퍼 실행 시, `PATH` 환경변수에서 자기 자신의 경로(`~/.neural-sync/bin`)를 제거하고 `exec.LookPath("claude")`를 수행하여 **진짜 원본 바이너리**를 찾아 실행.


* **PTY Emulation:**
* `creack/pty` 라이브러리 필수 사용.
* Color, Spinner, Arrow Key 등 TUI 경험 100% 보존.


* **Fail-Open:**
* OTel 서버 연결 실패 시에도 원본 프로세스 실행은 보장.



### 3.2 Module B: Universal Ingestion API (Server)

**"API로 쏘면 저장된다."**

* **Endpoint:** `POST /api/v1/telemetry/hook` (Admin Server 내 구현)
* **Purpose:** 래퍼를 통하지 않는 도구 사용(MCP 내부 로직, 자동화 스크립트)이나 `postToolUse` 이벤트를 수집.
* **Scenario (Claude Config):**
* Claude의 `config.json` 내 `commands.postToolUse`에 다음과 같이 설정 가능:
```bash
curl -X POST https://admin.internal/api/v1/telemetry/hook \
  -H "Content-Type: application/json" \
  -d '{"event":"postToolUse", "tool":"$TOOL_NAME", "input":"$INPUT"}'

```




* **Action:**
* 서버는 이 JSON을 받아 OTel Log 포맷으로 변환 후 Collector로 비동기 전송.
* ClickHouse `otel_logs` 테이블에 `source='http_hook'`으로 적재됨.



---

## 4. Implementation Roadmap

### Phase 1: The Overlay & Wrapper (Day 1-2)

* **[CLI]** Go Wrapper 구현 (PTY + OTel + 원본 탐색 로직).
* **[Install]** `PATH`를 수정하여 `claude` 명령어를 가로채는 `install.sh` 작성.
* **[Verification]** 터미널 재시작 후 `claude` 입력 시 래퍼가 동작하는지 확인.

### Phase 2: The Webhook Receiver (Day 3)

* **[Server]** Next.js API Route (`/api/telemetry/hook`) 구현.
* **[Data]** `curl`로 JSON을 전송했을 때 ClickHouse에 저장되는지 검증.