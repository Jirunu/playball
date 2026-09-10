# [S15P21A503-370] Amoy 베팅 전송 여유 시간 산정 — 결과 문서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-370](https://ssafy.atlassian.net/browse/S15P21A503-370) — `[BE] Amoy 베팅 전송 여유 시간 산정` |
| **브랜치** | `chore/S15P21A503-370-amoy-bet-send-margin` (기준 `4dd737f`) |
| **계획서** | [`docs/plan/backend/S15P21A503-370-amoy-bet-send-margin.md`](../../plan/backend/S15P21A503-370-amoy-bet-send-margin.md) |
| **담당** | 이예준 · SP 3 · 우선순위 Medium · 레이블 `BE` |
| **에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |

> **한 줄 결과** — Amoy 전송 소요를 **약 2.0초**로 실측하고, 꼬리를 흡수하는 10배 마진으로
> **`CLOSE_MARGIN_SECONDS=45` · `RELAYER_EXPIRY_MARGIN_SECONDS=20`** 을 정했다.
> 두 값 사이의 부등식을 **부팅 시점에 강제**해, 어기면 조용히 베팅이 사라지던 조합을 막았다.
> **Amoy 에 새 트랜잭션을 하나도 보내지 않고** 측정했다.

---

## §0 개념 정리 — 이 문서에 계속 나오는 두 마진

처음 보는 사람은 이름이 비슷한 두 값에서 막힌다. 먼저 잡고 간다.

| 값 | 무엇을 정하나 | 누가 보나 |
|---|---|---|
| **`CLOSE_MARGIN_SECONDS`** | **화면 마감 = `closesAt` − 이 값**<br>온체인 마감(`closesAt`)보다 이만큼 **일찍** 화면을 닫는다 | 접수 API · 목록/상세 API · 릴레이어 |
| **`RELAYER_EXPIRY_MARGIN_SECONDS`** | 서명 만료(`deadline`)가 이만큼도 안 남았으면 **버린다** | 릴레이어 워커 · **접수 API** |

**왜 일찍 닫는가.** 사용자가 누른 베팅은 곧바로 체인에 가지 않는다. 릴레이어가 여러 건을 모아
배치 트랜잭션 하나로 보낸다. `closesAt` 직전에 받아 주면 그 배치가 체인에 닿기 전에 마감을 넘겨
**컨트랙트가 전부 거절한다.** 화면을 먼저 닫는 것이 그 여유다.

**서명 만료는 무엇인가.** 접수 시 서버가 EIP-712 서명 재료를 발급하며 `deadline` 을 박는다
(`min(지금 + 600초, closesAt)`). 그 시각을 넘긴 서명은 컨트랙트가 받지 않는다.

> 🔴 **두 번째 값은 이름과 달리 릴레이어 전용이 아니다.** 접수 API 의 `assertDeadline`
> ([`bets.service.ts:844-863`](../../../be/src/modules/bets/bets.service.ts))도 같은 값을 보고
> 400 을 낸다. 이 사실이 §3 의 부등식을 만든다.

---

## §1 구조 — 무엇이 어디에 바뀌었나

```
be/
├── .env.example                          Amoy 두 값 확정 + 블록 타임 정정 + 이중 역할 명시
├── src/common/config/
│   ├── env.schema.ts                     🔴 교차 검증 refine 추가 · 낡은 네트워크명 2곳 정정
│   └── env.schema.spec.ts                교차 검증 7건 · 기존 단정 1건 뒤집음
├── src/relayer/relayer.service.spec.ts   만료 기준선 경계 1건
└── test/bet-placement.e2e-spec.ts        화면 열림 중 400 부재 1건
docs/
├── plan/backend/S15P21A503-370-…md       (계획서 — C2-API 유도 정정 포함)
└── result/backend/S15P21A503-370-…md     (이 문서)
```

**동작하는 코드는 `env.schema.ts` 의 refine 하나뿐이다.** 나머지는 설정 기본값·문서·테스트다.

---

## §2 측정 — Amoy 에 아무것도 보내지 않고 쟀다

### 2-1. 이미 있던 것으로 충분했다

