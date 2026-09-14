/**
 * @file transfer
 * @description PointToken Transfer 이벤트 로그를 수신하여 관측된 민팅을 충전 원장 줄에 연결하는 핸들러
 */

import { Logger } from '@nestjs/common';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseTransfer, type TransferArgs } from './args';

const logger = new Logger('TransferHandler');

/** ERC-20 민팅/소각 식별용 제로 어드레스 */
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];

/**
 * Transfer 온체인 이벤트 로그를 분기 처리합니다.
 *
 * - `from === ZERO_ADDRESS`: 포인트 충전 민팅 관측 → 충전 원장 줄에 연결 (확정은 별도 판정이 맡는다)
 * - `to === ZERO_ADDRESS`: 포인트 인출 확정 (소각)
 * - 기타 (마켓 ↔ 사용자 간 토큰 전송): 베팅 예치 및 상금 지급 등 정상 계약 흐름이므로 핸들러에서 별도 처리 없이 건너뜁니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - Transfer 정규화 온체인 이벤트
 */
export async function handleTransfer(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseTransfer(event.args);
  if (!parsed.ok) {
    logger.warn(`args 파싱 실패로 건너뜀 — ${parsed.reason}`);
    return;
  }
  const args = parsed.value;

  if (args.from === ZERO_ADDRESS) {
    await linkMint(tx, event, args);
    return;
  }

  if (args.to === ZERO_ADDRESS) {
    // 🔴 **소각은 여기서 처리하지 않는다** (S15P21A503-199).
    //
    // 같은 트랜잭션이 `PredictionMarket` 의 `Withdrawn(user, amount, nonce)` 도 남기고,
    // 인출 확정은 그쪽이 맡는다. 양쪽에서 처리하면 같은 인출이 두 번 반영된다.
    //
    // 왜 그쪽인가: 이 로그에는 **요청 식별자가 없다.** 같은 금액의 인출이 둘 떠 있으면 어느
    // 원장 줄의 소각인지 구분할 수 없어, 아래 민팅 연결의 FIFO 폴백처럼 금액 추측을 해야
    // 한다. `Withdrawn` 에는 `nonce` 가 실려 있어 줄 하나를 정확히 짚는다.
    //
    // 민팅(`from === ZERO_ADDRESS`)만 이 핸들러가 갖는 이유도 같다 — `PointToken.mint` 는
    // 백엔드가 토큰 컨트랙트를 직접 부르는 경로라 짝이 되는 도메인 이벤트가 아예 없다.
    return;
  }

  // 마켓 ↔ 사용자 간 정상 전송 트래픽은 개별 도메인 핸들러(BetPlaced, Claimed 등)에서
  // 처리되므로 원장을 건드리지 않는다. 다만 **아무 말 없이 지나가지는 않는다** ↓
  await warnIfUnattributable(tx, event, args);
}

/**
 * 마켓으로 귀속되지 않는 전송에 경고를 남긴다 — ADR-0009 가 약속한 **대사 경고**
 * (S15P21A503-460, 감사 HND-10 · TST-05).
 *
 * ## 이 로그는 나올 수 없다. 그래서 나오면 큰일이다
 *
 * `PointToken` 이 `transfer`·`transferFrom` 을 마켓 전용으로 막고(`msg.sender != _market`)
 * `approve` 는 항상 되돌린다 — 주석이 그 의도를 적어 두었다: *"열어 두면 사용자 간 전송의
 * 우회로가 됩니다"*. 그리고 마켓이 토큰을 옮기는 세 곳(`PredictionMarket.sol:763` 예치 ·
 * `:861` 환불 · `:909` 배당)은 전부 한쪽이 마켓이다.
 *
 * 즉 민팅·소각을 뺀 모든 Transfer 는 **한쪽이 반드시 마켓**이다. 아니라면 셋 중 하나다.
 *
 * | 상황 | 왜 |
 * |---|---|
 * | 설정한 마켓 주소가 실제 배포와 다르다 | 배포 스크립트·환경변수 불일치 |
 * | 토큰의 `_market` 이 우리가 아는 주소가 아니다 | `setMarket` 은 한 번만 되고 되돌릴 수 없다 |
 * | 컨트랙트가 전송을 열어 줬다 | 요구사항 변경 |
 *
 * 셋 다 **베팅·배당이 우리가 모르는 곳으로 흐르고 있다**는 뜻이다. 차단은 못 해도
 * *"아무도 모르는 상태"* 만은 없앤다.
 *
 * ## 왜 마켓 주소를 안 보고 사용자를 보나
 *
 * 핸들러 계약이 `(tx, event)` 뿐이고 불변식 3 이 서비스 주입을 금지한다 — 마켓 주소를
 * 가져올 방법이 없다. 대신 **마켓은 `users` 에 등록되지 않는다**는 사실을 쓴다.
 * 양쪽이 모두 사용자면 그 전송에는 마켓이 없다.
 *
 * 🔴 **한쪽만 사용자일 때 경고하면 안 된다.** 예치·배당이 전부 그 모양이라 베팅 한 건마다
 * 경고가 뜨고, 그러면 아무도 로그를 안 보게 되어 457 이 만든 관측 수단까지 함께 죽는다.
 *
 * ⚠️ 사용자 → 미등록 주소(거래소 등)는 한쪽만 매칭돼 잡히지 않는다. 그 경로 역시 위
 * 컨트랙트 제한이 막고 있어 남은 틈으로 두었다.
 */
