# S15P21A503-522 — `/api/pregame` null 응답 수용 계획

## 1. 티켓

- 링크: [S15P21A503-522](https://ssafy.atlassian.net/browse/S15P21A503-522)
- 제목: **[BE] /api/pregame의 null 응답 수용**
- 브랜치: `bugfix/S15P21A503-522-pregame-null-response` ← `develop` (`9041d66`)
- 담당: 조은진 · 레이블 `BE` · 우선순위 High · 스토리 포인트 **2** · 수정 버전 미지정(형제 티켓 -504 · -488 과 동일)
- 상위 에픽: [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) — [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.

**티켓 원문**

> S15P21A503-518 로 AI 가 `recent_form_a/b` · `head_to_head_a/b` 를 값이 없을 때 `null` 로 주기
> 시작했다. 그런데 BE 의 응답 스키마(`be/src/clients/ai/adapters/http-ai.adapter.ts`)는 아직
> `z.string()` 이라 `null` 이 오면 「응답 형식 불일치」로 전체 응답을 버린다 — 값 하나가 비었다고
> 순위·뉴스요약까지 통째로 못 받고, -504 수집 잡이 그 경기를 저장하지 못한 채 계속 재시도한다.
> 지금 develop 에서 이미 그렇다.
>
> 같이 맞출 것: `FallbackAiAdapter` 의 고정 문자열 `NO_DATA = '정보 없음'`, `docs/ai_api_contract.md`
> 의 "값이 없을 때 `null` 이 아니라 문자열이 온다" 서술.
>
> ⚠️ `news_summary_a/b` 는 이번 범위가 아니다 — -518 에서 명시적으로 제외됐고 여전히
> `"관련 뉴스 없음"` 문자열이 온다.
>
> **완료 기준: `recent_form` · `head_to_head` 가 `null` 인 응답을 받아도 나머지 필드가 정상
> 저장된다. `PregameTeamBrief` 에서 값 유무를 `null` 로 구분할 수 있다. 계약 문서가 실제 응답과
> 일치한다.**

**이슈 링크**

| 티켓 | 관계 | 상태 |
|---|---|---|
| [-518](https://ssafy.atlassian.net/browse/S15P21A503-518) AI 가 `null` 로 반환 | relates | **머지됨** (`1d81fa1` → `9041d66`) |
| [-504](https://ssafy.atlassian.net/browse/S15P21A503-504) 사전 정보 수집 잡 | relates | **머지됨** — 이 잡이 지금 깨져 있다 |
| [-492](https://ssafy.atlassian.net/browse/S15P21A503-492) 이벤트 상세에 AI 정보 노출 | (미연결) | 해야 할 일 — 이 티켓이 정한 모양을 그대로 쓴다 |

---

## 2. 왜 이 작업이 필요한가

### 지금 develop 에서 무슨 일이 일어나는가

```
AI  GET /api/pregame   →   { "recent_form_a": null, "team_a": {...}, "news_summary_a": "..." }
                                      ↓
BE  pregameResponseSchema.safeParse()  →  ❌ 실패 (recent_form_a 가 z.string() 이다)
                                      ↓
    throw AiError("AI 사전 정보 응답 형식 불일치")
                                      ↓
    PregameCollectWorker.collectOne()  →  'failed'  ·  ai_contents 에 아무것도 안 남는다
```

**값 하나가 비었을 뿐인데 응답 전체가 버려진다.** 순위·선발투수·뉴스 요약은 멀쩡히 왔는데도
저장되지 않고, 다음 실행이 다시 후보로 집어서 같은 실패를 반복한다. 스크래퍼에 그 팀의 최근
경기 기록이 없는 동안에는 **그 경기의 사전 정보가 영영 안 채워진다.**

이건 -518 이 잘못한 게 아니다. BE 가 요청해서 바뀐 것이고 ([-518 결과 문서](../../result/ai/S15P21A503-518-pregame-null-fallback.md)),
받는 쪽이 아직 안 맞췄을 뿐이다. 계약의 양쪽 중 한쪽만 배포된 상태다.

### 왜 `null` 이 문자열보다 나은가 (이 변경의 원래 목적)

`"정보 없음"` 은 **값처럼 생긴 값 없음**이다. 받는 쪽에서 이걸 걸러내려면 문자열 비교를 해야
하고, 그 문자열은 AI 쪽이 문구를 한 글자만 바꿔도 조용히 깨진다. `null` 이면 타입 시스템이
"이 값은 없을 수 있다"를 강제하므로, 재시도·대체 표시 같은 분기를 안전하게 붙일 수 있다.

`news_summary` 는 -518 에서 의도적으로 제외됐다 — LLM 이 실패하면 **뉴스 기사 제목이 그대로**
오는 필드라, 값 없음이 `null` 하나로 표현되지 않는다. 그건 별도 판단이 필요해서 이번에 건드리지
않는다.

---

## 3. 현재 상태

### 있는 것

| 파일 | 지금 모양 |
|---|---|
| [`be/src/clients/ai/ai.port.ts`](../../../be/src/clients/ai/ai.port.ts) | `PregameTeamBrief.recentForm: string` · `headToHead: string` |
| [`be/src/clients/ai/adapters/http-ai.adapter.ts:37`](../../../be/src/clients/ai/adapters/http-ai.adapter.ts) | `recent_form_a: z.string()` — `null` 을 거부 |
| [`be/src/clients/ai/adapters/fallback-ai.adapter.ts`](../../../be/src/clients/ai/adapters/fallback-ai.adapter.ts) | `NO_DATA = '정보 없음'` 을 세 필드에 그대로 |
| [`docs/ai_api_contract.md`](../../../docs/ai_api_contract.md) §2-1 · §4-1 | "값이 없을 때 `null` 이 아니라 **문자열**이 온다" |

### AI 쪽 실제 응답 (`develop` 기준)

| 필드 | 값이 없을 때 |
|---|---|
| `recent_form_a/b` | `null` |
| `head_to_head_a/b` | `null` |
| `news_summary_a/b` | `"관련 뉴스 없음"` — **문자열 그대로** |
| `team_*.rank` 등 | `null` (원래부터) |

키 자체는 항상 온다. pydantic 이 `None` 도 키와 함께 직렬화한다.

### 없는 것

- FE 에는 사전 정보를 그리는 코드가 아직 없다 (`fe/` 에 `recentForm` 참조 0건). -323 이 미착수라
  **지금 모양을 정해도 FE 파일을 고칠 일이 없다.**
- -492 도 미착수라 이 값이 FE 로 나가는 경로가 아직 안 만들어졌다.

---

## 4. 무엇을 할 것인가

### 4-1. `ai.port.ts` — 도메인 타입

```ts
/** 최근 5경기 전적 ("최근 5경기 3승 2패"). 스크래퍼에 기록이 없으면 null */
recentForm: string | null;
/** 상대 팀과의 맞대결 전적 ("4승 0무 2패"). 맞대결 기록이 없으면 null */
headToHead: string | null;
```

`newsSummary: string` 은 그대로 둔다.

### 4-2. `http-ai.adapter.ts` — 스키마와 매핑

```ts
recent_form_a: z.string().nullable(),
head_to_head_a: z.string().nullable(),   // a/b 네 줄
```

**`.nullish()` 가 아니라 `.nullable()` 을 쓴다.** `teamRankSchema` 가 `.nullish()` 인 건 pydantic
기본값이 `None` 이라 키가 빠질 수도 있다고 보고 눕힌 것이고, 이 네 필드는 **키가 빠지면 그건
계약 위반이 맞다.** 기존 테스트(`news_summary_b` 키를 지우면 throw)가 지키려는 성질을 여기서도
유지한다. `toTeamBrief` 의 인자 타입도 `string | null` 로 따라간다.

### 4-3. `fallback-ai.adapter.ts` — 실제 AI 와 모양 맞추기

`recentForm` · `headToHead` 를 `null` 로, `newsSummary` 는 문자열 유지. 상수 주석이 "AI 의 폴백
문구와 같은 값"이라고 설명하고 있는데 이제 사실이 아니므로 같이 고친다.

> **구현 중 변경 (2026-09-11).** `NO_DATA = '정보 없음'` 을 그대로 두려 했으나, 이 상수가 이제
> `newsSummary` 한 칸에만 쓰이는데 **AI 가 그 칸에 주는 문구는 `"관련 뉴스 없음"` 이다.** 상수가
> 설명하는 "AI 와 같은 값"을 지키려면 값도 같아야 해서 `NO_NEWS = '관련 뉴스 없음'` 으로 바꿨다.

**이 어댑터가 값 없음의 대표 모양이다** — `AI_ADAPTER=fallback` 인 로컬에서 -492 를 붙여 볼 때
`null` 분기를 실제로 밟게 된다. 여기서 문자열을 주면 로컬에서만 안 밟히는 분기가 생긴다.

### 4-4. 테스트

| 파일 | 무엇 |
|---|---|
| `http-ai.adapter.spec.ts` | `recent_form_a` · `head_to_head_b` 가 `null` 인 응답이 **통과**하고 `null` 로 매핑되는 케이스 추가 |
| `http-ai.adapter.spec.ts` | `recent_form_a` **키를 지우면** 여전히 throw 하는 케이스 추가 (`.nullable()` 선택의 근거를 고정) |
| `fallback-ai.adapter.spec.ts` | 기대값 `'정보 없음'` → `null` 로 수정 (`newsSummary` 는 문자열 유지) |

### 4-5. `docs/ai_api_contract.md`

| 위치 | 고칠 것 |
|---|---|
| §2-1 필드 표 | `.recentForm` · `.headToHead` 타입을 `string \| null` 로 |
| §2-1 "⚠️ 값이 없을 때 `null` 이 아니라 문자열이 온다" | 제목과 표를 현실에 맞게. `newsSummary` 만 문자열로 남는다는 것과 **LLM 실패 시 기사 제목이 온다는 함정은 그대로 유지** |
| §4-1 대응표 | `recent_form_a/b` · `head_to_head_a/b` 의 `"정보 없음"` 폴백 표기 → `null` |

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. `null` 응답이 통과하고 `null` 로 매핑된다 | `pnpm --filter be test http-ai.adapter` — 새 케이스 통과 |
| 2. 키 누락은 여전히 거부된다 | 같은 스펙의 키 삭제 케이스가 `AiError` 를 던진다 |
| 3. 폴백 어댑터가 실제 AI 와 같은 모양이다 | `fallback-ai.adapter.spec.ts` 통과 |
| 4. 타입이 호출부까지 전파된다 | `pnpm typecheck` — `PregameCollectWorker` 등에서 컴파일 오류 없음 |
| 5. 린트 | `pnpm lint` (MR 직전 한 번) |
| 6. 문서가 실제 응답과 일치한다 | `docs/ai_api_contract.md` 를 `ai/server/.../models/pregame.py` 와 대조 |

---

## 6. 하지 않을 것

- **재시도 로직을 만들지 않는다.** `null` 을 받을 수 있게 하는 것까지가 이 티켓이다. "최근 전적이
  `null` 이면 다음 주기에 다시 부른다" 같은 정책은 -504 의 동작 변경이라 별도 티켓이 맞다 —
  지금 워커는 **저장에 성공하면 다시 안 부른다**(`aiContents: { none: ... }` 로 후보를 거른다).
- **`news_summary` 를 건드리지 않는다.** -518 범위 밖이고 AI 쪽 변경이 먼저다.
- **FE 로 나가는 DTO 를 만들지 않는다.** 그건 -492 다. 이 티켓은 포트까지만 정하고 계약 문서에
  모양을 적어 둔다.
- **이미 저장된 `ai_contents` 행을 마이그레이션하지 않는다** (아래 위험 참고).
- AI 파트 파일을 건드리지 않는다.

---

## 7. 열린 질문

**① FE 계약도 `null` 을 그대로 내보내는가?**

-492 가 `ai_contents` 에 저장된 JSON 을 그대로 FE 로 흘릴 텐데, 그때 `recentForm: null` 을 그대로
줄지 BE 에서 `"정보 없음"` 으로 되돌릴지가 갈린다.

- **A안 (권장) — `null` 을 그대로 FE 까지.** 문구를 화면이 정하는 게 맞다(같은 값에 "정보 없음"과
  "-" 중 무엇을 쓸지는 디자인 문제다). FE 가 미착수라 지금 정해도 고칠 파일이 없다.
- B안 — BE 어댑터에서 문자열로 눕힌다. FE 계약이 안 바뀌지만, `null` 로 바꾼 목적이 BE 안쪽에서만
  살고 화면에는 다시 문자열이 뜬다.

**A안으로 계약 문서에 적겠다.** 다르게 가야 하면 알려달라 — §2-1 표만 바꾸면 된다.

**② 이미 저장된 행에 `"정보 없음"` 문자열이 남아 있을 수 있다.**

`ai_contents.content` 는 JSON 문자열이라 -504 가 이미 채운 행에는 옛 모양이 그대로 있다. 경기당
한 번만 만들어지므로 **덮어쓰지 않는 한 계속 남는다.** -492 가 읽을 때 두 모양이 섞인다.

지금 판단: **마이그레이션하지 않는다.** 옛 행은 지난 경기 것이라 화면에서 다시 열릴 일이 거의 없고,
섞인 상태를 처리하는 코드를 -492 에 넣는 것이 더 비싸다. 다만 **-492 착수 전에 개발 DB 에 실제로
그런 행이 있는지는 확인이 필요하다** — 있으면 지우는 쪽이 간단하다. 이 티켓에서는 확인만 남긴다.
