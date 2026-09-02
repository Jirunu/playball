# [S15P21A503-178] 이벤트 생성 인덱서 핸들러와 메타 해시 검증 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-178](https://ssafy.atlassian.net/browse/S15P21A503-178) — `[BE] 이벤트 생성 인덱서 핸들러와 메타 해시 검증 구현` |
| **브랜치** | `feature/S15P21A503-178-event-created-handler` |
| **계획서** | [`docs/plan/backend/S15P21A503-178-event-created-handler.md`](../../plan/backend/S15P21A503-178-event-created-handler.md) (§9 가 이번 개정) |
| **담당** | 이예준 · SP 3 · 상위 에픽 `S15P21A503-5` |

**한 줄 결과** — `EventCreated` 로그와 대기소의 표시 메타를 결합해 `betting_events` ·
`betting_options` 를 만드는 **저장소의 첫 실제 프로젝션 핸들러**를 넣었다.
완료 기준 5개를 모두 충족했고, `category` 는 출처가 없어 상수로 두면서 **타입에 인계
장치를 걸었다**(§4-1).

---

## §0 개념 — 이 핸들러는 왜 필요한가

체인 로그 하나만으로는 화면에 보여줄 것이 없다. 로그는 숫자만 싣고, 사람이 읽는 메타는
관리자가 대기소(`pending_event_metadata`)에 따로 넣어 둔다.

```
EventCreated 로그   eventId · metadataHash · closesAt · optionCount · minBet · maxBet
대기소              title · description · labels · startsAt · createdBy
                    ↓  chainEventId 로 매칭
betting_events  +  betting_options
```

**두 출처를 붙이는 것이 이 핸들러다.** 그리고 붙이기 전에 **대기소의 메타가 바꿔치기되지
않았는지** 확인한다 — 온체인에 커밋된 `metadataHash` 와 대기소 메타로 재계산한 해시를
대조한다.

### 왜 이 티켓이 특별한가

`HANDLERS` 레지스트리가 지금까지 **비어 있었다.** 워킹 스켈레톤용 `DemoCommitted` 핸들러가
`-152` 에서 제거된 뒤 첫 핸들러가 없었다. 그래서 이 티켓이 정하는 모양을 나머지 8종이
따라간다.

---

## §1 구조 — 무엇이 생겼나

```text
be/src/indexer/handlers/event-created.ts              신규  핸들러 본체
be/src/indexer/handlers/event-created.spec.ts         신규  유닛 25건 (건너뛰는 경로)
be/src/indexer/handlers/index.ts                      수정  HANDLERS 등록 + resetProjections
be/test/event-created.integration-spec.ts             신규  통합 15건 (결합·replay)
be/test/indexer.integration-spec.ts                   수정  todo 2개 정리 (§3-4)
docs/plan/backend/S15P21A503-178-...md                수정  §9 결정 개정
```

`args.ts`(파서)는 **이미 머지돼 있다** — 이 티켓의 1차 구현이었다(계획서 §8-2).

### 두 테스트 파일을 나눈 기준

| | 유닛 (`src/.../event-created.spec.ts`) | 통합 (`test/event-created.integration-spec.ts`) |
|---|---|---|
| 무엇을 | **건너뛰는 경로** · 바꿔치기 검출 | 결합 결과 · replay 복구 |
| DB | 목 | 실 DB (`db-test`, 5443) |
| 건수 | 25 | 15 |

**"쓰지 않았다" 는 목이어야 증명된다.** 실 DB 로는 "행이 없다" 까지만 알 수 있고,
upsert 를 시도했다가 실패한 것과 구분되지 않는다. 반대로 **replay 복구는 실 DB 만
증명할 수 있다.**

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 던지지 않는다 — 이 파일에서 가장 중요한 성질

핸들러가 던지면 **인덱서 트랜잭션이 롤백되고 커서가 안 움직인다.** 그러면 같은 구간을
영영 통과하지 못하고 매 틱 실패만 반복한다. **이벤트 하나가 인덱서 전체를 세운다.**

그래서 이상 상황은 전부 `warn` 을 남기고 그 이벤트만 건너뛴다. 검사 순서에 뜻이 있다.

