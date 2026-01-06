# Zeude 설치 가이드

Claude Code 사용량 모니터링, 프롬프트 분석, MCP 서버 관리, 원격 훅 배포를 위한 엔터프라이즈 플랫폼입니다.

## 주요 기능

- **사용량 모니터링**: OpenTelemetry 기반 토큰 사용량 및 비용 추적
- **프롬프트 분석**: 모든 프롬프트 기록 및 AI 기반 분석
- **MCP 서버 관리**: 대시보드에서 팀 전체 MCP 서버 중앙 관리
- **원격 훅 배포**: 대시보드에서 Claude Code 훅 원격 설치
- **자동 업데이트**: CLI가 자동으로 최신 버전 유지

## 사전 요구사항

- **Claude Code**가 설치되어 있어야 합니다
  ```bash
  npm install -g @anthropic-ai/claude-code
  ```

## 빠른 설치

```bash
curl -fsSL https://cc.zep.works/releases/install.sh | ZEUDE_AGENT_KEY=zd_xxx bash
```

> `zd_xxx`를 대시보드에서 발급받은 에이전트 키로 교체하세요.

## 수동 설치

### 1. 설치 스크립트 다운로드

```bash
curl -fsSL https://cc.zep.works/releases/install.sh -o install.sh
chmod +x install.sh
```

### 2. 에이전트 키와 함께 실행

```bash
ZEUDE_AGENT_KEY=zd_your_key ./install.sh
```

### 3. 셸 재시작

```bash
source ~/.zshrc   # zsh 사용자
# 또는
source ~/.bashrc  # bash 사용자
```

### 4. 설치 확인

```bash
zeude doctor
```

정상적으로 설치되었다면 다음과 같이 표시됩니다:

```
Zeude Doctor
============
✓ Real claude binary found
✓ Shim installed correctly
✓ PATH configured
✓ Config file exists
✓ Collector endpoint: https://otel2.zep.us/
```

## 작동 방식

### 아키텍처

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│  claude (심)    │────▶│  실제 claude     │────▶│  Claude API     │
│  ~/.zeude/bin   │     │  /usr/local/bin  │     │                 │
└────────┬────────┘     └──────────────────┘     └─────────────────┘
         │
         │ 시작 시
         ▼
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│  설정 동기화    │────▶│  Zeude 대시보드  │────▶│  Supabase       │
│  MCP + 훅       │     │  cc.zep.works    │     │  ClickHouse     │
└─────────────────┘     └──────────────────┘     └─────────────────┘
```

### 구성요소

| 구성요소 | 설명 |
|----------|------|
| `~/.zeude/bin/claude` | 실제 Claude CLI를 감싸는 심(shim) 바이너리 |
| `~/.zeude/bin/zeude` | 진단 유틸리티 |
| `~/.zeude/credentials` | 인증용 에이전트 키 |
| `~/.zeude/config` | 엔드포인트 및 대시보드 URL 설정 |
| `~/.claude.json` | 대시보드에서 동기화된 MCP 서버 |
| `~/.claude/hooks/` | 대시보드에서 설치된 훅 스크립트 |
| `~/.claude/settings.json` | Claude Code 훅 등록 정보 |

### 동기화 프로세스

`claude` 명령 실행 시 심(shim)이 수행하는 작업:

1. 대시보드 API를 호출하여 팀 설정 가져오기
2. MCP 서버를 `~/.claude.json`에 동기화
3. 훅을 `~/.claude/hooks/{event}/`에 설치
4. 훅을 `~/.claude/settings.json`에 등록
5. 실제 Claude CLI 실행

## 설정

### 환경 변수

| 변수 | 설명 | 기본값 |
|------|------|--------|
| `ZEUDE_AGENT_KEY` | 에이전트 키 (설치 시 설정) | - |
| `ZEUDE_DASHBOARD_URL` | 대시보드 URL | `https://cc.zep.works` |
| `ZEUDE_DEBUG` | 디버그 로깅 활성화 | `0` |

### 설정 파일

**~/.zeude/credentials**
```
agent_key=zd_your_agent_key
```

**~/.zeude/config**
```
endpoint=https://otel2.zep.us/
dashboard_url=https://cc.zep.works
```

## 대시보드 기능

### MCP 서버 관리

대시보드에서 MCP 서버를 추가, 수정, 삭제할 수 있습니다. 서버는 자동으로 모든 팀원에게 동기화됩니다.

