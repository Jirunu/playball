# S15P21A503-467 결과 — Swagger 의 "즉시 차감" 서술 정정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-467](https://ssafy.atlassian.net/browse/S15P21A503-467) |
| 제목 | [BE] Swagger 의 즉시 차감 서술 정정 |
| 브랜치 | `docs/S15P21A503-467-swagger-reserve-model` (base `develop` = `bd3ddf0`) |
| 계획서 | [`docs/plan/backend/S15P21A503-467-swagger-reserve-model.md`](../../plan/backend/S15P21A503-467-swagger-reserve-model.md) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 2 · Medium |

**한 줄 결과** — API 문서가 말하던 *"접수 즉시 차감"* 을 실제 구현인 **"접수 = 예약, 확정 = 차감"** 으로 고쳤다. 베팅·정산·인출 4개 도메인 **13개 파일 · 21개 서술**을 바꿨고, 실제로 렌더된 OpenAPI 문서의 description 786개를 전수 대조해 잘못된 잔존 서술 0건을 확인했다.

---

## §0 개념 정리 — 이 문서에 계속 나오는 세 숫자

이 프로젝트의 잔액은 **한 개가 아니라 세 층위**다 (ADR-0009, 티켓 355).

| 층위 | 컬럼 | 뜻 |
|---|---|---|
| **총액** | `softBalance` · `hardBalance` | 사용자가 가진 포인트 전부 |
| **예약** | `softReserved` · `hardReserved` | 총액 **안에서** 잠겨 있는 몫. 총액에 더해지는 값이 아니라 **총액에서 빼야** 쓸 수 있는 금액이 나온다 |
| **가용액** | `availableForBet` · `availableForWithdraw` | 지금 실제로 쓸 수 있는 금액. 총액 − 예약으로 **파생**한다 ([`ledger.ts:841,855`](../../../be/src/balance/ledger.ts)) |

세 층위가 시점에 따라 이렇게 움직인다.

| 시점 | 동작 | 총액 | 예약 | 가용액 |
|---|---|---|---|---|
| **접수** (API 호출) | 예약(잠금) | 그대로 | **증가** | **감소** |
| **온체인 확정** (인덱서) | 차감(소비) | **감소** | **감소** | 그대로 |
| **거절 · 만료 · 실패** | 예약 해제 | 그대로 | **감소** | **회복** |

**이 티켓이 고친 것은 이 표의 첫 줄이다.** 문서는 접수 시점에 *"총액이 준다"* 고 말하고 있었고, 코드는 *"예약이 는다"* 를 하고 있었다.

---

## 1. 왜 문제였나

### 1-1. 문서와 코드가 정면으로 어긋나 있었다

