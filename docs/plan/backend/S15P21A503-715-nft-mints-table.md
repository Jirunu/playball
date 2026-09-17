# [S15P21A503-715] nft_mints 테이블과 1회 제한 부분 유니크 인덱스 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-715](https://ssafy.atlassian.net/browse/S15P21A503-715) |
| 제목 | [BE] nft_mints 테이블과 1회 제한 부분 유니크 인덱스 추가 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-715-nft-mints-table` (`develop` 기준, worktree) |
| 담당 | 이예준 (티켓 담당자) |
| 우선순위 · SP | Medium · 3 |
| 근거 문서 | [`adr/0014-nft-image-pin-on-mint.md`](../../adr/0014-nft-image-pin-on-mint.md) §결정 · [`adr/0016-nft-mint-mileage-deduction.md`](../../adr/0016-nft-mint-mileage-deduction.md) §결정 1 · [`pinata_integration.md`](../../pinata_integration.md) §5 |

**완료 기준(티켓 원문)**

1. `nft_mints` 모델이 있고 **원본/생성 이미지 · `imageCid` · Pinata 파일 id · 상태 · 온체인 좌표**를 담는다
2. 마이그레이션에 부분 유니크 인덱스가 들어 있다 — `ON nft_mints ("userId") WHERE "imageCid" IS NOT NULL`
3. Prisma 스키마에 그 제약을 설명하는 주석이 있다
4. 같은 사용자로 `imageCid` 가 채워진 행을 두 번 만들려 하면 **실패하고**, `imageCid` 가 `NULL` 인 행은 **여러 개** 만들 수 있다는 테스트가 있다

---

## 1. 왜 이 작업이 필요한가

NFT 발행 파이프라인이 **행을 쓸 표가 없다.** 그런데 이 표는 단순한 저장소가 아니라
**되돌릴 수 있는 것과 없는 것을 가르는 경계**다.

[ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) 가 정한 순서에서 세 번째 단계가 관문이다.

```
① 진행 중 행 확인
      ↓
② Pinata 업로드          ← 여기까지는 되돌릴 수 있다 (unpin)
      ↓
③ imageCid 기록          ← 🔴 관문. 부분 유니크 인덱스가 1인 1민팅을 강제
      ↓
④ 실패하면 unpin
      ↓
⑤ 체인 전송              ← 여기부터 되돌릴 수 없다
```

**"1회 제한"의 기준이 행의 존재가 아니라 `imageCid` 의 존재**라는 것이 핵심이다. ADR-0014 가
대안 F(`userId @unique`)를 기각한 이유가 그것이다 — 생성 실패·폐기·만료로 행은 여러 개
생긴다. 사용자는 **핀 전이면 몇 번이든 다시 시도**할 수 있어야 하고, `imageCid` 가 채워지는
순간 잠겨야 한다.

그 성질을 정확히 표현하는 것이 **부분 유니크 인덱스**이고, **Prisma 스키마 언어로는 표현할 수
없다.** 그래서 마이그레이션 SQL 에 직접 쓴다.

[ADR-0016](../../adr/0016-nft-mint-mileage-deduction.md)(내가 -717 에서 쓴 것)이 컬럼 하나를
더 요구한다 — `spentMileage`. 차감액을 **차감 시점 스냅샷**으로 남겨야 비용 상수를 나중에
바꿔도 과거가 왜곡되지 않는다.

---

## 2. 현재 상태

### 2-1. 이미 있는 선례 — 그대로 따르면 된다

**부분 유니크 인덱스는 이 저장소에 처음이 아니다.** 바로 직전 티켓([-693](https://ssafy.atlassian.net/browse/S15P21A503-693))이
`claim_requests` 에 같은 것을 넣었다.

[`20260916080000_add_claim_requests/migration.sql:34-48`](../../../be/prisma/migrations/20260916080000_add_claim_requests/migration.sql)

```sql
-- 🔴 미결 접수는 (이벤트, 지갑) 당 하나다 (S15P21A503-693).
--
-- Prisma 스키마가 **부분 유니크를 표현하지 못해** 여기에 직접 쓴다. …
CREATE UNIQUE INDEX "claim_requests_event_wallet_pending_unique"
    ON "claim_requests" ("eventId", "walletAddress")
    WHERE "status" = 'ACCEPTED';
