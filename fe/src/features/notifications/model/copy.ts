import type { NotificationType } from '@app/shared'

import { ROUTE_PATHS } from '@/app/routePaths'

/**
 * 알림 종류별 **문구 · 색 · 목적지** (S15P21A503-880).
 *
 * ## 왜 이 파일이 있나
 *
 * 서버가 내려주는 알림 한 줄에는 **문장이 없다.** `type` 과 `targetId` 뿐이다 — `-870` 이
 * 표를 만들며 정한 것이다. 문장을 저장하면 표현을 고칠 때 이미 쌓인 행이 옛 문구로 남는다.
 * 그래서 **문구를 만드는 것은 화면 몫**이고, 그 정본이 여기다.
 *
 * 🔴 **`-881`(새 알림 토스트)이 이 파일을 그대로 쓴다.** 토스트가 자기 문구를 따로 만들면
 * 같은 알림이 토스트와 알림함에서 다르게 읽힌다. 문구를 고칠 일이 생기면 여기 한 곳이다.
 *
 * ## 색 배정 — 다섯 개를 전부 빨강으로 칠하지 않는다
 *
 * 디자인시스템 §2 의 의미 배정을 따른다.
 *
 * | 토큰 | 쓰는 의미 |
 * |---|---|
 * | `failed` | **시스템 오류만** — 트랜잭션 실패 · 전송 오류 |
 * | `pending` | 온체인 확정 대기 · **주의** · **취소된 이벤트** |
 *
 * 충전·인출·카드 생성 실패는 시스템 오류가 맞다. 반면 **베팅 거절과 이벤트 취소는 시스템
 * 오류가 아니다** — 마감이 지났거나 운영이 취소한 것이라 `pending`("주의", 그리고 명시적으로
 * *"취소된 이벤트"*) 자리다. 다섯을 전부 빨강으로 두면 그 구분이 사라지고, *"시스템이 고장
 * 났다"* 와 *"내 베팅이 안 들어갔다"* 가 같은 세기로 읽힌다.
 *
 * ⚠️ **`-on` 접미 토큰이다.** 알림 패널이 잉크 면(`navy-d1`) 위라 기본형은 대비 1.7~2.3 으로
 * 전부 미달한다 (design-system §2).
 *
 * ## 🔴 `targetId` 로 단건 화면에 갈 수 없다 — 다섯 종류 전부
 *
 * | `type` | `targetId` | 그 id 로 가는 라우트 |
 * |---|---|---|
 * | `BET_REJECTED` | `bets.id` | ❌ 베팅 단건 화면이 없다 |
 * | `CHARGE_FAILED`·`WITHDRAWAL_FAILED` | `point_transactions.id` | ❌ 원장은 `/account` 안의 목록 |
 * | `EVENT_CANCELLED` | `betting_events.id` | 상세는 있지만 **환불 수령 버튼이 없다** |
 * | `NFT_GENERATION_FAILED` | `nft_mints.id` | ❌ `/card` 하나뿐 |
 *
 * 그래서 **종류별 고정 목적지**로 보낸다. 목록까지 데려다주고 그 안에서 찾게 한다. 없는
 * 라우트를 이 티켓에서 새로 만들지 않는다 — 각 화면 담당 티켓의 범위다.
 *
 * 🔴 **그래서 `targetTitle` 이 필요하다.** 목록으로만 보내면 *"어느 베팅 얘기냐"* 가 알림
 * 줄에서 사라진다. 서버가 그 칸을 주기 전까지 화면은 종류별 고정 문장만 말한다
 * (`model/types.ts` 의 `targetTitle` 주석).
 */

/** 아이콘 모양. `NotificationPanel` 이 이 값으로 SVG 를 고른다. */
export type NotificationIcon = 'alert' | 'warning' | 'blocked'

type NotificationCopy = {
  /**
   * 목록 한 줄에 쓰는 문장.
   *
   * 🔴 **말투는 `-어요` 다** (S15P21A503-881 에서 `-습니다` 에서 바꿨다). 처음에는
   * `app/api/client.ts` 의 오류 사전을 따라 `-습니다` 로 썼는데, **그건 오류 문구의 말투이지
   * 서비스의 말투가 아니었다.** 랜딩·내 베팅·수령 화면에서 `-습니다.` 로 끝나는 문장은
   * **하나도 없고** 전부 `-어요` 다 (*"믿을 수 있어요"* · *"포인트를 걸어요"*).
   *
   * 알림은 사용자에게 말을 거는 자리라 서비스 말투를 따른다.
   */
  message: string
  /** 잉크 면 위 글자·아이콘 색. Tailwind 클래스라 문자열 조합으로 만들지 않는다. */
  toneClass: string
  icon: NotificationIcon
}

