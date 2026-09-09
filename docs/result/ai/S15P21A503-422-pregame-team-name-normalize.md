# S15P21A503-422 — /api/pregame 팀 정식명 인식 (결과)

- **티켓**: [S15P21A503-422](https://ssafy.atlassian.net/browse/S15P21A503-422) — `[AI] /api/pregame이 팀 정식명(전체 이름)도 인식하도록 정규화 추가`
- **브랜치**: `fix/S15P21A503-422-pregame-team-name-normalize`
- **계획 문서**: [plan/ai/S15P21A503-422-pregame-team-name-normalize.md](../../plan/ai/S15P21A503-422-pregame-team-name-normalize.md)
- **결과**: `/api/pregame`이 축약명·정식 전체명·KBO 레거시 코드 세 형태 모두 인식하도록
  정규화 단계를 추가했다.

## 구조 — 무엇이 어디에 생겼는지

```
ai/server/src/kbo_ai_server/routers/pregame.py
  ├─ _TEAM_INFO           신설 - 축약명 -> {fullName, kboCode} 10개 팀
  ├─ _ALIAS_TO_SHORT      신설 - fullName/kboCode -> 축약명 역방향 조회
  ├─ _normalize_team_name 신설 - 어떤 형태든 축약명으로 정규화
  └─ get_pregame_brief()  team_a/team_b에 정규화 적용 (맨 앞 한 줄씩 추가, 이후 로직 불변)
```

## 왜 이렇게 했는가

BE 연동 준비 중 `be/prisma/schema.prisma`를 확인해보니 `BettingOption.label`이
정식 전체 팀명("두산 베어스") 형태로 저장된다(스키마 주석 예시). `/api/pregame`은
`kbo_2026_teamrank.json` 기준 축약명("두산")만 인식해서, BE가 `BettingOption.label`을
그대로 넘기면 404가 난다.

BE 쪽에 별도 변환 표를 두는 대안도 있었지만, 팀 데이터가 두 파트에 중복되면 팀
추가·개명 시 한쪽만 갱신되어 어긋날 위험이 있다. AI가 이미 `ai/kbo-scraper/
boxscore_service.py`의 `TEAM_INFO`로 팀 데이터(축약명/정식명/KBO 코드)를 갖고 있으므로,
그 데이터를 `/api/pregame` 쪽에도 그대로 정의해서 정규화하는 쪽으로 확정했다 — BE는
`BettingOption.label`을 가공 없이 그대로 넘기기만 하면 된다.

작업 도중 사용자가 KBO 레거시 코드("OB", "SS" 등)도 흔히 쓰인다고 지적해서, 정식명뿐
아니라 코드까지 인식하도록 범위를 넓혔다(계획서에도 반영).

**`kbo-scraper`의 `TEAM_INFO`를 공용 모듈로 추출하지 않고 중복 정의한 이유**: 두 서비스가
서로 다른 배포 컨테이너(`ai/server` vs `kbo-scraper`)라 지금 공유 모듈화하려면 별도
패키징 작업이 필요하다. 10개 팀 데이터는 자주 안 바뀌므로 이번 티켓 범위에서는 중복을
감수했다(계획서 "하지 않을 것"에 명시).

## 코드

```python
_TEAM_INFO = {
    "두산": {"fullName": "두산 베어스", "kboCode": "OB"},
    ... (10개 팀, kbo-scraper의 TEAM_INFO와 동일)
}
_ALIAS_TO_SHORT = {
    alias: short
    for short, info in _TEAM_INFO.items()
    for alias in (info["fullName"], info["kboCode"])
}


def _normalize_team_name(name: str) -> str:
    return _ALIAS_TO_SHORT.get(name, name)


@router.get("/api/pregame", response_model=PregameBriefResponse)
def get_pregame_brief(team_a: str, team_b: str) -> PregameBriefResponse:
    team_a = _normalize_team_name(team_a)
    team_b = _normalize_team_name(team_b)
    ...  # 이후 로직 전부 그대로
```

미상 팀명(정규화 대상이 아닌 문자열)은 그대로 반환되어, 기존 404 동작이 유지된다.

## 검증 결과

- `ai/server/tests/test_pregame_router.py`에 추가:
  - `test_normalize_team_name` — 축약명/정식명/KBO 코드/미상 팀명 6개 파라미터 케이스
  - `test_pregame_endpoint_accepts_full_name_and_kbo_code` — 정식 전체명("두산 베어스")으로
    호출해도 축약명과 동일한 200 응답이 나오는지 엔드투엔드 확인
- `uv run pytest tests/test_pregame_router.py -q` — **15 passed**
- `uv run pytest -q`(전체 스위트) — **48 passed, 1 failed**. 실패한 1건은
  `test_summary_router.py::test_summary_endpoint_returns_expected_schema`로, 실제 LLM
  호출 결과 문구가 매번 달라지는 기존 플레이키 테스트다(S15P21A503-403 결과 문서에서도
  동일하게 확인된 건, 이번 변경과 무관).

## 아직 안 끝난 것 / 남은 위험

- 이건 BE→AI 연동 전체 그림 중 "팀 이름 형식 불일치" 문제 하나만 해결한 것이다. 아직
  남은 것(이번 티켓 범위 밖):
  - "이 베팅 이벤트가 KBO 2팀 매치업인지" 판별 기준(예: `category` 값) 확정
  - 이벤트 생성 시 `/api/pregame` 호출 시점(동기/비동기) 결정
  - BE가 실제로 `/api/pregame`을 호출해 `ai_contents`(`type="PRE_INFO"`)에 저장하는 코드
- EC2 재배포 후 실제 BE 연동 코드가 붙기 전까지는 이 정규화가 실사용되는 곳이 없다 —
  당장 급한 검증은 아니라고 판단.
