# S15P21A503-277 — 확정되지 않은 충전 건 조회

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-277](https://ssafy.atlassian.net/browse/S15P21A503-277) |
| 제목 | [BE] 확정되지 않은 충전 건 조회 |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — [DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG) |
| 슬라이스 | 1.0.3 |
| 브랜치 | `feature/S15P21A503-277-pending-charge-query` (develop `ffb262a` 기준) |
| 담당 | 조은진 (BE) |
| 완료 기준 | **`처리 중`으로 오래 남은 건이 트랜잭션 해시와 함께 조회된다** |

> **범위 결정 (2026-09-04)** — 이 티켓은 **사용자가 자기 충전 건 하나의 현재 상태를
> 확인하는 단건 조회**다. 관리자용도, 목록 조회도 아니다. 근거는 §1-2 에 적었다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 결제가 끝나도 화면이 결말을 알 수 없다

[S15P21A503-174](https://ssafy.atlassian.net/browse/S15P21A503-174)가 만든 충전 API 는
**결말을 모른 채 응답한다.**

```
POST /point-transactions/charges
  ① INSERT point_transactions (status = PAID)
  ② adminTx.mint(지갑, 금액)
  ③ UPDATE chainId · txHash
  ④ 즉시 응답 { id, status: 'PAID', txHash }   ← 여기서 끝. 아직 포인트가 없다
         ⋯ 채굴 ⋯
  ⑤ 인덱서가 Transfer(from=0x0) 를 보고 COMPLETED + 잔액 증가 (S15P21A503-175)
```

⑤가 언제 오는지 API 는 모른다. 그래서 응답에 **잔액이 없고** `status` 는 항상 `PAID`(처리
중)다. 상위 스토리 [S15P21A503-269](https://ssafy.atlassian.net/browse/S15P21A503-269)가
요구하는 것은 그다음이다.

> *"온체인 확정 전에는 `처리 중` 상태를 표시한다. 민팅 성공 후 갱신된 잔액을 표시한다.
> 민팅 실패 시 실패 상태를 표시하고 지급 완료로 처리하지 않는다."*

**④와 ⑤ 사이를 화면이 알아내려면 그 줄을 다시 읽을 수단이 있어야 한다.** 지금은 없다 —
`POST charges` 하나뿐이고, 같은 `paymentId` 로 다시 부르면 409 다. 이 티켓이 그 수단이다.

### 1-2. 왜 목록이 아니라 단건인가

처음에는 "확정되지 않은 건 **목록**"으로 설계했다가 접었다. 목록으로는 완료를 알릴 수
없기 때문이다.

```
t=0    목록: [내 충전 건]   → "처리 중"
t=30s  목록: []             → 완료? 실패? 구분 불가
```

미확정 목록에는 정의상 `COMPLETED` 도 `FAILED` 도 들어가지 않는다. 둘 다 **똑같이 사라질
뿐**이라, 민팅이 실패해도 화면은 완료로 읽는다. [S15P21A503-288](https://ssafy.atlassian.net/browse/S15P21A503-288)
(FE 충전 처리 상태 표시)의 완료 기준이 *"`COMPLETED` 는 갱신된 잔액과 함께, `FAILED` 는
실패로 표시된다"* 이므로 **목록형은 그 기준을 구조적으로 충족할 수 없다.**

경과 시간 필터(`staleMinutes`)도 같은 이유로 넣지 않는다. 방금 결제한 건은 경과 시간이
0초라 임계값을 두면 **정작 확인해야 할 건이 그 시간 동안 안 보인다.**

`POST charges` 가 이미 `id` 를 돌려주므로([`CreateChargeResponseDto.id`](../../../be/src/modules/point-transactions/dto/create-charge.response.dto.ts)),
그 `id` 로 그 줄만 다시 읽는 것이 가장 곧은 길이다.

| 폴링 결과 `status` | 화면 (S15P21A503-288) |
|---|---|
| `PAID` | 처리 중 유지 |
| `COMPLETED` | **충전 완료** + `GET /me` 로 잔액 재조회 |
| `FAILED` | 실패 + `failReason` |

### 1-3. 그래도 `PAID` 잔류 문제는 남는다

②에서 `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` 가 나면 174 는 `FAILED` 로 확정하지 않고
`PAID` 로 남긴다 — 전송이 나갔는지 알 수 없어서다. 이때 결말이 갈린다.

| 실제로는 | 무슨 일이 일어나나 |
|---|---|
| 나갔다 | 인덱서가 `(userId, CHARGE, PAID, amount)` FIFO 로 짝을 찾아 `COMPLETED` — **자가 복구된다** |
| 안 나갔다 | 로그가 생기지 않아 아무도 손대지 않는다. **`PAID` 로 영구히 남는다** |

**이 티켓은 두 번째를 고치지 않는다.** 고치는 것은
[S15P21A503-303](https://ssafy.atlassian.net/browse/S15P21A503-303)(재민팅 복구 루틴)이고,
303 은 서버 배치라 API 가 아니라 DB 를 직접 읽으면 된다. 다만 **사용자 쪽에서는 그 건이
`PAID` 로 계속 조회되는 것이 정상 동작**이다 — 화면은 계속 "처리 중"을 보여준다.

## 2. 현재 상태

### 있는 것

| 것 | 위치 | 이 티켓과의 관계 |
|---|---|---|
| `point_transactions` 테이블 (`status` · `chainId` · `txHash` · `createdAt` · `failReason`) | `be/prisma/schema.prisma:331` | **조회 대상. 스키마 변경이 없다** |
| `PointTransactionsModule` · `Service` · `Controller` | `be/src/modules/point-transactions/` | 여기에 `@Get` 하나를 얹는다 |
| `CreateChargeResponseDto` (`id` · `status` · `amount` · `chainId` · `txHash` · `failReason`) | `.../dto/create-charge.response.dto.ts` | **응답 필드의 본.** 폴링 응답이 이것과 같은 모양이어야 화면이 두 벌을 안 만든다 |
| `CHARGE_STATUSES` = `REQUESTED` `PAID` `COMPLETED` `FAILED` | `packages/shared/src/statuses.ts` | 상태 문자열의 단일 정본 |
| 전역 `JwtAuthGuard` + `@CurrentUser()` | `be/src/modules/auth/guards/` · `be/src/common/auth/` | `@Public()` 을 안 붙이는 것으로 인증이 걸린다 (S15P21A503-171) |
| `ERROR_CODES.NOT_FOUND` | `be/src/common/errors/codes.ts:18` | 남의 건 조회를 막는 데 쓴다 (§3-3) |
| `ApiEnvelope` · `ApiErrorEnvelope` | `be/src/common/swagger/envelope.ts` | 응답 규약 |

### 없는 것

- 충전 원장을 **읽는** 엔드포인트 (지금 컨트롤러에 `POST charges` 하나뿐이다)
- ⚠️ **경로 파라미터를 쓰는 라우트가 저장소에 아직 하나도 없다.** `@Param` 선례가 없어서
  BigInt 파싱·검증 방식을 이 티켓이 처음 정한다 (§3-4)

## 3. 무엇을 할 것인가

### 3-1. 엔드포인트

```
GET /api/v1/point-transactions/charges/{id}
```

기존 `PointTransactionsController` 에 얹는다. `@Public()` 을 붙이지 않으므로 전역 가드가
인증을 강제한다 — 174 의 `POST charges` 와 같은 방식이다.

**Swagger 설명에 폴링 안내를 적는다.** 주기·상한을 서버가 강제하지는 않지만(§5), 판단
근거는 BE 만 안다.

> 확정 반영은 인덱서 주기(`INDEXER_POLL_MS`, 기본 3000ms)에 묶여 있다. **그보다 빨리
> 물어봐도 더 일찍 알 수 없으므로 2~3초 간격을 권한다.** `PAID` 가 풀리지 않는 경우가
> 실재하므로(§1-3) **상한을 두어야 한다** — 무한 폴링이 되면 안 된다. 상한에 닿으면
> 실패로 단정하지 말고 "처리 지연" 으로 표시한다.

이벤트 생성의 체인 반영 대기 화면(`AdminPendingEventList.tsx`)이 자동 폴링 없이 수동
새로고침 버튼인 것과 같은 이유다 — 끝나지 않을 수 있는 대기라서다.

### 3-2. 응답 필드

```ts
{
  id: string,             // BigInt → 문자열
  status: ChargeStatus,   // REQUESTED | PAID | COMPLETED | FAILED
  amount: string,
  createdAt: string,      // ISO 8601
  chainId: number | null,
  txHash: string | null,
  failReason: string | null
}
```

`CreateChargeResponseDto` 에 `createdAt` 하나만 더한 모양이다. 필드 이름과 타입을 맞추면
화면이 **POST 응답과 폴링 응답을 같은 렌더러로 처리**할 수 있다.

🔴 **`txHash` 가 `null` 이어도 그대로 실어 보낸다.** 174 가 서비스 주석에 남긴 경고다 —
전송 자체가 실패했거나 해시 기록 UPDATE 가 실패한 줄은 `txHash` 가 NULL 인데,
**NULL 은 "안 보냈다" 가 아니라 "보냈는지 모른다"** 다. 숨기거나 빈 문자열로 바꾸면 그
정보가 사라진다. [S15P21A503-289](https://ssafy.atlassian.net/browse/S15P21A503-289)도
*"확정 전 건은 `txHash` 가 없을 수 있다(NULL 이 정상)"* 이라고 못 박았다.

`status` 는 **저장값을 그대로** 준다. 조회 시점 판정을 하지 않는다 — 이벤트 목록의
`status` 가 파생값인 것과 다르다. 여기서는 원장이 정본이고, 289 완료 기준이
*"상태가 원장(`point_transactions`)의 값과 일치한다"* 라고 요구한다.

### 3-3. 남의 건은 404 다

`id` 는 연속된 정수라 남의 번호를 찍어 보기 쉽다. **소유자가 아니면 403 이 아니라 404** 를
준다 — 403 은 "그 번호의 결제가 존재한다" 를 알려주는 셈이라, 남의 결제 존재 여부와 대략의
결제량을 훑을 수 있다.

```
row 없음                → 404 NOT_FOUND
row.userId ≠ 현재 사용자 → 404 NOT_FOUND   (같은 응답)
row.direction ≠ CHARGE  → 404 NOT_FOUND   (인출 줄을 충전 경로로 읽지 않는다)
```

### 3-4. `id` 파싱 — 이 저장소의 첫 경로 파라미터

`point_transactions.id` 는 `BigInt` 라 `ParseIntPipe` 를 쓸 수 없다(정밀도 손실).
문자열로 받아 양의 정수 형식을 검사하고 `BigInt` 로 바꾼다. 검사에 걸리면
`VALIDATION_FAILED` 400 이다 — 파싱 예외가 500 으로 새어 나가지 않게 한다.

인출(-199)·베팅 등 뒤에 올 단건 조회가 같은 문제를 만나므로, 판단 근거를 결과 문서에
남긴다.

### 3-5. 파일 단위

| 파일 | 무엇 |
|---|---|
| `be/src/modules/point-transactions/dto/charge-detail.response.dto.ts` | 🆕 응답 DTO (§3-2) |
| `be/src/modules/point-transactions/point-transactions.controller.ts` | ✏️ `@Get('charges/:id')` 추가 |
| `be/src/modules/point-transactions/point-transactions.service.ts` | ✏️ `getCharge(user, id)` 추가 |
| `be/src/modules/point-transactions/point-transactions.service.spec.ts` | ✏️ 소유자 검증·상태 반환 단위 테스트 |
| `be/test/point-charge.e2e-spec.ts` | ✏️ 인증·소유자·검증 e2e |

모듈 등록 변경 없음. 마이그레이션 없음.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 네 상태를 그대로 돌려준다 | `point-transactions.service.spec.ts` — `PAID` · `COMPLETED` · `FAILED` 줄이 각각 저장값 그대로 나온다 |
| 2. **`txHash: null` 이 그대로 나온다** | 같은 spec — `PAID` + `txHash` NULL 줄에서 필드가 `null` 로 실린다 (🔴 §3-2 회귀 방어선) |
| 3. 남의 건은 404 | 같은 spec — 다른 `userId` 의 줄을 요청하면 `NOT_FOUND`. 403 이 아니다 |
| 4. 인출 줄은 404 | 같은 spec — `direction = 'WITHDRAW'` 줄을 충전 경로로 읽지 못한다 |
| 5. 없는 id 는 404 | 같은 spec |
| 6. 잘못된 id 는 400 | `point-charge.e2e-spec.ts` — `/charges/abc`, `/charges/0`, `/charges/-1` 이 `VALIDATION_FAILED` |
| 7. 토큰 없으면 401 | 같은 e2e |
| 8. **POST → GET 왕복이 같은 값을 준다** | 같은 e2e — 충전 생성 후 그 `id` 로 조회하면 `status` · `amount` · `txHash` 가 POST 응답과 일치한다 |
| 9. 확정 반영 | 같은 e2e — 인덱서가 `COMPLETED` 로 바꾼 뒤 다시 조회하면 `COMPLETED` 가 나온다 |
| 10. 전체 회귀 | `pnpm test` |
| 11. MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** |

## 5. 하지 않을 것

- **목록 조회를 만들지 않는다.** 미확정 목록도, 내 충전 내역 전체 목록도 아니다.
  내역 화면은 [S15P21A503-289](https://ssafy.atlassian.net/browse/S15P21A503-289)(FE)이고
  그 API 는 [S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205)(마이페이지
  잔액·이력)가 `/me` 하위에 만들기로 돼 있다(`api_convention` §3.1 — *"내 것 조회는 `/me`
  하위로 통일"*). **이 티켓이 선점하지 않는다.**
- **관리자용 잔류 건 조회를 만들지 않는다.** 이 에픽(1.0 충전)의 범위가 아니다.
- **재민팅·재전송을 하지 않는다.** 303 의 몫이다. 조회는 읽기 전용이고, 쓰기가 섞이면
  이중 지급 방어까지 딸려 온다.
- **상태를 바꾸지 않는다.** 조회가 원장을 건드리지 않는다.
- **`staleMinutes` 같은 경과 시간 필터를 두지 않는다** (§1-2).
- **폴링 주기·횟수·타임아웃을 서버가 강제하지 않는다.** FE(-288)의 판단이다. 다만 판단
  근거(인덱서 주기 3초, 상한 필요)는 Swagger 설명에 적는다 (§3-1).
- **SSE·WebSocket 을 도입하지 않는다.** 저장소에 게이트웨이가 없고, 대기 시간이 보통 몇
  초인 화면 하나 때문에 인증 연동·인프라 설정을 들이는 것은 과하다.
- **FE 를 건드리지 않는다.** 288 이 별도 티켓·별도 담당이다.
- **스키마를 바꾸지 않는다.**

## 6. 예상 커밋

1. `feat: [S15P21A503-277] 충전 건 단건 조회 API 구현`
2. `test: [S15P21A503-277] 충전 건 조회 단위·e2e 테스트 추가`
3. `docs: [S15P21A503-277] 계획서·결과 문서 추가`

## 7. 열린 질문

1. **티켓 본문을 고칠까?** 본문이 *"이벤트 생성의 장기 잔류 조회와 같은 판정"* 이라고 적어
   두어 목록형으로 읽힌다. 실제 구현은 단건 조회이므로, 리뷰어가 헷갈리지 않게 본문에
   범위 결정(§1-2)을 한 줄 덧붙이는 것을 제안한다. 제목은 그대로 둬도 무방하다.
2. **303 담당자에게 알릴 것** — 303 본문이 *"판별 조회는 277 이 따로 만든다"* 라고 적고
   있는데 277 이 단건 조회로 좁혀졌다. 303 은 API 가 아니라 DB 를 직접 읽어야 한다.
