# [S15P21A503-178] 이벤트 생성 인덱서 핸들러와 메타 해시 검증 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-178](https://ssafy.atlassian.net/browse/S15P21A503-178) — `[BE] 이벤트 생성 인덱서 핸들러와 메타 해시 검증 구현` |
| **브랜치** | `feature/S15P21A503-178-event-created-handler` (from `develop` @ `1240cd6`) |
| **상위 에픽** | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다` |
| **담당** | 이예준 · 우선순위 **High** · SP 3 |
| **완료 기준** (Slice 1.1.2) | ① 공유 해시 함수로 재계산해 온체인 커밋값과 대조 ② 결합 후 대기 줄을 삭제 ③ 선택지는 로그가 확정한 개수만큼만 생성 |

> ⛔ **이 계획서는 착수 전 결정이 셋 필요하다** (§4). 특히 완료 기준 ②가 replay 불변식과
> 충돌하고, `category` 는 값의 출처가 아예 없다.

---

## 1. 이 티켓이 하는 일

**첫 핸들러다.** `HANDLERS` 레지스트리가 지금 비어 있고, 여기서 처음 채워진다.

```
관리자 API(-177)          인덱서(이 티켓)
─────────────────         ────────────────
메타를 대기소에 저장   →   EventCreated 로그 수신
해시를 계산해 온체인 전송  →   대기소 메타로 해시 재계산 → 온체인 값과 대조
                           betting_events + betting_options 생성
```

**해시 대조가 핵심이다.** 컨트랙트는 해시를 받아서 저장만 하고 검증하지 않는다(합의 가이드 D1).
표시용 메타는 오프체인 DB에 있으므로, **누가 DB의 title 을 바꿔치기해도 온체인은 모른다.**
재계산해서 대조하는 이 핸들러가 유일한 검출 장치다.

`packages/shared` 의 `computeMetadataHash` 를 **양쪽이 같이 써야** 대조가 성립한다. 그 파일
주석이 이미 소비자를 둘로 못 박아 두었다 — `-177`(커밋할 해시를 만든다)과 `-178`(재계산해
대조한다).

---

## 2. 결합 재료 대조 — `betting_events` 의 각 칸이 어디서 오나

이 표가 이 계획서의 핵심이다. **한 칸에 출처가 없다.**

| 컬럼 | 출처 | |
|---|---|---|
| `chainEventId` | 로그 `eventId` (10진 문자열) | ✅ |
| **`category`** | **없다** | ❌ **§4-1** |
| `title` · `description` · `startsAt` | 대기소 | ✅ |
| `metadataHash` | 로그 | ✅ |
| `minBet` · `maxBet` · `closesAt` | 로그 | ✅ |
| `status` | `'OPEN'` 고정 (생성 시점) | ✅ |
| `winningOptionIndex` · `settledAt` · `cancelledAt` | `null` | ✅ |
| `createdBy` | 대기소 | ✅ |
| `chainId` · `txHash` · `logIndex` · `blockNumber` | 이벤트 (프로젝션 공통 4종) | ✅ |

`betting_options` 는 이렇다.

| 컬럼 | 출처 |
|---|---|
| `optionIndex` | `0 … optionCount-1` — **로그가 개수를 확정**한다 (완료 기준 ③) |
| `label` | 대기소 `labels[optionIndex]` |
| 프로젝션 공통 4종 | 이벤트 |

`EventCreated` 로그가 주는 것은 여섯이다.

```solidity
event EventCreated(uint256 indexed eventId, bytes32 metadataHash, uint64 closesAt,
                   uint8 optionCount, uint256 minBet, uint256 maxBet)