```
args 파싱 실패        → 로그 자체가 이상하다
대기 줄 없음          → 아직 안 왔거나 순서가 뒤바뀌었다 (일시적일 수 있다)
labels 가 JSON 아님   → 대기소를 쓴 쪽의 형식 위반
해시 불일치           → **표시 메타 바꿔치기**
개수 불일치           → 컨트랙트나 생성 API 쪽 버그
```

**해시를 개수보다 먼저 본다.** 해시가 `labels` 배열을 덮으므로, 해시가 맞는데 개수가
다르면 "대기소가 바뀐 것" 이 아니라 "컨트랙트의 `optionCount` 가 커밋된 라벨 수와 다른
것" 이다. 순서를 뒤집으면 이 구분이 로그에서 사라진다.

건너뛴 건은 **원장에 남아 있다.** 원인을 고친 뒤 replay 로 되살릴 수 있고, 실제로
테스트가 그 경로를 본다(`메타를 나중에 넣고 replay 하면 결합된다`).

### 2-2. 대기 줄을 지우지 않는다

원래 완료 기준에는 "결합 후 대기 줄을 삭제하며" 가 있었는데 **삭제하지 않는 쪽으로
고쳤다**(`-177` 코멘트로 합의). 근거 둘.

1. `pending_event_metadata` 는 **DB 원본**이다(`schema.prisma` 머리말의 소유권 분류).
   인덱서가 DB 원본을 지우는 것은 소유권 위반이다
2. 지우면 **replay 가 프로젝션을 복구할 수 없다** — 결합할 메타가 사라진다

지우지 않아도 `-177` 의 "장기 잔류 대기 건" 은 파생으로 나온다.

```
장기 잔류 = 대기 줄은 있는데 betting_events 에 짝이 없다  (LEFT JOIN + createdAt 임계)
```

**부수 이득** — 해시 불일치로 건너뛴 건이 그 화면에 드러난다. 조용히 사라지지 않는다.

### 2-3. `labels` 직렬화 형식을 이 티켓이 정했다

`PendingEventMetadata.labels` 는 `String` **한 칸**이고 배열 타입이 아니다. 쓰는 쪽인
`-177` 이 미착수라 **형식이 정해진 적이 없었다.** 읽는 쪽이 먼저 정하고 테스트로
고정한다 — `-153`(함수 시그니처)·`-154`(EIP-712 도메인)가 같은 순서였다.

```
labels = '["두산 베어스","LG 트윈스"]'
```

구분자 방식(`'A|B'`)을 쓰지 않는 이유는 **라벨에 그 문자가 들어가면 깨지기** 때문이다.
팀명에 특수문자가 없다고 단정할 수 없다.

### 2-4. `upsert` 인 이유 — replay 가 성립하려면

`handler.type.ts` 규칙 2 가 "재실행해도 같은 결과" 를 요구한다. `create` 로 두면 두 번째
replay 에서 UNIQUE 로 터진다. 실측으로 확인했다 — `upsert` → `create` 로 바꾸면
**통합 15건 중 12건이 깨진다**(§3-2).

`update` 절에서 `chainEventId` 와 `createdBy` 는 손대지 않는다. 앞은 키이고 뒤는 DB 원본에서
온 값이다.

### 2-5. `resetProjections()` 를 함께 채웠다

```ts
await tx.bettingOption.deleteMany({});
await tx.bettingEvent.deleteMany({});
```

**삭제 순서가 FK 순서다.** 자식을 먼저 지운다. 뒤집으면 통합 15건 중 5건이 깨진다.

`pending_event_metadata` 는 **여기 넣지 않는다** — 인덱서가 소유하지 않고, 지우면 replay 가
결합할 메타를 잃는다.

### 2-6. `noUncheckedIndexedAccess` 아래에서 라벨 꺼내기

```ts
for (const [optionIndex, label] of labels.entries()) {
```

`labels[i]` 로 꺼내면 `string | undefined` 가 되어 있을 수 없는 분기를 만들어야 한다.
바로 위에서 `labels.length === args.optionCount` 를 확인했으므로 `labels` 를 순회하는 것이
`optionCount` 를 순회하는 것과 같고, `entries()` 는 `label` 을 `string` 으로 좁혀 준다.

---

## §3 검증 결과

### 3-1. 전체

