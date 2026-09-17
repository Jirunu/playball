# [S15P21A503-715] nft_mints 테이블과 1회 제한 부분 유니크 인덱스 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-715](https://ssafy.atlassian.net/browse/S15P21A503-715) `[BE] nft_mints 테이블과 1회 제한 부분 유니크 인덱스 추가` |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-715-nft-mints-table` (`develop` 기준) |
| 계획서 | [`S15P21A503-715-nft-mints-table.md`](../../plan/backend/S15P21A503-715-nft-mints-table.md) |
| 우선순위 · SP | Medium · 3 |

**한 줄 결과** — `nft_mints` 표를 만들고, **1인 1발행을 DB 가 물리적으로 막는 부분 유니크
인덱스**를 마이그레이션 SQL 에 직접 넣었다. 제약이 실제로 작동하는지는 앱 코드를 우회한 raw
SQL 테스트로 확인했다.

---

## 0. 먼저 알아야 할 용어

| 용어 | 뜻 |
|---|---|
| **마이그레이션** | DB 구조를 바꾸는 SQL 파일. 순서대로 쌓이고, 각 환경에 한 번씩 적용된다 |
| **Prisma** | 이 프로젝트의 ORM. `schema.prisma` 한 파일로 모델을 정의하면 마이그레이션 SQL 을 만들어 준다 |
| **유니크 인덱스** | "이 컬럼 값이 중복되면 안 된다"를 **DB 가** 강제하는 장치. 앱 코드를 우회해도 막힌다 |
| **부분(partial) 유니크** | *"어떤 조건을 만족하는 행들 사이에서만"* 중복을 막는 것. `WHERE` 절이 붙는다 |
| **CID** | IPFS 에 올린 파일의 주소. 내용의 해시라 같은 파일은 항상 같은 CID 다 |
| **핀(pin)** | IPFS 에 파일을 올려 유지하는 것. **한 번 퍼지면 회수할 수 없다** |

---

## 1. 이 표가 푸는 문제

NFT 발행은 **사용자당 1회**다. 그런데 *"1회를 썼다"* 를 무엇으로 판정할지가 간단하지 않다.

```text
① 진행 중 행 확인
      ↓
② Pinata 업로드          여기까지는 되돌릴 수 있다 (unpin)
      ↓
③ imageCid 기록          🔴 관문 — 이 표의 부분 유니크 인덱스가 여기서 막는다
      ↓
④ 실패하면 unpin
      ↓
⑤ 체인 전송              여기부터 되돌릴 수 없다
```

**기준은 행의 존재가 아니라 `imageCid` 의 존재다.** 생성 실패·폐기·30분 만료로 행은 여러 개
생기고, 사용자는 **핀 전이면 몇 번이든 다시 시도할 수 있어야 한다.**
[ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) 가 `userId @unique`(대안 F)를 기각한 이유가
그것이다 — 행 하나가 그 사람의 기회를 영영 소모해 버린다.

그 성질을 정확히 표현하는 것이 부분 유니크 인덱스이고, **Prisma 스키마 언어로는 표현할 수
없다.** 그래서 마이그레이션 SQL 에 직접 쓴다.

---

## 2. 구조 — 무엇이 어디에 생겼나

```
be/
├── prisma/
│   ├── schema.prisma                                   ← NftMint 모델 + User 관계 한 줄
│   └── migrations/
│       └── 20260917074339_add_nft_mints/migration.sql  ← 신규
└── test/
    └── db-constraints.integration-spec.ts              ← describe 하나 추가
```

| 파일 | 변경 |
|---|---|
| `be/prisma/schema.prisma` | `NftMint` 모델(섹션 17) + `User.nftMints` 한 줄 |
| `be/prisma/migrations/20260917074339_add_nft_mints/migration.sql` | 신규 — Prisma 생성분 + **손으로 쓴 부분 유니크 인덱스** |
| `be/test/db-constraints.integration-spec.ts` | `describe` 1개 · 테스트 3개 추가 |