```

해시 대상은 넷이다 — `title` · `description` · `labels` · `startsAt` (합의 가이드 D7).
**`category` 는 해시에도, 로그에도, 대기소에도 없다.**

---

## 3. 현재 상태

| | |
|---|---|
| `HANDLERS` | **비어 있다.** 첫 핸들러가 이 티켓 |
| `resetProjections()` | 빈 껍데기. 코드 주석에 무엇을 추가할지 적혀 있다 |
| 픽스처 | `-158` 이 만들어 뒀다. `eventCreated(...)` 빌더와 `normalScenario()` |
| `computeMetadataHash` | 공유 패키지에 있고 `seed.ts` 가 이미 실제로 쓴다 |
| `-177`(관리자 생성 API) | **미착수** (조은진 님). 대기소에 쓰는 쪽이다 |

`seed.ts`(`-156`)가 이 티켓을 미리 배려해 두었다 — `chainEventId: 'seed-N'` 로 접두사를 붙여
**온체인 번호와 충돌하지 않게** 했고, `metadataHash` 를 가짜가 아니라 공유 함수로 계산해
"178 의 재계산 검증과 정합한다" 는 주석을 남겼다.

---

## 4. 착수 전 결정이 필요한 것 셋

### 4-1. `category` 의 출처가 없다 — NOT NULL 인데 채울 값이 없다

`betting_events.category String @db.VarChar(50)` 은 NOT NULL 이고 **§2 표대로 어디에도 없다.**

| 안 | 내용 | 판단 |
|---|---|---|
| **A. `-177` 이 대기소에 `category` 를 추가** | `PendingEventMetadata` 에 컬럼 하나 | ✅ **권장** |
| B. 상수 `'KBO'` 로 박는다 | `seed.ts` 가 그렇게 한다 | ❌ 종목이 늘면 못 쓴다 |
| C. 해시 대상에 넣는다 | 합의 가이드 D7 을 바꾸는 것 | ❌ 컨트랙트·API 양쪽 재작업 |

**A 를 권한다.** FE `-38` 이 생성 폼에 **"스포츠 태그(대분류) select"** 를 이미 두었으므로
이벤트마다 다른 값이고, 상수로 박으면 그 입력이 버려진다.

> ⚠️ 다만 **스키마 변경은 `-177`(조은진 님) 소관**이고 그 티켓은 미착수다. 제가 컬럼을 추가하면
> 남의 티켓 범위를 건드린다. **조정이 필요하다.**

### 4-2. 완료 기준 ②("대기 줄을 삭제")가 replay 를 깨뜨린다

`replay.run()` 은 이렇게 동작한다.

```ts
await resetProjections(tx);          // betting_events · betting_options 를 비운다
for (row of 원장 전체) HANDLERS[row.eventName](tx, row);   // 다시 흘린다
```

**핸들러가 첫 실행에서 대기 줄을 지우면, replay 때 결합할 메타가 없다.** 프로젝션을 복구할
수 없다 — `replay.integration-spec.ts` 의 `it.todo('프로젝션이 망가진 뒤에도 원장만으로
복구된다')` 가 정확히 이걸 시험하려던 항목이다.

**근거는 ERD 자체에 있다.** `schema.prisma` 머리말의 데이터 소유권 분류다.

```text
DB 원본          users · ai_contents · pending_event_metadata · mileage_grants · raffle_*
프로젝션+DB혼합   betting_events · betting_options
```

**`pending_event_metadata` 는 DB 원본이다.** 인덱서가 DB 원본을 삭제하는 것은 소유권 위반이고,
replay 가 재구축할 수 없는 정보를 없애는 것이다.

| 안 | 내용 | 판단 |
|---|---|---|
| **A. 삭제하지 않는다** | 대기 줄을 그대로 둔다 | ✅ **권장** |
| B. `consumedAt` 컬럼 추가 | 삭제 대신 표시 | 스키마 변경이 필요하고, 아래 이유로 불필요 |
| C. 완료 기준대로 삭제 | replay 가 프로젝션을 복구하지 못한다 | ❌ ADR-0002 성질이 깨진다 |

**A 로 충분한 이유** — `-177` 완료 기준의 "장기 잔류 대기 건" 판정은 **삭제 없이도 파생된다.**

```
장기 잔류 = 대기 줄은 있는데 betting_events 에 짝이 없다  (LEFT JOIN + createdAt 임계)
```

`chainEventId` 가 양쪽에 `@unique` 로 있으므로 조인이 성립한다. **스키마 변경도, 새 컬럼도
필요 없다.**

> **완료 기준 ②를 수정해야 한다.** 티켓 문구와 아키텍처 불변식이 충돌하는 것이고, 제가
> 조용히 한쪽을 고를 일이 아니다.

### 4-3. 대기소 `labels` 의 직렬화 형식이 미정이다

`PendingEventMetadata.labels` 는 `String` **한 칸**이다(배열 타입이 아니다). 주석은
"선택지 라벨 배열 (index 순서 = 배열 순서)" 라고만 한다.

**쓰는 쪽(`-177`)이 미착수라 형식이 정해진 적이 없다.** 그런데 읽는 쪽인 이 티켓이 먼저
간다.

`-153`(함수 시그니처)·`-154`(EIP-712 도메인)에서 쓴 방식을 그대로 쓰려 한다 —
**이쪽이 형식을 정하고 테스트로 고정한 뒤 `-177` 에 "이 형식을 쓰라" 고 요구한다.**

제안: **JSON 배열 문자열** (`'["두산 베어스","LG 트윈스"]'`)
- `computeMetadataHash` 가 `labels: string[]` 를 받으므로 파싱해서 그대로 넘기면 된다
- 구분자 방식(`'A|B'`)은 라벨에 그 문자가 들어가면 깨진다. 팀명에 특수문자가 없다고 단정할 수 없다

---

## 5. 무엇을 할 것인가 (§4 결정 후)

| 파일 | 내용 |
|---|---|
| `be/src/indexer/handlers/event-created.handler.ts` | **신규.** 핸들러 본체 |
| `be/src/indexer/handlers/args.ts` | **신규.** `args` 파서 — §5-1 |
| `be/src/indexer/handlers/index.ts` | `HANDLERS` 에 한 줄 + `resetProjections` 채우기 |
| `be/test/event-created.integration-spec.ts` | **신규.** DB 를 쓰는 통합 테스트 |

### 5-1. `args` 파서 패턴을 여기서 세운다

`-158` 결과 문서와 이 티켓 코멘트에 남긴 항목이다. **첫 핸들러가 정하면 나머지 5개가
따라온다.**

`NormalizedChainEvent.args` 는 `Record<string, unknown>` 이라 손으로 적은 잘못된 값도 타입이
안 잡는다. 파서를 두면 그 자리가 유일한 관문이 된다.

파서가 흡수할 것 두 개는 `-158` 이 이미 드러냈다.

| | 체인이 주는 것 | DB 가 요구하는 것 |
|---|---|---|
| 주소 | 체크섬 `0xDDdD…` | 소문자 |
| 정수 | 문자열 `"0"` | `Int` / `BigInt` |

### 5-2. 이상 상황에서 **던지지 않는다**

핸들러가 던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직인다 → **같은 구간을 영영 통과하지
못하고 매 틱 실패만 반복한다.** `rejectReasonFromNumber` 가 이미 같은 논리로
"던지지 않는다" 를 확립해 두었다.

| 상황 | 처리 |
|---|---|
| 대기 줄이 없다 | 건너뛴다 + `warn`. 우리가 만들지 않은 이벤트이거나 DB 가 초기화된 경우다 |
| **해시가 다르다** | 건너뛴다 + `warn`. **대기 줄을 그대로 두어** 장기 잔류로 드러나게 한다 |
| `labels.length !== optionCount` | 건너뛴다 + `warn`. 라벨이 부족하면 선택지를 채울 수 없다 |

해시 불일치를 "장기 잔류" 로 흘려보내는 것이 §4-2 A 안의 부수 이득이다 — 조용히 사라지지
않고 관리자 화면에 남는다.

### 5-3. `resetProjections` 를 함께 채운다

`handlers/index.ts` 주석이 이미 경고한다 — 핸들러만 추가하고 여기를 빠뜨리면 **replay 가 옛
행을 남긴 채 덮어써서 "재구축했다" 는 말이 거짓이 된다.**

FK 순서 때문에 `betting_options` 를 먼저 지운다.

---

## 6. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| ① | 정상 결합 | 대기 줄 + `EventCreated` → `betting_events` 1행 + `betting_options` N행 |
| ② | **해시 대조가 실제로 잡는가** | 대기 줄의 `title` 을 바꿔치기하고 프로젝션이 안 생기는지. **일부러 깨뜨린다** |
| ③ | 선택지는 `optionCount` 만큼만 | 라벨을 3개 넣고 `optionCount: 2` 면 어떻게 되는지 |
| ④ | **replay 로 복구된다** | 프로젝션을 지우고 `replay.run()` → 같은 결과. §4-2 결정의 증거 |
| ⑤ | 멱등성 | 같은 이벤트를 두 번 흘려도 행이 늘지 않는다 |
| ⑥ | 대기 줄 없음 · 해시 불일치에 **던지지 않는다** | 인덱서가 계속 도는지 (커서가 전진하는지) |
| ⑦ | 회귀 | `pnpm test` · `depcruise` · `lint` · `typecheck` |

④가 §4-2 의 실증이다. 완료 기준 ②를 그대로 따르면 **④가 통과할 수 없다.**

---

## 7. 하지 않을 것

- ❌ **`-177`(관리자 생성 API)을 구현하지 않는다** — 조은진 님 티켓
- ❌ **스키마를 혼자 바꾸지 않는다** — `category` 는 §4-1 조정 후
- ❌ **다른 핸들러 5종을 만들지 않는다** — 파서 패턴만 세운다
- ❌ **`replay.integration-spec.ts` 의 주석 블록을 되살리지 않는다** — 첫 프로젝션이 생겼으니
  가능해지지만, 그건 별도 판단이다. 이 티켓은 자기 통합 테스트만 쓴다
- ❌ **`MockChainAdapter` 와 픽스처를 고치지 않는다** — `-158` 이 만든 것을 쓴다

---

## 8. 결정 완료 (2026-09-01)

| # | 결정 | 후속 조치 |
|---|---|---|
| §4-1 `category` | **`-177` 에 대기소 컬럼 추가 요청** | ✅ 코멘트 남김. **이 티켓은 그때까지 블록** |
| §4-2 대기 줄 삭제 | **삭제하지 않는다.** 완료 기준 ② 수정 | ✅ 티켓 본문 개정 완료 |
| §4-3 `labels` | **JSON 배열 문자열.** 이쪽이 정하고 `-177` 이 맞춘다 | ✅ 코멘트로 통보 |

### 8-1. 🔴 지금 막혀 있는 것

**`category` 컬럼이 생기기 전에는 `betting_events` INSERT 가 불가능하다.** `-177`(조은진 님)이
스키마를 바꿔야 하고 그 티켓은 미착수다.

그동안 진행할 수 있는 것과 없는 것을 갈라 두면 이렇다.

| 진행 가능 | 블록 |
|---|---|
| `args` 파서 (§5-1) — `category` 와 무관 | 핸들러의 `betting_events` INSERT |
| `resetProjections()` (§5-3) | 정상 결합 통합 테스트 (①·④·⑤) |
| 이상 상황 분기 (§5-2) — 건너뛰는 경로라 INSERT 를 타지 않는다 | |
| 해시 대조 로직 자체 | |

즉 **"건너뛰는 쪽" 은 전부 만들 수 있고 "만드는 쪽" 만 막혔다.** 검증 ②(해시 대조가 실제로
잡는가)·⑥(던지지 않는가)은 지금도 통과시킬 수 있다.

> 마이그레이션을 내가 대신 넣는 편이 나은지 `-177` 코멘트에서 물어 두었다. 답에 따라
> 이 티켓을 이어서 끝낼지, 부분 구현으로 멈출지가 갈린다.

### 8-2. 1차 구현 — `args` 파서 (완료)

**"구멍 있는 핸들러" 대신 "완결된 파서" 를 먼저 냈다.** 핸들러 본체는 INSERT 가 핵심인데
그것이 막혀 있어, 지금 만들면 반쯤 지어진 코드가 남는다. 파서는 `category` 와 무관하고
**나머지 5개 핸들러의 병목**이라 값이 크다.

| 파일 | 내용 |
|---|---|
| `be/src/indexer/handlers/args.ts` | 원시 함수 6개 + `parseEventCreated` |
| `be/src/indexer/handlers/args.spec.ts` | 18건 |

**설계 결정 — 던지지 않고 `ParseResult` 를 돌려준다**

```ts
export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };
```

핸들러가 던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직여서 **같은 구간을 영영 통과하지
못한다.** 파서 내부는 예외로 쓰고 `attempt()` 경계에서 값으로 바꾼다 — 호출자가 `ok` 검사를
잊을 수 없는 모양이다. `@app/shared` 의 `rejectReasonFromNumber` 가 같은 이유로 `undefined`
를 돌려주는 것과 같은 원칙이다.

**흡수하는 어긋남 둘** — `-158` 이 드러낸 것을 파서가 담당한다.

| | 체인이 주는 것 | 파서가 내는 것 |
|---|---|---|
| 주소 | 체크섬 `0xDDdD…` | **소문자** (`users.walletAddress` 규칙) |
| 정수 | 문자열 `"0"` | `bigint` / `number` |
| `eventId` | 문자열 | **문자열 그대로** — `chain.port.ts` 가 "id 의 모양에 의존하면 안 된다" 고 못 박았다 |
| `closesAt` | 초 `"1767225600"` | `Date` (×1000) |

**사슬이 한 고리 이어졌다** — 스펙이 `-158` 픽스처를 import 해서 파서에 먹인다.

```text
실제 체인 로그 ↔ 픽스처     ← S15P21A503-158 (왕복 인코딩 증명)
픽스처 ↔ 파서              ← 이 스펙
파서 ↔ DB 컬럼             ← 타입이 지킨다
```

손으로 `args` 를 적으면 첫 고리가 끊긴다. 그래서 픽스처를 쓴다.

**거부하는 것도 시험했다** — 필드 누락 6종 · 정수 자리에 `number`(정밀도가 이미 깨진 신호) ·
`'0x10'`(BigInt 로 넘기면 16 이 된다) · 짧은 `bytes32` · `optionCount > 255`.

**검증**

```powershell
pnpm --filter be exec jest --testPathPatterns args   # 18 passed
pnpm --filter be test                                # 120 passed (9 suites)
pnpm --filter be test:e2e                            # 66 passed · 8 todo
pnpm depcruise                                       # no violations (100 modules / 254 deps)
pnpm lint · pnpm typecheck                           # 통과
```

`depcruise` 가 100 모듈로 늘었다 — 스펙이 `test/fixtures` 를 import 하면서 그쪽까지 따라간다.
**규칙 위반은 없다.** 픽스처가 어댑터를 물지 않게 만들어 둔 것이 여기서 값을 했다
(`-158` 계획 §2-3) — 물었다면 `src/indexer/**` → `src/clients/*/adapters` 금지 규칙에
전이적으로 걸렸을 것이다.

> `be` 단위 테스트가 88 → 120 으로 늘어난 것 중 **내 몫은 18건**이다. 나머지는 작업 중
> 머지된 `-168`(지갑 논스 발급 API)이 `wallet-challenge.spec.ts` 를 추가한 것이다.

### 8-3. 남은 것

| | |
|---|---|
| 핸들러 본체 (`event-created.handler.ts`) | 🔴 `category` 대기 |
| `HANDLERS` 등록 | 🔴 핸들러가 있어야 한다 |
| `resetProjections()` 채우기 | ⏸ 핸들러와 짝이다. 프로젝션을 만드는 코드가 없는데 지우는 코드만 넣는 것은 추측이다 |
| 통합 테스트 (검증 ①·④·⑤) | 🔴 INSERT 가 있어야 한다 |
| 해시 대조 · 이상 상황 분기 (검증 ②·⑥) | ⏸ 핸들러 안에 들어가는 로직이라 함께 간다 |

`resetProjections` 를 지금 채우지 않은 이유는 CLAUDE.md 2-2 다 — **만드는 코드가 없는데
지우는 코드만 넣으면 예상에 근거한 것**이 된다. 핸들러와 같은 커밋에 들어가야 짝이 맞는다.
