# S15P21A503-522 — `/api/pregame` null 응답 수용 결과

## 1. 티켓

- 링크: [S15P21A503-522](https://ssafy.atlassian.net/browse/S15P21A503-522)
- 제목: **[BE] /api/pregame의 null 응답 수용**
- 브랜치: `bugfix/S15P21A503-522-pregame-null-response` ← `develop` (`9041d66`)
- 계획서: [`docs/plan/backend/S15P21A503-522-pregame-null-response.md`](../../plan/backend/S15P21A503-522-pregame-null-response.md)
- 담당: 조은진 · 레이블 `BE` · 우선순위 High · 스토리 포인트 **2**

**한 줄 결과** — AI 가 `null` 로 주기 시작한 전적 두 칸을 BE 가 `null` 그대로 받아 들인다. 그전에는
그 `null` 하나 때문에 **사전 정보 응답 전체가 버려지고 있었다.**

---

## 0. 개념 정리

이 문서에 계속 나오는 것들이다.

| 말 | 뜻 |
|---|---|
| **사전 정보** | 경기 시작 전 화면에 붙는 순위·최근 전적·맞대결 전적·뉴스 요약 묶음. AI 서버의 `GET /api/pregame` 이 만든다 |
| **포트 / 어댑터** | `AiPort` 가 BE 안쪽이 보는 계약이고, `HttpAiAdapter`(진짜 AI 서버) · `FallbackAiAdapter`(AI 없이 로컬 기동용)가 그 구현이다. **snake_case → camelCase, `team_a/b` → `away/home` 변환이 전부 어댑터 안에서 끝난다** |
| **수집 잡 (-504)** | 매일 정오에 그날 경기의 사전 정보를 받아 `ai_contents` 에 한 번 저장하는 워커. **경기당 한 번만** 만든다 |
| **`z.string()` vs `.nullable()` vs `.nullish()`** | zod 스키마. 차례로 "문자열만" · "문자열 또는 `null`" · "문자열 또는 `null` 또는 **키 없음**" |

---

## 2. 구조 — 무엇이 어디서 바뀌었는가

### 고친 것

```
be/src/clients/ai/
├── ai.port.ts                          ← recentForm · headToHead 를 string | null 로
└── adapters/
    ├── http-ai.adapter.ts              ← zod 스키마 .nullable() · 매핑 함수 인자 타입
    ├── http-ai.adapter.spec.ts         ← null 수용 케이스 + 키 누락 거부 케이스
    ├── fallback-ai.adapter.ts          ← 전적 두 칸 null · 뉴스 문구를 AI 와 같은 값으로
    └── fallback-ai.adapter.spec.ts     ← 기대값 수정

docs/ai_api_contract.md                 ← §2-1 필드 표 · "값이 없을 때" 절 · §4-1 대응표
```

### 값이 없을 때의 모양 — 전후

| 필드 | 전 | 후 |
|---|---|---|
| `recentForm` | `"정보 없음"` | **`null`** |
| `headToHead` | `"정보 없음"` | **`null`** |
| `newsSummary` | `"관련 뉴스 없음"` | 그대로 (문자열) |

`newsSummary` 만 남은 것은 실수가 아니다. **그 칸은 LLM 생성이 실패하면 요약 대신 뉴스 기사 제목이
그대로 온다** — 값 없음이 `null` 하나로 표현되지 않는 필드라 AI 쪽(-518)이 범위에서 뺐다.

### 무엇이 고쳐졌는가

```
              [전]                                    [후]
AI  recent_form_a: null                  AI  recent_form_a: null
         ↓                                        ↓
zod  z.string()  → ❌ 실패               zod  z.string().nullable() → ✅
         ↓                                        ↓
throw AiError("형식 불일치")              recentForm: null 로 매핑
         ↓                                        ↓
수집 잡 'failed'                          순위·뉴스요약과 함께 정상 저장
ai_contents 에 아무것도 안 남음
```

**한 칸이 비었다고 응답 전체를 버리던 것**이 이 티켓이 고친 전부다.

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `ai.port.ts` — BE 안쪽이 보는 계약

`recentForm` · `headToHead` 를 `string | null` 로 바꿨다. 이 한 줄이 이 티켓의 목적이다 —
**타입 시스템이 "이 값은 없을 수 있다"를 강제**하므로, 값 유무에 따라 분기하는 코드를 문자열
비교 없이 안전하게 붙일 수 있다. 문자열로 두면 AI 가 문구를 한 글자만 바꿔도 그 분기가 조용히
깨진다.

`newsSummary` 에는 왜 이 칸만 `null` 이 아닌지를 주석으로 남겼다. 다음에 보는 사람이 "빠뜨린 것"
으로 읽고 통일하려 들지 않게 하기 위함이다.

### 3-2. `http-ai.adapter.ts` — `.nullable()` 이지 `.nullish()` 가 아니다

```ts
recent_form_a: z.string().nullable(),
```

같은 파일의 `teamRankSchema` 는 `.nullish()` 를 쓰는데 여기는 `.nullable()` 이다. **값이 없는
것(`null`)과 계약이 어긋난 것(키 누락)은 다른 사건**이기 때문이다.

- `null` — AI 가 "이 팀 기록이 없다"고 정상적으로 알려준 것. 받아서 저장해야 한다
- 키 누락 — 응답 모양이 바뀌었거나 엉뚱한 걸 받은 것. 저장하면 `undefined` 가 섞인 JSON 이
  `ai_contents` 에 남고, **경기당 한 번만 만들어지므로 그 상태가 그대로 굳는다**

이 어댑터가 zod 검증을 하는 이유 자체가 후자를 막는 것이라, 후자까지 통과시키는 `.nullish()` 를
쓰면 검증의 의미가 옅어진다.

### 3-3. `fallback-ai.adapter.ts` — 로컬에서도 `null` 분기를 밟게 한다

`.env` 기본값이 `AI_ADAPTER=fallback` 이라 **로컬 개발에서는 이 어댑터가 실제 AI 를 대신한다.**
여기서 전적 칸에 문자열을 주면 로컬에서는 `null` 분기가 한 번도 안 밟히고, 그 분기를 붙이는
-492 를 로컬에서 확인할 수 없다. 그래서 전적 두 칸을 `null` 로 맞췄다.

상수도 함께 바꿨다 — 계획서에서는 `NO_DATA = '정보 없음'` 을 그대로 두려 했는데, 이 상수가 이제
`newsSummary` 한 칸에만 쓰이고 **AI 가 그 칸에 주는 문구는 `"관련 뉴스 없음"`** 이다. 상수 주석이
"AI 와 같은 값"이라고 선언하고 있으므로 값도 같아야 해서 `NO_NEWS = '관련 뉴스 없음'` 으로 고쳤다.
(계획서 §4-3 에 이 변경을 적어 두었다.)

### 3-4. 테스트

| 스펙 | 케이스 | 무엇을 지키는가 |
|---|---|---|
| `http-ai.adapter.spec.ts` | `전적 칸이 null 이어도 나머지를 버리지 않는다` | `recent_form_a` · `head_to_head_b` 만 `null` 인 응답에서 `rank` · `newsSummary` · 반대쪽 `recentForm` 이 멀쩡히 온다. **이 티켓이 고친 그 증상 자체** |
| `http-ai.adapter.spec.ts` | `it.each(['news_summary_b', 'recent_form_a'])` 키 누락 | 키가 빠지면 여전히 `AiError`. `.nullable()` 선택을 테스트로 고정했다 — 나중에 누가 `.nullish()` 로 바꾸면 여기서 걸린다 |
| `fallback-ai.adapter.spec.ts` | 기대값 수정 | 폴백이 실제 AI 와 같은 모양인지 |

기존 케이스(a/b ↔ 원정/홈 변환, 오류 → `AiError`)는 건드리지 않았다.

### 3-5. `docs/ai_api_contract.md`

FE 가 보는 계약 문서다. 세 군데를 고쳤다.

- §2-1 필드 표 — `.recentForm` · `.headToHead` 타입을 `string | null` 로
- §2-1 "⚠️ 값이 없을 때 `null` 이 아니라 **문자열**이 온다" → **"`newsSummary` 만 문자열이다"**.
  "AI 파트에 바꿔달라고 요청했다(낮은 우선순위)"는 문단은 실제로 바뀌었으므로 지웠고, **LLM 실패 시
  기사 제목이 온다는 함정은 남겼다** — 그건 아직 사실이다
- §4-1 AI→FE 대응표 — `"정보 없음"` 폴백 표기 제거

**BE 가 `null` 을 문자열로 되돌리지 않고 그대로 FE 까지 흘린다**고 못박았다. "정보 없음"이라고 쓸지
"-"로 둘지는 화면이 정할 문구지 계약이 정할 것이 아니다. FE 에 사전 정보를 그리는 코드가 아직
없어서(-323 미착수) 지금 정해도 고칠 FE 파일이 없다.

---

## 4. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest src/clients/ai src/modules/kbo-games/pregame-collect.worker.spec.ts` | **4 suites / 23 tests 통과** |
| `pnpm typecheck` | 통과 (be · fe · contracts · shared 전부) |
| `pnpm lint` | 통과 |

타입 변경이 호출부로 새는지 확인하려고 수집 잡 스펙도 같이 돌렸다 — 워커는 받은 것을
`JSON.stringify` 만 하므로 영향이 없다.

---

## 5. 아직 안 끝난 것 · 남은 위험

### ⚠️ 이미 저장된 `ai_contents` 행에는 옛 모양이 남아 있다

`content` 가 JSON 문자열이라 -504 가 이미 채운 행에는 `"recentForm": "정보 없음"` 이 그대로 있다.
경기당 한 번만 만들어지므로 **덮이지 않고 계속 남는다.** -492 가 읽을 때 두 모양이 섞인다.

**마이그레이션하지 않기로 했다.** 옛 행은 지난 경기 것이라 다시 열릴 일이 적고, 섞인 상태를
처리하는 코드를 -492 에 넣는 것이 더 비싸다. **-492 착수 전에 개발 DB 에 실제로 그런 행이 있는지
확인이 필요하고, 있으면 지우는 쪽이 간단하다.** 이 티켓에서는 확인하지 않았다(DB 를 보지 않았다).

### 재시도 정책은 이 티켓이 아니다

`null` 을 받을 수 있게 하는 것까지가 범위였다. "최근 전적이 `null` 이면 다음 주기에 다시 부른다"
같은 정책은 -504 의 동작 변경이라 별도 티켓이 맞다. 지금 워커는 **저장에 성공하면 그 경기를 다시
후보로 집지 않는다**(`aiContents: { none: ... }`) — 즉 `null` 인 채로 저장되면 그 경기는 그대로
굳는다. 재시도를 원하면 그 조건부터 바꿔야 한다.

### 실제 AI 서버와의 통합 확인은 못 했다

AI 서버를 띄워 `null` 이 실린 진짜 응답을 받아 보지는 않았다. 단위 테스트의 모킹된 응답으로만
확인했다 — 모양은 `ai/server/.../models/pregame.py` 의 `str | None` 과 대조했다.

### `news_summary` 는 여전히 문자열이다

값이 없으면 `"관련 뉴스 없음"`, LLM 이 실패하면 **뉴스 기사 제목**이 온다. 받는 쪽에서 둘을 구분할
방법이 없다는 문제는 그대로 남아 있다. AI 쪽 변경이 먼저라 이번에 건드리지 않았다.
