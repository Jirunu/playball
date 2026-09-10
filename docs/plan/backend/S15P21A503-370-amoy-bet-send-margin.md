# [S15P21A503-370] Amoy 베팅 전송 여유 시간 산정 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-370](https://ssafy.atlassian.net/browse/S15P21A503-370) — `[BE] Amoy 베팅 전송 여유 시간 산정` |
| **브랜치** | `chore/S15P21A503-370-amoy-bet-send-margin` (기준 `4dd737f`) |
| **담당** | 이예준 · SP 3 · 우선순위 Medium · 레이블 `BE` |
| **에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **관련** | [366](https://ssafy.atlassian.net/browse/S15P21A503-366) 배포 시 "실측 필요" 로 넘긴 값 · [368](https://ssafy.atlassian.net/browse/S15P21A503-368) 왕복 실증 데이터의 출처 · [352](https://ssafy.atlassian.net/browse/S15P21A503-352) 감사(`CHN-02` 레이트리밋 오분류) |

### 완료 기준 (티켓 원문)

> 측정 조건·표본·지연 분포를 기록하고 `min(경기 마감, 서명 만료)` − 전송 여유 정책의 **Amoy 적용값을 산정·경계 검증**한다.
> **로컬 테스트값을 그대로 운영값으로 사용하지 않는다.**

---

## §1. 왜 이 작업이 필요한가

`be/.env.example` 이 이 티켓을 이름으로 지목하며 **값을 비워 둔 채 기다리고 있다.**

```bash
# be/.env.example:208-210  (Amoy 전환 절)
# 아래 두 값은 로컬 값을 그대로 쓰지 않는다 — S15P21A503-370 이 Amoy 지연을 실측해 정한다.
# CLOSE_MARGIN_SECONDS=
# RELAYER_EXPIRY_MARGIN_SECONDS=
```

두 값이 비어 있으면 무슨 일이 나는가.

- `CLOSE_MARGIN_SECONDS` 는 **기본값이 없다**(`env.schema.ts:151-157`). 안 넣으면 **부팅이 실패**한다 — 이건 그나마 소리가 난다.
- `RELAYER_EXPIRY_MARGIN_SECONDS` 는 기본값 10이 있다. **로컬 값이 조용히 Amoy 에 적용된다.**

그리고 이 두 값이 틀리면 **에러 없이 베팅이 사라진다.** 너무 작으면 마감 직전 베팅이 체인에 닿기 전에 컨트랙트가 거절하고, 너무 크면 "화면은 마감인데 체인은 한참 열려 있는" 구간이 길어진다. 둘 다 시연 당일에야 드러난다.

---

## §2. 현재 상태 — 값이 실제로 무엇을 하는가

### 2-1. 두 마진의 정의

| 값 | 정의 | 적용 코드 |
|---|---|---|
| `CLOSE_MARGIN_SECONDS` | **화면 마감 = `closesAt` − 이 값** | `bets.service.ts:748-751` · `relayer.service.ts:338-346` |
| `RELAYER_EXPIRY_MARGIN_SECONDS` | ① `deadline ≤ now + 이 값` 인 대기 건을 **워커가 만료 거절**<br>② `deadline ≤ now + 이 값` 인 접수 요청을 **API 가 400 거절** | `relayer.service.ts:284-295`<br>`bets.service.ts:844-863` (`assertDeadline`) |

서명 만료는 `resolveDeadline` 이 `min(now + 600초, closesAt)` 으로 정한다(`bets.service.ts:822-827`).
`SIGNATURE_TTL_SECONDS = 600` 은 **환경변수가 아니라 상수**다 — 이 티켓의 대상이 아니다.

🔴 **`RELAYER_EXPIRY_MARGIN_SECONDS` 는 워커뿐만 아니라 HTTP API 접수 계층에서도 쓰인다.**
`bets.service.ts:847` 의 `assertDeadline` 이 접수 시점에 `deadline ≤ now + expiryMargin` 을 검사해 `400 VALIDATION_FAILED` 로 거부한다. 즉, 이 값은 **"워커의 대기 건 만료 기준"이자 "API 접수의 서명 유효성 하한"**이라는 이중 역할을 한다.

### 2-2. 릴레이어 한 틱의 순서 — 이 순서가 산정의 근거다

`relayer.service.ts:92-106`, `RELAYER_POLL_MS` (기본 3000ms) 마다:

```
① expireStaleBets(now)          deadline ≤ now + expiryMargin  →  REJECTED + 예약 해제
② closeExpiredEvents(now)       closesAt ≤ now + closeMargin   →  OPEN → CLOSED
③ drainClosedEventsBatches()    CLOSED 이벤트 잔여 건을 0 될 때까지 강제 제출 (최대 50회)
④ recoverStaleSubmittedBatches  180초 이상 SUBMITTED 인 배치 점검
⑤ planAndSubmitBatch(now)       건수(20) 또는 대기(5000ms) 조건 충족 시 제출
```

🔴 **①이 ③보다 먼저 돈다.** 화면 마감 시점의 강제 플러시 대상이 그 직전에 만료 거절될 수 있다는 뜻이고,
이것이 뒤의 §4 경계 조건 **C2** 를 만든다.

### 2-3. 지금 들어 있는 값

| 값 | 로컬(31337) | Amoy(80002) | 근거 |
|---|---|---|---|
| `CHAIN_CONFIRMATIONS` | 0 | **5** | `.env.example:26,197` |
| `INDEXER_POLL_MS` | 3000 | 3000 | 기본값 |
| `RELAYER_POLL_MS` | 3000 | 3000 | 기본값 |
| `RELAYER_BATCH_SIZE` | 20 | 20 | 기본값 |
| `RELAYER_MAX_WAIT_MS` | 5000 | 5000 | 기본값 |
| `CLOSE_MARGIN_SECONDS` | 15 | **미정** | ← 이 티켓 |
| `RELAYER_EXPIRY_MARGIN_SECONDS` | 10 | **미정** | ← 이 티켓 |

---

## §3. 실측 — 368 표본을 블록 타임스탬프로 보강했다

### 3-1. 🔴 새 트랜잭션 없이 측정할 수 있다

`app_amoy` DB 에 **368 왕복의 원본 행이 그대로 남아 있다.** 여기에 없는 것은 "그 tx 가 몇 시에 블록에 들어갔는가" 하나뿐인데, 그건 **읽기 전용 RPC 로 지금 채울 수 있다.**

| 무엇 | 어디서 |
|---|---|
| 접수 시각 | `bets.createdAt` |
| 배치 편성 시각 | `tx_batches.createdAt` |
| 브로드캐스트 성공 시각 | `tx_batches.submittedAt` |
| **블록 포함 시각** | `eth_getBlockByNumber(blockNumber).timestamp` ← **RPC, 키 불필요** |
| 인덱서 관측 시각 | `chain_events.observedAt` |
| 확정 시각 | `bets.updatedAt` |

**개인키가 필요 없다.** 계획 단계에서 이미 이 조합으로 아래 표를 만들었다.

### 3-2. 🔴 Amoy 블록 타임은 1.0초다 — 문서가 2초라고 적고 있다

측정한 6개 블록의 타임스탬프에서 **간격이 정확히 블록 수와 같다.**

| 구간 | 블록 수 | 초 | 초/블록 |
|---|---|---|---|
| 47114924 → 47114934 | 10 | 10 | **1.00** |
| 47114934 → 47114951 | 17 | 17 | **1.00** |
| 47115348 → 47115359 | 11 | 11 | **1.00** |
| 47115359 → 47115378 | 19 | 19 | **1.00** |

그런데 두 문서가 2초라고 적고 있다.

- `be/.env.example:196` — "블록 타임이 2초라 5 면 이벤트 반영까지 약 10~15초 걸린다"
- `docs/result/backend/S15P21A503-368-amoy-backend-integration.md:370` — 같은 문장

**결론(반영 10~15초)은 우연히 맞지만 근거가 틀렸다.** 실제 지연의 주된 성분은 확정 대기(5블록 = 5초)가 아니라 **인덱서 폴링(최대 3초)과 그 뒤 처리**다. 이 오해를 두면 다음 사람이 `CHAIN_CONFIRMATIONS` 를 올려 지연을 설명하려 든다.

### 3-3. 베팅 경로 — 접수에서 확정까지 (n=2)

블록 타임스탬프는 **초 단위**라 "블록 포함" 구간에는 ±1초 오차가 있다.

| 구간 | 표본1 | 표본2 | 비고 |
|---|---|---|---|
| 접수 → 배치 편성 | **5.267s** | **7.938s** | `RELAYER_POLL_MS` 3s + `RELAYER_MAX_WAIT_MS` 5s 가 지배 |
| 편성 → 브로드캐스트 성공 | **1.310s** | **1.094s** | 서명 + `eth_sendRawTransaction` |
| 브로드캐스트 → 블록 포함 | **≈0.76s** | **≈0.70s** | 1초 블록에 곧바로 실림 |
| 블록 포함 → 인덱서 관측 | **7.455s** | **7.341s** | `CHAIN_CONFIRMATIONS` 5 + `INDEXER_POLL_MS` 3s |
| 관측 → `bets.CONFIRMED` | 0.008s | 0.005s | 같은 트랜잭션 |
| **접수 → 확정 합계** | **14.798s** | **17.079s** | |

**전송 여유 산정에 쓰이는 것은 위 두 구간뿐이다** — 편성→브로드캐스트→포함 = **약 2.0s** (2.07 / 1.79).
그 아래 "포함 → 관측" 은 인덱서 반영 지연이지 전송 성패와 무관하다. **이 둘을 섞으면 마진을 7배 과대 산정한다.**

### 3-4. 충전(민팅) 경로 — 참고값 (n=2)

티켓이 "충전 응답·민팅 최종 확정" 도 분리 측정하라고 했다. 두 마진의 산정에는 쓰이지 않지만 기록한다.

| 구간 | 표본1 | 표본2 |
|---|---|---|
| 충전 요청 → mint 블록 포함 | 2.44s | 2.81s |
| 포함 → 인덱서 관측 | 6.38s | 5.19s |
| 관측 → `COMPLETED` | 3.07s | 2.80s (`MINT_FINALITY_POLL_MS` 3s) |
| **요청 → 완료 합계** | **11.886s** | **10.800s** |

> 충전 **API 응답**은 이 값과 무관하다 — 선반영(Soft)은 체인을 기다리지 않는다(`env.schema.ts:66`).

### 3-5. 이 표본의 한계

- **n=2 다.** 분포를 말할 수 없다. 최댓값도 모른다
- **둘 다 1건짜리 배치**였고 대기열이 비어 있었다. `RELAYER_BATCH_SIZE` 20 이 찬 상황, 드레인이 여러 번 도는 상황은 관측되지 않았다
- **혼잡·레이트리밋 구간이 없었다.** 감사 `CHN-02` 가 지적한 "공개 RPC 레이트리밋이 `CALL_EXCEPTION` 으로 굳는" 경로를 밟지 않았다
- 강제 플러시(`drainClosedEventsBatches`) 경로가 **한 번도 실행되지 않았다**

---

## §4. 경계 조건 — 값이 만족해야 하는 부등식

측정값을 그냥 쓰지 않고, 코드에서 유도한 조건에 넣는다.

### C1. 강제 플러시가 `closesAt` 전에 체인에 닿아야 한다

화면 마감에 `closeExpiredEvents` 가 `CLOSED` 로 바꾸고 `drainClosedEventsBatches` 가 잔여 건을 밀어낸다.
그 트랜잭션이 **`closesAt` 이전 블록에 실려야** 컨트랙트가 받는다.

```
CLOSE_MARGIN_SECONDS  ≥  RELAYER_POLL_MS(감지 지연, 최대 3s)
                       + ⌈대기건수 / RELAYER_BATCH_SIZE⌉ × (편성 + 브로드캐스트 ≈ 1.2s)
                       + 블록 포함(≈1s)
                       + 안전여유
```

드레인은 **순차 루프**다(`relayer.service.ts:396-437`). 배치가 늘면 시간이 선형으로 는다.

### C2. 🔴 플러시 대상이 그 직전 틱에 만료되면 안 된다

①이 ③보다 먼저 돈다(§2-2). 화면 마감 시점 `now ≈ closesAt − closeMargin` 에서,
`deadline = closesAt` 인 베팅이 ①을 통과하려면:

```
closesAt > (closesAt − closeMargin) + expiryMargin
⇔ CLOSE_MARGIN_SECONDS > RELAYER_EXPIRY_MARGIN_SECONDS
```

로컬 값 15 > 10 은 **여유가 5초뿐**이다. 두 값을 각각 정하면 이 관계가 깨질 수 있다.

### C2-API. 🔴 서명 유효 창(User Signing Window) — 마감 직전 사용자 접수가 400 거절되지 않아야 한다

`bets.service.ts:847` 의 `assertDeadline` 은 `deadline ≤ now_submit + expiryMargin` 이면 `400 VALIDATION_FAILED` 를 반환한다(§2-1).

> 🔴 **이 절의 최초 유도는 틀렸다. 구현 중 코드로 확인해 아래로 고쳤다.**
> 결론(부등식이 필요하다)과 §5-4 의 refine 도입은 그대로 유효하다. 성립하지 않는 것은
> **"두 마진의 차이가 사용자 서명 체류 시간" 이라는 해석**이다.

**빠뜨린 것: `assertOpen` 이 접수 시점에도 걸린다.**
`createBet` 은 `loadBettableEvent` 를 거치고 그 안에서 `assertOpen` 이 돈다(`bets.service.ts:702`).
그래서 제출 한 번에 **두 관문**이 함께 걸린다. `deadline = closesAt` 인 마감 임박 건 기준으로:

```
(a) assertOpen     : now_submit < closesAt − CLOSE_MARGIN_SECONDS         → 409 BET_EVENT_CLOSED
(b) assertDeadline : now_submit < closesAt − RELAYER_EXPIRY_MARGIN_SECONDS → 400 VALIDATION_FAILED
```

`closeMargin > expiryMargin` 이면 **(a)가 항상 더 엄격하다.** 45/20 으로 확인하면:

- `t_prep = closesAt − 50` 에 발급 → `deadline = closesAt`
- 24초 뒤 제출(`closesAt − 26`) → **(a)에 먼저 걸려 409 다.** 400 이 아니다.

따라서 사용자의 서명 체류 예산은 `(closesAt − closeMargin) − t_prep` 이고 **발급 시점이 정한다.**
두 마진의 차이와 무관하다. 그리고 마진을 45 로 올리면 서명 창이 늘어나는 것이 아니라
**마지막 베팅 가능 시각이 마감 15초 전에서 45초 전으로 당겨진다** — §4 말미가 이미 적은 그 비용이다.

### 그러면 이 부등식은 무엇을 사는가

**설명 불가능한 오류 구간을 없앤다.** `closeMargin ≤ expiryMargin` 이면 (b)가 (a)보다 엄격해져
구간 `[closesAt − expiryMargin, closesAt − closeMargin)` 이 생긴다. 그 안에서는

> 화면에는 "베팅 가능" 이라고 떠 있는데, 누르면 **"입력값이 올바르지 않습니다"(400)** 가 돌아온다.

사용자도 개발자도 원인을 짚을 수 없다. 부등식은 이 구간을 **공집합**으로 만들어, 마감으로 인한
거절이 언제나 409 `BET_EVENT_CLOSED` 하나로 나오게 한다.

**C2 와 C2-API 는 같은 부등식을 요구하지만 사는 것이 다르다.**
C2 는 *베팅 유실*을 막고, C2-API 는 *오류의 설명 가능성*을 지킨다.

### C3. 만료를 통과한 건은 `deadline` 전에 채굴돼야 한다

①을 통과한 건은 같은 틱 ③·⑤에서 전송될 수 있다. 그 건이 `deadline` 전에 실리려면:

```
RELAYER_EXPIRY_MARGIN_SECONDS  ≥  편성 + 브로드캐스트 + 블록 포함 + 안전여유
                               ≥  약 2.0s + 여유
```

**C3 을 만족하면 C1 의 드레인 구간도 자동으로 덮인다** — 같은 전송 경로이기 때문이다.

### 산정 후보 (검증 후 확정)

| 값 | 실측 소요 | 후보 | 배수 |
|---|---|---|---|
| `RELAYER_EXPIRY_MARGIN_SECONDS` | ≈2.0s | **20** | 10× |
| `CLOSE_MARGIN_SECONDS` | ≈3+2.4+1 = 6.4s (2배치 기준) | **45** | 7× |

**로컬(10 / 15)보다 크게 잡는 근거**는 지연 평균이 아니라 **꼬리**다. 공개 RPC 는 레이트리밋·일시 장애가 있고, 감사 `CHN-02`·`CHN-03` 이 그 실패가 **"온체인 되돌림"으로 오분류**된다고 지적했다. 마진은 그 꼬리를 흡수하는 유일한 수단이다.
반대 방향 비용은 "화면 마감이 실제 마감보다 45초 빠르다" 뿐이고, 시연에서 이는 문제가 되지 않는다.

---

## §5. 무엇을 할 것인가

### 5-1. `be/.env.example` — Amoy 절의 두 값을 채운다

```diff
  # 아래 두 값은 로컬 값을 그대로 쓰지 않는다 — S15P21A503-370 이 Amoy 지연을 실측해 정한다.
- # CLOSE_MARGIN_SECONDS=
- # RELAYER_EXPIRY_MARGIN_SECONDS=
+ # 🔴 두 값은 함께 움직인다 — CLOSE_MARGIN_SECONDS > RELAYER_EXPIRY_MARGIN_SECONDS 여야
+ #    화면 마감 시점의 강제 플러시 대상이 그 직전 틱에 만료 거절되지 않는다(370 §4 C2).
+ # (측정 근거는 docs/result/backend/S15P21A503-370-amoy-bet-send-margin.md)
+ # CLOSE_MARGIN_SECONDS=45
+ # RELAYER_EXPIRY_MARGIN_SECONDS=20
```

### 5-2. `be/.env.example` — 블록 타임 서술 정정

`:196` 의 "블록 타임이 2초" → **실측 1.0초**로 고치고, 반영 지연의 주된 성분이 확정 대기가 아니라 인덱서 폴링임을 밝힌다.

### 5-3. `be/src/common/config/env.schema.ts` — 낡은 참조 정정

1. `:151-157` 부팅 실패 에러 메시지 정정
   ```ts
   // 변경 전: error: 'CLOSE_MARGIN_SECONDS 는 필수입니다 (기본값 없음). 로컬 15 / Sepolia 60'
   // 변경 후: error: 'CLOSE_MARGIN_SECONDS 는 필수입니다 (기본값 없음). 로컬 15 / Amoy 45'
   ```
   **`Sepolia` 는 이 프로젝트에 없다.** Amoy(80002)로 옮겼다(ADR-0003 · 366). 부팅 실패 메시지가 존재하지 않는 네트워크를 안내하고 있다.

2. `:94` JSDoc 주석 정정
   ```ts
   // 변경 전: 로컬(즉시 채굴) / Sepolia(블록 12초 × 확정 5) 모두 30 을 쓴다.
   // 변경 후: 로컬(즉시 채굴) / Amoy(블록 1초 × 확정 5) 모두 30 을 쓴다.
   ```

3. `:75-76` `RELAYER_EXPIRY_MARGIN_SECONDS` JSDoc 주석 보강
   - 릴레이어 워커의 만료 거절뿐 아니라 `bets.service.ts:847` 의 `assertDeadline` API 접수 거절 기준(§2-1, §4 C2-API)으로도 사용됨을 명시.

### 5-4. `be/src/common/config/env.schema.ts` — 교차 검증 refine 추가 (감사 CMN-05 선행 반영)

```ts
.refine((e) => e.CLOSE_MARGIN_SECONDS > e.RELAYER_EXPIRY_MARGIN_SECONDS, {
  message:
    'CLOSE_MARGIN_SECONDS 는 RELAYER_EXPIRY_MARGIN_SECONDS 보다 커야 합니다 (C2/C2-API 불변식: 화면 마감 잔여 건 만료 및 마감 직전 서명 400 거절 방지)',
})
```

두 마진의 대소관계가 뒤집히거나 같아지면 **정상 오픈 경기에서 접수 400 에러 및 강제 플러시 전 만료 유실**이라는 조용한 치명적 결함이 발생한다(§4 C2, C2-API). 전수 감사 계획서(`S15P21A503-352`)의 `CMN-05` 과제를 이 티켓에서 선제 반영하여 안전성을 원천 보장한다.

### 5-5. 결과 문서

`docs/result/backend/S15P21A503-370-amoy-bet-send-margin.md` — 측정 조건·표본·구간별 분포·경계 조건 유도·C2-API 서명 유효 창 산정 근거.

---

## §6. 검증

| # | 단계 | 확인 방법 | 기대 |
|---|---|---|---|
| **1** | 블록 타임 재확인 | 최근 Amoy 블록 20개의 타임스탬프 간격 (읽기 전용 RPC) | 1.0초 근처. §3-2 가 특정 구간의 우연이 아님 |
| **2** | 표본 보강 | `app_amoy` 의 두 표본 재계산 + 최신 블록 기준 브로드캐스트 왕복 시간 관측 | §3-3 재현 |
| **3** | C2 부등식 | `45 > 20` | 통과 |
| **4** | C3 경계 | `expireStaleBets` 가 만드는 질의가 `deadline ≤ now + margin` 인지 단언 (실제 비교는 DB 가 하므로 **질의 형태**를 본다) | `lte`, 기준선 = `now + 10s` |
| **5** | C2-API | e2e: **화면이 열려 있는 동안에는 deadline 검사가 400 을 내지 않는다** — 마감으로 인한 거절은 언제나 409 하나 | 201 |
| **6** | 스키마 refine | `CLOSE_MARGIN_SECONDS <= RELAYER_EXPIRY_MARGIN_SECONDS` 주입 시 부팅 거부 스펙 | 단위 테스트 통과 |
| **7** | 강제 플러시 경로 | 로컬에서 `CLOSE_MARGIN_SECONDS` 를 작게 준 이벤트로 드레인 1회 실행 | `Force Flush` 로그 + 마감 전 체인 도착 |
| **8** | 회귀 | `pnpm test` | 기존 통과 유지 |
| **9** | 정적 검사 | `pnpm lint` · `pnpm typecheck` | 0 |

> 4·5·6·7 은 **로컬에서** 한다. Amoy 실행은 개인키가 필요해 담당자만 할 수 있고, 이 티켓의 완료 기준은 "값 산정 및 경계 검증" 이지 "Amoy 온체인 재현" 이 아니다.

---

## §7. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **`be/.env` 를 Amoy 로 바꾸기** | 424 가 격리했지만 로컬 개발 환경을 흔든다. ADR-0003 — 일상 개발은 로컬 hardhat |
| **새 Amoy 트랜잭션 발행** | 개인키가 필요하다. §3-1 대로 기존 표본 + 읽기 전용 RPC 로 충분하다 |
| `SIGNATURE_TTL_SECONDS`(600) 조정 | 상수이고 환경 무관하다(`bets.service.ts:63-66`). 이 티켓 범위 밖 |
| `CHAIN_CONFIRMATIONS` 재산정 | 366/368 이 5로 정했다. 전송 여유와 무관한 축(반영 지연)이다 |
| `RELAYER_POLL_MS`·`RELAYER_MAX_WAIT_MS` 조정 | 접수→편성 지연(5~8초)의 지배 성분이지만 **전송 성패와 무관**하다. 체감 개선은 별건 |
| 368 결과 문서의 "2초" 수정 | 머지된 이력 문서다 — §8 Q2 |

---

## §8. 열린 질문

### Q1. 산정값을 얼마로 할까

|  | A. **45 / 20** (권고) | B. 로컬과 같게 15 / 10 | C. 실측 밀착 20 / 10 |
|---|---|---|---|
| 근거 | 실측 2.0s + 공개 RPC 꼬리 흡수 | 변경 최소 | 실측 3~5배 |
| 마지막 베팅 가능 시각 | 마감 **45초** 전 | 마감 15초 전 | 마감 20초 전 |
| 위험 | 화면 마감이 45초 이르다 | 티켓이 금지한 "로컬값 그대로" | 레이트리밋 한 번에 마감 직전 베팅 전멸 |

- **권고: A.** 마진을 키우는 비용은 "화면이 조금 일찍 닫힌다" 뿐인데, 작을 때의 비용은 **조용한 베팅 유실**이다. 비대칭이 압도적으로 크다.

### Q2. `.env.example` 의 "블록 타임 2초" 만 고칠까, 368 결과 문서도 고칠까

- **권고: `.env.example` 만.** 결과 문서는 그 시점의 기록이고, 이 티켓의 결과 문서가 정정 근거를 남긴다. 368 문서를 고치면 "언제 무엇을 알았는가" 가 뭉개진다.

### Q3. `CLOSE_MARGIN_SECONDS > RELAYER_EXPIRY_MARGIN_SECONDS` 를 부팅 시 강제할까

- **권고: 강제한다 (5-4 refine 도입).** 감사 계획서(`S15P21A503-352`)의 `CMN-05` 과제와 정확히 일치하며, 부등식 위반 시 실패 모드가 조용한 오작동이므로 런타임 이전 부팅 시점에 차단하는 것이 소프트웨어 안전성 원칙에 부합한다. 구현 비용도 refine 1개 + 테스트 1건으로 매우 작다.

### Q4. 측정 표본을 더 확보할까

- **권고: 하지 않는다.** 새 표본은 Amoy 트랜잭션이고 담당자의 개인키가 필요하다. n=2 로는 분포를 말할 수 없지만, **§4 는 분포가 아니라 경계 부등식으로 값을 정한다.** 표본은 "어느 자릿수인가" 만 알려주면 되고 그 목적에는 충분하다.
- 결과 문서에 **"n=2, 분포 아님"** 을 명시하고, 시연 리허설(371)에서 강제 플러시 경로를 실제로 밟도록 넘긴다.

---

> ⛔ **여기서 멈춘다.** Q1~Q4 확인 후 코드 작업을 시작한다.
