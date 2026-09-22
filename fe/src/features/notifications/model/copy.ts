import type { NotificationType } from '@app/shared'

import { ROUTE_PATHS, eventDetailPath } from '@/app/routePaths'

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
 * ## 🔴 `targetId` 로 갈 수 있는 곳이 하나뿐이다
 *
 * | `type` | `targetId` | 그 id 로 가는 라우트 |
 * |---|---|---|
 * | `EVENT_CANCELLED` | `betting_events.id` | ✅ `eventDetailPath(id)` |
 * | `BET_REJECTED` | `bets.id` | ❌ 베팅 단건 화면이 없다 |
 * | `CHARGE_FAILED`·`WITHDRAWAL_FAILED` | `point_transactions.id` | ❌ 원장은 `/me` 안의 목록이다 |
 * | `NFT_GENERATION_FAILED` | `nft_mints.id` | ❌ `/card` 하나뿐이다 |
 *
 * 그래서 넷은 **종류별 고정 목적지**로 보낸다. 목록까지 데려다주고 그 안에서 찾게 한다.
 * 없는 라우트를 이 티켓에서 새로 만들지 않는다 — 각 화면 담당 티켓의 범위다.
 *
 * ⚠️ 가리키는 행이 지워졌을 수 있다. 표를 가로지르는 FK 가 없어 DB 가 대응을 지켜 주지
 * 못한다. 실제로 영향받는 것은 상세로 가는 `EVENT_CANCELLED` 하나이고, 그 화면이 이미 없는
 * id 를 처리한다.
 */

/** 아이콘 모양. `NotificationPanel` 이 이 값으로 SVG 를 고른다. */
export type NotificationIcon = 'alert' | 'warning' | 'blocked'

type NotificationCopy = {
  /** 목록 한 줄에 쓰는 문장. 말투는 `-습니다` 로 통일한다 (`app/api/client.ts` 의 다수 쪽). */
  message: string
  /** 잉크 면 위 글자·아이콘 색. Tailwind 클래스라 문자열 조합으로 만들지 않는다. */
  toneClass: string
  icon: NotificationIcon
}

const COPY: Record<NotificationType, NotificationCopy> = {
  // 마감이 지났거나 서명이 어긋난 것이다. 시스템 고장이 아니라 "주의".
  BET_REJECTED: {
    message: '베팅이 거절되었습니다',
    toneClass: 'text-pending-on',
    icon: 'alert',
  },
  // 결제는 끝났는데 포인트가 들어오지 않은 건이라 사용자가 가장 먼저 알아야 한다 (-872).
  CHARGE_FAILED: {
    message: '충전에 실패했습니다',
    toneClass: 'text-failed-on',
    icon: 'warning',
  },
  WITHDRAWAL_FAILED: {
    message: '인출에 실패했습니다',
    toneClass: 'text-failed-on',
    icon: 'warning',
  },
  // 디자인시스템이 `pending` 의 의미에 "취소된 이벤트" 를 명시해 뒀다.
  EVENT_CANCELLED: {
    message: '참여한 경기가 취소되었습니다',
    toneClass: 'text-pending-on',
    icon: 'blocked',
  },
  NFT_GENERATION_FAILED: {
    message: '카드 만들기에 실패했습니다',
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
 * `targetId` 를 실제로 쓰는 것은 `EVENT_CANCELLED` 뿐이다 (위 표).
 */
export function notificationTarget(type: NotificationType, targetId: string): string {
  switch (type) {
    case 'EVENT_CANCELLED':
      return eventDetailPath(targetId)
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
