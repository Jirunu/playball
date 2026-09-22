# ai/ — AI 파트

블록체인 기반 KBO 예측 플랫폼의 AI 파트. 설계 원칙·기능 스펙·절대 원칙(승패 예측 금지 등)은
[`CLAUDE.md`](./CLAUDE.md)에 정리돼 있고, 이 문서는 폴더 구성과 실행 방법 안내다. 왜 이렇게
결정했는지에 대한 기록은 [`decisions/`](./decisions/)(ADR)를 참고.

## 폴더 구성

| 폴더 | 역할 | 언어 |
|---|---|---|
| [`server/`](./server/) | AI 기능 본체 (`/summary`, `/qna`, `/pregame`) | Python (FastAPI) |
| [`kbo-scraper/`](./kbo-scraper/) | koreanbaseball.com 크롤링 + 일정/박스스코어/복기 API | Python (Selenium/Playwright + FastAPI) |
| [`kbo-chatbot/`](./kbo-chatbot/) | 과거 시즌 데이터 RAG 챗봇 (로컬 임베딩 + pgvector) | Python (FastAPI) |
| [`kbo-web-prototype/`](./kbo-web-prototype/) | 실시간 스코어보드 웹 프로토타입 — 네이버 스포츠 API로 실제 라이브 일정·중계를 가져옴 (AI 기능 아님, 목업은 라이브 경기 없을 때 데모용 폴백일 뿐). FE/BE 이식 가이드는 [`INTEGRATION.md`](./kbo-web-prototype/INTEGRATION.md) 참고 | TypeScript (Next.js) |
| [`dataset/`](./dataset/) | 크롤링 결과 JSON (2000~2026 시즌 통산 기록 + 2026 시즌 데이터) | - |
| [`decisions/`](./decisions/) | AI 파트 ADR 로그 | - |

`kbo-scraper`는 원래 Kotlin/Spring Boot 포크였으나 Python으로 새로 포팅하고 Kotlin 앱은
삭제했다 — 이제 `ai/` 폴더 전체가 Python이라 직접 작성·수정 대상이다.

4개 서비스(`kbo-chatbot` :8010, `kbo-scraper`의 `schedule_server.py` :8020,
`kbo-web-prototype` :3000, `server` :8000)를 하나의 화면에서 볼 수 있는 iframe 탭 셸이
`kbo-chatbot/static/dashboard.html`에 있다 (개발용).

> `kbo-info`는 제거됨 — 실사용 데이터 소스가 아니었던 구 Java 포크.

## 실행 방법

각 폴더의 `README.md`(`server/`, `kbo-scraper/`, `kbo-chatbot/`)에 상세 실행법이 있다.
로컬에서 전체 기능을 켜려면 아래 순서로 각각 띄운다 (전부 `ai/.env` 하나를 공유):

1. `kbo-scraper`: `python schedule_server.py` (포트 8020) — 일정/박스스코어/복기용
2. `kbo-chatbot`: `python server.py` (포트 8010) — RAG 챗봇 + `/api/retrieve`
3. `server`: `uv run uvicorn kbo_ai_server.main:app --port 8000` — `/summary`, `/qna`, `/pregame`
4. (선택) `kbo-web-prototype`: `npm run dev` (포트 3000) — 실시간 중계 목데이터 화면

## 데이터 파이프라인 (`kbo-scraper` + `dataset/`)

koreanbaseball.com "기록·순위" 탭을 크롤링해 `dataset/`에 JSON으로 저장한다. 2026시즌
진행분(타자/투수/수비/주루/팀기록/팀순위·팀간승패표/선수순위 TOP5·주간·월간)은 경기가 끝날
때마다 매일 다시 크롤링해서 최신화하고, 2000~2025 통산 기록과 역대 기록(`kbo_history.json`,
1982~현재 역대 최고기록/구단성적/연도별 부문 1위)은 이미 끝난 과거 데이터라 한 번만
크롤링하면 된다. 예상 달성 기록·기록 정정 현황·관중 현황 탭은 챗봇에 도움이 안 된다고
판단해 스코프에서 뺐다.

## 상태

