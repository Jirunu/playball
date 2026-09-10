// 응모를 넣을 수 없는 상태를 **원인별 안내**로 옮긴다. 아무것도 import 하지 않는다.
//
// 원인은 넷이고 사용자가 할 행동이 각각 다르다. 하나로 뭉치면 화면이 *"안 됩니다"* 밖에
// 말하지 못한다.

import type { RaffleStage } from '@/features/raffle-events/lib/raffleStage'

/**
 * 안내의 **톤**. 색을 여기서 정하지 않고 뜻만 정한다 — 클래스는 `lib/styles.ts` 가 안다.
 *
 * 🔴 `neutral` 과 `failed` 를 섞지 않는다. 마감·추첨 완료는 **정상 결과**이지 오류가 아니다.
 * 빨강은 시스템 오류 전용이다.
 */
export type BlockTone = 'neutral' | 'pending' | 'failed'

/** 안내가 가리킬 다음 행동. 경로는 화면이 만든다 — 이 파일은 라우터를 모른다. */
export type BlockAction = 'none' | 'detail' | 'result' | 'events'

export type EntryBlock = {
  tone: BlockTone
  message: string
  /** 왜 그런지 한 줄 더. 없으면 `null`. */
  hint: string | null
  action: BlockAction
}

/**
 * 단계 때문에 넣을 수 없는 경우.
 *
 * **`OPEN` 은 여기 오지 않는다** — 넣을 수 있는 상태라 차단이 아니다. 타입으로 막지 않는
 * 이유는 호출부가 서버 409 를 받은 뒤에도 이 함수를 부르기 때문이다(그때 `OPEN` 이면
 * 남은 원인은 멱등키 충돌뿐이고, 그 분기는 호출부가 가른다).
 */
export function describeStageBlock(stage: RaffleStage, opensAtText: string): EntryBlock | null {
  switch (stage) {
    case 'BEFORE_OPEN':
      return {
        tone: 'neutral',
        message: '아직 응모가 시작되지 않았습니다.',
        hint: `${opensAtText}부터 넣을 수 있습니다.`,
        action: 'detail',
      }

    case 'CLOSED':
      return {
        tone: 'neutral',
        message: '응모가 마감되었습니다.',
        hint: '추첨이 끝나면 결과를 확인할 수 있습니다.',
        action: 'detail',
      }

    case 'DRAWN':
      return {
        tone: 'neutral',
        message: '이미 추첨이 끝난 이벤트입니다.',
        hint: null,
        action: 'result',
      }

    case 'OPEN':
      return null
  }
}

/**
 * 멱등키가 다른 요청의 것으로 판정됐을 때 (409).
 *
 * 같은 키로 **다른 수량**을 보내면 서버가 막는다. 화면이 의도 단위로 키를 쥐므로 정상
 * 흐름에서는 나오지 않지만, 창을 여러 개 띄우면 생길 수 있다.
 */
export function describeRequestIdConflict(): EntryBlock {
  return {
    tone: 'failed',
    message: '이 요청은 이미 다른 내용으로 처리되었습니다.',
    hint: '화면을 새로 열고 다시 시도해 주세요.',
    action: 'detail',
  }
}

/**
 * 마일리지가 모자랄 때 (422).
 *
 * 🔴 **충전으로 보내지 않는다.** 충전(`/charge`)은 **포인트** 경로이고, 마일리지는 충전으로
 * 생기지 않는다. 마일리지가 생기는 길은 **예측 이벤트 정산 시 베팅액의 10% 적립** 하나뿐이다
 * (S15P21A503-197 인덱서). 충전 진입점을 두면 눌러 가도 마일리지가 오르지 않아 **사용자를
 * 속이는 안내**가 된다.
 *
 * 적립은 경기가 정산된 뒤에 생긴다 — 지금 참여해도 즉시 오르지 않는다는 것까지 말해야
 * 사용자가 헛되게 기다리지 않는다.
 */
export function describeInsufficientMileage(): EntryBlock {
  return {
    tone: 'pending',
    message: '마일리지가 부족합니다.',
    hint: '마일리지는 예측 이벤트에 참여하면 정산 뒤에 적립됩니다. 충전으로는 늘지 않습니다.',
    action: 'events',
  }
}
