# ai/ — AI 파트

블록체인 기반 KBO 예측 플랫폼의 AI 파트. 설계 원칙·기능 스펙·절대 원칙(승패 예측 금지 등)은
[`CLAUDE.md`](./CLAUDE.md)에 정리돼 있고, 이 문서는 폴더 구성과 지금 뭘 해야 하는지에 대한
안내다. 왜 이렇게 결정했는지에 대한 기록은 [`decisions/`](./decisions/)(ADR)를 참고.

## 폴더 구성

| 폴더 | 역할 | 언어 | 담당 |
|---|---|---|---|
| [`server/`](./server/) | AI 기능 본체 (`/summary`, `/qna`, `/recap`, RAG) | Python (FastAPI) | 직접 개발 |
| [`kbo-scraper/`](./kbo-scraper/) | 경기 일정/결과 데이터 소스 (REST API) | Kotlin (Spring Boot) | 포크, HTTP로만 소비 |
| [`kbo-info/`](./kbo-info/) | KBO 공식 사이트 선수 기록 스크래퍼 | Python (Selenium) | 직접 개발 |
| [`decisions/`](./decisions/) | AI 파트 ADR 로그 | - | - |

`kbo-scraper`는 Kotlin이라 직접 작성·수정하지 않는다 — `server/`(Python)에서 REST API로
호출해서 쓰는 대상일 뿐이다. `kbo-info`는 Python이라 직접 다룰 수 있음.

## `server/` (진행 중인 실제 작업)

실행/테스트 방법은 [`server/README.md`](./server/README.md) 참고. 아래는 기능별 진행 상황.

| 기능 | 상태 |
|---|---|
| `/health` | 완료 |
| `/summary` | 라우터·모델·가드레일 필터 완료, **서비스 로직은 스텁**(LLM 미연동, 입력을 그대로 복사) |
| `/qna` | 라우터·모델·가드레일(유도성 질문 회피) 완료, 사실 기반 답변 생성은 LLM 미연동으로 스텁 |
| `/recap` | 미착수 |
| RAG | 미착수 |

### 로드맵 (CLAUDE.md 우선순위)

1. **`/summary` 완성** — `services/summary_service.py`의 스텁을 실제 LLM 호출로 교체.
   `notable_facts` 생성, 가드레일 필터 통과(이미 연결됨), JSON 스키마 검증 실패 시 재생성
2. **`/qna`** — 질문 분석 → 필요한 사실만 근거로 답변 → 가드레일 필터.
   유도성 질문("누가 이길 것 같아?")은 고정 회피 응답
3. **kbo-scraper 실데이터 연동** — `config.py`의 `kbo_scraper_base_url`을 실제로 쓰는
   HTTP 클라이언트 작성
4. **`/recap`** — Naver 뉴스 검색 API + kbo-scraper 확정 스코어 근거로 생성,
   생성 후 고유명사/숫자 검증, 실패 시 폴백 템플릿
5. **RAG** — `choosunsick/KBO_data`(GitHub CSV) 임베딩 → 벡터 검색 → `/qna` 프롬프트에 주입

## 필요한 정보 / 아직 안 정해진 것

- **LLM API 키** — `server/.env`의 `LLM_API_KEY`, 아직 비어있음. 어떤 LLM을 쓸지 결정 필요
- **전적/순위/부상자 데이터 소스** — kbo-scraper 범위 밖. 확정 전까지 목데이터로 진행 중
  (`/summary` 입력의 `rank`, `key_absence` 등)
- **선발 라인업** — 확보 불가 확정, MVP에서 완전히 제외
- **`choosunsick/KBO_data`(RAG용) 라이선스** — 명시된 라이선스 없음, 상업 서비스 전 원저작자
  확인 필요 (리스크로 기록만 해둔 상태, 지금 단계는 그대로 진행)
- **API 응답 스키마** — 프론트/백엔드 팀원과 초반에 확정 필요 (병렬 개발용)

## 하지 않는 것

- 승패/확률 예측, 추천 표현 생성 — 시스템 프롬프트 + 응답 후 정규식 필터로 이중 차단
- GPU 자체 서빙 — LLM/임베딩 전부 API 호출로만 처리
- 실시간 라인업 — 데이터 확보 불가
- kbo-scraper/kbo-info 크롤링 우회·User-Agent 위장 등 — `decisions/0001` 참고
