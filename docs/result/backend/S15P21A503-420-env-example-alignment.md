# [S15P21A503-420] be·contracts 의 .env.example 및 SETUP 환경변수 불일치 정정 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-420](https://ssafy.atlassian.net/browse/S15P21A503-420) — `[BE] be·contracts 의 .env.example 및 SETUP 환경변수 불일치 정정` |
| **계획서** | [`docs/plan/backend/S15P21A503-420-env-example-alignment.md`](../../plan/backend/S15P21A503-420-env-example-alignment.md) |
| **브랜치** | `chore/S15P21A503-420-env-example-alignment` (기준 `d373a3f`) |
| **담당** | 이예준 · SP 3 · 레이블 `BE` `INFRA` |
| **결과** | 환경변수 예시·설정 문서의 불일치 **9건**을 정정했다. 런타임 코드는 문자열 한 줄(죽은 URL) 외에 바뀌지 않았다. 스키마 선언 키와 예시 키의 차이가 **0** 이 되었다. |

---

## §0 이 문서를 읽기 전에 — 무엇이 문제였나

`.env.example` 은 **신규 개발자가 처음 복사하는 파일**이다. 환경변수는 틀려도 대부분 예외를 던지지 않고 조용히 다르게 동작한다. 그래서 이 파일의 오류는 "문서 오류" 가 아니라 **복제되는 설정 오류**다.

세 종류가 섞여 있었다.

| 종류 | 결과 |
|---|---|
| 스키마에 있는데 예시에 없다 | 그 설정이 존재하는지 **모른다**. 전부 기본값이 있어 부팅은 되므로 아무도 눈치채지 못한다 |
| 예시에 있는데 읽는 코드가 없다 | 값을 채우고 기능을 기대하지만 **아무 일도 일어나지 않는다** |
| 파일이 자기 주석과 모순 | 주석을 믿으면 틀리고, 값을 믿으면 주석이 거짓이 된다 |

---

## §1 구조 — 무엇을 어디서 고쳤나

```
be/.env.example                    ← 5건 (+37/-6)
  ├── NODE_ENV                        신규(주석) — 맨 위 런타임 블록
  ├── CHAIN_CONFIRMATIONS             5 → 0  + 근거 주석
  ├── INDEXER_POLL_MS / _BATCH_BLOCKS 신규(주석) — 체인 블록 아래
  ├── 릴레이어 배치 전송 블록          신규 — 키 4개(주석)
  ├── CLOSE_MARGIN_SECONDS            Amoy 중복 제거
  ├── 충전 복구 블록                   중복 주석 → 전용 설명
  ├── AI_TIMEOUT_MS                   신규(주석)
  ├── SHADOW_DATABASE_URL             "스키마 밖" 사유 주석
  ├── KBO_SCRAPER_BASE_URL            "스키마 밖" 사유 주석
  └── Amoy 전환 절                     🔴 CHAIN_CONFIRMATIONS=5 줄 신규 + 370 값 두 개

contracts/.env.example              ← 3건 (+23/-8)
  ├── .gitignore 근거                 `.env.*` → `.env`(17행)
  ├── faucet 안내                     종료된 공식 faucet → QuickNode·Crypto Chief + 소요량
  └── ETHERSCAN_API_KEY               "동작하지 않는다" 를 명시

contracts/scripts/deploy-amoy.ts    ← 1건 (+1/-1)  에러 메시지의 같은 죽은 URL

docs/SETUP.md                       ← 1건 (+2/-1)  CHAIN_CHAIN_ID 오타 + CHAIN_CONFIRMATIONS 누락
```

---

## §2 코드 — 왜 그렇게 고쳤나

### 2-1. 🔴 `CHAIN_CONFIRMATIONS` — 실제로 도달 가능한 함정이었다

착수 전 상태는 `CHAIN_ID=31337` 과 `CHAIN_CONFIRMATIONS=5` 를 **함께** 배포하면서, 같은 파일 주석이 *"로컬(31337): 0"* 이라고 말하고 있었다.

[`indexer.service.ts`](../../../be/src/indexer/indexer.service.ts) 의 계산은 이렇다.

```ts
const latest = await this.chain.getLatestBlockNumber();
const safeHead = latest - BigInt(this.confirmations);
if (safeHead <= 0n) return;          // 에러도 로그도 없이 나간다
```

로컬 hardhat 은 트랜잭션이 있을 때만 블록을 만든다. 배포 직후 `latest` 는 한 자릿수이므로 `safeHead` 가 음수가 되어 **인덱서가 한 건도 처리하지 않는다.** `CHAIN_ADAPTER=mock` 이어도 같다 — [`MockChainAdapter`](../../../be/src/clients/chain/adapters/mock-chain.adapter.ts) 의 `height` 는 `0n` 에서 시작한다.

