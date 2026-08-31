# [S15P21A503-154] 공유 패키지 작업 계획

| | |
|---|---|
| **티켓** | [S15P21A503-154](https://ssafy.atlassian.net/browse/S15P21A503-154) — `[BE] 공유 패키지 구현` |
| **브랜치** | `feature/S15P21A503-154-shared-package` |
| **담당** | 이예준 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **우선순위 · SP** | High · 3 |

**완료 기준** (티켓 본문) — FE·BE·컨트랙트가 함께 import하는 공유 자산을 만든다.
체크리스트: ① 거절 사유 코드와 화면 문구 ② 상태 enum 4종 ③ metadataHash 직렬화 함수
④ EIP-712 도메인 상수 ⑤ nonce 발급 유틸.
**해시 함수는 C와 인덱서가 반드시 같은 구현을 써야 한다.**

---

## 2. 왜 이 작업이 필요한가

**세 파트가 같은 값을 각자 적어두고 있다.**

1. **FE가 이미 이 패키지를 기다린다.** `fe/src/features/auth/model/types.ts` 첫 줄:
   > `packages/contracts` 가 나오면 이 파일을 지우고 거기서 import 하도록 교체한다.

   FE는 임시 타입으로 화면을 만들어 두고 교체 지점을 주석으로 표시해 둔 상태다.

2. **해시 구현이 둘이면 `-178`이 무의미해진다.** `-177`(관리자 이벤트 생성 API)이 metadataHash를
   계산해 온체인에 커밋하고, `-178`이 **같은 함수로 재계산해 대조**한다. 두 벌이면 "대조" 라는
   행위 자체가 성립하지 않는다. 티켓이 이 한 줄만 별도로 강조한 이유다.

3. **상태 문자열을 DB가 지켜주지 않는다.** ERD v4.3(`-152`)은 상태를 `String @db.VarChar(20)`으로
   두고 Prisma `enum`도 CHECK 제약도 걸지 않았다. `'CONFIRMD'` 같은 오타가 조용히 저장된다.
   막을 수 있는 곳은 타입 하나뿐이다.

4. **`-153`이 남긴 짝이다.** 관리자 전송 포트는 `metadataHash: string`을 **받기만 하고 만들지
   않는다**(의도적). 만드는 쪽이 여기다. 지금은 그 함수가 없어서 `-177`을 시작할 수 없다.

---

## 3. 현재 상태

### 3-1. 있는 것과 없는 것

| 항목 | 상태 |
|---|---|
| `pnpm-workspace.yaml`의 `packages/*` | **있음** — 패키지를 추가하면 바로 워크스페이스에 편입된다 |
| `packages/test-vectors/` | **README만 있음.** `package.json`이 없어 실제 패키지가 아니다 |
| 워크스페이스 패키지를 참조하는 곳 | **0곳** — `be`·`fe`·`contracts` 어디에도 `workspace:*` 의존성이 없다 |
| Prisma `enum` 블록 | **0개.** 상태는 전부 `String @db.VarChar` |
| `metadataHash` 해시 대상 | **확정** — "제목+설명+라벨 배열+startsAt" (스키마 주석 + 상태머신 규칙 6이 일치) |
| 상태값 목록 | **5종 전부 확정** — 상태머신 문서 + 사용자 결정 (§3-2) |
| 거절 사유의 종류 | `-184` 본문에 이름만 — 마감 시각 · 금액 범위 · 중복 참가 · 잔액 부족 |

### 3-2. 상태값 — 상태머신 문서 반영 결과

상태머신 문서(사용자 제공)로 이벤트 두 종이, 나머지 세 종은 사용자 결정으로 확정됐다.

| 대상 | 값 | 폭 | 출처 |
|---|---|---|---|
| `BettingEvent.status` | `OPEN` · `CLOSED` · `SETTLED` · `CANCELLED` | 9 ≤ 20 | 상태머신 |
| `RaffleEvent.status` | `OPEN` · `CLOSED` · `DRAWN` | 6 ≤ 20 | 상태머신 |
| `PointTransaction.status` | `REQUESTED` · `PAID`(CHARGE만) · `BURNED`(WITHDRAW만) · `COMPLETED` · `FAILED` | 9 ≤ 30 | 사용자 확정 |
| `TxBatch.status` | `BUILDING` · `SUBMITTED` · `MINED` · `CONFIRMED` · `FAILED` | 9 ≤ 20 | 사용자 확정 |
| `Bet.status` | `QUEUED` · `CONFIRMED` · `REJECTED` · `EXPIRED` | 9 ≤ 20 | 사용자 확정 |

> **"4종"이 아니라 5종이다.** 티켓 문구는 4종이라고 적었지만 `status` 컬럼은 다섯이고 다섯 다
> 정의됐다. 티켓 문구를 고치지 않고 그대로 두되, 결과 문서에 이 차이를 적는다.

`PointTransaction`은 값 하나가 방향에 종속된다 — `PAID`는 `CHARGE`에만, `BURNED`는 `WITHDRAW`에만
나온다. 그래서 상태 목록만으로는 유효한 조합을 표현할 수 없다. **어느 방향에서 쓸 수 있는 값인지를
타입으로 좁혀 둔다** (§4-4).

`TxBatch.status`의 `CONFIRMED`·`FAILED`는 각각 `Bet.status`·`PointTransaction.status`와 글자가
겹친다. 별개의 `as const` 객체라 충돌은 아니지만, **한 파일에서 이름이 겹치므로 상수 이름에
접두사를 붙인다**(`BET_STATUSES` / `TX_BATCH_STATUSES` …).

상태머신에서 확인한 것 중 설계에 영향을 주는 것:

- **`CLOSED`는 DB 전용 상태다.** 체인 로그가 없고 갱신 주체가 마감 잡이다. 즉 상태값은
  온체인 이벤트 이름과 1:1이 아니다 — 컨트랙트 ABI에서 유도할 수 없고 여기서 정의해야 한다.
- **접수 가드는 status가 아니라 시각 기준이다** (`closesAt − 여유 상수 > now()`). status는
  조회·표시용이다. 그래서 `-179`의 "타임스탬프에서 파생"과 `status` 컬럼의 공존은 모순이 아니다
  (이전 계획서의 Q5는 해소됐다).
- **여유 상수는 이 패키지에 넣지 않는다.** `-155`가 env로 관리하고(`로컬 15초 / Sepolia 60초`),
  `-179`가 화면 마감을 계산해 **응답에 실어 내려준다.** FE가 상수를 알 필요가 없다.
- **규칙 7 — 배치는 베팅 전용이지만 EIP-712 + 대납 구조는 claim·withdraw도 동일하다.**
  즉 EIP-712 도메인은 세 흐름이 공유한다. 도메인을 공유 패키지에 두는 것이 맞다.

### 3-3. 컨트랙트는 해시를 계산하지 않는다

`-176`이 "표시 문자열은 올리지 않고 **해시만 커밋**한다"고 정했다. 컨트랙트는 `bytes32`를 받아
저장할 뿐 해싱을 하지 않는다. **따라서 metadataHash 함수는 순수 오프체인 자산이고 `-151`을
기다릴 이유가 없다.** 소비자는 `-177`(생성)과 `-178`(재계산 대조)뿐이다.

상태머신 규칙 6이 이 함수의 존재 이유를 다시 못 박는다 — "온체인 커밋 후 메타데이터 수정 금지.
metadataHash 검증과 어긋나므로."

### 3-4. 세 소비자의 tsconfig가 서로 다르다

| | `be` | `fe` | `contracts` |
|---|---|---|---|
| `module` | `commonjs` | `esnext` | `commonjs` |
| `moduleResolution` | `node` | `bundler` | `node` |
| 패키지 타입 | (CJS) | `"type": "module"` | (CJS) |
| 빌드 | `tsc --noEmit`, `composite: true` | `tsc -b` (project references) | `tsc --noEmit` |
| 특이 플래그 | — | `verbatimModuleSyntax`, `noUncheckedIndexedAccess`, **`erasableSyntaxOnly`** | — |

두 가지가 곧바로 결론이 된다.

- **`fe`의 `erasableSyntaxOnly: true` 때문에 TypeScript `enum`을 쓸 수 없다.** TS `enum`은 런타임
  코드를 만들어내므로 "지울 수 있는 문법"이 아니다. 티켓이 "enum"이라고 적었지만 구현은
  **`as const` + 유니온 타입**이어야 한다. FE가 이미 그 스타일을 쓰고 있다.
- **원본 TS 직접 import은 `be`·`fe` 양쪽에서 걸린다.** `be`는 `composite: true`라 `include` 밖
  `.ts`에서 "not listed within file list"로 실패하고, `fe`는 `tsc -b` 빌드 모드라 `.d.ts`를
  요구한다. → §4-0 결정 3.

---

## 4. 무엇을 할 것인가

### 4-0. 확정된 결정 (사용자 확인 완료)

| # | 결정 | 근거 |
|---|---|---|
| 1 | **`packages/shared` + `@app/shared`** | 루트 `contracts/`(Solidity)와 이름이 겹치지 않는다. FE 주석 2곳이 `packages/contracts`라고 적혀 있어 **FE 담당자에게 알려야 한다**(§6) |
| 2 | 상태는 `as const` + 유니온 | `fe`의 `erasableSyntaxOnly` |
| 3 | **`tsc` 빌드 — CJS + `.d.ts`를 `dist/`로 emit** | 새 의존성 없이 세 소비자를 모두 만족하는 유일한 방법 |
| 4 | **EIP-712 `name`·`version`을 이쪽이 정해 상수로 고정** | `-151`이 시작 전이다. `-153`에서 함수 시그니처를 먼저 선언한 것과 같은 방식. `-151`에 "이 값을 쓰라"고 요구한다 |

### 4-1. 체크리스트 5항목의 실행 가능성

| # | 항목 | 지금 가능? | 비고 |
|---|---|---|---|
| ③ | metadataHash 직렬화 | **가능** | 컨트랙트가 해싱하지 않는다 (§3-3) |
| ⑤ | nonce 발급 유틸 | **가능** | 비트맵 논스는 임의 uint256 (`-183`) |
| ④ | EIP-712 도메인 상수 | **가능** | 결정 4 — 선언하고 고정 |
| ② | 상태 enum | **가능** | 5종 전부 확정 (§3-2). 티켓은 "4종"이라 적었지만 컬럼은 다섯이다 |
| ① | 거절 사유 코드와 문구 | **부분** | 문자열 코드와 문구는 지금. **온체인 숫자 코드 매핑은 `-184` 확정 후** |

①의 온체인 숫자 코드 매핑만 자리를 비워 두고, 나머지는 전부 이번에 채운다.

### 4-2. 만들 파일

```text
packages/shared/
├── package.json                     신규  @app/shared · build 스크립트 · ethers peerDep
├── tsconfig.json                    신규  CJS + .d.ts → dist/
├── README.md                        신규  무엇이 들어가고 무엇이 안 들어가는지
└── src/
    ├── index.ts                     신규  공개 표면 (re-export 전용, 로직 없음)
    ├── metadata-hash.ts             신규  ③
    ├── metadata-hash.spec.ts        신규
    ├── nonce.ts                     신규  ⑤
    ├── nonce.spec.ts                신규
    ├── eip712.ts                    신규  ④
    ├── statuses.ts                  신규  ②  상태 5종
    └── reject-reasons.ts            신규  ①

be/package.json                      수정  "@app/shared": "workspace:*"
```

### 4-3. `metadata-hash.ts` — 이 티켓의 핵심

```ts
export interface EventMetadata {
  title: string;
  /** 스키마에서 nullable. 빈 문자열로 정규화해 해싱한다 — null 과 '' 이 다른 해시를 내면 안 된다. */
  description: string | null;
  /** optionIndex 순서. 배열 순서가 곧 해시에 들어가는 순서다. */
  labels: string[];
  startsAt: Date;
}

export function computeMetadataHash(meta: EventMetadata): string;
```

인코딩은 **ABI 인코딩 후 keccak256**:

```
keccak256(abi.encode(string title, string description, string[] labels, uint64 startsAt))
```

- JSON 직렬화를 쓰지 않는 이유: 키 순서·공백·유니코드 이스케이프에 따라 바이트가 달라진다.
  "같은 구현"을 보장해야 하는 함수에서 그 여지를 남기면 안 된다.
- `startsAt`은 `Date` → unix seconds(`uint64`). `-153`의 `closesAt`과 같은 규칙으로
  밀리초/초 혼동을 경계에서 끝낸다.
- `ethers`의 `AbiCoder`·`keccak256`을 쓴다. **새 의존성이 없다** — 세 소비자 모두 이미 `ethers`를
  갖고 있다. `peerDependencies`로 선언한다.
- **버전 필드를 넣지 않는다.** 포맷이 바뀌면 기존 행의 해시가 안 맞게 되지만, 지금 넣는 것은
  일어나지 않은 일에 대한 대비다(CLAUDE.md 2-2). 이 판단을 README에 적어 둔다.

### 4-4. 나머지 파일

| 파일 | 내용 |
|---|---|
| `nonce.ts` | `issueNonce(): string` — `randomBytes(32)` → uint256 10진 문자열. `Bet.nonce VarChar(78)`에 맞는다. 비트맵 논스라 순차일 필요가 없다(`-183`) |
| `eip712.ts` | `EIP712_DOMAIN_NAME`·`EIP712_DOMAIN_VERSION` 상수 + `chainId`·`verifyingContract`를 받아 도메인 객체를 만드는 함수. **타입 구조체(PlaceBet·Claim·Withdraw)는 넣지 않는다** — `-184`·`-195`·`-198`의 몫 |
| `statuses.ts` | 상태 5종. 상수 이름에 대상 접두사를 붙인다(`BET_STATUSES` 등) — 값이 서로 겹치기 때문. `PointTransaction`은 방향별 허용 값을 타입으로 좁힌다: `CHARGE`는 `REQUESTED`→`PAID`→`COMPLETED`/`FAILED`, `WITHDRAW`는 `REQUESTED`→`BURNED`→`COMPLETED`/`FAILED` |
| `reject-reasons.ts` | `REJECT_REASONS`(`as const`) + 화면 문구 맵. `-184`의 네 사유부터. 숫자 코드 매핑은 자리를 비워 둔다 |
| `index.ts` | re-export만. 로직을 두지 않는다 |

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 워크스페이스 편입 | `pnpm install` 후 `pnpm -r list --depth -1`에 `@app/shared`가 보인다 |
| 빌드 산출물 | `pnpm --filter @app/shared build` → `dist/index.js` + `dist/index.d.ts` 존재 |
| `be`에서 import | 의존성 추가 후 `pnpm --filter be typecheck` 통과 |
| 해시 결정성 | 같은 입력 → 같은 해시, 필드 하나만 바꾸면 다른 해시 |
| `description` 정규화 | `null`과 `''`이 **같은** 해시를 낸다 |
| `startsAt` 초 절삭 | 같은 초 안의 다른 밀리초가 같은 해시를 낸다 |
| 라벨 순서 민감성 | `['두산','LG']`와 `['LG','두산']`이 **다른** 해시를 낸다 |
| 논스 | 10,000개 생성 후 중복 0, 전부 78자 이하 10진 문자열 |
| 상태값이 스키마 폭에 맞는다 | 5종의 모든 값이 해당 컬럼 폭 이내 (최장 9자, 컬럼 20~30) |
| 워크스페이스 무손상 | MR 직전 1회 루트 `pnpm lint`, `pnpm typecheck` (`fe`·`contracts` 포함) |

> `fe`에서의 실제 import는 검증하지 않는다 — 의존성을 추가하지 않으므로(§6).
> `be` 통과로 "빌드 산출물이 CJS 소비자에게 먹힌다"까지만 확인한다.

---

## 6. 하지 않을 것

- **`fe/` 파일을 고치지 않는다.** `auth/model/types.ts` 교체는 FE 담당자의 영역이고 CLAUDE.md 3번이
  금지한다. 다만 **패키지 이름이 주석과 다르므로**(`packages/contracts` → `packages/shared`)
  준비 완료와 함께 티켓 코멘트로 알린다.
- **`contracts/`에 의존성을 추가하지 않는다.** 부를 쪽이 없다. 필요해지면 `-151`이 넣는다.
- **EIP-712 타입 구조체를 정의하지 않는다.** 구조는 각 컨트랙트 티켓이 정한다.
- **여유 상수를 넣지 않는다.** `-155`의 env + `-179`의 응답 필드로 처리된다 (§3-2).
- **`packages/test-vectors`를 손대지 않는다.** `-192`가 채운다.
- **거절 사유의 온체인 숫자 코드를 정하지 않는다.** `-184`가 컨트랙트에서 정한다.
- **DB에 CHECK 제약을 추가하지 않는다.** 이 티켓은 타입 레벨만 맡는다.

---
## 7. 열린 질문 — 없음

착수 전 다섯 건이 모두 사용자 확인으로 닫혔다. 근거는 각 절에 남겼다.

| 질문 | 결정 | 절 |
|---|---|---|
| 패키지 이름 | `packages/shared` + `@app/shared` | §4-0 |
| 소비 방식 | `tsc` 빌드 — CJS + `.d.ts` | §4-0 · §3-4 |
| EIP-712 `name`·`version` | 이쪽이 정해 고정, `-151`에 요구 | §4-0 |
| 상태값 5종 | 전부 확정 (상태머신 문서 + 사용자 결정) | §3-2 |
| `Bet.status`의 `EXPIRED` | **넣는다** — 만료는 로그 없이 일어나므로 `REJECTED`와 근거가 다르다 | §3-2 |
