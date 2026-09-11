// 응모를 넣을 수 없는 상태를 **원인별 안내**로 옮긴다.
//
// 원인은 다섯이고 사용자가 할 행동이 각각 다르다. 하나로 뭉치면 화면이 *"안 됩니다"* 밖에
// 말하지 못한다.

import type { RaffleStage } from '@/features/raffle-events/lib/raffleStage'
import { RAFFLE_ENTRY_CONFLICT_CODES } from '@/features/raffle-events/model/types'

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
 * 이유는 제출 **전** 화면이 단계를 보고 미리 막을 때도 이 함수를 쓰기 때문이다.
 *
 * 서버 409 를 받은 뒤의 분기는 `describeEntryConflict` 가 맡는다 — 단계가 아니라
 * `error.code` 로 가른다 (S15P21A503-516).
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
 * 같은 요청이 **동시에 두 번** 도착했을 때 (409 `RAFFLE_ENTRY_IN_PROGRESS`).
 *
 * 앞선 요청이 처리 중이라는 뜻이고, 트랜잭션이 되감기므로 **차감은 남지 않는다.** 잠시 뒤
 * 같은 멱등키로 다시 보내면 앞선 엔트리가 그대로 성공으로 돌아온다.
 *
 * 🔴 **`action` 이 `'none'` 인 것이 핵심이다.** 상세로 보내면 화면이 다시 열리며 **새
 * 멱등키가 발급된다.** 멱등키는 중복 투입을 막는 장치인데 새로 받으면 그 보호가 풀려,
 * 안내가 사용자를 중복 투입 쪽으로 미는 셈이 된다. 같은 화면에 머물러 같은 키로 다시
 * 보내야 한다 (S15P21A503-516).
 *
 * `tone` 이 `failed` 가 아닌 이유도 같다 — 기다리면 풀리는 상태이지 시스템 오류가 아니다.
 */
export function describeEntryInProgress(): EntryBlock {
  return {
    tone: 'pending',
    message: '이미 처리 중인 요청입니다.',
    hint: '잠시 뒤 같은 화면에서 다시 시도해 주세요.',
    action: 'none',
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

/**
 * 투입 409 의 `error.code` 를 안내로 옮긴다 (S15P21A503-516).
 *
 * ## 왜 코드로 가르는가
 *
 * 예전에는 백엔드가 다섯 원인에 `CONFLICT` 하나를 줬다. 그래서 화면이 **이벤트를 다시 읽어
 * 단계로 원인을 추정**했는데(소거법), 단계가 `OPEN` 으로 남는 원인이 **둘**이라 한쪽이
 * 틀린 안내를 받았다 — 동시 전송인데 *"다른 내용으로 처리됐다 / 화면을 새로 열라"* 고
 * 말했다. S15P21A503-514 가 코드를 갈라서 재조회 없이 정확히 가른다.
 *
 * `opensAtText` 는 화면이 들고 있는 값으로 충분하다. **응모 이벤트는 수정 API 가 없어**
 * 등록 후 `opensAt` 이 바뀌지 않는다.
 *
 * **모르는 코드에 던지지 않는다.** 백엔드가 원인을 더 갈라도 화면은 일반 안내로 떨어진다 —
 * 사고가 아니라 열화다 (`api_convention` §9-1 이 정한 방향).
 */
export function describeEntryConflict(code: string, opensAtText: string): EntryBlock {
  switch (code) {
    case RAFFLE_ENTRY_CONFLICT_CODES.NOT_OPENED:
      return describeStageBlock('BEFORE_OPEN', opensAtText) ?? describeUnknownConflict()

    case RAFFLE_ENTRY_CONFLICT_CODES.CLOSED:
      return describeStageBlock('CLOSED', opensAtText) ?? describeUnknownConflict()

    case RAFFLE_ENTRY_CONFLICT_CODES.ALREADY_DRAWN:
      return describeStageBlock('DRAWN', opensAtText) ?? describeUnknownConflict()

    case RAFFLE_ENTRY_CONFLICT_CODES.REQUEST_ID_REUSED:
      return describeRequestIdConflict()

    case RAFFLE_ENTRY_CONFLICT_CODES.ENTRY_IN_PROGRESS:
      return describeEntryInProgress()

    default:
      return describeUnknownConflict()
  }
}

/**
 * 원인을 모를 때. **지어내지 않고 모른다는 사실을 말한다.**
 *
 * 상세로 보내는 이유는 거기서 최신 상태를 다시 읽기 때문이다 — 이 자리에서 재조회하지
 * 않는 대신 사용자가 갈 곳을 준다.
 */
function describeUnknownConflict(): EntryBlock {
  return {
    tone: 'failed',
    message: '지금은 응모할 수 없습니다.',
    hint: '이벤트 상태를 다시 확인해 주세요.',
    action: 'detail',
  }
}
