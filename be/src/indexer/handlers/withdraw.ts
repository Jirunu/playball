/**
 * @file withdraw
 * @description Withdrawn(포인트 인출 소각) 이벤트 프로젝션 핸들러.
 * 원장 줄을 지급 완료로 넘기고, 접수 때 잡아 둔 Hard 예약을 소비한다.
 */

import { Logger } from '@nestjs/common';
import { POINT_DIRECTIONS, WITHDRAW_STATUSES } from '@app/shared';
import { consumeReservation } from '../../balance/ledger';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseWithdrawn } from './args';

const logger = new Logger('WithdrawHandler');

const WITHDRAW = POINT_DIRECTIONS[1];
const REQUESTED = WITHDRAW_STATUSES[0];
const COMPLETED = WITHDRAW_STATUSES[2];

/**
 * Withdrawn 온체인 로그를 수신하여 포인트 인출 소각을 확정합니다 (S15P21A503-199).
 *
 * ## 🔴 잔액이 실제로 줄어드는 자리다 (S15P21A503-355 에서 바뀌었다)
 *
 * **옛 모델에서는 이 핸들러가 잔액에 손대지 않았다.** 접수가 이미 `pointBalance` 를 깎았기
 * 때문이다. 새 모델은 접수가 **Hard 를 예약만** 하므로, 실제 차감이 이 자리로 옮겨왔다.
 *
 * ```text
 * 옛:  접수에서 잔액 ↓ → burn(온체인) → 확정은 상태만 넘긴다
 * 새:  접수에서 예약 ↑ → burn(온체인) → 확정에서 hard ↓ · hardReserved ↓
 * ```
 *
 * 여기를 빠뜨리면 예약이 영원히 풀리지 않고 잔액도 줄지 않아 **같은 돈을 두 번 쓴다.**
 * 잔액과 잠금이 같은 값만큼 함께 줄므로 **가용 Hard 는 변하지 않는다** — 그래서 재배정을
 * 부르지 않는다.
 *
 * ## 왜 `Transfer(→0x0)` 가 아니라 이 로그인가
 *
 * `withdrawFor` 한 번이 로그를 둘 남긴다 — `PointToken` 의 `Transfer(user → 0x0)` 와 이것.
 * **`Transfer` 에는 요청 식별자가 없다.** 같은 금액의 인출이 둘 떠 있으면 어느 원장 줄의
 * 소각인지 구분할 수 없어, 민팅 확정이 쓰는 금액 FIFO 매칭을 따라 해야 한다. 이 로그에는
 * `nonce` 가 실려 있어 줄 하나를 정확히 짚는다.
 *
 * 그래서 `transfer.ts` 의 소각 분기는 **비워 둔다** — 양쪽에서 처리하면 이중 반영이다.
 *
 * ## 멱등성 — 이 핸들러의 핵심
 *
 * 같은 로그가 두 번 들어올 수 있다. 인덱서 재시작과 `replay` 는 **설계된 동작**이다.
 * "읽고 → 판단하고 → 쓰기" 로 나누면 그 사이에 두 번째 처리가 끼어든다. 그래서 판단과 쓰기를
 * `updateMany` 한 문장으로 합치고, 바뀐 행 수로 최초 처리 여부를 가른다 —
 * `status = REQUESTED` 조건이 자물쇠다(수령 핸들러의 `claimedAt IS NULL` 과 같은 역할).
 *
 * 좌표 유니크(`chainId·txHash·logIndex`)를 자물쇠로 쓸 수도 있었지만, 그러면 조회가 한 번 더
 * 늘고 `REQUESTED` 가 아닌 줄(이미 `FAILED` 로 확정한 줄)까지 덮을 수 있다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - Withdrawn 정규화 온체인 이벤트
 */
