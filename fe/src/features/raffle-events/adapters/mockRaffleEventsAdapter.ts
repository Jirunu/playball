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
import { RAFFLE_ENTRY_CONFLICT_CODES } from '@/features/raffle-events/model/types'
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
  // 관리자 추첨(-374). `raffle-draw.service.ts:278` 문구다.
  NOT_CLOSED: '아직 응모가 마감되지 않았습니다.',
} as const

/**
 * 목업 이벤트 한 줄. **이 배열이 목업 세계의 유일한 저장소다.**
 *
 * 관리자 목업(`mockAdminRaffleEventsAdapter`)도 같은 배열을 고친다 (S15P21A503-374).
 * 등록·추첨이 자기 배열을 따로 들면 "등록했는데 목록에 없다" 가 되고, 그게 목업 탓인지
 * 버그인지 구분할 수 없어진다 (`-384` 가 포인트 잔액에서 겪은 일이다).
 *
 * 시각은 **절대 ISO 문자열**이다. 씨앗은 "지금 기준 상대 분" 으로 적고 `seedRows()` 가
 * 한 번만 절대값으로 바꾼다 — 고정 문자열로 적으면 며칠 뒤 전부 과거로 굳어 "진행 중"
 * 픽스처가 사라지고, 매 호출 상대 계산을 하면 관리자가 방금 입력한 시각과 목록에 보이는
 * 시각이 어긋난다.
 *
 * `stored` 에 `CLOSED` 가 없는 것은 오타가 아니다 — 백엔드도 `OPEN` 과 `DRAWN` 만
 * 저장하고 `CLOSED` 는 조회할 때 만든다.
 */
type MockRow = {
  id: string
  title: string
  stored: 'OPEN' | 'DRAWN'
  opensAt: string
  closesAt: string
  createdAt: string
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
  /** 고유 참여자 수. 추첨 응답의 `totalParticipants` 가 이 값이다. */
  participants: number
  /** `stored === 'DRAWN'` 인 줄만 갖는다. */
  draw?: {
    drawnAt: string
    randomValue: string
    formula: string
    winners: { userId: string; nickname: string; rank: number }[]
    /** 내가 당첨됐는가. 목업은 로그인 사용자가 하나라 줄에 직접 적는다. */
    iWon: boolean
  }
}

const FORMULA =
  '가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)'

/**
 * 픽스처 8종. **모든 상태를 둔다** — 하나라도 빠지면 그 배지·문구는 연동 전까지 한 번도
 * 눈에 띄지 않는다.
 *
 * | # | 무엇 | 응답 `status` |
 * |---|---|---|
 * | 12 | 진행 중 | `OPEN` |
 * | 11 | **시작 전** — `opensAt` 이 미래인데도 `OPEN` 이다 | `OPEN` |
 * | 10 | 마감·추첨 전 | `CLOSED` (판정값) |
 * | 9 | 추첨 완료 — **낙첨**(참여했고 안 됐다) | `DRAWN` |
 * | 8 | 추첨 완료 — **당첨** (S15P21A503-380) | `DRAWN` |
 * | 7 | 추첨 완료 — **미참여**(로그인했지만 안 넣었다, S15P21A503-380) | `DRAWN` |
 * | 6 | 추첨 완료 — **정원 미달**(당첨 3명인데 1명만 뽑힘, S15P21A503-727) | `DRAWN` |
 * | 5 | 추첨 완료 — **당첨자 0명**(아무도 안 넣었다, S15P21A503-727) | `DRAWN` |
 *
 * 결과 화면의 개인 영역은 네 갈래다 — 당첨 · 낙첨 · 미참여 · **비로그인**. 앞 셋은 이벤트로
 * 나누고, 비로그인은 로그아웃해서 본다(`myResult` 가 통째로 `null` 이 된다).
 *
 * ⚠️ 11번이 이 도메인에서 제일 헷갈리는 자리다. **"시작 전" 이라는 상태값이 없어서**
 * 아직 열리지 않은 이벤트도 `OPEN` 으로 온다. 화면은 `opensAt` 을 직접 봐야 하고, 투입을
 * 시도하면 409 가 돌아온다. 그 경로를 목업으로 확인할 수 있게 픽스처를 뒀다.
 */
