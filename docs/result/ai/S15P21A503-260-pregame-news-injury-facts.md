# [S15P21A503-260] 뉴스 요약·부상자 정보·특이사항 뉴스 기반 추출 연동 — 결과 문서

- **티켓**: [S15P21A503-260](https://ssafy.atlassian.net/browse/S15P21A503-260)
- **브랜치**: `feature/S15P21A503-260-pregame-news-injury-facts` (259 브랜치 위에서 이어감)
- **계획 문서**: [plan/ai/S15P21A503-260-pregame-news-injury-facts.md](../../plan/ai/S15P21A503-260-pregame-news-injury-facts.md)
- **결과**: `GET /api/pregame`이 원문 뉴스 스니펫 나열 대신 **뉴스 요약·부상자 정보·특이사항**(전부 팀별로 분리)을 LLM으로 구조화해 제공. `pregame.html`이 임의의 두 팀을 고르는 카드형 화면에서 **오늘 실제 경기 목록 중 하나를 고르는 3열 비교표**(네이버 스포츠 매치업 화면 스타일)로 바뀜.

## 구조

```
ai/server/src/kbo_ai_server/
  ├─ services/news_extraction_service.py   ... 신규 - 팀 하나(순위+최근5경기+뉴스) → (news_summary, key_absence, notable_facts)
  ├─ routers/pregame.py                    ... 팀 A/B 각각에 위 함수를 호출 + 상대전적도 양방향 계산
  ├─ models/pregame.py                     ... news_a/b(원문 리스트) 제거, 새 필드 7개 추가(전부 팀별)
  └─ static/pregame.html                   ... 오늘 경기 선택 드롭다운 + 3열 비교표 레이아웃
ai/kbo-chatbot/static/dashboard.html        ... 탭 클릭 시 캐시 무시하고 항상 새로 불러오도록 수정(무관한 버그지만 이 티켓 검증 중 발견)
```

데이터 흐름:

1. `_team_rank_info(team)` / `_recent_form(team)` — 기존(S15P21A503-259) 그대로.
2. `_team_news(team)` — 기존 그대로(Naver 뉴스 스니펫 3개).
3. `news_extraction_service.extract_team_info(team, recent_form, rank_line, news)` — **팀 하나의 순위·최근 5경기·뉴스 스니펫을 한 번에 GMS(LLM)에 넣어 `news_summary`·`key_absence`·`notable_facts`를 한 번의 호출로 같이 생성**한다. 팀 A/B 각각 한 번씩, 총 2번 호출한다.

> 처음엔 `notable_facts`를 "매치업 전체(양 팀 합쳐 하나의 리스트)"로 잡고 `/summary`의 `_generate_notable_facts()`를 재사용하려 했는데, **사용자가 "특이사항도 양 팀 나눠서 보여줘야 한다"고 요청**해서 설계를 바꿨다. `summary_service`를 재사용하는 대신 `news_extraction_service`가 팀 하나의 데이터만으로 그 팀의 `notable_facts`까지 같이 뽑도록 통합했다 — 사후에 문자열을 팀 이름으로 쪼개는 취약한 후처리를 피하기 위함.

## 코드

### `news_extraction_service.py`

`summary_service.py`의 패턴(클라이언트 생성 → 시스템 프롬프트 → JSON 스키마 파싱 → 금지 표현 필터 → 1회 재시도 → 폴백)을 따르되, 입력을 팀 하나의 `recent_form`+순위 문자열+뉴스 스니펫으로, 출력을 `{news_summary, key_absence, notable_facts}` 세 개로 확장했다.

- 시스템 프롬프트에 "제공된 데이터(순위·전적·뉴스)에 실제로 있는 내용만" + "원본 기사에 예측성 표현이 있어도 옮기지 않는다"를 명시.
- `key_absence` 표기 형식을 **"이름 (사유)"로 고정**했다(사용자 요청) — 여러 명이면 쉼표로 구분(`"홍길동 (발목 부상), 김철수 (손가락 골절)"`). 처음엔 형식을 자유 문장으로 뒀는데, 화면에서 일관되게 보이려면 형식을 프롬프트 단계에서 강제하는 게 맞다고 판단해 시스템 프롬프트에 예시를 박아 넣었다.
- 생성된 `news_summary`/`key_absence`/`notable_facts` 전부 `assert_no_banned_prediction_language()`로 재검사한다 — 원본 뉴스 기사 자체에 "전문가들은 A팀 우세로 본다"류 표현이 섞여 있을 수 있어서, 생성 후에도 금지 표현 검사를 다시 강제해야 한다(이 프로젝트의 "절대 원칙"은 소스와 무관하게 예외 없음).
- 뉴스가 아예 없으면 LLM 호출 없이 바로 `"관련 뉴스 없음"`/`None`/`[]`. LLM 실패(호출 오류·스키마 깨짐·금지 표현 검출)는 한 번 재시도, 그래도 실패하면 `news_summary`는 원문 첫 기사 제목으로, `key_absence`/`notable_facts`는 빈 값으로 폴백한다.

### `pregame.py` 라우터

- `_rank_line(TeamRankInfo)` 헬퍼를 추가해 이미 있는 순위 정보를 프롬프트용 문자열(`"3위 · 64승 51패 1무 · 승률 0.557 · 게임차 5.5"`)로 만든다. 팀 A/B 각각 `extract_team_info()`를 한 번씩 호출해 필드를 채운다.
- `_head_to_head()`(팀 A 시점 하나만 계산)를 `_head_to_head_line(h2h, team_name, opponent)`로 바꿔 **양쪽 시점을 각각 계산**한다 — 처음엔 배너 하나로 "KIA 9승 5패"처럼 팀 A 시점만 보여줬는데, **사용자가 "상대전적도 양 팀에 나오게, 승-무-패 식으로" 요청**해서 팀 B 시점(`head_to_head_b`)도 별도로 계산해 추가했다. 표기 순서도 승-패(-무) 혼용에서 **승-무-패로 통일**했다.

### `models/pregame.py`

`news_a`/`news_b`(원문 스니펫 리스트) 필드를 없애고, `news_summary_a/b`·`key_absence_a/b`·`notable_facts_a/b`·`head_to_head_a/b`를 추가했다 — 전부 팀 A/B로 분리된 필드다(`head_to_head`는 원래 단일 필드였다가 양방향으로 분리).

### `static/pregame.html`

두 번 바뀌었다.

세 번 바뀌었다.

1. **팀 선택 방식**: 처음엔 "두 팀을 각각 골라 조회"(드롭다운 2개+버튼) 구조를 유지한 채 오늘 경기로 기본값만 채웠는데, **사용자가 이건 "팀 두 개 임의 선택"이지 "오늘 경기 선택"이 아니라고 지적**해서 UI를 바꿨다. `loadTodaysGames()`가 `kbo-scraper`의 `GET /schedule-today`로 오늘 경기 목록을 가져와 **경기 하나를 고르는 드롭다운 1개**(`"18:30 LG vs 두산 (잠실)"` 형식)로 채운다. 드롭다운이 바뀌면 바로 그 경기로 재조회한다(별도 버튼 없음). 오늘 경기가 없으면 드롭다운을 숨기고 안내만 보여준다 — 임의 팀 선택으로의 폴백은 없다.
2. **레이아웃**: 팀 카드를 좌우로 나열하던 것에서, **네이버 스포츠 매치업 비교 화면처럼 3열 표**(`팀 A 값 | 항목명(가운데) | 팀 B 값`)로 다시 바꿨다 — 사용자가 "컬럼명을 가운데 쓰고 팀을 기준으로 왼쪽 오른쪽으로", "네이버 스포츠처럼 최대한 잘 읽히게"를 명시적으로 요청. 행 순서는 팀 순위 → 최근 5경기 → 상대전적 → 뉴스 요약 → 부상자·결장 → 특이사항.
3. **정렬 방향**: 처음엔 왼쪽 팀 칸을 오른쪽 정렬, 오른쪽 팀 칸을 왼쪽 정렬(가운데 라벨 쪽으로 텍스트가 모이는 방식)로 만들었는데, **사용자가 읽기 불편하다고 지적**해서 양쪽 다 왼쪽 정렬로 통일했다. `head_to_head`도 원래 표 밖 전체 폭 배너였다가, 팀별로 나뉘면서 표 안의 "상대전적" 행으로 들어갔다(위 라우터 변경과 연동).

### `ai/kbo-chatbot/static/dashboard.html` (이 티켓 검증 중 발견한 별개 버그, 같이 고침)

`pregame.html`을 검증하던 중, 대시보드의 iframe 탭 전환 로직이 **`iframe.src`를 최초 1번만 세팅**하는 걸 발견했다 — 한 번 연 탭은 대시보드 페이지를 통째로 새로고침(`Ctrl+Shift+R` 포함)해도 계속 예전 내용을 보여줬다(사용자가 "안 켜지잖아"로 직접 지적). 탭 버튼을 클릭할 때마다 캐시 무시 쿼리 파라미터(`?_=Date.now()`)를 붙여 항상 새로 불러오도록 고쳤다. 이 티켓의 핵심 변경사항은 아니지만, 검증 과정에서 이 버그 때문에 반복적으로 "안 바뀐다"는 혼선이 있었어서 같이 커밋에 포함한다.

## 검증 결과

1. `news_extraction_service.extract_team_info()`를 실제 GMS로 호출해서 LG/두산 뉴스로 확인 — `news_summary`가 순위·전적·뉴스 스니펫 범위 안의 사실만 담고 있음을 육안 확인 (예: "고우석이 2년여 만에 LG 트윈스로 복귀..." — 실제 스니펫 내용과 일치).
2. **`key_absence`가 실제로 채워지는 케이스 확인함** — LG의 실제 뉴스에 "포스트시즌 결장이 확정된 고우석" 언급이 있어서, `key_absence_a`가 `"고우석 (포스트시즌 결장)"`으로 "이름 (사유)" 형식에 맞게 정확히 추출되는 것을 브라우저에서 직접 확인했다. 뉴스에 언급이 없는 팀(두산 등)은 `None`(화면엔 "없음")으로 정상 폴백.
3. `GET /api/pregame?team_a=...&team_b=...` 여러 조합 호출 → `notable_facts_a`/`notable_facts_b`가 각각 채워지고, 금지 표현(예측·확률·추천)이 없는지 확인. 응답 스키마에 `news_a`/`news_b`가 더 이상 없는 것도 확인.
4. `head_to_head_a`/`head_to_head_b`가 서로의 거울상인지 확인 — LG "7승 1무 4패" / 두산 "4승 1무 7패"(승 합 7+4=11, 패 합 4+7=11로 서로 뒤집힌 값이 맞음).
5. **Claude in Chrome으로 `http://localhost:8010/dashboard.html`(실제 대시보드, iframe 경유)과 `http://localhost:8000/pregame.html`(직접) 둘 다 열어서 브라우저 렌더링까지 확인함**: 오늘(2026-09-02) 경기 목록이 드롭다운에 자동으로 채워지고, 3열 비교표(팀 순위·최근 5경기·상대전적·뉴스 요약·부상자·특이사항 6행, 양쪽 왼쪽 정렬)가 정상 렌더링되는 것을 스크린샷으로 확인. 콘솔 에러 없음.
6. `python -m py_compile`로 변경된 파이썬 파일 문법 확인.
7. GMS 키를 비우거나 kbo-scraper를 꺼둔 상태의 폴백 경로는 이번 라운드에서 직접 재현하지 않았다 (남은 위험 참고).

## 아직 안 끝난 것 / 남은 위험

- **환각 검증 수준** — 계획서 열린 질문 1번대로, 이번엔 `/summary`와 같은 수준(프롬프트 그라운딩 + 금지 표현 필터)만 적용했다. `ai/CLAUDE.md`가 `/recap`에 설계해둔 "생성 후 원문과 고유명사·숫자 대조" 수준의 검증은 넣지 않았다 — 필요하면 별도 티켓으로.
- **여러 외부 호출로 인한 지연** — 한 번의 `/api/pregame` 호출이 `kbo-scraper` 호출 2번 + Naver 뉴스 호출 2번 + GMS 호출 2번(팀별로 news_summary·key_absence·notable_facts를 한 번에 생성)까지 순차로 일어난다. 콜드 캐시 상황이면 수 초~수십 초가 걸릴 수 있다 — 캐싱이나 병렬화는 이번 범위에 없다.
- **진짜 FE(`fe/`) 연동** — 여전히 AI 서버 응답까지만. `fe/`에 이 필드들을 쓰는 코드는 없다.
