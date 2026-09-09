import { ApiError } from '@/app/api/client'
import { readMileageBalance, spendMileage } from '@/features/auth'
import type { RaffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapterPort'
import {
  parseRaffleEntryReceipt,
  parseRaffleEvent,
  parseRaffleEventsPage,
  parseRaffleResult,
  validateRaffleEventId,
} from '@/features/raffle-events/api/raffleEventsApi'
import type {
  CreateRaffleEntryRequest,
  ListRafflesQuery,
  RaffleEntryReceipt,
  RaffleEvent,
  RaffleEventsPage,
  RaffleResult,
} from '@/features/raffle-events/model/types'

/**
 * 응모 목업.
 *
 * **실제 응답을 그대로 흉내 내는 것이 이 파일의 목적이다.** 연동하는 날 화면을 고치지
 * 않으려면 목업이 낸 것과 서버가 내는 것이 같아야 한다. 그래서 세 가지를 맞춰 두었다.
 *
 *   ① **오류 코드·문구·HTTP 상태**를 백엔드 문자열 그대로 쓴다
 *      (`raffle-entries.service.ts` · `raffle-events.service.ts`)
 *   ② **검사 순서**도 백엔드와 같다. 특히 투입은 `404 → 기간 → 멱등키 → 잔액` 순이다.
 *      잔액을 먼저 보면, 앞선 투입으로 잔액이 바닥난 사용자가 재시도했을 때 **이미 성공한
 *      요청인데 422 가 뜬다.** 백엔드가 이 순서를 주석으로 못 박아 뒀다
 *   ③ **`status` 를 저장하지 않고 판정한다** — `deriveStatus` 와 같은 규칙
 *
 * **같은 매퍼를 거친다** (코드 규칙 3). 목업이 파서를 우회하면 연동 시점에 검증되지 않은
 * 모양으로 붙는다. 그래서 아래 함수들은 도메인 객체가 아니라 **응답 모양의 평범한 객체**를
 * 만들어 `parse*` 에 넣는다.
 *
 * 잔액은 여기 두지 않는다 — `features/auth` 의 목업 원장이 정본이다 (`-384`).
 */

const LATENCY_MS = 200

/** 백엔드 문구를 그대로 옮긴다. 화면 문구가 연동 전후로 달라지지 않게. */
const MESSAGES = {
  NOT_FOUND: '이벤트를 찾을 수 없습니다.',
  NOT_DRAWN: '아직 추첨이 진행되지 않은 이벤트입니다.',
  ALREADY_DRAWN: '이미 추첨이 끝난 이벤트입니다.',
  NOT_OPENED: '아직 응모가 시작되지 않았습니다.',
  CLOSED: '응모가 마감된 이벤트입니다.',
  REQUEST_ID_REUSED: '이미 사용된 요청 식별자입니다.',
  INSUFFICIENT: '마일리지가 부족합니다.',
  UNAUTHORIZED: '로그인이 필요합니다.',
} as const

/**
 * 목업 이벤트 한 줄.
 *
 * 시각을 **지금 기준 상대 분**으로 들고 있다가 호출 시점에 ISO 로 바꾼다. 고정 문자열로
 * 두면 며칠 뒤 전부 과거로 굳어 "진행 중" 픽스처가 사라진다(`mockWithdrawalAdapter` 와
 * 같은 이유).
 *
 * `stored` 에 `CLOSED` 가 없는 것은 오타가 아니다 — 백엔드도 `OPEN` 과 `DRAWN` 만
 * 저장하고 `CLOSED` 는 조회할 때 만든다.
 */
type MockRow = {
  id: string
  title: string
  stored: 'OPEN' | 'DRAWN'
  /** 음수면 과거. */
  opensAtMin: number
  closesAtMin: number
  createdAtMin: number
  entryPrice: string
  prize: {
    id: string
    rank: number
    name: string
    quantity: number
    description: string | null
    imageUrl: string | null
  }
  /** 다른 사람들이 넣은 엔트리 합. 내 몫은 `myEntries` 에 따로 센다. */
  othersEntries: number
  /** 내가 넣은 엔트리 합. 투입할 때마다 늘어난다. */
  myEntries: number
  /** `stored === 'DRAWN'` 인 줄만 갖는다. */
  draw?: {
    drawnAtMin: number
    randomValue: string
    formula: string
    winners: { rank: number; nickname: string }[]
    /** 내가 당첨됐는가. 목업은 로그인 사용자가 하나라 줄에 직접 적는다. */
    iWon: boolean
  }
}

const FORMULA =
  '가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)'

/**
 * 픽스처 4종. **네 상태를 전부 둔다** — 하나라도 빠지면 그 배지·문구는 연동 전까지 한 번도
 * 눈에 띄지 않는다.
 *
 * | # | 무엇 | 응답 `status` |
 * |---|---|---|
 * | 12 | 진행 중 | `OPEN` |
 * | 11 | **시작 전** — `opensAt` 이 미래인데도 `OPEN` 이다 | `OPEN` |
 * | 10 | 마감·추첨 전 | `CLOSED` (판정값) |
 * | 9 | 추첨 완료 | `DRAWN` |
 *
 * ⚠️ 11번이 이 도메인에서 제일 헷갈리는 자리다. **"시작 전" 이라는 상태값이 없어서**
 * 아직 열리지 않은 이벤트도 `OPEN` 으로 온다. 화면은 `opensAt` 을 직접 봐야 하고, 투입을
 * 시도하면 409 가 돌아온다. 그 경로를 목업으로 확인할 수 있게 픽스처를 뒀다.
 */
function seedRows(): MockRow[] {
  const DAY = 60 * 24

  return [
    {
      id: '12',
      title: '9월 KBO 구단 굿즈 세트 응모',
      stored: 'OPEN',
      opensAtMin: -3 * DAY,
      closesAtMin: 4 * DAY,
      createdAtMin: -3 * DAY - 60,
      entryPrice: '100',
      prize: {
        id: '4',
        rank: 1,
        name: 'KBO 구단 굿즈 세트',
        quantity: 3,
        description: '구단 모자와 유니폼이 들어 있습니다.',
        imageUrl: null,
      },
      othersEntries: 27,
      myEntries: 0,
    },
    {
      id: '11',
      title: '10월 잠실 직관 티켓 응모',
      stored: 'OPEN',
      // 아직 열리지 않았다. 그래도 status 는 OPEN 으로 나간다.
      opensAtMin: 2 * DAY,
      closesAtMin: 9 * DAY,
      createdAtMin: -1 * DAY,
      entryPrice: '250',
      prize: {
        id: '5',
        rank: 1,
        name: '잠실 야구장 직관 티켓 2매',
        quantity: 1,
        description: null,
        imageUrl: null,
      },
      othersEntries: 0,
      myEntries: 0,
    },
    {
      id: '10',
      title: '8월 사인볼 응모',
      stored: 'OPEN',
      opensAtMin: -20 * DAY,
      // 마감은 지났는데 아직 추첨을 돌리지 않았다.
      closesAtMin: -2 * DAY,
      createdAtMin: -21 * DAY,
      entryPrice: '150',
      prize: {
        id: '6',
        rank: 1,
        name: '선수 친필 사인볼',
        quantity: 2,
        description: '경기 사용구에 사인을 받았습니다.',
        imageUrl: null,
      },
      othersEntries: 41,
      myEntries: 4,
    },
    {
      id: '9',
      title: '8월 잠실 시즌권 응모',
      stored: 'DRAWN',
      opensAtMin: -40 * DAY,
      closesAtMin: -30 * DAY,
      createdAtMin: -41 * DAY,
      entryPrice: '500',
      prize: {
        id: '7',
        rank: 1,
        name: '잠실 야구장 시즌권',
        quantity: 2,
        description: '2027 시즌 홈경기 전 경기 입장권입니다.',
        imageUrl: null,
      },
      othersEntries: 40,
      myEntries: 5,
      draw: {
        drawnAtMin: -29 * DAY,
        randomValue: `0x${'a1'.repeat(32)}`,
        formula: FORMULA,
        winners: [
          { rank: 1, nickname: '잠실홈런왕' },
          { rank: 1, nickname: '오늘도직관' },
        ],
        // 낙첨으로 둔다. 당첨 화면은 프로필을 바꿔 가며 볼 것이 아니라
        // `-380` 이 확인할 자리다. 여기서는 "참여했지만 안 됐다" 경로를 열어 둔다.
        iWon: false,
      },
    },
  ]
}

const rows: MockRow[] = seedRows()

/**
 * 멱등키 → 앞서 만든 접수증(응답 모양).
 *
 * 새로고침하면 사라진다. 실서버는 DB UNIQUE 제약이 이 일을 하고 영구적이다 — 목업으로는
 * "같은 화면에서 두 번 눌렀을 때" 까지만 재현된다.
 */
const receiptsByRequestId = new Map<string, unknown>()

let nextEntryId = 31

function isoFromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString()
}

