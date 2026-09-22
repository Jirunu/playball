# S15P21A503-898 · 베팅 상세에서 이미 참여한 경기임을 화면 맨 위에서 알린다

| | |
|---|---|
| 티켓 | [S15P21A503-898](https://ssafy.atlassian.net/browse/S15P21A503-898) · 작업 · `FE` · Medium · SP 1 |
| 브랜치 | `feature/S15P21A503-898-already-placed-notice-top` (`develop` @ `79214232`) |
| 계획서 | [`docs/plan/frontend/S15P21A503-898-already-placed-notice-top.md`](../../plan/frontend/S15P21A503-898-already-placed-notice-top.md) |
| 담당 | 임지영 |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |

**한 줄 결과** — 이미 참여한 경기의 상세에서 안내 상자를 배당 카드 **위**로 옮겨, 스크롤하기 전에
읽히게 했다. 파일 하나에서 JSX 순서만 바뀌었다 (16줄 추가 · 2줄 삭제, 대부분이 주석).

---

## 0. 이 문서를 읽기 위한 용어

| 용어 | 뜻 |
|---|---|
| **베팅 상세** | `/events/:id`. 한 경기의 배당·선택지를 보고 그 자리에서 베팅까지 하는 화면 |
| **`alreadyPlaced`** | *이 경기에 내가 이미 걸었다*는 판정. `useBetSubmission` 훅이 준다 |
| **`OptionsCard`** | 상태 뱃지 · 전체 풀 · 참여 인원 · 배당 패널이 든 큰 카드. 화면 한 판을 다 쓴다 |
| **AI 정보 길잡이** | `경기 정보 보기 ↓` / `실시간 중계 보기 ↓` 한 줄짜리 안내 카드 (`AiInfoLink`) |
| **마감 분기** | `resolveBetGate` 가 `BLOCKED` 을 줄 때의 화면 (마감·정산·취소) |

## 1. 구조 — 무엇이 어디서 바뀌었나

바뀐 파일은 하나다.

```text
fe/src/features/betting-events/components/PublicEventDetail.tsx
└─ InlineBetForm
   └─ if (alreadyPlaced) { … }        ← 이 early return 의 JSX 순서만
```

새 컴포넌트도, 새 상태도, 새 조회도 없다. `AiInfoLinkSlot` 과 `OptionsCard` 의 `showAiLink`
prop 은 마감 분기가 쓰려고 이미 만들어 둔 것을 그대로 불렀다.

### 화면 순서 — 전 / 후

```text
[전]                              [후]
경기 제목 · 마감/시작 시각         경기 제목 · 마감/시작 시각
  OptionsCard (화면 한 판)          "이미 참여한 경기예요" 안내   ← 여기서 바로 읽힌다
  AI 정보 길잡이                    AI 정보 길잡이
  "이미 참여한 경기예요" 안내        OptionsCard (showAiLink={false})
  AI 정보 패널들                    AI 정보 패널들
```

### 두 분기가 이제 같은 순서다

| 분기 | 조건 | 순서 |
|---|---|---|
| 마감 (`BettingSection`) | `gate.kind === 'BLOCKED'` | 안내 → 길잡이 → `OptionsCard showAiLink={false}` |
| 참여 (`InlineBetForm`) | `alreadyPlaced` | 안내 → 길잡이 → `OptionsCard showAiLink={false}` |

둘 다 *"지금 이 경기에 걸 수 없다"* 는 같은 종류의 사실인데, 전에는 한쪽만 제목 밑에서 읽혔다.
[-742](https://ssafy.atlassian.net/browse/S15P21A503-742) 가 마감 쪽을 올리면서 **모양(`border-navy bg-n-50`)은 맞췄지만 자리는 안 맞춘**
상태였고, 이 티켓이 그 어긋남을 없앴다.

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 안내를 맨 앞으로, `mt-4` 를 떼고

```diff
   if (alreadyPlaced) {
     return (
       <>
-        <OptionsCard event={event} fetchedAt={fetchedAt} />
-        <div className="mt-4 rounded-md border border-navy bg-n-50 p-4" role="status">
+        <div className="rounded-md border border-navy bg-n-50 p-4" role="status">
           <p className="break-words text-body-sm font-medium">
             이미 참여한 경기예요. 한 경기에 한 번만 걸 수 있어요.
           </p>
           <Link className={`${MY_BETS_LINK} mt-2 inline-block`} to={ROUTE_PATHS.myBets}>
             내 참가 내역 보기
           </Link>
         </div>
+        <AiInfoLinkSlot event={event} />
+        <div className="mt-4">
+          <OptionsCard event={event} fetchedAt={fetchedAt} showAiLink={false} />
+        </div>
       </>
     )
   }
```

- **`mt-4` 가 안내에서 카드로 옮겨 갔다.** 안내가 맨 앞이 되면 바깥 컨테이너(`<div className="mt-6">`)
  가 이미 위 여백을 갖고 있어 자기 여백이 필요 없다. 뒤따르는 카드가 대신 받는다 — 마감 분기와
  같은 값이다.
- **문구 · 클래스 · `role="status"` · 참가 내역 링크는 한 글자도 안 바꿨다.** 서버가 409 로 답할 때
  쓰는 `BET_ALREADY_PLACED` 문구와 짝을 맞춰 둔 것이라([-417](https://ssafy.atlassian.net/browse/S15P21A503-417)),
  여기서 바꾸면 *진입해서 알게 된 경우*와 *눌러서 알게 된 경우*가 다른 말을 한다.

### 2-2. `showAiLink={false}` 가 이 변경의 유일한 함정

`OptionsCard` 는 기본값 `showAiLink = true` 로 길잡이를 자기 아래에 그린다. 길잡이를 위로
끌어올리면서 이걸 끄지 않으면 **같은 길잡이가 화면에 두 번** 나온다. 완료 기준에 따로 적어 둔
이유이고, 검증 2단계가 이것만 본다.

### 2-3. 판정은 손대지 않았다

`alreadyPlaced`(= `existingBetStatus !== null && !== 'REJECTED'`)는 `useBetSubmission` 안에 그대로
있고, 진입 시 `findMyBetStatus` 가 채우는 경로도 그대로다. 이 티켓은 **이미 옳게 판정된 사실을
어디에 그릴지**만 바꿨다.

## 3. 검증 결과

목업 어댑터(`fe/.env` 전부 `mock`), dev 서버 5173, 계정 `yebin`. 시드에서 **57번 경기에 `QUEUED`
베팅이 하나** 있어 `alreadyPlaced` 가 참이 된다.

| 확인 | 결과 |
|---|---|
| `/events/57` (이미 참여 · `OPEN`) | 제목 바로 아래에 안내가 뜬다. **스크롤 0 에서 보인다** ✅ |
| 같은 화면 순서 | 안내 → `경기 정보 보기 ↓` → 배당 카드. 길잡이는 **하나뿐** ✅ |
| `/events/58` (미참여 · `OPEN`) | 배당 카드 → 길잡이 → 베팅 폼. 변화 없음 ✅ |
| `/events/55` (마감) | `베팅이 마감된 경기예요.` → `실시간 중계 보기 ↓` → 배당 카드. 변화 없음 ✅ |
| 375px | 안내가 두 줄로 접히지 않고 그대로 읽힌다 ✅ |

```text
pnpm --filter fe lint        oxlint — 지적 없음
pnpm --filter fe typecheck   tsc -b — exit 0
npx prettier --check …       All matched files use Prettier code style!
```

각각 **MR 직전 한 번씩만** 돌렸다.

## 4. 아직 안 끝난 것 · 남은 위험

**완료 기준 4개는 전부 채웠다.** 아래는 이 티켓의 범위 밖으로 남긴 것들이다.

1. 🟡 **이미 걸었는데 경기가 마감되면 안내가 "마감" 하나만 뜬다.**
   `BettingSection` 이 `BLOCKED` 을 먼저 걸러 `AuthedBetting` 까지 내려가지 않아, 그 경로에서는
   참여 여부를 **아예 조회하지 않는다.** 이 티켓 전부터 그랬고 이번 변경으로 달라지지 않았다.
   정산 전에 "내가 걸었나" 를 상세에서 바로 보고 싶다는 요구가 생기면 별도 티켓이 맞다 —
   조회를 한 겹 더 태워야 해서 SP 가 다르다.
2. **안내가 "무엇에 얼마를 걸었는지" 를 말하지 않는다.** 진입 조회(`findMyBetStatus`)가 `BetStatus`
   하나만 주기 때문이다. 지금은 `내 참가 내역 보기` 링크가 그 화면으로 보낸다.
3. **검증은 목업 기준이다.** BE 를 붙인 상태에서는 확인하지 않았다. 다만 이 변경은 조회도 판정도
   건드리지 않고 JSX 순서만 바꿔서, 어댑터가 무엇이든 그리는 순서는 같다.
4. **자동 테스트는 없다.** FE 에 테스트 프레임워크가 없다는 저장소 합의를 따랐다 —
   확인은 위 수동 절차가 전부다.