async function warnIfUnattributable(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
  args: TransferArgs,
): Promise<void> {
  // 🔴 **주소는 이미 소문자다.** 체인은 체크섬 표기로 주지만 `parseTransfer` 가
  // `getAddress(value).toLowerCase()` 로 낮춰서 준다 (`args.ts:58`). `users.walletAddress`
  // 도 소문자다(S15P21A503-445 가 CHECK 로 못 박았다) — 여기서 또 낮추면 **아무 일도 하지
  // 않는 방어**가 되고, 그런 코드는 지워도 테스트가 안 깨져 있으나 마나 해진다.
  // 바로 아래 `linkMint` 도 같은 이유로 `args.to` 를 그대로 조회에 쓴다.
  const matched = await tx.user.findMany({
    where: { walletAddress: { in: [args.from, args.to] } },
    select: { walletAddress: true },
  });

  if (matched.length < 2) return;

  logger.warn(
    `🔴 RECONCILIATION_WARNING 마켓으로 귀속되지 않는 전송 — ` +
      `from=${args.from} to=${args.to} value=${args.value.toString()} ` +
      `tx=${event.txHash}#${event.logIndex}`,
  );
}

/**
 * 관측된 민팅을 짝이 되는 충전 원장 줄에 연결합니다.
 *
 * ## 🔴 여기서 확정하지 않는다 — 잔액도 건드리지 않는다
 *
 * 로그를 봤다는 것과 그 블록이 최종 확정됐다는 것은 다르다. 재조직으로 블록이 사라지면
 * 확정 근거가 없어지는데, 잔액을 이미 올려 두었다면 되돌릴 방법이 없다. 그래서 이 함수는
 * 줄을 `PAID` 로 남긴 채 **온체인 좌표만 채우고**, 확정 판정과 잔액 반영은
 * `MintFinalityService` 가 맡는다. 그 대기 상태가 *"판정을 기다리는 줄"* 의 표현이다.
 *
 * 판정을 이 자리에서 못 하는 이유는 핸들러가 **외부 네트워크 호출이 금지된** 순수 프로젝션
 * 함수이기 때문이다. 그리고 여기서 보류를 고르면 같은 이벤트가 다시 오지 않아 그 충전이
 * 영원히 재검사되지 않는다.
 *
 * ## 멱등성
 *
 * `point_transactions` 의 온체인 좌표(`chainId`, `txHash`, `logIndex`) 유니크 인덱스가
 * 자물쇠다. 좌표가 이미 어느 줄에 박혀 있으면 그 민팅은 연결이 끝난 것이다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - Transfer 정규화 온체인 이벤트
 * @param args - 파싱된 Transfer 인자
 */
async function linkMint(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
  args: TransferArgs,
): Promise<void> {
  const coordinates = {
    chainId: event.chainId,
    txHash: event.txHash,
    logIndex: event.logIndex,
  };

  // 멱등성 검사: 동일 온체인 좌표(chainId, txHash, logIndex)로 이미 연결된 경우 스킵
  const alreadyLinked = await tx.pointTransaction.findUnique({
    where: { chainId_txHash_logIndex: coordinates },
    select: { id: true },
  });
  if (alreadyLinked !== null) return;

  const user = await tx.user.findUnique({
    where: { walletAddress: args.to },
    select: { id: true },
  });
  if (user === null) {
    logger.warn(`민팅 대상 사용자가 없어 건너뜀 — to=${args.to}`);
    return;
  }

  const charge = await findCharge(tx, user.id, event, args);
  if (charge === null) return;

  // 좌표만 채운다. `status` 는 `PAID` 로 남는다 — 확정은 판정을 통과한 뒤다.
  await tx.pointTransaction.update({
    where: { id: charge.id },
    data: { ...coordinates, blockNumber: event.blockNumber },
  });
}

