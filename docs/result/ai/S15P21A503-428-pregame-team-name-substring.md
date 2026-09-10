# S15P21A503-428 — /api/pregame 팀 이름 매칭을 포함 검사로 변경 (결과)

- **티켓**: [S15P21A503-428](https://ssafy.atlassian.net/browse/S15P21A503-428) — `[AI] /api/pregame 팀 이름 매칭을 완전일치에서 포함 검사로 변경`
- **브랜치**: `fix/S15P21A503-428-pregame-team-name-substring`
- **계획 문서**: [plan/ai/S15P21A503-428-pregame-team-name-substring.md](../../plan/ai/S15P21A503-428-pregame-team-name-substring.md)
- **결과**: `_normalize_team_name`을 완전일치 딕셔너리 조회에서 포함 검사로 바꿔,
  `"두산 베어스 승"`처럼 팀 이름 뒤에 다른 말이 붙은 실제 BE 데이터도 인식하게 했다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/routers/pregame.py
  ├─ _ALIAS_TO_SHORT      삭제
  ├─ _ALIASES_BY_LENGTH   신설 - (별칭, 축약명) 튜플을 별칭 길이 내림차순으로 정렬한 리스트
  └─ _normalize_team_name 수정 - 딕셔너리 완전일치 조회 → 순서대로 in 검사
```

## 왜 이렇게 했는가

S15P21A503-422는 `be/prisma/schema.prisma`의 `BettingOption.label` 주석 예시
(`'["두산 베어스","LG 트윈스"]'`)를 근거로 "label이 팀 정식명과 정확히 같다"고
가정했다. 실제 FE 코드(`AdminEventCreate.tsx`의 `updateTeam()`)를 확인해보니, 관리자가
팀명을 입력하면 서버에 저장되는 값은 `"{팀명} 승"`(예: "두산 베어스 승")로 자동
변환된 문구였다 — 완전일치로는 못 찾는다.

정확히 일치 대신 **포함 검사**로 바꿔서, label 안에 팀 이름이 어떤 형태로 섞여
있든(뒤에 "승"이 붙든, 관리자가 자유롭게 고쳐 쓰든) 찾아낼 수 있게 했다. 짧은
별칭이 긴 별칭 안에서 먼저 걸려 오매칭하는 걸 막기 위해 별칭을 **길이 내림차순**으로
정렬해 검사한다.

**BE/FE는 건드리지 않았다** — `label` 생성 로직과 스키마는 그대로 두고, AI 쪽에서만
유연하게 해석하도록 했다. `BettingOption.label`이 블록체인 해시에 포함되는 값이라
스키마를 바꾸는 쪽은 위험도가 훨씬 크다고 판단했다(계획서 참고).

## 코드

```python
_ALIASES_BY_LENGTH = sorted(
    (
        (alias, short)
        for short, info in _TEAM_INFO.items()
        for alias in (short, info["fullName"], info["kboCode"])
    ),
    key=lambda pair: len(pair[0]),
    reverse=True,
)


def _normalize_team_name(name: str) -> str:
    for alias, short in _ALIASES_BY_LENGTH:
        if alias in name:
            return short
    return name
```

## 검증 결과

- `test_pregame_router.py`에 실제 label 형태("두산 베어스 승", "LG 승", "OB 승")와
  비매칭 케이스("무승부") 5개를 `test_normalize_team_name`에 추가.
- `"두산 베어스 승"`/`"LG 트윈스 승"`으로 실제 엔드포인트를 호출하는
  `test_pregame_endpoint_accepts_betting_option_label`을 새로 추가.
- `uv run pytest tests/test_pregame_router.py -q` — **21 passed** (S15P21A503-422의
  기존 완전일치 테스트 포함 전부 회귀 없음 — 포함 검사가 완전일치의 상위 호환이라
  예상대로).
- `uv run pytest -q`(전체 스위트) — **54 passed, 1 failed**. 실패 1건은
  `test_summary_router.py::test_summary_endpoint_returns_expected_schema`로, 실제 LLM
  호출 결과 문구가 매번 달라지는 기존 플레이키 테스트다(S15P21A503-403/422 결과
  문서에서도 동일하게 확인된 건, 이번 변경과 무관).

## 아직 안 끝난 것 / 남은 위험

- 이벤트 옵션이 3개 이상(예: 무승부 포함)인 경우 "이 이벤트가 2팀 매치업인지" 판단하는
  로직은 여전히 없다 — 이번 티켓은 "문자열에서 팀 이름 찾기"만 다뤘고, BE 연동 코드
  작성 시 다룰 문제로 남겨둔다.
- 팀 이름이 10개 밖으로 늘어나거나(리그 확장 등) 팀명이 바뀌면 `_TEAM_INFO`를 수동
  갱신해야 한다 — `ai/kbo-scraper/boxscore_service.py`의 `TEAM_INFO`와 중복 정의된
  상태 그대로 유지(S15P21A503-422에서 이미 감수하기로 한 트레이드오프).
