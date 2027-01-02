/* Explicit typed settings shared by the runtime and the preferences pane. */
(function(root){
 'use strict';
 const schema={
  "categories": [
    {
      "id": "columns",
      "label": "열 표시",
      "description": "메인 문헌 목록의 지표·상태·별점·읽기 시간과 추가 열을 조절합니다."
    },
    {
      "id": "views",
      "label": "뷰·작업 패널",
      "description": "기능별 작업 패널과 표시 밀도·목록 크기를 조절합니다."
    },
    {
      "id": "reader",
      "label": "리더·주석",
      "description": "PDF 테마와 여백 주석의 실제 표시·필터를 조절합니다."
    },
    {
      "id": "sidebar",
      "label": "사이드바·탭",
      "description": "리더 사이드바와 세로 탭·저장 그룹을 조절합니다."
    },
    {
      "id": "tags",
      "label": "태그",
      "description": "태그 표시 방식과 제목 옆 태그를 조절합니다."
    },
    {
      "id": "collections",
      "label": "컬렉션",
      "description": "개수·즐겨찾기·정렬 기능을 선택합니다."
    },
    {
      "id": "menus",
      "label": "메뉴·디자인",
      "description": "작업 메뉴와 패널 디자인을 조절합니다."
    },
    {
      "id": "storage",
      "label": "읽기 기록",
      "description": "기록 간격·무활동 제외·상태 연동을 조절합니다. 읽기 기록은 이 컴퓨터의 파일에 저장합니다. 다른 컴퓨터와 맞추는 일은 ‘동기화’에서 켭니다."
    },
    {
      "id": "sync",
      "label": "동기화",
      "description": "읽은 시간과 AI 기록을 다른 컴퓨터와 같게 맞추고, PDF를 둘 곳을 정합니다. 쓰는 컴퓨터마다 같은 곳을 고르고 켜세요."
    },
    {
      "id": "metrics",
      "label": "인용 수·IF",
      "description": "실제 제공자와 조회 주기·메타데이터 저장을 설정합니다."
    },
    {
      "id": "ai",
      "label": "번역·AI",
      "description": "AI는 이 컴퓨터의 AI 브리지를 자동으로 찾아 쓰고, 다른 서버·모델·번역기와 요청 문구는 여기서 정합니다. 요청은 버튼을 누를 때만 보냅니다. ‘논문을 열면 AI 요약을 자동으로 만들기’를 켜면 논문을 열 때도 보냅니다."
    },
    {
      "id": "updates",
      "label": "업데이트",
      "description": "GitHub에 올라온 새 버전을 확인하고 설치합니다. Zotero를 켜 둔 동안 하루 한 번, 그리고 Zotero를 켠 뒤 마지막 확인에서 6시간이 지났으면 곧 확인합니다."
    }
  ],
  "settings": [
    {
      "key": "language",
      "keepOnReset": true,
      "category": "menus",
      "label": "Language / 언어",
      "help": "기본값은 영어입니다. 한국어를 고르면 패널이 한국어로 바뀝니다. Zotero 언어 따르기는 Zotero가 한국어일 때만 한국어를 씁니다. 패널은 바로 바뀌고, 문헌 목록의 열 이름은 Zotero를 다시 시작하면 바뀝니다.",
      "type": "select",
      "literal": true,
      "default": "en-US",
      "options": [
        {
          "value": "en-US",
          "label": "English"
        },
        {
          "value": "ko-KR",
          "label": "한국어"
        },
        {
          "value": "auto",
          "label": "Zotero 언어 따르기 / Follow Zotero"
        }
      ]
    },
    {
      "key": "setupTips",
      "category": "menus",
      "label": "비어 있는 설정 추천",
      "type": "boolean",
      "default": true,
      "description": "아직 비어 있는 키와 주소를 설정창 위쪽 상자에 알려 줍니다. 상자의 ‘추천 끄기’를 눌러도 꺼집니다."
    },
    {
      "key": "feature.AIGenerateRemark",
      "category": "ai",
      "label": "AI 읽기 메모 제안 사용",
      "type": "boolean",
      "default": true,
      "description": "이 컴퓨터의 AI 브리지를 찾았거나 번역·AI 분류에 AI 서버 주소와 모델을 넣으면 켜집니다. 요청은 버튼을 누를 때만 보냅니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.AIGenerateTags",
      "category": "ai",
      "label": "AI 태그 제안 사용",
      "type": "boolean",
      "default": true,
      "description": "이 컴퓨터의 AI 브리지를 찾았거나 번역·AI 분류에 AI 서버 주소와 모델을 넣으면 켜집니다. 요청은 버튼을 누를 때만 보냅니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.IFColumn",
      "category": "columns",
      "label": "IF 열 사용",
      "type": "boolean",
      "default": true,
      "description": "IF · 공식 IF를 모르는 저널은 OpenAlex 값을 ‘~’와 함께 표시",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.PDFStyles",
      "category": "reader",
      "label": "PDF 테마·사용자 색상·원래 모양 복원 사용",
      "type": "boolean",
      "default": true,
      "description": "읽기 진행 / PDF Style 도구 · 복원은 Zotelier가 추적한 원래 테마·사이드바 적용",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.ReadUnreadStatus",
      "requires": "unreadBold",
      "category": "storage",
      "label": "읽음·안 읽음 제목 구분 사용",
      "type": "boolean",
      "default": true,
      "description": "스타일 편집 → 안 읽은 제목 굵게",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.Recent",
      "category": "views",
      "label": "최근 문헌 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 최근 문헌",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.addTags",
      "category": "tags",
      "label": "태그 추가·제거·경로 이름 변경·병합 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 중첩 태그 · 선택 문헌 범위에서만 변경; 상태·별점 전용 태그 경로 변경 제외",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.annotationColors",
      "category": "reader",
      "label": "주석 색상·팔레트 사용",
      "type": "boolean",
      "default": true,
      "description": "읽기 진행 / PDF Style 도구",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.annotationColumn",
      "category": "columns",
      "label": "주석 수·페이지별 색상 분포·원문 이동 사용",
      "type": "boolean",
      "default": true,
      "description": "Annotations · 색상 막대는 주석이 있는 페이지를 표시; 문서 전체 진행률로 추정하지 않음",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.annotationManager",
      "category": "views",
      "label": "주석 관리·범위 선택·색상 일괄 변경·노트 추출 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 주석 · 현재 컬렉션·하위 컬렉션·선택 문헌 범위",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.attachmentPreview",
      "category": "views",
      "label": "첨부 미리보기 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 첨부 미리보기 · Zotero 9의 첨부 미리보기 기능",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.backlinks",
      "category": "views",
      "label": "주석별 참조 노트 수·역링크 사용",
      "type": "boolean",
      "default": true,
      "description": "PDF 주석 머리글 / 연구 작업 패널 → 주석·역링크 · 같은 PDF의 다른 주석 및 다른 라이브러리 참조 구분",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.canvas",
      "category": "views",
      "label": "카드·보드 이름·색상·연결 편집과 삭제 복원 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 캔버스 · 문헌/메모 카드; 보드 최대100개, 카드 최대500개",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.citedCountColumn",
      "category": "columns",
      "label": "인용 수 열·자동 조회 사용",
      "type": "boolean",
      "default": true,
      "description": "문헌 목록에 인용 수 열을 추가하고 OpenAlex로 자동 조회합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.collectionItemCount",
      "category": "collections",
      "label": "컬렉션 문헌 수 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 컬렉션",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.collectionsColumn",
      "category": "columns",
      "label": "컬렉션 열 표시",
      "type": "boolean",
      "default": true,
      "description": "메인 문헌 목록에서 해당 열을 표시합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.creatorColumn",
      "category": "columns",
      "label": "저자·기여자 열 사용",
      "type": "boolean",
      "default": true,
      "description": "문헌 목록에 저자·기여자 열을 추가합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.darkLightButton",
      "category": "menus",
      "label": "앱 밝게·어둡게 전환 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 스타일 편집",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.dateAddedColumn",
      "category": "columns",
      "label": "추가일·수정일 열 사용",
      "type": "boolean",
      "default": true,
      "description": "문헌 목록에 추가일·수정일 열을 추가합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.explore",
      "category": "views",
      "label": "문헌 상세·노트·주석·필터·정렬·페이지 탐색 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 보유 문헌 · 상태·별점·연도 필터 및 현재 컬렉션 범위; 한 페이지 문헌 수(기본 100)씩 페이지 이동",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.favoriteCollections",
      "category": "collections",
      "label": "컬렉션 즐겨찾기 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 컬렉션",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.graphView",
      "category": "views",
      "label": "관계·태그·저자 그래프 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 관계 그래프 · ‘그래프 최대 문헌 수’를 넘는 범위는 주제 묶음으로 접어 보임(최대 2,000편); 검색으로 범위를 좁힘",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.itemTypeFilter",
      "requires": "quickTypeFilter",
      "category": "columns",
      "label": "항목 유형 빠른 필터 사용",
      "type": "boolean",
      "default": true,
      "description": "항목 아이콘 / 작업 패널 유형 필터",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.marginAnnotation",
      "requires": "marginEnabled",
      "category": "reader",
      "label": "여백 주석과 위치·너비·표시 길이 설정 사용",
      "type": "boolean",
      "default": true,
      "description": "읽기 진행 / PDF Style 도구 · 왼쪽/오른쪽, 너비160–480px, 발췌100–5000자",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.menuVisibility",
      "category": "menus",
      "label": "작업 메뉴 표시·숨김 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 스타일 편집",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.noteManager",
      "category": "views",
      "label": "노트 검색·생성·편집 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 노트 · 기존 리치 노트 편집은 Zotero 네이티브 편집기로 연결",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.publicationColumn",
      "category": "columns",
      "label": "저널·발행처 열 사용",
      "type": "boolean",
      "default": true,
      "description": "문헌 목록에 저널·발행처 열을 추가합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.publicationTagsColumn",
      "category": "columns",
      "label": "저널 등급 태그·조회 사용",
      "type": "boolean",
      "default": true,
      "description": "Journal Tags / 저널 지표 · 추가 등급 조회는 본인의 easyScholar 키 필요",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.ratingColumn",
      "category": "columns",
      "label": "별점 열 표시",
      "type": "boolean",
      "default": true,
      "description": "메인 문헌 목록에서 해당 열을 표시합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.readStatus",
      "category": "storage",
      "label": "읽기 시간·상태 연동 사용",
      "type": "boolean",
      "default": true,
      "description": "기록된 읽기 시간으로 상태를 정합니다. 30초 넘게 읽은 문헌은 ‘읽는 중’으로 보입니다(‘읽기를 시작하면 읽는 중으로 자동 표시’도 켜져 있어야 함). 목록의 상태 열은 ‘읽기 상태 열 표시’가 정합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.readTimeColumn",
      "category": "columns",
      "label": "읽기 시간·페이지 진행 열 표시",
      "type": "boolean",
      "default": true,
      "description": "메인 문헌 목록에서 해당 열을 표시합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.relatedItems",
      "category": "views",
      "label": "선택 문헌 연결·상호 연결 해제 사용",
      "type": "boolean",
      "default": true,
      "description": "작업 패널 하단 · 같은 라이브러리 문헌; 다른 문헌의 연결 보존",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.remarkColumn",
      "category": "columns",
      "label": "읽기 메모 열 사용",
      "type": "boolean",
      "default": true,
      "description": "Remark / 상세 문헌 메모",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.renderItemAnnotations",
      "category": "views",
      "label": "문헌 상세에 주석 직접 표시 사용",
      "type": "boolean",
      "default": true,
      "description": "보유 문헌 → 자세히 / 주석 탭 · 다른 탭·문헌으로 전환 시 늦은 응답 무시",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.renderItemNotes",
      "category": "views",
      "label": "문헌 상세에 노트 직접 표시 사용",
      "type": "boolean",
      "default": true,
      "description": "보유 문헌 → 자세히 / 노트 탭 · 단일 문헌 상세에서 노트·주석 함께 표시",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.showAnnotationColorName",
      "category": "reader",
      "label": "주석 색상 이름 사용",
      "type": "boolean",
      "default": true,
      "description": "읽기 진행 → 색상 이름",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.sortCollectionItem",
      "category": "collections",
      "label": "컬렉션 이름·개수·즐겨찾기 정렬 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 컬렉션",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.statusColumn",
      "category": "columns",
      "label": "읽기 상태 열 표시",
      "type": "boolean",
      "default": true,
      "description": "메인 문헌 목록에서 해당 열을 표시합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.styleEditor",
      "category": "menus",
      "label": "패널 CSS 편집 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 스타일 편집 · 패널 범위 CSS, 외부 로딩 규칙 제외",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.tabManager",
      "category": "sidebar",
      "label": "탭 순서·다른 탭 닫기·저장 그룹 편집 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 탭 관리 · 그룹 이름·내용 갱신; 라이브러리 탭 보호",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.tags",
      "category": "tags",
      "label": "중첩 태그 탐색 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 중첩 태그",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.tagsColumn",
      "category": "tags",
      "label": "색상 태그 표시 사용",
      "type": "boolean",
      "default": true,
      "description": "Tags / 제목 태그",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.textTagsColumn",
      "category": "tags",
      "label": "텍스트 태그·태그 수 사용",
      "type": "boolean",
      "default": true,
      "description": "문헌 목록에 태그 수 열을 추가합니다. 태그 열에 무엇을 보일지는 ‘색상 태그 표시 사용’과 ‘태그 열 표시 대상’이 정합니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.titleColumn",
      "category": "columns",
      "label": "제목 히트맵·태그·강조 사용",
      "type": "boolean",
      "default": true,
      "description": "스타일 편집 / 문헌 제목",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.tldr",
      "category": "ai",
      "label": "초록 요약 사용",
      "type": "boolean",
      "default": true,
      "description": "이 컴퓨터의 AI 브리지를 찾았거나 번역·AI 분류에 AI 서버 주소와 모델을 넣으면 켜집니다. 요청은 버튼을 누를 때만 보냅니다.",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.toogleSidebar",
      "category": "sidebar",
      "label": "리더 사이드바 토글 사용",
      "type": "boolean",
      "default": true,
      "description": "읽기 진행 / PDF Style 도구",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.updateItemDateModified",
      "requires": "touchDateOnRead",
      "category": "storage",
      "label": "탭 활동 시 수정일 갱신 사용",
      "type": "boolean",
      "default": true,
      "description": "스타일 편집 → 수정일 갱신 · 기본 꺼짐; 사용자 선택 시 첨부·부모 날짜 갱신",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.verticalTabManager",
      "category": "sidebar",
      "label": "독립 세로 탭 목록 사용",
      "type": "boolean",
      "default": true,
      "description": "탭 관리 / PDF Style 도구",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.viewManager",
      "category": "views",
      "label": "열 배치 저장·복원·이름·내용 갱신 사용",
      "type": "boolean",
      "default": true,
      "description": "연구 작업 패널 → 뷰 그룹 · 열 순서·너비·표시·정렬 저장",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.reader.mergeAnnotations",
      "category": "reader",
      "label": "선택 주석 병합 사용",
      "type": "boolean",
      "default": true,
      "description": "PDF 주석 우클릭·Style 메뉴 / 연구 작업 패널 → 주석 · 동일 PDF·유형·색상인 하이라이트/밑줄, 같은 페이지 또는 인접 두 페이지; 위치·텍스트·메모·태그 보존, 나머지는 휴지통",
      "consumer": "featureEnabled"
    },
    {
      "key": "feature.reader.attachmentVersionSwitch",
      "category": "reader",
      "label": "PDF 첨부 버전 전환 사용",
      "type": "boolean",
      "default": true,
      "description": "PDF Style 메뉴 → Switch PDF version · 같은 문헌에 속한 실제 존재하는 PDF만 선택; 기존 탭 유지",
      "consumer": "featureEnabled"
    },
    {
      "key": "showZeroReadTime",
      "category": "columns",
      "label": "기록이 없어도 0초 표시",
      "type": "boolean",
      "default": false
    },
    {
      "key": "titleHeatmap",
      "category": "columns",
      "label": "제목에 읽기 히트맵 표시",
      "type": "boolean",
      "default": false,
      "description": "제목 칸 아래에 얇은 띠를 그려 페이지별로 읽은 시간을 짙기로 보여 줍니다. 읽기 기록이 없는 문헌에는 그리지 않습니다."
    },
    {
      "key": "unreadBold",
      "requires": "feature.ReadUnreadStatus",
      "category": "columns",
      "label": "안 읽은 제목 굵게",
      "type": "boolean",
      "default": false
    },
    {
      "key": "timeFormat",
      "category": "columns",
      "label": "읽기 시간 표시 형식",
      "type": "select",
      "default": "compact",
      "options": [
        {
          "value": "compact",
          "label": "1h 20m 5s"
        },
        {
          "value": "clock",
          "label": "01:20:05"
        },
        {
          "value": "seconds",
          "label": "4805초"
        }
      ]
    },
    {
      "key": "dateDisplay",
      "category": "columns",
      "label": "날짜 표시",
      "type": "select",
      "default": "absolute",
      "options": [
        {
          "value": "absolute",
          "label": "저장된 날짜"
        },
        {
          "value": "relative",
          "label": "몇 시간·며칠 전"
        }
      ]
    },
    {
      "key": "columnMinWidth",
      "category": "columns",
      "label": "열 최소 너비 (px)",
      "type": "number",
      "default": 0,
      "min": 0,
      "max": 200,
      "step": 1,
      "description": "문헌 목록의 열을 끌어서 좁힐 수 있는 한계입니다. 0이면 Zotero가 그릴 수 있는 가장 좁은 너비(30px)까지 줄어듭니다. 좁아진 열은 핵심만 남깁니다(상태는 동그라미, 날짜는 연월일, 피인용은 숫자). 30보다 작은 값은 30으로 봅니다."
    },
    {
      "key": "columnFitMax",
      "category": "columns",
      "label": "열 맞춤 최대 너비 (px)",
      "type": "number",
      "default": 180,
      "min": 0,
      "max": 600,
      "step": 10,
      "description": "열을 내용에 맞출 때 기관명·저널명처럼 긴 글은 이 너비까지만 넓힙니다. 같은 열 경계를 한 번 더 두 번 누르면 내용 전체가 보이도록 넓어지고, 다시 누르면 돌아옵니다. 0이면 제한하지 않습니다."
    },
    {
      "key": "customFields",
      "keepOnReset": true,
      "category": "columns",
      "label": "추가 필드 열",
      "type": "text",
      "default": "",
      "description": "쉼표로 DOI, publisher, language 등 Zotero 필드명을 입력합니다."
    },
    {
      "key": "recordReading",
      "category": "storage",
      "label": "활성 PDF 읽기 시간 기록",
      "type": "boolean",
      "default": true
    },
    {
      "key": "autoStatus",
      "category": "storage",
      "label": "읽기를 시작하면 '읽는 중'으로 자동 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "syncPlace",
      "category": "sync",
      "label": "동기화할 곳",
      "type": "select",
      "default": "webdav",
      "linked": ["driveFolder", "googleStatus", "googlePDFs"],
      "options": [
        {
          "value": "webdav",
          "label": "WebDAV 서버"
        },
        {
          "value": "google",
          "label": "구글 드라이브에 바로 연결"
        },
        {
          "value": "folder",
          "label": "구글 드라이브 앱의 폴더"
        }
      ],
      "description": "컴퓨터끼리 기록을 주고받을 곳입니다. WebDAV는 Zotero의 파일 동기화에 넣어 둔 서버를 그대로 씁니다. ‘구글 드라이브에 바로 연결’은 구글 앱 없이 내 구글 계정에 로그인해 쓰며, 처음 한 번 구글에 내 앱을 등록해야 합니다(고르면 아래에서 안내합니다). ‘구글 드라이브 앱의 폴더’는 이 컴퓨터에 설치한 앱이 맞추는 폴더를 쓰며, Zotelier는 구글 계정에 로그인하지 않습니다."
    },
    {
      "key": "webdavStatus",
      "category": "sync",
      "label": "WebDAV 서버 상태",
      "type": "note",
      "default": "",
      "live": true,
      "description": "주소와 로그인은 Zotero의 파일 동기화 설정에 있는 것을 쓰고, 여기에 따로 저장하지 않습니다.",
      "when": { "syncPlace": ["webdav"] }
    },
    {
      "key": "open-file-sync",
      "category": "sync",
      "label": "Zotero 파일 동기화 설정 열기",
      "type": "action",
      "default": null,
      "action": "fileSyncSettings",
      "opens": "settings",
      "when": { "syncPlace": ["webdav"] }
    },
    {
      "key": "googleStatus",
      "category": "sync",
      "label": "구글 드라이브 연결",
      "type": "note",
      "default": "",
      "live": true,
      "linked": ["googlePDFs"],
      "description": "Zotelier는 드라이브에서 자기가 만든 파일만 보고 고칠 수 있으며, ‘Zotelier’ 폴더에 둡니다. 다른 파일은 볼 수 없습니다.",
      "when": { "syncPlace": ["google"] }
    },
    {
      "key": "googleGuide",
      "category": "sync",
      "label": "처음 연결할 때",
      "type": "note",
      "default": "",
      "saves": ["googleClientId", "googleClientSecret"],
      "steps": [
        {
          "text": "구글의 앱 만들기 페이지에서 로그인하고, 종류를 ‘데스크톱 앱(Desktop app)’으로 골라 만드세요. 나온 Client ID와 Client Secret을 아래 두 칸에 붙여 넣습니다. Secret은 이때만 볼 수 있습니다.",
          "buttons": [
            {
              "label": "앱 만들기 페이지 열기",
              "action": "googleAppPage"
            },
            {
              "label": "자세한 안내 보기",
              "action": "googleHelpPage"
            }
          ]
        },
        {
          "text": "같은 계정으로 Google Drive API 페이지를 열어 ‘사용(Enable)’을 누르세요.",
          "buttons": [
            {
              "label": "API 페이지 열기",
              "action": "googleAPIPage"
            }
          ]
        },
        {
          "text": "아래의 ‘구글에 연결하기’를 누르고, 브라우저에서 같은 계정을 골라 허용하세요."
        }
      ],
      "description": "처음 한 번만 하면 됩니다. 돈은 들지 않고, 다른 사람의 앱이나 서버를 거치지 않습니다. 다른 컴퓨터에서는 1·2단계를 건너뛰고 같은 Client ID와 Client Secret을 넣으세요.",
      "when": { "syncPlace": ["google"], "googleStatus": ["off", "waits", "api"] }
    },
    {
      "key": "googleClientId",
      "keepOnReset": true,
      "category": "sync",
      "label": "Client ID",
      "type": "text",
      "default": "",
      "description": "쓰는 컴퓨터마다 같은 ID를 넣어야 같은 파일을 봅니다.",
      "when": { "syncPlace": ["google"] }
    },
    {
      "key": "googleClientSecret",
      "category": "sync",
      "label": "Client Secret",
      "type": "password",
      "default": "",
      "secret": true,
      "description": "이 컴퓨터의 Zotero 설정에 저장하고, 구글에만 보냅니다.",
      "when": { "syncPlace": ["google"] }
    },
    {
      "key": "google-connect",
      "category": "sync",
      "label": "구글에 연결하기",
      "type": "action",
      "default": null,
      "action": "googleConnect",
      "opens": "browser",
      "saves": ["googleClientId", "googleClientSecret"],
      "description": "브라우저에 구글 로그인 화면이 열립니다. 위 두 칸에 넣은 값은 함께 저장합니다.",
      "when": { "syncPlace": ["google"], "googleStatus": ["off", "waits"] }
    },
    {
      "key": "google-disconnect",
      "category": "sync",
      "label": "이 컴퓨터의 연결 끊기",
      "type": "action",
      "default": null,
      "action": "googleDisconnect",
      "description": "이 컴퓨터에 저장한 로그인만 지웁니다. 드라이브의 파일과 다른 컴퓨터의 연결은 그대로입니다.",
      "when": { "syncPlace": ["google"], "googleStatus": ["on", "api"] }
    },
    {
      "key": "driveFolder",
      "keepOnReset": true,
      "category": "sync",
      "label": "드라이브 폴더",
      "type": "text",
      "folder": true,
      "notice": true,
      "default": "",
      "description": "비워 두면 구글 드라이브를 찾아 그 안의 Zotero 폴더를 씁니다. OneDrive나 Dropbox처럼 다른 앱이 맞추는 폴더를 골라도 됩니다. 다른 컴퓨터에서도 같은 폴더를 고르세요. 기록은 이 폴더 안의 zotelier-records에 둡니다.",
      "when": { "syncPlace": ["folder"] }
    },
    {
      "key": "syncRecords",
      "category": "sync",
      "label": "다른 컴퓨터와 기록 동기화",
      "type": "boolean",
      "default": false,
      "description": "읽은 시간과 AI 기록(요약·대화·번역)을 위에서 고른 곳에 올려, 이 설정을 켠 다른 컴퓨터와 같게 맞춥니다. 쓰는 컴퓨터마다 켜세요. 읽은 쪽과 ‘읽는 중’ 표시, 설명·퀴즈·고정한 참고문헌, 리더의 노트 탭에 쓴 글도 함께 맞춥니다. 파일 이름은 모두 zotelier-로 시작하며, WebDAV에서는 그 서버의 zotero 폴더에 올라갑니다. 논문마다 IF·피인용·교신 저자(소속·나라 포함) 값도 파일 하나로 올라갑니다. 논문 본문, API 키, 설정은 올리지 않습니다. 다만 설명이나 번역을 받은 대목은 그 기록에 들어 있어 함께 올라갑니다. 끄면 주고받기를 멈추고 읽은 시간은 이 컴퓨터의 것만 보입니다. 이미 받은 AI 기록과 올린 파일은 그대로 남습니다. 기본은 꺼짐."
    },
    {
      "key": "syncStatus",
      "category": "sync",
      "label": "기록 동기화 상태",
      "type": "note",
      "default": "",
      "live": true,
      "when": { "syncRecords": [true] }
    },
    {
      "key": "googlePDFs",
      "category": "sync",
      "label": "PDF도 구글 드라이브에 두기",
      "type": "select",
      "notice": true,
      "default": "off",
      "options": [
        {
          "value": "off",
          "label": "두지 않기"
        },
        {
          "value": "all",
          "label": "두고, 없는 PDF는 미리 받기"
        },
        {
          "value": "open",
          "label": "두고, 없는 PDF는 열 때 받기"
        }
      ],
      "description": "이 컴퓨터의 PDF를 드라이브에도 올리고, 여기에 없는 PDF는 드라이브에서 받습니다. Zotero 안의 PDF는 옮기지 않고 경로도 바꾸지 않습니다. 쓰는 컴퓨터마다 켜세요. 처음에는 Zotero를 쓰는 동안 하나씩 모두 올리고, 그다음에는 새로 넣거나 바뀐 것만 올립니다. 내 라이브러리에서 Zotero가 보관하는 PDF만 올리며(연결된 파일은 올리지 않음), 드라이브의 공간을 PDF 크기만큼 씁니다. 문헌 목록은 Zotero 계정의 동기화로 맞추어야 합니다. Zotero에서 지운 PDF도 드라이브에는 남습니다. 휴대폰·웹의 Zotero에서는 드라이브의 PDF가 열리지 않습니다. 기본은 두지 않기.",
      "when": { "syncPlace": ["google"] }
    },
    {
      "key": "googlePDFStatus",
      "category": "sync",
      "label": "구글 드라이브의 PDF",
      "type": "note",
      "default": "",
      "live": true,
      "when": { "syncPlace": ["google"], "googlePDFs": ["all", "open"] }
    },
    {
      "key": "sync-now",
      "category": "sync",
      "label": "지금 동기화",
      "type": "action",
      "default": null,
      "action": "syncRecords",
      "when": [{ "syncRecords": [true] }, { "syncPlace": ["google"], "googlePDFs": ["all", "open"] }],
      "description": "기다리지 않고 바로 주고받습니다. 켜 두면 기록은 5분마다, 그리고 논문을 열거나 읽기를 멈춘 뒤에 저절로 동기화합니다."
    },
    {
      "key": "drivePDFs",
      "category": "sync",
      "label": "PDF를 드라이브 폴더에 두기",
      "type": "boolean",
      "notice": true,
      "default": false,
      "description": "새로 넣은 PDF를 드라이브 폴더로 옮기고 Zotero에는 그 파일의 경로를 적습니다(연결된 첨부 파일). 다른 컴퓨터에서도 켜면 그 컴퓨터의 드라이브 폴더에서 같은 PDF를 찾습니다. Zotero의 ‘연결된 첨부 파일 기본 디렉토리’가 비어 있으면 이 폴더로 정합니다. 내 라이브러리의 PDF만 옮깁니다. 옮긴 PDF는 Zotero의 파일 동기화에 올라가지 않아 휴대폰·웹의 Zotero에서는 열리지 않습니다. 끄면 새 PDF를 더 옮기지 않고, 이미 옮긴 것은 그대로 둡니다. 기본은 꺼짐.",
      "when": { "syncPlace": ["folder"] }
    },
    {
      "key": "pdfStatus",
      "category": "sync",
      "label": "드라이브 폴더의 PDF",
      "type": "note",
      "default": "",
      "live": true,
      "when": { "syncPlace": ["folder"], "drivePDFs": [true] }
    },
    {
      "key": "pdf-move",
      "category": "sync",
      "label": "Zotero에 있는 PDF 옮기기",
      "type": "action",
      "default": null,
      "action": "movePDFs",
      "description": "먼저 몇 개를 옮길지 알려 주고, 한 번 더 누르면 시작합니다. 옮기는 동안 누르면 멈춥니다. PDF를 드라이브 폴더에 복사해 같은지 확인한 뒤 연결을 바꾸며, 형광펜·메모와 읽은 기록도 함께 옮깁니다. 원래 첨부는 지우지 않고 Zotero 휴지통에 둡니다. 다시 Zotero 안에 두려면 Zotero의 도구 → 첨부 관리 → ‘링크한 파일을 보관한 파일로 변환’을 쓰세요.",
      "when": { "syncPlace": ["folder"], "drivePDFs": [true] }
    },
    {
      "key": "pdf-paths",
      "category": "sync",
      "label": "PDF 경로 맞추기",
      "type": "action",
      "default": null,
      "action": "fixPDFPaths",
      "description": "찾지 못하는 PDF를 드라이브 폴더에서 찾아 경로를 고치고, 이 컴퓨터에서만 열리는 경로는 다른 컴퓨터에서도 열리게 바꿉니다. 컴퓨터를 바꿨거나 드라이브 폴더를 옮겼을 때 누르세요. 파일은 옮기지 않습니다.",
      "when": { "syncPlace": ["folder"], "drivePDFs": [true] }
    },
    {
      "key": "memoToNote",
      "category": "storage",
      "label": "메모를 노트로도 저장",
      "type": "boolean",
      "default": false,
      "description": "문헌 메모를 저장할 때마다 그 문헌의 하위 노트(태그 style-custom:memo) 하나에도 같은 글을 씁니다. 노트는 열리지 않습니다. 기본은 꺼짐."
    },
    {
      "key": "touchDateOnRead",
      "requires": "feature.updateItemDateModified",
      "category": "storage",
      "label": "읽는 문헌의 수정일 갱신",
      "type": "boolean",
      "default": false,
      "description": "PDF를 읽을 때 그 첨부와 부모 문헌의 '수정일'을 지금으로 바꿉니다. 동기화되고 수정일순 정렬이 바뀝니다. 기본은 꺼짐."
    },
    {
      "key": "recordIntervalMs",
      "category": "storage",
      "label": "기록·표시 갱신 간격 (ms)",
      "type": "number",
      "default": 1000,
      "min": 250,
      "max": 5000,
      "step": 250,
      "description": "기본 1초. 비활성 창과 무활동 시간은 제외합니다."
    },
    {
      "key": "idleSeconds",
      "category": "storage",
      "label": "무활동 제외 기준 (초)",
      "type": "number",
      "default": 60,
      "min": 5,
      "max": 300,
      "step": 1
    },
    {
      "key": "workbenchWindow",
      "category": "views",
      "label": "작업 패널을 별도 창으로 열기",
      "type": "boolean",
      "default": true,
      "description": "켜면 연구 작업 패널이 Zotero 창과 따로 움직이는 창으로 열립니다. 창은 끌어서 옮기고 가장자리로 크기를 조절하며, 닫은 자리와 크기를 기억합니다. 끄면 예전처럼 Zotero 창 위에 떠서 열립니다. 패널 오른쪽 위의 창 버튼으로도 바꿀 수 있습니다."
    },
    {
      "key": "workbenchDensity",
      "category": "views",
      "label": "화면 밀도",
      "type": "select",
      "default": "comfortable",
      "options": [
        {
          "value": "comfortable",
          "label": "간격 넓게"
        },
        {
          "value": "compact",
          "label": "간격 좁게"
        }
      ]
    },
    {
      "key": "recentCount",
      "category": "views",
      "label": "최근 문헌 탭에 보일 개수",
      "type": "number",
      "default": 50,
      "min": 10,
      "max": 500,
      "step": 10,
      "description": "마지막으로 읽거나 고치거나 추가한 순서로 이 수만큼만 보입니다. 서재 전체가 아니라 최근 것이 목적입니다."
    },
    {
      "key": "explorePageSize",
      "category": "views",
      "label": "한 페이지 문헌 수",
      "type": "number",
      "default": 100,
      "min": 25,
      "max": 200,
      "step": 1
    },
    {
      "key": "matrixPageSize",
      "category": "views",
      "label": "비교표 한 페이지 문헌 수",
      "type": "number",
      "default": 50,
      "min": 10,
      "max": 100,
      "step": 1
    },
    {
      "key": "inlineEvidenceCount",
      "category": "views",
      "label": "처음 펼칠 노트·주석 수",
      "type": "number",
      "default": 5,
      "min": 1,
      "max": 20,
      "step": 1
    },
    {
      "key": "maxExcerptLength",
      "category": "views",
      "label": "본문 발췌 표시 글자 수",
      "type": "number",
      "default": 1200,
      "min": 200,
      "max": 5000,
      "step": 1
    },
    {
      "key": "graphNodeLimit",
      "category": "views",
      "label": "그래프 최대 문헌 수",
      "description": "그래프 한 장에 낱낱이 그리고 인용 정보를 가져오는 최대 문헌 수입니다. 이보다 많은 범위는 주제 묶음으로 접어 보여 주고(최대 2,000편), 묶음을 누르면 그 논문들이 펼쳐집니다.",
      "type": "number",
      "default": 180,
      "min": 20,
      "max": 180,
      "step": 1
    },
    {
      "key": "annotationIgnoreFigures",
      "category": "views",
      "label": "Figure·Table로 시작하는 주석 제외",
      "type": "boolean",
      "default": false
    },
    {
      "key": "annotationPageSize",
      "category": "views",
      "label": "주석 탭에 한 번에 그릴 개수",
      "type": "number",
      "default": 150,
      "min": 20,
      "max": 2000,
      "step": 10,
      "description": "이 수를 넘는 주석은 「더 보기」를 누를 때 이어서 그립니다. 주석이 수백 개인 서재에서 탭이 빨리 열립니다."
    },
    {
      "key": "readerTheme",
      "category": "reader",
      "label": "PDF 테마",
      "type": "select",
      "default": "original",
      "options": [
        {
          "value": "original",
          "label": "원래 테마 유지"
        },
        {
          "value": "light",
          "label": "밝게"
        },
        {
          "value": "dark",
          "label": "어둡게"
        },
        {
          "value": "sepia",
          "label": "세피아"
        },
        {
          "value": "custom",
          "label": "사용자 색상"
        }
      ]
    },
    {
      "key": "readerCustomBackground",
      "category": "reader",
      "label": "사용자 PDF 배경",
      "type": "color",
      "default": "#ffffff"
    },
    {
      "key": "readerCustomForeground",
      "category": "reader",
      "label": "사용자 PDF 글자",
      "type": "color",
      "default": "#202d46"
    },
    {
      "key": "marginEnabled",
      "requires": "feature.marginAnnotation",
      "category": "reader",
      "label": "여백 주석 표시",
      "type": "boolean",
      "default": false
    },
    {
      "key": "marginSide",
      "category": "reader",
      "label": "여백 위치",
      "type": "select",
      "default": "right",
      "options": [
        {
          "value": "right",
          "label": "오른쪽"
        },
        {
          "value": "left",
          "label": "왼쪽"
        }
      ]
    },
    {
      "key": "readAloudSpeed",
      "category": "reader",
      "label": "읽어주기 속도 (%)",
      "type": "number",
      "default": 100,
      "min": 80,
      "max": 180,
      "step": 10,
      "description": "논문 읽어주기의 속도입니다. 리더 패널의 속도 막대로도 바꿀 수 있고, 마지막에 고른 값을 기억합니다."
    },
    {
      "key": "readAloudVoice",
      "category": "reader",
      "label": "읽어주기 목소리",
      "type": "text",
      "default": "",
      "description": "비워 두면 논문 언어에 맞는 시스템 음성을 자동으로 고릅니다. 리더 패널의 ‘목소리’ 메뉴에서 고르면 여기에 저장됩니다. 음성은 내 컴퓨터에 설치된 것만 쓰며 인터넷으로 보내지 않습니다."
    },
    {
      "key": "readAloudVoiceKo",
      "category": "reader",
      "label": "한국어 논문 읽어주기 목소리",
      "type": "text",
      "default": "",
      "description": "한국어 논문에 쓰는 목소리입니다. 비워 두면 설치된 한국어 음성 중 가장 좋은 것(macOS는 Yuna, Windows는 Heami 등)을 고릅니다. 한국어 논문을 연 리더 패널의 ‘목소리’ 메뉴에서 고르면 여기에 저장되어, 영어 논문의 목소리와 따로 기억됩니다."
    },
    {
      "key": "readAloudHeadings",
      "category": "reader",
      "label": "읽어주기에서 절 제목 알려주기",
      "type": "boolean",
      "default": true,
      "description": "새 절이 시작될 때 ‘Results’처럼 절 제목을 먼저 짧게 읽고, 문단과 절이 바뀔 때 잠깐 쉽니다."
    },
    {
      "key": "audioFolder",
      "category": "reader",
      "label": "구운 오디오 폴더",
      "type": "text",
      "default": "",
      "description": "운전용 오디오와 폰에 보낼 라이브러리 정보가 들어가는 폴더의 전체 경로입니다. bridge.json의 audioOut을 바꿨다면 같은 곳을 가리키게 하세요. 비워 두면 이 컴퓨터에 있는 동기화 폴더(Dropbox, Windows에서 Dropbox가 없으면 OneDrive) 안의 ‘논문 음성’을 쓰고, 동기화 폴더가 없으면 음악 폴더 안의 ‘논문 음성’을 씁니다. AI 브리지가 굽는 폴더와 같습니다. macOS에서는 iCloud Drive를 열어 보지 않으므로, 브리지가 iCloud Drive에 굽는다면 그 폴더를 여기에 적으세요."
    },
    {
      "key": "shareLibraryFacts",
      "category": "reader",
      "label": "폰에 라이브러리 정보 내보내기",
      "type": "boolean",
      "default": true,
      "description": "임팩트 팩터, 인용 수, 저자의 기관과 나라, 읽은 정도를 작은 파일 하나로 구운 오디오가 들어가는 폴더에 둡니다. 그 폴더가 이미 있거나 위에 경로를 적어 두었을 때만 만듭니다. 폰 앱이 그것을 읽어 목록에 함께 보여줍니다. Zotero API는 이런 값을 알지 못하므로 이 파일이 없으면 폰은 보여줄 수 없습니다. 제목이나 초록은 들어가지 않습니다."
    },
    {
      "key": "readAloudCredit",
      "category": "reader",
      "label": "듣는 시간도 읽은 시간으로 기록",
      "type": "boolean",
      "default": true,
      "description": "읽어주기로 들은 문장의 시간이 그 쪽의 읽은 시간과 진행률에 더해집니다. 이미 리더를 만지며 읽는 시간으로 세어지는 동안은 겹쳐 더하지 않습니다."
    },
    {
      "key": "marginWidth",
      "category": "reader",
      "label": "여백 주석 너비 (px)",
      "type": "number",
      "default": 210,
      "min": 160,
      "max": 480,
      "step": 1
    },
    {
      "key": "marginFontSize",
      "category": "reader",
      "label": "여백 주석 글자 크기",
      "type": "number",
      "default": 13,
      "min": 11,
      "max": 22,
      "step": 1
    },
    {
      "key": "marginTextLimit",
      "category": "reader",
      "label": "여백 주석 최대 글자 수",
      "type": "number",
      "default": 1500,
      "min": 100,
      "max": 5000,
      "step": 1
    },
    {
      "key": "marginShowQuote",
      "category": "reader",
      "label": "인용 텍스트 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "marginShowComment",
      "category": "reader",
      "label": "주석 메모 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "marginShowHighlight",
      "category": "reader",
      "label": "하이라이트 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "marginShowUnderline",
      "category": "reader",
      "label": "밑줄 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "marginShowNote",
      "category": "reader",
      "label": "메모 주석 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "marginShowImage",
      "category": "reader",
      "label": "이미지 주석 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "marginShowText",
      "category": "reader",
      "label": "텍스트 주석 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "marginShowInk",
      "category": "reader",
      "label": "펜 주석 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "readerSidebar",
      "category": "sidebar",
      "label": "리더 사이드바 표시",
      "type": "boolean",
      "default": true
    },
    {
      "key": "verticalTabs",
      "category": "sidebar",
      "label": "세로 탭 목록 표시",
      "type": "boolean",
      "default": false
    },
    {
      "key": "tagDisplayMode",
      "category": "tags",
      "label": "태그 열 표시 대상",
      "type": "select",
      "default": "all",
      "options": [
        {
          "value": "all",
          "label": "모든 일반 태그"
        },
        {
          "value": "colored",
          "label": "색상이 지정된 태그"
        },
        {
          "value": "prefixed",
          "label": "접두사와 일치하는 태그"
        }
      ]
    },
    {
      "key": "textTagPrefix",
      "category": "tags",
      "label": "텍스트 태그 접두사",
      "type": "text",
      "default": "#"
    },
    {
      "key": "titleTags",
      "category": "tags",
      "label": "제목 옆 태그 표시",
      "type": "boolean",
      "default": false
    },
    {
      "key": "titleTagLimit",
      "category": "tags",
      "label": "제목 옆 최대 태그 수",
      "type": "number",
      "default": 3,
      "min": 1,
      "max": 10,
      "step": 1
    },
    {
      "key": "marquee",
      "category": "columns",
      "label": "긴 제목 호버 스크롤",
      "type": "boolean",
      "default": true
    },
    {
      "key": "hoverColumn",
      "category": "columns",
      "label": "마우스를 올린 열 강조",
      "type": "boolean",
      "default": false,
      "description": "켜면 마우스가 있는 열 전체와 그 칸을 파란색으로 표시합니다. 기본은 꺼짐입니다."
    },
    {
      "key": "hoverDelay",
      "category": "columns",
      "label": "스크롤 시작 대기 (ms)",
      "type": "number",
      "default": 200,
      "min": 0,
      "max": 2000,
      "step": 50
    },
    {
      "key": "scrollSpeed",
      "category": "columns",
      "label": "스크롤 속도 (px/s)",
      "type": "number",
      "default": 180,
      "min": 30,
      "max": 600,
      "step": 10
    },
    {
      "key": "quickTypeFilter",
      "requires": "feature.itemTypeFilter",
      "category": "columns",
      "label": "항목 아이콘으로 유형 필터",
      "type": "boolean",
      "default": true
    },
    {
      "key": "accentColor",
      "category": "menus",
      "label": "강조 색상",
      "type": "color",
      "default": "#374151"
    },
    {
      "key": "panelFontSize",
      "category": "menus",
      "label": "패널 글자 크기",
      "type": "number",
      "default": 13,
      "min": 11,
      "max": 20,
      "step": 1
    },
    {
      "key": "panelCSS",
      "keepOnReset": true,
      "category": "menus",
      "label": "Zotelier 패널 CSS",
      "type": "textarea",
      "default": "",
      "description": "패널 범위에만 적용됩니다. 외부 파일을 불러오는 CSS는 허용하지 않습니다.",
      "rows": 5
    },
    {
      "key": "autoCitations",
      "category": "metrics",
      "label": "보이는 문헌 인용 수 자동 조회",
      "type": "boolean",
      "default": true,
      "description": "목록에 보이는 문헌의 인용 수를 OpenAlex에서 조회합니다. OpenAlex API 키가 있어야 동작합니다."
    },
    {
      "key": "metadataCitations",
      "category": "metrics",
      "label": "논문 추가·수정 시 인용 수 조회 후 Extra 저장",
      "type": "boolean",
      "default": true,
      "description": "논문을 추가·수정할 때 인용 수를 조회해 Extra에 'Citations: N (출처, 날짜)' 한 줄로 적습니다(동기화됨). 직접 실행한 인용 수 새로고침이나 인용 목록 가져오기로 값이 바뀌면 이미 있는 그 줄도 같은 때 고칩니다."
    },
    {
      "key": "citationRefreshDays",
      "category": "metrics",
      "label": "성공한 인용 수 재조회 간격 (일)",
      "type": "number",
      "default": 7,
      "min": 1,
      "max": 90,
      "step": 1
    },
    {
      "key": "citationRetryMinutes",
      "category": "metrics",
      "label": "조회 오류 재시도 간격 (분)",
      "type": "number",
      "default": 30,
      "min": 1,
      "max": 1440,
      "step": 1
    },
    {
      "key": "citationEmail",
      "keepOnReset": true,
      "category": "metrics",
      "label": "연락 이메일 (선택)",
      "help": "계정이 아닙니다. Crossref는 요청 URL에 ?mailto=주소를 붙이면 익명 요청보다 빠른 대기열(polite pool)에 넣어 줍니다. OpenAlex에도 같은 주소가 붙지만 지금은 속도 이점이 없습니다. 입력한 주소는 이 두 서비스의 서버 기록에 요청마다 남습니다. 비워 두면 ZotPoP의 연락처 이메일이 있으면 그것을 쓰고, 둘 다 없으면 보내지 않습니다(조회는 그대로 동작하되 익명 대기열을 씁니다). Zotero 로그인 계정을 대신 쓰는 일은 없습니다.",
      "type": "email",
      "default": ""
    },
    {
      "key": "openalexApiKey",
      "category": "metrics",
      "label": "OpenAlex API 키 (선택)",
      "type": "password",
      "default": "",
      "secret": true,
      "description": "api.openalex.org에만 보냅니다. openalex.org 계정에서 무료로 받습니다. 비워 두고 ZotPoP에 넣은 키가 있으면 그 키를 씁니다. 둘 다 없으면 목록의 자동 인용 수 조회가 멈추고, 우클릭 → 선택한 문헌 인용 수 새로고침과 논문 추가·수정 때의 조회만 하루 약 10건 됩니다."
    },
    {
      "key": "authorPortraits",
      "category": "views",
      "label": "저자 사진 찾기",
      "type": "boolean",
      "default": true,
      "description": "관심 저자의 사진을 Wikidata(ORCID로, Wikimedia Commons의 사진), Google Scholar, ORCID에 적힌 개인 홈페이지 순서로 찾습니다. 저자를 열 때, ‘사진 찾기’를 누를 때, 새 논문 확인이 끝난 뒤 아직 찾지 않은 사람만 찾습니다. 찾은 것과 못 찾은 것은 두 달 동안 다시 묻지 않습니다."
    },
    {
      "key": "usptoApiKey",
      "category": "metrics",
      "label": "USPTO Open Data Portal 키 (선택)",
      "type": "password",
      "default": "",
      "secret": true,
      "description": "관심 저자의 특허 출원·등록을 찾는 데만 씁니다. data.uspto.gov에서 MyUSPTO 계정으로 무료 발급됩니다. 키는 api.uspto.gov에만 보내며, 비워 두면 특허 확인은 건너뜁니다."
    },
    {
      "key": "altmetricKey",
      "category": "metrics",
      "label": "Altmetric API 키 (선택)",
      "type": "password",
      "default": "",
      "secret": true,
      "description": "관련 논문의 SNS·웹 반응에 Altmetric 점수를 더합니다. api.altmetric.com에만 보내며, 비워 두면 Bluesky·Hacker News·Wikipedia만 찾습니다."
    },
    {
      "key": "journalRankKey",
      "category": "metrics",
      "label": "easyScholar API 키",
      "type": "password",
      "default": "",
      "secret": true,
      "description": "저널 등급을 조회할 때 씁니다. 공식 IF가 표에 없는 저널은 조회한 뒤 easyScholar의 SCI IF가 IF 열에 나옵니다."
    },
    {
      "key": "bridgeSetupStatus",
      "category": "ai",
      "label": "AI 브리지 상태",
      "type": "note",
      "default": "",
      "platform": ["windows", "mac"],
      "notice": true,
      "description": "이 컴퓨터의 AI 브리지, Claude Code·Codex와 그 로그인 상태입니다. 아래 버튼을 누르면 다시 확인합니다."
    },
    {
      "key": "bridgeSetupTools",
      "category": "ai",
      "label": "함께 설치할 AI 도구",
      "type": "select",
      "default": "both",
      "platform": ["windows", "mac"],
      "options": [
        {
          "value": "both",
          "label": "Claude Code와 Codex"
        },
        {
          "value": "claude",
          "label": "Claude Code만"
        },
        {
          "value": "codex",
          "label": "Codex만"
        },
        {
          "value": "none",
          "label": "설치하지 않음"
        }
      ],
      "description": "‘AI 브리지 설치·업데이트’가 이 컴퓨터에 없는 것만 npm으로 설치합니다(@anthropic-ai/claude-code, @openai/codex). 이미 있는 것은 그대로 둡니다. 둘 다 처음 한 번 로그인해야 답합니다.",
      "descriptionMac": "‘AI 브리지 설치·업데이트’가 이 컴퓨터에 없는 것만 npm으로 설치합니다(@anthropic-ai/claude-code, @openai/codex). npm의 전역 폴더에 쓸 수 없으면(nodejs.org 설치본) ~/.local에 설치합니다. 이미 있는 것은 그대로 둡니다. 둘 다 처음 한 번 로그인해야 답합니다."
    },
    {
      "key": "bridgeSetupVoices",
      "category": "ai",
      "label": "읽어주기 음성도 받기 (약 420MB)",
      "type": "boolean",
      "default": false,
      "platform": ["windows", "mac"],
      "description": "켜면 설치할 때 Supertonic 3 음성을 내려받아 듣기 탭과 운전용 오디오에 씁니다. 끄면 Windows 음성을 씁니다.",
      "descriptionMac": "켜면 설치할 때 Supertonic 3 음성을 내려받아 듣기 탭과 운전용 오디오에 씁니다. 끄면 macOS 음성을 씁니다."
    },
    {
      "key": "bridge-setup",
      "category": "ai",
      "label": "AI 브리지 설치·업데이트",
      "type": "action",
      "default": null,
      "action": "bridgeSetup",
      "opens": "installer",
      "platform": ["windows", "mac"],
      "description": "한 번에 설치합니다: 위에서 고른 AI 도구(없을 때만), AI 브리지(사용자 폴더의 .style-custom-bridge), Windows 시작 프로그램 항목. Node.js 18 이상이 필요하고, 관리자 권한은 필요 없으며 시스템 설정을 바꾸지 않습니다. 처음 누르면 할 일을 알려 주고, 1분 안에 한 번 더 누르면 시작합니다.",
      "descriptionMac": "한 번에 설치합니다: 위에서 고른 AI 도구(없을 때만), AI 브리지(~/Library/Application Support/StyleCustomBridge), 로그인할 때 AI 브리지를 시작하는 LaunchAgent. Node.js 18 이상이 필요하고, 관리자 암호는 필요 없으며 시스템 설정을 바꾸지 않습니다. 처음 누르면 할 일을 알려 주고, 1분 안에 한 번 더 누르면 시작합니다."
    },
    {
      "key": "bridge-login-claude",
      "category": "ai",
      "label": "Claude Code 로그인",
      "type": "action",
      "default": null,
      "action": "bridgeLoginClaude",
      "opens": "window",
      "platform": ["windows", "mac"],
      "description": "PowerShell 창을 열어 claude auth login을 실행합니다. 브라우저에서 Claude 계정으로 로그인한 뒤 그 창을 닫으면 상태를 다시 확인합니다.",
      "descriptionMac": "터미널 창을 열어 claude auth login을 실행합니다. 브라우저에서 Claude 계정으로 로그인을 마치면 Zotero가 상태를 스스로 다시 확인합니다."
    },
    {
      "key": "bridge-login-codex",
      "category": "ai",
      "label": "Codex 로그인",
      "type": "action",
      "default": null,
      "action": "bridgeLoginCodex",
      "opens": "window",
      "platform": ["windows", "mac"],
      "description": "PowerShell 창을 열어 codex login을 실행합니다. 브라우저에서 ChatGPT 계정으로 로그인한 뒤 그 창을 닫으면 상태를 다시 확인합니다.",
      "descriptionMac": "터미널 창을 열어 codex login을 실행합니다. 브라우저에서 ChatGPT 계정으로 로그인을 마치면 Zotero가 상태를 스스로 다시 확인합니다."
    },
    {
      "key": "bridge-check",
      "category": "ai",
      "label": "AI 브리지 상태 다시 확인",
      "type": "action",
      "default": null,
      "action": "bridgeCheck",
      "opens": "installer",
      "platform": ["windows", "mac"],
      "description": "설치·시작·중지는 하지 않고 Node.js, Claude Code·Codex와 로그인 상태, AI 브리지의 응답을 확인합니다."
    },
    {
      "key": "bridge-remove",
      "category": "ai",
      "label": "AI 브리지 제거",
      "type": "action",
      "default": null,
      "action": "bridgeRemove",
      "opens": "installer",
      "platform": ["windows", "mac"],
      "description": "AI 브리지를 멈추고 복사본·토큰·시작 프로그램 항목을 지웁니다. Claude Code와 Codex는 그대로 둡니다. 처음 누르면 확인을 묻고, 1분 안에 한 번 더 누르면 지웁니다.",
      "descriptionMac": "AI 브리지를 멈추고 복사본·토큰·LaunchAgent를 지웁니다. Claude Code와 Codex는 그대로 둡니다. 처음 누르면 확인을 묻고, 1분 안에 한 번 더 누르면 지웁니다."
    },
    {
      "key": "aiServer",
      "keepOnReset": true,
      "category": "ai",
      "label": "AI 서버",
      "type": "select",
      "default": "bridge",
      "linked": ["aiEndpoint", "aiLocalModel", "aiKey"],
      "description": "AI 요약·대화·번역이 요청을 보낼 곳입니다. ‘이 컴퓨터의 AI 브리지’는 이 컴퓨터에 로그인된 Claude 계정으로 답하고, Claude가 한도에 걸리거나 답하지 못하면 ChatGPT 계정으로 답합니다(API 키 없음, 각 계정의 사용 한도 적용). Windows와 macOS에서는 위 ‘AI 브리지 설치·업데이트’와 ‘AI 브리지 제거’로 설치·제거합니다. 플러그인 폴더에서 직접 하려면 macOS는 bridge/install.sh와 bridge/install.sh --uninstall, Windows는 powershell -ExecutionPolicy Bypass -File bridge/install.ps1과 그 끝에 -Uninstall을 붙인 명령입니다. ‘OpenAI API’는 https://api.openai.com/v1/chat/completions로, ‘로컬 Ollama’는 http://localhost:11434/v1/chat/completions로 보내고, 둘 다 아래 ‘모델 이름’을 채워야 합니다. ‘직접 입력’을 고르면 Chat Completions 형식 주소를 적는 ‘AI 서버 주소’ 칸이 나타납니다. 다른 서버를 골라도 적어 둔 주소는 남아 있다가 ‘직접 입력’으로 돌아오면 다시 쓰입니다. 아래 ‘API 키’도 서버마다 따로 기억하므로, 서버를 바꿔도 한 서버의 키가 다른 서버로 가지 않습니다.",
      "options": [
        { "value": "bridge", "label": "이 컴퓨터의 AI 브리지 (기본)" },
        { "value": "openai", "label": "OpenAI API" },
        { "value": "ollama", "label": "로컬 Ollama" },
        { "value": "custom", "label": "직접 입력 (‘AI 서버 주소’ 칸)" }
      ]
    },
    {
      "key": "aiEndpoint",
      "keepOnReset": true,
      "when": { "aiServer": ["custom"] },
      "linked": ["aiServer"],
      "description": "‘AI 서버’에서 ‘직접 입력’을 골랐을 때 요청을 보낼 Chat Completions 형식 주소입니다. https:// 또는 http://localhost로 시작해야 합니다. 예: LM Studio는 http://localhost:1234/v1/chat/completions. 비워 두면 이 컴퓨터의 AI 브리지를 씁니다.",
      "category": "ai",
      "label": "AI 서버 주소 (Chat Completions)",
      "type": "url",
      "default": ""
    },
    {
      "key": "aiLocalModel",
      "category": "ai",
      "label": "로컬 AI 모델 (AI 브리지)",
      "type": "select",
      "default": "auto",
      "when": [{ "aiServer": ["bridge"] }, { "aiServer": ["custom"], "aiEndpoint": [""] }],
      "moreOptionsAfter": "fable",
      "notice": true,
      "morePattern": "^(?:chatgpt|gpt-[a-z0-9._-]{1,60}|o\\d[a-z0-9._-]{0,40}|codex-[a-z0-9._-]{1,60})$",
      "description": "‘AI 서버’가 이 컴퓨터의 AI 브리지일 때(‘직접 입력’에 주소가 비어 있을 때도) 답할 모델입니다. Claude 모델은 claude 명령(Claude Code)에, ChatGPT 모델은 codex 명령에 로그인된 계정으로 답합니다. ‘자동’은 Claude Sonnet이 답하고, 한도에 걸리거나 답하지 못하면 ChatGPT가 대신합니다. AI 브리지 1.4.0부터는 이 컴퓨터의 Codex가 이 계정에 보여 주는 ChatGPT 모델이 ‘ChatGPT · 모델 이름’으로 하나씩 나옵니다. 목록은 계정과 Codex 버전에 따라 다르며, 나오지 않으면 AI 브리지를 업데이트하세요(Windows는 위 ‘AI 브리지 설치·업데이트’). 브리지가 모델을 알려 주지 않는 동안에는 ‘ChatGPT (Codex 기본 모델)’이 나옵니다. 논문 도우미의 모델 메뉴에 보일 모델은 아래 ‘메뉴에 보일 모델’에서 고릅니다. ‘직접 입력’은 아래 ‘모델 이름’ 칸에 적은 이름을 그대로 넘깁니다 (예: claude-opus-5-5, 또는 Codex가 받는 gpt-로 시작하는 이름).",
      "options": [
        { "value": "auto", "label": "자동 (Claude Sonnet, 안 되면 ChatGPT)" },
        { "value": "sonnet", "label": "Claude Sonnet" },
        { "value": "opus", "label": "Claude Opus" },
        { "value": "haiku", "label": "Claude Haiku (가장 빠름)" },
        { "value": "fable", "label": "Claude Fable" },
        { "value": "custom", "label": "직접 입력 (‘모델 이름’ 칸)" }
      ]
    },
    {
      "key": "aiMenuHidden",
      "category": "ai",
      "label": "메뉴에 보일 모델 (AI 브리지)",
      "type": "checklist",
      "default": "",
      "when": [{ "aiServer": ["bridge"] }, { "aiServer": ["custom"], "aiEndpoint": [""] }],
      "moreOptionsAfter": "fable",
      "morePattern": "^(?:gpt-[a-z0-9._-]{1,60}|o\\d[a-z0-9._-]{0,40}|codex-[a-z0-9._-]{1,60})$",
      "description": "논문 도우미 질문 칸의 모델 메뉴에 보일 모델입니다. 체크를 끈 모델은 메뉴에서 빠지고, 지금 고른 모델과 ‘자동’은 늘 보입니다. ChatGPT 모델은 AI 브리지 1.4.0부터 이 컴퓨터의 Codex가 이 계정에 보여 주는 목록이며, 새로 생긴 모델은 체크된 채로 나옵니다.",
      "options": [
        { "value": "sonnet", "label": "Claude Sonnet" },
        { "value": "opus", "label": "Claude Opus" },
        { "value": "haiku", "label": "Claude Haiku (가장 빠름)" },
        { "value": "fable", "label": "Claude Fable" }
      ]
    },
    {
      "key": "aiEffort",
      "category": "ai",
      "label": "추론 수준 (AI 브리지)",
      "type": "select",
      "default": "auto",
      "when": [{ "aiServer": ["bridge"] }, { "aiServer": ["custom"], "aiEndpoint": [""] }],
      "description": "모델이 답하기 전에 얼마나 깊이 생각할지입니다. 높을수록 어려운 질문에 강하지만 답이 늦고 계정 사용량이 늘어납니다. Claude에는 --effort로, ChatGPT(Codex)에는 model_reasoning_effort로 넘깁니다. AI 브리지 1.4.0부터 ‘ChatGPT · 모델 이름’으로 고른 모델이 받는 수준이면 그대로, 받지 않는 수준이면 그 아래에서 가장 가까운 수준으로 넘깁니다. ‘ChatGPT (Codex 기본 모델)’과 AI 브리지 1.3.0은 ‘최대’를 ‘매우 높음’으로 넘깁니다. 1.4.0부터는 Codex가 수준을 거절하면 한 단계 낮춰 다시 묻습니다(‘최대’→‘매우 높음’→‘높음’). ‘자동’이면 모델마다 정한 기본 수준을 씁니다. Claude에는 아무것도 넘기지 않아 Claude Code가 모델마다 정한 기본값을 쓰고, ChatGPT에도 AI 브리지 1.5.0부터 아무것도 넘기지 않아 Codex 모델 목록이 모델마다 정한 기본값을 씁니다. 그 수준은 논문 도우미의 모델 메뉴에 나옵니다. AI 브리지 1.3.0·1.4.0은 ChatGPT에 ‘낮음’을 넘깁니다. AI 브리지 1.3.0 이상에서 적용되고, 다른 AI 서버를 고르면 보내지 않습니다.",
      "options": [
        { "value": "auto", "label": "자동 (모델 기본값)" },
        { "value": "low", "label": "낮음 (가장 빠름)" },
        { "value": "medium", "label": "보통" },
        { "value": "high", "label": "높음" },
        { "value": "xhigh", "label": "매우 높음" },
        { "value": "max", "label": "최대 (가장 느림)" }
      ]
    },
    {
      "key": "aiModel",
      "keepOnReset": true,
      "when": [{ "aiServer": ["openai", "ollama", "custom"] }, { "aiServer": ["bridge"], "aiLocalModel": ["auto", "custom"] }],
      "description": "서버가 받는 모델 이름 그대로. 예: gpt-4o-mini, llama3. AI 브리지를 쓸 때는 위 ‘로컬 AI 모델’에서 고르세요. 이 칸의 이름은 거기서 ‘직접 입력’을 골랐을 때 쓰입니다 (‘자동’에서는 전에 적어 둔 sonnet·opus·chatgpt 같은 별칭도 그대로 통합니다).",
      "category": "ai",
      "label": "모델 이름",
      "type": "text",
      "default": ""
    },
    {
      "key": "aiKey",
      "category": "ai",
      "label": "API 키",
      "type": "password",
      "default": "",
      "secret": true,
      "when": { "aiServer": ["openai", "ollama", "custom"] },
      "description": "‘AI 서버’에서 고른 서버(OpenAI API, 로컬 Ollama, 직접 입력한 주소)에만 인증 헤더로 보냅니다. AI 브리지와 다른 곳으로는 보내지 않습니다. 키는 서버마다 따로 기억합니다. ‘AI 서버’를 바꾸면 이 칸은 그 서버의 키로 바뀌고(처음 고른 서버는 비어 있습니다), 앞 서버의 키는 그 서버로 돌아가면 다시 쓰입니다. ‘직접 입력’에서 주소를 고쳐 적으면 같은 키가 새 주소로 갑니다."
    },
    {
      "key": "aiLanguage",
      "description": "AI 요약·대화·제목 번역·함께 읽기 결과를 쓸 언어입니다. 기본값은 패널 언어를 따르며, 전문 용어는 논문에 쓰인 영어 그대로 둡니다. 리더 패널의 문단 번역 언어는 ‘논문 번역 언어’가 따로 정합니다.",
      "category": "ai",
      "label": "출력 언어",
      "type": "select",
      "default": "auto",
      "options": [
        { "value": "auto", "label": "패널 언어를 따름" },
        { "value": "Korean", "label": "한국어" },
        { "value": "English", "label": "English" }
      ]
    },
    {
      "key": "aiSummaryOnOpen",
      "category": "ai",
      "label": "논문을 열면 AI 요약을 자동으로 만들기",
      "type": "boolean",
      "default": false,
      "description": "켜면 논문을 열 때(논문마다 한 번) 제목·초록·본문 일부를 AI로 보내 요약을 만듭니다. 주소를 비워 두면 이 컴퓨터의 AI 브리지(Claude·ChatGPT 계정의 사용 한도를 씀)로, 주소를 넣으면 그 서버로 보냅니다. 서버가 요금을 받는 서비스라면 열 때마다 비용이 듭니다. 그래서 기본은 꺼짐이고, 꺼져 있으면 리더 패널의 ‘요약 만들기’ 버튼을 눌러야만 보냅니다. 이 컴퓨터에서 실행하는 로컬 모델(Ollama 등, http://localhost:11434/v1/chat/completions)을 연결하면 요청이 이 컴퓨터 밖으로 나가지 않습니다. 한 번 만든 요약은 저장해 두고 다시 보내지 않습니다."
    },
    {
      "key": "deeplApiKey",
      "category": "ai",
      "label": "DeepL API 키 (논문 번역)",
      "type": "password",
      "default": "",
      "secret": true,
      "description": "리더 패널의 ‘번역’에서 문단별 번역에만 씁니다. deepl.com에서 무료 키(:fx로 끝남, 한 달 50만 자)를 받을 수 있고, 키 끝으로 무료/유료 서버를 알아서 고릅니다. 키는 DeepL 서버의 인증 헤더에만 보내며 번역 버튼을 눌렀을 때(번역 전에 이번 달 남은 양을 묻는 요청 포함)만 사용합니다. 번역기는 DeepL → Translate for Zotero(설치되어 있으면) → AI 순서로 고르며, 한 번역기가 멈추면 패널에서 다음 번역기로 그 실행이 맡았던 문단 중 남은 것만 이어서 번역할 수 있습니다."
    },
    {
      "key": "translateTarget",
      "category": "ai",
      "label": "논문 번역 언어",
      "type": "select",
      "default": "auto",
      "description": "자동은 Translate for Zotero가 설치되어 있으면 그 번역 언어를, 아니면 패널 언어(한국어면 한국어, 영어면 English)를 따릅니다.",
      "options": [
        {
          "value": "auto",
          "label": "자동 (Translate for Zotero 또는 패널 언어)"
        },
        {
          "value": "KO",
          "label": "한국어"
        },
        {
          "value": "EN-US",
          "label": "English"
        },
        {
          "value": "JA",
          "label": "日本語"
        },
        {
          "value": "ZH-HANS",
          "label": "中文(简体)"
        },
        {
          "value": "DE",
          "label": "Deutsch"
        },
        {
          "value": "FR",
          "label": "Français"
        },
        {
          "value": "ES",
          "label": "Español"
        }
      ]
    },
    {
      "key": "translateFormality",
      "category": "ai",
      "label": "번역 말투 (DeepL)",
      "type": "select",
      "default": "default",
      "description": "독일어·프랑스어·일본어 등 격식 구분이 있는 언어에만 적용됩니다. 한국어에는 DeepL이 말투 선택을 지원하지 않습니다.",
      "options": [
        {
          "value": "default",
          "label": "기본"
        },
        {
          "value": "prefer_more",
          "label": "격식체 쪽"
        },
        {
          "value": "prefer_less",
          "label": "편한 말투 쪽"
        }
      ]
    },
    {
      "key": "translateKeepTerms",
      "category": "ai",
      "label": "전문용어는 영어 그대로",
      "type": "boolean",
      "default": true,
      "description": "AI가 번역할 때 그 분야의 전문용어(현상·장치·물질·방법·모형 이름)를 논문에 적힌 영어 그대로 두고, 나머지 문장은 번역 언어로 옮깁니다. 문단 번역과 제목 번역에 적용됩니다. DeepL과 Translate for Zotero에는 이 지시를 보낼 수 없으므로, 그대로 둘 용어를 아래 ‘번역하지 않을 용어’에 적으세요. 켤 때와 끌 때의 번역은 따로 저장됩니다."
    },
    {
      "key": "translateProtect",
      "category": "ai",
      "label": "번역하지 않을 용어",
      "type": "textarea",
      "default": "",
      "description": "쉼표나 줄바꿈으로 나눠 적습니다 (예: Notch, sonic hedgehog). 문단 번역에서 이 용어는 그대로 둡니다. TP53·IL-6 같은 유전자·단백질 이름, Escherichia coli·E. coli 같은 종 이름, 5 µM·10 mg/mL 같은 단위는 적지 않아도 그대로 둡니다. DeepL과 Translate for Zotero에 적용되며, AI 번역은 지시문으로 같은 규칙을 따릅니다."
    },
    {
      "key": "aiSystemPrompt",
      "category": "ai",
      "label": "AI 공통 지시문 (선택)",
      "type": "textarea",
      "default": "",
      "description": "리더 패널의 요약·대화와, PDF에서 고른 부분·영역의 설명·질문에 항상 덧붙일 지시입니다 (예: 존댓말로 답하기, 수식은 LaTeX로 쓰기, 비전공자도 알 수 있게 풀기). 쪽 번호 인용과 ‘지어내지 말 것’ 같은 기본 규칙 뒤에 붙으며, 2,000자까지 보냅니다."
    },
    {
      "key": "aiExplainPrompt",
      "category": "ai",
      "label": "고른 부분 설명 지시문 (선택)",
      "type": "textarea",
      "default": "",
      "description": "PDF에서 글을 고르고 ‘설명’을 누를 때 보낼 질문입니다. 비워 두면 기본 질문(고른 부분을 쉽게 풀어 설명하고 논문의 주장에서 맡은 역할을 알려 달라는 것)을 씁니다."
    },
    {
      "key": "dictionaryKey",
      "category": "ai",
      "label": "사전 단축키",
      "type": "text",
      "default": "D",
      "shortcut": true,
      "description": "PDF에서 글을 고르고 이 키를 누르면 사전이 열립니다. 단어는 뜻·발음기호·예문, 구절은 숙어 뜻, 문장은 번역을 보여 줍니다. 예: D, Alt+D. 비우면 끕니다."
    },
    {
      "key": "layoutFont",
      "category": "ai",
      "label": "레이아웃 번역 글꼴",
      "type": "select",
      "default": "match",
      "options": [
        {
          "value": "match",
          "label": "원문에 맞춤"
        },
        {
          "value": "sans",
          "label": "고딕"
        },
        {
          "value": "serif",
          "label": "명조"
        }
      ],
      "description": "레이아웃 번역의 글꼴입니다. ‘원문에 맞춤’은 원문이 명조 계열이면 명조, 고딕 계열이면 고딕으로 씁니다. 글자 크기와 줄 간격은 언제나 원문을 따릅니다."
    },
    {
      "key": "aiTagsPrompt",
      "category": "ai",
      "label": "태그 제안 지시문",
      "type": "textarea",
      "default": "Suggest 3 to 8 concise topical tags for this abstract. Return only a JSON array of strings."
    },
    {
      "key": "aiComparePrompt",
      "category": "ai",
      "label": "함께 읽기 지시문 (선택)",
      "type": "textarea",
      "default": "",
      "description": "비워 두면 기본 개요(핵심 주장 · 논리 흐름 · 근거의 강점·한계 · 공통 기반 · 논쟁 여지와 판가름할 증거 · 열린 질문)를 씁니다. 출력 언어와 '지어내지 말 것'은 항상 덧붙습니다."
    },
    {
      "key": "aiRemarkPrompt",
      "category": "ai",
      "label": "읽기 메모 지시문",
      "type": "textarea",
      "default": "Write a concise research reading remark based solely on the provided title and abstract. Separate findings from limitations."
    },
    {
      "key": "open-workbench",
      "category": "views",
      "label": "연구 작업 패널 열기",
      "type": "action",
      "default": null,
      "action": "workbench"
    },
    {
      "key": "show-columns",
      "category": "columns",
      "label": "Zotelier 기본 열 표시",
      "type": "action",
      "default": null,
      "action": "columns"
    },
    {
      "key": "fit-columns",
      "category": "columns",
      "label": "모든 열을 내용 너비에 맞추기",
      "type": "action",
      "default": null,
      "action": "fitColumns",
      "description": "지금 보이는 열을 각각 핵심 내용 너비로 줄이고(날짜는 연월일, 상태는 동그라미, 긴 글은 열 맞춤 최대 너비까지), 남는 자리는 제목 열에 줍니다. 열 경계를 Shift를 누른 채 두 번 눌러도 같습니다. 열이 그래도 창보다 넓으면 목록이 옆으로 스크롤됩니다."
    },
    {
      "key": "update-citations",
      "category": "metrics",
      "label": "선택 문헌 인용 수 조회",
      "type": "action",
      "default": null,
      "action": "citations"
    },
    {
      "key": "stop-citations",
      "category": "metrics",
      "label": "인용 수 조회 중지",
      "type": "action",
      "default": null,
      "action": "cancelCitations"
    },
    {
      "key": "update-if",
      "category": "metrics",
      "label": "선택 저널 공식 IF 확인",
      "type": "action",
      "default": null,
      "action": "journals"
    },
    {
      "key": "ranks",
      "category": "metrics",
      "label": "선택 저널 등급 조회",
      "type": "action",
      "default": null,
      "action": "ranks"
    },
    {
      "key": "journalFigureLayers",
      "category": "metrics",
      "label": "저널 지표 출처",
      "type": "note",
      "default": "",
      "description": "소속 기관이 이용 권한을 준 지표는 이 폴더에서 읽으며, 배포본에 넣거나 공개하지 않습니다.",
      "help": "if-catalog.json · journal-registry.json · jcr-categories.json 세 파일을 이 폴더에서 먼저 찾고, 없으면 배포본을 씁니다."
    },
    {
      "key": "open-journal-folder",
      "category": "metrics",
      "label": "지표 폴더 열기",
      "type": "action",
      "default": null,
      "action": "journalFolder",
      "opens": "external",
      "description": "파일 관리자에서 이 폴더를 엽니다. 폴더가 없으면 만듭니다."
    },
    {
      "key": "autoUpdate",
      "category": "updates",
      "label": "새 버전 자동 설치",
      "type": "boolean",
      "default": true,
      "description": "GitHub 배포 목록에 새 버전이 올라오면 내려받아 바로 적용합니다. 다시 시작하지 않아도 됩니다."
    },
    {
      "key": "updateStatus",
      "category": "updates",
      "label": "마지막 확인",
      "type": "note",
      "default": "",
      "description": "하루 한 번 뒤에서 새 버전을 확인한 결과입니다. 실패가 이어지면 여기에 이유가 남습니다."
    },
    {
      "key": "check-updates",
      "category": "updates",
      "label": "지금 새 버전 확인",
      "type": "action",
      "default": null,
      "action": "updates"
    }
  ]
};
 function validate(key,value){const setting=schema.settings.find(row=>row.key===key);if(!setting||setting.type==='action'||setting.type==='note')throw new Error('Unknown setting: '+key);
  if(setting.type==='boolean'){if(typeof value!=='boolean')throw new Error('참/거짓 값을 선택하세요.');}
  else if(setting.type==='number'){if(typeof value!=='number'||!Number.isFinite(value)||value<setting.min||value>setting.max||setting.step&&!Number.isInteger((value-setting.min)/setting.step))throw new Error(`${setting.min}–${setting.max} 범위의 값을 입력하세요.`);}
  // A select whose list grows at run time (morePattern: the ChatGPT models the AI bridge names) also takes a name of that form.
  else if(setting.type==='select'){if(!setting.options.some(option=>option.value===value)&&!(setting.morePattern&&typeof value==='string'&&new RegExp(setting.morePattern).test(value)))throw new Error('목록의 값을 선택하세요.');}
  /* A checklist is what is left unchecked, joined with commas (so a choice the runtime adds later starts
     checked): each one of the list or, like a select's, of the form its list grows by; '' is all checked. */
  else if(setting.type==='checklist'){
   if(typeof value!=='string'||value.length>4000)throw new Error('목록의 값을 선택하세요.');
   const parts=value.split(',').map(part=>part.trim()).filter(Boolean);
   if(parts.length>80||parts.some(part=>!setting.options.some(option=>option.value===part)&&!(setting.morePattern&&new RegExp(setting.morePattern).test(part))))throw new Error('목록의 값을 선택하세요.');
  }
  else {if(typeof value!=='string'||value.length>50000)throw new Error('입력한 값이 너무 깁니다. 짧게 줄여서 다시 저장하세요.');if(setting.type==='color'&&!/^#[a-f0-9]{6}$/i.test(value))throw new Error('#RRGGBB 색상을 입력하세요.');
   // An address that cannot work was saved with "적용했습니다" and failed later, far from here. Empty still means "not set".
   const v=value.trim();
   // A shortcut is one letter or digit, after any of Ctrl, Alt, Shift and Cmd joined with "+" (dictionary.js parseKey).
   if(v&&setting.shortcut&&!/^(?:끔|off|none|없음)$/i.test(v)&&!/^(?:(?:ctrl|control|alt|option|opt|shift|cmd|command|meta|win)\s*\+\s*)*[a-z0-9]$/i.test(v))throw new Error('글자 하나(예: D)나 Ctrl·Alt·Shift·Cmd와 +로 이은 조합(예: Alt+D)을 적으세요. 비우면 끕니다.');
   if(v&&setting.type==='email'&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v))throw new Error('이메일 형식이 아니니 name@example.org처럼 입력하세요.');
   if(v&&setting.type==='url'&&!/^https:\/\/[a-z0-9.-]+(?::\d+)?(\/[^\s]*)?$/i.test(v)&&!/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(\/[^\s]*)?$/i.test(v))throw new Error('https:// 또는 http://localhost로 시작하는 주소를 입력하세요.');}
  return value;
 }
 const api={schema,validate};root.CustomStyleSettingsSchema=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
