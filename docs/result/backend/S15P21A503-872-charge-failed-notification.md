# [S15P21A503-872] 충전 실패 알림 적재 경로 연결 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-872](https://ssafy.atlassian.net/browse/S15P21A503-872) — [BE] 충전 실패 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-872-charge-failed-notification` (from `develop`) |
| 계획서 | [`docs/plan/backend/S15P21A503-872-charge-failed-notification.md`](../../plan/backend/S15P21A503-872-charge-failed-notification.md) |
| 담당 | 이정태 |

**한 줄 결과** — 충전이 백그라운드에서 `FAILED` 로 확정되는 **두 지점**에 `CHARGE_FAILED` 알림 한 줄을 적재했다. 프로덕션 코드 변경은 **두 파일에 각 6줄**이고, 마이그레이션도 새 의존성도 없다.

---

## §0 개념 정리 — 이 문서에 계속 나오는 말

처음 보는 사람을 위해 용어부터 잡는다.

| 말 | 뜻 |
|---|---|
| **충전(charge)** | 사용자가 돈을 내고 포인트를 받는 것. `point_transactions` 표에 `direction = 'CHARGE'` 인 줄로 남는다 |
| **민팅(mint)** | 충전한 포인트만큼 **체인에 토큰을 발행**하는 것. 결제와 별개로, 나중에 백그라운드에서 일어난다 |
| **Soft / Hard** | `Soft` = 아직 체인에 확정되지 않은 **선지급** 잔액, `Hard` = 체인 확정이 끝난 잔액. 충전은 `Soft` 로 먼저 들어왔다가 민팅이 확정되면 `Hard` 로 바뀐다 |
| **Soft 회수(clawback)** | 충전이 실패로 확정되면 선지급했던 `Soft` 를 걷는 것. 안 걷으면 결제도 실패했는데 베팅 가능액만 부풀어 있다 |
| **알림(notification)** | `notifications` 표의 한 줄. **문구를 담지 않는다** — `type` 과 `targetId`(대상 줄의 id)만 있고, 문구는 화면이 만든다 |

### 충전 줄의 상태가 흐르는 길

```text
REQUESTED ──► PAID ──────────────────► COMPLETED   (성공: 포인트가 들어왔다)
                │
                └──────────────────► FAILED       (실패: 돈은 나갔는데 포인트가 없다)
                                       ▲
                                  이 전이가 이 티켓의 대상
```

`FAILED` 로 끝난 줄은 `failReason` 이 `REFUND_REQUIRED:` 로 시작한다 — **사람이 환불을 처리해야 하는 표식**이다(정책 §5-2).

### 왜 알림이 필요한가

충전 실패는 **사용자가 알 길이 없는 유일한 실패**다.

- 결제창에서는 "결제 완료" 를 봤다. 그리고 나갔다.
- 민팅은 그 뒤에 백그라운드 워커가 한다. 체인이 거절하면 **몇 분 뒤** 조용히 `FAILED` 가 된다.
- 화면을 다시 열어 충전 내역을 직접 뒤지지 않으면 **그 사실 자체를 모른다.**
- 환불은 사람이 처리하는데, 그 절차는 보통 **사용자 문의로 시작된다.**

베팅 거절([-871](./S15P21A503-871-bet-rejected-notification.md))은 그래도 목록에서 베팅이 사라진 것으로 눈에 띄지만, 충전은 그조차 없다.

---

## §1 구조 — 무엇이 어디에 생겼는가

### 이 티켓 이전에 이미 있던 것 (건드리지 않았다)

```text
packages/shared/src/notifications.ts     NOTIFICATION_TYPES — 'CHARGE_FAILED' 가 이미 선언돼 있었다
be/prisma/schema.prisma  model Notification  마이그레이션 적용 완료 (-870)
be/src/notifications/notification-log.ts     appendNotification() — 줄을 남기는 유일한 함수
```

`appendNotification` 은 **자기 트랜잭션을 열지 않는다.** 호출자 것을 그대로 쓴다 — *"충전을 `FAILED` 로 바꾸는 것"* 과 *"알림을 남기는 것"* 이 한 덩어리로 성공하거나 한 덩어리로 실패해야 하기 때문이다.