```

그리고 스키마 쪽에 짝이 되는 주석이 있다
([`schema.prisma:617-625`](../../../be/prisma/schema.prisma)). **형식이 이미 정해져 있으므로
새로 발명하지 않는다.**

> 🔴 이 선례가 **CI 드리프트 검사를 통과하고 있다**는 것이 중요하다. Jenkins 가
> `prisma migrate diff --from-migrations … --to-schema … --exit-code` 로 드리프트를 잡는데,
> `claim_requests` 의 부분 유니크가 develop 에 들어간 뒤에도 CI 가 돌고 있다. 같은 모양이면
> 같은 결과를 기대할 수 있다 — 다만 §4 에서 **직접 확인한다.**

### 2-2. 온체인 좌표는 "프로젝션 공통 4종"이 관례다

스키마 전체가 `chainId` · `txHash` · `logIndex` · `blockNumber` 넷을 한 묶음으로 쓴다
(`bets:537-541`, `point_transactions:710-713` 등). 인덱서가 채우는 표는 **전부 nullable** 이고
*"CONFIRMED 시 인덱서가 채운다"* 주석이 붙어 있다. 같은 모양으로 간다.

### 2-3. 🔴 `Bytes` 는 이 스키마에 **처음** 들어온다

`schema.prisma` 전체에 `Bytes` 가 **0건**이다. ADR-0014 는 원본 사진과 생성 결과를 DB
`bytea` 에 두기로 했으므로, 이 표가 첫 사용처가 된다. §6 에 함정을 적었다.

### 2-4. 제약 테스트를 넣을 자리가 이미 있다

[`be/test/db-constraints.integration-spec.ts`](../../../be/test/db-constraints.integration-spec.ts)
가 *"앱 코드를 거치지 않고 raw SQL 로 직접 때려도 DB 가 거절하는가"* 를 보는 파일이다.
파일 머리말이 **일부러 원장 함수를 쓰지 않고 `$executeRaw` 로 직접 쓴다**고 방침을 적어 뒀다.
완료 기준 4 가 묻는 것이 정확히 그것이라 **새 파일을 만들지 않고 여기에 넣는다.**

### 2-5. 테스트 DB 가 떠 있다

`docker ps` 로 확인했다 — **`infra-db-test-1` 이 가동 중**이고 `be/.env.test` 도 있다.
제약 테스트를 실제로 돌릴 수 있다.

> ⚠️ 정정 — 직전 티켓([-714](https://ssafy.atlassian.net/browse/S15P21A503-714)) 결과 문서에
> *"로컬 인프라가 떠 있지 않다"* 고 적었는데 **사실이 아니었다.** 확인하지 않고 단정했다.
> (-714 의 결론 자체는 유효하다 — e2e 는 `mock` 어댑터라 그 코드를 지나가지 않는다.)

---

## 3. 무엇을 할 것인가

| 파일 | 변경 |
|---|---|
| `be/prisma/schema.prisma` | `NftMint` 모델 추가 · `User` 에 관계 한 줄 |
| `be/prisma/migrations/<타임스탬프>_add_nft_mints/migration.sql` | 신규. Prisma 생성분 + **손으로 쓴 부분 유니크 인덱스** |
| `be/test/db-constraints.integration-spec.ts` | `describe` 하나 추가 (완료 기준 4) |

### 3-1. 컬럼 — 완료 기준과 ADR 이 요구하는 것만

| 컬럼 | 타입 | 왜 |
|---|---|---|
| `id` | `BigInt @id @default(autoincrement())` | 관례 |
| `userId` | `BigInt` + `user` 관계 | 관문의 기준 |
| `sourceImage` | `Bytes?` | 원본 사진. **생성 성공 즉시 `NULL`** (ADR-0014) |
| `generatedImage` | `Bytes?` | 생성 결과. 30분 뒤 폐기 · 민팅 확정 시 비움 |
| `imageCid` | `String?` | 🔴 **관문.** 채워지는 순간 잠긴다 |
| `pinataFileId` | `String?` | **삭제에 필요하다. CID 로는 Pinata 파일을 못 지운다** |
| `status` | `String @db.VarChar(20)` | `claim_requests` 와 같은 표현 |
| `tokenId` | `BigInt?` | 인덱서가 채운다. ADR-0015 — 1부터 순차, 0 을 쓰지 않는다 |
| `chainId` · `txHash` · `logIndex` · `blockNumber` | 전부 nullable | 프로젝션 공통 4종 (§2-2) |
| `spentMileage` | `BigInt?` | ADR-0016 §결정 1 — 차감 시점 스냅샷 |
| `createdAt` · `updatedAt` | 관례 | 30분 만료 판정도 이걸로 한다 |

**넣지 않을 것** — 서명본(`signature`·`nonce`·`deadline`) · `failReason` · 별도 만료 시각 컬럼.
완료 기준에도 ADR 에도 없고 **파이프라인 설계가 정해야 할 것**이다. 지금 넣으면 추측으로
모양을 굳히게 된다(CLAUDE.md §2-2).

### 3-2. 부분 유니크 인덱스

`--create-only` 로 마이그레이션 파일을 만든 뒤 아래를 **손으로 덧붙인다.**

```sql
-- 🔴 발행은 사용자당 1회다 (S15P21A503-715, ADR-0014).
--
-- 기준은 **행의 존재가 아니라 `imageCid` 의 존재**다. 생성 실패·폐기·만료로 행은 여러 개
-- 생기고, 사용자는 핀 전이면 몇 번이든 다시 시도할 수 있어야 한다. ADR-0014 가
-- `userId @unique`(대안 F)를 기각한 이유가 그것이다.
--
-- Prisma 스키마가 **부분 유니크를 표현하지 못해** 여기에 직접 쓴다.
-- `claim_requests` 의 미결 접수 유니크(S15P21A503-693)와 같은 방식이다.
CREATE UNIQUE INDEX "nft_mints_user_pinned_unique"
    ON "nft_mints" ("userId")
    WHERE "imageCid" IS NOT NULL;
