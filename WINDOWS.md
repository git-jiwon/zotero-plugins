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
| 열 너비 | 경계를 끌면 다른 열도 함께 움직이고, Zotero 10에서는 정렬할 때마다 16px씩 좁아짐 | 끈 열만 바뀐다. 모든 열을 준 너비 그대로 고정하고, 화면 너비와 저장 너비를 맞춰 정렬·재시작 뒤에도 그대로다 |
| 열 최소 너비 | IF 56px, 나머지 50px (+여백 16px) 고정 | 모든 열을 30px까지 줄일 수 있다. 좁아진 상태·날짜·피인용 열은 동그라미·연월일·숫자만 남긴다. 하한은 **열 최소 너비 (px)** 로 올릴 수 있다 |
| 빈 칸 채우기 | "자료 점검 N가지"를 연 뒤에만 보임 | 패널 머리줄과 오른쪽 클릭 메뉴 맨 위에 항상 있음. 소속·교신 기관만 다시 조회하는 항목 추가 |
| 작업 패널 | Zotero 창 위에 떠서 한쪽 모서리로만 크기 조절 | 따로 움직이는 창으로 열림(끌 수 있음) |
| 시작 시간 | 저널 9만 종 색인을 시작할 때 두 번 만듦 | 한 번만 만들고 제목 정규화 반복을 없앰 |
| 자동 업데이트 주소 | 원본 저장소의 `updates/*.json` | 이 포크(`git-jiwon/zotero-plugins`)의 `updates/*.json`. 원본의 새 버전이 Windows 수정을 덮어쓰지 않는다 |

## 문헌 목록의 열 다루기

설정은 모두 **설정 → Style Custom → 열 표시**에 있다.

- **열 경계 끌기**: 끈 경계 왼쪽의 열 하나만 바뀐다. 다른 열은 너비를 지키고, 합이 창보다 넓어지면 목록이 옆으로 스크롤된다. 마지막 열은 오른쪽 끝을 끌어 조절한다.
- **열 경계 두 번 누르기**: 그 열을 내용에 맞춘다. 기관명·저널명처럼 긴 글은 먼저 **열 맞춤 최대 너비**(기본 180px)까지만 넓어지고, 같은 경계를 한 번 더 두 번 누르면 내용 전체가 보이게 펼쳐지며, 다시 누르면 돌아온다. 0으로 두면 처음부터 내용 전체에 맞춘다.
- **입력일·수정일·상태·피인용**: 맞추면 먼저 연월일 / 동그라미 / 숫자만 보이는 너비가 되고, 한 번 더 두 번 누르면 시간 / "읽는 중" 글자 / 막대까지 보인다. 열이 좁을 때는 그 열의 모든 행에서 뒷부분을 한꺼번에 감추므로 줄임표(…)가 섞이지 않는다. 전체 값은 칸에 마우스를 올리면 나온다.
- **모든 열을 내용 너비에 맞추기**: 보이는 열을 모두 위 기준으로 줄이고 남는 자리를 제목 열에 준다. 열 경계를 **Shift를 누른 채 두 번** 눌러도 같다. 제목 열은 220px 아래로 줄이지 않으며, 그래도 창보다 넓으면 목록이 옆으로 스크롤된다.
- **창이나 옆 패널의 크기가 바뀔 때**: 제목 열만 늘거나 줄어든다(220px까지). 나머지 열은 그대로다.
- **열 최소 너비 (px)**: 끌어서 줄일 수 있는 하한. 0이면 Zotero가 그릴 수 있는 가장 좁은 30px까지 줄어든다.
- **마우스를 올린 열 강조**: 행을 지날 때마다 파란 표시가 깜빡여 기본으로 꺼 두었다. 필요하면 켠다.

## 빈 칸 채우기와 소속·교신 기관

- 작업 패널 머리줄의 **빈 칸 채우기**: 라이브러리 전체의 소속·교신 기관, 철회 신호, 저널 지표, 관심 저자의 새 논문을 한 번에 채운다. 다시 누르면 중지하고, 그때까지 받은 값은 저장된다.
- 문헌 목록 오른쪽 클릭 → **Style Custom → 빈 칸 채우기**(라이브러리 전체) / **소속·교신 기관 조회**(선택한 문헌만 다시 조회).
- 1저자 기관·교신 기관 칸을 오른쪽 클릭 → **소속 조회**. 여러 행을 선택했으면 선택한 문헌을 모두 조회한다.
- 소속은 OpenAlex에서 DOI로 찾는다. DOI가 없는 문헌은 찾을 수 없고 결과 줄에 "DOI 없음 N"으로 나온다. 교신저자 표시가 없는 논문은 마지막 저자를 대신 쓴다.
- **교신 저자 열**(0.59.69): 교신저자의 이름을 보여 준다. 기관 열은 대학·연구소까지만 알려 주므로, 어느 그룹의 논문인지는 이 열로 본다. 열 머리글을 오른쪽 클릭해 **교신 저자**를 켠다. 소속 조회로 받아 둔 정보를 쓰므로 따로 조회하지 않는다.
  - 교신저자 표시가 없는 논문은 마지막 저자를 흐린 글씨로 보여 준다.
  - 교신저자가 여럿이면 교신 기관 열과 같은 사람의 이름 뒤에 `+N`을 붙이고, 칸에 마우스를 올리면 전원이 나온다.
  - 이 열로 정렬하면 같은 사람의 논문이 모인다. 칸을 오른쪽 클릭하면 **이 저자 팔로우**, **이름 복사**가 있다.

## 작업 패널을 별도 창으로

Style Custom 단추를 누르면 연구 작업 패널이 Zotero 창과 따로 움직이는 창으로 열린다. 제목 줄을 끌어 옮기고 가장자리로 크기를 바꾸며, 닫은 자리와 크기를 기억한다. 그 창을 닫으면 패널이 닫힌다.

- 패널 오른쪽 위의 창 단추로 **Zotero 창 안으로 되돌리기 / 별도 창으로 열기**를 바꾼다. **설정 → Style Custom → 뷰·작업 패널 → 작업 패널을 별도 창으로 열기**도 같다.
- 창을 열 수 없으면 예전처럼 Zotero 창 안에서 열리고 상태 줄에 알린다.

## 시작 시간

플러그인은 Zotero를 시작할 때 저널 표 세 개(약 9만 종, 90MB)를 읽어 색인한다. 같은 색인을 두 번 만들던 것과 제목·ISSN 정규화를 되풀이하던 것을 없앴다(Node로 잰 시작 전체 8.1초 → 약 4초). Zotero 안에서 실제로 걸린 시간은 **도움말 → 디버그 출력 기록**에 `Style Custom: started in … ms (catalog …, registry …)` 한 줄로 남는다.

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