인출 서비스 코드의 주석은 이렇게 말한다 ([`withdrawals.service.ts:516-517`](../../../be/src/modules/point-transactions/withdrawals.service.ts#L516-L517)).

> 접수는 차감하지 않는다. 잔액이 실제로 주는 것은 소각 확정(`indexer/handlers/withdraw.ts`) 하나뿐이고, 실패는 예약을 해제한다.

같은 도메인의 Swagger 는 정반대를 말하고 있었다 (`withdrawals.controller.ts:87,91`).

> 서명을 검증하고, **표시 잔액을 즉시 차감한 뒤** … **왜 즉시 차감하나.**

**백엔드가 자기 API 문서를 반박하고 있었다.** 화면은 Swagger 를 읽고 만들어지므로, 접수 직후 총 잔액이 줄었다고 믿고 그리면 실제 응답값(가용액)과 어긋난다.

### 1-2. 티켓의 "6곳" 은 실제 규모가 아니었다

티켓 완료 기준은 *"Swagger 6곳"* 이라고 적고 있었다. 전수 검색(`차감|예약|선반영|깎`)으로 세어 보니 **4개 도메인 13개 파일**이었다. 계획서 §2-1 에 근거를 적고 범위를 넓혀 진행했다(Q1 = 안 B, 사용자 확정).

---

## 2. 구조 — 무엇을 어디까지 고쳤나

### 2-1. 범위 경계

이 티켓이 손댄 것은 **API 문서 표면**이다.

```text
[고쳤다]  Swagger 로 렌더되는 문자열
          └ @ApiOperation / @ApiEnvelope / @ApiErrorEnvelope / @ApiProperty
          └ 그 데코레이터가 붙은 컨트롤러·DTO 파일의 JSDoc (같은 독자가 읽는다)

[안 고쳤다] 서비스·인덱서 내부 JSDoc·주석    → §6-1 후속 과제
[안 고쳤다] docs/api_convention.md §6-4      → 계획서 Q2 (팀 공용 문서, 별도 합의)
[안 고쳤다] 마일리지 도메인(래플)            → 즉시 차감이 맞다 (ADR-0008)
[안 고쳤다] "옛 모델은 즉시 차감했고…" 회고 주석 (indexer/handlers/bet.ts:194)
```

**마일리지를 건드리지 않은 이유**를 짚어 둔다. 래플 투입은 예약 모델이 아니라 진짜 즉시 차감이다 — 기다릴 체인이 없어 차감과 적립이 한 트랜잭션에서 끝난다. 여기의 *"차감"* 은 옳은 서술이므로 일괄 치환의 대상이 아니었다(계획서 §2-2 의 부류 B).

### 2-2. 바뀐 파일

| 도메인 | 파일 | 고친 서술 수 |
|---|---|---|
| **베팅 접수** | [`bets.controller.ts`](../../../be/src/modules/bets/bets.controller.ts) | 6 |
| | [`dto/create-bet.request.dto.ts`](../../../be/src/modules/bets/dto/create-bet.request.dto.ts) | 1 |
| | [`dto/create-bet.response.dto.ts`](../../../be/src/modules/bets/dto/create-bet.response.dto.ts) | 1 |
| | [`dto/create-bet-intent.request.dto.ts`](../../../be/src/modules/bets/dto/create-bet-intent.request.dto.ts) | 1 |
| **베팅 내역** | [`claims/my-claims.controller.ts`](../../../be/src/modules/claims/my-claims.controller.ts) | 1 |
| | [`claims/dto/list-my-claims.query.dto.ts`](../../../be/src/modules/claims/dto/list-my-claims.query.dto.ts) | 1 |
| | [`claims/dto/my-claims.response.dto.ts`](../../../be/src/modules/claims/dto/my-claims.response.dto.ts) | 1 |
| **정산** | [`admin-betting-events.controller.ts`](../../../be/src/modules/betting-events/admin-betting-events.controller.ts) | 1 |
| **인출** | [`withdrawals.controller.ts`](../../../be/src/modules/point-transactions/withdrawals.controller.ts) | 6 |
| | [`dto/create-withdrawal.response.dto.ts`](../../../be/src/modules/point-transactions/dto/create-withdrawal.response.dto.ts) | 1 |
| | [`dto/create-withdrawal-intent.response.dto.ts`](../../../be/src/modules/point-transactions/dto/create-withdrawal-intent.response.dto.ts) | 1 |
| | [`dto/my-withdrawals.response.dto.ts`](../../../be/src/modules/point-transactions/dto/my-withdrawals.response.dto.ts) | 1 |
| | [`dto/my-point-transactions.response.dto.ts`](../../../be/src/modules/point-transactions/dto/my-point-transactions.response.dto.ts) | 1 |

**런타임 코드는 한 줄도 바뀌지 않았다.** diff 전체가 문자열 리터럴과 주석이다.

---

## 3. 코드 — 문장마다 무엇을 근거로 고쳤나

문서 수정은 "말을 바꾸는 일" 로 보이지만, **바꾼 문장 하나하나가 코드가 실제로 하는 일과 맞아야 한다.** 아래는 새 서술과 그것을 보증하는 코드다.

### 3-1. 베팅

| 새 서술 | 코드 근거 |
|---|---|
| 접수는 **예약한다** (총액 불변) | [`bets.service.ts:444`](../../../be/src/modules/bets/bets.service.ts#L444) → [`ledger.ts:497 reserveForBet`](../../../be/src/balance/ledger.ts#L497) |
| **실제 차감은 인덱서가 확정을 본 뒤** | [`indexer/handlers/bet.ts:200`](../../../be/src/indexer/handlers/bet.ts#L200) — `consumeReservation(tx, 'BET', bet.id)` |
| 거절·만료면 **예약이 풀려** 가용액이 는다 | [`indexer/handlers/bet.ts:265`](../../../be/src/indexer/handlers/bet.ts#L265) — `releaseReservation(tx, 'BET', bet.id)` |
| 409 — **어느 쪽이든 예약도 차감도 일어나지 않는다** | 예약과 접수 행 INSERT 가 한 트랜잭션이라 함께 롤백된다 |
| 422 — **예약이 조건부 갱신이라 이중 통과가 없다** | `reserveForBet` 이 잔액 조건을 WHERE 에 넣은 단일 UPDATE 다 |
| 응답 `pointBalance` 는 **가용 베팅액** | [`ledger.ts:841 availableForBet`](../../../be/src/balance/ledger.ts#L841) |
| 논스가 안 맞으면 **예약이 영원히 풀리지 않는다** | [`indexer/handlers/bet.ts:135`](../../../be/src/indexer/handlers/bet.ts#L135) — *"여기서 멈추면 `consumeReservation` 에 도달하지 않는다"* (감사 HND-01) |

마지막 줄은 원래 *"차감된 포인트가 복구되지 않는다"* 였다. 예약 모델에서는 복구할 차감이 애초에 없고 **풀리지 않는 잠금**이 남는다 — 사용자가 겪는 증상(그 금액만큼 못 쓴다)은 같지만 원인이 다르므로 문장을 바꿨다.

### 3-2. 인출

| 새 서술 | 코드 근거 |
|---|---|
| 서명 재료 발급은 **예약도 걸지 않는다** | [`withdrawals.service.ts:158`](../../../be/src/modules/point-transactions/withdrawals.service.ts#L158) |
| 접수가 **인출액을 즉시 예약한다** (Hard 만) | [`withdrawals.service.ts:518`](../../../be/src/modules/point-transactions/withdrawals.service.ts#L518) → [`ledger.ts:549 reserveForWithdraw`](../../../be/src/balance/ledger.ts#L549) |
| **실제 차감은 `Withdrawn` 확인 뒤** | [`indexer/handlers/withdraw.ts:126`](../../../be/src/indexer/handlers/withdraw.ts#L126) — `consumeReservation(tx, 'WITHDRAW', row.id)` |
| 409 (체인 거절) — **예약은 이미 풀렸다** | [`withdrawals.service.ts:625`](../../../be/src/modules/point-transactions/withdrawals.service.ts#L625) `restore()` → `releaseReservation(tx, 'WITHDRAW', id)` |
| 502 — **가스 부족이면 예약이 풀리고, 성패 불명이면 예약이 유지된다** | [`RESTORE_ON` 표](../../../be/src/modules/point-transactions/withdrawals.service.ts#L75-L84) 가 브로드캐스트 전 실패만 `restore()` 로 보낸다 |

502 문구의 꼬리도 함께 고쳤다. 예전에는 *"소각됐을 때 잔액을 되살리면 체인에 없는 포인트가 생긴다"* 였는데, 되살릴 잔액이 없으므로 **"예약을 풀면 체인에 없는 포인트를 다시 쓸 수 있게 된다"** 가 실제 위험이다.

### 3-3. 서술 층위를 명시하기로 한 판단

*"차감"* 을 *"예약"* 으로 바꾸기만 하면 **어느 숫자가 움직이는지**는 여전히 모른다. 그래서 잔액을 말하는 자리마다 세 층위를 붙여 적었다. 인출 접수 설명에는 한 문단을 새로 넣었다.

```text
⚠️ 예약은 차감이 아니다. `hardBalance` 는 그대로이고 `hardReserved` 가 늘어
가용 인출액만 준다. 실제 차감은 인덱서가 온체인 소각(`Withdrawn`)을 확인한 뒤다.
```

계획서 §2-3 이 요구한 것이 이것이다 — *"표시 잔액을 차감"* 이라는 말은 총액을 뜻하면 틀리고 가용액을 뜻하면 맞아서, 구분하지 않으면 독자가 어느 쪽으로도 읽을 수 있다.

---

## 4. 검증 결과

### 4-1. 실제로 렌더된 OpenAPI 문서를 대조했다 (계획 §4-2 를 강화)

계획서는 *"`pnpm dev` 를 띄우고 브라우저로 본다"* 였다. **눈으로 몇 곳 보는 것으로는 전수 확인이 안 되므로**, `AppModule` 을 그대로 띄워 `SwaggerModule.createDocument()` 로 문서를 만들고 JSON 으로 떨어뜨려 기계로 대조했다. (일회성 스크립트는 스크래치 디렉터리에서 돌렸고 저장소에 남기지 않았다.)

```text
총 description 수: 786
"**" 짝이 안 맞는 곳: 0          ← 마크다운 강조가 깨진 곳 없음
"차감"·"깎" 을 포함한 description: 17
  → 마일리지 도메인 12건            (즉시 차감이 맞다)
  → 새로 쓴 "실제 차감은 …확정 때다" 5건 (의도된 표현)
  → 잘못된 잔존 서술: 0건
```

### 4-2. 🔴 이 렌더 검사가 실제 결함을 하나 잡았다

문서를 만들려고 앱을 띄우자 **TypeScript 컴파일이 실패**했다.

```text
src/modules/bets/dto/create-bet.response.dto.ts(80,62): error TS1002: Unterminated string literal.
```

작업 중 문자열 안의 `\n\n` 이 **진짜 줄바꿈으로 치환되어** 리터럴이 끊겨 있었다. 문자열만 바꾸는 작업이라 안전하다고 여겼던 변경이 **빌드를 깨뜨린 상태**였다는 뜻이다. 고치고 다시 돌려 통과했다.

> 남길 교훈: *"문서만 바꿨으니 돌려 볼 것도 없다"* 가 이번에도 틀렸다. 문자열 리터럴은 코드다.

### 4-3. 잔존 검색

```bash
grep -rn "즉시 차감|차감이 확정|잔액은 이미|이미 깎|차감 직후" be/src --include=*.ts
```

Swagger·DTO 표면에서 0건. 남은 것은 서비스 내부 주석과 마일리지 도메인뿐이다(§6-1).

### 4-4. 실행한 명령과 결과

| 명령 | 결과 |
|---|---|
| `pnpm test` (루트 = shared + contracts + be 단위 + be e2e) | ✅ 통과 (exit 0) |
| ├ be 단위 | `Test Suites: 62 passed / 62`, `Tests: 1235 passed / 1235` (10.5s) |
| └ be e2e·통합 | `Test Suites: 3 skipped, 43 passed / 46`, `Tests: 29 skipped, 6 todo, 801 passed / 836` (64.1s) |
| `pnpm lint` | ✅ `packages/shared` · `be` · `fe` 모두 Done |
| `pnpm typecheck` | ✅ `packages/shared` · `contracts` · `be` · `fe` 모두 Done |
| `pnpm depcruise` | ✅ `no dependency violations found (333 modules, 1385 dependencies cruised)` |

스킵된 3개 스펙과 29건은 이 변경과 무관하게 원래 스킵 상태다(Amoy 등 외부 의존 스펙).

---

## 5. 하지 않은 것

- 런타임 로직 · 응답 스키마 · 필드 이름은 그대로다.
- 이미 예약 모델을 맞게 설명하던 서술(`create-bet.response.dto.ts` 클래스 JSDoc 등)은 손대지 않았다.
- `docs/api_convention.md` §6-4 는 계획서 Q2 결정대로 건드리지 않았다.

---

## 6. 남은 위험 · 후속 과제

### 6-1. 서비스 내부 주석은 아직 옛 모델로 말한다 (이 티켓 범위 밖)

Swagger 표면은 정리됐지만 **서비스·모듈 내부 JSDoc** 에는 *"선반영 차감"*, *"차감 직후 잔액"* 이 남아 있다. 같은 파일 안에서 서로 반대되는 곳도 있다 — [`bets.service.ts:3`](../../../be/src/modules/bets/bets.service.ts#L3) 은 *"포인트를 선반영 차감하며"*, 같은 파일 [`:444`](../../../be/src/modules/bets/bets.service.ts#L444) 는 *"접수는 차감하지 않는다. 예약한다"* 다.

| 파일 | 대략 |
|---|---|
| `withdrawals.service.ts` | 17곳 |
| `bets.service.ts` | 8곳 |
| `bets.module.ts` · `withdrawal-recovery.scheduler.ts` · `betting-events.service.ts` · `common/errors/codes.ts` | 각 1곳 |

읽는 사람이 프론트가 아니라 백엔드 개발자라 성격이 다르고, 양이 커서 이번 티켓에 묶으면 리뷰가 어려워진다. **별도 티켓을 권장한다** (제안 SP 2).

### 6-2. 🔴 래플 응답 DTO 에 이스케이프가 새어 렌더된다 (이 변경과 무관, 기존 결함)

렌더 검사 부산물로 발견했다. 아래 두 필드는 Swagger 에 **`\n\n` 이 글자 그대로** 표시된다.

```text
/components/schemas/MyRaffleEntryItemDto/properties/mileageSpent
/components/schemas/MyRaffleEntryItemDto/properties/isWinner
```

이 티켓이 만든 것이 아니고(해당 파일은 diff 에 없다) 잔액 모델과도 무관해서 고치지 않았다. **보고만 한다** (루트 `CLAUDE.md` §2-3).

### 6-3. `api_convention` §6-4 가 아직 옛 모델을 말한다

> "베팅 접수 즉시 차감(선반영)하므로 인출 가능액이 …"

Q2 결정대로 이번에 건드리지 않았다. 팀 공용 문서라 FE·BE 합의가 필요하다. **이제 Swagger 와 컨벤션 문서가 서로 다른 말을 하는 상태**이므로 후속 티켓을 빨리 세우는 편이 좋다.

### 6-4. 프론트엔드에 알려야 한다

응답 필드의 **값이 바뀌지는 않았지만 의미 서술이 바뀌었다.** 특히 `CreateBetResponseDto.pointBalance` 를 "차감 후 총 잔액" 으로 이해하고 화면을 만든 곳이 있으면 지금이 바로잡을 시점이다.
