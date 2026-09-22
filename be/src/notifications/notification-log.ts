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
 * ## 🔴 중복 방지 — 가드가 먼저, DB 제약이 마지막 (S15P21A503-902)
 *
 * 호출 지점은 **실제 상태 전이 가드 안쪽**에서 부른다. 인덱서(`-871`·`-874`)뿐 아니라
 * 인출(`-892`)·NFT 생성(`-893`)도 같다.
 *
 * ```ts
 * // handlers/bet.ts — 이미 처리된 로그는 여기서 끝난다
 * if (bet.status === REJECTED) return;
 * // ...전이...
 * await appendNotification(tx, { ... });   // ← 가드 안쪽
 * ```
 *
 * 이 저장소의 인덱서 핸들러는 전부 그 방식으로 멱등성을 얻는다(`handler.type.ts` 불변식 2).
 * 그 가드가 불필요한 INSERT 자체를 줄인다 — **그래서 가드를 지우지 않는다.**
 *
 * 다만 가드가 전부 애플리케이션 계층에 있어서, 조건부가 아닌 가드(읽고-나서-쓰기)는 동시
 * 실행에서 새고 새 적재 지점이 가드를 빠뜨려도 아무도 알려 주지 않는다. 그래서 스키마에
 * `@@unique([userId, type, targetId, dedupeKey])` 를 **마지막 방어선**으로 뒀다.
 *
 * ## 🔴 그래서 `create` 가 아니라 `createMany({ skipDuplicates })` 다
 *
 * 평범한 `INSERT` 로 중복이 들어오면 P2002 가 나고, PostgreSQL 은 에러가 난 **트랜잭션
 * 전체를 abort** 시킨다. 이 함수는 호출자의 트랜잭션 안에서 도므로 알림만 막히는 게 아니라
 * **그것을 감싼 상태 전이까지 통째로 롤백된다** — 베팅이 `REJECTED` 로 못 가고 잔액 해제도
 * 되돌아간다. 제약을 거는 것보다 훨씬 나쁜 상태다.
 *
 * `createMany` 는 `ON CONFLICT DO NOTHING` 을 내보내 **에러 없이 0건**으로 끝난다. 그래서
 * 제약과 이 호출 형태는 **반드시 같이 간다.** 한 건짜리 `data` 배열이 어색해 보여도
 * `create` 로 되돌리면 안 된다 — `notification-log.integration-spec.ts` 가 그것을 잡는다.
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
  /**
   * 같은 `(userId, type, targetId)` 가 **정상적으로** 두 번 생기는 경우를 가르는 값
   * (S15P21A503-902). 생략하면 `''` — 3튜플이 곧 자연키라는 뜻이다.
   *
   * 🔴 **`BET_REJECTED` 만 채운다. 그 시도의 `bets.nonce` 다.** 거절된 베팅은 같은 경기에
   * 다시 걸 때 `bets.service.ts` 의 `insertOrRecycleBet` 이 **같은 행을 제자리에서 재활용**
   * 하므로(S15P21A503-315) `bets.id` 가 그대로다. 채우지 않으면 재거절 알림이 중복으로
   * 몰려 **조용히 사라지고**, 사용자는 새로 건 베팅이 말없이 없어진 것을 본다.
   * 재활용은 `nonce` 를 반드시 새 값으로 덮으므로(같은 논스를 두 번 서명할 수 없다) 그 값이
   * *"몇 번째 시도인가"* 를 가리킨다.
   *
   * 나머지 넷은 대상 행이 종결 상태로 한 번만 가거나(`CHARGE_FAILED`·`WITHDRAWAL_FAILED`·
   * `EVENT_CANCELLED`) 재시도가 새 행을 만들어(`NFT_GENERATION_FAILED`) 3튜플로 충분하다.
   */
  dedupeKey?: string;
}

/**
 * 알림 한 줄을 남긴다. `readAt` 은 비어 있다(= 안 읽음).
 *
 * **같은 키가 이미 있으면 아무 일도 하지 않는다** — 에러가 아니라 0건이다. 위 *"그래서
 * `create` 가 아니라 `createMany({ skipDuplicates })` 다"* 참고.
 *
 * @param tx 호출자의 트랜잭션 클라이언트. 트랜잭션 밖이면 `PrismaService` 를 그대로 넘긴다
 *           — `PrismaClient` 가 이 타입에 구조적으로 대입된다.
 */
export async function appendNotification(
  tx: Prisma.TransactionClient,
  input: NotificationInput,
): Promise<void> {
  await tx.notification.createMany({
    data: [
      {
        userId: input.userId,
        type: input.type,
        targetId: input.targetId,
        dedupeKey: input.dedupeKey ?? '',
      },
    ],
    skipDuplicates: true,
  });
}