```

### 3-3. `status` 값

ADR-0014 가 **`DECIDING` 과 `MINTING` 을 이미 못 박았고**(만료 배치는 `DECIDING` 만 지워야
한다), ADR-0016 이 `FAILED` 를 쓴다. 성공 상태가 하나 더 필요하다.

```
GENERATING → DECIDING → MINTING → MINTED
                                 ↘ FAILED
```

**스키마 주석에 값 목록만 적고 전이 로직은 넣지 않는다.** 상수 정의와 전이는 파이프라인
티켓 몫이다. §7-1 에서 확인받는다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 마이그레이션이 적용된다 | `pnpm migrate` (`--create-only` → 편집 → 적용) → `pnpm generate` |
| 2. 부분 유니크가 **DB 에 실제로 생겼다** | `psql` 로 `\d nft_mints` 또는 `pg_indexes` 조회 — 파일에 썼다고 걸린 것은 아니다 |
| 3. 🔴 중복 `imageCid` 가 거부된다 | `db-constraints.integration-spec.ts` — `$executeRaw` 로 같은 `userId` 에 `imageCid` 채운 행 2개 → **거부** |
| 4. 🔴 `imageCid` NULL 은 여러 개 된다 | 같은 파일 — 같은 `userId` 로 NULL 행 3개 → **전부 성공** |
| 5. CI 드리프트 검사를 통과한다 | `prisma migrate diff --from-migrations … --to-schema … --exit-code` 를 **직접 돌려 본다** (§2-1 의 기대를 확인) |
| 6. 기존 테스트 회귀 | `npx jest` (be 단위 전체) + `db-constraints` e2e |
| 7. MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

**테스트를 먼저 쓴다.** 인덱스 없이 테스트를 돌려 **중복이 통과하는 것**(= 실패)을 확인한 뒤
인덱스를 넣는다.

---

## 5. 하지 않을 것

- **파이프라인 코드를 만들지 않는다.** 서비스·워커·API·DTO 전부 다음 티켓이다.
- **상태 전이 로직·상수를 만들지 않는다.** 스키마 주석에 값 목록만 적는다.
- **차감 구현을 하지 않는다.** `spentMileage` **컬럼만** 만든다 (ADR-0016 이 구현을 후속
  티켓으로 분리했다).
- **만료 배치를 만들지 않는다.**
- **Pinata 클라이언트를 건드리지 않는다** ([-716](https://ssafy.atlassian.net/browse/S15P21A503-716) 몫).
- **기존 모델을 고치지 않는다.** `User` 에 관계 한 줄만 더한다.
- **`db-constraints.integration-spec.ts` 의 기존 테스트를 고치지 않는다.**

---

## 6. 함정과 대응

| 함정 | 왜 위험한가 | 대응 |
|---|---|---|
| **`--create-only` 를 안 쓴다** | `prisma migrate dev` 는 파일 생성과 적용을 한 번에 한다. 그러면 손으로 덧붙인 `CREATE UNIQUE INDEX` 가 **적용되지 않은 채** 파일에만 남고, 로컬 DB 에는 인덱스가 없다 — 테스트가 통과하는데 제약은 없는 상태 | `prisma migrate dev --create-only` → 편집 → `prisma migrate dev` |
| **파일에 썼으니 걸렸다고 믿는다** | 위와 같은 이유로 **파일과 DB 가 갈라질 수 있다** | §4-2 에서 `pg_indexes` 를 직접 조회해 확인한다 |
| **`Bytes` 를 무심코 `SELECT *` 로 읽는다** | Prisma 는 `select` 를 안 주면 **모든 컬럼**을 가져온다. 목록 조회 한 번에 이미지 수 MB 가 전부 딸려 온다 | 스키마 주석에 🔴 로 경고를 남긴다. 실제 조회 코드는 파이프라인 티켓이지만 **경고는 지금 남긴다** |
| **`userId @unique` 로 바꾸고 싶어진다** | 간단해 보이지만 **생성 재시도가 불가능**해진다. ADR-0014 대안 F 가 기각한 것 | 스키마 주석에 기각 이유를 적는다 |
| **e2e DB 가 스키마와 어긋난 채 테스트한다** | `test:e2e` 가 `db-sync.mts .env.test` 로 맞추는데, 이걸 건너뛰고 `jest` 만 돌리면 **표가 없어서** 실패한다 | `pnpm --filter be test:e2e` 로 돌린다 |
| **드리프트 검사에 걸린다** | 부분 유니크는 Prisma 스키마로 표현 못 하는데 DB 에는 있다. CHECK 와 달리 **인덱스는 diff 엔진이 볼 수도 있다** | §4-5 에서 직접 돌려 확인한다. 걸리면 `claim_requests` 가 어떻게 통과 중인지 그 자리에서 다시 본다 |
| **FK 삭제 정책을 빠뜨린다** | 잘못 고르면 e2e 가 통째로 깨지거나 기록이 조용히 사라진다 | ⚠️ **계획 수정 — 아래 §6-1 참고** |

### 6-1. ⚠️ 계획 변경 — `user` 관계를 `Restrict` 가 아니라 `Cascade` 로 한다

**착수 전 계획은 `claim_requests` 와 같은 `Restrict` 였다. 구현 중에 바꿨다.**

`event_comments` 와 `user_consents` **둘 다** `user` 관계에 `onDelete: Cascade` 를 쓰고 있고,
근거를 이렇게 적어 뒀다.

> Prisma 의 필수 관계 기본값은 `Restrict` 인데, **e2e 41개 파일이 `prisma.user.deleteMany`
> 로 사용자를 직접 지운다.** 기본값이면 가입 API 를 태운 스펙이 FK 위반으로 깨진다 —
> 지금은 3개지만 **가입 API 를 쓰는 스펙이 생길 때마다 같은 함정을 다시 만난다.**
> — `UserConsent.user` 주석

발행 파이프라인이 붙으면 e2e 가 `nft_mints` 행을 만들게 되므로 **정확히 그 함정에 걸린다.**
`claim_requests` 가 `Restrict` 로 버티는 것은 그 행을 만드는 스펙이 스스로 치우기 때문이지,
`Restrict` 가 더 옳아서가 아니다.

🔴 **대가가 있고, 스키마 주석에 적었다** — 행이 사라지면 `pinataFileId` 도 사라져 **그 핀을
영영 정리할 수 없다**(무료 한도 500개). 운영에 사용자 삭제 경로가 생기면 다시 봐야 한다.

---

## 7. 열린 질문

### 7-1. `status` 값 집합을 이 티켓에서 확정할까 🟡

§3-3 의 5값(`GENERATING` · `DECIDING` · `MINTING` · `MINTED` · `FAILED`)을 **스키마 주석에
적기만** 하는 것을 제안한다. ADR-0014 가 둘을, ADR-0016 이 하나를 이미 못 박았으니 나머지는
자연스럽게 따라온다. 다만 **파이프라인 설계에서 바뀔 수 있는 값**이라, 주석에 *"잠정"* 을
명시할지 정해야 한다.

### 7-2. 컬럼 범위를 §3-1 로 잠가도 되는가 🟡

서명본(`signature`·`nonce`·`deadline`)과 `failReason` 을 **지금 넣지 않는** 것에 동의하는지.
넣지 않으면 파이프라인 티켓에서 마이그레이션이 한 번 더 생긴다. 넣으면 지금 추측으로 모양을
굳힌다. **나는 안 넣는 쪽을 제안한다** — `charge-mint` 선례가 있어 모양이 뻔해 보이지만,
NFT 는 릴레이어 경로라 서명 주체가 다르다(ADR-0015 §결정 6).

### 7-3. 이미지 크기 상한을 DB 에 둘까 🟢

`CHECK (octet_length(...) <= N)` 로 막을 수 있다. **제안: 두지 않는다.** 업로드 크기 제한은
API 계층에서 하는 것이 오류 메시지가 낫고, ADR-0014 에도 DB 제약으로 하라는 말이 없다.

---

> ⛔ **여기서 멈춘다.** §7 에 답을 받은 뒤 테스트부터 쓴다.
