# S15P21A503-416 — kbo-scraper 로컬 환경변수 우선순위 수정 (결과)

- **티켓**: [S15P21A503-416](https://ssafy.atlassian.net/browse/S15P21A503-416) — `[AI] kbo-scraper 환경변수 병합 순서로 로컬 .env가 셸 값에 밀리는 문제 수정`
- **브랜치**: `fix/S15P21A503-416-scraper-env-priority`
- **계획 문서**: [plan/ai/S15P21A503-416-scraper-env-priority.md](../../plan/ai/S15P21A503-416-scraper-env-priority.md)
- **결과**: `ai/kbo-scraper/boxscore_service.py`의 `_ENV` 병합 순서를 뒤집어, 로컬에서
  `ai/.env` 값이 셸 환경변수보다 우선하도록 고쳤다. 코드 변경 1줄, 1개 파일.

## §0 배경

S15P21A503-398(kbo-scraper 컨테이너 통신 통로 구성)에서 컨테이너 배포 지원을 위해
`_ENV = {**dotenv_values(".env"), **os.environ}`로 바뀌면서, `os.environ`이 항상 이겨
로컬 셸에 남아있는 환경변수가 `.env` 파일 값을 조용히 덮어쓰는 부작용이 생겼다.
인프라 파트가 S15P21A503-398 cross-part-findings 문서에 AI 파트 확인 사항(②)으로
남긴 항목이다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-scraper/boxscore_service.py
  └─ _ENV (모듈 전역)   ... 병합 순서만 반전
```

다른 파일은 건드리지 않았다.

## 코드

```python
# 변경 전
_ENV = {**dotenv_values(Path(__file__).resolve().parent.parent / ".env"), **os.environ}

# 변경 후
_ENV = {**os.environ, **dotenv_values(Path(__file__).resolve().parent.parent / ".env")}
```

**왜 컨테이너 동작에 영향이 없는지**: `ai/kbo-scraper/.dockerignore`가 `.env`/`.env.*`를
명시적으로 제외하고, `Dockerfile`도 `.env`를 `COPY`하지 않는다 — 컨테이너 이미지 안에는
`.env` 파일 자체가 없다. 따라서 컨테이너에서는 `dotenv_values(...)`가 항상 `{}`를
반환하고, 병합 순서를 뒤집어도 결과는 이전과 동일하게 `os.environ` 그대로다. 순서
반전은 로컬(=.env 파일이 실제로 존재하는 환경)에서만 의미를 갖는다.

## 검증 결과

- `kbo-scraper`에는 기존 pytest 인프라가 없어(기존 -404 티켓과 동일 판단) 새로
  추가하지 않았다.
- 이 로컬 환경에 `kbo-scraper`용 가상환경이 구성돼 있지 않아(`python-dotenv` 미설치)
  실제 `dotenv_values()` 호출까지는 재현하지 못했다. 다만 `dotenv_values()`는 결국
  `{키: 값}` dict를 반환할 뿐이므로, 병합 순서의 정확성은 파이썬 dict 스프레드 문법
  자체로 대체 검증했다:

```python
GMS_MODEL="shell-value" python -c "
import os
fake_dotenv = {'GMS_MODEL': 'dotenv-value'}
merged = {**os.environ, **fake_dotenv}
assert merged['GMS_MODEL'] == 'dotenv-value'
"
# 통과 — 셸 값이 있어도 .env(대체) 값이 최종적으로 우선함을 확인
```

- `.dockerignore`/`Dockerfile`을 직접 읽어 `.env`가 이미지에 안 들어간다는 전제를
  재확인했다(컨테이너 동작 불변의 근거).

## 아직 안 끝난 것 / 남은 위험

- **실제 `python-dotenv`를 통한 end-to-end 재검증 미완료** — 이 로컬에 `kbo-scraper`
  가상환경이 없어 `dotenv_values()` 실호출까지는 확인하지 못했다. 로직상 위험은
  낮지만(dict 병합은 라이브러리 구현과 무관한 언어 차원의 동작), 다음에 이 폴더에서
  `uv`/가상환경 작업을 할 때 `boxscore_service.py`를 한 번 임포트해 재확인하면 좋다.
- 컨테이너(EC2) 재배포 후 재확인은 하지 않았다 — 이번 변경은 컨테이너 동작에
  영향이 없다는 것이 핵심 논리라(§0 "왜 컨테이너 동작에 영향이 없는지" 참고),
  급하지 않다고 판단했다.
