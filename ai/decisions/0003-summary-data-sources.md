# ADR-0003. `/summary`(사전 요약) 필드별 데이터 소스 확정

- **상태** 승인
- **날짜** 2026-08-31
- **관련** `ai/server`의 `/summary` 엔드포인트 (`ai/CLAUDE.md` "기능별 상세 스펙 > 1. 사전 요약" 참고)

## 맥락

`/summary`의 출력 스키마(`team_a/b.recent_form`, `rank`, `key_absence`, `head_to_head`,
`notable_facts`)는 이미 `ai/CLAUDE.md`에 정의돼 있었지만, 각 필드를 실제로 어디서 채울지는
정해지지 않은 상태였다. 이번 세션에서 kbo-scraper Python 크롤링 스크립트와 kbo-chatbot RAG용
데이터셋(`ai/dataset`)이 갖춰지면서, Naver 뉴스 검색 API(`/recap`용으로 이미 채택된 소스)를
`/summary`에도 함께 쓸지 논의하고 확정했다.

## 결정

우리는 `/summary`의 각 필드를 다음 소스로 채우기로 한다. **정형 필드(수치·순위·전적)는 절대
뉴스로 채우지 않는다** — 뉴스는 구조화된 정형 데이터로 커버 안 되는 정성적 정보(부상자, 스토리
라인)에만 쓴다.

| 필드 | 소스 |
|---|---|
| `team_a/b.recent_form` | kbo-scraper DB (경기 결과 집계) |
| `team_a/b.rank` | 팀 순위 크롤링 (`Record/TeamRank/TeamRank.aspx`, 아직 미구현) |
| `team_a/b.key_absence` | Naver 뉴스 검색 API (스니펫만 근거, 원문 스크래핑 안 함) — 못 찾으면 `null` |
| `head_to_head` | kbo-scraper DB (시즌 전체 맞대결 집계) |
| `notable_facts` | `ai/dataset`(선수·팀 통산 기록) + Naver 뉴스 API 조합, LLM이 1~2문장씩 생성 |
| (선택) `probable_starter` | Naver 릴레이 API의 `awayStarter`/`homeStarter` (kbo-web-prototype이 이미 사용 중인 소스, 뉴스 아님) |

## 근거

- `recent_form`/`rank`/`head_to_head`는 이미 확정 가능한 정형 데이터가 있는데 뉴스 텍스트로
  대체하면 오히려 신뢰도가 떨어진다.
- `key_absence`는 KBO 공식 사이트에 부상자 명단 페이지가 없어 정형 데이터 소스가 아예 없다 —
  뉴스가 유일하게 현실적인 소스다.
- `/recap`에 이미 설계된 "Naver 뉴스 스니펫만 근거로 사용 + 생성 후 검증" 패턴을 그대로
  재사용하므로 새로운 리스크를 추가하는 게 아니라 검증된 방식을 확장하는 것이다.

## 기각한 대안

| 대안 | 기각 이유 |
|---|---|
| 뉴스로 `recent_form`/`rank`까지 채우기 | 정형 데이터가 이미 있는데 텍스트 파싱으로 대체하면 정확도만 떨어짐 |
| `key_absence`를 목데이터로 계속 유지 | 실제 서비스에는 못 씀. 뉴스가 커버리지는 들쭉날쭉해도 목데이터보다 낫다 |

## 결과

- `key_absence`는 경기에 따라 뉴스가 없으면 `null`로 정직하게 비게 된다 — 이건 결함이 아니라
  설계된 동작이다(지어내지 않는다는 원칙 우선).
- `key_absence`/`notable_facts` 생성 시 `/recap`과 동일한 "생성 후 검증"(생성된 고유명사·사실이
  실제 기사 스니펫에 있는지 재확인) 절차가 필요하다 — 아직 구현 안 됨, 별도 작업.
- 다음 실제 구현 순서: ① 팀 순위 크롤링 스크립트, ② Naver 뉴스 API 연동, ③ `ai/server`가
  kbo-scraper API를 실제로 호출하도록 연동(현재 미완성), ④ `/summary` 서비스 로직 조립.