🔴 **그리고 중복을 스스로 막지 않는다.** 부르면 부르는 만큼 줄이 늘고, DB 에도 그것을 막을 제약(UNIQUE·FK·CHECK)이 없다. **막는 것은 전적으로 호출 지점의 상태 전이 가드다.** 이 티켓 작업의 절반이 그 가드를 고르는 일이었다.

### 이 티켓이 붙인 것

```text
be/src/modules/point-transactions/
├── charge-mint.worker.ts          ← 지점 A  (+6줄 + 주석)
└── charge-recovery.service.ts     ← 지점 B  (+6줄 + 주석)
```

### 충전이 `FAILED` 가 되는 지점은 넷인데, 둘에만 붙였다

`grep` 으로 `status: FAILED` 를 전부 훑어 `direction = CHARGE` 인 곳 넷을 찾았다.
(`withdrawals.service.ts` 는 `WITHDRAW` 라 [-892](https://ssafy.atlassian.net/browse/S15P21A503-892)의 것이고, `nft-*.ts` 는 [-893](https://ssafy.atlassian.net/browse/S15P21A503-893)의 것이다.)

| # | 위치 | 언제 | 사용자가 즉시 아는가 | 붙였나 |
|---|---|---|---|---|
| **A** | `charge-mint.worker.ts` `recordSendFailure` | 체인이 민팅 요청을 **확실히** 거절 | ❌ 백그라운드 | ⭕ |
| **B** | `charge-recovery.service.ts` `confirmFailure` | 영수증이 실패거나 지갑·금액이 어긋남 | ❌ 백그라운드 | ⭕ |
| C | `point-transactions.service.ts` `grantOnPaid` | 선지급 한도 초과 | ⭕ 201 응답 본문 | ❌ |
| D | `point-transactions.service.ts` `createCharge` | PG 가 결제를 거절 | ⭕ 201 응답 본문 | ❌ |

**C·D 를 뺀 것은 사용자 확인을 받은 결정이다** (계획서 §7 결정 1). 근거:

- 티켓 설명이 대상을 *"결제는 끝났는데 민팅이 실패해 포인트가 들어오지 않은 경우"* 로 **명시적으로 좁혔다.** A·B 가 정확히 그것이다.
- C·D 는 사용자가 **그 자리에서 201 응답으로 결과를 받는다.** 알림의 가치는 *"모르고 있던 것을 알려 주는 것"* 인데, 이미 본 실패까지 쌓이면 정작 중요한 A·B 가 알림함에서 묻힌다.
- 특히 D 는 **전이가 아니다** — 줄이 처음부터 `FAILED` 로 태어나고, 돈도 나가지 않아 사용자가 할 일이 없다(다시 결제하면 된다).

> ⚠️ 그래서 완료 기준의 *"충전이 FAILED 로 떨어지면"* 을 **글자 그대로 넷 전부로 읽으면 이 티켓은 그 중 둘만 덮는다.** 의도된 축소이고 근거는 위와 같다. §4 에 다시 적었다.

### 두 지점의 중복 방지 장치가 서로 다르다

이것이 이 티켓에서 가장 중요한 차이다.

| | A · `charge-mint.worker.ts` | B · `charge-recovery.service.ts` |
|---|---|---|
| 상태 전이 | `update({ where: { id } })` — **무조건** | `updateMany({ where: { id, status: PAID } })` — **조건부** |
| 중복을 막는 것 | 후보 질의가 `status: PAID` 만 집는다는 **사실** | `count === 0` 이면 `return` — **DB 가 판정한다** |
| 강도 | 약함 | 강함 |

**A 의 가드가 약한 것은 이 티켓이 만든 문제가 아니다.** 바로 위 `clawbackSoft`(Soft 회수)가 이미 똑같은 가드에 기대고 있다. 알림은 **그 기존 조건을 그대로 물려받았을 뿐 새 위험을 만들지 않았다.** 가드를 `updateMany` 로 바꾸는 것은 잔액 정합성 변경이라 이 티켓 범위 밖이다 → §4 남은 위험.

---

## §2 코드 — 파일별로 무엇을 왜 그렇게 썼는가

### 2-1. `be/src/modules/point-transactions/charge-mint.worker.ts` (지점 A)

민팅 트랜잭션을 서명해 체인에 보내는 워커다. 전송이 **확실히** 실패했을 때(`FAIL_LEDGER_ON` = `REVERTED` · `INSUFFICIENT_GAS_FUNDS`) 충전 줄을 접는다.

```ts
await this.prisma.$transaction(async (tx) => {
  const row = await tx.pointTransaction.update({
    where: { id },
    data: { status: FAILED, failReason: truncate(`${REFUND_REQUIRED} ...`) },
    select: { userId: true },      // ← 이미 userId 를 돌려받고 있었다
  });

  await clawbackSoft(tx, row.userId, id);

  await appendNotification(tx, {   // ← 추가 (S15P21A503-872)
    userId: row.userId,
    type: 'CHARGE_FAILED',
    targetId: id,
  });
});
```

**왜 이 자리인가**

1. **`$transaction` 안이다.** 상태 전이·Soft 회수·알림이 한 덩어리로 커밋된다. 갈라지면 *"`FAILED` 인데 알림이 없는"* 줄이나 그 반대가 생긴다.
2. **`if (!confirmed)` 가드 아래다.** 그 위에서 되돌아가는 *결과 불명* 경로는 상태를 바꾸지 않고 `PAID` 로 남아 **다음 틱이 다시 보낸다.** 늦게 채굴되면 그대로 `COMPLETED` 가 되므로, 거기서 알림을 남기면 **결국 성공할 충전에 실패 알림이 간다.** (정책 §5-1 ③ — *"타임아웃은 실패의 증거가 아니다"*)
3. **조회를 늘리지 않았다.** `userId` 는 바로 위 `update` 가 이미 `select` 로 돌려주고 있다.

`targetId` 에 `point_transactions.id` 를 넣는다. 실패 **사유**는 싣지 않는다 — 그 줄의 `failReason` 에 이미 있고, 읽는 쪽([-876](https://ssafy.atlassian.net/browse/S15P21A503-876))이 `type` 으로 조인할 표를 골라 꺼낸다.

### 2-2. `be/src/modules/point-transactions/charge-recovery.service.ts` (지점 B)

전송은 됐는데 민팅 로그가 안 붙은 **낙오한 줄**을 체인 영수증으로 판별하는 복구 서비스다.

```ts
await this.prisma.$transaction(async (tx) => {
  const { count } = await tx.pointTransaction.updateMany({
    where: { id: row.id, status: PAID },     // ← 조건부 전이
    data: { status: FAILED, failReason: truncate(reason) },
  });
  if (count === 0) return;                   // ← 다른 틱이 먼저 접었다

  await clawbackSoft(tx, row.userId, row.id);

  await appendNotification(tx, {             // ← 추가 (S15P21A503-872)
    userId: row.userId,
    type: 'CHARGE_FAILED',
    targetId: row.id,
  });
});
```

**왜 이 자리인가** — `count === 0` 가드 **안쪽**이다. 이 서비스는 경로 대부분이 상태를 바꾸지 않는 **관찰 전용**이다.

| 경로 | 상태 | 알림 |
|---|---|---|
| 확정 실패 (영수증 status = 0 · 지갑/금액 불일치) | `PAID` → `FAILED` | ⭕ |
| 결과 불명 (영수증 없음) | `PAID` 유지, 사유만 기록 | ❌ |
| 장기 지연 (시도 상한 초과) | `PAID` 유지, `MINT_DELAY_MANUAL_REVIEW:` 표시 | ❌ |
| 인덱서 지연 · 오귀속 (민팅은 **성공**) | `PAID` 유지 | ❌ |

아래 셋은 전부 *"아직 실패가 아니다"* 다. 늦게 채굴되면 그대로 `COMPLETED` 로 간다.

### 2-3. 두 경로를 한 종류로 묶었다

A(체인이 거절)와 B(영수증 판정 실패)는 성격이 다르지만 **`CHARGE_FAILED` 하나로 묶었다** (계획서 §7 결정 2). 사용자 입장에서는 둘 다 *"충전이 안 됐다"* 로 같고, 871이 베팅 거절 두 경로를 `BET_REJECTED` 하나로 묶은 것과 같은 판단이다. 구분이 필요해지면 화면이 `targetId` 로 `point_transactions` 를 조인해 `failReason` 을 읽으면 된다 — **`packages/shared` 를 건드리지 않았다.**

### 2-4. 테스트

**단위 스펙 — 목의 존재 이유는 "안 불렀다" 를 증명하기 위해서다**

두 스펙의 `prisma` 목에 `notification: { create }` 를 세웠다. *"불렀다"* 는 실 DB 로도 보이지만, *"안 불렀다"* 는 목이 아니면 단정할 수 없다. 그리고 이 티켓에서 위험한 쪽은 **과다 적재**다.

| 파일 | 추가한 케이스 |
|---|---|
| `charge-mint.worker.spec.ts` | 확실한 실패에 인자까지 확인 · **결과 불명엔 미호출** · **`UNKNOWN` 에도 미호출** · 정상 전송에 미호출 · 한 틱에 실패·성공이 섞이면 실패한 줄에만 |
| `charge-recovery.service.spec.ts` | 확정 실패에 인자까지 확인 · **`count: 0` 이면 미호출** · 결과 불명에 미호출 · 장기 지연에 미호출 · **민팅 성공 줄에 미호출** |

**통합 스펙 — 실 DB 로 완료 기준 두 문장을 증명한다**

| 파일 | 추가한 케이스 | 무엇을 증명하나 |
|---|---|---|
| `charge-mint.integration-spec.ts` | 확실한 실패에 한 줄 + **다음 틱에도 안 는다** · 결과 불명엔 없음 · 정상 전송엔 없음 | 완료 기준 **전반부** + A 가드 |
| `charge-recovery.integration-spec.ts` | 확정 실패에 한 줄 + **다음 틱에도 안 는다** · 상태 불변 경로엔 없음 | 완료 기준 **전반부** + B 가드 |
| `point-charge.e2e-spec.ts` | `COMPLETED` 확정 뒤 `notification.count() === 0` | 🔴 완료 기준 **후반부** |

통합 스펙에서 **틱을 한 번 더 돌리는 것이 요점이다.** 가드가 실제로 서는지는 두 번째 틱에서만 보인다.

알림 정리 코드는 **넣지 않았다.** `Notification.user` 가 `onDelete: Cascade` 라(870이 e2e 42개 파일을 고려해 관례인 `Restrict` 에서 일부러 벗어났다) 기존 `cleanUp` 의 `user.deleteMany` 가 함께 치운다. 세 스펙 모두 사용자를 매 테스트마다 새로 만들므로 각 테스트가 빈 상태에서 시작한다.

---

## §3 검증 결과 — 실제로 돌린 명령

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter be test -- charge-mint.worker.spec` | ✅ **29 passed** (신규 5 포함) |
| 2 | `pnpm --filter be test -- charge-recovery.service.spec` | ✅ **27 passed** (신규 5 포함) |
| 3 | `pnpm --filter be test:e2e -- charge-mint.integration` | ✅ **20 passed** (신규 3 포함) |
| 4 | `pnpm --filter be test:e2e -- charge-recovery.integration` | ✅ **15 passed** (신규 2 포함) |
| 5 | `pnpm --filter be test:e2e -- point-charge` | ✅ **35 passed** (완료 기준 후반부 단정 추가) |
| 6 | `pnpm depcruise` | ✅ **no dependency violations** (445 modules, 1905 dependencies) |
| 7 | `pnpm lint` | ✅ be · shared · fe 전부 통과 |
| 8 | `pnpm typecheck` | ✅ be · shared · fe · contracts 전부 통과 |

3~5 는 `infra-db-test-1`(5443 포트) 컨테이너가 떠 있는 상태에서 실행했다.

**변경 규모**

```text
 charge-mint.worker.ts                +17   (import 1 · 호출 5 · 주석 11)
 charge-recovery.service.ts           +18   (import 1 · 호출 5 · 주석 12)
 charge-mint.worker.spec.ts           +86
 charge-recovery.service.spec.ts      +92
 charge-mint.integration-spec.ts      +54
 charge-recovery.integration-spec.ts  +54
 point-charge.e2e-spec.ts              +5
 ────────────────────────────────────────
 7 files changed, 326 insertions(+), 0 deletions(-)
```

**삭제가 0 줄이다.** 기존 동작을 하나도 바꾸지 않았다는 뜻이다.

마이그레이션 없음 · `packages/shared` 변경 없음 · 새 의존성 없음.

---

## §4 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준 중 의도적으로 덜 채운 것

> *"충전이 FAILED 로 떨어지면 해당 사용자 앞으로 알림 한 줄이 남고"*

**네 지점 중 둘(A·B)만 덮는다.** C(선지급 한도 초과) · D(PG 결제 거절)는 사용자 확인을 거쳐 뺐다 — §1 참고. 나중에 *"응답을 놓친 사용자도 알아야 한다"* 로 판단이 바뀌면 C 는 붙일 자리가 이미 명확하다(`grantOnPaid` 의 `tx.pointTransaction.update` 뒤, 같은 `$transaction` 안).

> *"`COMPLETED` 로 끝난 건에는 남지 않는다"*

✅ `point-charge.e2e-spec.ts` 에서 실 DB 로 단정했다.

### 4-2. 남은 위험 — `charge-mint.worker.ts` 의 약한 가드 (기존 문제)

`recordSendFailure` 의 상태 전이는 `update({ where: { id } })` 로 **조건부가 아니다.** 중복을 막는 것은 *"후보 질의가 `status: PAID` 만 집는다"* 는 사실뿐이다.

- **한 프로세스 안에서는 안전하다.** `charge-mint.scheduler.ts` 의 `isRunning` 가드가 틱 겹침을 막는다.
- **다중 인스턴스를 띄우면 깨진다.** 두 인스턴스가 같은 `PAID` 줄을 함께 집으면 알림이 둘 남는다.

🔴 **그러나 이것은 알림이 만든 위험이 아니다.** 바로 위 `clawbackSoft` 가 같은 조건에서 **Soft 를 두 번 걷는다** — 잔액이 어긋나는 쪽이 훨씬 무겁다. 알림은 그 기존 조건을 물려받았을 뿐이다.

→ 고치려면 `update` 를 `updateMany({ where: { id, status: PAID } })` + `count` 가드로 바꾸면 된다(복구 서비스가 이미 그 모양이다). **잔액 정합성 변경이라 이 티켓에서 하지 않았다.** 다중 인스턴스 운영을 검토할 때 별도 티켓이 필요하다.

### 4-3. 이 티켓 범위 밖 (다른 티켓)

| 무엇 | 티켓 |
|---|---|
| 알림 읽기 API (목록 · 안 읽음 개수 · 읽음 처리) | [-876](https://ssafy.atlassian.net/browse/S15P21A503-876) |
| 알림 문구 · 아이콘 (알림함 · 토스트) | [-880](https://ssafy.atlassian.net/browse/S15P21A503-880) · [-881](https://ssafy.atlassian.net/browse/S15P21A503-881) |
| 이벤트 취소 알림 | [-874](https://ssafy.atlassian.net/browse/S15P21A503-874) |
| 인출 실패 알림 | [-892](https://ssafy.atlassian.net/browse/S15P21A503-892) |
| NFT 생성 실패 알림 | [-893](https://ssafy.atlassian.net/browse/S15P21A503-893) |

**지금 이 알림들은 적재만 되고 읽히지 않는다.** 화면에 나타나는 것은 -876 과 -880/-881 이 끝난 뒤다.

### 4-4. 발견했지만 건드리지 않은 것

없다. 계획 단계에서 §4-2 를 찾아 계획서에 기록했고, 그 외에 이 범위에서 발견한 dead code 나 불일치는 없다.
