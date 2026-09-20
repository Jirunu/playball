import { useEffect, useState, type CSSProperties } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { useAuth } from '@/features/auth'
import { publicBettingEventsAdapter } from '@/features/betting-events/adapters/publicBettingEventsAdapter'
import { PUBLIC_PAGE_SIZE } from '@/features/betting-events/api/publicBettingEventsApi'
import BettingEventCard from '@/features/betting-events/components/BettingEventCard'
import { useEventPolling } from '@/features/betting-events/hooks/useEventPolling'
import { eventPageDisplayKey } from '@/features/betting-events/lib/eventChanged'
import { eventPollIntervalMs } from '@/features/betting-events/lib/eventPolling'
import { STATUS_LABELS } from '@/features/betting-events/lib/eventStatus'
import {
  BETTING_EVENT_STATUSES,
  KBO_TEAMS,
  type BettingEvent,
  type BettingEventPage,
  type BettingEventStatus,
  type EventSort,
  type MineFilter,
} from '@/features/betting-events/model/types'

/** 쪽 이동 버튼. `MyBetsPage`·`AdminEventList` 와 같은 모양이다 — 세 목록이 달라질 이유가 없다. */
const PAGE_BUTTON =
  'rounded-md border border-n-200 bg-n-0 px-4 py-2 text-body-sm font-medium text-n-500 outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:text-n-300 disabled:hover:bg-n-0'

/**
 * 조건 바 컨트롤의 공통 모양. **배경과 hover 만 빠져 있다** — 팀 묶음 안에서는 그 둘이
 * 달라야 하기 때문이다({@link GROUPED_CONTROL}).
 */
const CONTROL_BASE =
  'rounded-md px-2 py-2 text-body-sm text-n-500 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/** 조건 바의 입력·셀렉트. 같은 모양이어야 한 줄로 읽힌다. */
const CONTROL = `${CONTROL_BASE} bg-n-25 hover:bg-n-50`

/**
 * 팀 묶음(`TEAM_GROUP`) **안에** 놓이는 컨트롤.
 *
 * 🔴 **hover 만 한 단계 더 진하다.** 묶음 배경이 `n-50` 인데 컨트롤 hover 도 `n-50` 이면
 * 마우스를 올린 칸이 도드라지는 대신 **배경에 녹아 사라진다.** 한 단계 내려 `n-100` 을 쓴다.
 */
const GROUPED_CONTROL = `${CONTROL_BASE} bg-n-25 hover:bg-n-100`

/**
 * 팀 1 vs 팀 2 를 한 번 더 묶는 상자 (사용자 지시).
 *
 * 셋이 **하나의 조건**이기 때문이다 — 드롭다운 둘이 `q` 한 칸을 함께 채우고
 * (`buildTeamQuery`) 가운데 `vs` 는 그 둘이 맞대결이라는 표시다. 조건 바에 나란히 놓으면
 * 독립된 컨트롤 셋으로 읽혀 가운데 글자가 무엇을 잇는지 눈에 안 들어온다.
 *
 * 배경은 조건 바(`n-0`)보다 한 단계 진한 `n-50` 이다. 컨트롤(`n-25`)이 그 위에 떠 보인다.
 *
 * `flex-wrap` 의 **한 덩어리**가 되므로 좁은 화면에서 셋이 갈라지지 않는다 — 덤으로 얻는
 * 것이고, 갈라지면 묶은 뜻이 없어진다.
 */
const TEAM_GROUP = 'flex items-center gap-2 rounded-lg bg-n-50 p-1'

/**
 * 정렬 선택지 (사용자 지시로 드롭다운에서 라디오 두 칸이 됐다).
 *
 * **`''` 가 기본이고 그때 `sort` 를 안 싣는다** — 공개 목록의 기본 정렬을 정하는 것은
 * 서버다(S15P21A503-584). `closesAt` 을 골라 보낼 수 있게 만들지 않은 이유도 같다: 지금 그
 * 값은 서버 기본값과 같아서, 선택지를 둘로 나누면 화면에 같은 뜻의 칸이 둘 생긴다.
 *
 * ⚠️ **첫 칸의 라벨이 서버 기본값을 단언한다.** BE 가 공개 목록 기본 정렬을 바꾸면 이 라벨도
 * 함께 고쳐야 한다.
 */
const SORT_OPTIONS: { value: EventSort | ''; label: string }[] = [
  { value: '', label: '마감 임박순' },
  { value: 'createdAt', label: '최신순' },
]

/** 정렬 라디오 한 칸. 고른 칸만 흰 배경으로 떠오른다. */
const SORT_SEGMENT =
  'cursor-pointer rounded-md px-3 py-1 text-body-sm text-n-400 peer-hover:bg-n-100 peer-focus-visible:ring-3 peer-focus-visible:ring-navy peer-checked:bg-n-0 peer-checked:font-medium peer-checked:text-navy'

/**
 * 셀렉트의 `⌄` 를 글자 쪽으로 당긴다 (S15P21A503-638).
 *
 * 🔴 **`CONTROL` 에 넣으면 안 된다.** 그 상수는 `<input type="date">` 두 칸도 함께 쓰는데,
 * `appearance: none` 이 걸리면 **브라우저 달력 아이콘이 같이 사라진다** — 날짜 칸을 여는
 * 유일한 단서다. 그래서 셀렉트에만 따로 얹는다.
 *
 * 클래스가 아니라 `style` 인 이유: 값이 data URI 라 Tailwind 의 임의값 대괄호 안에서
 * 따옴표·쉼표가 어떻게 파싱될지에 기대게 된다. 한 곳에서만 쓰는 배경이라 객체가 확실하다.
 *
 * ## 얼마나 당겨지는가
 *
 * 크롬이 네이티브 화살표에 잡아 두는 자리가 **약 20px** 이다(측정값: 상태 셀렉트가
 * `96 - 좌우 padding 24 - 가장 긴 옵션 51.9 ≈ 20`). 여기서는 12px 화살표를 오른쪽 6px 에
 * 두고 `padding-right` 를 24px 로 잡아 **그 자리를 24px 로 줄인다** — 글자 끝에서 화살표까지
 * 6px 이다.
 *
 * ⚠️ **남는 틈은 이 방법으로 못 없앤다.** 셀렉트 폭은 **가장 긴 옵션**에 맞춰지므로
 * (`상태 전체` 를 고르면 `정산 완료` 만큼의 폭이 남는다) 짧은 값을 고른 동안의 빈자리는
 * 구조적인 것이다. 없애려면 고른 값에 따라 폭이 변해야 하고, 그러면 조건을 바꿀 때마다
 * 오른쪽 칸들이 가로로 흔들린다 — S15P21A503-712 가 세로로 고친 것과 같은 종류의 문제다.
 */
const SELECT_ARROW: CSSProperties = {
  appearance: 'none',
  // `#3B4757` 은 `text-n-500` 이다. 글자와 같은 색이어야 한 덩어리로 읽힌다.
  backgroundImage:
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5 6 6.5 11 1.5' fill='none' stroke='%233B4757' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")",
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'right 0.375rem center',
  backgroundSize: '0.75rem 0.5rem',
  paddingRight: '1.5rem',
}

/**
 * 키워드를 서버에 올리기까지 기다리는 시간 (S15P21A503-574).
 *
 * 한 글자마다 조회하면 `한화` 를 치는 동안 요청이 두 번 나간다. `usePayoutQuote` 가 쓰는
 * 값과 같게 뒀다 — 같은 성격의 기다림을 화면마다 다른 수로 두면 체감이 갈린다.
 */
const KEYWORD_DEBOUNCE_MS = 400