- **전역 서버**: 모든 사용자에게 제공
- **팀 서버**: 특정 팀에만 제공

### 훅 관리

Claude Code 훅을 원격으로 배포:

- **UserPromptSubmit**: 모든 프롬프트 추적
- **Stop**: Claude 중지 시 동작
- **PreToolUse/PostToolUse**: 도구 실행 전/후
- **Notification**: 커스텀 알림

Bash, Python, Node.js 스크립트를 지원합니다.

### 프롬프트 분석

내장된 프롬프트 로거 훅이 모든 프롬프트를 캡처하여 ClickHouse에 저장합니다. AI 챗봇으로 프롬프트 기록을 분석할 수 있습니다.

## 명령어

### /zeude

Claude Code 내에서 자동 인증으로 대시보드를 엽니다:

```
> /zeude
```

### zeude doctor

설치 문제를 진단합니다:

```bash
zeude doctor
```

## 자동 업데이트

CLI 바이너리는 24시간마다 자동으로 업데이트를 확인하고 새 버전이 있으면 자동 업데이트됩니다. 별도 작업이 필요 없습니다.

현재 버전 확인:
```bash
zeude doctor
```

## 제거 (Uninstall)

Zeude를 완전히 제거하려면:

```bash
curl -fsSL https://cc.zep.works/releases/uninstall.sh | bash
```

이 스크립트는 다음을 제거합니다:
- Zeude 심 바이너리 (`~/.zeude/`)
- Zeude가 설치한 훅 (`~/.claude/hooks/`)
- MCP 서버 설정 (`~/.claude.json`)
- `/zeude` 스킬
- 셸 rc 파일의 PATH 설정

## 문제 해결

### 훅이 작동하지 않음

1. 훅 설치 확인:
   ```bash
   ls -la ~/.claude/hooks/
   ```

2. settings.json 등록 확인:
   ```bash
   cat ~/.claude/settings.json | jq '.hooks'
   ```

3. 디버그 로깅 활성화:
   ```bash
   ZEUDE_DEBUG=1 claude
   ```

### MCP 서버가 동기화되지 않음

1. 에이전트 키 확인:
   ```bash
   cat ~/.zeude/credentials
   ```

2. API 연결 테스트:
   ```bash
   curl -H "Authorization: Bearer $(grep agent_key ~/.zeude/credentials | cut -d= -f2)" \
     https://cc.zep.works/api/config/_
   ```

3. 캐시 확인:
   ```bash
   cat ~/.zeude/config-cache.json | jq '.config.serverCount'
   ```

### Claude를 찾을 수 없음

심이 원래 Claude CLI를 찾지 못했습니다. 설치 확인:

```bash
npm install -g @anthropic-ai/claude-code
which claude
```

### PATH 설정 문제

수동으로 PATH를 추가하세요:
```bash
echo 'export PATH="$HOME/.zeude/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

### 재설치

기존 설치를 제거하고 다시 설치하려면:
```bash
rm -rf ~/.zeude
curl -fsSL https://cc.zep.works/releases/install.sh | ZEUDE_AGENT_KEY=zd_xxx bash
```

## 지원되는 환경

| OS | 아키텍처 |
|----|----------|
| macOS | Intel (x64) |
| macOS | Apple Silicon (arm64) |
| Linux | x64 |
| Linux | arm64 |

## FAQ

**Q: 기존 Claude Code 사용에 영향이 있나요?**

A: 없습니다. Zeude는 투명한 프록시로 동작하며, 모든 Claude Code 기능이 그대로 작동합니다.

**Q: 어떤 데이터가 수집되나요?**

A: 토큰 사용량, 세션 정보, 비용 등 사용량 메트릭이 수집됩니다. 프롬프트 로거 훅을 활성화하면 프롬프트도 수집됩니다. 대화 응답이나 코드 내용은 수집되지 않습니다.

**Q: 제거하려면 어떻게 하나요?**

A: 다음 명령어로 제거할 수 있습니다:
```bash
rm -rf ~/.zeude
rm -rf ~/.claude/hooks/  # 훅 제거
# ~/.zshrc에서 zeude/bin PATH 라인 제거
```

## 보안

- 에이전트 키는 0600 권한으로 저장
- 모든 API 호출은 Bearer 토큰 인증 사용
- 훅 스크립트는 주입된 환경 변수로 샌드박싱
- 평문 로그에 자격 증명 저장 안 함

## 지원

- 이슈: https://github.com/zep/zeude/issues
- 대시보드: https://cc.zep.works