```powershell
pnpm --filter @app/shared test   # 50 passed
pnpm --filter be test            # 210 passed (11 suites)   ← 185 → 210 (+25)
pnpm --filter be test:e2e        # 97 passed · 7 todo (6 suites)  ← 82 → 97 (+15)
pnpm lint · pnpm typecheck       # 통과
pnpm depcruise                   # no violations (111 modules / 308 deps)
```

### 3-2. 일부러 깨뜨렸다 — 테스트가 헛돌지 않는지

**심은 위반이 잡히지 않으면 초록불만 하나 는 것이다.** 8가지를 심었다.

| 심은 위반 | 결과 |
|---|---|
| 해시 대조 제거 | 유닛 **7건 실패** |
| 선택지 개수 검사 제거 | 유닛 **2건 실패** |
| **`category: 'KBO'` → `'MLB'`** | 유닛 **0건 실패** ← §4-1 |
| `HANDLERS` 등록 제거 | 통합 **7건 실패** |
| `resetProjections()` 비우기 | 통합 **2건 실패** |
| `resetProjections` 삭제 순서 뒤집기 (FK) | 통합 **5건 실패** |
| 대기 줄 삭제 추가 | 통합 **5건 실패** |
| `upsert` → `create` | 통합 **12건 실패** |

### 3-3. 그 과정에서 테스트를 하나 더 만들었다

처음 `resetProjections()` 를 비웠을 때 **1건만 깨졌다.** 약했다.

이유를 보니 기존 replay 테스트들은 **`upsert` 만으로도 통과한다** — 값을 덮어쓰면 같아지기
때문이다. `resetProjections` 가 진짜로 막는 것은 **원장에 짝이 없는 행**이고, 그것만이
"재구축했다" 는 말을 거짓으로 만든다. 그 경우를 보는 테스트가 없었다.

그래서 낡은 행을 손으로 심고 replay 가 걷어내는지 보는 테스트를 더했다
(`원장에 짝이 없는 프로젝션 행은 replay 후 사라진다`). 자식 행까지 심어서 **FK 삭제
순서까지 검증**된다. 그 뒤 다시 재보니 2건이 깨진다.

### 3-4. 남의 파일에서 정리한 것 — todo 2개

`indexer.integration-spec.ts` 머리말이 *"프로젝션 갱신 단정은 첫 핸들러 티켓이 되살린다"*
로 이 티켓에 넘겨 둔 항목이 둘 있었다.

| todo | 처리 |
|---|---|
| `같은 이벤트를 두 번 흘려도 프로젝션이 변하지 않는다` | `event-created.integration-spec.ts` 로 옮겼다 |
| `원장 적재와 프로젝션 갱신이 같은 트랜잭션에서 커밋된다` | **남겼다** — §4-3 |

**그 파일에 도메인을 끌어들이지 않았다.** 원장·커서·멱등을 보는 파일이고, 핸들러별 결합
단정을 여기 넣으면 핸들러가 늘 때마다 이 파일이 커진다. 이 판단을 파일 주석에 남겼다.

`replay.integration-spec.ts` 의 보류 블록은 **건드리지 않았다** — 그 파일은 `DemoCommitted`
기준 원본을 주석으로 park 해 둔 것이고, 되살리는 것은 별개의 일이다.

---

## §4 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 `category` 가 상수다 — 타입에 인계 장치를 걸었다

`betting_events.category` 는 NOT NULL 인데 **값의 출처가 없다.** 전수 대조 결과다.

| 출처 | `category` |
|---|---|
| `EventCreated` 로그 | 없음 |
| 대기소 | 없음 |
| 해시 대상 (합의 가이드 D7) | 없음 |

`-177`(조은진 님)에 `pending_event_metadata.category` 추가를 요청했으나 **20시간 넘게
미착수**여서, 완료 기준 5개가 전부 `category` 와 무관한 점을 근거로 상수로 진행했다
(계획서 §9). `seed.ts` 도 같은 값을 박고 있다.

**위험은 `-177` 이 컬럼을 넣었는데 이 파일을 안 고치는 것이다.** 관리자가 고른 종목과
무관하게 전부 `'KBO'` 가 박히는데, **테스트로는 잡히지 않는다** — 실제로 `'MLB'` 로 바꿔
봤더니 유닛 25건이 전부 통과했다(§3-2).

