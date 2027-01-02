# Google Drive, connected directly

[한국어](#한국어)

With *Google Drive, connected directly* as the place to sync (Settings → Zotelier → *Sync*), Zotelier keeps your reading time, your AI records and, if you like, your PDFs in your own Google Drive. No Google app is needed on the computer.

You register a small app of your own with Google for it, once. It costs nothing. Nobody else's app, account or server stands between you and your Drive, and your app can see only the files it has made itself.

## Registering the app

1. In the settings press *Open the page for making an app*. [Google's page](https://console.cloud.google.com/auth/overview/personal?clientType=desktop) sets up an app for your own use alone. Sign in with the account whose Drive you want to use, choose **Desktop app**, agree to Google's terms and create it. Copy the **Client ID** and the **Client secret** into the settings before you close that window: the secret is not shown again.
2. Press *Open the API page* and then **Enable** on [Google's page](https://console.cloud.google.com/apis/library/drive.googleapis.com). The project named at the top has to be the one of step 1; with the Client ID entered first, the button opens the right one.
3. Press *Connect to Google*. Your browser opens; choose the same account and allow it. The line *Google Drive connection* then shows your account.

An app made this way lets in only the account that made it.

### When that page is not offered

The longer way makes the same kind of app. It is all on [Google Cloud](https://console.cloud.google.com/).

1. [Create a project](https://console.cloud.google.com/projectcreate). Any name will do.
2. [Enable the Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) for it.
3. Under [Branding](https://console.cloud.google.com/auth/branding) press *Get started*: a name for the app, your address, **External** as the audience, and your address again.
4. Under [Audience](https://console.cloud.google.com/auth/audience) press **Publish app**. Without this step Google ends the sign-in after seven days.
5. Under [Clients](https://console.cloud.google.com/auth/clients) press *Create client*, choose **Desktop app**, and copy the Client ID and the Client secret into the settings.

Then go on with step 3 above.

## On your other computers

Choose the same place there, enter the **same Client ID and Client secret**, and press *Connect to Google*. Nothing has to be registered again. With another Client ID, a computer does not see the files of the others.

Papers and notes are synced by Zotero itself: be signed in to your Zotero account on each computer.

## What is in your Drive

- A folder `Zotelier` with your PDFs, and in it `zotelier-records` with the records and, for each computer, one file with the impact factor, citation count and corresponding author of each paper. You can rename and move them: Zotelier knows its files by a mark, not by name or place.
- A PDF here stays where Zotero keeps it, and the one in the Drive is a copy. Only the PDFs of *My Library* that Zotero keeps itself are sent. Linked files are not, such as PDFs that were moved into a folder of an app: to have them sent, turn them back first with Zotero's *Tools → Manage Attachments → Convert Linked Files to Stored Files*. Uploading stops while less than 500 MB of your Drive are free.
- A new PDF goes up soon after you add it. One that you opened from Zotero and changed in another program goes up within about ten minutes, and one that was changed in any other way within some hours, or at once with *Sync now*. Highlights and notes made in Zotero's own reader are not in the PDF; Zotero syncs those itself.
- Nothing is deleted there. A PDF that you delete in Zotero stays in the Drive until you delete it there.

## When something is in the way

| What you see | What to do |
| --- | --- |
| `redirect_uri_mismatch` in the browser | The app is not a **Desktop app**. Make another client of that type. |
| The browser says that access is blocked, or that this account may not use the app | Sign in with the account that made the app. |
| Access is blocked because the app is being tested | On the longer way: publish the app (step 4). |
| The Google Drive API is still turned off | Step 2. It can take some minutes after that, and then it goes on by itself. |
| Google did not accept the Client ID or the Client Secret | A letter is missing, or the secret is one of another client. Lost it? Open the client under [Clients](https://console.cloud.google.com/auth/clients) and press *Add secret*: the Client ID stays the same. Where that is not offered, make a new app and enter its Client ID on all your computers; everything then goes up again. |
| An account of a school or a company is refused | Its administrator decides which apps may be used. Use a personal account. |
| The sign-in ends again and again after seven days | The app is still being tested: publish it (step 4). |
| PDFs "changed differently on both sides" | Both are left as they are until you choose. To keep the one on this computer, delete the one in the Drive and press *Sync now* here right away, before another computer sends its own again. To keep the one in the Drive, delete the file on this computer (right-click the PDF in Zotero → *Show File*), not the attachment in Zotero, and press *Sync now*; if missing PDFs are brought when they are opened, open it. Your other computers may say the same of that PDF afterwards: delete the file there in the same way. |

## Ending it

*Disconnect this computer* removes the sign-in kept on this computer only, and so does removing the plugin from Zotero. To end it for all of them, open the [linked apps](https://myaccount.google.com/linkedapps) of your Google account, choose the app and press *Remove access*. The files stay in your Drive until you delete the folder `Zotelier`.

---

## 한국어

동기화할 곳(설정 → Zotelier → 동기화)을 **구글 드라이브에 바로 연결**로 고르면 읽은 시간과 AI 기록, 원하면 PDF까지 내 구글 드라이브에 둔다. 컴퓨터에 구글 드라이브 앱이 없어도 된다.

처음 한 번, 구글에 나만 쓰는 작은 앱을 등록한다. 돈은 들지 않는다. 다른 사람의 앱이나 계정, 서버를 거치지 않으며, 그 앱은 자기가 만든 파일만 볼 수 있다. 구글의 화면은 영어로 나올 때가 많아 단추 이름은 영어로 적고 우리말을 곁들였다.

### 앱 등록하기

1. 설정에서 **앱 만들기 페이지 열기**를 누른다. [구글의 페이지](https://console.cloud.google.com/auth/overview/personal?clientType=desktop)가 나 혼자 쓰는 앱을 만들어 준다. 드라이브를 쓸 계정으로 로그인하고, 종류를 **Desktop app**(데스크톱 앱)으로 고르고, 구글의 약관에 동의한 뒤 만든다. 나온 **Client ID**와 **Client secret**을 그 창을 닫기 전에 설정에 붙여 넣는다. secret은 다시 보여 주지 않는다.
2. **API 페이지 열기**를 누르고 [구글의 페이지](https://console.cloud.google.com/apis/library/drive.googleapis.com)에서 **Enable**(사용)을 누른다. 위쪽에 나오는 프로젝트가 1단계에서 만든 것이어야 한다. Client ID를 먼저 넣어 두면 단추가 그 프로젝트를 연다.
3. **구글에 연결하기**를 누른다. 브라우저가 열리면 같은 계정을 골라 허용한다. **구글 드라이브 연결** 줄에 계정이 나오면 끝이다.

이렇게 만든 앱에는 만든 계정만 로그인할 수 있다.

### 그 페이지가 나오지 않으면

조금 더 긴 길로도 같은 앱을 만들 수 있다. 모두 [구글 클라우드](https://console.cloud.google.com/)에서 한다.

1. [프로젝트를 만든다](https://console.cloud.google.com/projectcreate). 이름은 아무것이나 된다.
2. 그 프로젝트에서 [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)의 **Enable**(사용)을 누른다.
3. [Branding](https://console.cloud.google.com/auth/branding)에서 **Get started**(시작하기)를 누르고 앱 이름과 내 이메일을 넣는다. 대상은 **External**(외부)로 하고, 연락받을 이메일을 넣는다.
4. [Audience](https://console.cloud.google.com/auth/audience)(대상)에서 **Publish app**(앱 게시)을 누른다. 이 단계를 빠뜨리면 7일마다 로그인이 끊긴다.
5. [Clients](https://console.cloud.google.com/auth/clients)(클라이언트)에서 **Create client**(클라이언트 만들기)를 누르고 **Desktop app**(데스크톱 앱)을 고른다. 나온 Client ID와 Client secret을 설정에 붙여 넣는다.

그다음은 위의 3단계와 같다.

### 다른 컴퓨터에서

같은 곳을 고르고 **같은 Client ID와 Client secret**을 넣은 뒤 **구글에 연결하기**를 누른다. 다시 등록하지 않는다. Client ID가 다르면 다른 컴퓨터의 파일을 보지 못한다.

문헌과 노트는 Zotero가 동기화한다. 컴퓨터마다 Zotero 계정에 로그인해 둔다.

### 드라이브에 생기는 것

- `Zotelier` 폴더에 PDF가, 그 안의 `zotelier-records`에 기록과, 컴퓨터마다 논문의 IF·피인용·교신 저자를 적은 파일 하나가 들어간다. 이름을 바꾸거나 옮겨도 된다. 이름이나 자리가 아니라 표시로 자기 파일을 알아본다.
- 이 컴퓨터의 PDF는 Zotero가 두는 자리에 그대로 있고, 드라이브의 것은 사본이다. 내 라이브러리에서 Zotero가 보관하는 PDF만 올린다. 앱의 폴더로 옮긴 PDF처럼 연결된 파일로 둔 것은 올리지 않는다. 올리려면 Zotero의 **도구 → 첨부 관리 → 링크한 파일을 보관한 파일로 변환**으로 먼저 되돌린다. 드라이브에 남은 공간이 500 MB보다 적으면 올리기를 멈춘다.
- 새로 넣은 PDF는 곧 올라간다. Zotero에서 열어 다른 프로그램으로 고친 PDF는 10분쯤 안에, 다른 방법으로 고친 것은 몇 시간 안에 올라간다. **지금 동기화**를 누르면 바로 올라간다. Zotero의 리더에서 그은 형광펜과 메모는 PDF 파일에 들어 있지 않으며 Zotero가 따로 동기화한다.
- 드라이브에서는 아무것도 지우지 않는다. Zotero에서 지운 PDF도 드라이브에서 직접 지우기 전까지 남는다.

### 막혔을 때

| 보이는 것 | 할 일 |
| --- | --- |
| 브라우저에 `redirect_uri_mismatch` | 앱 종류가 **Desktop app**(데스크톱 앱)이 아니다. 그 종류로 클라이언트를 하나 더 만든다. |
| 액세스가 차단되었다거나 이 계정으로는 쓸 수 없다고 나온다 | 앱을 만든 계정으로 로그인한다. |
| 앱이 테스트 중이라 차단되었다고 나온다 | 긴 길로 만들었으면 앱을 게시한다(4단계). |
| Google Drive API가 아직 꺼져 있다 | 2단계를 한다. 켠 뒤 몇 분이 걸릴 수 있고, 켜지면 저절로 이어진다. |
| 구글이 Client ID나 Client Secret을 받지 않았다 | 글자가 빠졌거나 다른 클라이언트의 secret이다. 잃어버렸으면 [Clients](https://console.cloud.google.com/auth/clients)에서 그 클라이언트를 열어 **Add secret**(secret 추가)을 누른다. 그러면 Client ID는 그대로다. 그 단추가 없으면 앱을 새로 만들어 모든 컴퓨터에 새 Client ID를 넣는다. 이때는 모두 다시 올라간다. |
| 학교나 회사 계정이 거절된다 | 쓸 수 있는 앱을 관리자가 정한다. 개인 계정을 쓴다. |
| 7일마다 로그인이 끊긴다 | 앱이 아직 테스트 중이다. 게시한다(4단계). |
| "양쪽에서 서로 다르게 바뀐" PDF | 직접 고를 때까지 둘 다 그대로 둔다. 이 컴퓨터의 것을 남기려면 드라이브의 파일을 지우고, 다른 컴퓨터가 제 것을 다시 올리기 전에 여기에서 바로 **지금 동기화**를 누른다. 드라이브의 것을 남기려면 이 컴퓨터의 파일을 지우고(Zotero에서 PDF를 오른쪽 클릭 → **파일 보이기**) **지금 동기화**를 누른다. 없는 PDF를 열 때 받기로 해 두었으면 그 PDF를 연다. Zotero의 첨부를 지우는 것이 아니다. 그 뒤 다른 컴퓨터에서도 같은 말이 나오면 거기에서도 파일을 지운다. |

### 그만 쓰려면

**이 컴퓨터의 연결 끊기**는 이 컴퓨터에 저장된 로그인만 지운다. Zotero에서 플러그인을 제거해도 함께 지워진다. 모든 컴퓨터에서 끊으려면 구글 계정의 [연결된 앱](https://myaccount.google.com/linkedapps)에서 그 앱을 골라 **액세스 권한 삭제**를 누른다. 파일은 `Zotelier` 폴더를 지울 때까지 드라이브에 남는다.