`app_amoy` DB 에 [368](https://ssafy.atlassian.net/browse/S15P21A503-368) 왕복의 원본 행이
남아 있었다. 빠진 것은 **"그 트랜잭션이 몇 시에 블록에 들어갔는가"** 하나뿐이었고,
그건 `eth_getBlockByNumber` 로 **개인키 없이** 읽을 수 있다.

| 구간 경계 | 출처 |
|---|---|
| 접수 | `bets.createdAt` |
| 배치 편성 | `tx_batches.createdAt` |
| 브로드캐스트 성공 | `tx_batches.submittedAt` |
| **블록 포함** | `eth_getBlockByNumber(blockNumber).timestamp` ← 읽기 전용 RPC |
| 인덱서 관측 | `chain_events.observedAt` |
| 확정 | `bets.updatedAt` |

이 티켓이 새 Amoy 트랜잭션을 하나도 만들지 않은 이유다. 개인키는 배포된 컨트랙트의
admin/minter/relayer 권한 그 자체라, 필요 없으면 안 꺼내는 편이 낫다.

### 2-2. 🔴 Amoy 블록 타임은 1.0초다 — 문서가 2초라고 적고 있었다

368 표본 구간과, 검증 시점의 최근 20구간을 각각 쟀다.

| 대상 | 결과 |
|---|---|
| 368 표본 4구간 (10·17·11·19 블록) | 각각 10s · 17s · 11s · 19s — **전부 1.00 s/블록** |
| 검증 시점 최근 20구간 (`47181779~47181799`) | 간격 전부 `1` — 평균 1.00s · 최소 1s · 최대 1s |

`be/.env.example` 과 368 결과 문서가 "블록 타임이 2초" 라고 적고 있었다.
**결론(반영 10~15초)은 우연히 맞지만 근거가 틀렸다.**

지연을 성분으로 나누면 이렇다.

```
블록 포함 → bets.CONFIRMED  ≈ 7.4s
  ├── CHAIN_CONFIRMATIONS(5) × 1초 블록  =  5s    ← 확정 대기
  └── INDEXER_POLL_MS 폴링 대기          ≈ 2.4s   ← 나머지
```

이 오해를 두면 다음 사람이 반영이 느릴 때 `CHAIN_CONFIRMATIONS` 를 건드린다.
**그건 지연의 주된 성분이 아니다.**

### 2-3. 베팅 경로 — 접수에서 확정까지 (n=2)

블록 타임스탬프는 초 단위라 "블록 포함" 구간에 ±1초 오차가 있다.

| 구간 | 표본1 | 표본2 | 무엇이 지배하나 |
|---|---|---|---|
| 접수 → 배치 편성 | 5.267s | 7.938s | `RELAYER_POLL_MS`(3s) + `RELAYER_MAX_WAIT_MS`(5s) |
| **편성 → 브로드캐스트 성공** | **1.310s** | **1.094s** | 서명 + `eth_sendRawTransaction` |
| **브로드캐스트 → 블록 포함** | **≈0.76s** | **≈0.70s** | 1초 블록에 곧바로 실림 |
| 블록 포함 → 인덱서 관측 | 7.455s | 7.341s | 확정 5블록 + 폴링 |
| 관측 → `bets.CONFIRMED` | 0.008s | 0.005s | 같은 트랜잭션 |
| **접수 → 확정 합계** | **14.798s** | **17.079s** | |

### 🔴 2-4. 마진 산정에 쓰이는 것은 굵게 칠한 두 구간뿐이다

**약 2.0초**다 (2.07 / 1.79).

나머지를 섞으면 안 된다.

- **접수 → 편성**(5~8초)은 폴링 대기다. 그 사이 베팅은 안전하게 `QUEUED` 로 있고, 만료 판정은
  **매 틱 다시** 돈다. 마진이 이 시간을 덮을 필요가 없다.
- **포함 → 관측**(7.4초)은 인덱서 반영이다. 트랜잭션은 이미 체인에 들어갔다. **전송 성패와 무관하다.**

전체 14.8초를 기준으로 마진을 잡으면 **7배 과대 산정**한다.

### 2-5. 충전(민팅) 경로 — 참고값 (n=2)

티켓이 분리 측정을 요구해 기록한다. 두 마진 산정에는 쓰이지 않는다.

| 구간 | 표본1 | 표본2 |
|---|---|---|
| 충전 요청 → mint 블록 포함 | 2.44s | 2.81s |
| 포함 → 인덱서 관측 | 6.38s | 5.19s |
| 관측 → `COMPLETED` | 3.07s | 2.80s (`MINT_FINALITY_POLL_MS` 3s) |
| **요청 → 완료 합계** | **11.886s** | **10.800s** |

> 충전 **API 응답 시간**은 이 값과 무관하다. 선반영(Soft)은 체인을 기다리지 않는다.

---

## §3 경계 조건 — 측정값을 그냥 쓰지 않았다

값을 "실측 × 안전계수" 로만 정하면 **왜 그 숫자인지** 가 남지 않는다. 코드에서 부등식을 유도했다.

### 3-1. 릴레이어 한 틱의 순서가 근거다

`relayer.service.ts` `processBatches`, `RELAYER_POLL_MS` 마다:

```
① expireStaleBets        deadline ≤ now + expiryMargin  →  REJECTED + 예약 해제
② closeExpiredEvents     closesAt ≤ now + closeMargin   →  OPEN → CLOSED
③ drainClosedEventsBatches   CLOSED 이벤트 잔여 건을 조건 무시하고 강제 제출
④ recoverStaleSubmittedBatches
⑤ planAndSubmitBatch     건수(20) 또는 대기(5s) 충족 시 제출
```

**①이 ③보다 먼저 돈다.** 이 한 줄이 아래 C2 를 만든다.

### 3-2. C3 — 만료를 통과한 건은 `deadline` 전에 채굴돼야 한다

①을 통과한 건은 같은 틱 ③·⑤에서 전송될 수 있다.

```
RELAYER_EXPIRY_MARGIN_SECONDS ≥ 편성 + 브로드캐스트 + 블록 포함 = 약 2.0s
```

### 3-3. 🔴 C2 — 강제 플러시 대상이 그 직전에 만료되면 안 된다

화면 마감 시점은 `now ≈ closesAt − closeMargin` 이고, 그 이벤트 잔여 베팅의 `deadline` 은
최대 `closesAt` 이다. ①을 통과하려면:

```
closesAt > (closesAt − closeMargin) + expiryMargin
⇔ CLOSE_MARGIN_SECONDS > RELAYER_EXPIRY_MARGIN_SECONDS
```

**어기면 ③이 밀어낼 건을 ①이 먼저 거절한다.** 마감 직전 베팅이 통째로 사라지는데,
로그에는 `DEADLINE_EXPIRED` — 즉 **"정상 만료"** 로만 남는다.

### 3-4. C2-API — 같은 부등식이 오류의 설명 가능성을 지킨다

접수 요청 한 번에 **두 관문**이 걸린다. `deadline = closesAt` 인 마감 임박 건 기준:

```
(a) assertOpen     : now_submit < closesAt − CLOSE_MARGIN_SECONDS         → 409 BET_EVENT_CLOSED
(b) assertDeadline : now_submit < closesAt − RELAYER_EXPIRY_MARGIN_SECONDS → 400 VALIDATION_FAILED
```

`closeMargin > expiryMargin` 이면 **(a)가 항상 더 엄격**해서 (b)는 절대 먼저 걸리지 않는다.
뒤집히면 구간 `[closesAt − expiryMargin, closesAt − closeMargin)` 이 생기고, 그 안에서는

> 화면에는 "베팅 가능" 이 떠 있는데, 누르면 **"입력값이 올바르지 않습니다"(400)** 가 돌아온다.

사용자도 개발자도 원인을 짚을 수 없다. 부등식이 이 구간을 **공집합**으로 만든다.

> ⚠️ **계획서의 최초 C2-API 유도는 틀렸고 구현 중 코드로 확인해 고쳤다.**
> "두 마진의 차이(25초)가 사용자 지갑 서명 체류 시간" 이라고 적었는데, `assertOpen` 이
> **접수 시점에도** 걸린다는 것(`bets.service.ts:702`)을 빠뜨린 유도였다. 실제 서명 예산은
> `(closesAt − closeMargin) − 발급시각` 이고 **두 마진의 차이와 무관하다.**
> 마진을 45 로 올리면 서명 창이 늘어나는 게 아니라 **마지막 베팅 가능 시각이 45초 전으로 당겨진다.**
> 결론(부등식 필요)과 refine 도입은 그대로 유효하다.

---

## §4 코드 — 무엇을 왜 그렇게 썼나

### 4-1. 산정값 — `45` / `20`

| 값 | 실측 소요 | 채택 | 배수 |
|---|---|---|---|
| `RELAYER_EXPIRY_MARGIN_SECONDS` | ≈2.0s | **20** | 10× |
| `CLOSE_MARGIN_SECONDS` | ≈6.4s (감지 3s + 2배치 2.4s + 포함 1s) | **45** | 7× |

**10배를 잡는 근거는 평균이 아니라 꼬리다.** 공개 RPC 는 레이트리밋과 일시 장애가 있고,
감사 [352](https://ssafy.atlassian.net/browse/S15P21A503-352)의 `CHN-02`·`CHN-03` 이
그 실패가 **"온체인 되돌림"으로 오분류**된다고 지적했다. 마진이 그 꼬리를 흡수하는 유일한 수단이다.

비대칭을 보라.

| 방향 | 비용 |
|---|---|
| 크게 잡으면 | 화면 마감이 실제 마감보다 45초 이르다 |
| 작게 잡으면 | **마감 직전 베팅이 조용히 사라진다** |

### 4-2. `be/.env.example`

Amoy 절의 빈 자리를 채웠다. 이 파일이 이 티켓을 이름으로 지목하며 기다리고 있었다.

```bash
# CLOSE_MARGIN_SECONDS=45
# RELAYER_EXPIRY_MARGIN_SECONDS=20
```

값만 넣지 않고 **왜 실측의 10배인지**(꼬리)와 **비대칭**을 함께 적었다.
숫자만 있으면 다음 사람이 "과하다" 며 줄인다.

블록 타임 서술도 고쳤다(§2-2). 릴레이어 절에는 이 값이 **접수 API 도 본다**는 이중 역할을 추가했다.

### 4-3. `env.schema.ts` — 교차 검증 refine

```ts
.refine((e) => e.CLOSE_MARGIN_SECONDS > e.RELAYER_EXPIRY_MARGIN_SECONDS, {
  message:
    'CLOSE_MARGIN_SECONDS 는 RELAYER_EXPIRY_MARGIN_SECONDS 보다 커야 합니다 ' +
    '— 어기면 화면 마감 시점의 강제 플러시 대상이 그 직전 틱에 만료 거절되고, ' +
    '화면은 열려 있는데 접수만 400 이 나는 구간이 생깁니다',
});
```

**왜 주석이 아니라 부팅 차단인가.** 이 조합은 **각 값을 따로 보면 전부 정상**이다.
`CLOSE_MARGIN_SECONDS=10` 도 유효하고 `RELAYER_EXPIRY_MARGIN_SECONDS=20` 도 유효한데,
둘을 같이 넣으면 마감 직전 베팅이 사라진다. 필드 단위 검증으로는 잡을 수 없고, 런타임에는
**"정상 만료" 로그만 남아** 사후에도 안 보인다. 부팅이 유일한 관문이다.

**등호를 허용하지 않았다.** 같으면 경계에서 갈리는 방향이 정해지지 않는다.

낡은 참조 두 곳도 고쳤다 — 존재하지 않는 네트워크를 안내하고 있었다.

| 위치 | 전 | 후 |
|---|---|---|
| `CLOSE_MARGIN_SECONDS` 부팅 실패 메시지 | `로컬 15 / Sepolia 60` | `로컬 15 / Amoy 45` |
| `CHARGE_REMINT_AFTER_MINUTES` JSDoc | `Sepolia(블록 12초 × 확정 5)` | `Amoy(블록 1초 × 확정 5)` |

### 4-4. 🔴 기존 단정 하나를 뒤집었다

`env.schema.spec.ts` 에 이런 테스트가 있었다.

```ts
it('0 은 허용한다 — 여유 없이 마감하는 설정이 유효하다', () => { … });
```

**refine 이 이제 이 조합을 막는다**(0 > 10 이 거짓). 테스트를 통과시키려고 refine 을 약화하지 않고,
**단정을 뒤집고 이유를 적었다.**

여유가 0 이면 화면 마감과 온체인 마감이 같은 순간이고, 그 시점에 도는 강제 플러시가 만드는
트랜잭션은 **언제나 `closesAt` 이후 블록에 실린다.** 컨트랙트가 전부 거절한다.
옛 단정은 온체인 경로를 보지 않은 판단이었다.

필드의 `min(0)` 은 그대로 뒀다 — **값 하나만 보면 0 이 틀렸다고 말할 수 없다. 틀린 것은 조합이다.**

---

## §5 검증 결과

계획서 §6 의 9단계를 모두 실행했다.

| # | 단계 | 결과 |
|---|---|---|
| **1** | 블록 타임 재확인 (최근 20구간, 읽기 전용 RPC) | ✅ 간격 **전부 1초** — 특정 구간의 우연이 아님 |
| **2** | 368 표본 보강 (DB + 블록 타임스탬프) | ✅ §2-3 표 산출 |
| **3** | C2 부등식 `45 > 20` | ✅ |
| **4** | C3 경계 — `expireStaleBets` 질의 형태 | ✅ `deadline: { lte: now + 10s }` 단언 |
| **5** | C2-API — 화면 열림 중 400 부재 (e2e) | ✅ 201 |
| **6** | refine 거부 스펙 | ✅ 신규 7건 |
| **7** | 강제 플러시 경로 | ✅ `relayer.integration-spec.ts:429` (실 DB) 통과 |
| **8** | 회귀 `pnpm test` | ✅ shared **51** · be 단위 **792** · e2e **686** (29 skipped, 6 todo) |
| **9** | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | ✅ 0 · 0 · violations 0 (266 modules / 1,100 deps) |

테스트는 **+9건** 늘었다 (단위 784→792, e2e 685→686).

### 5-1. 실패를 먼저 본 것

refine 을 넣은 직후 **5건이 실패했다.** 두 가지를 알려 줬다.

1. **zod 4 에서 `.refine(check, fn)` 의 함수형 두 번째 인자가 먹지 않는다.** 값을 끼워 넣은
   메시지를 쓰려다 메시지가 통째로 누락됐다. 파일의 다른 refine 7개와 같은 정적 `message:` 로 통일했다.
2. **`CLOSE_MARGIN_SECONDS: '0'` 단정이 실제로 깨졌다**(§4-4). 예상한 실패였고, 그 실패가
   refine 이 의도대로 문다는 증거다.

### 5-2. 영향 범위를 먼저 확인했다

refine 은 **모든 부팅 경로**를 지난다. 전 저장소에서 두 값의 설정 지점을 훑었다.

| 위치 | 조합 | 판정 |
|---|---|---|
| `be/.env.test` | 15 / (기본 10) | ✅ |
| `be/.env.example` 로컬 | 15 / (기본 10) | ✅ |
| `be/.env.example` Amoy | 45 / 20 | ✅ |
| `relayer.integration-spec.ts` | 15 / 10 | ✅ |
| `env.schema.spec.ts` `BASE` | 15 / (기본 10) | ✅ |
| `chain.module.spec.ts` · `admin-tx.module.spec.ts` · `relayer-tx.module.spec.ts` | 15 / (기본 10) | ✅ |
| `env.schema.spec.ts` `0 은 허용한다` | **0 / 10** | ❌ → 단정 뒤집음 |

---

## §6 아직 안 끝난 것 / 남은 위험

### 6-1. 완료 기준 대조

| 티켓 완료 기준 | 상태 |
|---|---|
| 측정 조건·표본 기록 | ✅ §2 |
| **지연 분포** | ⚠️ **분포가 아니다. n=2 다** — 아래 6-2 |
| Amoy 적용값 산정 | ✅ 45 / 20 (§4-1) |
| 경계 검증 | ✅ §3 부등식 유도 + §5 검증 4·5·6 |
| 로컬값을 그대로 쓰지 않음 | ✅ 15/10 → 45/20 |

### 6-2. 🔴 n=2 는 분포가 아니다

**표본이 둘뿐이고, 둘 다 조건이 좋았다.**

- 1건짜리 배치였고 대기열이 비어 있었다 — `RELAYER_BATCH_SIZE` 20 이 찬 상황은 관측되지 않았다
- 혼잡·레이트리밋 구간이 없었다. `CHN-02` 가 지적한 경로를 밟지 않았다
- 강제 플러시(`drainClosedEventsBatches`)는 **로컬 통합 테스트로만** 확인했다. Amoy 실체인에서는 한 번도 돌지 않았다

**그래서 §3 을 분포가 아니라 부등식으로 세웠다.** 표본은 "어느 자릿수인가" 만 알려주면 되고,
2.0초가 20초 마진 안에 들어간다는 판단에는 n=2 로 충분하다. 다만 **최댓값을 모른다** — 10배 마진은
그 무지에 대한 값이지 측정된 상한이 아니다.

### 6-3. 실행하지 못한 검증

| 항목 | 상태 |
|---|---|
| Amoy 실체인 재현 | ❌ 개인키가 필요하다. 이 티켓은 값 산정이 완료 기준이다 |
| 레이트리밋 상황의 전송 소요 | ❌ 재현하지 않았다. 마진의 근거가 되는 꼬리를 **측정한 적이 없다** |
| 배치가 가득 찬(20건) 상황의 드레인 소요 | ❌ 로컬 단위/통합 테스트의 논리 확인까지만 |
| `45` 가 시연에서 체감상 괜찮은지 | ❌ 마감 45초 전에 화면이 닫힌다. **[371] 리허설에서 봐야 한다** |

### 6-4. 남은 위험

1. **`45` 는 넉넉하지만 공짜가 아니다.** 마지막 베팅 가능 시각이 마감 45초 전이다.
   시연에서 "아직 시간 남았는데 왜 막히지" 가 나오면 이 값이다.
2. **refine 이 등호를 막는다.** 앞으로 두 값을 같게 두려는 설정은 **부팅이 실패**한다.
   의도한 동작이지만, 모르는 사람에게는 갑작스러운 부팅 실패로 보인다 — 메시지에 이유를 담았다.
3. **`RELAYER_POLL_MS`(3s)를 계산에 넣지 않았다.** C2 의 엄밀한 형태는
   `closeMargin > expiryMargin + RELAYER_POLL_MS/1000` 이다(②가 폴링 주기만큼 늦게 돌 수 있다).
   45 > 20 + 3 = 23 이라 현재 값은 안전하고, 로컬 15 > 10 + 3 = 13 도 통과한다.
   **refine 은 계획서대로 `>` 만 검사한다** — 더 좁히는 것은 감사 §9 티켓 8(env 교차 검증)의 몫으로 남긴다.
4. **`FEBE-` 재대조 필요** — 감사 이후 `fe/src` 가 늘었고, 화면이 `displayClosesAt` 을 어떻게
   쓰는지는 이 티켓에서 보지 않았다.

### 6-5. 손대지 않은 드리프트 (보고만 한다)

- **`packages/test-vectors/betting/acceptance.json:39`** 의 `closeMarginNote` 에도
  `"로컬 15 / Sepolia 60"` 이 남아 있다. `env.schema.ts` 와 같은 종류의 낡은 참조다.
  **contracts 와 공유하는 픽스처라 요청 없이 건드리지 않았다.**
- **`docs/result/backend/S15P21A503-368-amoy-backend-integration.md:370`** 의 "블록 타임 2초".
  계획서 Q2 권고대로 **이력 문서는 고치지 않았다.** 정정 근거는 이 문서 §2-2 에 있다.

### 6-6. 이 티켓에서 하지 않은 것

- `be/.env` 를 Amoy 로 전환 (ADR-0003 — 일상 개발은 로컬 hardhat)
- 새 Amoy 트랜잭션 발행
- `SIGNATURE_TTL_SECONDS`(600) · `CHAIN_CONFIRMATIONS`(5) · `RELAYER_POLL_MS` 조정
- 후속 티켓 생성
