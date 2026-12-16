# Windows에서 쓰기

이 포크는 원본([JAEYOONSUNG/zotero-plugins](https://github.com/JAEYOONSUNG/zotero-plugins), macOS 기준)을 Windows에서도 쓸 수 있게 고친 것이다. macOS 동작은 그대로 둔다.

## 무엇이 달라졌나

| 영역 | 원본 | 이 포크 |
|---|---|---|
| AI 브리지 위치 | `~/Library/Application Support/StyleCustomBridge` | macOS는 그대로, Windows·Linux는 `%USERPROFILE%\.style-custom-bridge` |
| `claude` / `codex` 찾기 | `PATH`를 `:`로 나눔, `/opt/homebrew/bin` 등 | Windows는 `;`로 나누고 `.exe` `.cmd` `.bat`을 찾음. `~\.local\bin`, `%APPDATA%\npm` 등 설치 위치도 확인 |
| CLI 실행 | 바이너리 직접 실행 | npm이 만든 `.cmd`는 안의 스크립트를 node로 직접 실행(셸 없음). 읽을 수 없는 `.cmd`는 `cmd.exe`로 실행하되 인자를 이중 이스케이프 |
| 프로세스 종료 | `SIGTERM` → `SIGKILL` | Windows는 `taskkill /T /F`로 자식까지 종료 |
| 브리지 설치 | `bridge/install.sh` (LaunchAgent) | `bridge/install.ps1` (시작프로그램 바로가기 + 자동 재시작) |
| 오디오북 인코딩 | `afconvert` (macOS 내장) | macOS 외에는 `ffmpeg` |
| 빌드 | `sh` + `python3` | `node scripts/py.mjs`가 실제로 동작하는 파이썬을 골라 실행 |
| 도서관 프록시 | 연세대 기본값 | 경상국립대 기본값 추가, 주소 재작성형 프록시의 스크립트 리다이렉트 처리 |
| 열 최소 너비 | IF 56px, 나머지 50px (+여백 16px) 고정 | IF·OA 열 기본 36px. **설정 → Style Custom → 열 → 열 최소 너비 (px)** 로 모든 열의 하한을 직접 지정(0 = 기본값, 최소 30) |
| 자동 업데이트 주소 | 원본 저장소의 `updates/*.json` | 이 포크(`git-jiwon/zotero-plugins`)의 `updates/*.json`. 원본의 새 버전이 Windows 수정을 덮어쓰지 않는다 |

## 좁은 창에서 열 정리하기

열이 많아 창 모드에서 목록이 잘 안 보일 때 쓴다. 둘 다 **설정 → Style Custom → 열**에 있다.

- **모든 열을 내용 너비에 맞추기**: 보이는 열을 각각 내용 너비로 줄이고 남는 자리를 제목 열에 준다. 열 경계를 **Shift를 누른 채 두 번** 눌러도 같다. 제목 열은 220px 아래로 줄이지 않으며, 그래도 창보다 넓으면 목록이 옆으로 스크롤된다.
- **열 최소 너비 (px)**: 열을 끌어 줄일 수 있는 하한. 0이면 기본값(숫자 열 52px, 나머지 66px), 값을 넣으면 모든 열에 적용된다(최소 30).

열은 머리글 글자보다 좁게 자동으로 맞춰지지는 않는다. 더 줄이려면 최소 너비를 낮춘 뒤 경계를 직접 끈다.

## 빌드와 설치

Node 18 이상, Python 3.8 이상이 필요하다.

```powershell
npm install --ignore-scripts
npm run build                                # build\zotpop-<버전>.xpi
cd zotero-style-custom
npm install --ignore-scripts
npm run build                                # build\style-custom-<버전>.xpi
```

Zotero에서 **도구 → 플러그인 → 톱니바퀴 → Install Plugin From File…** 로 두 `.xpi`를 설치한다.

## 번역·AI: 로컬 Claude / Codex (AI 브리지)

Claude Code(`claude`)나 Codex CLI(`codex`)가 설치되어 있고 한 번 로그인되어 있어야 한다.

```powershell
powershell -ExecutionPolicy Bypass -File zotero-style-custom\bridge\install.ps1
```

- 음성 모델(약 420MB)을 받지 않으려면 `-NoVoices`, 제거는 `-Uninstall`.
- 설치 후 Zotero를 한 번 다시 시작한다. **설정 → 번역·AI → AI 서버 주소**는 비워 둔다.
- 화면 문구에 "이 Mac"이라고 나오는 곳은 "이 컴퓨터"로 읽으면 된다(문구는 원본 그대로 두었다).
- 로그: `%USERPROFILE%\.style-custom-bridge\bridge.log`. `attempts=claude:auth`이면 터미널에서 `claude`를 한 번 실행해 로그인한다.
- "운전용 오디오 만들기"는 `ffmpeg`가 필요하다: `winget install Gyan.FFmpeg`.

## ZotPoP: 경상국립대 도서관 프록시

**설정 → ZotPoP → 도서관 프록시**에서 **경상국립대 기본값**을 누르거나 아래 주소를 넣는다.

```
https://libproxy.gnu.ac.kr/_Lib_Proxy_Url/
```

북마클릿에서 복사한 `http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/'+location.href` 형태를 그대로 붙여 넣어도 같은 주소로 인식한다. `http://`는 `https://`로 바꿔 요청한다(브라우저는 알아서 바꿔 주지만 Zotero의 요청은 그렇지 않아 `http://`는 응답이 없다).

- **도서관 로그인…** 창은 프록시 첫 화면(“비정상적인 접근입니다”)이 아니라 프록시를 거친 ScienceDirect 주소에서 시작한다. 다른 주소에서 시작하려면 설정 편집기에서 `extensions.zotpop.proxyLoginURL`에 넣는다.
- 이 프록시는 HTTP 리다이렉트 대신 페이지 안의 스크립트로 이동시킨다. PDF 내려받기와 **로그인 확인**은 그 주소를 읽어 따라간다.

## Windows에서 아직 안 되는 것

- `scripts/install.sh`, `zotero-style-custom/scripts/install-background.py`, `smoke.py`(프로필에 직접 설치·자가진단)는 macOS 전용이다.
- 기본 음성 엔진 중 macOS `say`는 없다. 브리지 음성(Supertonic)이나 Zotero의 시스템 음성을 쓴다.
- `test/pop-bridge.test.mjs` 15건은 유닉스 셔뱅(`#!`)으로 가짜 실행 파일을 만들기 때문에 Windows에서 실패한다. 플러그인의 Publish or Perish 연동 코드 자체는 Windows 경로를 이미 처리한다.
