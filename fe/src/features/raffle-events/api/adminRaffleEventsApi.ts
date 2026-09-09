import { apiRequest } from '@/app/api/client'
import {
  parseRafflePrize,
  validateRaffleEventId,
} from '@/features/raffle-events/api/raffleEventsApi'
import type {
  CreateRaffleEventRequest,
  CreateRaffleEventResult,
  RaffleDrawResult,
  RaffleDrawWinner,
  RaffleEventForm,
} from '@/features/raffle-events/model/types'

const ADMIN_RAFFLE_EVENTS = '/api/v1/admin/raffle-events'

/**
 * 관리자 응모 API. 공개 조회(`raffleEventsApi.ts`)와 파일을 나눠 둔다.
 *
 * 같은 도메인이지만 **부르는 사람과 권한이 다르다** — 공개는 비로그인도 200 이고, 여기는
 * `AdminGuard` 를 통과해야 한다(403). `betting-events` 가 같은 이유로
 * `adminBettingEventsApi.ts` / `publicBettingEventsApi.ts` 로 나눠 두었고 그 짝을 따른다.
 *
 * `parseRafflePrize` 와 `validateRaffleEventId` 는 공개 파일 것을 가져다 쓴다. 상품 모양이
 * 양쪽에서 같아서, 두 벌을 두면 한쪽만 고쳐지는 날이 온다.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * date + time 입력값을 **오프셋이 붙은** ISO 문자열로 잇는다.
 *
 * ⚠️ `Date` 를 거쳐 `toISOString()` 하지 않는다. 그러면 UTC 로 바뀌어 브라우저 타임존에
 * 따라 값이 흔들린다 — 관리자가 넣은 시각과 서버가 받는 시각이 달라지는데 **오류가 나지
 * 않는다.** 그리고 오프셋이 아예 없으면 백엔드가 400 으로 막는다.
 *
 * `<input type="time">` 은 `"HH:MM"` 을 주므로 초를 붙인다.
 * (`adminBettingEventsApi.ts` 의 `toOffsetIso` 와 같은 함수다.)
 */
function toOffsetIso(date: string, time: string): string {
  return `${date}T${time}:00+09:00`
}

/**
 * 폼 원본값 → 요청 바디.
 *
 * 세 가지가 여기서 일어난다.
 *
 *   ① 날짜·시각 두 칸이 오프셋 붙은 한 문자열로 합쳐진다
 *   ② `prizeQuantity` 가 문자열에서 `number` 로 바뀐다 (금액과 달리 수량은 number 다)
 *   ③ **비어 있는 선택 필드는 키 자체가 빠진다.** 빈 문자열을 보내면 `@Length(1, ...)` 에
 *      걸려 400 이다 — 안 보내는 것과 빈 값을 보내는 것이 다르다
 */
export function toCreateRaffleEventRequest(form: RaffleEventForm): CreateRaffleEventRequest {
  const description = form.prizeDescription.trim()
  const imageUrl = form.prizeImageUrl.trim()

  return {
    title: form.title.trim(),
    opensAt: toOffsetIso(form.opensAtDate, form.opensAtTime),
    closesAt: toOffsetIso(form.closesAtDate, form.closesAtTime),
    entryPrice: form.entryPrice.trim(),
    prize: {
      name: form.prizeName.trim(),
      quantity: Number(form.prizeQuantity),
      ...(description === '' ? {} : { description }),
      ...(imageUrl === '' ? {} : { imageUrl }),
    },
  }
}

/** 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다. */
export function parseCreateRaffleEventResult(value: unknown): CreateRaffleEventResult {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    // 생성 직후는 항상 OPEN 이다. 다른 값이 오면 계약이 어긋난 것이다.
    value.status !== 'OPEN' ||
    typeof value.opensAt !== 'string' ||
    typeof value.closesAt !== 'string' ||
    typeof value.entryPrice !== 'string' ||
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError('응모 이벤트 등록 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    title: value.title,
    status: 'OPEN',
    opensAt: value.opensAt,
    closesAt: value.closesAt,
    entryPrice: value.entryPrice,
    prize: parseRafflePrize(value.prize),
    createdAt: value.createdAt,
  }
}

/** 관리자 응답의 당첨자. 공개 결과와 달리 `userId` 가 필수다. */
function parseRaffleDrawWinner(value: unknown): RaffleDrawWinner {
  if (
    !isRecord(value) ||
    typeof value.userId !== 'string' ||
    typeof value.nickname !== 'string' ||
    typeof value.rank !== 'number'
  ) {
    throw new TypeError('추첨 당첨자 응답 형식이 올바르지 않습니다.')
  }
  return { userId: value.userId, nickname: value.nickname, rank: value.rank }
}

export function parseRaffleDrawResult(value: unknown): RaffleDrawResult {
  if (!isRecord(value) || !Array.isArray(value.winners)) {
    throw new TypeError('추첨 실행 응답 형식이 올바르지 않습니다.')
  }

  const winners = value.winners.map(parseRaffleDrawWinner)

  if (
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    value.status !== 'DRAWN' ||
    typeof value.opensAt !== 'string' ||
    typeof value.closesAt !== 'string' ||
    typeof value.randomValue !== 'string' ||
    typeof value.formula !== 'string' ||
    typeof value.drawnAt !== 'string' ||
    typeof value.totalParticipants !== 'number' ||
    typeof value.totalEntries !== 'number' ||
    typeof value.totalWinners !== 'number'
  ) {
    throw new TypeError('추첨 실행 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    title: value.title,
    status: 'DRAWN',
    opensAt: value.opensAt,
    closesAt: value.closesAt,
    randomValue: value.randomValue,
    formula: value.formula,
    drawnAt: value.drawnAt,
    prize: parseRafflePrize(value.prize),
    totalParticipants: value.totalParticipants,
    totalEntries: value.totalEntries,
    totalWinners: value.totalWinners,
    winners,
  }
}

/* ── 호출 ── */

/**
 * 이벤트 등록. **`AbortSignal` 을 받지 않는다** — POST 를 끊어도 서버 생성이 취소되지
 * 않아, 실제로 만들어진 이벤트를 관리자에게 못 알려주는 상태가 된다.
 */
export async function createRaffleEvent(
  request: CreateRaffleEventRequest,
): Promise<CreateRaffleEventResult> {
  const response = await apiRequest<unknown>(ADMIN_RAFFLE_EVENTS, {
    method: 'POST',
    body: request,
  })
  return parseCreateRaffleEventResult(response)
}

/**
 * 추첨 실행. 되돌릴 수 없다 — 상태 전이와 당첨자 저장이 한 트랜잭션으로 확정된다.
 *
 * `POST` 인데 **200** 이 온다. 마감 전이면 409 다.
 */
export async function drawRaffleEvent(id: string): Promise<RaffleDrawResult> {
  validateRaffleEventId(id)

  const response = await apiRequest<unknown>(
    `${ADMIN_RAFFLE_EVENTS}/${encodeURIComponent(id)}/draw`,
    { method: 'POST' },
  )
  return parseRaffleDrawResult(response)
}
