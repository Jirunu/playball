# [S15P21A503-156] 시드 데이터 스크립트 작성 — 작업 계획

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-156](https://ssafy.atlassian.net/browse/S15P21A503-156) |
| 제목 | [BE] 시드 데이터 스크립트 작성 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| 브랜치 | `feature/S15P21A503-156-seed-script` (from `develop`, `e502095` 기준 rebase 완료) |
| 담당 | 조은진 |
| 선행 (전부 머지됨) | 152 ERD v4.3 마이그레이션 · 153 관리자 전송 클라이언트 · **154 공유 패키지** |

**티켓 완료 기준 (원문)**

> 세 사람이 같은 데이터로 개발하도록 시드를 만든다. 체크리스트: 관리자 1명과 일반 유저 다수,
> 로컬 hardhat 계정 매핑, 상태별 베팅 이벤트 4종, 응모 이벤트 2종, 마일리지 보유 유저.
> 지갑 미바인딩 유저는 만들지 않는다.

실행 가이드 `1-4` 가 이 체크리스트를 더 구체적으로 적고 있어 그쪽을 따른다 —
**일반 유저 5명**, **응모 이벤트 OPEN / DRAWN**.

---

## 1. 왜 이 작업이 필요한가

152로 15테이블이 생겼지만 **DB는 비어 있다.** 그리고 데이터를 만드는 API가 아직 하나도 없다
(`be/src/modules/` 는 README 한 개, `@Controller` 는 `/health` 뿐).

즉 조회 API를 만들려면 데이터가 있어야 하는데, 데이터를 만들 경로가 없다. 시드가 이 고리를 끊는다.

실행 가이드 `2-3` 도 같은 말을 한다 — "C가 B의 인덱서를 기다림 → ❌ 불필요,
**시드 데이터로 프로젝션 상태를 흉내**".

시드의 성질은 **재실행해도 ID까지 똑같은 결정적 데이터**다. 그래야 세 사람이
`/events/3` 을 같은 것으로 이야기할 수 있다.

## 2. 현재 상태 — 154 이후

| 있는 것 | 없는 것 |
|---|---|
| 15테이블 + 마이그레이션 `20260831060349_erd_v43` | 시드 스크립트 |
| **`@app/shared`** — 상태 상수·`computeMetadataHash`·`issueNonce` | `packages/shared/dist` (빌드 안 됨) |
| `be/package.json` 에 `"@app/shared": "workspace:*"` | `be/node_modules/@app` 링크 (`pnpm install` 필요) |
| `.env.example` 에 관리자 = hardhat 0번 계정 명시 | 릴레이어 계정 지정 (155 미착수) |
| `ethers 6.17.0`, `ts-node` | — |

**154가 해소한 것 두 가지**

1. 상태 문자열을 내가 정할 필요가 없어졌다 → `@app/shared` 에서 import 한다
2. `metadataHash` 를 가짜로 채울 필요가 없어졌다 → `computeMetadataHash()` 로 진짜 계산한다

## 3. 범위

| 시드 대상 | 제외 |
|---|---|
| `users` · `betting_events` · `betting_options` · `raffle_events` · `raffle_prizes` · `raffle_entries` · `raffle_winners` | `bets` · `tx_batches` · `point_transactions` · `mileage_grants` · `ai_contents` · `pending_event_metadata` · `chain_events` · `indexer_cursors` |

15테이블 전부에 대해 판단한 결과다. 나머지 둘의 제외 사유:

- `ai_contents` — AI API(180·182·206)가 첫 조회 시 생성하는 캐시다. 미리 채우면 "미생성 시 영역 숨김" 경로를 못 밟는다
- `pending_event_metadata` — 177이 INSERT 하고 인덱서(178)가 결합 후 DELETE 하는 **대기소**다. 시드가 줄을 남겨두면 "장기 잔류 = 실패 신호" 를 오탐하게 만든다

**제외 사유가 154 이전과 달라졌다.** 전에는 `bets.signature`·`nonce` 포맷이 없어서
불가능했지만, 이제 `issueNonce()` 와 `eip712.ts` 가 있어 기술적으로는 만들 수 있다.
**그럼에도 빼는 이유는 티켓 체크리스트와 실행 가이드 `1-4` 어디에도 없기 때문이다.**
이 데이터는 그것을 생산하는 티켓(174·185)이 만든다.

`raffle_entries`·`raffle_winners` 는 반대로 **포함한다** — 실행 가이드가 응모 이벤트를
`DRAWN` 으로 지정했고, 추첨이 끝난 상태는 당첨자가 있어야 성립한다.
응모는 전면 오프체인이라 서명도 논스도 필요 없어 지금 만들 수 있다.

### 빼서 생기는 결과 (의도된 것)

| 티켓 | 시드만으로 보게 되는 상태 |
|---|---|
| 181 배당률 파생 | 풀이 0 → **산정 불가 센티널 경로**가 기본으로 밟힌다 |
| 205 마이페이지 배팅 이력 | 빈 목록 처리를 먼저 구현하게 된다 |
| 204 추첨 결과 조회 | **DRAWN 이벤트가 있어 바로 개발 가능** |

## 4. 무엇을 할 것인가

### 4-1. 파일

| 파일 | 상태 | 내용 |
|---|---|---|
| `be/prisma/seed.ts` | 신규 | 초기화 → 삽입 → 요약 출력 |
| `be/package.json` | 수정 | `"seed": "ts-node prisma/seed.ts"` 스크립트만 |
| `package.json` (루트) | 수정 | `"seed": "pnpm --filter be seed"` |

300줄을 넘기면 나누고 계획서를 고쳐 알린다.

### 4-2. 실행 모델

```
pnpm install → pnpm build → pnpm infra:up → pnpm migrate → pnpm seed
```

`pnpm build` 가 필요한 이유: `@app/shared` 의 `main` 이 `./dist/index.js` 인데
`dist` 가 저장소에 없다. 빌드 없이 import 하면 모듈을 못 찾는다.

**`be/prisma.config.ts` 의 `migrations.seed` 는 등록하지 않는다.**
(Prisma 7 은 시드 명령을 `package.json` 의 `prisma` 키가 아니라 이 파일에서 읽는다 — 구현 중 확인했다.)
등록하면 `prisma migrate dev`·`migrate reset` 이 DB를 리셋할 때 시드를 자동 실행한다.
즉 `pnpm migrate` 만 쳤는데 데이터가 갈아끼워질 수 있다.
등록하지 않으면 **초기화 시점이 `pnpm seed` 하나로 고정된다.**
대가는 `migrate reset` 후 `pnpm seed` 를 한 번 더 치는 것뿐이다.

초기화는 시드가 소유한 7테이블만 대상으로 한다:

```sql
TRUNCATE users, betting_events, betting_options,
         raffle_events, raffle_prizes, raffle_entries, raffle_winners
  RESTART IDENTITY CASCADE;
```

- `RESTART IDENTITY` — ID를 1부터 다시 매긴다. 이게 없으면 재실행마다 ID가 밀려 시드의 목적이 깨진다
- `CASCADE` — FK로 물린 줄을 함께 지운다. **`users` 를 비우면 `bets`·`point_transactions`·`mileage_grants` 도 딸려 지워진다.** 지금은 그것들을 만드는 API가 없어 지워질 데이터가 없지만, 185 이후에는 실제 영향이 생긴다
- `chain_events` · `indexer_cursors` 는 건드리지 않는다 — 인덱서(157)의 소유

### 4-3. 계정 매핑

hardhat 기본 니모닉(`test test … junk`)에서 `ethers` 로 파생한다. 주소를 하드코딩하지 않는다.

| 인덱스 | 주소 | 용도 | 근거 |
|---|---|---|---|
| 0 | `0xf39Fd6e5…92266` | 관리자 (`role=ADMIN`) | `be/.env.example` — "로컬 hardhat 은 0번 계정 키를 그대로 쓰면 된다" |
| 1 | `0x70997970…79C8` | 릴레이어 — **유저로 만들지 않고 예약만** | 155 미착수, 관리자와 nonce 경쟁을 피하려면 분리가 필요 |
| 2~6 | — | 일반 유저 5명 | 실행 가이드 `1-4` |

지갑 주소는 **소문자 정규화**해 저장한다 (169 규칙).
지갑 미바인딩 유저는 만들지 않는다 — `walletAddress` 가 NOT NULL이라 애초에 불가능하다.

`pointBalance`·`mileageBalance` 는 유저마다 다른 상수를 직접 넣는다.
일부는 마일리지 0으로 둬 "응모 불가" 케이스를 만든다.

### 4-4. 비밀번호

`node:crypto` 의 `scrypt`(`N=16384, r=8, p=1, keylen=64`). Node 22 내장이라 의존성이 늘지 않는다.
저장 포맷 `scrypt$N$r$p$salt$hash`, salt 16바이트 랜덤, 검증은 `timingSafeEqual`.
169·170도 같은 방식을 쓴다. 공통 비밀번호 하나를 전 계정에 쓰고 결과 문서에 적는다.

⚠️ salt가 매번 랜덤이라 **`passwordHash` 문자열은 실행마다 다르다.** "결정적"은 ID·건수 기준이다.

### 4-5. 베팅 이벤트 4종

상태값은 `@app/shared` 의 `BETTING_EVENT_STATUSES` 를 import 한다.
각 이벤트에 선택지 2줄(홈/원정), `category='KBO'`.

| 상태 | 특징 | 열리는 개발 |
|---|---|---|
| `OPEN` | `closesAt` 미래 | 목록·상세(179·181), 베팅 접수(185) |
| `CLOSED` | `closesAt` 과거, 정산 전 | 마감 판정(179), 마감 잡(187) |
| `SETTLED` | `winningOptionIndex`·`settledAt` | 결과 요약(180), 수령 표시(196) |
| `CANCELLED` | `cancelledAt` | 환불 경로(191·196) |

### 4-6. 응모 이벤트 2종

`RAFFLE_EVENT_STATUSES` 를 import 한다. 상품은 이벤트당 `rank=1` 1줄.

| 상태 | 내용 |
|---|---|
| `OPEN` | `opensAt` 과거 · `closesAt` 미래. 엔트리 여러 건(같은 유저 복수 투입 1건 포함) → 202 투입 대상 |
| `DRAWN` | `randomValue`·`formula`·`drawnAt` + `raffle_winners` → 204 결과 조회 대상 |

⚠️ **`CLOSED`(마감·추첨 전) 응모 이벤트가 없다.** 203(추첨 실행)을 개발할 때는
`OPEN` 이벤트를 마감시킨 뒤 돌려야 한다. 실행 가이드가 2종을 `OPEN`/`DRAWN` 으로
지정했으므로 그대로 따르고, 이 사실을 결과 문서에 남긴다.

### 4-7. 프로젝션 값 규약

시드 줄은 체인에 대응물이 없다. **체인이 만들 수 없는 형태**를 써서 충돌을 원천 차단한다.

| 컬럼 | 값 |
|---|---|
| `chainEventId` | `seed-1` ~ `seed-4` — 178이 채울 값은 온체인 이벤트 번호(숫자)라 영원히 겹치지 않는다 |
| `metadataHash` | **`computeMetadataHash()` 로 실제 계산** — 178의 재계산 검증과 정합한다 |
| `chainId` | `31337` |
| `txHash` | `0x` + `seed` 를 포함한 결정적 64자 hex |
| `blockNumber` / `logIndex` | 1부터 순차 / `0` |

⚠️ 시드 이벤트는 체인에 존재하지 않는다. 185 구현 후 **시드 이벤트에 실제 베팅을 걸면
릴레이어 제출이 revert 한다.** 실제 베팅 흐름은 177로 만든 이벤트에서 테스트한다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 끝까지 돈다 | `pnpm install` → `pnpm build` → `pnpm infra:up` → `pnpm migrate` → `pnpm seed` 가 0으로 종료 |
| 2. 결정적이다 | `pnpm seed` 연속 2회 → 두 번째도 성공하고 건수·최대 ID가 1회차와 동일 |
| 3. FK·UNIQUE 위반 0 | 2번이 통과하면 같이 증명된다 |
| 4. 체크리스트 충족 | 출력 요약에 관리자 1 · 유저 5 · 베팅 이벤트 4 · 응모 이벤트 2(OPEN/DRAWN) |
| 5. 로그인 가능 | 시드 해시를 `scrypt` 로 재검증하는 확인을 스크립트에 둔다 |
| 6. 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

## 6. 하지 않을 것

- `bets` · `tx_batches` · `point_transactions` · `mileage_grants` 에 쓰지 않는다 — 티켓·실행 가이드 범위 밖
- `chain_events` · `indexer_cursors` 에 쓰지 않는다 — 157의 소유
- 새 의존성을 추가하지 않는다 — `@app/shared` · `ethers` · `ts-node` · `node:crypto`
- API·모듈 코드를 만들지 않는다 — `be/src/modules/` 는 167이 처음 연다
- env 스키마를 고치지 않는다 — 155의 범위. 기존 `DATABASE_URL` 만 쓴다
- 스키마·마이그레이션을 고치지 않는다 — 152가 확정했다
- `prisma.seed` 를 등록하지 않는다 (4-2)
- 운영 환경 가드를 넣지 않는다 — 로컬 개발 전용 스크립트다

## 7. 계획에서 벗어난 변경 (구현 중 추가)

`be/prisma/` 가 lint 글로브(`{src,apps,libs,test}`)와 tsconfig `include`(`["src","test"]`)
**양쪽 다 밖**이었다. 즉 `pnpm lint`·`pnpm typecheck` 가 새로 만든 `seed.ts` 를 아예 검사하지 않았다.
완료 기준("변경 범위에 맞는 lint·typecheck 통과")을 형식적으로만 만족하게 되므로 메웠다.

| 파일 | 변경 |
|---|---|
| `be/package.json` | lint 글로브에 `prisma` 추가 (`lint`·`lint:fix` 두 줄) |
| `be/tsconfig.json` | `include` 에 `"prisma"` 추가 |
| `be/tsconfig.build.json` | `exclude` 에 `"prisma"` 추가 — 빌드의 `rootDir` 이 `./src` 라 포함되면 깨진다 |

이 확장으로 실제 오류 8건(불필요한 non-null 단언)과 포맷 1건을 잡았다.
`pnpm --filter be build` 가 여전히 통과하는 것을 확인했다.

## 8. 남은 확인 사항

### TRUNCATE 공지

`pnpm seed` 가 로컬 DB를 비운다는 사실을 팀 채널에 한 줄 공지한다.
지금은 지워질 데이터가 없어 무해하지만, 185 이후에는 실제 영향이 생긴다.

### 문서와 코드가 어긋나는 곳 (결과 문서에 기록, 이 티켓에서 고치지 않음)

| 문서 | 실제 코드 |
|---|---|
| 실행 가이드 `1-2` "bets 3상" | `@app/shared` 는 **4상** — `EXPIRED` 추가 |
| 합의 가이드 D7 `keccak256(utf8(JSON.stringify(...)))` | 실제는 **ABI 인코딩** (`metadata-hash.ts` 가 이유를 주석으로 남김) |
| 실행 가이드 `1-5` `pnpm db:migrate` | 루트 스크립트는 `pnpm migrate` |
| 실행 가이드 `1-3` `ADMIN_PRIVATE_KEY` | 실제는 `CHAIN_ADMIN_PRIVATE_KEY` |
