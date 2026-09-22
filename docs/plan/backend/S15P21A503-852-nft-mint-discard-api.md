# [S15P21A503-852] NFT 생성 결과 폐기 API — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-852](https://ssafy.atlassian.net/browse/S15P21A503-852) |
| 제목 | [BE] NFT 생성 결과 폐기 API 구현 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 브랜치 | `feature/S15P21A503-852-nft-mint-discard-api` (`develop` 기준) |
| 티켓 담당 | 이정태 (⚠️ §7-1) |
| 관련 | [`-767`](https://ssafy.atlassian.net/browse/S15P21A503-767) (FE, 완료) · [`-763`](https://ssafy.atlassian.net/browse/S15P21A503-763) (만료 배치) |
| 계약 초안 | [`fe/docs/api/nft-mints-discard.md`](../../../fe/docs/api/nft-mints-discard.md) |

**완료 기준(티켓 원문)**

1. `DELETE /api/v1/users/{userId}/nft-mints/{mintId}` 를 추가한다
2. `DECIDING` 행만 `generatedImage=NULL`, `status=EXPIRED` 로 바꾼다
3. 없는 행·남의 행은 404 `NOT_FOUND`, `DECIDING` 이 아니면 409 `NFT_MINT_NOT_READY`
4. 폐기 직후 같은 사용자가 사진을 다시 올릴 수 있다

---

## 1. 왜 이 작업이 필요한가

결정 화면(`-767`)은 사용자에게 **민팅 · 폐기 · 다시 만들기** 셋을 제시한다. 지금 동작하는
것은 첫 번째뿐이다.

막는 것은 화면이 아니라 **DB 인덱스**다. `-758` 이 함께 넣은 부분 유니크 인덱스가
`GENERATING`·`DECIDING` 인 행을 사용자당 하나로 제한한다.

```sql
-- be/prisma/migrations/20260920090000_nft_mint_active_unique/migration.sql
CREATE UNIQUE INDEX "nft_mints_user_active_unique"
    ON "nft_mints" ("userId")
    WHERE "status" IN ('GENERATING', 'DECIDING');
```

즉 **"다시 만들기" 는 곧 "다시 업로드"** 인데, `DECIDING` 행이 살아 있는 동안은 이 인덱스가
업로드를 막는다. 그 행을 `EXPIRED` 로 내리는 길이 하나 생기면 **폐기와 다시 만들기가 함께
풀린다.** 그래서 엔드포인트는 하나면 된다.

지금도 사용자가 갇히지는 않는다 — 30분이 지나면 만료 배치(`-763`)가 같은 일을 한다. 이
API 는 **그 30분을 사용자가 당겨 쓰게 하는 것**이다.

## 2. 현재 상태

### 있는 것

| 위치 | 내용 |
|---|---|
| `be/src/modules/nft/nft-mints.controller.ts` | `POST /` · `GET status` · `GET :mintId/generated-image` · `POST :mintId/mint` · `POST :mintId/signature` |
| `be/src/modules/nft/nft-mints.service.ts` | 위 다섯의 구현. 404/409 판정 규약이 이미 서 있다 |
| `be/src/modules/nft/nft-expiry.service.ts` | `updateMany({ status: DECIDING, imageCid: null, createdAt: { lt } }, { generatedImage: null, status: EXPIRED })` |
| `be/src/modules/nft/dto/nft-mint-id.param.dto.ts` | `NftMintIdParamDto` · `toNftMintId` (형식 검증 + `BIGINT` 범위 초과 404) |
| `be/src/modules/comments/comments.controller.ts` | 이 저장소 유일한 `@Delete` 선례. `@HttpCode(HttpStatus.NO_CONTENT)` |
| `fe/src/features/nft-cards/api/nftMintsApi.ts` | `discard()` 가 이미 이 경로를 `DELETE` 로 부른다 |
| `fe/src/app/api/client.ts:273` | `if (response.status === 204) return undefined as T` — 204 를 이미 처리한다 |

### 없는 것

- `DELETE` 라우트 자체. 배포 환경의 FE `discard()` 는 지금 404 를 받는다.
- 마이그레이션이 필요한 것은 **없다.** `EXPIRED` 는 기존 상태값이고 인덱스도 그대로 쓴다.

## 3. 🔴 이 티켓의 위험 지점은 "무엇을 건드리지 않는가" 다

만료 배치와 **같은 이유로 같은 조건**을 쓴다.

```
GENERATING → DECIDING → MINTING → MINTED
                 │          └─ 🔴 여기부터는 마일리지가 빠졌고 IPFS 에 올라갔다
                 └─ 폐기 대상은 여기뿐
```

`MINTING` 이후를 지우면 **사용자는 비용을 냈는데 NFT 도 없고 되돌릴 근거도 사라진다.**
그래서 갱신 조건에 `status = DECIDING` 과 `imageCid IS NULL` 을 **둘 다** 싣는다. 상태만으로도
걸러지지만, 두 값이 어긋난 행이 생기더라도 핀된 것은 절대 건드리지 않게 하려는 이중 방어다 —
`nft-expiry.service.ts` 가 같은 이유로 같은 조건을 쓴다.

Pinata `unpin` 은 부르지 않는다. 폐기 시점에는 올라간 것이 없다.

## 4. 무엇을 할 것인가

### 4-1. `be/src/modules/nft/nft-mints.service.ts` — `discard()` 추가

`submitSignature()` 와 **같은 모양**으로 쓴다. 선검사로 404/409 를 가르고, 실제 갱신은
`updateMany` 의 `where` 를 낙관적 잠금으로 삼는다.

```text
① findUnique({ id })  select: userId, status, imageCid
     ├ 행이 없다 · 남의 행이다              → 404 NOT_FOUND
     └ status ≠ DECIDING                    → 409 NFT_MINT_NOT_READY
② updateMany({ id, userId, status: DECIDING, imageCid: null })
     data: { generatedImage: null, status: EXPIRED }
     └ count === 0                          → 409 NFT_MINT_NOT_READY
③ 반환 없음
```

- **①과 ②를 모두 두는 이유** — ① 만으로는 만료 배치·중복 요청과 경합한다. ② 만으로는
  404 와 409 를 가를 수 없다(둘 다 `count === 0`). `submitSignature` 가 이미 같은 짝을 쓴다.
- **트랜잭션을 쓰지 않는다.** 갱신이 한 문장이고 조건이 그 안에 다 실려 있다. 마일리지가
  움직이지 않아 함께 묶을 상대도 없다.
- **404 메시지는 `toNftMintId` 의 것(`볼 수 있는 생성 결과가 없습니다.`)과 같은 문자열로
  맞춘다.** `nft-mint-id.param.dto.ts` 가 🔴 로 적어 둔 규칙이다 — 범위 초과 404 와 부재
  404 가 달라 보이면 그 차이만으로 *"그 ID 대는 존재한다"* 가 새어 나간다.

### 4-2. `be/src/modules/nft/nft-mints.controller.ts` — `@Delete(':mintId')` 추가

- `@HttpCode(HttpStatus.NO_CONTENT)` → **204**. 근거는 §5.
- `@Param() params: NftMintIdParamDto` + `toNftMintId(params.mintId)` — 기존 두 라우트와 동일.
- 대상은 `@CurrentUser()` 의 세션 값. 경로의 `userId` 는 `SelfOnlyGuard` 의 인가에만 쓴다.
- Swagger: `@ApiOperation` · `@ApiErrorEnvelope(400/401/403/404/409)`.
  설명에 **"만료 배치를 당겨 쓰는 것"** 과 **"폐기하면 재업로드가 열린다"** 를 적는다 —
  이 API 를 부르는 쪽이 알아야 할 것이 그 둘이다.

### 4-3. `be/src/modules/nft/nft-mints.service.spec.ts` — `describe('NftMintsService.discard')` 추가

기존 목(mock) Prisma 위에서 판정만 본다.

| 케이스 | 기대 |
|---|---|
| `DECIDING` 행 | `updateMany` 가 `{ generatedImage: null, status: 'EXPIRED' }` 로 불린다 |
| 행이 없다 | 404 `NOT_FOUND` |
| 남의 행 | 404 `NOT_FOUND` (존재 여부를 흘리지 않는다) |
| 🔴 `MINTING` 행 | 409 `NFT_MINT_NOT_READY` — `updateMany` 가 **아예 불리지 않는다** |
| 🔴 `MINTED` 행 | 409. 같은 이유 |
| 이미 `EXPIRED` | 409 |
| `updateMany` 가 0행 (경합) | 409 |
| 갱신 `where` 검증 | `status: DECIDING` 과 `imageCid: null` 이 **둘 다** 실렸다 |

### 4-4. `be/test/nft-mint-discard.e2e-spec.ts` — 신규

**완료 기준 4를 유닛으로는 확인할 수 없다.** 그것을 강제하는 것은 서비스 코드가 아니라
부분 유니크 인덱스이고, 목 Prisma 는 인덱스를 모른다. 실 DB 가 필요하다.

| 케이스 | 무엇을 보는가 |
|---|---|
| `DECIDING` → `DELETE` | 204, 본문 없음. DB 행이 `EXPIRED` · `generatedImage = NULL` |
| **폐기 직후 재업로드** | 🔴 완료 기준 4. 같은 사용자가 `POST /nft-mints` 로 다시 올려 `GENERATING` 행이 생긴다 |
| 남의 행 | 404 `NOT_FOUND` |
| `MINTING` 행 | 409 `NFT_MINT_NOT_READY`. **행이 그대로 남아 있다** |
| 두 번 호출 | 두 번째는 409 |
| 미인증 | 401 |
| 남의 `userId` 경로 | 403 `FORBIDDEN` (전역 가드) |

재업로드 케이스는 GPU 를 부른다 — 기존 `nft-image-upload.e2e-spec.ts` 가 GPU 포트를 어떻게
다루는지 보고 같은 방식으로 맞춘다. 그쪽이 목을 쓰지 않는 구조라면 이 케이스만
**인덱스 직접 확인**(같은 사용자로 `DECIDING` 행을 하나 더 `create` 해 성공하는지)으로 낮춘다.
어느 쪽이 됐는지는 결과 문서에 적는다.

### 4-5. 문서

- `fe/docs/api/nft-mints-discard.md` 상태 줄을 **"🔴 BE 에 아직 없다" → 채택됨(-852)** 으로 고친다.
  FE 문서지만 이 티켓이 만드는 사실과 정면으로 어긋나는 한 줄이라 함께 고친다. 그 줄 외에는
  건드리지 않는다.
- `docs/api_convention.md` 는 **고치지 않는다.** §7-2 참고.

## 5. 응답 코드 — 204 로 한다

| 후보 | 근거 | 판단 |
|---|---|---|
| **204 No Content** | 저장소의 유일한 `DELETE` 선례(`DELETE /comments/{id}`)가 204다. FE `client.ts:273` 이 204 를 이미 갈라내고 `discard()` 의 반환 타입이 `Promise<void>` 다. 계약 초안의 1순위 | ✅ 채택 |
| 200 + `{ success: true, data: null }` | `api_convention` §2 가 *"204 를 쓰지 않는다"* 고 적었다 | ❌ |

`api_convention` 의 그 문장은 **`PATCH` 문단 안에 있고 근거도 "수정된 리소스를 그대로
돌려준다" 다.** `DELETE` 에는 돌려줄 리소스가 없고, 실제 코드는 이미 204 를 쓰고 있다.
CLAUDE.md §3 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿고 차이를 보고한다"* 를 따른다.

`ResponseInterceptor` 는 204 에서도 봉투를 만들지만 Express 가 204 응답의 본문을 버린다 —
댓글 삭제가 이미 그렇게 돌고 있다. e2e 가 본문이 비었는지 확인한다.

## 6. 검증

| 단계 | 확인 방법 |
|---|---|
| 판정 로직 | `pnpm --filter be test -- nft-mints.service.spec` — §4-3 표가 전부 통과 |
| 🔴 `MINTING` 불가침 | 같은 spec 에서 `updateMany` 가 **호출되지 않았음**을 단언 |
| 라우트·상태 코드·가드 | `pnpm --filter be test:e2e -- nft-mint-discard` (실 DB `db-test`, 5443 필요) |
| 🔴 완료 기준 4 | 위 e2e 의 재업로드 케이스 |
| 라우트 충돌 없음 | 기존 `nft-mint-status.e2e-spec.ts` 가 여전히 통과 (`GET status` 가 `:mintId` 로 안 잡힌다) |
| 타입·린트 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

## 7. 하지 않을 것

1. **마이그레이션·스키마 변경.** 새 상태값을 만들지 않는다 — `EXPIRED` 를 그대로 쓴다.
   값을 늘리면 `@app/shared`·화면 라벨·부분 유니크 인덱스 조건이 함께 늘어난다.
2. **`api_convention.md` 의 204 문장 수정.** 다른 파트도 읽는 공통 문서이고 `PATCH` 규칙까지
   함께 읽힌다. 차이는 여기 §5 와 결과 문서에 적고, 문서 수정은 별도 티켓으로 제안한다.
3. **Pinata `unpin` 호출.** 폐기 시점에는 올라간 것이 없다.
4. **행 삭제.** 만료 배치와 같이 이미지만 비우고 상태를 바꾼다. 행을 지우면 *"시도했다가
   흘려보냈다"* 는 사실이 함께 사라진다.
5. **계약 초안 §4 의 `signed: boolean`.** 같은 문서에 있지만 **다른 요구**다. 이 티켓의 완료
   기준에 없고 `GET status` 응답 DTO 를 건드린다. 별도 티켓으로 올릴 것을 제안한다.
6. **만료 배치·기존 엔드포인트 리팩터링.** `discard` 와 `NftExpiryService.runOnce` 가 같은
   `data` 를 쓰지만 공통화하지 않는다 — 한쪽은 단건·사용자 요청이고 다른 쪽은 일괄·시간
   기준이라 `where` 가 다르다. 두 줄을 아끼려고 결합하면 🔴 조건을 한곳에서 잘못 고칠 때
   양쪽이 동시에 무너진다.
7. **FE 코드 변경.** 이미 이 계약대로 구현돼 있다. `fe/docs/api/nft-mints-discard.md` 의
   상태 한 줄만 고친다.

## 8. 열린 질문

### 8-1. 티켓 담당자가 이정태로 되어 있다

`-852` 의 assignee 는 **이정태**, 보고자는 이예준이다. 요청을 받아 착수했고 상태도
`진행 중` 으로 바꿨다. **담당자를 바꿔야 하는지, 아니면 그대로 두고 진행할지** 알려 달라.

### 8-2. 만료 배치와 겹치는 그 순간의 409 를 받아들일 것인가

30분 경계에서 배치가 먼저 행을 `EXPIRED` 로 내린 직후 사용자가 폐기를 누르면 409 가 나간다.
화면은 *"폐기하지 못했어요"* 를 띄우지만 **실제로는 폐기돼 있다.**

- **계획(채택)** — 티켓 완료 기준 3(*"`DECIDING` 이 아니면 409"*)을 그대로 따른다. 새로고침하면
  `EXPIRED` 가 보이고 재업로드도 열려 있어 사용자가 갇히지 않는다.
- 대안 — 이미 `EXPIRED` 인 행은 204 로 취급(멱등). 완료 기준 3과 어긋나 쓰지 않았다.

받아들이기 어려우면 알려 달라. §4-1 의 분기 한 줄이면 바뀐다.

---

> ⛔ 여기서 멈춘다. 확인을 받고 코드를 시작한다.