| 기능 | 상태 |
|---|---|
| `/health` | 완료 |
| `/summary` | 완료 (구조화 JSON 출력, GMS LLM 연동) |
| `/qna` | 완료 (RAG top-3 → 웹검색 폴백 → 보류 응답, 세션 내 대화 맥락 기억, 가드레일) |
| `/pregame` | 완료 (팀 순위·최근 5경기·팀간 상대전적 + 뉴스 기반 LLM 요약·부상자 추출·특이사항, 팀별 좌우 분리) |
| `/recap`(kbo-scraper) | 완료 — 단, 박스스코어 확정 사실만 근거로 씀. CLAUDE.md가 설계한 Naver 뉴스 스니펫 결합은 미구현 |
| kbo-chatbot RAG | 완료 (35,000여 개 청크, 로컬 KURE-v1 임베딩, 저장소는 LanceDB에서 pgvector로 전환 — `ADR-0004`) |
| 경기 일정/결과/박스스코어 | 완료 (`schedule_server.py`) |
| 실시간 중계 | **이식 완료** — BE 가 네이버 스포츠에서 직접 받아 정규화하고(`be/src/clients/kbo/`, `GET /api/v1/betting-events/{id}/relay`) FE 가 3초 폴링으로 그린다(`fe/src/features/game-info/`). `kbo-web-prototype` 의 프로토타입이 원본이고 절차는 [`kbo-web-prototype/INTEGRATION.md`](./kbo-web-prototype/INTEGRATION.md) 에 남아 있다. **AI 서버는 이 경로에 관여하지 않는다** |

## 필요한 정보 / 아직 안 정해진 것

- **LLM 모델 선택** — GMS(SSAFY 내부 OpenAI 호환 게이트웨이) 경유. `gpt-4o-mini`로 확정
  (`gpt-5-nano` 등 reasoning 계열은 응답이 15초 이상 걸려 챗봇 용도에 부적합했음). `ai/.env`의
  `GMS_MODEL`/`GMS_CHAT_MODEL` 두 변수가 같은 값을 가리키는데 하위 프로젝트마다 변수명이
  달라서 생긴 중복 — 나중에 하나로 통일할 여지 있음
- **선발 라인업** — 확보 불가 확정, MVP에서 완전히 제외
- **RAG 데이터 라이선스** — 외부 오픈데이터(`choosunsick/KBO_data`) 대신 직접 크롤링으로
  대체해 이 리스크 자체가 해소됨
- **API 응답 스키마** — 프론트/백엔드 팀원과 공유 필요. FastAPI가 `/docs`, `/openapi.json`을
  자동 생성하므로 별도 문서 없이 그걸 공유하면 됨
- **EC2/GPU 배포** — GPU 서버에 매일 특정 시간 크롤링+임베딩 daemon이 이미 돌고 있음(담당자
  확인, 이 저장소 밖에서 진행). GPU→EC2 pgvector 연결은 VPC/VPN이 없고 GPU 공인 IP도
  고정 불가(발급받는 서버)라 **SSH 로컬 포트포워딩(`ssh -L`)**으로 확정(`S15P21A503-297`).
  다만 **그 daemon이 실제로 pgvector(전환 후 저장소)에 쓰는지, 아니면 아직 이전 LanceDB
  로컬 파일에 쓰는지는 코드 레벨로 미확인** — GPU 서버 쪽 배포 코드가 pgvector 전환
  (`ADR-0004`) 이후 버전으로 최신화됐는지 별도 확인 필요. EC2 Postgres
  (`infra/docker-compose.yml`, `postgres:16-alpine`)에는 아직 pgvector 확장이 없음

## 하지 않는 것

- 승패/확률 예측, 추천 표현 생성 — 시스템 프롬프트 + 응답 후 정규식 필터로 이중 차단
- GPU 자체 서빙 — LLM 호출은 API로만 처리 (단, 임베딩은 예외적으로 로컬 GPU 사용,
  `decisions/0002` 참고)
- 실시간 라인업 — 데이터 확보 불가
- koreanbaseball.com 크롤링 우회·User-Agent 위장·과도한 요청 등 — 상업적 이용 금지 조건과
  서버 부하를 고려해 하지 않음