/**
 * 키워드 상한. **BE 의 `@MaxLength(200)` 과 같은 수**다(`list-betting-events.query.dto.ts`).
 * 넘겨 보내면 400 이 나 목록이 통째로 오류 화면이 된다 — 입력 단계에서 막는다.
 */
const KEYWORD_MAX_LENGTH = 200

/**
 * 구장 선택지 (S15P21A503-645). **축약명 아홉 개**다.
 *
 * 정본은 AI 의 `_STADIUM_ABBR_TO_FULL` 이고 BE 가 이 값들을 전부 걸리게 해 두었다 —
 * 일곱은 축약명이 정식명에 그대로 있어서(`잠실` → `잠실야구장`), `대전`·`문학` 은 BE 의 별칭으로.
 *
 * **축약명을 보내는 것이 정식명보다 안전하다.** 수집 원본이라 정식명이 개명돼도 화면을 안 고쳐도
 * 된다 — `대전` → `한화생명 볼파크` 가 실제로 그랬다.
 *
 * 🔴 **드롭다운이라 표 밖 구장은 못 고른다.** 제2구장(울산·포항·청주)은 축약명이 그대로 흘러오는데
 * 여기 없으니 선택지가 없다. 입력창이면 칠 수 있었지만, 대신 **`부산` 처럼 없는 말을 쳐서 오류
 * 없이 0건을 만나는 함정**이 사라진다 (2026-09-17 지시). 제2구장 경기가 실제로 들어오면 그때 더한다.
 */
const STADIUM_OPTIONS = [
  '잠실',
  '고척',
  '수원',
  '창원',
  '대전',
  '대구',
  '사직',
  '광주',
  '문학',
] as const

/**
 * 참여 여부 필터의 화면 문구 (S15P21A503-638).
 *
 * **`안 한 경기` 를 먼저 보여 준다.** 이 기능이 필요했던 쪽이 그것이다 — *"아직 걸 수 있는
 * 경기 찾기"* 는 다른 수단이 없고, 반대편(`참여한 경기`)은 `/me/bets` 가 이미 한다.
 * 그래서 `MINE_FILTERS` 를 순회하지 않고 옵션을 손으로 적는다.
 */
const MINE_LABELS: Record<MineFilter, string> = {
  unplaced: '안 한 경기',
  placed: '참여한 경기',
}

/**
 * 걸린 기간을 칩에 적는다. 한쪽만 고른 경우가 흔해서 세 문구가 필요하다 —
 * 빈 쪽을 그냥 비워 두면 `~ 2026-09-14` 가 되어 "언제부터인가" 를 말하지 않는다.
 */
function dateRangeLabel(from: string, to: string): string {
  if (from !== '' && to !== '') return `${from} ~ ${to}`
  return from !== '' ? `${from}부터` : `${to}까지`
}

/**
 * 두 팀이 붙는 경기를 찾을 때 제목 사이에 들어가는 글자 (S15P21A503-631).
 *
 * 이벤트 제목이 `10/2 SSG vs 키움` 형태라, 이 구분자를 끼워 만든 문자열이 **제목에 통째로
 * 들어 있다.** `q` 는 연속 문자열을 찾으므로 그대로 걸린다.
 *
 * ⚠️ 전에 이 주석은 예시를 `한화 이글스 vs 롯데 자이언츠` 로 적어 두었다 (S15P21A503-685
 * 에서 고쳤다). **팀 이름은 축약명이다** — 아래 `buildTeamQuery` 가 그 이유를 적어 뒀는데,
 * 한 파일 안에서 두 주석이 반대말을 하고 있었다.
 */
const VERSUS = ' vs '

/**
 * 한 쌍을 고른 동안 각 방향에서 받아 오는 최대 건수 (S15P21A503-811).
 *
 * BE 상한(`MAX_SIZE`)과 같은 값이다. 두 방향을 합쳐 **프론트가 쪽을 나누므로** 한 번에
 * 다 받아야 한다. 한 쌍의 정규시즌 맞대결이 16경기 안팎이라 남는 값이다.
 */
const PAIR_FETCH_SIZE = 100

function teamByValue(value: string) {
  return KBO_TEAMS.find((item) => item.value === value)
}

/**
 * 고른 팀을 `q` 로 만든다 (S15P21A503-811 에서 규칙이 바뀌었다).
 *
 * | 팀 1 | 팀 2 | `q` | 뜻 |
 * |---|---|---|---|
 * | — | — | `''` | 조건 없음 |
 * | 한화 | — | `한화` | 한화 경기 **전부** (홈·원정) |
 * | 한화 | 롯데 | `한화 vs 롯데` | 두 팀의 맞대결. **방향은 조회 쪽이 맡는다** |
 *
 * 🔴 **한 팀만 골랐을 때 `vs` 를 붙이지 않는 것이 이 티켓의 핵심이다.** 전에는
 * `vs 한화`(홈경기) · `한화 vs`(원정경기)로 방향까지 좁혔는데, 이제 방향을 묻지 않으므로
 * 팀 이름만 보낸다 — 제목의 어느 쪽에 있든 걸린다.
 *
 * 🔴 **한 쌍을 골랐을 때 만드는 글자는 두 방향 중 하나뿐이다.** `q` 는 연속 문자열
 * 하나라서 `A vs B` 와 `B vs A` 를 동시에 담을 수 없다. 반대 방향은 조회 effect 가
 * {@link swapTeamQuery} 로 만들어 **두 번째 요청**을 보낸다.
 *
 * 🔴 **축약명(`value`)을 보낸다.** BE 제목의 팀 이름이 스크래퍼가 주는 축약명이라
 * (`10/2 SSG vs 키움`) 정식명 `SSG 랜더스` 로는 **한 건도 안 걸린다.** 축약명은
 * 정식명의 앞부분이라 `한화 이글스 vs ...` 같은 관리자 수동 제목에도 걸린다 —
 * 관대한 쪽이 안전하다.
 */
function buildTeamQuery(first: string, second: string): string {
  const firstTeam = teamByValue(first)
  const secondTeam = teamByValue(second)

  if (firstTeam !== undefined && secondTeam !== undefined) {
    return `${firstTeam.value}${VERSUS}${secondTeam.value}`
  }
  if (firstTeam !== undefined) return firstTeam.value
  if (secondTeam !== undefined) return secondTeam.value
  return ''
}

/**
 * 검색어에서 드롭다운 둘의 선택을 되읽는다. {@link buildTeamQuery} 의 역방향이다.
 *
 * **드롭다운이 상태를 갖지 않기 때문에 필요하다.** 덕분에 검색창에 직접 쳐도 드롭다운이
 * 따라온다.
 *
 * 🔴 **`vs 한화` · `한화 vs` 를 더는 특별하게 읽지 않는다** (S15P21A503-811). 그 두
 * 형식은 홈·원정을 뜻했는데 그 개념이 사라졌다. 억지로 해석하면 `팀 전체` 라는 라벨과
 * 어긋나므로 **그냥 검색어로 둔다** — 드롭다운은 비어 보이고 글자는 그대로 나간다.
 */
function parseTeamPair(keyword: string): { first: string; second: string } {
  const parts = keyword.split(VERSUS)
  if (parts.length === 2) {
    const first = teamByValue(parts[0] ?? '')
    const second = teamByValue(parts[1] ?? '')
    if (first !== undefined && second !== undefined) {
      return { first: first.value, second: second.value }
    }
  }

  const single = teamByValue(keyword)
  if (single !== undefined) return { first: single.value, second: '' }

  return { first: '', second: '' }
}

