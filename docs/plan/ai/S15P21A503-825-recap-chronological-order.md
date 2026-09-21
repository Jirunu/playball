# S15P21A503-825 — 사후 복기(/recap) 문단이 이닝 순서와 다르게 서술되는 문제 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-825](https://ssafy.atlassian.net/browse/S15P21A503-825) |
| 제목 | [AI] 사후 복기(/recap) 문단이 이닝 순서와 다르게 서술되는 문제 수정 |
| 브랜치 | `bugfix/S15P21A503-825-recap-chronological-order` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task, S15P21A503-577/576과 동일한 성격) |
| 완료 기준 | 여러 카테고리(결승타·홈런·2루타 등) 이벤트가 섞인 실제 경기로 `/recap`을 호출했을 때, 생성된 문단의 이닝 언급 순서가 실제 경기 진행 순서(초→말, 낮은 회차→높은 회차)와 일치한다. |

## 왜 이 작업이 필요한가

실제 실행 결과(KIA vs NC, KIA 8:6 승)에서 다음 문단이 나왔다:

> "…KIA는 8회초에 박정우가 만루 상황에서 우익수 방향으로 3루타를 기록하며…
> NC 역시 6회말에 박건우가 20호 홈런을 날려… KIA는 더불어 5회초 한준수의
> 2루타와 8회초 나성범의 2루타도 빛났습니다…"

이닝 언급 순서가 8회초 → 6회말 → 5회초 → 8회초로, 실제 경기 흐름(5회초 →
6회말 → 8회초)과 맞지 않는다.

원인: `generate_recap()`(`ai/kbo-scraper/boxscore_service.py:258-` )이 LLM에
보내는 `user_content`를 이벤트 **종류별**(`gameWinningHit`/`homeRuns`/`triples`/
`doubles`/`errors`/`doublePlays`, 268-281행)로 나눠서 보낸다. 각 리스트 안의
이벤트 자체는 `halfInning` 필드(예: `"8회초"`)로 정확한 시점 정보를 갖고 있지만,
**리스트 간의 순서**(결승타 리스트를 먼저 보고 그다음 홈런 리스트를 보는 순서)는
경기 진행 순서와 무관하다. `_SYSTEM_PROMPT`(74-92행)도 "문어체로 자연스럽게
재구성하라"고만 할 뿐 "이닝 순서대로 서술하라"는 지시가 없다 — 그래서 LLM이
"가장 극적인 사건(결승타)부터" 같은 자기 나름의 서사 우선순위로 문장을 짜고,
그 결과가 입력 데이터의 카테고리 순서(결승타 → 홈런 → 3루타 → 2루타 …)를
그대로 따라간다.

즉 각 이벤트의 `halfInning` 값 자체는 정확하다(버그 아님) — **입력 구조와
프롬프트가 시간순 서술을 강제하지 않는 것**이 근본 원인이다.

## 현재 상태

- `_split_events()`(`boxscore_service.py:149-184`): 각 이벤트에 `team`/
  `halfInning`(`"N회초"`/`"N회말"`/`"N회"`(팀 미상)/`None`(이닝 특정 불가))/
  `text`를 채운다. 이 값 자체는 정확함 — 손대지 않는다.
- `generate_recap()`(`258-` ): `_known_team_events()`(S15P21A503-577)로 팀
  미상 이벤트만 걸러낸 뒤, 6개 카테고리 키를 가진 JSON을 그대로 LLM에 전달.
  카테고리 간 순서 정렬이 없다.
- `_SYSTEM_PROMPT`: 입력이 "카테고리별 이벤트 리스트"라고만 설명하고,
  서술 순서에 대한 지시가 없다.
- `ai/kbo-scraper`에는 테스트 하니스가 없다(S15P21A503-577에서 이미 확인됨,
  `requirements.txt`에 `pytest` 자체가 없음) — 실제 호출로 검증한다.

## 무엇을 할 것인가

1. `boxscore_service.py`에 카테고리 라벨 매핑과 정렬 헬퍼를 추가한다:

   ```python
   _EVENT_CATEGORY_LABELS = {
       "gameWinningHit": "결승타",
       "homeRuns": "홈런",
       "triples": "3루타",
       "doubles": "2루타",
       "errors": "실책",
       "doublePlays": "병살타",
   }

   def _half_inning_sort_key(event: dict) -> tuple[int, int]:
       """halfInning("8회초"/"6회말")을 (이닝, 초=0/말=1) 정렬키로 바꾼다.
       이닝을 특정할 수 없는 이벤트(None)는 맨 뒤로 보낸다 - 시간 정보가
       없는 것을 억지로 앞뒤 어딘가에 끼워 넣지 않는다."""
       half_inning = event.get("halfInning")
       match = re.match(r"(\d+)회(초|말)", half_inning) if half_inning else None
       if not match:
           return (999, 0)
       return (int(match.group(1)), 0 if match.group(2) == "초" else 1)

   def _chronological_events(box_score: dict) -> list[dict]:
       """카테고리별로 나뉜 이벤트를 팀 미상 제외 후 이닝 순서로 병합한다 -
       LLM이 이벤트 순서를 스스로 재구성하지 않고 실제 경기 흐름대로만
       서술하도록 강제한다(S15P21A503-825)."""
       merged = [
           {**event, "category": label}
           for key, label in _EVENT_CATEGORY_LABELS.items()
           for event in _known_team_events(box_score[key])
       ]
       return sorted(merged, key=_half_inning_sort_key)
   ```

   `team` 미상 이벤트는 이미 `_known_team_events()`로 걸러진 뒤이므로, 이
   시점에서 `halfInning`은 항상 `"N회초"`/`"N회말"`/`None` 중 하나다(팀 미상일
   때만 나오는 `"N회"` 형태는 이미 제외됨) — 정렬키 함수가 그 전제를 반영한다.