/** 백엔드 `deriveStatus` 와 같은 규칙. 저장값이 `OPEN` 인데 마감이 지났으면 `CLOSED`. */
function deriveStatus(row: MockRow): 'OPEN' | 'CLOSED' | 'DRAWN' {
  if (row.stored === 'OPEN' && row.closesAtMin <= 0) return 'CLOSED'
  return row.stored
}

/** 로그인 여부. 목업 원장이 잔액을 주면 로그인 상태다. */
function currentMileageBalance(): string | null {
  return readMileageBalance()
}

/** 파서에 넣을 **응답 모양** 객체. 도메인 객체를 직접 만들지 않는다. */
function toEventResponse(row: MockRow, loggedIn: boolean): unknown {
  return {
    id: row.id,
    title: row.title,
    status: deriveStatus(row),
    opensAt: isoFromNow(row.opensAtMin),
    closesAt: isoFromNow(row.closesAtMin),
    entryPrice: row.entryPrice,
    prize: row.prize,
    totalEntries: row.othersEntries + row.myEntries,
    // 비로그인은 0 이 아니라 null 이다. 뭉개면 화면이 "0개 넣었다" 고 말한다.
    myEntries: loggedIn ? row.myEntries : null,
    createdAt: isoFromNow(row.createdAtMin),
  }
}