**파이프라인 코드는 한 줄도 만들지 않았다.** 서비스·워커·API·DTO·상태 전이·만료 배치 전부
후속 티켓이다.

### 컬럼

| 컬럼 | 타입 | 무엇 |
|---|---|---|
| `userId` | `BigInt` | 관문의 기준 |
| `sourceImage` | `Bytes?` | 원본 사진. **생성 성공 즉시 `NULL`** (얼굴 사진이다) |
| `generatedImage` | `Bytes?` | AI 생성 결과. 30분 미결정 시 폐기 |
| `imageCid` | `String?` | 🔴 **관문.** 채워지는 순간 잠긴다 |
| `pinataFileId` | `String?` | **삭제에 필요. CID 로는 Pinata 파일을 못 지운다** |
| `status` | `String` | `GENERATING → DECIDING → MINTING → MINTED / FAILED` (잠정) |
| `spentMileage` | `BigInt?` | 차감 시점 스냅샷 ([ADR-0016](../../adr/0016-nft-mint-mileage-deduction.md)) |
| `tokenId` | `BigInt?` | 인덱서가 채운다. 1부터 순차, 0 을 쓰지 않는다 |
| `chainId` · `txHash` · `logIndex` · `blockNumber` | nullable | 프로젝션 공통 4종 |

**넣지 않은 것** — 서명본(`signature`·`nonce`·`deadline`) · `failReason` · 별도 만료 시각.
완료 기준에도 ADR 에도 없고, 파이프라인 설계가 정할 것이다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 부분 유니크 인덱스는 마이그레이션에 직접 쓴다

```sql
CREATE UNIQUE INDEX "nft_mints_user_pinned_unique"
    ON "nft_mints" ("userId")
    WHERE "imageCid" IS NOT NULL;
```

