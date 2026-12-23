# 리더 패널 디자인 미리보기

[reader-preview.html](reader-preview.html) — Zotero 없이, 네트워크 없이, 화면에 창 하나 띄우지 않고 리더 패널
(`src/reader-assist.js`)을 그대로 그려 둔 파일입니다. 예시 논문 한 편만 들어 있고 실제 라이브러리는 건드리지
않습니다.

```sh
npm run preview:reader                                    # docs/reader-preview.html 를 다시 만든다
node scripts/preview-shots.mjs /tmp/shots reader light 2000 880   # 헤드리스 크롬으로 사진 (창 안 뜸)
node scripts/preview-shots.mjs /tmp/shots reader dark  2000 880
```

`PREVIEW_PAGE=file://…/docs/reader-preview.html` 를 주면 `preview-shots.mjs` 가 이 파일을 찍습니다.

열네 가지 상태를 한 줄에 놓고 비교하도록 만들어져 있습니다. 카드 하나만 떼어 보면 간격이나 글자 굵기가
맞는지 알 수 없기 때문입니다.

| 상태 | 보이는 것 |
|---|---|
| 쓰던 논문 | 여덟 탭(AI, 하이라이트, 설명, 주석, 인용, 노트, 퀴즈, 듣기)에 읽는 사람의 기록이 들어 있는 모습 |
| 처음 연 논문 | AI, 하이라이트, 퀴즈 탭의 빈 모습 |
| 듣기 · 만드는 중 | 진행 막대, 만든 문장 수, 취소 |
| 듣기 · 완성 | 길이·용량과 파일이 들어간 폴더 |
| 인용 카드 | 본문의 번호를 누른 뒤 |