function seedRows(): MockRow[] {
  const DAY = 60 * 24
  /** 씨앗을 적을 때만 쓴다. 여기서 한 번 절대값으로 굳는다. */
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()

  return [
    {
      id: '12',
      title: '9월 가을야구 기념 응모',
      stored: 'OPEN',
      opensAt: at(-3 * DAY),
      closesAt: at(4 * DAY),
      createdAt: at(-3 * DAY - 60),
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
      participants: 9,
    },
    {
      id: '11',
      title: '10월 야구장 나들이 응모',
      stored: 'OPEN',
      // 아직 열리지 않았다. 그래도 status 는 OPEN 으로 나간다.
      opensAt: at(2 * DAY),
      closesAt: at(9 * DAY),
      createdAt: at(-1 * DAY),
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
      participants: 0,
    },
    {
      id: '10',
      title: '8월 팬 감사 응모',
      stored: 'OPEN',
      opensAt: at(-20 * DAY),
      // 마감은 지났는데 아직 추첨을 돌리지 않았다. 관리자 추첨(-374)이 노리는 줄이다.
      closesAt: at(-2 * DAY),
      createdAt: at(-21 * DAY),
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
      participants: 12,
    },
    {
      id: '9',
      /*
        🔴 **이 줄만 제목과 상품이 거의 같다. 일부러 남긴다** (S15P21A503-692).

        다른 씨앗은 제목이 상품명을 되풀이하지 않게 고쳤지만, **백엔드 시드가 실제로 이
        형식을 쓴다** (`be/prisma/seed.ts` 의 `8월 잠실 시즌권 응모`). 전부 고치면 목업이
        실제 응답보다 깨끗해져서, 제목과 상품이 겹치는 카드가 어떻게 보이는지 연동 전까지
        한 번도 눈에 띄지 않는다. 제목은 관리자 자유 입력이라 FE 가 막을 수도 없다.
      */
      title: '8월 잠실 시즌권 응모',
      stored: 'DRAWN',
      opensAt: at(-40 * DAY),
      closesAt: at(-30 * DAY),
      createdAt: at(-41 * DAY),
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
      participants: 14,
      draw: {
        drawnAt: at(-29 * DAY),
        randomValue: `0x${'a1'.repeat(32)}`,
        formula: FORMULA,
        winners: [
          { userId: '3', nickname: '잠실홈런왕', rank: 1 },
          { userId: '7', nickname: '오늘도직관', rank: 1 },
        ],
        // 참여했지만 안 됐다 — **낙첨**.
        iWon: false,
      },
    },
    {
      /*
        **당첨** (S15P21A503-380). 결과 화면의 개인 영역은 네 갈래인데(당첨·낙첨·미참여·
        비로그인) 9번 하나로는 낙첨과 비로그인만 볼 수 있었다. 프로필을 바꿔 가며 확인할
        것이 아니라 이벤트를 나눠 둔다 — 번호 하나가 확인할 경우 하나다.
      */
      id: '8',
      title: '7월 올스타 위크 응모',
      stored: 'DRAWN',
      opensAt: at(-70 * DAY),
      closesAt: at(-60 * DAY),
      createdAt: at(-71 * DAY),
      entryPrice: '300',
      prize: {
        id: '8',
        rank: 1,
        name: '올스타전 프리미엄석 2매',
        quantity: 2,
        description: '경기 전 선수 사인회 입장이 포함됩니다.',
        imageUrl: null,
      },
      othersEntries: 22,
      myEntries: 3,
      participants: 8,
      draw: {
        drawnAt: at(-59 * DAY),
        randomValue: `0x${'b2'.repeat(32)}`,
        formula: FORMULA,
        /*
          🔴 **둘째 줄이 나다** (S15P21A503-727). 전에는 `iWon: true` 인데 명단에 내 닉네임이
          없어서, 목업이 "당신은 당첨됐다" 고 말하면서 당첨자 명단에서는 나를 빼고 있었다.
          결과 화면이 명단에서 내 줄을 찾아 표시하므로 그 모순이 화면에 드러난다.

          닉네임으로 맞춘다 — 공개 응답에는 `userId` 가 없다(서버가 지운다). 닉네임은
          DB 에서 UNIQUE 라 한 사람만 맞는다.
        */
        winners: [
          { userId: '1', nickname: '야구보는날', rank: 1 },
          { userId: '2', nickname: '왕밤빵', rank: 1 },
        ],
        iWon: true,
      },
    },
    {
      /*
        **미참여** (S15P21A503-380). 로그인했지만 이 이벤트에 넣지 않았다.
        `myResult` 는 있고 `isEntered` 가 `false` 다 — 비로그인(`myResult === null`)과
        다른 화면이어야 한다.
      */
      id: '7',
      title: '7월 여름 팬 이벤트 응모',
      stored: 'DRAWN',
      opensAt: at(-80 * DAY),
      closesAt: at(-72 * DAY),
      createdAt: at(-81 * DAY),
      entryPrice: '200',
      prize: {
        id: '9',
        rank: 1,
        name: '구단 유니폼',
        quantity: 1,
        description: null,
        imageUrl: null,
      },
      othersEntries: 18,
      myEntries: 0,
      participants: 6,
      draw: {
        drawnAt: at(-71 * DAY),
        randomValue: `0x${'c3'.repeat(32)}`,
        formula: FORMULA,
        winners: [{ userId: '9', nickname: '한여름의홈런', rank: 1 }],
        // 넣지 않았으니 당첨될 수 없다.
        iWon: false,
      },
    },
    {
      /*
        **정원 미달** (S15P21A503-727). 당첨 인원은 3명인데 참여자가 모자라 1명만 뽑혔다
        — `totalWinners(1) < prize.quantity(3)`.

        🔴 이 경우가 목업에 없어서 결과 화면의 정원 표기는 연동 전까지 한 번도 뜨지 않았다.
        추첨은 1인 1당첨이라 고유 참여자가 당첨 인원보다 적으면 실제로 일어난다.
      */
      id: '6',
      title: '6월 비 오는 날 응모',
      stored: 'DRAWN',
      opensAt: at(-100 * DAY),
      closesAt: at(-92 * DAY),
      createdAt: at(-101 * DAY),
      entryPrice: '400',
      prize: {
        id: '10',
        rank: 1,
        name: '구단 응원 타월',
        quantity: 3,
        description: null,
        imageUrl: null,
      },
      othersEntries: 3,
      myEntries: 2,
      participants: 1,
      draw: {
        drawnAt: at(-91 * DAY),
        randomValue: `0x${'d4'.repeat(32)}`,
        formula: FORMULA,
        winners: [{ userId: '4', nickname: '우천취소싫어', rank: 1 }],
        iWon: false,
      },
    },
    {
      /*
        **당첨자 0명** (S15P21A503-727). 아무도 넣지 않은 채 추첨이 돌았다.
        `winners` 가 빈 배열이라 화면은 `당첨자가 없어요.` 로 떨어진다.

        엔트리도 참여자도 0 이어야 앞뒤가 맞는다 — 참여자가 있는데 당첨자가 0 인 상태는
        추첨 규칙상 나올 수 없다.
      */
      id: '5',
      title: '5월 어린이날 응모',
      stored: 'DRAWN',
      opensAt: at(-130 * DAY),
      closesAt: at(-122 * DAY),
      createdAt: at(-131 * DAY),
      entryPrice: '600',
      prize: {
        id: '11',
        rank: 1,
        name: '시구 체험권',
        quantity: 1,
        description: null,
        imageUrl: null,
      },
      othersEntries: 0,
      myEntries: 0,
      participants: 0,
      draw: {
        drawnAt: at(-121 * DAY),
        randomValue: `0x${'e5'.repeat(32)}`,
        formula: FORMULA,
        winners: [],
        iWon: false,
      },
    },
  ]
}