**새로 발명한 방식이 아니다.** 바로 직전 티켓([-693](https://ssafy.atlassian.net/browse/S15P21A503-693))이
`claim_requests` 에 같은 것을 넣었고, 더 거슬러 올라가면 `users` 의 잔액 CHECK 제약
([ADR-0010](../../adr/0010-balance-check-constraints.md))이 같은 이유로 SQL 에 직접 쓰여 있다.
**형식이 이미 정해져 있어 그대로 따랐다.**

⚠️ **`schema.prisma` 만 읽는 사람에게는 이 제약이 보이지 않는다.** 그래서 마이그레이션과 모델
양쪽에 짝이 되는 주석을 남겼다 — ADR-0010 마이그레이션이 *"지우려면 이 파일을 봐야 한다"* 로
세워 둔 관례다.

### 3-2. ⚠️ 계획을 하나 바꿨다 — `onDelete: Cascade`

**착수 전 계획은 `claim_requests` 와 같은 `Restrict` 였다. 구현 중에 바꿨고, 계획서
§6-1 에 근거를 적었다.**

`event_comments` 와 `user_consents` **둘 다** `user` 관계에 `Cascade` 를 쓰고 있고 이유가
이렇게 적혀 있다.

> Prisma 의 필수 관계 기본값은 `Restrict` 인데, **e2e 41개 파일이 `prisma.user.deleteMany`
> 로 사용자를 직접 지운다.** 기본값이면 가입 API 를 태운 스펙이 FK 위반으로 깨진다 —
> 지금은 3개지만 **가입 API 를 쓰는 스펙이 생길 때마다 같은 함정을 다시 만난다.**
> — `UserConsent.user` 주석

발행 파이프라인이 붙으면 e2e 가 `nft_mints` 행을 만들게 되므로 **정확히 그 함정에 걸린다.**
`claim_requests` 가 `Restrict` 로 버티는 것은 그 행을 만드는 스펙이 스스로 치우기 때문이지
`Restrict` 가 더 옳아서가 아니다.

🔴 **대가가 있고 스키마 주석에 적었다** — 행이 사라지면 `pinataFileId` 도 사라져 **그 핀을
영영 정리할 수 없다**(무료 한도 500개). 운영에 사용자 삭제 경로가 생기면 다시 봐야 한다.

### 3-3. `Bytes` 는 이 스키마에 처음이다

`schema.prisma` 전체에 `Bytes` 가 **0건**이었다. 이미지 하나가 수 MB 인데
**Prisma 는 `select` 를 주지 않으면 모든 컬럼을 가져온다** — 목록 조회에서 무심코 읽으면
이미지가 통째로 딸려 온다. 조회 코드는 후속 티켓이지만 **경고는 지금 모델 주석에 남겼다.**

### 3-4. 테스트는 앱을 우회해 DB 를 직접 때린다

`db-constraints.integration-spec.ts` 의 방침을 따랐다 — 그 파일 머리말이 *"앱 코드를 거치지
않고 raw SQL 로 직접 때려도 DB 가 거절하는가"* 를 보는 곳이라고 적어 뒀다. 새 파일을 만들지
않고 `describe` 하나를 더했다.

```ts
const insertMint = (imageCid: string | null) =>
  prisma.$executeRaw`
    INSERT INTO "nft_mints" ("userId", "status", "imageCid", "updatedAt")
    VALUES (${userId}, 'DECIDING', ${imageCid}, now())
  `;
```

`updatedAt` 을 직접 넣는 이유 — `@updatedAt` 은 **Prisma 가** 채우는 값이라 DB 기본값이 없다
(생성된 마이그레이션에서 확인: `"updatedAt" TIMESTAMPTZ(3) NOT NULL`, DEFAULT 없음).

테스트 셋이 보는 것:

| 테스트 | 확인하는 것 |
|---|---|
| `imageCid` 채워진 행은 사용자당 하나뿐이다 | 중복이 **거부**된다 |
| `imageCid` 가 NULL 인 행은 여러 개 만들 수 있다 | 제약이 **부분적**이다 — 재시도가 살아 있다 |
| 핀 전 시도가 쌓여 있어도 하나만 핀될 수 있다 | 둘이 **함께** 성립한다 |

---

## 4. 검증 결과

| 대상 | 명령 | 결과 |
|---|---|---|
| 마이그레이션 적용 (테스트 DB) | `node prisma/db-sync.mts .env.test` | **적용됨** — `20260917074339_add_nft_mints` |
| 제약 스펙 (기존 11 + 신규 3) | `jest --config test/jest-e2e.json test/db-constraints…` | **14 passed** |
| 🔴 **CI 드리프트 검사** | `prisma migrate diff --from-migrations … --to-schema … --exit-code` | **`No difference detected.` · exit 0** |
| 백엔드 단위 전체 | `npx jest` (be) | **1628 passed** / 72 suites |
| 린트 | `pnpm lint` | **통과** (1회 실패 → 포맷 1곳 수정 → 통과) |
| 타입체크 | `pnpm typecheck` | **통과** (be · fe · shared · contracts) |

### 완료 기준 대조

| # | 기준 | 결과 |
|---|---|---|
| 1 | 모델이 원본/생성 이미지 · `imageCid` · Pinata 파일 id · 상태 · 온체인 좌표를 담는다 | ⭕ (+ ADR-0016 의 `spentMileage`) |
| 2 | 마이그레이션에 부분 유니크 인덱스가 있다 | ⭕ `nft_mints_user_pinned_unique` |
| 3 | 스키마에 그 제약을 설명하는 주석이 있다 | ⭕ `NftMint` 모델 주석 |
| 4 | 중복은 실패하고 NULL 은 여러 개 된다는 테스트가 있다 | ⭕ 테스트 3개 |

### 🔴 "인덱스가 진짜 걸렸나"를 무엇으로 확인했나

계획서 §4-2 는 `pg_indexes` 를 직접 조회하겠다고 했다. **더 강한 증거가 이미 있어서 하지
않았다.**

```ts
await expect(insertMint('…-second')).rejects.toThrow(/nft_mints_user_pinned_unique/);
```

이 단언은 **Postgres 가 그 이름의 인덱스로 거절해야만** 통과한다. 인덱스가 없으면 INSERT 가
성공해 단언이 깨진다. 카탈로그에 이름이 있는지 보는 것보다, **그 이름으로 실제 거절이
일어나는지** 보는 쪽이 강하다.

> 중간에 인덱스를 잠시 떼고 실패를 확인하는 실험을 시도했지만, Prisma 7 의
> `db execute` 플래그 조합이 받아들여지지 않아 **두 번 다 usage 에러로 끝났다 — DB 는 건드리지
> 않았다.** 직후 같은 스펙을 다시 돌려 14개 통과를 확인해 DB 상태가 그대로임을 확인했다.

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 실행하지 않은 것

- **개발 DB(5442)에는 적용하지 않았다.** 테스트 DB(5443)에만 적용했다. 개발 DB 는
  [-724](https://ssafy.atlassian.net/browse/S15P21A503-724) 세션이 지금 쓰고 있고, `pnpm dev`
  가 뜰 때 `db-sync.mts` 가 자동으로 적용한다(`migrate deploy`). 추가 작업이 필요 없다.
- **e2e 전체를 돌리지 않았다.** 제약 스펙만 돌렸다. 이 변경은 **새 표를 더하기만** 하고 기존
  표·컬럼을 건드리지 않아 다른 스펙이 볼 것이 없다. CI 가 전체를 돈다.

### 5-2. 남은 위험

- 🔴 **`Cascade` 의 대가** — 사용자가 지워지면 `pinataFileId` 가 함께 사라져 **그 핀을 영영
  정리할 수 없다.** Pinata 무료 한도가 파일 500개라 누적되면 상한에 닿는다. 운영에 사용자
  삭제 경로가 생기면 이 결정을 다시 봐야 한다.
- 🟡 **`status` 값 5개는 잠정이다.** ADR-0014 가 `DECIDING`·`MINTING` 을, ADR-0016 이
  `FAILED` 를 못 박았고 나머지는 이 티켓이 채웠다. **FK 도 CHECK 도 없어 DB 는 아무 문자열이나
  받는다**(`user_consents.type` 과 같다). 파이프라인 티켓이 상수와 전이를 만들 때 바뀔 수 있다.
- 🟡 **`Bytes` 가 처음이라 실측 데이터가 없다.** 이미지 수 MB 를 `bytea` 에 넣었을 때의 크기·
  성능은 아직 아무도 재 보지 않았다. 모델 주석에 `select` 경고를 남긴 것이 지금 할 수 있는
  전부다.
- 🟡 **부분 유니크는 "우리 DB" 만 막는다.** 릴레이어가 실수로 두 번 보내는 것은 컨트랙트의
  CID 가드가 막는다(ADR-0015 §결정 5). **두 가드는 서로 다른 축**이라 어느 하나로 갈음할 수 없다.

### 5-3. 이어서 필요한 것

| 티켓(안) | 내용 |
|---|---|
| `[BE] NFT 생성 파이프라인` | 업로드 → GPU 생성 → 30분 결정 → 민팅 워커. 상태 전이·만료 배치 — **에픽에 아직 없다** |
| `[BE] NFT 발행 마일리지 차감 구현` | ADR-0016 §결정 1·2. `spentMileage` 를 채우는 쪽 |
| `[BE] PlayerCard 감시 주소 추가 + tokenId 기록` | 이 표의 `tokenId`·좌표 4종을 채우는 쪽 |

### 5-4. 범위 밖에서 발견한 것

- 🟡 `db-constraints.integration-spec.ts` 의 `cleanUp()` 에 `nftMint` 삭제를 **넣지 않았다.**
  FK 가 `Cascade` 라 `user.deleteMany` 가 함께 지운다 — 넣으면 중복이다. 나중에 FK 를
  `Restrict` 로 바꾸면 **이 파일이 먼저 깨진다.**
