# S15P21A503-467 계획 — Swagger 의 "즉시 차감" 서술 정정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-467](https://ssafy.atlassian.net/browse/S15P21A503-467) |
| 제목 | [BE] Swagger 의 즉시 차감 서술 정정 |
| 브랜치 | `docs/S15P21A503-467-swagger-reserve-model` (base `develop` = `bd3ddf0`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 2 · Medium |
| 해소 | `BET-05` |

**완료 기준 (티켓 원문)**
> Swagger 6곳의 서술이 예약/확정 모델과 일치한다. 응답 DTO 의 잔액 필드 설명도 함께 대조한다.

---

## 1. 무엇이 문제인가

### 1-1. 티켓 355 가 예약 모델로 전환했는데 API 문서(Swagger)가 안 따라왔다

```text
옛 모델:  접수 → 잔액 −            (차감)
새 모델:  접수 → 예약 +            (총액 불변, 가용액만 감소)
          확정 → 잔액 − · 예약 −   (여기가 진짜 온체인 차감)
```

`bets.controller.ts` 의 Swagger 는 아직 옛 모델을 말한다.

> 서명을 저장하고 대기열에 넣으면서 **포인트를 즉시 차감한다.** 차감과 접수가 한 트랜잭션이라 응답의 잔액은 이미 확정된 값이다.

**API 문서를 읽고 화면을 연동하는 프론트엔드가 잔액 모델을 반대로 이해하게 된다.**
접수 직후 총 잔액이 줄었다고 믿고 화면을 그리면, 실제로는 총액은 그대로이고 잠금(예약)만 걸려 가용액이 줄어든 것이라 숫자가 심각하게 어긋난다.

### 1-2. 🔴 인출 쪽도 똑같다 — 티켓이 미처 적지 못한 결함

`withdrawals.service.ts:516-517` 코드 주석에는 이렇게 적혀 있다:

> **접수는 차감하지 않는다.** 잔액이 실제로 주는 것은 소각 확정(`indexer/handlers/withdraw.ts`) 하나뿐이고, 실패는 예약을 해제한다.

그런데 `withdrawals.controller.ts:87, 91` 의 Swagger 는 정반대로 적혀 있다:

> 서명을 검증하고, **표시 잔액을 즉시 차감한 뒤**, … **왜 즉시 차감하나.** 소각 확정까지 미루면 그 사이에 같은 포인트로 베팅이 접수되어 …

**백엔드 서비스 코드가 자기 Swagger 문서를 정면으로 반박하고 있는 상태다.**

---

## 2. 조사한 것 — 함정과 대응

### 2-1. 🔴 "6곳" 이 아니다 — 스무 곳 가까이 된다

전수 검색(`차감|예약|선반영|깎`)으로 잔액 모델을 언급하는 Swagger 및 DTO 설명을 전수 조사한 결과, 4개 도메인에 걸쳐 광범위하게 잔존해 있다.

| 영역 | 대상 파일 및 위치 |
|---|---|
| **베팅 접수** | `bets.controller.ts:148,152,158,170,184,189` · `create-bet.request.dto.ts:56` · `create-bet.response.dto.ts:79` · `create-bet-intent.request.dto.ts:21` |
| **베팅 내역** | `list-my-claims.query.dto.ts:59,61` · `my-claims.response.dto.ts:180` · `my-claims.controller.ts:58-59` |
| **정산** | `admin-betting-events.controller.ts:226` |
| **인출** | `withdrawals.controller.ts:52,87,91` · `create-withdrawal.response.dto.ts:15` · `create-withdrawal-intent.response.dto.ts:74` · `my-withdrawals.response.dto.ts:27,29` · `my-point-transactions.response.dto.ts:43` |

→ 일관성을 위해 베팅뿐 아니라 인출까지 전체를 함께 정비한다 (6장 Q1 확정).

### 2-2. 🔴 단순 일괄 치환하면 안 된다 — 세 부류로 나뉜다

| 부류 | 예시 | 대응 |
|---|---|---|
| **A. 틀렸다** | *"포인트를 즉시 차감한다"* (`bets.controller.ts:158`, `withdrawals.controller.ts:87`) | **예약(잠금) 모델에 맞게 정정** |
| **B. 이미 맞다** | `create-bet.response.dto.ts:15` (*"접수가 잔액을 깎는 것이 아니라 예약하므로"*) | **손대지 않고 유지** (355 때 이미 갱신됨) |
| **C. 맞지만 애매하다** | *"어느 쪽이든 차감은 일어나지 않는다"*(`bets.controller.ts:184`) | *"어느 쪽이든 예약도 차감도 일어나지 않는다"* 로 명확화 |

### 2-3. 🔴 "총액" 과 "가용액" 을 명확히 구분하여 서술한다

*"표시 잔액을 즉시 차감"* 이 **가용액**을 뜻한다면 맞지만, **총액**을 뜻한다면 틀린 말이다.
문서가 그 둘을 구분하지 않고 단순히 *"차감"* 이라고만 쓰면 독자는 혼란에 빠진다.
따라서 서술 시:
- **총 잔액 (`softBalance`, `hardBalance`)**: 접수 시 불변, 온체인 확정 시 차감.
- **예약 잠금액 (`softReserved`, `hardReserved`)**: 접수 시 증가, 확정/실패 시 해제.
- **가용액 (`availableForBet`, `availableForWithdraw`)**: 접수 시 감소, 거절/실패 시 회복.
이 3개 층위를 정확한 용어로 밝혀 적는다.

### 2-4. `api_convention` §6-4 와의 관계

`api_convention` §6-4 에 아직 *"베팅 접수 즉시 차감(선반영)하므로 인출 가능액이 …"* 라는 구시대 서술이 남아 있다.
팀 공용 컨벤션 문서는 별도 논의를 거쳐 갱신하기로 하고, 이번 티켓에서는 Swagger 데코레이터 및 DTO 설명에 집중한다 (6장 Q2).

---

## 3. 무엇을 할 것인가

### 3-1. 공통 서술 기준표

| 시점 | 동작 | 총액(Balance) | 예약(Reserved) | 가용액(Available) |
|---|---|---|---|---|
| **접수 (API 호출 시)** | **예약 (잠금)** | **그대로 유지** | **증가 (+)** | **감소 (-)** |
| **온체인 확정 (인덱싱 시)** | **차감 (소비)** | **감소 (-)** | **감소 (-)** | **그대로 유지** |
| **거절 / 만료 / 실패** | **예약 해제** | **그대로 유지** | **감소 (-)** | **회복 (+)** |

---

### 3-2. `bets.controller.ts` 서술 수정 (Before / After)

```diff
  /**
-  * 서명된 베팅을 접수하고 포인트를 차감한다.
+  * 서명된 베팅을 접수하고 포인트를 예약(잠금)한다.
   *
   * @param user 베팅하는 사용자
   * @param request 서명 재료 발급 응답을 그대로 실은 접수 요청
-  * @returns 접수된 베팅과 차감 직후 잔액
+  * @returns 접수된 베팅과 예약 반영 후 가용 잔액
   */
  @Post()
  @ApiOperation({
    summary: '베팅 접수',
    description:
-     '서명을 저장하고 대기열에 넣으면서 **포인트를 즉시 차감한다.** 차감과 접수가 한 트랜잭션이라 ' +
-     '응답의 잔액은 이미 확정된 값이다.\n\n' +
+     '서명을 저장하고 대기열에 넣으면서 **포인트를 예약(잠금)한다.** 총액은 그대로 유지되고 예약만 늘어나 가용액이 줄어든다 — ' +
+     '실제 잔액 차감은 배치가 온체인에 채굴되고 인덱서가 확정을 처리할 때 일어난다.\n\n' +
+     '응답의 잔액은 **가용 베팅액**이며 접수 시점 기준이다. 이 베팅이 체인 전송 전 거절/만료되면 예약이 풀려 가용액이 회복된다.\n\n' +
      '`nonce` 와 `deadline` 은 `POST /bets/intents` 가 준 값을 **그대로** 보내야 한다 — ' +
      '서명 대상에 들어간 값이라 한 글자만 달라도 서명이 깨진다.\n\n' +
      '**체결을 보장하지 않는다.** `status` 는 항상 `QUEUED` 이고, 확정·거절은 배치가 체인에 오른 뒤 ' +
      '인덱서가 로그를 보고 바꾼다. 결말은 내 베팅 조회로 확인한다.\n\n' +
      '**한 경기에 한 번만 참여할 수 있다.** 거절된 뒤에도 같은 경기에는 다시 걸 수 없다 — ' +
      '온체인 규칙보다 엄격하며, 재참여 허용은 후속 과제다.',
  })
  @ApiEnvelope(CreateBetResponseDto, {
    status: 201,
    description:
-     '접수 완료. 차감이 확정됐다. **체결 여부는 이 응답이 보장하지 않는다**',
+     '접수 완료. 포인트 예약이 완료됐다. **체결 여부는 이 응답이 보장하지 않는다**',
  })
  @ApiErrorEnvelope(
    409,
    '마감된 경기다(BET_EVENT_CLOSED) · 이미 참여했다(BET_ALREADY_PLACED) · ' +
      '이미 쓴 논스다(BET_NONCE_DUPLICATED, 서명 재료부터 다시 받아야 한다). ' +
-     '**어느 쪽이든 차감은 일어나지 않는다**',
+     '**어느 쪽이든 예약도 차감도 일어나지 않는다**',
  )
  @ApiErrorEnvelope(
    422,
    '금액이 범위 밖이거나(BET_AMOUNT_OUT_OF_RANGE) 포인트가 모자라다(BET_INSUFFICIENT_BALANCE). ' +
-     '**동시 요청 중 뒤늦은 쪽이 여기에 걸린다** — 차감은 조건부 갱신이라 이중 통과가 없다',
+     '**동시 요청 중 뒤늦은 쪽이 여기에 걸린다** — 예약은 원자적 조건부 갱신이라 잔액 초과 이중 통과가 없다',
  )
```

---

### 3-3. `withdrawals.controller.ts` 서술 수정 (Before / After)

```diff
  @Post()
  @ApiOperation({
    summary: '인출 접수',
    description:
-     '서명을 검증하고, **표시 잔액을 즉시 차감한 뒤**, 배치를 거치지 않고 그 자리에서 온체인 ' +
+     '서명을 검증하고, **인출할 포인트를 즉시 예약(잠금)한 뒤**, 배치를 거치지 않고 그 자리에서 온체인 ' +
      '`withdrawFor` 를 개별 전송한다.\n\n' +
      '`amount` · `nonce` · `deadline` 은 `POST /point-transactions/withdrawals/intents` 가 준 값을 ' +
      '**그대로** 보내야 한다 — 셋 다 서명 대상이라 한 글자만 달라도 서명이 깨진다.\n\n' +
-     '**왜 즉시 차감하나.** 소각 확정까지 미루면 그 사이에 같은 포인트로 베팅이 접수되어 ' +
-     '체인 잔액과 표시 잔액이 갈라진다.\n\n' +
+     '**왜 즉시 예약하나.** 소각 확정까지 예약을 미루면 그 사이에 같은 포인트로 베팅이 접수되어 ' +
+     '이중 지출이 발생하기 때문이다. 총 잔액(hardBalance)은 그대로 유지되고 예약(hardReserved)만 늘어 가용 인출액이 줄어든다. ' +
+     '실제 잔액 차감(소각)은 온체인 채굴 후 인덱서가 Withdrawn 이벤트를 확정할 때 실행된다.\n\n' +
      '**인출 완료를 뜻하지 않는다.** 응답 시점에 채굴은 끝나지 않았다. 원장 줄이 `COMPLETED` 로 ' +
      '바뀌는 것은 인덱서가 온체인 `Withdrawn` 로그를 받은 뒤다.\n\n' +
```

---

### 3-4. 관련 DTO 필드 설명 정비

- `CreateBetResponseDto`: `userPointBalance` 필드 설명 ➡️ *"접수 및 예약 반영 직후의 **가용 베팅액(soft+hard 가용액)**"* 으로 명시.
- `CreateWithdrawalResponseDto`: `currentBalance` ➡️ *"인출 예약 반영 직후의 **가용 인출액(hard 가용액)**"* 으로 명시.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **전수 검색 검증** | `git grep -E '즉시 차감|차감이 확정' be/src/` 실행 → 과거 회고 주석 외에 Swagger/DTO 에 **남은 곳이 0건**인지 확인 |
| 2 | **Swagger 렌더링 확인** | `pnpm dev` 기동 후 브라우저에서 `http://localhost:3000/api/v1/docs` 접속 → 베팅 및 인출 접수 API 설명에 예약 모델 설명이 정상 노출되는지 확인 |
| 3 | **기존 테스트 무회귀** | `pnpm --filter be test` 실행 → 문자열 변경으로 인해 깨지는 단위/통합 테스트가 없는지 확인 |
| 4 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` **각 1회** 실행 |

---

## 5. 하지 않을 것

- **비즈니스 로직 및 런타임 코드를 수정하지 않는다.** 오직 Swagger 문서화 어노테이션(`@ApiOperation`, `@ApiEnvelope`, `@ApiProperty`) 및 주석 문자열만 수정한다.
- **이미 예약 모델을 정확히 설명하고 있는 DTO 주석(부류 B)을 건드리지 않는다.**
- **`api_convention.md` 공용 문서를 이 티켓에서 임의 수정하지 않는다.** (팀 합의 후 별도 티켓 진행).
- **`bet.ts:194` 등 과거 구현 히스토리를 설명하는 아키텍처 주석("옛 모델은 즉시 차감했고...")을 지우지 않는다.**

---

## 6. 열린 질문 및 확정 사항

### Q1. 수정 범위 — 베팅만인가, 인출을 포함한 잔액 모델 전체인가
- **결정: 안 B (베팅 + 인출 + 관련 DTO 전체) 확정.**
- **근거**: 인출 역시 동일한 355 예약 모델(`reserveForWithdraw`)을 사용하고 있음에도 Swagger 에 "즉시 차감"이라고 오기되어 있어, 프론트엔드 연동 시 심각한 혼선을 유발함. 한 번에 전체 일관성을 맞추는 것이 옳음.

### Q2. `api_convention` §6-4 문서도 함께 수정할까
- **결정: 이번 티켓에서는 수정하지 않고 별도 이슈로 분리.**
- **근거**: 레포지토리 전역 컨벤션 문서는 FE/BE 팀 공용 합의 대상이므로 Swagger 코드 정비 티켓의 범위를 벗어남.

---

## 7. 변경 대상 파일

| 구분 | 파일 경로 | 변경 내용 |
|---|---|---|
| `MODIFY` | [`be/src/modules/bets/bets.controller.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/bets/bets.controller.ts) | 베팅 접수 Swagger description 의 즉시 차감 서술 ➡️ 예약(잠금) 서술로 정정 |
| `MODIFY` | [`be/src/modules/bets/dto/create-bet.response.dto.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/bets/dto/create-bet.response.dto.ts) | 잔액 필드 설명에 가용 베팅액 명시 |
| `MODIFY` | [`be/src/modules/bets/dto/create-bet.request.dto.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/bets/dto/create-bet.request.dto.ts) | 서명 및 잔액 관련 설명 다듬기 |
| `MODIFY` | [`be/src/modules/point-transactions/withdrawals.controller.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/point-transactions/withdrawals.controller.ts) | 인출 접수 Swagger description 의 즉시 차감 서술 ➡️ 예약(잠금) 서술로 정정 |
| `MODIFY` | [`be/src/modules/point-transactions/dto/create-withdrawal.response.dto.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/point-transactions/dto/create-withdrawal.response.dto.ts) | 잔액 필드 설명에 가용 인출액 명시 |
| `NEW` | [`docs/result/backend/S15P21A503-467-swagger-reserve-model.md`](file:///c:/Users/SSAFY/ssafy/S15P21A503/docs/result/backend/S15P21A503-467-swagger-reserve-model.md) | 결과 문서 (구현 완료 후 작성) |

---

## 8. 커밋 계획

`codex-work-rule` 에 따라 구현 완료 및 검증 통과 후 사용자 허락을 받고 아래와 같이 커밋한다.

- **커밋 메시지**: `docs: [S15P21A503-467] Swagger 베팅 및 인출 접수 예약 모델 서술 정정`
- **스테이징 파일 목록**:
  ```bash
  git add be/src/modules/bets/bets.controller.ts
  git add be/src/modules/bets/dto/create-bet.response.dto.ts
  git add be/src/modules/bets/dto/create-bet.request.dto.ts
  git add be/src/modules/point-transactions/withdrawals.controller.ts
  git add be/src/modules/point-transactions/dto/create-withdrawal.response.dto.ts
  git add docs/plan/backend/S15P21A503-467-swagger-reserve-model.md
  git add docs/result/backend/S15P21A503-467-swagger-reserve-model.md
  ```