const rows: MockRow[] = seedRows()

/**
 * 내가 넣은 응모 **한 번**의 기록 (S15P21A503-857).
 *
 * 🔴 **이벤트 줄(`MockRow.myEntries`)과 따로 두지만 같은 세계다.** `myEntries` 는 합계라
 * "언제 몇 장씩 나눠 넣었는지" 를 복원할 수 없는데, 내 응모 내역 화면은 그 줄 하나하나를
 * 보여준다. 그렇다고 목업을 두 벌 세우면 **"방금 응모했는데 내역에 없다"** 가 되고 그게
 * 목업 탓인지 버그인지 구분할 수 없어진다 (`-384` 가 포인트 잔액에서 겪은 일이다).
 * 그래서 **투입이 이 배열에도 한 줄을 붙인다** (`createEntry` 아래).
 *
 * 제목·단가·당락은 여기 없다 — 읽을 때 이벤트 줄에서 가져온다. 복제해 두면 관리자가 추첨을
 * 돌린 뒤 한쪽만 바뀐다.
 */
type MockMyEntry = {
  id: string
  raffleEventId: string
  quantity: number
  createdAt: string
}

/**
 * 씨앗. `myEntries > 0` 인 이벤트마다 **한 줄씩** 만든다.
 *
 * 응모 시각은 저장해 둔 것이 없어 **오픈 한 시간 뒤로 잡는다.** 이벤트마다 `opensAt` 이
 * 달라 최신순 정렬이 자연스럽게 갈린다.
 */
