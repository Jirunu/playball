# 사전 요약 "최근 라인업"·"키플레이어" 데이터 소스 정리

KBO 게임센터(`Schedule/GameCenter/Main.aspx`)의 "프리뷰" 탭이 실제로 데이터를
어디서, 어떻게 가져오는지 정리한 문서. S15P21A503-595("사전 요약에 최근 라인업 ·
키플레이어 정보 추가")의 조사 결과다. `docs/box-score-data-source.md`와 같은
내부(ASMX) API 계열이라 조사 방식도 동일하다.

## 1. 어떻게 가져오는가

### 1-1. URL과 서브탭

```
{GAME_CENTER_URL}?gameDate={yyyyMMdd}&gameId={kboGameId}&section=PREVIEW
```

`gameId` 변환 규칙은 `docs/box-score-data-source.md`(§1-1)와 동일하다.

"프리뷰" 섹션 안에 서브탭이 3개 있다: **선발투수 전력분석**(기본 선택) / **팀
전력비교** / **라인업 분석**. 이번 티켓은 다섯 API 전부를 다룬다 -
`GetLineUpAnalysis`(라인업 분석), `GetTeamKeyPlayer`(팀 전력비교의 맞대결
키플레이어), `GetTeamRecord`(팀 전력비교의 팀 성적 비교), `GetPitcherRecordAnalysis`
·`GetPitKindAnalysis`(선발투수 전력분석).

### 1-2. 서브탭 클릭이 필요하다 (박스스코어와 다른 점)

박스스코어(`section=REVIEW`)는 페이지가 로드되자마자 필요한 API를 자동으로
호출하지만, 프리뷰 섹션은 그렇지 않다:

1. URL 쿼리로 `section=PREVIEW`를 줘도 서브탭 자체가 렌더링되지 않는다 -
   "프리뷰" 탭을 한 번 더 클릭해야 서브탭들이 나타난다(실측, 원인 불명 -
   페이지 자체의 초기화 흐름 문제로 보임).
2. 서브탭 중 기본 선택된 "선발투수 전력분석"만 자동으로 API를 호출한다.
   "팀 전력비교"/"라인업 분석"은 실제로 그 탭을 클릭해야 각각의 API가
   호출된다.

`pregame_preview_service.py`의 Playwright 스크립트는 그래서 `page.goto()` 후
"프리뷰" 탭 클릭 → "팀 전력비교" 탭 클릭 → "라인업 분석" 탭 클릭 순서로 3번
클릭한다.

### 1-3. 직접 curl 호출은 차단된다

박스스코어와 같은 패턴: `POST ws/Schedule.asmx/GetLineUpAnalysis`를 curl로
직접 두드리면 정상 JSON이 아니라 "에러 | KBO홈페이지"라는 HTML 페이지가
200 상태코드로 온다(박스스코어 문서의 401과는 다른 형태의 차단이지만 원리는
같음 - 페이지 자신이 호출할 때만 정상 응답). 그래서 Playwright로 페이지를
렌더링하며 네트워크 응답을 가로채는 방식이 필요하다.

## 2. 실제 응답 형식

### 2-1. `GetLineUpAnalysis`

응답은 5칸짜리 최상위 JSON **배열**이고, 각 원소가 다시 1개짜리 배열로 한 번
더 감싸여 있다(`obj[i][0]`이 실제 값):

| 인덱스 | 내용 | 형태 |
|---|---|---|
| `[0][0]` | 라인업 확정 여부 | `{"LINEUP_CK": false}` - "라인업 발표 전으로 최근 라인업 기준"일 때 `false` |
| `[1][0]` | 팀 메타(첫 번째 팀) | `{"T_ID": "SS", "T_NM": "삼성", ...}` |
| `[2][0]` | 팀 메타(두 번째 팀) | 위와 동일 구조 |
| `[3][0]` | `[1]`팀의 라인업 테이블 | **이중 인코딩 JSON 문자열** |
| `[4][0]` | `[2]`팀의 라인업 테이블 | 위와 동일 |

`[3][0]`/`[4][0]`을 한 번 더 `json.loads()`하면 박스스코어의 `tableEtc`와
같은 `{"rows": [{"row": [{"Text": ...}]}]}` 형태가 나온다. 각 행의 4칸이
순서대로 **타순 / 포지션 / 선수명 / WAR**다(실측 예: `["1", "중견수", "황성빈",
"1.20"]`).

`[1]`/`[2]`가 어느 팀인지는 `T_ID`(KBO 코드)로 판별하고, `away_team`의
`kboCode`와 비교해서 `[3]`/`[4]` 중 어느 것이 원정/홈 라인업인지 결정한다
(`pregame_preview_service.py`의 `scrape_pregame_preview()` 참고).

### 2-2. `GetTeamKeyPlayer`

응답은 단일 테이블 객체(`{"rows": [...], "headers": ..., "title": ..., ...}`).
`rows`는 9행 = **3개 카테고리(타자 승리기여/타율/OPS) x 3순위**:

- **5칸짜리 행**(각 카테고리의 1위 행): `[카테고리 라벨, "1위", 원정팀카드HTML,
  "1위", 홈팀카드HTML]`. 카테고리 라벨 셀은 `"타자<br/>승리기여"`처럼 `<br/>`로
  줄바꿈된 HTML.
- **4칸짜리 행**(2위/3위): `[순위, 원정팀카드HTML, 순위, 홈팀카드HTML]` - 카테고리
  라벨이 없으므로 직전 5칸 행의 카테고리를 이어받는다.

**선수 카드 HTML은 순위에 따라 마크업이 다르다** - 줄바꿈(`<br>`) 기준으로
파싱하면 안 되고 `class` 속성을 앵커로 값을 뽑아야 한다:

- 1위 카드(`<div class='no1-cell'>`): 사진 + `<span class='name'>`(선수명) +
  `<span class='rate'>`(수치, 승리기여 카테고리는 안에 `<span class='date'>`가
  중첩됨) + (승리기여 카테고리만) `<div class='record'>`(타수·득점·안타·타점,
  내부에 표시용 `<br />`가 하나 더 있을 수 있음).
- 2/3위 카드(`<div class='no-cell'>`): `<span class='name'>` + `<span
  class='rate'>` + `<span class='date'>`(승리기여만, 타율/OPS는 없음) - `rate`와
  `date`가 형제 관계로 평평하게 나열되어 1위 카드와 구조가 다르다.

실측 예(승리기여 1위, 원정팀):
```html
<div class='no1-cell'><div class='img'>...</div><div class='section-left'>
  <div class='name-wrap'>
    <span class='name'>전민재</span>
    <span class='rate'>+41.0% <span class='date'>(07월19일)</span></span>
  </div>
  <div class='record'>4타수 2득점 <br />2안타 3타점</div>
</div></div>
```
실측 예(타율 2위, 원정팀):
```html
<div class='no-cell'><span class='name'>레이예스</span><span class='rate'> +28.8%</span><span class='date'> (03월29일)</span></div>
```

`pregame_preview_service.py`의 `_parse_key_player_cell()`은 `class='name'>`,
`class='rate'>`, `class='date'>`, `class='record'>...</div>`를 각각 독립적인
정규식으로 찾는다 - 중첩 여부와 무관하게 두 마크업 모두에서 동작한다.

### 2-3. `GetTeamRecord`

응답은 단일 테이블 객체, `rows`는 **2행(원정/홈)**. 각 행 7칸:
`[팀 카드 HTML, 시즌 성적, 최근5경기, 평균자책점, 타율, 평균득점, 평균실점]`.

실측 예(1행, 원정 롯데):
```
["<div><img .../><span>롯데</span></div>", "53승 69패 2무", "승패패승패",
 "4.82", "0.269", "4.7", "5.3"]
```

팀 카드 HTML에서 팀명은 `<span>롯데</span>`처럼 맨 끝의 `<span>...</span>`에
있다(`_TEAM_NAME_RE`). 다른 카테고리 API와 달리 이 팀명 필드는 참고용이고,
실제 원정/홈 매핑은 `GetTeamKeyPlayer`와 동일하게 **행 순서(0번=원정,
1번=홈)** 를 그대로 신뢰한다 - `GetLineUpAnalysis`처럼 `T_ID` 대조가
필요 없다(실측 검증: 이 순서가 매번 원정·홈 순서와 일치함).

### 2-4. `GetPitcherRecordAnalysis`

응답은 단일 테이블 객체, `rows`는 **2행(원정/홈 선발투수)**. `headers`가
열 이름을 그대로 알려준다: `[선발투수, 평균자책점, WAR, 경기, 선발평균이닝,
QS, WHIP]`. 첫 칸(투수 카드)만 HTML이고 나머지 6칸은 평문 숫자 문자열이다.

투수 카드 HTML 구조(`class` 앵커로 파싱, 키플레이어와 같은 방식):
```html
<div class='pitcher-cell'><div class='img'>...</div>
  <div class='section-left'>
    <div class='name-wrap'>
      <span class='name'>박세웅</span><span class='style'>우투우타</span>
    </div>
    <div class='record'>시즌 3승 9패<br/>VS 삼성 1패</div>
  </div>
</div>
```

### 2-5. `GetPitKindAnalysis`

응답은 단일 테이블 객체, `rows`는 **투수당 3행 x 2명 = 6행** 구조 - `headers`가
없고 데이터 자체가 라벨 역할을 겸한다:

```
행0: [투수명, "&nbsp;", 구종1, 구종2, 구종3, 구종4]
행1: ["구종 구사비율", 비율1, 비율2, 비율3, 비율4]
행2: ["평균구속", 구속1, 구속2, 구속3, 구속4]
(행3~5: 두 번째 투수, 같은 패턴 반복)
```

구종 개수는 투수마다 다를 수 있어(실측 둘 다 4개였지만 고정이라고 가정하면
안 됨) `_parse_pitch_kinds()`는 `zip()`으로 안전하게 짝짓는다.

## 3. 알려진 한계

| 항목 | 상태 | 비고 |
|---|---|---|
| 비공식 내부 API 의존 | **리스크 있음, 미해결** | 박스스코어와 동일한 리스크 - KBO가 페이지 구조를 바꾸면 예고 없이 깨질 수 있음 |
| 선수·투수 카드 마크업 하드코딩 | **리스크 있음, 미해결** | `class` 이름(`no1-cell`/`no-cell`/`pitcher-cell`/`name`/`style`/`rate`/`date`/`record`)이 바뀌면 파싱이 깨진다 - 실측 1경기(2026-09-15 롯데 vs 삼성)로만 검증했다 |
| "프리뷰" 탭 클릭이 필요한 이유 | **원인 불명** | URL 쿼리만으로 서브탭이 안 뜨는 이유를 더 조사하지 않았다 - 클릭으로 우회 가능함만 확인 |
