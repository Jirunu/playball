# kbo-scraper Dockerfile에 pregame_preview_service.py 누락되어 /pregame-preview 500 에러 (결과)

- **티켓**: Jira 접속 장애로 생성 보류 중(추후 연결되면 만들어서 이 문서 링크 갱신 예정)
- **브랜치**: `bugfix/S15P21A503-XXX-scraper-dockerfile-missing-pregame-preview`
- **결과**: `ai/kbo-scraper/Dockerfile`의 `COPY` 목록에 `pregame_preview_service.py`를 추가했다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-scraper/Dockerfile
  └─ COPY schedule_server.py boxscore_service.py kbo_teamrank.py ./
       → COPY schedule_server.py boxscore_service.py kbo_teamrank.py pregame_preview_service.py ./
```

## 그다음 코드 — 왜 이렇게 했는가

dev 서버에서 kbo-scraper 이미지를 최신 코드로 재배포한 뒤에도 `/pregame-preview`
호출이 500으로 실패하는 것을 실측으로 확인했다. 컨테이너 로그의 트레이스백:

```
File "/app/schedule_server.py", line 215, in get_pregame_preview
    from pregame_preview_service import scrape_pregame_preview
ModuleNotFoundError: No module named 'pregame_preview_service'
```

`schedule_server.py`(라우트 정의 파일)는 `Dockerfile`의 `COPY` 목록에 있어서
이미지에 포함되고, 그래서 `/pregame-preview` 라우트 자체는 등록된다
(`/openapi.json`에도 나타남). 하지만 그 라우트 함수 내부에서 지연 import하는
`pregame_preview_service.py`(S15P21A503-595에서 신규 추가된 파일)는 `COPY`
목록에서 빠져 있어서, 실제로 함수가 호출되는 시점에만 `ModuleNotFoundError`로
터진다 — 라우트 목록 조회로는 안 잡히고 실제 호출을 해봐야 드러나는 종류의
누락이었다.

`pregame_preview_service.py`가 참조하는 다른 로컬 모듈은 `boxscore_service`
하나뿐이고, 그건 이미 `COPY` 목록에 있어서 추가로 빠진 파일은 없음을 확인했다.

## 검증 결과

- 파일 존재·Dockerfile 반영 확인(정적 확인).
- `pregame_preview_service.py`의 import 체인을 확인해 다른 누락 파일이 없음을
  확인(`boxscore_service`만 참조, 이미 COPY됨).
- **실제 Docker 빌드로는 검증하지 못했다** — 로컬에 Docker Desktop이 떠 있지
  않아 이미지를 새로 빌드해볼 수 없었다. 이 수정이 실제로 문제를 해결하는지는
  인프라 담당자가 이미지를 다시 빌드·배포한 뒤 `/pregame-preview` 실호출로
  재확인이 필요하다.

## 아직 안 끝난 것 / 남은 위험

- **로컬 Docker 빌드 검증 못 함** — 위 참고.
- **Jira 티켓이 아직 없다** — Atlassian 연결 장애("이 IP 주소에서 연결할
  권한이 없다")로 생성 보류 중. 연결 복구되면 티켓 생성 + 이 문서·커밋 메시지에
  역참조 필요.
- 이 수정을 반영한 이미지를 dev(및 prod, 같은 파이프라인이면)에 다시
  재배포해야 실제로 고쳐진다 — 이것도 인프라 담당자 요청 필요.