그리고 [`docs/SETUP.md`](../../SETUP.md) 는 로컬 개발자에게 `CHAIN_ADAPTER="rpc"` 로 붙으라고 안내하면서 `CHAIN_CONFIRMATIONS` 를 **언급하지 않았다**. 스키마 기본값도 5 다. **공식 안내를 그대로 따르면 인덱서가 멈춘 상태로 시작한다.**

### 2-2. 그런데 0 으로 내리는 것만으로는 함정이 옮겨간다

계획서 초안은 "맨 위를 0 으로 내린다" 였다. 검토 중 **Amoy 절에 `CHAIN_CONFIRMATIONS` 줄이 아예 없다**는 것이 드러났다 — 산문으로만 언급하고 있었다. 착수 전에는 맨 위가 5 라서 우연히 무해했지만, 0 으로 내리면 Amoy 절을 따라 전환한 사람이 **리오그가 실재하는 테스트넷을 확정 마진 없이** 따라가게 된다. 이 저장소는 리오그 롤백 로직을 만들지 않는 대신 이 마진에 의존한다(같은 파일 19행).

그래서 **두 변경을 짝으로** 넣었다.

```env
# 이 파일이 배포하는 조합은 로컬(CHAIN_ID=31337)이므로 0 이다.
# 🔴 테스트넷·운영으로 전환할 때 반드시 5 이상으로 올린다 — 이 파일 맨 아래 Amoy 절 참고.
CHAIN_CONFIRMATIONS=0
```

```env
# 🔴 이 줄을 빠뜨리지 않는다. 맨 위 로컬 기본값이 0 이므로, 넣지 않으면
#    리오그가 실재하는 테스트넷을 확정 마진 없이 따라간다.
# CHAIN_CONFIRMATIONS=5
```

### 2-3. 8개 키는 값을 박지 않고 주석으로 넣었다

전부 기본값이 있는 튜닝 값이다. 활성 상태로 박으면 나중에 스키마 기본값을 바꿔도 예시를 복사한 환경은 **낡은 값에 고정된다.** 각 줄에 `생략하면 <기본값>` 과 하한을 적었다. 주변의 `MINT_FINALITY_POLL_MS` 가 이미 그 형식이라 스타일도 맞다.

`RELAYER_EXPIRY_MARGIN_SECONDS` 에는 **370 이 실측해야 하는 값**이라는 표시를 남겼다. 이 키는 예시에 이름조차 없어서, 370 담당자가 파일만 보면 조정할 값이 `CLOSE_MARGIN_SECONDS` 하나뿐이라고 오해할 수 있었다.

### 2-4. `ETHERSCAN_API_KEY` — 지우지 않고 사실을 적었다

`hardhat.config.ts` 에 `etherscan` 설정 블록이 **없어서** 이 값을 읽는 코드가 하나도 없다. 그런데 주석은 *"verify 할 때만 필요하다"* 고 안내하고 있었다. 채우고 verify 를 시도하면 동작하지 않는다.

지우는 대신 남기고 사실을 적었다 — 지우면 "왜 없지" 를 다시 조사하게 된다. verify 를 실제로 가능하게 만드는 것(설정 블록 + PolygonScan 키)은 범위 밖으로 두었다. 366 결과 문서가 verify 를 "별도 판단" 으로 남겨 둔 항목이다.

### 2-5. faucet 안내 — 링크만 바꾸지 않고 소요량을 함께 적었다

`faucet.polygon.technology` 는 종료됐다(Polygon 개발자 문서가 *"no longer available"* 로 명시). 조건 없이 받을 수 있는 곳으로 교체하면서, **배포에 실제로 얼마가 필요한지**를 함께 적었다.

| 항목 | 값 |
|---|---|
| 배포 3트랜잭션 실측 가스 | 2,487,839 (`PointToken` 609,143 + `PredictionMarket` 1,834,557 + `setMarket` 44,139) |
| 30 gwei 기준 | 약 **0.075 POL** |

이 숫자가 없으면 "얼마나 모아야 하는지" 를 몰라 여러 faucet 을 도는 낭비가 생긴다. 메인넷 ETH 보유를 요구하는 곳(Alchemy·Chainlink·GetBlock·Chainstack)은 쓰지 말라고 함께 적었다.

### 2-6. SETUP.md — 존재하지 않는 키

```env
CHAIN_CHAIN_ID="31337"        # 착수 전. 스키마의 키 이름은 CHAIN_ID 다
```

`env.schema.ts` 는 `.strict()` 가 아니라서 **모르는 키를 조용히 무시**하고, `CHAIN_ID` 는 `.default(31337)` 이다. 그래서 지금은 우연히 같은 값이 나와 무해했다. 그러나 같은 안내를 Amoy 에 적용해 `CHAIN_CHAIN_ID="80002"` 를 쓰면 **`CHAIN_ID` 는 31337 로 남고 경고가 없다.** 368 이 이 문서를 본다.