function seedMyEntries(): MockMyEntry[] {
  return rows
    .filter((row) => row.myEntries > 0)
    .map((row, index) => ({
      id: String(index + 1),
      raffleEventId: row.id,
      quantity: row.myEntries,
      createdAt: new Date(Date.parse(row.opensAt) + 60 * 60_000).toISOString(),
    }))
}

const myEntryRows: MockMyEntry[] = seedMyEntries()

/**
 * 내 응모 내역 목업이 읽는 창구 (S15P21A503-857).
 *
 * **응답 모양 그대로** 돌려준다 — 도메인 객체를 만들지 않는다. 받는 쪽이 같은 파서를
 * 거쳐야 하기 때문이다(코드 규칙 3). `readMockMileageGrants`(`features/bets` → 마일리지
 * 목업)와 같은 방법이다.
 *
 * 최신순으로 정렬해 내보낸다. 서버가 그 순서로 준다.
 */
export function readMockRaffleEntries(): unknown[] {
  return [...myEntryRows]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((entry) => {
      const row = rows.find((candidate) => candidate.id === entry.raffleEventId)
      if (row === undefined)
        throw new Error(`목업 응모 줄이 가리키는 이벤트가 없습니다: ${entry.raffleEventId}`)

      // 추첨이 끝난 이벤트에서만 당락을 말한다. 추첨 전은 false 가 아니라 null 이다.
      const drawn = deriveStatus(row) === 'DRAWN'
      const isWinner = drawn ? (row.draw?.iWon ?? false) : null

      return {
        id: entry.id,
        raffleEventId: row.id,
        raffleEventTitle: row.title,
        quantity: entry.quantity,
        // 서버와 같은 역산이다 — 저장된 값이 아니다 (ADR-0008).
        mileageSpent: (BigInt(row.entryPrice) * BigInt(entry.quantity)).toString(),
        raffleStatus: deriveStatus(row),
        isWinner,
        prizeName: isWinner === true ? row.prize.name : null,
        createdAt: entry.createdAt,
      }
    })
}

/**
 * 멱등키 → 앞서 만든 접수증(응답 모양).
 *
 * 새로고침하면 사라진다. 실서버는 DB UNIQUE 제약이 이 일을 하고 영구적이다 — 목업으로는
 * "같은 화면에서 두 번 눌렀을 때" 까지만 재현된다.
 */
const receiptsByRequestId = new Map<string, unknown>()

let nextEntryId = 31

