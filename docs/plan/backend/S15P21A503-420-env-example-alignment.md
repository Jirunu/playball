# [S15P21A503-420] be·contracts 의 .env.example 불일치 정정 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-420](https://ssafy.atlassian.net/browse/S15P21A503-420) — `[BE] be·contracts 의 .env.example 불일치 정정` |
| **브랜치** | `chore/S15P21A503-420-env-example-alignment` (기준 `d373a3f`) |
| **담당** | 이예준 · SP 3 · 우선순위 Medium · 레이블 `BE` `INFRA` |
| **에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **관련** | [370](https://ssafy.atlassian.net/browse/S15P21A503-370) Amoy 값 산정 · [366](https://ssafy.atlassian.net/browse/S15P21A503-366) 죽은 faucet URL 유입 |

### 완료 기준

아래 8건이 정정되고, 양쪽 파일의 키 목록이 각각 **실제로 읽는 키**와 일치한다. 의도적으로 남긴 키는 이유를 주석에 적는다.

---

## 1. 왜 이 작업이 필요한가

`.env.example` 은 **신규 개발자가 처음 복사하는 파일**이다. 이 파일이 틀리면 틀린 설정이 그대로 복제되고, 환경변수는 대부분 조용히 오작동하기 때문에 원인을 찾기 어렵다.

지금 이 파일들은 세 종류로 어긋나 있다.

| 종류 | 무슨 일이 생기나 |
|---|---|
| 스키마에 있는데 예시에 없다 | 그 설정이 **존재한다는 것 자체를 모른다**. 전부 기본값이 있어 부팅은 되므로 아무도 눈치채지 못한다 |
| 예시에 있는데 읽는 코드가 없다 | 값을 채우고 기능을 기대하지만 **아무 일도 일어나지 않는다** |
| 파일이 자기 주석과 모순 | 주석을 믿으면 틀리고, 값을 믿으면 주석이 거짓말이 된다 |

---

## 2. 현재 상태 — 조사 결과

### 2-1. `be/.env.example` (5건)

| # | 위치 | 문제 |
|---|---|---|
| 1 | 11·16·17행 | `CHAIN_ID=31337` + `CHAIN_CONFIRMATIONS=5` 를 함께 배포하는데, 16행 주석이 *"로컬(31337): **0**"* 이라고 한다 |
| 2 | — | 스키마 선언 키 8개가 예시에 아예 없다 |
| 3 | 65·67·136행 | `CLOSE_MARGIN_SECONDS` 가 세 번 나오고, Amoy 용이라는 67행 값이 로컬과 **같은 15** 다 |
| 4 | 85·88행 | *"복구 루틴 폴링 주기 (ms). 생략하면 60000."* 주석이 그대로 중복 |
| 5 | 143행 | `KBO_SCRAPER_BASE_URL` 이 예시에만 있고 `env.schema.ts` 에는 없다 |

### 2-2. `contracts/.env.example` (3건)

| # | 위치 | 문제 |
|---|---|---|
| 6 | 50행 | `https://faucet.polygon.technology/` 는 **종료된 공식 faucet** 이다 |
| 7 | 56~59행 | `ETHERSCAN_API_KEY` 를 읽는 코드가 **전혀 없다** |
| 8 | 6행 | *"`.env.*` 규칙이 막으므로"* 라고 하는데 실제로 막는 것은 `.env` 규칙이다 |

`contracts` 코드가 `process.env` 로 읽는 키는 `AMOY_RPC_URL` · `AMOY_PRIVATE_KEY` · `AMOY_RELAYER_PRIVATE_KEY` **셋뿐**임을 확인했다.

---

## 3. 🔴 함정과 대응 — 코드 근거

### 3-1. 1번은 실제로 도달 가능한 함정이다

주석과 값이 다르다는 것만으로는 "사소한 문서 오류"로 보인다. 그런데 **공식 SETUP 문서를 그대로 따르면 그 함정에 빠진다.**

[`indexer.service.ts`](../../../be/src/indexer/indexer.service.ts) 의 계산은 이렇다.

```ts
const latest = await this.chain.getLatestBlockNumber();
const safeHead = latest - BigInt(this.confirmations);
if (safeHead <= 0n) return;          // ← 아무것도 하지 않고 나간다
```

그리고 [`docs/SETUP.md`](../../SETUP.md) 는 로컬 개발자에게 **`CHAIN_ADAPTER="rpc"` 로 로컬 hardhat 노드에 붙으라**고 안내하면서 `CHAIN_CONFIRMATIONS` 는 **언급하지 않는다**. 스키마 기본값도 `5` 다.

```ts
CHAIN_CONFIRMATIONS: z.coerce.number().int().min(0).default(5),
```

로컬 hardhat 은 트랜잭션이 있을 때만 블록을 만든다. 배포 직후 `latest` 는 한 자릿수이므로 `safeHead <= 0` 이 되어 **인덱서가 한 건도 처리하지 않는다.** 에러도 로그도 없다.

`CHAIN_ADAPTER=mock` 이어도 같다 — [`MockChainAdapter`](../../../be/src/clients/chain/adapters/mock-chain.adapter.ts) 의 `height` 는 `0n` 에서 시작한다.

**대응**: 예시 파일이 배포하는 조합(`CHAIN_ID=31337`)에 맞는 값(`0`)을 싣고, 테스트넷에서 반드시 올려야 한다는 것을 값 옆에 남긴다.

### 3-2. SETUP.md 에 별도의 오타가 있다 — 지금은 무해하지만 Amoy 에서 터진다

[`docs/SETUP.md:241`](../../SETUP.md) 이 존재하지 않는 키를 쓴다.

```env
CHAIN_CHAIN_ID="31337"        # ← 스키마의 키 이름은 CHAIN_ID 다
```

`env.schema.ts` 는 `.strict()` 가 아니라서 **모르는 키를 조용히 무시한다.** `CHAIN_ID` 는 `.default(31337)` 이므로 지금은 우연히 같은 값이 나와 아무 문제가 없다. 그러나 같은 안내를 Amoy 에 적용해 `CHAIN_CHAIN_ID="80002"` 를 쓰면 **`CHAIN_ID` 는 31337 로 남고**, 체인이 틀린 것을 아무도 알려주지 않는다. 368 이 바로 이 문서를 볼 것이다.

이 항목은 티켓 설명에 없다 — 조사 중 발견했다. [§7 열린 질문 Q3](#7-열린-질문) 에서 범위 포함 여부를 묻는다.

### 3-3. 8개 키에 값을 박아 넣지 않는다

전부 기본값이 있는 **튜닝 값**이다. 예시에 활성 상태로 박으면, 나중에 스키마 기본값을 바꿔도 예시를 복사한 환경은 낡은 값에 고정된다.

```ts
INDEXER_POLL_MS:               min(500)  default(3000)
INDEXER_BATCH_BLOCKS:          min(1)    default(500)
RELAYER_POLL_MS:               min(500)  default(3000)
RELAYER_BATCH_SIZE:            min(1) max(100) default(20)
RELAYER_MAX_WAIT_MS:           min(500)  default(5000)
RELAYER_EXPIRY_MARGIN_SECONDS: min(0)    default(10)
AI_TIMEOUT_MS:                           default(3000)
NODE_ENV:  'development' | 'test' | 'production'  default('development')
```

**대응**: 전부 **주석 처리**해서 넣고, 각 줄에 `생략하면 <기본값>` 을 적는다. 이미 `MINT_FINALITY_POLL_MS` 와 `CHARGE_RECOVERY_POLL_MS` 가 그 형식이므로 주변 스타일과 맞는다.

### 3-4. `RELAYER_EXPIRY_MARGIN_SECONDS` 는 370 이 찾을 값이다

370(Amoy 베팅 전송 여유 시간 산정)이 정해야 하는 값이 `CLOSE_MARGIN_SECONDS` 와 이것 둘인데, **이 키는 예시에 이름조차 없다.** 370 담당자가 파일만 보면 조정할 값이 하나뿐이라고 오해한다. Amoy 절에도 자리를 만들어 둔다(값은 비운다 — 정하는 것은 370 의 일이다).

---

## 4. 무엇을 할 것인가

### 4-1. `be/.env.example`

| # | 변경 |
|---|---|
| 1 | `CHAIN_CONFIRMATIONS` 를 `0` 으로 내리고, 주석을 "이 파일의 기본 조합은 로컬이다 / 테스트넷은 5 이상" 으로 정리 |
| 2 | 8개 키를 **주석 처리 상태**로 각 기능 블록에 추가 (인덱서 / 릴레이어 / AI / 런타임) |
| 3 | 67행 중복 제거. Amoy 절(136행)에 `CLOSE_MARGIN_SECONDS` 와 `RELAYER_EXPIRY_MARGIN_SECONDS` 를 **값 없이** 두고 "370 에서 실측해 채운다" 를 남긴다 |
| 4 | 88행 중복 주석 제거 |
| 5 | `KBO_SCRAPER_BASE_URL` 에 "`env.schema.ts` 에 없어 검증되지 않는다" 를 명시 |

### 4-2. `contracts/.env.example`

| # | 변경 |
|---|---|
| 6 | faucet 링크를 조건 없이 받을 수 있는 곳으로 교체 — QuickNode(계정·메인넷 잔액 불필요) 주 링크, Crypto Chief(0.5 POL) 보조. **배포 실측 소요가 약 0.075 POL** 임을 함께 적어 얼마나 모아야 하는지 알 수 있게 한다 |
| 7 | `ETHERSCAN_API_KEY` — [Q1](#7-열린-질문) |
| 8 | 6행 `.gitignore` 근거를 17행 `.env` 규칙으로 정정 |

### 4-3. `contracts/scripts/deploy-amoy.ts`

env 미설정 에러 메시지의 faucet URL도 같은 값으로 교체한다(같은 죽은 링크가 두 곳에 있다).

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **키 목록 일치** | 스키마 선언 키와 예시 등장 키를 각각 뽑아 diff → 남는 차이는 이유가 주석에 있는 것만 |
| 2 | **예시대로 부팅된다** | `be/.env.example` 을 그대로 복사해 `.env` 로 두고 부팅 → 스키마 검증 통과 |
| 3 | **1번 함정이 사라졌다** | 위 상태에서 인덱서 틱이 `safeHead <= 0` 으로 조기 반환하지 않는다 |
| 4 | contracts 경로 무영향 | `pnpm --filter contracts typecheck` · `test`(196건) |
| 5 | 링크 유효성 | 교체한 faucet URL 이 실제로 응답하는지 확인 |
| 6 | MR 직전 | `pnpm lint` · `pnpm typecheck` 각 1회 |

⚠️ 2·3번은 실제 `.env` 를 만들어야 한다. **작업 후 반드시 지우고**, `git status` 에 올라오지 않는지 확인한다.

---

## 6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| Amoy 운영값을 정하는 것 | 370 이 실측해서 정한다. 여기서는 **자리와 설명**만 만든다 |
| 스키마 기본값 변경 | 예시를 스키마에 맞추는 작업이다. 반대 방향으로 바꾸면 동작이 바뀐다 |
| `KBO_SCRAPER_BASE_URL` 을 스키마에 추가 | 읽는 코드가 아직 없다. 쓰이지 않는 검증을 먼저 만들지 않는다 |
| `.env.example` 외 런타임 코드 수정 | 예외는 4-3(죽은 URL 이 들어 있는 에러 메시지 한 줄) |
| 실제 `.env` 값 채우기 | 커밋 대상이 아니고 비밀값이 들어간다 |

---

## 7. 열린 질문

### Q1. `ETHERSCAN_API_KEY` 를 어떻게 하나

`hardhat.config.ts` 에 `etherscan` 설정 블록이 없어 **값을 채워도 verify 가 동작하지 않는다.** 그런데 주석은 "verify 할 때만 필요하다" 고 안내한다.

| 안 | 내용 | 평가 |
|---|---|---|
| **A (권고)** | 키는 남기고 주석을 사실대로 — "아직 `hardhat.config.ts` 에 `etherscan` 설정이 없어 동작하지 않는다. 필요해지면 별도 티켓" | 최소 변경. 왜 없는지가 파일에 남는다 |
| B | 예시에서 키를 지운다 | 깔끔하지만 "왜 없지" 를 다시 조사하게 된다 |
| C | `etherscan` 설정을 붙여 verify 를 실제로 가능하게 | **이 티켓 범위를 넘는다.** PolygonScan API 키 발급이 필요하고 366 결과 문서가 "verify 는 별도 판단" 으로 남겨 둔 항목이다 |

### Q2. `CHAIN_CONFIRMATIONS` 예시 값을 0 으로 내리나

| 안 | 내용 | 평가 |
|---|---|---|
| **A (권고)** | `0` 으로 내린다. 이 파일이 배포하는 조합은 로컬(`CHAIN_ID=31337`)이므로 값과 주석이 일치하게 된다 | 파일 자체가 정합적이 된다 |
| B | `5` 를 유지하고 주석만 강하게 | 복사한 사람은 여전히 인덱서가 멈춘 상태에서 시작한다 |

### Q3. SETUP.md 의 `CHAIN_CHAIN_ID` 오타와 `CHAIN_CONFIRMATIONS` 누락(§3-2)을 포함하나

| 안 | 내용 | 평가 |
|---|---|---|
| **A (권고)** | 이 티켓에 포함한다. 같은 결함 사슬이고 두 줄이면 끝난다. 티켓 설명을 갱신한다 | 368 이 이 문서를 본다 |
| B | 별도 티켓으로 뺀다 | 제목이 `.env.example` 로 한정돼 있어 범위상 깔끔하다 |

### Q4. `KBO_SCRAPER_BASE_URL`

주석으로 "스키마 미등록" 만 명시하는 것(권고)과 스키마에 `optional()` 로 추가하는 것 중 어느 쪽인가. 후자는 읽는 코드가 없어 이르다고 판단했다.

---

---

## 8. 결정 기록 (2026-09-09)

사용자 확인을 받았다. 전부 권고안이다.

| Q | 결정 | 반영 |
|---|---|---|
| Q1 | **A** — 키는 남기고 주석을 사실대로 고친다 | `contracts/.env.example` |
| Q2 | **A + 짝 보강** — 맨 위를 0 으로 내리고, **Amoy 절에 `CHAIN_CONFIRMATIONS=5` 줄을 실제로 추가**한다 | `be/.env.example` 양쪽 |
| Q3 | **A** — SETUP.md 의 `CHAIN_CHAIN_ID` 오타와 `CHAIN_CONFIRMATIONS` 누락을 포함한다 (9번 항목). 티켓 설명 갱신 | `docs/SETUP.md` |
| Q4 | **A** — 주석으로 "스키마 미등록" 만 명시한다 | `be/.env.example` |

### 8-1. Q2 는 초안 그대로면 함정을 옮기는 것이었다

계획서 초안의 Q2-A 는 "맨 위를 0 으로 내린다" 뿐이었다. 사용자가 *"이거는 이제 polygon amoy 로 바꾼 거 아니야?"* 라고 물어본 덕에 확인해 보니, **Amoy 절에는 `CHAIN_CONFIRMATIONS` 줄이 아예 없었다**(산문으로만 언급). 맨 위만 0 으로 내리면 Amoy 절을 따라 전환한 사람이 **리오그가 실재하는 테스트넷을 확정 마진 없이** 따라가게 된다. 로컬의 조용한 함정을 없애는 대가로 더 위험한 함정을 만드는 셈이었다.

그래서 **두 변경을 짝으로 묶는 것**을 조건으로 A 를 택했다. 둘 중 하나만 하면 안 된다.

### 8-2. 범위 확인 — Amoy 로 "바꾼" 것이 아니다

[ADR-0003 §30](../../adr/0003-public-testnet.md) 이 *"용도는 통합 검증과 시연으로 한정한다. 일상 개발은 로컬 hardhat(31337) 그대로다"* 라고 못박아 두었고, 같은 ADR 이 *"이건 개발 환경을 바꾸는 결정이 아니다"* 라고 명시한다. 366 은 시연·통합검증용 컨트랙트를 올린 것이고, 백엔드를 Amoy 로 돌리는 것은 368(372 에 막혀 있음)이다. 따라서 `be/.env.example` 은 **로컬 우선 파일이 맞다** — 지금도 `CHAIN_ADAPTER=mock` · `CHAIN_ID=31337` 을 배포한다.