키 이름을 고치고 `CHAIN_CONFIRMATIONS="0"` 을 함께 넣었다.

---

## §3 검증 결과

### 3-1. 키 목록 일치 (완료 기준)

```
스키마에 있는데 예시에 없다 : 0건   ← 착수 전 8건
예시에 있는데 스키마에 없다 : 2건   ← 둘 다 사유를 주석에 남김
  · SHADOW_DATABASE_URL   Prisma CLI 가 prisma.config.ts 에서 직접 읽는다
  · KBO_SCRAPER_BASE_URL  읽는 코드가 아직 없다. infra/README.md 와 이름만 맞춰 둔 것
```

### 3-2. 예시 파일을 실제 스키마에 통과시켰다

`be/.env` 실파일이 이미 있어 **덮어쓰지 않았다.** 대신 예시 파일을 `dotenv` 로 파싱해 `envSchema` 에 직접 먹였다(의도적으로 비워 둔 비밀값 2개만 더미로 채움).

```
예시 파일에서 읽은 활성 키: 13개
✅ 스키마 검증 통과
   CHAIN_CONFIRMATIONS            = 0
   INDEXER_POLL_MS                = 3000     (기본값 적용)
   RELAYER_EXPIRY_MARGIN_SECONDS  = 10       (기본값 적용)
   NODE_ENV                       = development
   …
함정 검사: latest=3 confirmations=0 -> safeHead=3
✅ safeHead > 0 — 인덱서가 진행한다
```

### 3-3. 변이 실측 — 예측대로

| 주입한 변이 | 결과 |
|---|---|
| `CHAIN_CONFIRMATIONS` 를 착수 전 값 `5` 로 되돌림 | `safeHead=-2` → **검사 실패(exit 1)**. 함정이 재현된다 |
| 원복 | `safeHead=3` → 통과(exit 0) |

검사가 실제로 그 결함을 잡는다는 것을 확인했다. 검증에 쓴 임시 스크립트는 삭제했고 `git status` 에 남지 않았다.

### 3-4. 정적 검사·테스트

| 명령 | 결과 |
|---|---|
| `pnpm lint` | 통과 (exit 0) |
| `pnpm typecheck` | 통과 (exit 0) — be · fe · contracts · shared |
| `pnpm --filter contracts test` | **196 passing** |
| 교체한 faucet 링크 2개 | QuickNode·Crypto Chief 모두 응답 확인 |
| `git status` | `.env` 실파일 미추적, 임시 파일 없음 |

---

## §4 아직 안 끝난 것 · 남은 위험

| # | 항목 | 왜 지금 안 하나 |
|---|---|---|
| 1 | Amoy 용 `CLOSE_MARGIN_SECONDS` · `RELAYER_EXPIRY_MARGIN_SECONDS` 가 **빈 값**이다 | 실측해서 정하는 것은 [370](https://ssafy.atlassian.net/browse/S15P21A503-370) 이다. 이 티켓은 자리와 설명만 만들었다 |
| 2 | verify 가 여전히 불가능하다 | `hardhat.config.ts` 의 `etherscan` 설정 추가는 범위 밖(Q1-A). 필요해지면 별도 티켓 |
| 3 | `KBO_SCRAPER_BASE_URL` 이 스키마 검증을 받지 않는다 | 읽는 코드가 없다. 쓰이지 않는 검증을 먼저 만들지 않았다(Q4-A) |
| 4 | **ADR-0003 과 `.env.example` 의 블록 타임 서술이 다르다** | `.env.example` 은 2초/10~15초, [ADR-0003 §116-117](../../adr/0003-public-testnet.md) 은 12초/최소 1분이라고 한다. Amoy 는 2초대이므로 ADR 쪽이 Sepolia 값이 남은 것으로 보인다. **ADR 은 되돌리기 어려운 결정 문서라 건드리지 않고 보고만 한다** — 370 이 실측하면 그때 정리하는 것이 맞다 |
| 5 | 스키마가 `.strict()` 가 아니어서 오타 키가 조용히 무시된다 | SETUP.md 의 `CHAIN_CHAIN_ID` 오타는 `b5ef8be`(2026-09-03, S15P21A503-160)에서 들어와 엿새 동안 아무 신호 없이 남아 있었다. `CHAIN_ID` 기본값이 마침 같은 값이라 증상이 없었기 때문이다. `.strict()` 전환은 동작 변경이라 범위 밖 — **별도 판단이 필요한 항목으로 보고한다** |

### 4-1. 실행하지 못한 검증

실제 `be/.env` 를 예시로 교체해 **서버를 통째로 부팅하는** 검증은 하지 않았다. 사용자의 `be/.env` 가 이미 존재해 덮어쓸 수 없었고, DB·체인 연결이 함께 필요하다. 대신 §3-2 에서 같은 스키마 함수에 예시 값을 직접 통과시켜 동등한 확인을 했다.