/**
 * 관측된 민팅에 짝이 되는 `PAID` 충전 줄을 찾습니다.
 *
 * ## `txHash` 를 먼저 본다
 *
 * 전송 직후 충전 줄에 `chainId` 와 `txHash` 가 기록되므로, 그 값으로 짚으면 줄 하나가
 * 정확히 특정된다. **금액 FIFO 로는 같은 금액의 충전이 둘 떠 있을 때 어느 줄인지 가릴 수
 * 없다.** 해시로 짚으면 그 모호함이 사라진다.
 *
 * 해시로 찾은 줄의 금액이 로그와 다르면 **연결하지 않는다.** 금액 대조는 민팅이 신청대로
 * 나갔음을 확인하는 유일한 지점이고, 여기서 FIFO 로 물러서면 값이 어긋난 민팅을 엉뚱한 줄에
 * 붙인다. 그 판단은 충전 복구가 원장 상태로 처리한다.
 *
 * ⚠️ **FIFO 폴백을 지우지 않는다.** 해시 기록이 실패한 줄과 이 경로가 생기기 전에 만들어진
 * 줄에는 `txHash` 가 없다.
 *
 * ## 폴백은 `txHash`·`chainId` 로 좁히지 않는다 — 의도적이다
 *
 * *"해시가 없는 줄만"* 으로 좁히는 것이 더 정확해 보이지만, 그러면 **해시가 어긋난 민팅이
 * 영원히 연결되지 않는다.** 첫 전송의 해시 기록이 실패한 뒤 복구가 재전송해 새 해시를 적어
 * 두었고 그 사이 첫 민팅이 채굴된 경우가 그렇다 — 체인에는 토큰이 있는데 원장에는 그것을
 * 받을 줄이 없어, `hardBalance = balanceOf(지갑)`(정책 I7)이 영구히 깨진다.
 *
 * 금액이 같은 줄에 붙는 쪽이 낫다. **온체인 민팅 한 건이 원장 한 줄에 정확히 한 번 반영되는
 * 성질은 유지되고**(좌표 유니크 + 미연결 조건), 어느 줄에 붙었는지만 달라진다. 이중 민팅
 * 자체의 탐지는 충전 복구의 몫이다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param userId - 민팅 대상 사용자 ID
 * @param event - Transfer 정규화 온체인 이벤트
 * @param args - 파싱된 Transfer 인자
 * @returns 짝이 되는 충전 줄, 없으면 null
 */
async function findCharge(
  tx: Prisma.TransactionClient,
  userId: bigint,
  event: NormalizedChainEvent,
  args: TransferArgs,
): Promise<{ id: bigint } | null> {
  // 아직 연결되지 않은 줄만 본다 — `logIndex` 가 이미 박힌 줄은 다른 로그가 가져간 것이다.
  const byTxHash = await tx.pointTransaction.findFirst({
    where: {
      userId,
      direction: CHARGE,
      status: PAID,
      chainId: event.chainId,
      txHash: event.txHash,
      logIndex: null,
    },
    select: { id: true, amount: true },
  });

  if (byTxHash !== null) {
    if (byTxHash.amount !== args.value) {
      logger.warn(
        `민팅 금액이 충전 신청과 달라 연결하지 않음 — ` +
          `pointTransactionId=${byTxHash.id.toString()} ` +
          `charged=${byTxHash.amount.toString()} minted=${args.value.toString()}`,
      );
      return null;
    }
    return { id: byTxHash.id };
  }

  // 🔴 폴백에도 `logIndex: null` 이 필요하다. 확정이 판정 뒤로 밀리면서 연결된 줄도 한동안
  // `PAID` 로 남기 때문이다. 이 조건이 없으면 같은 금액의 두 충전에서 **이미 연결된 줄의
  // 좌표를 뒤 로그가 덮어써**, 앞 민팅이 원장에서 떨어지고 뒤 충전은 영원히 연결되지 않는다.
  const byAmount = await tx.pointTransaction.findFirst({
    where: {
      userId,
      direction: CHARGE,
      status: PAID,
      amount: args.value,
      logIndex: null,
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (byAmount === null) {
    logger.warn(
      `짝이 되는 PAID 충전 줄이 없어 건너뜀 — to=${args.to} value=${args.value.toString()}`,
    );
  }

  return byAmount;
}