function findRow(id: string): MockRow {
  const row = rows.find((candidate) => candidate.id === id)
  if (row === undefined) throw new ApiError('NOT_FOUND', 404, MESSAGES.NOT_FOUND)
  return row
}

/** 백엔드 `assertOpen` 과 같은 순서·같은 문구. */
function assertOpen(row: MockRow): void {
  if (row.stored === 'DRAWN') throw new ApiError('CONFLICT', 409, MESSAGES.ALREADY_DRAWN)
  if (row.opensAtMin > 0) throw new ApiError('CONFLICT', 409, MESSAGES.NOT_OPENED)
  if (row.closesAtMin <= 0) throw new ApiError('CONFLICT', 409, MESSAGES.CLOSED)
}

function delay(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
}

export class MockRaffleEventsAdapter implements RaffleEventsAdapter {
  async getAll(query: ListRafflesQuery): Promise<RaffleEventsPage> {
    await delay()

    const balance = currentMileageBalance()
    const loggedIn = balance !== null

    // 필터도 파생 상태로 판정한다. 저장값으로 걸러면 마감된 이벤트가 CLOSED 필터에
    // 안 잡히면서 응답에는 CLOSED 로 나오는 모순이 생긴다.
    const matched = rows.filter(
      (row) => query.status === undefined || deriveStatus(row) === query.status,
    )
    const start = (query.page - 1) * query.size

    return parseRaffleEventsPage({
      items: matched.slice(start, start + query.size).map((row) => toEventResponse(row, loggedIn)),
      page: query.page,
      size: query.size,
      totalElements: matched.length,
      // 0건이면 0 이다. 1 로 두면 "1쪽 중 1쪽" 이라면서 목록은 비어 있게 된다.
      totalPages: Math.ceil(matched.length / query.size),
      myMileageBalance: balance,
    })
  }