/** 관리자 등록(-374)이 쓰는 다음 이벤트 id. 씨앗이 12까지 썼다. */
let nextEventId = 12

function hasPassed(iso: string): boolean {
  return Date.parse(iso) <= Date.now()
}

/** 백엔드 `deriveStatus` 와 같은 규칙. 저장값이 `OPEN` 인데 마감이 지났으면 `CLOSED`. */
function deriveStatus(row: MockRow): 'OPEN' | 'CLOSED' | 'DRAWN' {
  if (row.stored === 'OPEN' && hasPassed(row.closesAt)) return 'CLOSED'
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
    opensAt: row.opensAt,
    closesAt: row.closesAt,
    entryPrice: row.entryPrice,
    prize: row.prize,
    totalEntries: row.othersEntries + row.myEntries,
    // 비로그인은 0 이 아니라 null 이다. 뭉개면 화면이 "0개 넣었다" 고 말한다.
    myEntries: loggedIn ? row.myEntries : null,
    createdAt: row.createdAt,
  }
}

function findRow(id: string): MockRow {
  const row = rows.find((candidate) => candidate.id === id)
  if (row === undefined) throw new ApiError('NOT_FOUND', 404, MESSAGES.NOT_FOUND)
  return row
}

/**
 * 백엔드 `assertOpen` 과 같은 순서·같은 문구·같은 코드.
 *
 * 코드는 S15P21A503-514 가 `CONFLICT` 하나에서 갈랐다. 목업이 옛 코드를 내면 화면의 분기가
 * 목업에서만 다른 갈래로 떨어져, 연동 전에는 맞는 것처럼 보인다.
 */
function assertOpen(row: MockRow): void {
  if (row.stored === 'DRAWN') {
    throw new ApiError(RAFFLE_ENTRY_CONFLICT_CODES.ALREADY_DRAWN, 409, MESSAGES.ALREADY_DRAWN)
  }
  if (!hasPassed(row.opensAt)) {
    throw new ApiError(RAFFLE_ENTRY_CONFLICT_CODES.NOT_OPENED, 409, MESSAGES.NOT_OPENED)
  }
  if (hasPassed(row.closesAt)) {
    throw new ApiError(RAFFLE_ENTRY_CONFLICT_CODES.CLOSED, 409, MESSAGES.CLOSED)
  }
}

function delay(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
}

/* ── 관리자 목업이 쓰는 저장소 조작 (S15P21A503-374) ── */

/**
 * 새 이벤트를 저장소에 넣는다. 만들어진 줄의 **등록 응답 모양**을 돌려준다.
 *
 * `mockAdminRaffleEventsAdapter` 만 부른다. 노출하는 이유는 **저장소가 하나여야** 하기
 * 때문이다 — 관리자 목업이 자기 배열을 들면 등록해도 공개 목록에 나타나지 않는다.
 * (`point-withdrawal/index.ts` 가 `readMockWithdrawalRows` 를 같은 이유로 내보낸다.)
 *
 * 검증은 하지 않는다. 400 판정은 부르는 쪽이 백엔드 DTO 와 같은 조건으로 먼저 본다.
 */
export function addMockRaffleEvent(input: {
  title: string
  opensAt: string
  closesAt: string
  entryPrice: string
  prize: { name: string; quantity: number; description?: string; imageUrl?: string }
}): unknown {
  nextEventId += 1

  const row: MockRow = {
    id: String(nextEventId),
    title: input.title,
    // 생성 직후는 항상 OPEN 이다. 마감은 저장하지 않는다.
    stored: 'OPEN',
    opensAt: input.opensAt,
    closesAt: input.closesAt,
    createdAt: new Date().toISOString(),
    entryPrice: input.entryPrice,
    prize: {
      id: String(nextEventId),
      // rank 는 서버가 1 로 고정한다. 요청에 없는 값이다.
      rank: 1,
      name: input.prize.name,
      quantity: input.prize.quantity,
      // 안 보낸 선택 필드는 서버가 null 로 돌려준다. undefined 로 두지 않는다.
      description: input.prize.description ?? null,
      imageUrl: input.prize.imageUrl ?? null,
    },
    othersEntries: 0,
    myEntries: 0,
    participants: 0,
  }

  // 목록이 최신순 고정이라 앞에 꽂는다.
  rows.unshift(row)

  return {
    id: row.id,
    title: row.title,
    status: 'OPEN',
    opensAt: row.opensAt,
    closesAt: row.closesAt,
    entryPrice: row.entryPrice,
    prize: row.prize,
    createdAt: row.createdAt,
  }
}