2. `generate_recap()`의 `user_content`를 카테고리별 6개 키 대신 병합·정렬된
   `events` 리스트 하나로 바꾼다:

   ```python
   user_content = json.dumps(
       {
           "awayTeam": box_score["awayTeam"],
           "homeTeam": box_score["homeTeam"],
           "awayScore": box_score["awayScore"],
           "homeScore": box_score["homeScore"],
           "stadium": box_score["stadium"],
           "events": _chronological_events(box_score),
       },
       ensure_ascii=False,
   )
   ```

3. `_SYSTEM_PROMPT`을 새 입력 구조에 맞게 고친다:
   - 76-78행의 "gameWinningHit/homeRuns/… 각각 이벤트 리스트" 설명을 "`events`는
     이미 실제 경기 진행 순서(이닝 초→말)로 정렬된 단일 리스트이고, 각 이벤트는
     `{"team", "halfInning", "category"(결승타/홈런/3루타/2루타/실책/병살타),
     "text"}` 형태"로 바꾼다.
   - "반드시 지킬 규칙"에 새 항목을 추가한다: "events는 이미 시간순으로
     정렬되어 있습니다. 특정 이벤트(결승타 등)를 강조하고 싶어도 순서를
     재배열하지 말고 주어진 순서 그대로 서술하세요."
   - 기존 규칙 2(team 구분 서술), 3(승패예측 금지) 등은 번호만 밀리고 내용은
     그대로 둔다.

4. **`/boxscore` 원본 응답(`_build_box_score()`의 반환값, 카테고리별 6개 키
   구조)은 그대로 둔다** — S15P21A503-577 때와 같은 이유로, 이 변경은 `/recap`
   생성용 페이로드를 만들 때만 적용한다. 다른 잠재적 소비자(FE 등, 현재는 없음
   — 확인됨)를 위해 원본 구조의 완전성을 유지한다.

## 검증

1. 실측 재현: 사용자가 보고한 KIA vs NC 경기(또는 카테고리가 3개 이상 섞인
   유사 표본)로 `generate_recap()`을 다시 호출해, 생성된 문단에서 언급되는
   이닝 순서가 실제 경기 진행 순서(오름차순, 초→말)와 일치하는지 확인한다.
2. 정렬 헬퍼 자체를 `python -c`로 합성 데이터(예: 8회초/6회말/5회초/8회초
   이벤트 4개)에 돌려 `_chronological_events()`가 5회초 → 6회말 → 8회초 순으로
   정렬하는지 코드 레벨로 먼저 확인한다 — LLM 호출 전에 정렬 자체의 정확성을
   싸게 검증한다.
3. 회귀 확인: S15P21A503-577(팀 미상 이벤트 제외)·S15P21A503-576(말투 통일)
   표본으로 다시 호출해 기존 동작이 깨지지 않았는지 확인한다.
4. `ai/kbo-scraper`는 테스트 하니스가 없어(기존 확인됨) pytest를 새로 들이지
   않고 위 1·2·3을 실제 호출/스크립트로 검증한다.

## 하지 않을 것

- `_split_events()`의 이닝 파싱 로직 자체(정규식, 로스터 매칭)는 건드리지
  않는다 — `halfInning` 값은 이미 정확하다.
- `/boxscore` 응답 스키마(카테고리별 6개 키 구조)를 바꾸지 않는다(위 4번).
- LLM이 시간순 지시를 매번 지키는지 사후 검증·재생성하는 로직은 추가하지
  않는다 — S15P21A503-576의 말투 검증과 달리, 이번엔 입력 데이터 자체를
  이미 정렬된 형태로 주기 때문에 LLM이 순서를 "창작"할 여지 자체가 줄어든다
  (사후 검증이 필요할 만큼 신뢰도가 낮은 지시가 아니라고 판단). 이후 실제
  운영에서 순서 이탈이 반복 관측되면 별도 티켓으로 재검토한다.
- pytest 등 새 테스트 프레임워크를 `ai/kbo-scraper`에 들이지 않는다(위
  검증 4번).

## 열린 질문

없음.