/**
 * 맞대결 검색어의 앞뒤를 뒤집는다 (S15P21A503-811).
 *
 * `한화 vs 롯데` → `롯데 vs 한화`. **쌍이 아니면 `null` 이다** — 부르는 쪽이 그 값으로
 * "두 번 요청할 때인가" 를 판정한다.
 */
function swapTeamQuery(keyword: string): string | null {
  const { first, second } = parseTeamPair(keyword)
  if (first === '' || second === '') return null

  return buildTeamQuery(second, first)
}

/**
 * 두 방향의 응답을 한 쪽으로 합친다 (S15P21A503-811).
 *
 * 🔴 **두 결과는 겹치지 않는다.** 한 경기의 제목이 `A vs B` 와 `B vs A` 를 동시에 가질
 * 수 없어서다. 그래서 중복 제거가 필요 없고, 합집합의 크기가 곧 두 목록의 길이 합이다.
 *
 * **건수를 서버가 준 `totalElements` 의 합으로 쓰지 않고 실제로 받은 개수로 센다.** 두
 * 값은 한 방향이 {@link PAIR_FETCH_SIZE} 를 넘겼을 때만 갈라지는데(정규시즌 맞대결이
 * 16경기라 일어나지 않는다), 그때 서버 합을 쓰면 **화면이 비어 있는 쪽을 약속한다.**
 * 받은 것만 세면 최악이라도 뒤가 잘릴 뿐 쪽 넘김이 깨지지 않는다.
 *
 * 정렬은 두 응답이 **이미 같은 규칙으로** 정렬돼 오므로 같은 축으로 다시 세우면 된다.
 */
function mergeTeamPages(
  pages: [BettingEventPage, BettingEventPage],
  page: number,
  sort: EventSort | '',
): BettingEventPage {
  const items = [...pages[0].items, ...pages[1].items].sort((a, b) => compareBySort(a, b, sort))
  const start = (page - 1) * PUBLIC_PAGE_SIZE

  return {
    items: items.slice(start, start + PUBLIC_PAGE_SIZE),
    page,
    size: PUBLIC_PAGE_SIZE,
    totalElements: items.length,
    totalPages: Math.ceil(items.length / PUBLIC_PAGE_SIZE),
  }
}

/**
 * 합친 목록의 정렬 (S15P21A503-811). **BE 와 같은 축·같은 방향**이다.
 *
 * | `sort` | 축 | 방향 |
 * |---|---|---|
 * | `''` (기본) · `closesAt` | `closesAt` | 오름차순 — 마감이 가까운 것이 위 |
 * | `createdAt` | `createdAt` | 내림차순 — 새것이 위 |
 *
 * 읽을 수 없는 시각은 **맨 뒤로 민다.** 목록에서 빼지는 않는다 — 카드가 이미 그런
 * 값을 그릴 줄 안다(`timingLine`).
 */
function compareBySort(a: BettingEvent, b: BettingEvent, sort: EventSort | ''): number {
  const newestFirst = sort === 'createdAt'
  const left = new Date(newestFirst ? a.createdAt : a.closesAt).getTime()
  const right = new Date(newestFirst ? b.createdAt : b.closesAt).getTime()

  if (Number.isNaN(left)) return Number.isNaN(right) ? 0 : 1
  if (Number.isNaN(right)) return -1

  return newestFirst ? right - left : left - right
}

/**
 * 목록 한 번 조회에 필요한 조건 전부 (S15P21A503-813).
 *
 * 폴링이 생기면서 **같은 요청을 두 곳에서 만들게 됐다.** 조립을 한 곳에 모으지 않으면
 * 조건이 하나 늘 때 한쪽만 고쳐져, 폴링이 사용자가 건 조건과 다른 목록을 덮어쓴다.
 */
type ListQuery = {
  page: number
  appliedKeyword: string
  status: BettingEventStatus | ''
  from: string
  to: string
  sort: EventSort | ''
  mine: MineFilter | ''
  stadium: string
}

/**
 * 목록 한 쪽을 받아 온다. **조회 effect 와 폴링이 같이 쓴다** (S15P21A503-813).
 *
 * 🔴 **결과를 화면에 올리지 않는다.** 성공·실패를 어떻게 다룰지는 부르는 쪽이 정한다 —
 * 첫 조회는 스켈레톤과 오류 화면을 쓰고, 폴링은 조용히 갈아끼우거나 무시한다.
 */
async function fetchEventPage(
  { page, appliedKeyword, status, from, to, sort, mine, stadium }: ListQuery,
  signal: AbortSignal,
): Promise<BettingEventPage> {
  /*
    빈 조건은 **키 자체를 뺀다.** BE 의 `ValidationPipe` 가 빈 문자열도 검증해서
    `status=`·`from=` 은 400 이고, `q=` 는 통과해 "빈 문자열로 검색" 이 된다.
    사용자가 조건을 지운 것뿐이라 오류가 날 일이 아니다.

    `sort` 를 안 보내면 BE 가 공개 목록 기본값(마감 임박순)을 쓴다.
  */
  const conditions = {
    ...(status === '' ? {} : { status }),
    ...(from === '' ? {} : { from }),
    ...(to === '' ? {} : { to }),
    ...(sort === '' ? {} : { sort }),
    ...(mine === '' ? {} : { mine }),
    ...(stadium === '' ? {} : { stadium }),
  }

  /*
    팀 둘을 고른 동안만 다른 길로 간다 (S15P21A503-811).

    🔴 **`q` 는 연속 문자열 하나라서 두 방향을 동시에 걸 수 없다.** 제목이
    `{원정} vs {홈}` 이라 `한화 vs 롯데` 와 `롯데 vs 한화` 가 서로 다른 글자다. 방향을
    묻지 않기로 한 이상 둘 다 물어봐야 한다.

    🔴 **쪽 번호를 서버에 넘기지 않는다.** 두 목록을 합친 뒤에야 "몇 번째 쪽" 이
    정해지므로, 각 방향을 통째로 받아 와 프론트가 자른다. 그래서 쪽을 넘길 때마다 두
    요청이 다시 나간다 — 한 쌍의 결과가 20건 안쪽이라 받아 둔 것을 들고 있는 복잡도가
    더 비싸다.

    **폴링도 이 길을 그대로 탄다** (S15P21A503-813) — 두 방향을 같이 새로 받아 합친다.
  */
  const swapped = swapTeamQuery(appliedKeyword)

  if (swapped !== null) {
    const pages = await Promise.all([
      publicBettingEventsAdapter.getPage(
        { ...conditions, page: 1, size: PAIR_FETCH_SIZE, q: appliedKeyword },
        signal,
      ),
      publicBettingEventsAdapter.getPage(
        { ...conditions, page: 1, size: PAIR_FETCH_SIZE, q: swapped },
        signal,
      ),
    ])

    return mergeTeamPages(pages, page, sort)
  }

  return publicBettingEventsAdapter.getPage(
    {
      ...conditions,
      page,
      size: PUBLIC_PAGE_SIZE,
      ...(appliedKeyword === '' ? {} : { q: appliedKeyword }),
    },
    signal,
  )
}

/**
 * `HOT` 을 붙일 이벤트를 고른다.
 *
 * 🔴 **임시 기준이다.** "인기" 를 재려면 참여 금액이나 참여자 수가 필요한데 **목록 응답에
 * 그 칸이 없다.** 지금은 진행 중인 것 가운데 마감이 가장 가까운 한 건에 붙인다 — 태그가
 * 놓일 자리와 모양을 눈으로 확인하기 위한 것이고, **진짜 기준은 BE 응답이 생긴 뒤 정한다.**
 *
 * 판정을 목록에서 하는 이유는 카드 한 장만 보고는 "가장" 을 알 수 없기 때문이다.
 */
