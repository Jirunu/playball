import { ApiError } from '@/app/api/client'
import type { AdminRaffleEventsAdapter } from '@/features/raffle-events/adapters/adminRaffleEventsAdapterPort'
import {
  addMockRaffleEvent,
  markMockRaffleDrawn,
} from '@/features/raffle-events/adapters/mockRaffleEventsAdapter'
import {
  parseCreateRaffleEventResult,
  parseRaffleDrawResult,
} from '@/features/raffle-events/api/adminRaffleEventsApi'
import { validateRaffleEventId } from '@/features/raffle-events/api/raffleEventsApi'
import type {
  CreateRaffleEventRequest,
  CreateRaffleEventResult,
  RaffleDrawResult,
} from '@/features/raffle-events/model/types'

/**
 * 관리자 응모 목업.
 *
 * **공개 목업과 저장소를 공유한다.** 등록하면 `addMockRaffleEvent` 가 공개 목록이 읽는 그
 * 배열에 줄을 넣고, 추첨하면 `markMockRaffleDrawn` 이 그 줄을 `DRAWN` 으로 바꾼다. 그래서
 * 목업만으로 **등록 → 목록 반영 → 마감 → 추첨 → 결과 조회**가 끝까지 이어진다.
 *
 * 자기 배열을 따로 들면 등록해도 목록에 안 나타나고, 그게 목업 탓인지 버그인지 구분할 수
 * 없어진다 (`-384` 가 포인트 잔액에서 겪은 일이다).
 *
 * 검증은 **백엔드와 같은 조건·같은 문구**로 한다 (`create-raffle-event.request.dto.ts` 와
 * `raffle-events.service.ts` 의 `assertConsistent`). 목업이 통과시킨 요청이 실서버에서
 * 400 이 되면 등록 화면(`-381`)이 연동하는 날 처음 그 오류를 보게 된다.
 *
 * ⚠️ **403 은 재현하지 않는다.** 목업 인증에 관리자/일반 구분이 없다. 만들려면 가짜 권한
 * 플래그를 새로 세워야 하는데 그건 이 티켓 범위가 아니다. 화면은
 * `ApiError.code === 'FORBIDDEN'` 으로 받으면 되고, 실제 확인은 연동 때 한다.
 */

const LATENCY_MS = 200

/** 백엔드 문구를 그대로 옮긴다. 화면 문구가 연동 전후로 달라지지 않게. */
const VALIDATION_MESSAGE = '입력값이 올바르지 않습니다.'

type Detail = { field: string; reasons: string[] }

function delay(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
}

/**
 * 등록 요청 검증. 백엔드 DTO 와 서비스가 보는 것을 같은 순서로 본다.
 *
 * `details` 를 실어 던지는 것까지 맞춘다 — 화면이 필드별 인라인 오류를 그릴 수 있어야
 * 하고, 그 경로가 목업에서 한 번도 안 돌면 연동할 때 처음 확인하게 된다.
 */
function assertValidCreateRequest(request: CreateRaffleEventRequest): void {
  const details: Detail[] = []

  if (request.title.length < 1 || request.title.length > 200) {
    details.push({ field: 'title', reasons: ['title must be 1 to 200 characters'] })
  }

  // 양의 정수 문자열만. 앞자리 0 도 막는다 (DTO 정규식과 같다).
  if (!/^[1-9][0-9]*$/.test(request.entryPrice)) {
    details.push({ field: 'entryPrice', reasons: ['entryPrice must be a positive integer string'] })
  }

  if (request.prize.name.length < 1 || request.prize.name.length > 200) {
    details.push({ field: 'prize.name', reasons: ['name must be 1 to 200 characters'] })
  }

  if (!Number.isInteger(request.prize.quantity) || request.prize.quantity < 1) {
    details.push({ field: 'prize.quantity', reasons: ['quantity must be an integer >= 1'] })
  }

  const opensAt = Date.parse(request.opensAt)
  const closesAt = Date.parse(request.closesAt)

  // 오프셋이 없으면 백엔드가 정규식으로 막는다. 목업도 같은 자리에서 막는다 —
  // Date.parse 는 오프셋 없는 문자열도 조용히 받아 주기 때문에 따로 본다.
  const OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/
  if (Number.isNaN(opensAt) || !OFFSET_SUFFIX.test(request.opensAt)) {
    details.push({
      field: 'opensAt',
      reasons: ['opensAt must end with a UTC offset (Z or ±HH:MM)'],
    })
  }
  if (Number.isNaN(closesAt) || !OFFSET_SUFFIX.test(request.closesAt)) {
    details.push({
      field: 'closesAt',
      reasons: ['closesAt must end with a UTC offset (Z or ±HH:MM)'],
    })
  }

  // 시각 정합성은 형식이 성립한 뒤에만 본다 (백엔드도 DTO 통과 후 서비스가 본다).
  if (details.length === 0) {
    if (closesAt <= Date.now()) {
      details.push({ field: 'closesAt', reasons: ['closesAt must be in the future'] })
    }
    if (opensAt >= closesAt) {
      details.push({ field: 'opensAt', reasons: ['opensAt must be earlier than closesAt'] })
    }
  }

  if (details.length > 0) {
    throw new ApiError('VALIDATION_FAILED', 400, VALIDATION_MESSAGE, { details })
  }
}

export class MockAdminRaffleEventsAdapter implements AdminRaffleEventsAdapter {
  async createEvent(request: CreateRaffleEventRequest): Promise<CreateRaffleEventResult> {
    await delay()

    assertValidCreateRequest(request)

    // 같은 매퍼를 거친다 (코드 규칙 3). 저장소는 응답 모양을 돌려주고 파서가 검증한다.
    return parseCreateRaffleEventResult(addMockRaffleEvent(request))
  }

  async drawEvent(id: string): Promise<RaffleDrawResult> {
    validateRaffleEventId(id)
    await delay()

    // 404 · 409 는 저장소가 던진다 — 판정 근거가 거기 있어서 밖으로 빼면 조건이 두 벌 된다.
    return parseRaffleDrawResult(markMockRaffleDrawn(id))
  }
}
