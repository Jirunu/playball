# S15P21A503-613 전송 실패로 묶인 잔액의 회수 대기 시간 단축

| | |
|---|---|
| **티켓** | [S15P21A503-613](https://ssafy.atlassian.net/browse/S15P21A503-613) |
| **브랜치** | `feature/S15P21A503-613-stuck-balance-recovery` (base `develop` = `9bb76ea9`) |
| **속성** | 이예준 · SP 3 · Medium · 레이블 `BE` |
| **완료 기준** | 전송 실패가 확실한 건을 임계 전에 판별하거나, **사용자가 잠긴 금액과 회수 예정을 알 수 있다.** 어느 쪽을 택했는지 근거를 남긴다. 두 경로(인출 · 충전)의 임계가 서로 다를 수 있음을 전제로 다룬다. |
| **출처** | S15P21A503-371 결과 문서 §5-A-4 · §8-2 2번 |

---

## 1. 🔴 범위 재측정 — 티켓이 지시한 첫 일

티켓이 *"608 을 먼저 하고 남는 범위를 다시 재는 것이 낫다"* 고 적었다. 608 은 머지됐다.
**재 보니 두 가지가 티켓 작성 시점과 달라졌고, 방향이 서로 반대다.**

### 1-1. ❌ 608 은 이 문제를 줄이지 않았다 — 608 결과 문서가 직접 적었다

> 🔴 **이 티켓은 "잔액 잠김" 을 줄이지 않는다.** §4 의 Q1=A 때문이다. 줄이는 것은 429 를
> *"확실히 안 갔다"* 로 보는 것이고, 그 근거가 없다. **613 과의 `blocks` 링크는 사실상
> 성립하지 않는다** — `relates to` 로 바꾸는 것을 권한다.

608 은 429 를 `RATE_LIMITED` 로 **분류만** 했고 어느 복구 판정(허용목록)에도 넣지 않았다. 게이트웨이가
노드에 넘긴 **뒤에** 429 를 줄 수도 있어서, *"확실히 안 갔다"* 로 보고 잔액을 풀면 **이중 지급** 위험이
있기 때문이다.

**그래서 613 의 범위는 608 때문에 줄지 않았다.** 다만 608 이 재시도 대기를 8ms → 실제
백오프로 고쳤으므로 **애초에 이 상황(429 연속 폭주)에 빠지는 빈도**는 대폭 줄었다.

### 1-2. ✅ 그런데 인출 경로는 **609 티켓이 이미 상당 부분 해결했다**

[S15P21A503-609](https://ssafy.atlassian.net/browse/S15P21A503-609) 가 인출 전송을 비동기 큐
방식으로 바꾸면서 `drainQueuedWithdrawals` 배출기를 만들었다. 이것이 이 티켓의 사례를 덮는다.

```text
접수  deadline = now + 600초 (SIGNATURE_TTL_SECONDS, withdrawals.service.ts:72)
  │
  ├─ drainQueuedWithdrawals  (WITHDRAW_SEND_POLL_MS = 3초마다)
  │     REQUESTED + txHash NULL 인 행을 집어
  │       deadline 지났으면 → restore() 즉시 잔액 복구 (최대 10분)  ← 여기서 조기 종료!
  │       아니면           → 전송 재시도
  │
  └─ recoverStrandedWithdrawals (60초마다, updatedAt > 30분)
        isNonceUsed 로 체인 판별 후 restore                          ← 배출기 장애 시의 최후 보루
```

**티켓의 실제 사례(인출 id 6, txHash NULL, 30분 대기)는 이제 최대 ~10분이다.** 서명 마감(deadline)이
지나는 순간 배출기가 즉시 상태를 `FAILED` 로 바꾸고 예약을 풀어 준다(`restore()`).

⚠️ **`WITHDRAW_RECOVER_AFTER_MINUTES`(30분) 경로는 정상 상황에서 `txHash` NULL 인 줄에 대해 사실상
도달하지 않는다** — 배출기가 10분 시점에 전부 정리하기 때문이다. (§5-2 에서 최후 안전망으로 재정의)

### 1-3. 🔴 충전 경로는 애초에 "잠긴 잔액" 이 아니다

티켓은 두 경로를 함께 묶었는데, **충전에는 사용자의 돈이 잠기지 않는다.**

| 구분 | 인출 (Withdrawal) | 충전 (Charge) |
|---|---|---|
| **접수 시** | `hardReserved` 로 **묶인다** | `softBalance` 로 **선지급받는다** |
| **전송 지연 중** | 그 돈을 쓸 수 없다 (가용 잔액 감소) | **이미 선지급 포인트로 베팅할 수 있다** |
| **지연 시 제약** | 인출 지연 | Hard 전환(= 다시 인출)만 잠시 안 됨 |

충전이 `CHAIN_UNREACHABLE` 로 `PAID` + `MINT_SEND_UNKNOWN:` 에 머무는 동안에도 사용자는
**그 포인트로 자유롭게 베팅할 수 있다**(선지급 정책 S15P21A503-356). 그래서 `CHARGE_REMINT_AFTER_MINUTES`
를 줄이는 것은 *"잠긴 돈을 푸는 일"* 이 아니다 — 오히려 줄이면 **아직 멤풀에 살아 있을 수 있는
민팅 전송을 실패로 성급하게 단정**하여 이중 지급이 발생할 위험만 커진다.

### 1-4. 그래서 613 에 실제로 남은 범위

| 완료 기준의 두 갈래 | 현재 상태 | 613 의 액션 |
|---|---|---|
| ① 전송 실패 확실 건을 **임계(30분) 전에 판별** | **이미 10분(deadline)으로 단축 완료** (인출은 609 §1-2, 충전은 애초에 잠김 아님 §1-3) | 백엔드 코드에 사실 관계 주석화 (§5-2) |
| ② **사용자가 잠긴 금액과 회수 예정을 안다** | ❌ **여전히 모른다** (화면과 API 에 정보 없음) | **인출 응답에 `recoverBy` 필드 신설** (§3) |

---

## 2. 현재 상태 — 사용자가 겪는 UX 문제

전송이 실패하거나 지연되면 사용자에게 도달하는 정보는 이것뿐이다:

1. 인출 요청 접수 후 네트워크 지연 시 화면에 502 가 뜨거나 처리 중으로 멈춤
2. 내 지갑 잔액을 보면 `availableForWithdraw` 가 줄어 있음 (`hardReserved` 에 예약 묶임)
3. **왜 돈이 묶였는지, 언제 내 돈이 돌아오는지 알 방법이 없다**

* `GET /users/{userId}/balance` 는 숫자 4칸(`softBalance`, `hardBalance`, `softReserved`, `hardReserved`)만 주며 개별 트랜잭션의 회수 시각을 담을 자리가 없다.
* `GET /users/{userId}/withdrawals` (목록) 및 `GET /users/{userId}/withdrawals/:id` (단건)에도 `recoverBy` 가 없어 언제 풀릴지 알 수 없다.

---

## 3. 무엇을 할 것인가 (해결 방안)

내 인출 목록 및 단건 조회 응답에 **회수 예정 시각 (`recoverBy`)** 필드를 신설한다.

### 3-1. 대상 파일 및 변경점

```text
be/src/modules/point-transactions/
├── dto/my-withdrawals.response.dto.ts    (수정) MyWithdrawalItemDto 에 recoverBy 필드 추가
└── withdrawals.service.ts                (수정) WITHDRAWAL_SELECT 에 deadline 추가, toWithdrawalItem 에서 계산
```

> 📌 **구현하며 정정**: `my-withdrawals.controller.ts` 는 건드리지 않았다. 컨트롤러는
> `@ApiEnvelope(MyWithdrawalItemDto, …)` 로 DTO **클래스**를 가리킬 뿐이라 필드 명세가
> DTO 한 곳에만 있다. 컨트롤러에 같은 설명을 또 쓰면 **두 곳이 갈라진다.**

### 3-2. `recoverBy` 필드 규칙

| 조건 | `recoverBy` 값 | 설명 |
|---|---|---|
| `status === 'REQUESTED'` AND `txHash === null` | `deadline.toISOString()` (ISO 8601 문자열) | 아직 체인에 안 나간 건. `deadline` 에 도달하면 배출기가 자동으로 잔액을 복구한다. |
| 그 외 (`txHash !== null` 또는 `COMPLETED`, `FAILED`) | `null` | 체인에 이미 제출되었거나 이미 종결된 건은 회수 대상이 아니므로 `null` |

### 3-3. 왜 새 API 를 만들지 않고 `withdrawals` 에 넣는가?

1. **목록과 단건이 DTO 를 공유한다**: `toWithdrawalItem(row)` 함수 하나만 수정하면 **내 인출 내역 목록(`listMyWithdrawals`)**과 **화면 폴링 단건 조회(`getMyWithdrawal`)** 양쪽에 완벽하게 반영된다.
2. **`WITHDRAWAL_SELECT` 에 `deadline: true` 만 추가하면 끝난다**: Prisma 쿼리 오버헤드가 사실상 0 이다 (`deadline` 컬럼은 이미 `point_transactions` 에 인덱싱되어 존재함).
3. **사용자의 동선과 정확히 일치한다**: 사용자가 *"내 출금 돈 어디 갔지? 언제 들어오지?"* 하고 확인하러 가는 화면이 바로 인출 내역/상세 화면이다.

### 3-4. 왜 30분이 아니라 `deadline` 인가?

§1-2 에서 분석했듯, 609 큐 배출기가 3초마다 돌며 `now >= deadline` 일 때 즉시 잔액을 풀어준다. 따라서 **실제로 잔액이 돌아오는 시각은 30분이 아니라 서명 마감 시각(`deadline`, 약 10분)**이다. 만약 30분을 안내하면 사용자에게 실제보다 3배나 긴 시간 동안 거짓 불안을 주는 셈이다.

---

## 4. 검증 계획

| # | 구분 | 검증 시나리오 | 확인 방법 |
|---|---|---|---|
| 1 | **미전송 인출** | `REQUESTED` + `txHash` NULL 인 인출 건 조회 | `recoverBy === deadline.toISOString()` 확인 |
| 2 | **전송 진행 건** | `REQUESTED` + `txHash` 존재 (`0x...`) 인출 건 조회 | `recoverBy === null` (이미 체인 채굴 대기 중이므로 자동 회수 대상 아님) |
| 3 | **종결된 건** | `COMPLETED` 또는 `FAILED` 인출 건 조회 | `recoverBy === null` |
| 4 | **단건 및 목록 일관성** | `GET /withdrawals` 와 `GET /withdrawals/:id` | 양쪽 모두 동일한 `recoverBy` 포맷(ISO 8601 문자열 또는 null) 반환 |
| 5 | **단위 테스트** | `withdrawals.service.spec.ts` | `toWithdrawalItem` 및 조회 응답 테스트 케이스 추가 |
| 6 | **E2E 테스트** | `withdrawal.e2e-spec.ts` | 인출 접수 직후 조회 시 `recoverBy` 직렬화 확인 |
| 7 | **품질 게이트** | `pnpm lint`, `pnpm typecheck`, `pnpm test` | **각각 1회 실행** 및 전건 통과 |

---

## 5. 함정과 대응

### 5-1. 🟡 `recoverBy` 는 정확한 약속이 아니라 "예정 시각" 이다
배출기 루틴(`drainQueuedWithdrawals`)은 `WITHDRAW_SEND_POLL_MS`(기본 3초) 주기로 돈다. 따라서 `deadline` 시각 정각보다 최대 3~5초 정도 늦게 복구 트랜잭션이 커밋될 수 있다.
* **대응**: DTO Swagger 주석에 *"이 시각 이후 배출기 폴링에 의해 수 초 내 자동으로 복구됩니다"* 로 명시하여 밀리초 단위 정밀도 오해를 방지한다.

### 5-2. 🔴 `recoverStrandedWithdrawals` (30분) 루틴의 위상 재정의
`txHash` NULL 인 건은 10분 시점에 배출기가 대부분 정리하므로 30분 루틴까지 도달하지 않는다.
* **대응**: 이 루틴을 섣불리 지우지 않는다. 배출기 워커 프로세스가 일시 다운되었거나 배포 중일 때 쌓인 건들을 처리해 주는 **최후의 안전망(Safety net)**이자, `isNonceUsed` 로 실제 온체인 소각 여부를 직접 확인하는 유일한 방어선이다. 주석으로 배출기와의 역할 분담을 명확히 기록한다.

### 5-3. 🟡 충전(Charge) 경로는 왜 수정하지 않는가?
충전은 `softBalance` 선지급 모델이므로 사용자의 자산이 잠기지 않는다. `CHARGE_REMINT_AFTER_MINUTES` 를 임의로 줄이면 네트워크 정체 시 아직 채굴되지 않은 유효한 민팅 트랜잭션을 실패로 판정하여 잔액 불일치 및 이중 지급 위험이 발생한다 (설계 우선순위 문서 §5-3 불변식).

---

## 6. 하지 않을 것 (Scope Boundary)

| 제외 대상 | 제외 사유 |
|---|---|
| `WITHDRAW_RECOVER_AFTER_MINUTES` 수치 단축 | 609 배출기가 이미 10분(deadline)으로 자동 처리하므로 수치를 줄여도 실익이 없음 |
| `CHARGE_REMINT_AFTER_MINUTES` 수치 단축 | 이중 민팅 및 잔액 불일치 위험 유발 (건드리지 않는 것이 안전) |
| FE 화면 직접 수정 | FE 파트 영역이며, FE 는 제공되는 `recoverBy` 필드를 활용해 안내 UI 를 그릴 수 있음 |
| 502 에러 응답 본문 변경 | 에러 발생 시점에는 해당 인출의 정확한 DB 레코드 상태를 특정하기 어려우며, 조회 API 가 정본 자리임 |

---

## 7. 커밋 계획

`claude-work-rule` 에 따라 구현 완료 후 아래 계획으로 커밋한다.

```text
feat: [S15P21A503-613] 내 인출 목록·단건 응답에 회수 예정 시각(recoverBy) 추가

- MyWithdrawalItemDto 에 recoverBy 필드 추가 (ISO 8601 string | null)
- WITHDRAWAL_SELECT 에 deadline 컬럼 추가
- toWithdrawalItem 에서 REQUESTED + txHash NULL 인 경우 deadline 직렬화
- withdrawals.service.spec.ts 에 recoverBy 반환 테스트 추가
```

**커밋 대상 파일 목록:**
- `be/src/modules/point-transactions/dto/my-withdrawals.response.dto.ts`
- `be/src/modules/point-transactions/withdrawals.service.ts`
- `be/src/modules/point-transactions/withdrawals.service.spec.ts`
- `be/test/withdrawal.e2e-spec.ts`
- `docs/plan/backend/S15P21A503-613-stuck-balance-recovery.md`
- `docs/result/backend/S15P21A503-613-stuck-balance-recovery.md`
