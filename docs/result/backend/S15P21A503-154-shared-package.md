# [S15P21A503-154] 공유 패키지 구현 결과

| | |
|---|---|
| **티켓** | [S15P21A503-154](https://ssafy.atlassian.net/browse/S15P21A503-154) — `[BE] 공유 패키지 구현` |
| **브랜치** | `feature/S15P21A503-154-shared-package` |
| **계획서** | [`docs/plan/backend/S15P21A503-154-shared-package.md`](../../plan/backend/S15P21A503-154-shared-package.md) |
| **담당** | 이예준 |

**한 줄 결과** — `packages/shared`(`@app/shared`) 워크스페이스 패키지를 만들어, FE·BE·컨트랙트가
어긋나면 조용히 깨지는 값 다섯 묶음(상태값 · 메타데이터 해시 · 논스 · EIP-712 도메인 · 거절 사유)을
한 곳으로 모았다. 저장소의 **첫 실제 워크스페이스 패키지**다.

> ⚠️ **일부 값이 대체됐다.** `BET_STATUSES`(4종→3종) · `computeMetadataHash`(ABI→JSON) ·
> `issueNonce`(32바이트→8바이트)는 Phase 0 합의 가이드에 맞춰 **S15P21A503-227** 이 고쳤다.
> 아래 본문은 이 티켓 시점의 기록이다 — 현재 값은
> [`S15P21A503-227` 결과 문서](S15P21A503-227-align-consensus-guide.md)를 본다.

---

## 0. 개념 정리

이 문서에 계속 나오는 말들을 먼저 잡아 둔다.

### 온체인 / 오프체인

이 프로젝트는 예측 이벤트의 **참여·정산을 스마트컨트랙트**(온체인)로 처리하고, 화면에 필요한
표시용 데이터는 **PostgreSQL**(오프체인)에 둔다. 같은 사실이 두 곳에 나뉘어 있으므로,
양쪽이 같은 값을 써야 하는 지점마다 어긋날 여지가 생긴다.

### 프로젝션과 인덱서

체인의 로그를 읽어 DB에 옮겨 적는 컴포넌트를 **인덱서**라 하고, 그렇게 만들어진 조회용
테이블을 **프로젝션**이라 한다. 온체인 유래 데이터를 DB에 쓰는 곳은 인덱서 하나뿐이다
([ADR-0002](../../adr/0002-indexer-single-writer.md)).

### metadataHash — 이 티켓의 핵심 개념

이벤트의 제목·설명·선택지 라벨 같은 **표시용 문자열은 체인에 올리지 않는다.** 문자열을
온체인에 저장하면 가스가 비싸고, 어차피 화면용이기 때문이다. 대신 그 값들을 해시 하나
(`bytes32`)로 압축해 **해시만 커밋**한다.

그러면 이런 공격이 가능해진다 — 관리자가 "두산 vs LG" 로 이벤트를 만든 뒤, DB의 제목만
"롯데 vs 한화" 로 바꿔치기한다. 체인에는 해시만 있으니 체인은 눈치채지 못한다.

막는 방법은 하나다. **인덱서가 DB의 표시 메타로 해시를 다시 계산해 온체인 값과 대조한다.**
이 대조가 성립하려면 만들 때 쓴 함수와 대조할 때 쓴 함수가 **완전히 같아야** 한다.
구현이 두 벌이면 대조는 그냥 "두 함수가 우연히 같은 값을 냈는지" 를 보는 일이 된다.

> 티켓 본문이 다섯 항목 중 이 한 줄만 따로 강조한 이유다 —
> "해시 함수는 C와 인덱서가 반드시 같은 구현을 써야 한다."

### EIP-712 서명과 대납

사용자는 **ETH를 갖지 않는다.** 대신 "이 이벤트에 이만큼 걸겠다" 는 내용에 서명만 하고,
백엔드가 그 서명을 모아 체인에 제출하며 가스를 **대납**한다. 이때 쓰는 구조화된 서명 표준이
EIP-712다.

서명에는 **도메인**(어느 앱·어느 버전·어느 체인·어느 컨트랙트를 위한 서명인가)이 들어간다.
도메인이 컨트랙트 쪽과 한 글자라도 다르면 **서명은 정상적으로 만들어지고 컨트랙트만 거부한다.**
에러 메시지가 "서명이 틀렸다" 로만 나와서 원인을 찾기 어렵다.

### 비트맵 논스

같은 서명을 두 번 제출해 두 번 베팅되는 것(재사용 공격)을 막으려면 서명마다 일회용 번호가
필요하다. 이 번호를 **논스**라 한다.

흔한 방식은 순차 증가(0, 1, 2…)인데, 그러면 3번이 만료로 버려졌을 때 4번이 영원히 못 들어간다.
그래서 컨트랙트는 **비트맵**을 쓴다 — 256비트 배열에 "이 번호를 썼는지" 만 켜 두고 순서는 보지
않는다. 덕분에 논스를 **그냥 임의값으로 뽑아도 된다.**

---

## 1. 구조 — 무엇이 어디에 생겼나

```text
packages/shared/                        ← 신규 패키지 (@app/shared)
├── package.json                        빌드·테스트 스크립트, ethers 는 peerDependency
├── tsconfig.json                       CJS + .d.ts 설정 (typecheck 용, spec 포함)
├── tsconfig.build.json                 위를 상속하고 *.spec.ts 만 제외 (빌드 용)
├── .prettierrc                         be 와 동일 (아래 §2-6)
├── README.md                           무엇이 들어가고 무엇이 안 들어가는지
├── dist/                               생성물 — .gitignore 됨
└── src/
    ├── index.ts                        공개 표면 (re-export 전용)
    ├── statuses.ts        + .spec.ts   상태값 5종 + 포인트 방향
    ├── metadata-hash.ts   + .spec.ts   computeMetadataHash()
    ├── nonce.ts           + .spec.ts   issueNonce()
    ├── eip712.ts                       도메인 name·version + 조립 함수
    └── reject-reasons.ts               사유 코드 + 화면 문구

be/package.json                         수정 — "@app/shared": "workspace:*"
package.json (루트)                      수정 — test 에 shared 추가, build 신규
pnpm-lock.yaml                          수정 — 워크스페이스 링크
```

### 1-1. 왜 빌드 산출물을 거치나

세 소비자의 TypeScript 설정이 서로 다르다. 이것이 이 패키지의 유일한 기술적 난점이었다.

| | `be` | `fe` | `contracts` |
|---|---|---|---|
| `module` | `commonjs` | `esnext` | `commonjs` |
| `moduleResolution` | `node` | `bundler` | `node` |
| 빌드 방식 | `tsc --noEmit` + `composite: true` | `tsc -b` (빌드 모드) | `tsc --noEmit` |

**원본 `.ts` 를 그대로 import 하게 두면 두 곳에서 막힌다.**

- `be` 는 `composite: true` 라서 자기 `include` 밖의 `.ts` 를 끌어오면
  `File is not listed within the file list of project` 로 실패한다.
- `fe` 는 `tsc -b` 빌드 모드라 참조 프로젝트 또는 `.d.ts` 를 요구한다.

그래서 **`tsc` 로 `dist/`(CJS + `.d.ts`)를 내고 소비자는 그것을 import** 한다.
CJS를 고른 이유는 `be`·`contracts` 가 `moduleResolution: node` 이므로 ESM만 내면 `require`
하지 못하고, `fe`(Vite)는 번들러가 CJS를 interop 해 주기 때문이다. **셋을 다 만족하는 조합이
이것뿐이다.** 빌드 도구를 새로 깔지 않고 `tsc` 하나로 해결했다.

### 1-2. 패키지 이름이 `shared` 인 이유

FE 코드가 이 패키지를 기다리며 주석으로 이름을 적어 두고 있었다. 처음엔 `packages/contracts`
였는데, 저장소 루트에 이미 **`contracts/`(Solidity·Hardhat 워크스페이스)** 가 있어 매번 되묻는
이름이 된다. 그래서 `shared` 로 정했고, FE 쪽 주석도 이미 갱신돼 있다
(`fe/src/features/auth/model/types.ts`).

---

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `statuses.ts` — DB가 못 지켜주는 것을 지킨다

ERD v4.3은 상태를 `String @db.VarChar(20)` 으로 저장하고 **Prisma `enum` 도 CHECK 제약도 걸지
않았다.** `'CONFIRMD'` 같은 오타가 조용히 저장된다. 막을 수 있는 곳이 타입 하나뿐이라 이 파일이
있다.

```ts
export const BET_STATUSES = ['QUEUED', 'CONFIRMED', 'REJECTED', 'EXPIRED'] as const;
export type BetStatus = (typeof BET_STATUSES)[number];
```

**TypeScript `enum` 을 쓰지 않았다.** `fe` 가 `erasableSyntaxOnly: true` 를 켜 두었고, TS `enum` 은
런타임 코드를 만들어내므로 "지울 수 있는 문법"이 아니라 그 플래그와 함께 쓸 수 없다.
`as const` 배열 + 인덱스 유니온은 FE가 이미 쓰는 방식이기도 하다.

정의한 다섯 묶음:

| 대상 | 값 |
|---|---|
| `BettingEvent` | `OPEN` · `CLOSED` · `SETTLED` · `CANCELLED` |
| `Bet` | `QUEUED` · `CONFIRMED` · `REJECTED` · `EXPIRED` |
| `PointTransaction` | `REQUESTED` · `PAID` · `BURNED` · `COMPLETED` · `FAILED` |
| `TxBatch` | `BUILDING` · `SUBMITTED` · `MINED` · `CONFIRMED` · `FAILED` |
| `RaffleEvent` | `OPEN` · `CLOSED` · `DRAWN` |

여기서 결정이 필요했던 두 지점.

**`Bet` 에 `REJECTED` 와 `EXPIRED` 를 둘 다 둔다.** 근거의 출처가 다르다 — `REJECTED` 는 온체인
거절 로그를 받아 붙이는 상태이고, `EXPIRED` 는 마감이 지나 **체인에 도달조차 하지 못한** 건이다.
하나로 합치면 "거절 로그 수 = 거절 건수" 같은 단순한 조회가 틀어지고, 나중에 "이 REJECTED는
체인이 거절한 것인가 우리가 버린 것인가" 를 `failReason` 문자열로 되짚어야 한다.

**`PointTransaction` 은 값이 방향에 종속된다.** `PAID` 는 충전에만, `BURNED` 는 인출에만 나온다
(충전은 결제→민팅, 인출은 소각→지급으로 순서가 반대다). 목록 하나만 내보내면
`CHARGE` + `BURNED` 같은 있을 수 없는 조합을 타입이 허용한다. 그래서 방향별 목록을 따로 두고
판별 유니온으로 묶었다.

```ts
export type PointTransactionState =
  | { direction: 'CHARGE'; status: ChargeStatus }
  | { direction: 'WITHDRAW'; status: WithdrawStatus };
```

상수 이름에 대상 접두사를 붙인 이유는 **값이 서로 겹치기 때문**이다. `CONFIRMED` 는 `Bet` 과
`TxBatch` 양쪽에, `FAILED` 는 `TxBatch` 와 `PointTransaction` 양쪽에 있다.

### 2-2. `metadata-hash.ts` — 이 티켓의 본체

```ts
keccak256(abi.encode(string title, string description, string[] labels, uint64 startsAt))
```

**JSON 직렬화를 쓰지 않았다.** JSON은 키 순서·공백·유니코드 이스케이프에 따라 바이트가
달라진다. "양쪽이 같은 값을 내야 한다" 가 존재 이유인 함수에서 그 여지를 남길 수 없다.
ABI 인코딩은 각 필드에 길이 접두사가 붙어서 **필드 경계가 모호해지지 않는다** —
길이 없이 이어 붙이면 `('ab','c')` 와 `('a','bc')` 가 같은 바이트가 되는데, ABI는 그렇지 않다.
이 성질을 테스트로도 확인한다.

정규화를 두 군데에서 한다.

- `description` 이 `null` 이면 `''` 로 눌러 해싱한다. ERD가 nullable이라 양쪽이 다 들어오는데,
  다른 해시가 나오면 같은 이벤트가 두 값을 갖게 되고 인덱서의 대조가 랜덤하게 실패한다.
- `startsAt` 은 `Date` → **unix seconds**. 온체인은 초 단위다. 밀리초가 해시에 반영되면
  DB의 `Timestamptz(3)` 를 왕복한 값과 재계산 값이 어긋난다.

`labels` 는 **순서에 민감하다.** 선택지 인덱스가 라벨 순서로 정해지므로, 순서에 둔감하면
"두산 승" 에 걸린 베팅이 "LG 승" 으로 정산될 수 있다.

**버전 필드를 넣지 않았다.** 해시 포맷을 바꾸면 기존 행이 안 맞게 되지만, 지금 넣는 것은
일어나지 않은 일에 대한 대비다(`CLAUDE.md` 2-2). 필요해지면 그때 넣고, 기존 이벤트는
상태머신 규칙 6대로 취소 후 재생성한다 — 온체인 커밋 후 메타데이터 수정은 어차피 금지다.

### 2-3. `nonce.ts` — 세 줄인데 근거가 길다

```ts
export function issueNonce(): string {
  return toBigInt(randomBytes(32)).toString();
}
```

**임의값으로 충분한 이유**는 컨트랙트가 비트맵으로 사용 여부만 보기 때문이다(§0). 순차 논스면
발급 순서를 기억하는 상태가 필요하고 만료 값이 다음 요청을 막는데, 비트맵은 둘 다 없다.

**10진 문자열로 돌려주는 이유** — `uint256` 최대값은 10진수 78자리라 `number` 로 표현할 수 없다.
DB의 `nonce VarChar(78)` 이 이 폭에 맞춰져 있다.

### 2-4. `eip712.ts` — 값을 우리가 먼저 정했다

```ts
export const EIP712_DOMAIN_NAME = 'PredictionMarket';
export const EIP712_DOMAIN_VERSION = '1';
```

컨트랙트 스텁 티켓(`-151`)이 아직 시작 전이다. 기다리면 그 뒤의 관리자 API·베팅 접수까지 줄줄이
밀리므로, **이쪽이 값을 정하고 `-151` 이 맞추는 방식**을 택했다 — 직전 티켓(`-153`)에서 함수
시그니처를 먼저 선언한 것과 같은 판단이다.

`chainId` 와 `verifyingContract` 는 배포마다 달라지므로 상수가 아니라 인자다. 조립 함수를 둔 이유는
호출부가 `name`·`version` 문자열을 직접 적지 않게 하려는 것이다 — 양쪽에서 적으면 한쪽 오타를
타입이 못 잡는다.

**타입 구조체(`PlaceBet`·`Claim`·`Withdraw`)는 넣지 않았다.** 구조는 각 컨트랙트 티켓
(`-184`·`-195`·`-198`)이 정한다. 지금 만들면 추측이 된다.

### 2-5. `reject-reasons.ts` — 코드와 문구를 같은 파일에

```ts
export const REJECT_REASON_MESSAGES: Record<RejectReason, string> = { ... };
```

`Record<RejectReason, string>` 이라 **사유를 추가하면서 문구를 빼먹으면 컴파일이 실패한다.**
코드와 문구를 다른 파일로 나누면 그 안전장치가 없어진다.

배치 베팅은 한 건이 실패해도 되돌리지 않고 거절 로그를 남긴 뒤 다음 항목으로 넘어간다.
그 로그를 인덱서가 받아 사유를 기록하고, 화면이 문구를 띄운다.

### 2-6. 설정 파일 셋

| 파일 | 왜 필요했나 |
|---|---|
| `tsconfig.json` | `typecheck` 용. `*.spec.ts` 를 포함해 테스트 코드도 타입 검사한다 |
| `tsconfig.build.json` | 빌드 용. `*.spec.ts` 를 제외한다 — 넣으면 소비자의 `dist` 타입에 jest 전역이 딸려 온다 |
| `.prettierrc` | **prettier는 설정을 파일 기준으로 찾는다.** `be/.prettierrc` 가 `packages/shared/` 파일에는 적용되지 않아, 없으면 기본값(쌍따옴표)이 적용돼 저장소 스타일과 어긋난다 |

`tsconfig.json` 에 `noUncheckedIndexedAccess` 를 켰다. `fe` 가 이 플래그를 쓰므로, 패키지 쪽에서도
켜 두어야 FE에서 쓸 때 갑자기 `undefined` 가 튀어나오지 않는다.

---

## 3. 검증 결과

실제로 돌린 명령과 결과다.

```powershell
pnpm install                              # 워크스페이스 5개 인식 (packages/shared 포함)
pnpm --filter @app/shared build           # dist/index.js + dist/index.d.ts 생성
pnpm --filter @app/shared test            # 3 suites / 32 tests passed
pnpm --filter be test                     # 6 suites / 38 tests passed (회귀 없음)
pnpm typecheck                             # be · fe · contracts · packages/shared 전부 통과
pnpm lint                                  # 통과
pnpm depcruise                             # no violations (72 modules / 185 deps)
npx prettier --check "packages/shared/src/**/*.ts"   # 통과
```

### 3-1. `be` 에서 실제로 import 되는지

의존성만 추가하고 아무도 import하지 않으면 `typecheck` 통과가 "해석이 된다" 를 증명하지 못한다.
그래서 임시 파일로 양쪽을 직접 확인한 뒤 삭제했다.

**런타임(CJS `require`)**

```
export 개수: 15
BET_STATUSES : QUEUED CONFIRMED REJECTED EXPIRED
EIP712 도메인 : PredictionMarket v1
해시 샘플     : 0x903caa93ca2b4fb078a5b85a3128d7bbdf9d82869e5150c4c664f0aff02cd2f0
```

**타입(`be` 의 tsconfig 로)** — 값·타입 import 7종을 모두 쓴 파일이 `tsc --noEmit` 을 통과했다.
계획서에서 걱정한 `composite: true` 문제가 `dist` + `.d.ts` 방식으로 실제로 해결된 것을 확인했다.

### 3-2. 테스트가 무엇을 지키나

숫자보다 어떤 불변식을 잡아 두었는지가 중요하다.

| 테스트 | 지키는 것 |
|---|---|
| `null` 과 `''` 이 같은 해시 | 인덱서 대조가 랜덤하게 실패하지 않는다 |
| 같은 초의 다른 밀리초가 같은 해시 | DB 왕복 값과 재계산 값이 어긋나지 않는다 |
| 라벨 순서가 다르면 다른 해시 | 선택지 인덱스가 뒤바뀐 채 정산되지 않는다 |
| `('ab','c')` ≠ `('a','bc')` | 필드 경계가 모호해지지 않는다 (ABI 인코딩을 쓴 이유) |
| 논스 10,000개 중복 0 | 엔트로피 소스를 잘못 바꾸면 여기서 드러난다 |
| 연속 논스의 차가 1이 아니다 | 누군가 카운터로 바꿔 놓으면 잡힌다 |
| 상태값이 컬럼 폭 이내 | `VarChar` 초과로 INSERT가 실패하지 않는다 |
| 방향별 상태의 합집합 = 전체 집합 | 어느 방향에서도 못 쓰는 죽은 값이 남지 않는다 |
| `Bet` 에 운송 중간 상태가 없다 | 배치 상태와 베팅 상태가 섞이지 않는다 |

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준 중 못 채운 것

티켓 체크리스트 다섯 항목 중 **하나가 부분 완료**다.

| 항목 | 상태 |
|---|---|
| 거절 사유 코드와 화면 문구 | ⚠️ **부분** — 문자열 코드와 문구는 넣었으나 **온체인 숫자 코드 매핑이 없다** |
| 상태 enum | ✅ 완료 (아래 참고) |
| metadataHash 직렬화 함수 | ✅ 완료 |
| EIP-712 도메인 상수 | ✅ 완료 |
| nonce 발급 유틸 | ✅ 완료 |

거절 사유는 컨트랙트가 `uint8` 로 방출할 예정이고 그 번호는 `-184` 가 정한다. 지금 임의로 번호를
붙이면 컨트랙트와 어긋난 채로 화면까지 흘러간다. 번호가 확정되면 `reject-reasons.ts` 에 매핑을
추가한다.

### 4-2. 티켓 문구와 실제가 다른 곳

티켓은 **"상태 enum 4종"** 이라고 적었지만 스키마의 `status` 컬럼은 **다섯**이다
(`BettingEvent` · `Bet` · `PointTransaction` · `TxBatch` · `RaffleEvent`). 다섯 다 정의했다.
티켓 문구는 고치지 않았다.

### 4-3. 남은 위험

| 위험 | 내용 |
|---|---|
| **ESLint가 걸려 있지 않다** | 루트 `pnpm lint` 는 `pnpm --filter be lint` 라서 `packages/shared` 를 검사하지 않는다. `tsc` strict + `noUnusedLocals`/`noUnusedParameters` + prettier로 갈음한 상태다. 별도 티켓 판단이 필요하다 |
| **EIP-712 도메인이 아직 단독 선언이다** | `-151` 이 컨트랙트에서 같은 `name`·`version` 을 써야 서명 검증이 통과한다. 티켓 코멘트로 요구했으나 코드로 강제되지 않는다 |
| **`fe` 에서의 import를 검증하지 않았다** | 계획대로 FE 파일을 건드리지 않았으므로(다른 파트 영역) FE 쪽 실제 해석은 FE 담당자가 확인해야 한다. `be`(CJS) 경로만 확인됐다 |
| **빌드 선행 의존** | 클론 직후 `be` typecheck는 `dist/*.d.ts` 를 요구한다. 루트에 `pnpm build` 를 추가해 뒀지만, CI 파이프라인에 이 단계를 넣는 일은 별도로 필요하다 |
| **`fe/features/wallet/model/types.ts`** | 2번째 줄이 아직 `packages/contracts` 라는 옛 이름을 언급한다("… 대상이 아니다"). 다른 파트 파일이라 고치지 않고 보고만 한다 |

### 4-4. 이 패키지에 의도적으로 넣지 않은 것

`packages/shared/README.md` 에 같은 내용이 있다. 기준은 **"한쪽만 바꿨을 때 조용히 틀어지는
값인가"** 이고, 아니면 넣지 않았다.

- EIP-712 타입 구조체 — 각 컨트랙트 티켓의 몫
- 여유 상수 — `-155` 의 env + `-179` 의 응답 필드로 처리된다. FE가 상수를 알 필요가 없다
- API DTO 전체 — 응답 형태는 `docs/ARCHITECTURE.md` 의 API 규약을 따른다
