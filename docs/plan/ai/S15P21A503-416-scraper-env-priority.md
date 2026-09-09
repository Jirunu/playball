# S15P21A503-416 — kbo-scraper 로컬 환경변수 우선순위 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-416](https://ssafy.atlassian.net/browse/S15P21A503-416) |
| 제목 | [AI] kbo-scraper 환경변수 병합 순서로 로컬 .env가 셸 값에 밀리는 문제 수정 |
| 브랜치 | `fix/S15P21A503-416-scraper-env-priority` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (S15P21A503-403/404와 동일하게 독립 Task) |
| 완료 기준 | 로컬 실행 시 `ai/.env` 값이 셸에 남아있는 환경변수보다 우선 적용되고, 컨테이너 배포 시 동작(Docker가 주입한 값 사용)은 그대로 유지된다. |

## 왜 이 작업이 필요한가

S15P21A503-398(kbo-scraper 컨테이너 통신 통로 구성)에서 컨테이너 배포를 지원하려고
`ai/kbo-scraper/boxscore_service.py`의 `_ENV` 병합 순서를
`{**dotenv_values(".env"), **os.environ}`로 바꿨다. `os.environ`이 뒤에 오므로 항상
이긴다.

이 변경 자체는 컨테이너 관점에서는 맞다 — 컨테이너에는 `.env` 파일이 아예 없고(아래
"현재 상태" 참고) Docker가 주입한 환경변수만 있으니, 그게 곧 유일한 값이다.

문제는 **같은 병합 로직이 로컬 실행에도 그대로 적용된다는 것**이다. 로컬 셸에
`GMS_API_KEY`, `GMS_MODEL` 같은 이름의 환경변수가 (과거 작업 중 export 등으로) 남아있으면,
`ai/.env` 파일을 아무리 고쳐도 그 값이 무시되고 셸 값이 조용히 이긴다 — 에러 없이
동작이 달라져서 원인 파악이 어렵다. 인프라 파트가 S15P21A503-398 cross-part-findings
문서(②)에 AI 파트 확인 사항으로 남긴 항목이다.

## 현재 상태

- `ai/kbo-scraper/boxscore_service.py:40`: `_ENV = {**dotenv_values(...), **os.environ}`
- `ai/kbo-scraper/.dockerignore`에 `.env`/`.env.*`가 명시적으로 제외되어 있고,
  `Dockerfile`도 `.env`를 `COPY`하지 않는다 — 컨테이너 이미지 안에는 `.env` 파일이
  존재하지 않음을 확인했다.
- `_ENV`를 쓰는 곳은 `generate_recap()`(GMS_API_KEY/GMS_BASE_URL/GMS_MODEL 조회) 한
  곳뿐이고, `kbo-scraper` 폴더 전체에서 환경변수를 읽는 코드는 이 한 줄이 유일하다
  (`schedule_server.py`는 환경변수를 읽지 않음).

## 무엇을 할 것인가

- `ai/kbo-scraper/boxscore_service.py`: `_ENV` 병합 순서를
  `{**os.environ, **dotenv_values(...)}`로 뒤집는다.
  - 로컬: `.env`에 값이 있으면 `.env`가 우선(셸 값을 덮어씀) — 의도한 동작으로 복원.
  - 컨테이너: `.env` 파일이 없으므로 `dotenv_values(...)`는 항상 `{}` — 결과는
    이전과 동일하게 `os.environ` 그대로. 컨테이너 동작에 영향 없음.

## 검증

1. 코드 리뷰로 병합 순서 변경 확인 → 컨테이너에 `.env`가 없다는 전제(`.dockerignore`,
   `Dockerfile` `COPY` 목록)를 재확인해 컨테이너 동작 불변임을 논리적으로 확인.
2. `kbo-scraper`에는 기존 테스트 인프라(pytest)가 없어 새로 추가하지 않는다(기존
   -404 티켓과 동일 판단). 로컬에서 `.env`와 셸 환경변수를 각각 다르게 설정해
   `_ENV["GMS_MODEL"]`이 `.env` 값을 따르는지 수동 확인.

## 하지 않을 것

- `boxscore_service.py`의 박스스코어 수집·복기 생성 로직은 건드리지 않는다.
- `schedule_server.py`, Dockerfile, compose 설정은 이번 티켓 범위 밖이다.
- 컨테이너 배포용 환경변수 주입 방식(Docker `env_file`/`environment:`) 자체는
  바꾸지 않는다 — 병합 순서만 조정한다.

## 열린 질문

없음 — 병합 순서를 뒤집는 것만으로 로컬/컨테이너 두 시나리오 모두 의도대로
동작함을 `.dockerignore` 확인으로 이미 검증했다.