export async function handleWithdrawn(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseWithdrawn(event.args);
  if (!parsed.ok) {
    logger.warn(`Withdrawn 파싱 실패: ${parsed.reason}`);
    return;
  }
  const args = parsed.value;

  const user = await tx.user.findUnique({
    where: { walletAddress: args.user },
    select: { id: true },
  });

  // 원장 순서 지연 방어. 다른 핸들러와 같은 규약으로, 던지지 않고 건너뛴다 — 여기서 예외가
  // 나가면 인덱서가 멈춰 뒤따르는 정상 로그까지 처리되지 않는다.
  if (user === null) {
    logger.warn(`Withdrawn 대상 사용자가 없어 건너뜀 — user=${args.user}`);
    return;
  }

  // 판단과 쓰기를 한 문장으로. 이미 확정된 줄은 조건에서 빠져 0건이 된다.
  //
  // `amount` 를 조건에 넣지 않는다. 짝은 논스 하나로 정해지고, 금액까지 걸면 값이 어긋났을 때
  // **조용히 0건이 되어** 아래 불일치 경고가 영영 찍히지 않는다.
  const marked = await tx.pointTransaction.updateMany({
    where: {
      userId: user.id,
      direction: WITHDRAW,
      nonce: args.nonce,
      status: REQUESTED,
    },
    data: {
      // 소각 확정과 동시에 지급 완료로 넘긴다. 모킹 지급에는 기다릴 외부 시스템이 없어
      // `BURNED` 로 머무는 시간이 0초다 — 실제 지급(PG 송금)이 붙으면 여기서 `BURNED` 로
      // 멈추고 지급 확인 단계가 `COMPLETED` 를 쓴다.
      status: COMPLETED,
      chainId: event.chainId,
      // API 가 전송 직후에도 이 칸을 채우지만, **실제로 성사된 트랜잭션**은 로그가 실려 온
      // 이것이다. 그래서 여기서 다시 쓴다.
      txHash: event.txHash,
      logIndex: event.logIndex,
      blockNumber: event.blockNumber,
    },
  });

  if (marked.count === 0) {
    // 이미 반영했거나(재시작·리플레이), 접수 기록이 없는 소각이다. 후자는 우리 API 를 거치지
    // 않고 릴레이어 키로 직접 부른 경우뿐이라 정상 운영에서는 나오지 않는다.
    logger.warn(
      `Withdrawn 반영할 인출 줄이 없음 (이미 확정했거나 접수 기록이 없다): ` +
        `user=${args.user} nonce=${args.nonce}`,
    );
    return;
  }

  // 방금 확정한 줄. 예약 소비와 금액 대조가 같은 행을 보므로 한 번만 읽는다.
  const row = await tx.pointTransaction.findFirst({
    where: { userId: user.id, direction: WITHDRAW, nonce: args.nonce },
    select: { id: true, amount: true },
  });

  if (row !== null) {
    // 접수 때 잠근 Hard 를 소비한다 — `hardBalance` 와 `hardReserved` 가 함께 준다.
    // 예약이 이미 0 이면 아무 일도 일어나지 않는다(멱등).
    await consumeReservation(tx, 'WITHDRAW', row.id);
    warnOnAmountMismatch(user.id, row, args.amount);
  }

  logger.log(
    `Withdrawn 인출 확정: user=${args.user} nonce=${args.nonce} ` +
      `amount=${args.amount.toString()} txHash=${event.txHash}`,
  );
}

/**
 * 접수 금액과 소각 금액이 어긋나면 경고를 남깁니다. 값을 고치지는 않습니다.
 *
 * 둘은 항상 같아야 한다 — 금액이 서명 대상이라 릴레이어가 바꿀 수 없고, 바꾸면 컨트랙트의
 * 서명 검증이 먼저 되돌린다. **어긋났다면 그 전제가 깨졌다는 신호**라 남긴다.
 *
 * 여기서 처리를 멈추지 않는다. 이미 체인에서 소각이 끝났으므로, 원장 줄을 `REQUESTED` 로
 * 되돌리면 사실과 더 멀어진다.
 *
 * @param userId - 인출한 사용자 ID
 * @param row - 확정한 인출 원장 줄 (접수 금액)
 * @param burned - 체인이 실제로 태운 금액
 */
function warnOnAmountMismatch(
  userId: bigint,
  row: { id: bigint; amount: bigint },
  burned: bigint,
): void {
  if (row.amount !== burned) {
    logger.error(
      `Withdrawn 금액 불일치 — 접수 ${row.amount.toString()} / 체인 ${burned.toString()} ` +
        `(pointTransactionId=${row.id.toString()} userId=${userId.toString()}). ` +
        `예약은 접수 금액으로 잡혀 있었다`,
    );
  }
}
