# S15P21A503-317 — 현재 풀 기준 팀별 예상 배당률 API 연동

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-317](https://ssafy.atlassian.net/browse/S15P21A503-317) |
| 제목 | [BE] 현재 풀 기준 팀별 예상 배당률 API 연동 |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) — [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다. (스토리 [S15P21A503-8](https://ssafy.atlassian.net/browse/S15P21A503-8) Slice 1.3.1) |
| 브랜치 | `feature/S15P21A503-317-preview-odds-api` (`develop` @ `405a63c` 기준) |
| 담당 | 조은진 (BE) · Medium · SP 미지정 |
| 완료 기준 | **① DB 이벤트 ID를 온체인 `eventId`로 매핑하고 동일 블록(`blockTag`)의 선택지별 반환값으로 `floor(netPool × 10000 / optionPool)`을 BigInt로 계산해 문자열 `oddsBp`와 조회 기준 블록을 제공한다 ② 수수료 산식을 서버에 복제하지 않고 QUEUED·거절 금액을 온체인 풀에 더하지 않는다 ③ `available=false`는 `oddsBp="0"`으로 표현하고 숫자 반환값을 쓰지 않으며 사유를 추정하지 않는다 ④ 없는 이벤트·선택지, 빈 풀·순풀 0, 취소·정산 후 패배 선택지, RPC 실패를 구분해 처리한다 ⑤ 양 팀 조회·미참여자 조회·정수 정밀도·체결 후 갱신·종결 상태·RPC 실패를 `packages/test-vectors/payout/preview.json`과 mock/RPC 연동 테스트로 검증하고 API 문서를 갱신한다** |
| 선행 | [S15P21A503-316](https://ssafy.atlassian.net/browse/S15P21A503-316) `previewOdds` 컨트랙트 구현 (완료, `develop`에 머지됨) · [S15P21A503-181](https://ssafy.atlassian.net/browse/S15P21A503-181) 이벤트 상세 조회와 배당률 파생 (완료) |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 지금 화면에 뜨는 배당률은 서버가 혼자 계산한 값이다

[`betting-events.service.ts`](../../../be/src/modules/betting-events/betting-events.service.ts)가
DB의 확정 베팅을 합쳐 풀을 만들고, **수수료율 95/100을 서버 상수로 들고** 순풀을 계산한다.

```ts
const NET_POOL_NUMERATOR = 95n;
const NET_POOL_DENOMINATOR = 100n;
```

이 상수 옆에는 이미 위험이 적혀 있다 — *"컨트랙트의 `PredictionMarket._rake()`와 같은 값이어야
한다 … 값이 갈라지면 화면에 뜬 배당과 지갑에 들어오는 금액이 어긋난다."*
같은 사실에 정본이 둘이라는 뜻이고, 둘을 묶어 두는 것은 **사람의 주의력뿐**이다.

정본이 갈라지는 자리는 비율만이 아니다. 컨트랙트의 실제 규칙은

```solidity
return winnerPool == 0 ? totalPool : totalPool - ((totalPool * 95) / 100);
```

이라 **내림이 어디서 일어나는지까지 산식의 일부**다. 전체 풀 10,001에서 컨트랙트의 순풀은
9,500이지만 `5%`를 따로 내려 빼면 9,501이 된다. 지금 서버 구현은 우연히 같은 모양이지만,
누군가 "수수료 5%를 빼자"로 고쳐 쓰는 순간 조용히 갈라진다.

### 1-2. 316번이 그 답을 온체인에서 직접 받을 수 있게 만들어 두었다

[316번 결과 문서](../../result/blockchain/S15P21A503-316-preview-payout.md)가
`previewOdds(eventId, optionIndex) → (available, netPool, optionPool)`을 구현하고 ABI·공용
벡터까지 올려 두었다. 그 문서의 "남은 작업" 표가 이 티켓을 그대로 가리킨다.

| 316이 넘긴 항목 | 이 티켓에서 하는 일 |
|---|---|
| 서버 상세 API | DB 산식을 온체인 반환값으로 교체 |
| 서버 목록 API | 선택지별 `oddsBp`와 조회 기준 블록 제공 |
| 서버 벡터 소비·RPC 테스트 | `preview.json`을 BE 테스트가 읽게 함 |

### 1-3. 목록에는 배당률이 아예 없다

지금 목록 응답(`BettingEventItemDto`)의 선택지에는 `optionIndex`와 `label`뿐이다.
사용자가 어느 경기를 열어 볼지 고르는 화면에서 **판이 어떻게 갈렸는지 볼 수 없다.**
상세를 하나씩 열어 봐야 안다.

---

## 2. 현재 상태

### 2-1. 있는 것

| 위치 | 하는 일 |
|---|---|
| `contracts` `previewOdds` | 온체인 순풀·선택지 풀 반환. `develop`에 머지됨 |
| `packages/test-vectors/payout/preview.json` | 스냅샷 A·B·C·D, 종결 상태, 잘못된 입력의 정답표. **지금 읽는 것은 컨트랙트 테스트뿐** |
| `chain.port.ts` `ChainPort` | `getLatestBlockNumber` · `getEvents` · `isNonceUsed`. **`isNonceUsed`가 `eth_call` 조회를 이 포트에 올린 선례**(마켓 주소를 인자로 받는다) |
| `rpc-chain.adapter.ts` | `NONCE_VIEW_ABI` 최소 ABI로 `Contract`를 만들어 `view` 호출 |
| `mock-chain.adapter.ts` | 인메모리. `markNonceUsed`로 테스트가 답을 직접 심는다 |
| `betting-events.service.ts` `getEvent` | DB 집계 → `toDetailOption` → `deriveOddsBp(pool, netPool)` |
| `betting-events.service.ts` `listEvents` | 배당률 없음 |
| `betting-event-detail.response.dto.ts` | `ODDS_UNAVAILABLE = '0'` · `BASIS_POINT_SCALE = 10000n` |
| `fe/src/features/betting-events/lib/odds.ts` | `formatOdds`가 `'0'`을 이미 `unavailable`로 분기한다 |

### 2-2. 없는 것 · 어긋나 있는 것

| 항목 | 상태 |
|---|---|
| BE에서 `previewOdds`를 부르는 경로 | 없다. `BettingEventsModule`은 `ChainModule`을 import하지도 않는다 |
| 조회 기준 블록 | 응답에 없다. 선택지 2개를 서로 다른 블록에서 읽으면 그 사이 체결로 분자·분모가 어긋난다 |
| 목록의 `oddsBp` | 없다 |
| BE의 `preview.json` 소비 | 없다. 지금 BE가 읽는 벡터는 `settlement.json`·`acceptance.json`뿐 |
| 로컬 배포 컨트랙트 | `contracts/deployments/31337.json`(커밋되지 않은 로컬 변경)에 **`previewOdds`가 없다.** 실 RPC 검증 전에 재배포가 필요하다 |
| `totalPool` DTO 설명 | *"접수(QUEUED) 베팅을 포함하므로"*라고 적혀 있으나 **코드는 `CONFIRMED`만 센다.** 문서가 낡았다 |

### 2-3. 온체인 조회 대상이 아닌 행이 있다

`bettingEvent.chainEventId`는 `String`이고, 시드 스크립트는 `seed-1`처럼 접두사를 붙여 넣는다.
`settle`/`cancel` 경로가 이미 `DECIMAL` 정규식으로 이 행을 걸러 `EVENT_NOT_ON_CHAIN`으로 답한다.
조회 경로도 같은 구분이 필요하다 — 다만 조회는 **에러가 아니라 "배당 없음"** 으로 답해야 한다.

---

## 3. 무엇을 할 것인가

### 3-1. `ChainPort`에 조회 하나를 더한다

`be/src/clients/chain/chain.port.ts`

```ts
export interface PreviewOdds {
  available: boolean;
  netPool: bigint;
  optionPool: bigint;
}

previewOdds(
  marketAddress: string,
  eventId: bigint,
  optionIndex: number,
  blockTag: bigint,
): Promise<PreviewOdds>;
```

- **`isNonceUsed`와 같은 모양을 쓴다.** 마켓 주소를 인자로 받아 어댑터가 컨트랙트를 알지 않게 한다.
- `blockTag`를 **인자로 강제**한다. 기본값을 두면 호출자가 빠뜨렸을 때 서로 다른 블록을 읽고도
  아무 신호가 없다. 완료 기준 ①이 요구하는 "동일 조회 블록"을 타입이 지키게 한다.

### 3-2. 어댑터 두 개를 구현한다

| 파일 | 구현 |
|---|---|
| `adapters/rpc-chain.adapter.ts` | `NONCE_VIEW_ABI` 옆에 `PREVIEW_ODDS_ABI` 최소 조각을 두고 `Contract`를 만들어 `{ blockTag: Number(blockTag) }`로 호출. 반환 튜플을 `PreviewOdds`로 옮긴다 |
| `adapters/mock-chain.adapter.ts` | `markNonceUsed`와 같은 방식으로 `setPreviewOdds(eventId, optionIndex, result)` 테스트 헬퍼를 두고, 심어 두지 않은 조합은 `{ available: false, netPool: 0n, optionPool: 0n }`을 돌려준다 |

**목 어댑터에 수수료 산식을 넣지 않는다.** 반환할 세 값을 그대로 심는다. 그 값의 출처는
`preview.json`이므로, 산식은 저장소 어디에도 두 번 적히지 않는다.

### 3-3. 서비스가 온체인 값으로 배당률을 만든다

`be/src/modules/betting-events/betting-events.service.ts`

- `ChainPort`와 `WATCHED_ADDRESSES`(label `market`)를 주입한다. 마켓 주소를 위해 설정을 새로
  읽지 않는다 — 이미 `ChainModule`이 mock/rpc를 갈라 내려 주고 있다.
- 삭제: `NET_POOL_NUMERATOR` · `NET_POOL_DENOMINATOR` · `deriveOddsBp(pool, netPool)`.
  **완료 기준 ②가 요구하는 것이 이 세 줄의 삭제다.**
- 추가: 응답 조립 직전 한 번만 도는 배당 조회.

```text
1. blockNumber = chain.getLatestBlockNumber()          ← 페이지·상세당 한 번
2. DECIMAL 이 아닌 chainEventId 행은 조회하지 않는다     → 모든 선택지 oddsBp = "0"
3. 행 × 선택지마다 chain.previewOdds(market, BigInt(chainEventId), i, blockNumber)
4. oddsBp = available ? ((netPool * 10000n) / optionPool).toString() : "0"
```

`pool` · `poolShareBp` · `totalPool`은 **DB 집계 그대로 둔다.** 티켓이 교체하라고 한 것은
배당률 계산이고, 온체인 `previewOdds`는 전체 풀을 돌려주지 않아 `poolShareBp`를 만들 수 없다.

### 3-4. 응답에 조회 기준 블록을 싣는다

| 응답 | 추가 필드 |
|---|---|
| `BettingEventDetailDto` | `oddsBlockNumber: string \| null` (최상위) |
| `BettingEventsPageDto` | `oddsBlockNumber: string \| null` (페이지 단위 — 한 페이지는 한 블록으로 읽는다) |
| `BettingEventOptionDto` (목록 선택지) | `oddsBp: string` |

`oddsBlockNumber`가 **`null`이면 RPC 조회 실패**다. `oddsBp="0"`(산정 불가)과 이 값이 완료
기준 ④의 "RPC 실패 구분"을 담당한다 → §7 Q1에서 정책을 확정한다.

### 3-5. 모듈 배선과 문서

- `betting-events.module.ts`에 `ChainModule`을 import한다.
- `betting-event-detail.response.dto.ts`의 `oddsBp` 설명을 **"온체인 조회값"** 기준으로 고친다.
  현재 설명은 `netPool = floor(전체 풀 × 95 / 100)`을 서버가 계산한다고 적고 있다.
- 목록 DTO에 `oddsBp` · `oddsBlockNumber` 설명을 추가한다 (Swagger가 API 문서다).

### 3-6. 파일 목록

```text
be/src/clients/chain/
├─ chain.port.ts                                    PreviewOdds 타입·메서드 추가
├─ adapters/rpc-chain.adapter.ts                    eth_call 구현
├─ adapters/rpc-chain.adapter.spec.ts               (수정)
├─ adapters/mock-chain.adapter.ts                   setPreviewOdds 헬퍼
└─ adapters/mock-chain.adapter.spec.ts              (수정)
be/src/modules/betting-events/
├─ betting-events.service.ts                        산식 삭제 · 온체인 조회
├─ betting-events.service.spec.ts                   preview.json 소비
├─ betting-events.module.ts                         ChainModule import
└─ dto/
   ├─ betting-event-detail.response.dto.ts          oddsBlockNumber · 설명 갱신
   └─ betting-events-page.response.dto.ts           oddsBp · oddsBlockNumber
be/test/
├─ betting-event-detail.e2e-spec.ts                 (수정)
├─ betting-events-list.e2e-spec.ts                  (수정)
└─ preview-odds.integration-spec.ts                 신규 · opt-in 실체인
docs/
├─ plan/backend/S15P21A503-317-preview-odds-api.md
└─ result/backend/S15P21A503-317-preview-odds-api.md
```

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 단위 — 산식 대조 | `betting-events.service.spec.ts`가 `preview.json` 스냅샷 A·B·C·D의 `(available, netPool, optionPool)`을 목에 심고, 응답 `oddsBp`가 벡터의 `expectedOddsBp`와 같은지 단언. **B(전체 10,001 → 순풀 9,500)가 수수료 재계산 복귀를 잡는다** → `pnpm --filter be test` |
| 2. 단위 — 양 팀·정수 정밀도 | 스냅샷 A의 선택지 0·1을 한 응답에서 함께 검사. `28500/20000` → `14250`, `9500/7001` → `13569`(내림) |
| 3. 단위 — 산정 불가 | 빈 선택지·순풀 0·취소·정산 후 패배 선택지에서 `oddsBp === "0"`이고 목이 돌려준 숫자를 쓰지 않는지 |
| 4. 단위 — 동일 블록 | 목이 받은 `blockTag` 인자가 모든 선택지에서 같은 값이고, `getLatestBlockNumber` 호출이 요청당 1회인지 |
| 5. 단위 — 체결 후 갱신 | 목의 반환값을 바꿔 다시 조회하면 `oddsBp`가 따라 바뀌는지 (서버 캐시가 없음을 고정) |
| 6. e2e — 미참여자·비로그인 | `betting-event-detail.e2e-spec.ts` · `betting-events-list.e2e-spec.ts`에서 토큰 없이 두 팀의 `oddsBp`와 `oddsBlockNumber`를 받는지 → `pnpm --filter be test:e2e` (실 DB 필요) |
| 7. e2e — 온체인 아닌 행 | `chainEventId="seed-1"` 행이 500이 아니라 `oddsBp="0"`으로 응답하는지 |
| 8. RPC 통합 (opt-in) | `preview-odds.integration-spec.ts` — 실제 체인에 이벤트 생성·베팅 후 API 응답이 `previewOdds` 반환값과 일치하는지. `CHAIN_E2E_*` 환경변수가 없으면 `describe.skip` (기존 `rpc-chain.integration-spec.ts` 관례). **선행: `previewOdds`가 포함된 컨트랙트 재배포** |
| 9. RPC 실패 | 어댑터가 던질 때 §7 Q1에서 정한 응답이 나오는지 |
| 10. 경계·정적 검사 | `pnpm depcruise`(`modules → clients/chain` 추가) · MR 직전 `pnpm lint` · `pnpm typecheck` **각 1회** |

---

## 5. 하지 않을 것

- **개인 예상 수령액 · 신규 베팅 금액 시뮬레이션.** [S15P21A503-319](https://ssafy.atlassian.net/browse/S15P21A503-319)의 범위다.
- **프론트엔드 화면 구현.** `formatOdds`가 센티널 `'0'`을 이미 처리하므로 FE 변경 없이 동작한다.
  `oddsBlockNumber`는 FE가 무시해도 되는 추가 필드다.
- **`pool` · `poolShareBp` · `totalPool`의 정본 교체.** DB 집계를 유지한다.
- **컨트랙트 수정·재배포 자동화.** 검증용 로컬 재배포는 수동으로 한다.
- **배당률 캐시 계층 도입.** §6 참고.
- **정산 후 패배 팀의 "마감 당시 배당률" 제공.** 316이 정한 종결 상태 정책을 그대로 따른다.
- **`available=false`의 사유 추정.** 컨트랙트가 구분하지 않는 것을 서버가 지어내지 않는다.
- **`netPool` · `optionPool` 원자료 노출.** 아래 참고.

### 5-1. 원자료를 지금 노출하지 않는 이유와, 나중에 필요해지는 조건

**이미 베팅한 사용자의 예상 수령액**(*"내가 건 5,000, 이기면 7,125"*)은 정산 산식과 같다.

```
payout = floor(내 금액 × netPool / optionPool)
```

316번 테스트가 이 식으로 파생한 값을 실제 `Claimed` 로그와 대조해 통과시켰다. 즉 **이 값은
`previewOdds` 반환값만으로 정확히 나온다** — 컨트랙트에서 `amount` 인자를 뗀 것이 이 기능을
막지 않았다. (풀에 없는 금액을 가정하는 *신규 베팅 견적*만 컨트랙트로 못 하며, 그것이 -319다.)

그런데 이 응답은 `oddsBp`만 내리므로, 화면이 그 값으로 곱하면 **이미 내림된 값으로 두 번째
나눗셈**을 하게 되어 최대 1포인트가 어긋난다.

```
정확:      3,000 × 9,500 / 3,000    = 9,500
oddsBp로:  3,000 × 31,666 / 10,000  = 9,499
```

**그럼에도 지금 노출하지 않는다.** 소비자가 확정되지 않았고(개인 수령액을 서버가 낼지 화면이
낼지는 별도 논의), 응답 필드 추가는 **비파괴적이라 나중에 붙여도 늦지 않다.**

⚠️ **개인 수령액을 화면에서 계산하기로 결정되면 이 판단을 다시 본다.** 그때 필요한 것은
`netPool` · `optionPool` 두 필드이며, 선행으로 *"내가 이 이벤트에 얼마 걸었나"* 조회가 필요하다
(현재 `bets.controller.ts` 에 `GET` 이 없다). 둘 다 이 티켓의 범위 밖이다.

---

## 6. 미리 정한 것 (질문하지 않고 결정한 사항)

| 결정 | 이유 |
|---|---|
| `ChainPort`를 확장한다 (새 포트를 만들지 않는다) | `isNonceUsed`가 이미 같은 성격의 `eth_call`을 이 포트에 올렸다. 조회 포트를 하나 더 만들 이유가 없다 |
| 마켓 주소는 `WATCHED_ADDRESSES`에서 가져온다 | `ChainModule`이 mock/rpc를 이미 갈라 준다. 설정을 새로 읽으면 주소 출처가 둘이 된다 |
| 배당률 캐시를 두지 않는다 | 목록 1페이지 = 최대 100건 × 선택지. ethers `JsonRpcProvider`가 JSON-RPC 요청을 자동 배치하므로 왕복은 수 회로 접힌다. 캐시는 "언제 무효화하나"라는 새 문제를 만든다 — 남은 위험으로 결과 문서에 적는다 |
| 목 어댑터는 반환값을 그대로 심는다 | 산식을 재현하면 `preview.json`이 정본인 의미가 사라진다 |

---

## 7. 결정된 질문 (2026-09-08 사용자 확정)

| | 결정 |
|---|---|
| Q1 RPC 실패 | **A — 배당칸만 비우고 200.** `oddsBlockNumber: null` + 모든 `oddsBp="0"` |
| Q2 mock 모드 | **A — 전부 `—` 로 두는 것을 수용.** *"프론트에서 디자인 위해 필요하면 채우겠지"* |
| Q3 `totalPool` 설명 | **수정한다** |
| Q4 브랜치 | 완료 |

아래는 그 판단의 근거 기록이다.

### Q1. RPC 조회가 실패하면 응답을 어떻게 하나

완료 기준 ④가 "RPC 실패를 구분해 처리"하라고 하지만 어느 쪽으로 구분할지는 정하지 않았다.

| 안 | 동작 | 대가 |
|---|---|---|
| **A (추천)** | 배당만 비워 200으로 응답. `oddsBlockNumber: null` + 모든 `oddsBp="0"`. 서버 로그에 에러 기록 | 사용자는 "배당 없음"과 화면상 같아 보인다. 다만 `oddsBlockNumber`로 구분은 남는다 |
| B | 502 `CHAIN_QUERY_FAILED`(신규 코드)로 요청 전체 실패 | **체인이 한 번 흔들리면 경기 목록·상세가 통째로 안 열린다.** 제목·마감·풀은 DB에 멀쩡히 있는데 못 보여준다 |

A를 권한다 — 목록·상세는 **비로그인도 여는 주 화면**이고, 배당률은 그 화면의 한 칸이다.
한 칸을 못 채운 것 때문에 화면 전체를 죽이는 것은 과하다. 다만 B가 "틀린 값을 절대 안 보여준다"
쪽으로는 더 안전하므로, 이 판단은 팀 정책이다.

### Q2. mock 모드 로컬 개발에서 배당률이 전부 "—"가 되는 것을 받아들이나

이 변경 뒤 배당률의 정본은 체인이다. 그래서 `CHAIN_ADAPTER=mock`(개발 기본값)에서는 **모든
`oddsBp`가 `"0"`** 이 된다. 시드 데이터는 `chainEventId="seed-N"`이라 조회 대상도 아니다.
즉 **로컬 화면에서 배당률이 사라진다.**

| 안 | 내용 |
|---|---|
| **A (추천)** | 받아들인다. mock 모드에는 애초에 온체인 풀이 없다. 배당률을 보려면 `pnpm chain:node` + `chain:deploy:local` + `CHAIN_ADAPTER=rpc`로 띄운다. 이 절차를 결과 문서에 적는다 |
| B | 목 어댑터에 개발용 기본 풀을 심어 그럴듯한 값을 보여준다. 요청받지 않은 기능이고, 가짜 값이 화면에 뜨는 상태를 만든다 |

### Q3. `totalPool` DTO 설명의 낡은 문장을 같이 고치나

`betting-event-detail.response.dto.ts`의 `totalPool` 설명이 *"접수(QUEUED) 베팅을 포함"*
이라고 적고 있으나 코드(`POOLED_BET_STATUSES = [CONFIRMED]`)는 확정만 센다. 이 티켓이 바로
그 문단 옆(`oddsBp` 설명)을 고치므로 **같이 고치는 것을 권한다.** 범위를 엄격히 지키려면
별도 티켓으로 넘길 수도 있다.

### Q4. 브랜치 — 완료

`develop`을 pull(`42a486e` → `405a63c`, 315·329·349·353·297 머지분 포함)하고
`feature/S15P21A503-317-preview-odds-api`를 그 위에서 땄다. Q1~Q3 확정 후 구현을 시작한다.

작업 트리에 남의 변경이 있다 — `contracts/deployments/31337.json`(수정) ·
`docs/plan/backend/S15P21A503-205-my-page-history-api.md`(미추적). 건드리지 않는다.