const COPY: Record<NotificationType, NotificationCopy> = {
  /*
    🔴 **"환불" 이라고도, "접수되지 않았다" 고도 쓰지 않는다** (S15P21A503-881).

    ① *"환불을 수령하세요"* — 틀렸다. 베팅 접수는 포인트를 **차감하지 않고 예약(잠금)** 한다.
    체인에 못 들어가면 잠금만 풀린다. BE `balance/ledger.ts` 의 `releaseReservation` 이 못
    박아 두었다: *"나간 적 없는 돈을 돌려줄 수는 없다. 그래서 이 자리에 '환불' 이라는 말이
    없다."* 수령 화면에 가 봐야 `수령할 금액 없음` 만 본다.

    ② *"접수되지 않았습니다"* — 도 틀렸다. **접수는 됐다.** 베팅 줄이 `QUEUED` 로 DB 에
    남고 사용자는 완료 화면까지 본다. 뒤집히는 것은 그 다음 단계다.

    그래서 **일어난 일**(체인 반영 실패)과 **내 돈은 어떻게 됐나**(돌아왔다)를 함께 말한다.

    ⚠️ **"포인트는 돌아왔어요" 는 회계가 아니라 화면 기준이다.** 원장에서는 잠금이 풀린
    것뿐이지만, 사용자가 보는 `pointBalance` 는 **가용 베팅액**이라 예약되는 순간 실제로
    줄었다가 풀리면 돌아온다. 사용자에게는 돌아온 것이 맞다.

    🔴 **`SOFT_CLAWBACK` 에는 이 문장이 정확하지 않다.** 그 사유는 체인이 아니라 **충전이
    나중에 실패해서** 참가가 회수된 것이다(`@app/shared` 의 `SERVER_REJECT_REASONS`). 알림
    응답에 사유가 실리지 않아 한 문장이 모든 사유를 덮어야 하고, 사유별 구분은 내 베팅 카드가
    맡는다(`rejectReason` → `REJECT_REASON_MESSAGES`). 문구를 고를 때 알고 고른 것이다.

    시스템 고장이 아니라 "주의" 라 `pending` 이다.
  */
  BET_REJECTED: {
    message: '블록체인 반영에 실패했어요. 포인트는 돌아왔어요.',
    toneClass: 'text-pending-on',
    icon: 'alert',
  },
  // 결제는 끝났는데 포인트가 들어오지 않은 건이라 사용자가 가장 먼저 알아야 한다 (-872).
  CHARGE_FAILED: {
    message: '충전에 실패했어요.',
    toneClass: 'text-failed-on',
    icon: 'warning',
  },
  WITHDRAWAL_FAILED: {
    message: '인출에 실패했어요.',
    toneClass: 'text-failed-on',
    icon: 'warning',
  },
  /*
    🔴 **여기만 "환불 수령" 을 말한다** — 베팅 거절과 정반대다.

    취소는 **체인에 들어간 돈이 되돌아오는** 진짜 환불이고, 사용자가 직접 받아야 한다
    (`settlementType: 'CANCELLED_REFUND'`). 거절은 애초에 나간 적이 없어 받을 것이 없다.
    두 알림이 같은 말을 하면 한쪽은 반드시 거짓말이 된다.

    **가야 할 곳을 문장에 적어 둔다** — 목적지가 목록이라 도착해서도 무엇을 눌러야 하는지
    말해 주는 편이 낫다. 따옴표로 묶은 `내 베팅` 은 헤더 메뉴에 그대로 있는 이름이다.

    디자인시스템이 `pending` 의 의미에 "취소된 이벤트" 를 명시해 뒀다.
  */
  EVENT_CANCELLED: {
    message: "경기가 취소되었어요. '내 베팅'에서 환불 수령해주세요.",
    toneClass: 'text-pending-on',
    icon: 'blocked',
  },
  NFT_GENERATION_FAILED: {
    message: '카드 만들기에 실패했어요.',
    toneClass: 'text-failed-on',
    icon: 'warning',
  },
}

export function notificationCopy(type: NotificationType): NotificationCopy {
  return COPY[type]
}

/**
 * 알림을 누르면 갈 곳.
 *
 * 🔴 **`targetId` 를 쓰지 않는다.** 다섯 종류 전부 단건 화면이 없거나(위 표) 있어도 거기서
 * 할 일을 못 한다. 그래서 인자가 `type` 하나다 — 언젠가 단건 라우트가 생기면 그때 `targetId`
 * 를 다시 받는다.
 */
export function notificationTarget(type: NotificationType): string {
  switch (type) {
    /*
      🔴 **경기 상세로 보내지 않는다** (S15P21A503-881).

      취소된 이벤트는 베팅액이 **수수료 없이 전액 환불**되고, 그 환불은 사용자가 직접
      수령해야 한다. 그런데 `/events/{id}`(경기 상세)에는 **수령 버튼이 없다.** 그 버튼은
      내 베팅의 카드에 있다(`MyBetsPage` → `claimPath(eventId)`, 취소 건이면 문구가
      `배당` 대신 `환불` 로 바뀐다).

      경기 상세로 보내면 *"취소됐다"* 는 알고 **받을 방법은 못 찾는** 화면에 도착한다.

      ⚠️ 수령 화면(`claimPath`)으로 **직행하지도 않는다.** 취소된 경기가 여럿이면 알림마다
      다른 화면으로 흩어져 *"내가 받을 게 다 받아졌나"* 를 한자리에서 볼 수 없다. 내 베팅에서
      목록으로 보고 거기서 하나씩 들어가는 편이 낫다 (2026-09-22 결정).
    */
    case 'EVENT_CANCELLED':
      return ROUTE_PATHS.myBets
    case 'BET_REJECTED':
      return ROUTE_PATHS.myBets
    case 'CHARGE_FAILED':
    case 'WITHDRAWAL_FAILED':
      // 충전·인출 원장은 내 정보 화면의 "내역" 이다 (`features/point-charge` 의 WalletHistory).
      return ROUTE_PATHS.me
    case 'NFT_GENERATION_FAILED':
      return ROUTE_PATHS.card
  }
}