그래서 타입에 걸었다.

```ts
type CategoryFallback = 'category' extends keyof PendingEventMetadata
  ? never
  : string;

const CATEGORY_FALLBACK: CategoryFallback = 'KBO';
```

`PendingEventMetadata` 에 `category` 가 생기는 순간 `CategoryFallback` 이 `never` 가 되고
대입이 타입 에러가 된다. **작동을 확인했다** — 스키마에 컬럼을 임시로 넣고
`prisma generate` 한 뒤 typecheck 를 돌렸다.

```
src/indexer/handlers/event-created.ts(69,7): error TS2322:
  Type '"KBO"' is not assignable to type 'never'.
```

`pnpm typecheck` 가 CI 에 있으므로 **인계가 사람의 기억이 아니라 파이프라인에 걸린다.**
그때 할 일은 상수를 지우고 `pending.category` 를 쓰는 것이다.

> 스키마·생성 클라이언트는 확인 후 원복했다. 이 MR 에 스키마 변경은 없다.

### 4-2. 완료 기준 대비

| 완료 기준 | 상태 |
|---|---|
| 1. 공유 해시 함수로 재계산해 온체인 커밋값과 대조 | ✅ 유닛 5건(바꿔치기)·통합 1건 |
| 2. 선택지는 `optionCount` 만큼만 생성 | ✅ 통합 |
| 3. 결합 후 대기 줄을 삭제하지 않는다 | ✅ 유닛·통합 |
| 4. 이상 상황에 던지지 않는다 | ✅ 유닛 16건 |
| 5. replay 로 프로젝션이 복구된다 | ✅ 통합 5건 |

**다섯 개 전부 충족했다.**

### 4-3. 실행하지 못한 검증

**원장 적재와 프로젝션 갱신의 트랜잭션 원자성을 확인하지 못했다.** 롤백을 일으킬 지점이
필요한데, 핸들러가 설계상 던지지 않으므로(§2-1) 남는 곳은 커서 upsert 뿐이고 그것을
실패시키는 방법이 아직 없다. `indexer.integration-spec.ts` 의 todo 로 남겼다.

**실제 체인으로 돌려보지 않았다.** 목 어댑터로만 확인했다. 픽스처가 실제 로그와 같은
모양인지는 `-158` 이 ABI 대조로 증명해 두었지만, `커밋된 ABI ↔ 배포된 컨트랙트` 는
`-160` 의 몫으로 남아 있다.

### 4-4. 남은 위험

| 위험 | 내용 |
|---|---|
| **`category` 인계** | §4-1. 타입 장치를 걸었지만, `-177` 담당자가 `never` 에러를 보고 무엇을 해야 하는지는 **주석을 읽어야** 안다 |
| **`labels` 형식을 한쪽만 안다** | 이 티켓이 JSON 배열 문자열로 정하고 테스트로 고정했지만, `-177` 이 다르게 쓰면 **런타임에 건너뛰기만 한다** — 조용히 결합이 안 된다. 대기 줄이 장기 잔류로 드러나는 것이 유일한 신호다 |
| **`optionCount` 상한 255** | `uint8` 이라 파서가 255 를 넘으면 건너뛴다. 선택지가 그보다 많을 일은 없다고 봤다 |
| **첫 핸들러라 모양이 굳는다** | 나머지 8종이 이 파일을 보고 만들어진다. `ParseResult` · warn-and-skip · upsert · `resetProjections` 동반 갱신이 그 모양이다 |

### 4-5. `-177` 에 알려야 하는 것

이 MR 이 머지되면 `-177` 담당자가 알아야 할 것이 셋이다. Jira 코멘트로 남긴다.

1. `pending_event_metadata.category` 를 추가하면 `event-created.ts` 의 `CATEGORY_FALLBACK`
   이 **타입 에러가 된다.** 지우고 `pending.category` 를 쓰면 된다
2. `labels` 는 **JSON 배열 문자열**로 써야 한다 (`'["두산 베어스","LG 트윈스"]'`)
3. "장기 잔류 대기 건" 은 **컬럼 없이** LEFT JOIN 으로 파생된다 (`consumedAt` 불필요)
