# 📄 Project Neural Sync: Enterprise Claude Orchestration Platform

**Product Requirements Document (Final)**

| 항목 | 내용 |
| --- | --- |
| **Project Name** | Neural Sync |
| **Version** | **v1.2.0 (Internal Enterprise Edition)** |
| **Target Audience** | Engineering Teams (Internal Use Only) |
| **Tech Stack** | **Go (creack/pty)**, OpenTelemetry, ClickHouse, Next.js |
| **Goal** | 팀 전체의 AI 코딩 효율성 측정, 도구 중앙 제어, **완벽한 Native TUI 경험 보존** |

---

## 1. Executive Summary (개요)

개별 엔지니어의 로컬 환경에 고립되어 있던 `claude` CLI 사용 경험을 중앙 집중형 플랫폼으로 통합한다.
단순한 프록시가 아니라, **"실시간 설정 주입(Air-Config)"**과 **"사용량 분석(Telemetry)"**을 수행하되, **엔지니어의 기존 터미널 경험(Color, Spinner, Arrow Keys)을 100% 동일하게 유지**하는 것을 최우선 원칙으로 한다.

---

## 2. System Architecture

시스템은 Edge(User), Pipeline(Data), Core(Management)로 구성되며, **Edge는 어떤 상황에서도 'Fail-Open'으로 동작**해야 한다.

### 2.1 High-Level Diagram

```mermaid
graph LR
    User[Engineer] -->|Run zeude| CLI[Go Wrapper CLI]
    
    subgraph Edge Layer (Fail-Open)
        CLI -->|PTY Emulation| Original[Claude Code Binary]
        CLI -->|Async Config Fetch| API[Admin Server]
        CLI -->|Async Push| OTel[OTel Collector]
        CLI -.->|Fallback| Cache[Local Config Cache]
    end

    subgraph Data Pipeline
        OTel -->|Batch Insert| CH[ClickHouse]
        CH -->|Materialized View| Analytics[Analytics Table]
    end

    subgraph Core Layer
        Web[Admin Dashboard] -->|Query| CH
        Web -->|Config Mgmt| DB[(PostgreSQL)]
        DB --> API
    end

```

---

## 3. Core Modules Specification

### 3.1 Module A: The Cortex CLI (`zeude`)

팀원들이 `claude` 대신 사용하는 Go 기반의 Entry Point. **Native Claude와 구분이 불가능한 UX**를 제공해야 한다.

* **PTY Emulation (UX Critical):**
* 단순 Pipe(`io.Copy`)가 아닌 **Pseudo-Terminal (PTY)**을 사용하여 자식 프로세스를 실행.
* Claude의 화려한 TUI(Loading Spinner, Colors, Arrow Selection)가 깨지지 않고 그대로 렌더링되어야 함.
* `SIGINT(Ctrl+C)`, Window Resize(SIGWINCH) 이벤트를 자식 프로세스로 투명하게 전달.


* **Fail-Open Strategy (Resilience):**
* Admin Server 연결 실패(Timeout 500ms) 시, **즉시 로컬 캐시된 설정을 사용**하거나 기본 설정으로 Claude를 실행.
* Telemetry 전송 실패가 메인 프로세스(코딩 작업)를 절대 블로킹하지 않음 (Fire-and-Forget).


* **Internal Context Logging (No Redaction):**
* **정책:** 내부 사용 목적이므로 별도의 개인정보 마스킹(Redaction)을 수행하지 않음.
* Prompt 및 Output 전체를 **Raw Text**로 캡처하여 OTel로 전송 (프롬프트 효율성 분석 및 디버깅 용도).


* **Identity & Config Injection:**
* 실행 시 서버에서 받아온 MCP 설정(JSON)을 로컬 `config.json`에 병합(Merge).



### 3.2 Module B: The Synapse Pipeline (Telemetry)

대규모 로그 처리를 위한 OpenTelemetry + ClickHouse 구조.

* **OTel Collector (Gateway):**
* gRPC/HTTP 수신. 1초/1000건 단위 Batch Processing.


* **ClickHouse Storage:**
* `otel_logs`: Raw Data (프롬프트/응답 원본) 저장. (ZSTD 압축 권장)
* `llm_usage_metrics`: `agent_id`, `project_name`, `cost`, `duration` 등으로 집계된 통계 뷰.



### 3.3 Module C: The Hive Mind (Web Dashboard)

관리자 및 개별 엔지니어가 접속하는 Next.js 기반 웹 콘솔.

* **MCP Workflow Builder:** Drag & Drop으로 Linear, Jira, DB 연결 설정 후 "Push Config" 기능.
* **Governance View:**
* "누가 어떤 프롬프트를 썼는가?" (Raw Log Viewer).
* `claude.md` 파일이 변경된 시점과 내용 추적.



---

## 4. Detailed Feature Requirements

### 4.1 Authentication & Offline Support

1. **Login:** `zeude login <key>` -> 서버 검증 -> 로컬 저장.
2. **Execution Flow:**
* `zeude` 실행.
* **Step 1:** 서버로 Config 요청 (Async / Timeout: 500ms).
* **Step 2 (Success):** 최신 Config 적용 및 로컬 캐시 갱신 후 Claude 실행.
* **Step 3 (Fail):** "⚠️ Server Unreachable. Using cached config." 경고(Debug Log) 후 즉시 캐시로 Claude 실행.



### 4.2 "Invisible" MCP Integration

1. 관리자가 웹에서 [Postgres MCP] 노드 추가 -> 호스트/비번 입력 -> 저장.
2. 엔지니어가 터미널에서 `zeude` 실행.
3. CLI가 백그라운드에서 `mcpServers` 설정을 주입.
4. 엔지니어는 **아무런 설정 없이** 바로 "내 로컬 DB 스키마 보여줘"라고 입력 가능.

---

## 5. Implementation Roadmap

### Phase 1: The Robust Backbone (Week 1) - **[Current Priority]**

* **[Infra]** ClickHouse + OTel Collector Docker Compose 구성.
* **[CLI]** Go + `creack/pty` 라이브러리를 이용한 **TUI 완벽 호환 래퍼** 구현.
* **[Resilience]** OTel 서버가 꺼져도 CLI가 정상 작동하는 Fail-Open 로직 검증.
* **[Data]** Raw Input/Output이 ClickHouse에 적재되는지 확인.

### Phase 2: Identity & Control (Week 2)

* **[Server]** Agent Key 발급 API 및 Config Serving API.
* **[CLI]** Login 명령어 및 Config Merge 로직 (JSON Parsing).
* **[Web]** 기본 대시보드 및 로그 뷰어.

### Phase 3: Advanced Features (Week 3)

* **[Web]** MCP Visual Builder.
* **[Analytics]** 토큰 비용 분석 및 이상 징후 알림.

---

## 6. Definition of Done (Phase 1)

1. `docker-compose up`으로 데이터 파이프라인(CH + OTel)이 에러 없이 기동된다.
2. `zeude` 실행 시, 원본 Claude의 **컬러, 로딩 바, 화살표 선택 UI가 100% 동일하게 동작**한다.
3. `zeude` 종료 후 ClickHouse `otel_logs` 테이블에서 해당 세션의 입출력 텍스트를 조회할 수 있다.
