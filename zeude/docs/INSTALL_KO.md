# Zeude 설치 가이드

Claude Code 사용량을 모니터링하고 팀 전체의 토큰 사용 현황을 추적하는 도구입니다.

## 사전 요구사항

- **Claude Code**가 설치되어 있어야 합니다
  ```bash
  npm install -g @anthropic-ai/claude-code
  ```

## 설치 방법

터미널에서 아래 명령어 한 줄만 실행하세요:

```bash
curl -fsSL https://cc.zep.works/releases/install.sh | bash
```

설치가 완료되면 다음과 같은 메시지가 표시됩니다:

```
Zeude Installer
======================================
Detecting platform... darwin-arm64
Finding claude binary... /usr/local/bin/claude
Creating directories... OK
Storing real binary path... OK
Downloading zeude shim... OK
Downloading zeude doctor... OK
Configuring defaults... OK
Configuring shell (~/.zshrc)... Added to PATH
Installing /zeude skill... OK

Installation complete!
======================================
```

## 설치 후 설정

### 1. 셸 재시작

```bash
source ~/.zshrc   # zsh 사용자
# 또는
source ~/.bashrc  # bash 사용자
```

### 2. 설치 확인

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

### 3. Claude Code 실행

이제 평소처럼 `claude` 명령어를 사용하면 됩니다:

```bash
claude
```

자동으로 사용량이 수집되어 대시보드에서 확인할 수 있습니다.

## 대시보드 접속

Claude Code 내에서 `/zeude` 명령어를 입력하면 대시보드가 자동으로 열립니다.

또는 직접 접속: **https://cc.zep.works**

## 문제 해결

### Claude를 찾을 수 없다는 오류

```
Error: claude not found in PATH
```

Claude Code가 설치되어 있는지 확인하세요:
```bash
npm install -g @anthropic-ai/claude-code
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
# 그 다음 설치 명령어 다시 실행
curl -fsSL https://cc.zep.works/releases/install.sh | bash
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

A: 토큰 사용량, 세션 정보, 비용 등 사용량 메트릭만 수집됩니다. 대화 내용이나 코드는 수집되지 않습니다.

**Q: 제거하려면 어떻게 하나요?**

A: 다음 명령어로 제거할 수 있습니다:
```bash
rm -rf ~/.zeude
# ~/.zshrc에서 zeude/bin PATH 라인 제거
```
