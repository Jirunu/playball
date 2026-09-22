/**
 * @file 알림 적재 (Notification Log)
 * @description `notifications` 표에 줄을 남기는 **유일한** 함수 (S15P21A503-870).
 *
 * ## 이 모듈은 leaf 다
 *
 * 알림을 남겨야 하는 지점이 세 층에 흩어져 있다.
 *
 * | 층 | 지점 | 티켓 |
 * |---|---|---|
 * | `relayer/` | 마감 경과로 베팅을 거절할 때 | S15P21A503-871 |
 * | `indexer/` | `BetRejected` · `EventCancelled` 로그를 받을 때 | -871 · -874 |
 * | `modules/point-transactions/` | 충전 민팅·인출이 실패할 때 | -872 · -892 |
 * | `modules/nft/` | NFT 이미지 생성이 실패할 때 | -893 |
 *
 * 🔴 **그래서 `src/modules/` 안에 둘 수 없다.** `.dependency-cruiser.cjs` 의
 * `no-cross-module-import` 가 모듈 간 import 를 error 로 막으므로, 이 함수가
 * `modules/notifications/` 에 있으면 `charge-mint.worker.ts`(= `modules/point-transactions`)가
 * 그것을 부르는 순간 CI 가 깨진다. `src/balance/ledger.ts` 가 같은 처지이고 같은 해법을
 * 썼다 — 위치를 `notifications-must-stay-leaf` 규칙이 지킨다.
 *
 * Nest provider 가 아닌 **평범한 함수**인 이유도 같다. 인덱서 핸들러는 DI 컨테이너 밖에서
 * 트랜잭션 클라이언트만 들고 도는 순수 함수다(`handlers/handler.type.ts` 불변식 3).
 *
 * ## 호출자의 트랜잭션 안에서 실행된다
 *
 * 자기 트랜잭션을 열지 않는다. *"베팅을 REJECTED 로 바꾸는 것"* 과 *"알림을 남기는 것"* 이
 * 한 덩어리로 성공하거나 한 덩어리로 실패해야 하기 때문이다 — 따로 돌면 상태는 바뀌었는데
 * 알림만 없는 줄, 또는 그 반대가 생긴다.
 *
 * ## 🔴 중복 방지는 이 함수가 하지 않는다
 *
 * 부르면 부르는 만큼 줄이 늘어난다. 후속 적재 티켓은 **호출 지점의 실제 상태 전이 가드**로
 * 중복을 막아야 한다. 인덱서(`-871`·`-874`)뿐 아니라 인출(`-892`)·NFT 생성(`-893`)도 같다.
 *
 * ```ts
 * // handlers/bet.ts — 이미 처리된 로그는 여기서 끝난다
 * if (bet.status === REJECTED) return;
 * // ...전이...
 * await appendNotification(tx, { ... });   // ← 가드 안쪽
 * ```
 *
 * 이 저장소의 인덱서 핸들러는 전부 그 방식으로 멱등성을 얻는다(`handler.type.ts` 불변식 2).
 * ⚠️ **가드 밖에서 부르면 재처리 때 줄이 늘어나고, 그것을 막는 장치는 DB 에 없다.**
 */

import type { NotificationType } from '@app/shared';
import type { Prisma } from '../generated/prisma/client';

/** 알림 한 줄에 필요한 전부. 문구는 담지 않는다 — 화면이 `type` 으로 만든다. */
export interface NotificationInput {
  /** 알림을 받을 사용자 */
  userId: bigint;
  type: NotificationType;
  /**
   * 알림이 가리키는 대상의 id.
   *
   * 🔴 **어느 표의 id 인지는 `type` 이 결정한다** — `BET_REJECTED` 면 `bets.id`,
   * `CHARGE_FAILED`·`WITHDRAWAL_FAILED` 면 `point_transactions.id`, `EVENT_CANCELLED` 면
   * `betting_events.id`, `NFT_GENERATION_FAILED` 면 `nft_mints.id`.
   * 대상 표가 갈려 FK 를 걸 수 없으므로 **DB 는 이 짝을 지켜 주지 못한다.**
   */
  targetId: bigint;
}

/**
 * 알림 한 줄을 남긴다. `readAt` 은 비어 있다(= 안 읽음).
 *
 * @param tx 호출자의 트랜잭션 클라이언트. 트랜잭션 밖이면 `PrismaService` 를 그대로 넘긴다
 *           — `PrismaClient` 가 이 타입에 구조적으로 대입된다.
 */
export async function appendNotification(
  tx: Prisma.TransactionClient,
  input: NotificationInput,
): Promise<void> {
  await tx.notification.create({
    data: {
      userId: input.userId,
      type: input.type,
      targetId: input.targetId,
    },
  });
}