function hotEventId(items: BettingEvent[]): string | null {
  const open = items.filter((event) => event.status === 'OPEN')
  if (open.length === 0) return null

  const soonest = open.reduce((closest, event) => {
    const a = new Date(event.displayClosesAt).getTime()
    const b = new Date(closest.displayClosesAt).getTime()
    // 읽을 수 없는 시각은 후보에서 밀어낸다.
    if (Number.isNaN(a)) return closest
    return Number.isNaN(b) || a < b ? event : closest
  })

  return Number.isNaN(new Date(soonest.displayClosesAt).getTime()) ? null : soonest.id
}

export default function PublicEventList() {
  /**
   * 세션 상태 (S15P21A503-638). **별칭을 준다** — 아래 `status` 는 이벤트 상태 필터라
   * 같은 이름이 두 뜻으로 쓰이면 조건 바 코드가 읽히지 않는다.
   *
   * `user !== null` 로 대신하지 않는다. 조회 중과 비로그인이 둘 다 `null` 이라 구분되지
   * 않고, 그러면 세션을 읽는 동안 컨트롤이 "비로그인" 취급을 받는다.
   */
  const { status: authStatus } = useAuth()
  const [result, setResult] = useState<BettingEventPage | null>(null)
  /**
   * 보고 있는 쪽. **1부터**다 (BE 가 0 을 400 으로 막는다).
   *
   * 주소창에 싣지 않는다 — 새로고침하면 1쪽으로 돌아간다. `MyBetsPage`·`AdminEventList` 도
   * 같은 방식이라, 여기만 URL 을 쓰면 세 목록이 서로 다르게 굴러간다. 셋을 함께 옮기는
   * 것은 별도 작업이다.
   */
  const [page, setPage] = useState(1)
  /**
   * 상태 필터. **`''` 가 "전체"** 다 — `undefined` 를 `<select value>` 에 주면 React 가
   * 비제어 컴포넌트로 취급한다.
   *
   * 기본값을 `OPEN` 으로 두지 않는다. 기본 정렬이 마감 임박순이라 **걸 수 있는 이벤트가
   * 이미 맨 위에 온다** — 상태까지 기본으로 좁히면 끝난 경기를 찾으러 온 사용자가 조건을
   * 먼저 풀어야 한다.
   */
  const [status, setStatus] = useState<BettingEventStatus | ''>('')
  /** 입력창의 현재 글자. 이 값으로 조회하지 않는다 — 한 글자마다 요청이 나간다. */
  const [keyword, setKeyword] = useState('')
  /** 디바운스를 통과해 **서버에 실제로 실리는** 값. 조회 effect 는 이쪽만 본다. */
  const [appliedKeyword, setAppliedKeyword] = useState('')
  /**
   * 구장 (S15P21A503-645). **`''` 가 "전체"** 다 — `status`·`mine` 과 같은 꼴이다.
   *
   * 🔴 **`keyword` 와 합칠 수 없다.** `q` 는 제목만 보고 구장은 경기 조인인데 BE 에서 **AND 로
   * 묶인다** — 같은 값을 양쪽에 보내면 *"제목에 잠실이 있고 동시에 구장이 잠실"* 이 되어 항상
   * 0건이다. 검색창 하나로 되돌리려면 BE 가 `q` 범위를 넓혀 줘야 한다.
   */
  const [stadium, setStadium] = useState('')
  /**
   * 경기일 범위. `<input type="date">` 가 주는 `YYYY-MM-DD` 원본을 그대로 들고 있다가
   * **그대로 보낸다.**
   *
   * 🔴 `Date` 를 거치지 않는다. `new Date(값).toISOString()` 은 UTC 로 뱉어서 브라우저
   * 타임존에 따라 하루가 밀린다. BE 는 이 문자열을 **KST 달력 날짜**로 읽고 자정 경계를
   * 자기가 계산하므로(S15P21A503-583) 프론트가 오프셋을 붙일 일이 없다.
   *
   * 기준은 `startsAt`(경기 시작)이다 — 카드에 날짜로 찍히는 값과 같아야 한다.
   */
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  /**
   * 정렬. **`''` 가 "기본값"** 이고, 그때는 `sort` 를 아예 싣지 않는다.
   *
   * 기본값을 `'closesAt'` 으로 적어 두지 않는 이유: 공개 목록의 기본 정렬을 정하는 것은
   * BE 다(S15P21A503-584). 여기서 같은 값을 적어 두면 BE 가 기본값을 바꾸는 날 화면이
   * 조용히 옛 정렬을 고집한다.
   */
  const [sort, setSort] = useState<EventSort | ''>('')
  /**
   * 내 참여 여부 (S15P21A503-638). **`''` 가 "전체"** 이고 그때는 `mine` 을 안 싣는다 —
   * `status`·`sort` 와 같은 꼴이다.
   *
   * 🔴 **세션이 있을 때만 값을 가질 수 있다.** 비로그인 요청에 실리면 BE 가 400 을 내고
   * 목록이 통째로 오류 화면이 된다. 아래 effect 가 그것을 막는다.
   */
  const [mine, setMine] = useState<MineFilter | ''>('')
  const [error, setError] = useState<ErrorView | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  /*
    남은 시간 뱃지가 쓰는 시각 (S15P21A503-528).

    **타이머는 이 화면에 하나뿐이다.** 카드마다 걸면 한 화면에 20개가 생기고, 값이 서로
    미세하게 어긋나 같은 순간에 다른 분을 가리킨다.

    1초 간격이다. 표기는 분까지라 60번 중 59번은 같은 글자를 다시 그리지만, 줄이는 대상이
    텍스트 노드 하나짜리 리렌더라서 "표시가 바뀔 때만" 을 계산하는 복잡도가 더 비싸다.
    1초로 두면 12시간 경계도 초 단위로 정확히 잡힌다.
  */
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  /*
    키워드를 서버에 올린다. **타이핑이 멈춘 뒤 한 번만** 나간다.

    `keyword` 가 바뀔 때마다 앞의 타이머를 버리고 새로 잡는다 — 계속 치는 동안에는
    아무것도 올라가지 않는다. 마지막 글자 뒤 400ms 가 지나야 아래 조회가 돈다.

    타이머 안에서 `applyCondition` 과 같은 일을 한다. **다른 조건과 달리 그 함수를 못 쓴다** —
    조건을 올리는 계기가 사용자의 클릭이 아니라 이 타이머라 핸들러에 끼워 넣을 자리가 없다.
    1쪽으로 되돌리는 것이 특히 중요하다: 3쪽에서 검색어를 치면 그 조건에는 1쪽밖에 없을 수
    있고, 안 되돌리면 **오류 없이 빈 목록**이 뜬다.

    🔴 **이미 올라간 값이면 타이머조차 잡지 않는다.** 이 줄이 없으면 첫 렌더에서 빈 문자열을
    한 번 더 적용하면서 목록을 비우고 같은 조회를 두 번 보낸다. 공백만 친 경우(`'  '`)도
    여기서 걸러진다.
  */
  useEffect(() => {
    const next = keyword.trim()
    if (next === appliedKeyword) return

    const timer = setTimeout(() => {
      setResult(null)
      setError(null)
      setAppliedKeyword(next)
      setPage(1)
    }, KEYWORD_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [appliedKeyword, keyword])

  /**
   * 실제로 걸려 있는 참여 조건 (S15P21A503-638). **세션이 없으면 없는 것으로 친다.**
   *
   * 🔴 **컨트롤을 숨기는 것만으로는 부족하다.** 셀렉트가 사라져도 state 에 남은 `mine` 은
   * 다음 조회에 실리고, 비로그인 요청에 `mine` 이 오면 BE 가 400 을 낸다 — 사용자는
   * 로그아웃만 했는데 **목록 전체가 오류 화면**이 된다. 흔한 경우가 아니라 실제 경로다:
   * 401 응답과 다른 탭 로그아웃은 **화면을 옮기지 않고** 상태만 `anonymous` 로 바꾼다
   * (`AuthProvider.tsx` 의 `dropSession`). 이 목록은 그대로 떠 있다.
   *
   * state 를 effect 로 되돌리지 않고 **렌더에서 파생**한다. 되돌리면 세션이 끊길 때마다
   * 렌더가 한 번 더 돌고(`react/set-state-in-effect`), 조회 effect 도 두 번 돈다. 여기서
   * 파생하면 `authStatus` 가 바뀌는 그 렌더에서 값이 이미 `''` 이라 **400 요청은 애초에
   * 만들어지지 않는다.**
   *
   * 쪽 번호는 되돌리지 않아도 된다. 조건이 풀리면 결과가 **넓어지기만** 하므로 보고 있던
   * 쪽이 사라지지 않는다.
   */
  const appliedMine = authStatus === 'authenticated' ? mine : ''

  /**
   * 고른 기간이 뒤집혔는가. `YYYY-MM-DD` 는 **사전순 비교가 곧 날짜 비교**라 `Date` 를
   * 만들지 않는다.
   *
   * 달력에 없는 날짜(`2026-02-31`)는 보지 않는다 — `<input type="date">` 가 애초에 만들지
   * 못한다. 브라우저가 막는 것을 한 번 더 검사하지 않는다.
   */
  const dateRangeInvalid = from !== '' && to !== '' && from > to

  useEffect(() => {
    // 뒤집힌 기간은 BE 가 400 으로 막는다. 보내서 오류 화면을 받는 대신 여기서 멈추고
    // 무엇이 잘못됐는지 말해 준다 — 사용자가 고칠 수 있는 종류의 문제다.
    if (dateRangeInvalid) return

    const controller = new AbortController()
    void retryCount

    /*
      🔴 **질의를 effect 안에서 조립한다.** 컴포넌트 본문에서 만들면 렌더마다 새 객체라
      의존성에 넣는 순간 effect 가 매 렌더 다시 돈다. 아래 폴링은 ref 로 최신 클로저를
      읽으므로 그쪽은 본문에서 만들어도 된다.
    */
    void fetchEventPage(
      { page, appliedKeyword, status, from, to, sort, mine: appliedMine, stadium },
      controller.signal,
    )
      .then(setResult)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '이벤트 목록을 불러오지 못했어요.'))
      })
    return () => controller.abort()
  }, [
    appliedKeyword,
    appliedMine,
    dateRangeInvalid,
    from,
    page,
    retryCount,
    sort,
    stadium,
    status,
    to,
  ])

  /*
    30초마다 다시 당겨 온다 (S15P21A503-813).

    🔴 **위 조회 effect 의 경로를 타지 않는다.** 그쪽은 실패하면 `setError` 로 가고 조건이
    바뀔 때 `setResult(null)` 로 스켈레톤을 띄운다. 폴링이 그 길을 타면 **30초마다 화면이
    깜빡이고**, 한 번 끊긴 것만으로 보고 있던 목록이 통째로 오류 화면이 된다.

    🔴 **내용이 같으면 `setResult` 를 하지 않는다.** 그냥 넣으면 30초마다 카드 여덟 장이
    전부 리렌더되고, 새 배열이라 바가 이유 없이 다시 흐른다.

    ⚠️ 기간이 뒤집힌 동안에는 조회 자체를 안 하므로 폴링도 끈다 — 보내 봐야 400 이다.
  */
  useEventPolling({
    enabled: result !== null && error === null && !dateRangeInvalid,
    intervalMs: () => eventPollIntervalMs('list', null),
    poll: async (signal) => {
      const next = await fetchEventPage(
        { page, appliedKeyword, status, from, to, sort, mine: appliedMine, stadium },
        signal,
      )
      if (signal.aborted) return

      setResult((current) => {
        if (current === null) return current
        if (eventPageDisplayKey(current) === eventPageDisplayKey(next)) return current

        return next
      })
    },
  })

  // 목록이 한 번 고르고 카드에 내려 준다. 카드마다 계산하면 "가장" 을 알 수 없다.
  const hotId = result === null ? null : hotEventId(result.items)

  /**
   * 쪽을 옮긴다. **인자는 옮겨 갈 쪽 번호이고, 렌더 시점의 `page` 로 계산한다.**
   *
   * `MyBetsPage` 는 `setPage((current) => current + 1)` 를 쓰는데 여기서는 일부러 쓰지 않는다.
   * 갱신 함수 형태는 연타를 전부 반영해서 **마지막 쪽을 넘어간다** — 버튼의 `disabled` 는
   * 직전 렌더의 값이라 2/3 쪽에서 빠르게 두 번 누르면 4쪽을 부르고 빈 목록이 뜬다.
   * 이 형태는 같은 상황에서 두 클릭이 같은 값(3)으로 합쳐져 **한 칸만 움직이고 끝을
   * 넘지 않는다.** 급한 사용자가 한 칸만 가는 쪽이, 없는 쪽으로 가는 것보다 낫다.
   *
   * 스크롤을 올리는 이유: 카드가 세로로 길어 `다음` 버튼이 화면 아래쪽에 있고, 누른 자리가
   * 그대로 **새 목록의 한가운데**가 된다. 올리지 않으면 쪽이 바뀐 것을 알아채기 어렵다.
   *
   * `behavior` 를 지정하지 않는다 — 브라우저 기본(`auto`)이라 사용자의 모션 설정을 따른다.
   */
  /**
   * 조건을 바꾼다. **셀렉트·날짜·칩의 × 가 전부 같은 길을 쓴다** — 조건마다 따로 적어 두면
   * 한쪽만 고쳐지는 날 조건 해제와 조건 선택이 다르게 굴러간다.
   *
   * 목록을 먼저 비우는 이유: 안 비우면 새 응답이 올 때까지 이전 조건의 카드가 남아 조건이
   * 안 먹은 것처럼 보인다.
   *
   * 1쪽으로 되돌리는 이유: 4쪽에서 `정산 완료` 를 고르면 그 조건은 2쪽까지밖에 없을 수
   * 있다. 안 되돌리면 **오류 없이 빈 목록**이 뜬다.
   *
   * (키워드만 이 길을 못 탄다 — 계기가 클릭이 아니라 디바운스 타이머다. 위 effect 참고.)
   */
  function applyCondition(change: () => void): void {
    setResult(null)
    setError(null)
    change()
    setPage(1)
  }

  /**
   * 팀을 고른다 (S15P21A503-631). **검색어 칸을 팀명으로 채우는 것이 전부**다 —
   * 팀 선택은 별도 조건이 아니라 **검색어를 채워 주는 단축키**다.
   *
   * 🔴 **`appliedKeyword` 까지 한 번에 세운다.** 클릭은 타이핑과 달리 이미 "끝난 입력"이라
   * 400ms 를 기다릴 이유가 없다. 디바운스 effect 첫 줄이 `next === appliedKeyword` 면
   * 타이머를 안 잡으므로 **여기서 둘을 맞춰 두면 조회가 한 번만 나간다.**
   */
  function applyTeamPair(first: string, second: string): void {
    const next = buildTeamQuery(first, second)
    applyCondition(() => {
      setKeyword(next)
      setAppliedKeyword(next)
    })
  }

  /**
   * 드롭다운 둘에 지금 무엇이 선택돼 보여야 하는가. **상태로 두지 않고 `keyword` 에서
   * 파생한다.**
   *
   * 팀 선택과 키워드가 같은 `q` 한 칸을 쓰기 때문이다. 상태를 따로 두면 둘 다 걸렸을 때
   * 하나가 조용히 무시된다. 하나만 두면 어긋날 수가 없고, 덤으로 **사용자가 검색창에 직접
   * 쳐도 드롭다운이 따라온다** — 모든 컨트롤이 같은 사실을 본다.
   */
  const { first: selectedFirst, second: selectedSecond } = parseTeamPair(keyword)

  /**
   * 걸려 있는 조건들. **정렬은 넣지 않는다** — 칩은 *"무엇이 걸러졌는가"* 를 말하는 자리고,
   * 정렬은 거르지 않는다. 정렬까지 칩으로 만들면 항상 칩이 하나 떠 있어 "조건이 걸렸다" 는
   * 신호가 무뎌진다.
   */
  const chips: { key: string; label: string; clear: () => void }[] = []
  if (status !== '') {
    chips.push({
      key: 'status',
      label: STATUS_LABELS[status],
      clear: () => applyCondition(() => setStatus('')),
    })
  }
  if (appliedMine !== '') {
    chips.push({
      key: 'mine',
      label: MINE_LABELS[appliedMine],
      clear: () => applyCondition(() => setMine('')),
    })
  }
  if (appliedKeyword !== '') {
    chips.push({
      key: 'keyword',
      label: `검색어 “${appliedKeyword}”`,
      // 입력창도 함께 비운다. 칩만 지우면 글자가 남아 디바운스가 같은 조건을 다시 올린다.
      clear: () =>
        applyCondition(() => {
          setKeyword('')
          setAppliedKeyword('')
        }),
    })
  }
  if (stadium !== '') {
    chips.push({
      key: 'stadium',
      label: `${stadium} 구장`,
      clear: () => applyCondition(() => setStadium('')),
    })
  }
  if (from !== '' || to !== '') {
    chips.push({
      key: 'date',
      label: dateRangeLabel(from, to),
      clear: () =>
        applyCondition(() => {
          setFrom('')
          setTo('')
        }),
    })
  }

  function goToPage(next: number): void {
    setPage(next)
    // 앞 쪽에서 난 오류를 여기서 지운다. 안 지우면 다음 쪽이 정상으로 떠도 오류 상자가
    // 남는다. 조회 effect 안에서 지우면 렌더가 한 번 더 도는 것을 린터가 잡는다 —
    // 지워야 할 계기는 "사용자가 쪽을 옮겼다" 는 이 사건이다.
    setError(null)
    window.scrollTo({ top: 0 })
  }

  return (
    <section aria-labelledby="public-events-title">
      <h1 id="public-events-title" className="text-h1">
        베팅 이벤트 목록
      </h1>

      {/*
        **잔액 패널이 여기 있었다** (S15P21A503-661 에서 걷어냈다). 헤더 자산 칩과 **같은
        값**을 그리면서(`pointBalance` 와 `availableForBet` 은 서버가 같은 함수로 계산한다)
        목록을 126px 밀어 카드가 한 화면에 두 장밖에 안 들어왔다. 갱신 방식도 달라서 —
        헤더는 `onBalanceChanged` 를 듣고 여기는 진입 시 한 번만 읽었다 — 베팅하고 돌아오면
        한 화면의 두 숫자가 어긋날 수 있었다. 충전 진입점은 헤더 칩으로 옮겼다.
      */}

      {/*
        걸려 있는 조건을 칩으로 되비춘다. **바를 보지 않고도 무엇이 걸렸는지** 알아야 한다 —
        키워드는 스크롤을 내리면 입력창이 화면 밖으로 나가고, 날짜는 두 칸을 각각 읽어야
        범위를 알 수 있다.

        🔴 **조건이 없어도 줄은 자리를 지킨다** (S15P21A503-712). 예전에는 칩이 없으면 줄을
        통째로 접었는데, 그러면 검색어를 치는 도중 디바운스가 끝나는 순간 칩이 생기면서
        **조건 바가 30px 아래로 내려간다** — 방금 손을 올려 둔 칸이 손 아래에서 움직이고,
        칩을 `×` 로 지우면 반대로 튀어 오른다. 조건을 이리저리 바꿔 보는 화면이라 그 흔들림이
        조건을 바꿀 때마다 반복됐다.

        접었던 이유는 "빈 줄이 조건 바를 포인트 카드에서 떼어 놓는다" 였다. 그 포인트 카드는
        위 주석대로 `-661` 에서 걷어냈다 — **떼어 놓을 대상이 없어졌고 흔들림만 남았다.**

        `min-h` 는 칩 한 줄 높이다: `text-body-sm` 의 줄높이 22px + `py-1` 위아래 8px.
        칩이 두 줄로 넘치면 그때는 밀린다 — 조건 셋을 다 걸어야 나오는 경우라, 두 줄치를
        미리 비워 두면 흔한 쪽(조건 하나)에서 빈 자리가 너무 커진다.
      */}
      <div className="mt-6 flex min-h-[1.875rem] flex-wrap items-center gap-2">
        {chips.map((chip) => (
          <span
            className="inline-flex items-center gap-1.5 rounded-full bg-lime px-3 py-1 text-body-sm font-medium text-navy"
            key={chip.key}
          >
            {chip.label}
            <button
              aria-label={`${chip.label} 조건 해제`}
              className="rounded-full leading-none outline-none hover:text-navy-l1 focus-visible:ring-3 focus-visible:ring-navy"
              onClick={chip.clear}
              type="button"
            >
              <span aria-hidden="true">×</span>
            </button>
          </span>
        ))}

        {/*
          정렬 (사용자 지시로 조건 바에서 여기로 올라왔고, 드롭다운에서 라디오가 됐다).

          **이 자리가 조건 바의 폭을 하나도 안 먹는다.** 컨트롤이 여덟이 되면서 1140px 아래에서
          조건 바가 두 줄로 갈라졌는데, **검색창을 아무리 줄여도 한 줄이 안 됐다** — 검색창 뺀
          컨트롤 합(862.8px)과 간격(56px)만으로 이미 조건 바 안쪽(882px)을 넘었기 때문이다.
          `flex` 는 줄을 먼저 나누고 `grow` 는 **나뉜 줄 안에서만** 남는 폭을 나눠 주므로, 줄이
          갈린 뒤에는 첫 줄에 여유가 생겨 검색창이 오히려 다시 커진다. 칩 줄은 왼쪽이 비어 있어
          공짜다.

          **자리만의 이유도 있다.** 조건 바는 전부 *거르는* 것이고 정렬은 거르지 않는다 — 그래서
          `chips` 도 정렬만 뺀다. 칩(걸린 조건)과 나란히 두면 *"무엇이 걸렸고 어떤 순서인가"* 가
          한 줄에서 읽힌다.

          **드롭다운이 아니라 라디오인 이유**: 선택지가 둘뿐이라 펼칠 것이 없다. 클릭 한 번이면
          되고 고르지 않은 쪽도 보인다.

          `fieldset`/`legend` 로 묶어 진짜 라디오 그룹이 된다 — 화살표 키로 넘어가고 스크린
          리더가 "정렬" 을 먼저 읽는다. `input` 은 `sr-only peer` 로 숨기고 옆 `span` 이
          `peer-checked:` 로 모양을 받는다.

          🔴 **칩이 없어도 이 줄은 자리를 지킨다**(S15P21A503-712). 이제는 이 라디오가 늘 있어
          줄이 접힐 일 자체가 없다.
        */}
        <fieldset className="ml-auto flex items-center gap-1 rounded-lg bg-n-50 p-1">
          <legend className="sr-only">정렬</legend>
          {SORT_OPTIONS.map((option) => (
            <label key={option.label}>
              <input
                checked={sort === option.value}
                className="sr-only peer"
                name="public-event-sort"
                onChange={() => applyCondition(() => setSort(option.value))}
                type="radio"
                value={option.value}
              />
              <span className={SORT_SEGMENT}>{option.label}</span>
            </label>
          ))}
        </fieldset>
      </div>

      {/*
        조건 바 (S15P21A503-574). **거르는 것만 한 상자에 있다** — 같은 쿼리를 만드는 것들이라
        화면에서도 한 덩어리여야 한다. 정렬은 거르지 않으므로 아래 건수 줄로 내려갔다.

        좁은 폭에서는 `flex-wrap` 으로 줄이 나뉜다. 키워드 칸만 `grow` 를 줘서 남는 폭을
        먹는다 — 제목이 긴 검색어를 치는 칸이라 가장 넓어야 할 자리다.
      */}
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-n-100 bg-n-0 p-2">
        <label className="sr-only" htmlFor="public-event-keyword">
          궁금한 경기 검색
        </label>
        <input
          /*
            `grow` 에 상한을 둔다. 상한이 없으면 넓은 화면에서 이 칸이 남는 폭을 전부 먹어,
            **뒤따르는 드롭다운 셋이 오른쪽 끝으로 밀려난다** — 조건 바가 한 덩어리로 안
            읽히고 눈이 좌우로 크게 움직인다. 좁은 화면에서는 상한에 닿지 않아 예전처럼
            한 줄을 다 쓴다.
          */
          /*
            🔴 **`basis-28` 이 핵심이다** (사용자 지시: 창이 좁아지면 이 칸이 먼저 줄어들 것).

            `min-w-40` 만 있던 전에는 창을 줄여도 **이 칸은 그대로고 다른 칸이 아래로 내려갔다.**
            flex 가 줄바꿈을 정할 때 보는 것은 **`flex-basis`(여기서는 `auto` = input 의 기본
            내용 폭 ≈ 259px)** 이고, `min-width` 는 *이미 만들어진 줄 안에서* 줄어드는 하한일
            뿐이기 때문이다. 줄이 갈리고 나면 첫 줄에 여유가 생겨 `grow` 가 이 칸을 오히려 다시
            키운다.

            기준 폭을 112px 로 낮추면 줄바꿈 계산이 그 값을 쓰고, 남는 폭은 `grow` 가 도로
            채운다 — **넓은 화면의 모양은 그대로이고 좁아질 때만 이 칸이 준다.**
            `min-w-28` 은 그 아래로는 안 줄고 차라리 줄을 나누라는 뜻이다.
          */
          className={`${CONTROL} min-w-28 max-w-xs grow basis-28`}
          id="public-event-keyword"
          /*
            길이를 여기서 막는다. BE 상한(200자)을 넘겨 보내면 400 이 나 목록이 통째로
            오류 화면이 된다 — 검색어가 길었을 뿐인데 화면이 죽을 이유가 없다.
          */
          maxLength={KEYWORD_MAX_LENGTH}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="궁금한 경기를 검색해 보세요"
          type="search"
          value={keyword}
        />

        {/*
          경기일 범위. **`startsAt` 기준**이라 카드에 찍힌 날짜와 같은 축이다.
          한쪽만 골라도 된다 — BE 가 단독 하한·단독 상한을 받는다.
        */}
        <label className="sr-only" htmlFor="public-event-from">
          경기 시작일
        </label>
        <input
          className={CONTROL}
          id="public-event-from"
          onChange={(event) => applyCondition(() => setFrom(event.target.value))}
          type="date"
          value={from}
        />
        <span aria-hidden="true" className="text-body-sm text-n-400">
          ~
        </span>
        <label className="sr-only" htmlFor="public-event-to">
          경기 종료일
        </label>
        <input
          className={CONTROL}
          id="public-event-to"
          onChange={(event) => applyCondition(() => setTo(event.target.value))}
          type="date"
          value={to}
        />

        {/*
          팀 (S15P21A503-631 → -811 에서 홈/원정을 버렸다). **검색어 칸의 단축키**라,
          고르면 위 입력창에 팀명이 들어간다. 그래서 칩도 `검색어 "한화"` 하나로 뜬다 —
          실제로 검색어이기 때문이다.

          값이 `keyword` 에서 파생되므로 검색어를 직접 고치면 이 드롭다운도 함께 움직인다.
        */}
        <div className={TEAM_GROUP}>
          {/*
            팀 1 (S15P21A503-811). **어느 쪽이 홈인지 묻지 않는다** — 하나만 고르면 그 팀의
            홈·원정이 모두 걸리고, 둘을 고르면 조회가 두 방향을 다 물어본다.

            🔴 **화면 문구가 두 칸 모두 `팀 전체` 다.** 번호를 화면에 쓰면 순서에 뜻이 있는
            것처럼 읽히는데 실제로는 없다 — 어느 칸에 넣든 결과가 같다. 낭독기 라벨만
            번호로 가른다.

            🔴 **옵션 글자가 `label`(`한화 이글스`)이 아니라 `value`(`한화`)다**
            (S15P21A503-645). 셀렉트 폭은 **가장 긴 옵션**에 맞춰지므로 정식명을 쓰면 드롭다운
            둘이 72px 을 더 먹고, 구장 입력창이 들어온 만큼 조건 바가 더 일찍 두 줄이 된다.
            **`KBO_TEAMS` 는 안 건드린다** — 공용 상수라 다른 화면까지 바뀐다. 이 화면에서만
            짧게 그린다.

            보내는 값도 `value`(축약명)다(`buildTeamQuery`). BE 제목의 팀 이름이 축약명이라
            그래야 걸린다.
          */}
          <label className="sr-only" htmlFor="public-event-team-1">
            팀 1
          </label>
          <select
            className={GROUPED_CONTROL}
            id="public-event-team-1"
            style={SELECT_ARROW}
            onChange={(event) => applyTeamPair(event.target.value, selectedSecond)}
            value={selectedFirst}
          >
            <option value="">팀 전체</option>
            {KBO_TEAMS.filter((team) => team.value !== selectedSecond).map((team) => (
              <option key={team.value} value={team.value}>
                {team.value}
              </option>
            ))}
          </select>

          {/*
            맞대결 표시 (S15P21A503-811). 전에 `⇄` 버튼이 있던 자리다.

            🔴 **빈자리로 두지 않는다.** 두 드롭다운의 화면 문구가 `팀 전체` 로 같아지는데,
            가운데 글자가 없으면 **같은 칸이 왜 둘인지** 화면이 설명하지 못한다. 검색창에
            들어가는 글자(`한화 vs 롯데`)와 모양이 같아서, 드롭다운과 검색창이 같은 것을
            말한다는 것도 눈으로 이어진다.

            장식이라 `aria-hidden` 이다 — 두 칸의 뜻은 위아래 `sr-only` 라벨이 전한다.
          */}
          <span aria-hidden="true" className="px-1 text-body-sm text-n-400">
            vs
          </span>

          {/*
            팀 2 (S15P21A503-811). 팀 1 과 **역할이 같다** — 순서에 뜻이 없다.
          */}
          <label className="sr-only" htmlFor="public-event-team-2">
            팀 2
          </label>
          <select
            className={GROUPED_CONTROL}
            id="public-event-team-2"
            style={SELECT_ARROW}
            onChange={(event) => applyTeamPair(selectedFirst, event.target.value)}
            value={selectedSecond}
          >
            <option value="">팀 전체</option>
            {KBO_TEAMS.filter((team) => team.value !== selectedFirst).map((team) => (
              <option key={team.value} value={team.value}>
                {team.value}
              </option>
            ))}
          </select>
        </div>

        {/*
          구장 (S15P21A503-645). **상태 바로 앞**이다 (2026-09-17 지시).

          🔴 **입력창이 아니라 드롭다운이다.** 처음에는 검색창 옆 입력칸으로 만들었는데
          *"검색창이 왜 둘이냐"* 는 지적을 받았다. 합칠 수는 없다 — `q` 는 제목만 보고 구장은
          경기 조인인데 BE 에서 **AND 로 묶여** 같은 값을 양쪽에 보내면 항상 0건이다. 그래서
          입력칸을 늘리는 대신 **고르는 칸**으로 바꿨다. 치는 칸은 검색창 하나로 돌아온다.

          고정 목록이라 **없는 말을 쳐서 오류 없이 0건을 만나는 일**도 없어진다 — 입력창 시절
          `부산` 이 그랬다(저장값이 `사직야구장` 이라 `사직` 으로 쳐야 했다).

          ⚠️ 검색창 하나로 되돌리려면 BE 가 `q` 범위를 구장까지 넓혀 줘야 한다. 그날이 오면
          이 칸을 통째로 지우면 된다.
        */}
        <label className="sr-only" htmlFor="public-event-stadium">
          구장
        </label>
        <select
          className={CONTROL}
          id="public-event-stadium"
          style={SELECT_ARROW}
          onChange={(event) => applyCondition(() => setStadium(event.target.value))}
          value={stadium}
        >
          <option value="">구장 전체</option>
          {STADIUM_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>

        <label className="sr-only" htmlFor="public-event-status">
          이벤트 상태
        </label>
        <select
          className={CONTROL}
          id="public-event-status"
          style={SELECT_ARROW}
          onChange={(event) =>
            applyCondition(() => setStatus(event.target.value as BettingEventStatus | ''))
          }
          value={status}
        >
          <option value="">상태 전체</option>
          {BETTING_EVENT_STATUSES.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </select>

        {/*
          참여 여부 (S15P21A503-638). **상태 필터 바로 옆**이다 — 둘 다 *"지금 이 경기가
          나에게 어떤가"* 를 묻고, 홈·원정·날짜는 *"어떤 경기인가"* 라 결이 다르다.

          🔴 **비로그인이면 그리지 않는다.** 서버가 조회자를 모르면 거를 수 없고, 실어 보내면
          400 이다. 컨트롤이 없으면 사용자가 만들 방법도 없다.

          `loading` 에도 그리지 않는다. 세션이 확인되면 나타나면서 조건 바가 한 번 재배치되는데,
          `flex-wrap` 이라 다른 칸이 밀리는 정도다. 자리를 미리 비워 두면 **비로그인 사용자에게는
          영영 빈 칸**이 남는다.

          🔴 **숨기는 것으로 끝내지 않는다** — 로그아웃 시 값도 내린다. 위 effect 참고.
        */}
        {authStatus === 'authenticated' && (
          <>
            <label className="sr-only" htmlFor="public-event-mine">
              참여 여부
            </label>
            <select
              className={CONTROL}
              id="public-event-mine"
              style={SELECT_ARROW}
              onChange={(event) =>
                applyCondition(() => setMine(event.target.value as MineFilter | ''))
              }
              value={appliedMine}
            >
              <option value="">참여 전체</option>
              <option value="unplaced">{MINE_LABELS.unplaced}</option>
              <option value="placed">{MINE_LABELS.placed}</option>
            </select>
          </>
        )}
      </div>

      {/*
        건수. **`totalElements` 다** — S15P21A503-571 이 지운 `최신 이벤트 N개` 는 현재 쪽의
        배열 길이라 서버에 42건이 있어도 8이라고 말하던 값이었다. 조건 바가 생긴 지금은
        "걸러진 결과가 몇 건인가" 가 판단에 쓰이므로 되살린다.
      */}
      {result !== null && (
        <p className="mt-3 text-body-sm text-n-400">
          <span className="text-metric-sm tabular-nums text-navy">{result.totalElements}</span>
          건의 이벤트가 있어요
        </p>
      )}

      <div className="mt-4" aria-live="polite">
        {/*
          뒤집힌 기간. 조회를 아예 보내지 않으므로 여기서만 말해 준다 — 보내면 BE 가 400 을
          내고, 같은 문제가 "이벤트 목록을 불러오지 못했습니다" 라는 **고칠 수 없어 보이는
          문구**로 바뀐다.
        */}
        {dateRangeInvalid && (
          <div className="rounded-lg border border-failed bg-failed-bg p-6 text-center">
            <p className="text-body-sm text-failed">시작일이 종료일보다 뒤예요.</p>
            <p className="mt-1 text-body-sm text-failed">기간을 다시 골라 주세요.</p>
          </div>
        )}
        {!dateRangeInvalid && !result && !error && (
          <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
        )}
        {error && (
          <div className="rounded-lg border border-failed bg-failed-bg p-6 text-center">
            <p className="text-body-sm text-failed">{error.message}</p>
            {error.requestId === undefined ? null : (
              <p className="mt-1 break-all text-body-sm text-failed">
                오류 번호: {error.requestId}
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                setResult(null)
                setError(null)
                setRetryCount((count) => count + 1)
              }}
              className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            >
              다시 시도
            </button>
          </div>
        )}
        {result?.items.length === 0 && (
          /*
            문구를 갈라 쓴다. 조건을 걸어 0건인데 "공개된 이벤트가 없습니다" 라고 하면
            사실과 다르다 — 이벤트는 있고 그 조건에 맞는 것이 없을 뿐이다.

            판단 기준이 `status` 하나에서 **칩 유무**로 바뀌었다. 조건이 넷이 됐으므로
            상태만 보면 검색어로 0건이 났을 때 "공개된 이벤트가 없습니다" 가 뜬다.
          */
          <div className="rounded-lg border border-dashed border-n-400 bg-n-0 py-12 text-center">
            <p className="text-body-sm font-medium text-n-500">
              {chips.length === 0 ? '현재 공개된 이벤트가 없어요.' : '조건에 맞는 이벤트가 없어요.'}
            </p>
            <p className="mt-1 text-body-sm text-n-400">
              {chips.length === 0
                ? '새로운 이벤트가 열리면 이곳에 표시돼요.'
                : '검색어나 기간을 바꿔 보세요.'}
            </p>
          </div>
        )}
        {result && result.items.length > 0 && (
          <>
            <ul className="space-y-3">
              {result.items.map((event) => (
                <li key={event.id}>
                  <BettingEventCard event={event} hot={event.id === hotId} now={now} />
                </li>
              ))}
            </ul>

            {/* 한 쪽뿐이면 내지 않는다. 늘 비활성인 버튼 두 개는 알려 주는 것이 없다. */}
            {result.totalPages > 1 && (
              <nav
                aria-label="이벤트 목록 쪽 이동"
                className="mt-6 flex items-center justify-center gap-3"
              >
                <button
                  className={PAGE_BUTTON}
                  disabled={page <= 1}
                  onClick={() => goToPage(page - 1)}
                  type="button"
                >
                  이전
                </button>
                <p aria-live="off" className="text-body-sm tabular-nums text-n-500">
                  {page} / {result.totalPages} 쪽
                </p>
                <button
                  className={PAGE_BUTTON}
                  disabled={page >= result.totalPages}
                  onClick={() => goToPage(page + 1)}
                  type="button"
                >
                  다음
                </button>
              </nav>
            )}
          </>
        )}
      </div>
    </section>
  )
}