/**
 * 추첨을 돌려 줄을 `DRAWN` 으로 바꾼다. **추첨 응답 모양**을 돌려준다.
 *
 * 404 · 409 를 여기서 던진다 — 판정 근거가 저장소에 있어서 밖으로 빼면 같은 조건을 두 번
 * 쓰게 된다. 백엔드와 같은 순서다: 없는 이벤트 → 이미 추첨됨 → 마감 전.
 *
 * **명단 고정 기준은 `closesAt` 이다.** `CLOSED` 는 저장되지 않는 파생값이라
 * `status === 'CLOSED'` 로 판정하면 영원히 거짓이 된다.
 */
export function markMockRaffleDrawn(id: string): unknown {
  const row = findRow(id)

  if (row.stored === 'DRAWN') throw new ApiError('CONFLICT', 409, MESSAGES.ALREADY_DRAWN)
  if (!hasPassed(row.closesAt)) throw new ApiError('CONFLICT', 409, MESSAGES.NOT_CLOSED)

  const totalEntries = row.othersEntries + row.myEntries
  // 당첨 인원보다 참여자가 적으면 그만큼만 뽑힌다. 백엔드도 실제 선발 수를 돌려준다.
  const picked = Math.min(row.prize.quantity, row.participants)
  const winners = Array.from({ length: picked }, (_, index) => ({
    userId: String(index + 3),
    nickname: `당첨자${index + 1}`,
    rank: 1,
  }))

  row.stored = 'DRAWN'
  row.draw = {
    drawnAt: new Date().toISOString(),
    randomValue: `0x${'b2'.repeat(32)}`,
    formula: FORMULA,
    winners,
    // 목업 사용자는 당첨시키지 않는다. 공개 결과의 낙첨 경로를 유지한다.
    iWon: false,
  }

  return {
    id: row.id,
    title: row.title,
    status: 'DRAWN',
    opensAt: row.opensAt,
    closesAt: row.closesAt,
    randomValue: row.draw.randomValue,
    formula: row.draw.formula,
    drawnAt: row.draw.drawnAt,
    prize: row.prize,
    totalParticipants: row.participants,
    totalEntries,
    totalWinners: winners.length,
    winners,
  }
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
      opensAt: row.opensAt,
      closesAt: row.closesAt,
      drawnAt: draw.drawnAt,
      randomValue: draw.randomValue,
      formula: draw.formula,
      prize: row.prize,
      totalEntries: row.othersEntries + row.myEntries,
      totalWinners: draw.winners.length,
      // 공개 응답은 **userId 를 지운다**. 저장소에는 있지만 여기로 내보내지 않는다 —
      // 관리자 추첨 응답(-374)만 userId 를 준다.
      winners: draw.winners.map((winner) => ({ rank: winner.rank, nickname: winner.nickname })),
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
        throw new ApiError(
          RAFFLE_ENTRY_CONFLICT_CODES.REQUEST_ID_REUSED,
          409,
          MESSAGES.REQUEST_ID_REUSED,
        )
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

    /*
      내 응모 내역에도 한 줄 붙인다 (S15P21A503-857). **멱등 재시도는 위에서 이미 돌아가므로
      여기까지 오지 않는다** — 같은 요청이 두 줄을 만들지 않는다.
    */
    myEntryRows.push({
      id: response.id,
      raffleEventId: row.id,
      quantity: request.quantity,
      createdAt: response.createdAt,
    })

    receiptsByRequestId.set(request.requestId, response)
    return parseRaffleEntryReceipt(response)
  }
}