  async getOne(id: string): Promise<RaffleEvent> {
    validateRaffleEventId(id)
    await delay()

    const row = findRow(id)
    return parseRaffleEvent(toEventResponse(row, currentMileageBalance() !== null))
  }

  async getResult(id: string): Promise<RaffleResult> {
    validateRaffleEventId(id)
    await delay()

    const row = findRow(id)
    if (row.stored !== 'DRAWN' || row.draw === undefined) {
      throw new ApiError('CONFLICT', 409, MESSAGES.NOT_DRAWN)
    }

    const draw = row.draw
    const loggedIn = currentMileageBalance() !== null

    return parseRaffleResult({
      id: row.id,
      title: row.title,
      status: 'DRAWN',
      opensAt: isoFromNow(row.opensAtMin),
      closesAt: isoFromNow(row.closesAtMin),
      drawnAt: isoFromNow(draw.drawnAtMin),
      randomValue: draw.randomValue,
      formula: draw.formula,
      prize: row.prize,
      totalEntries: row.othersEntries + row.myEntries,
      totalWinners: draw.winners.length,
      winners: draw.winners,
      // 비로그인은 객체 자체가 없다.
      myResult: loggedIn
        ? {
            isEntered: row.myEntries > 0,
            myEntries: row.myEntries,
            isWinner: draw.iWon,
            // 당첨자에게만 상품이 보인다. 낙첨·미참여는 null.
            prize: draw.iWon ? { rank: row.prize.rank, name: row.prize.name } : null,
          }
        : null,
    })
  }

  /**
   * 투입.
   *
   * 검사 순서를 백엔드와 맞춘다 — `404 → 기간 → 멱등키 → 잔액`. 멱등키를 잔액보다 **먼저**
   * 보는 것이 핵심이다(백엔드 주석의 근거를 그대로 따른다).
   */
  async createEntry(request: CreateRaffleEntryRequest): Promise<RaffleEntryReceipt> {
    validateRaffleEventId(request.raffleEventId)
    await delay()

    const row = findRow(request.raffleEventId)
    assertOpen(row)

    const replayed = receiptsByRequestId.get(request.requestId)
    if (replayed !== undefined) {
      // 같은 키로 다른 내용이 오면 재시도가 아니다. 앞선 결과를 돌려주면 안 된다.
      const previous = parseRaffleEntryReceipt(replayed)
      if (
        previous.raffleEventId !== request.raffleEventId ||
        previous.quantity !== request.quantity
      ) {
        throw new ApiError('CONFLICT', 409, MESSAGES.REQUEST_ID_REUSED)
      }
      return previous
    }

    // 실서버는 토큰이 없으면 컨트롤러 단계에서 막는다. 목업에는 그 관문이 없어 여기서 본다.
    if (currentMileageBalance() === null) {
      throw new ApiError('UNAUTHORIZED', 401, MESSAGES.UNAUTHORIZED)
    }

    const cost = BigInt(row.entryPrice) * BigInt(request.quantity)
    if (!spendMileage(cost)) {
      throw new ApiError('UNPROCESSABLE_ENTITY', 422, MESSAGES.INSUFFICIENT)
    }

    row.myEntries += request.quantity
    nextEntryId += 1

    const response = {
      id: String(nextEntryId),
      raffleEventId: row.id,
      quantity: request.quantity,
      spentMileage: cost.toString(),
      // 차감 직후 잔액. 투입은 즉시 확정이라 이 값이 곧 최신 잔액이다.
      myMileageBalance: readMileageBalance() ?? '0',
      myEntries: row.myEntries,
      createdAt: new Date().toISOString(),
    }

    receiptsByRequestId.set(request.requestId, response)
    return parseRaffleEntryReceipt(response)
  }
}
