import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { formatDateTime, formatGameDateTime, remainingTime } from '@/app/datetime'
import { raffleDetailPath, raffleResultPath } from '@/app/routePaths'
import { formatMileage } from '@/features/raffle-events/lib/formatMileage'
import type { RaffleEvent } from '@/features/raffle-events/model/types'

import RaffleStatusChip from './RaffleStatusChip'

type RaffleCardProps = {
  event: RaffleEvent
  /**
   * 지금 시각. **카드가 직접 `Date.now()` 를 부르지 않는다** — 카드마다 부르면 한 화면에
   * 타이머가 20개 생기고 값도 미세하게 어긋난다. 목록이 하나 돌려 내려 준다
   * (`BettingEventCard` 와 같은 방식).
   */
  now: number
}

/**
 * 아직 열리지 않은 이벤트인가.
 *
 * 서버 `status` 판정에 `opensAt` 이 들어가지 않아서, **시작 전 이벤트도 `OPEN` 으로 온다**
 * (`model/types.ts` 주석). 그래서 서버 값만 그리면 `9/18 오픈` 이라고 써 놓고 칩은
 * `진행 중` 이라고 말하는 카드가 된다 — 판정해서 칩까지 함께 바꾼다.
 */
function isBeforeOpen(event: RaffleEvent, now: number): boolean {
  if (event.status !== 'OPEN') return false

  const opensAt = new Date(event.opensAt).getTime()
  return !Number.isNaN(opensAt) && opensAt > now
}

/**
 * 시작 전 안내. **왼쪽 위 모서리에 띄운다** (S15P21A503-692).
 *
 * 전에는 상태 칩 아래에 세로로 달려 있어 그 카드만 오른쪽 위가 한 줄 길었다. 베팅 카드가
 * `HOT` 태그에 쓰는 자리를 그대로 빌리면 **줄 하나를 쓰지 않고** 같은 정보를 넣는다.
 *
 * ⚠️ 색은 중립이다. `HOT_TAG` 의 붉은 면을 쓰지 않는다 — 시작 전은 경고가 아니고, 이 카드에
 * 붉은 것은 마감 임박 하나로 족하다.
 */
const OPEN_SOON_TAG = 'rounded-full bg-n-50 px-2 py-0.5 text-body-sm font-medium text-n-500'

/**
 * 가운데 패널. 베팅 카드의 **비율 바 자리**다.
 *
 * 🔴 **여기 놓는 것은 "내 상태와 다음 행동" 이다** (S15P21A503-692). 처음에는 단가를 놓았는데,
 * 단가는 카드를 열 장 늘어놓아도 바뀌지 않는 **스펙**이라 가장 큰 면을 쓸 값이 아니다.
 * 사용자가 이 카드에서 실제로 결정하는 것은 **넣을까 / 더 넣을까** 하나다.
 */
const PANEL_ACTION =
  'mt-3 rounded-md bg-navy-l2/20 px-3 py-2 text-center text-body-sm font-medium text-navy'

/** 아직 넣을 수 없거나 이미 끝난 이벤트. 같은 자리를 중립색으로 쓴다. */
const PANEL_MUTED = 'mt-3 rounded-md bg-n-50 px-3 py-2 text-center text-body-sm text-n-500'

/** 남은 시간이 12시간 미만일 때의 글자색. 글자로도 급함이 드러나므로 색만으로 전달하지 않는다. */
const URGENT_TEXT = 'text-failed'
const CALM_TEXT = 'text-n-400'

/**
 * 마감 줄. 카드 오른쪽 아래에 둔다.
 *
 * | 상태 | 내용 |
 * |---|---|
 * | 진행 중 | `응모 마감까지 2일 3시간 12분` — 실시간으로 줄어든다 |
 * | 그 외 | `응모 마감 2026. 9. 20. 오후 3:26` |
 *
 * 마감·추첨 완료에는 "남은 시간" 이라는 것이 없다. 그렇다고 줄을 비우면 카드 높이가
 * 달라지므로, 같은 성격(마감 정보)인 절대 시각을 같은 자리에 둔다.
 *
 * 🔴 **기준은 `closesAt` 이다.** 베팅은 `displayClosesAt`(막판 베팅을 체인에 밀어 넣는 여유
 * 구간을 뺀 시각)을 세지만, 응모는 체인을 거치지 않아 그 구간 자체가 없다.
 */
function timingLine(event: RaffleEvent, now: number): string {
  const closedAtText = `응모 마감 ${formatDateTime(event.closesAt)}`
  if (event.status !== 'OPEN') return closedAtText

  const left = remainingTime(event.closesAt, now)

  /*
    ⚠️ 카운트다운이 0이 되어도 `status` 를 뒤집지 않는다 (코드 규칙 6). 프론트가 자기 시계로
    서버 상태를 앞질러 판정하면, 서버는 아직 받는 응모를 화면만 닫아 버린다.

    읽을 수 없는 시각에는 남은 시간을 꾸며 내지 않고 원본을 그대로 보여 준다.
  */
  if (left.kind === 'unreadable') return closedAtText
  if (left.kind === 'closed') return '응모 마감 시각이 지났어요'

  return `응모 마감까지 ${left.duration}`
}

function isUrgent(event: RaffleEvent, now: number): boolean {
  if (event.status !== 'OPEN') return false

  const left = remainingTime(event.closesAt, now)
  return left.kind === 'remaining' && left.urgent
}

/**
 * 내 응모권 수. **숫자만 키운다** — 이 문장에서 사용자가 찾는 값은 그 하나다.
 * 목록 머릿수(`진행 중 이벤트 1개`)와 같은 방법이다.
 */
function MyEntryCount({ count }: { count: number }) {
  return <span className="text-metric-sm tabular-nums">{count.toLocaleString('ko-KR')}</span>
}

/**
 * 가운데 패널에 쓸 문구와 색.
 *
 * | 상태 | 내 응모권 | 문구 |
 * |---|---|---|
 * | 진행 중 | 1장 이상 | `내 응모권 N장이 들어있어요. 더 넣어서 당첨 확률을 높여요! 추가 응모하기 →` |
 * | 진행 중 | 0·모름 | `응모 참여하기 →` |
 * | 시작 전 | — | `곧 응모가 열려요` |
 * | 마감·추첨 완료 | 1장 이상 | `내 응모권 N장이 들어있어요.` |
 * | 마감·추첨 완료 | 0·모름 | 없음 (패널을 그리지 않는다) |
 *
 * ⚠️ **`추가 응모하기 →` 는 링크가 아니다.** 카드 전체가 이미 상세로 가는 `<Link>` 라
 * 안에 링크를 또 두면 HTML 규칙 위반이고 키보드·낭독기에서 깨진다. 목적지도 같다.
 *
 * 🔴 **`null`(비로그인)과 `0`(로그인했고 안 넣음)을 뭉개지 않는다** — 다만 **두 경우에 같은
 * 것을 보여주는 자리는 있다.** 진행 중이면 둘 다 `응모 참여하기` 인데, 이 문구는 내가 몇 장
 * 넣었는지를 **주장하지 않는다.** 끝난 이벤트에서 아무것도 안 그리는 이유도 같다 — 거기서
 * 할 수 있는 말(`참여하지 않았어요`)은 비로그인에게 거짓이 된다.
 *
 * "더 넣어서 당첨 확률을 높여요" 를 **넣은 사람에게만** 쓴다. 응모는 여러 번 넣을 수 있다는
 * 것이 이 도메인에서 가장 안 알려진 규칙이고, 이미 한 번 넣어 본 사람이 그 말을 들을 자리에
 * 있다.
 */
function panelLine(
  event: RaffleEvent,
  beforeOpen: boolean,
): { node: ReactNode; tone: string } | null {
  if (beforeOpen) return { node: '곧 응모가 열려요', tone: PANEL_MUTED }

  const mine = event.myEntries
  const mineNode =
    mine === null || mine === 0 ? null : (
      <>
        내 응모권 <MyEntryCount count={mine} />
        장이 들어있어요.
      </>
    )

  if (event.status !== 'OPEN') {
    return mineNode === null ? null : { node: mineNode, tone: PANEL_MUTED }
  }

  if (mineNode === null) return { node: '응모 참여하기 →', tone: PANEL_ACTION }

  return {
    node: (
      <>
        {mineNode} 더 넣어서 당첨 확률을 높여요!{' '}
        <span className="whitespace-nowrap underline underline-offset-4">추가 응모하기 →</span>
      </>
    ),
    tone: PANEL_ACTION,
  }
}

/**
 * 추첨이 끝났고 **내가 응모권을 넣었는가.**
 *
 * 🔴 **`null`(비로그인)과 `0`(로그인·미참여)을 둘 다 뺀다.** 비로그인에게는 "참여했다" 고
 * 말할 근거가 없고, 안 넣은 사람에게 남의 당첨자 명단을 권할 이유가 없다.
 */
function isDrawnAndEntered(event: RaffleEvent): boolean {
  if (event.status !== 'DRAWN') return false

  const mine = event.myEntries
  return mine !== null && mine > 0
}

/**
 * `결과 확인` 원형 스티커 (S15P21A503-718).
 *
 * ## 붙이는 것이지 자리를 차지하는 것이 아니다
 *
 * 🔴 **카드 레이아웃을 건드리지 않는다.** 흐름에 두면 카드가 한 줄 길어지고 가운데 패널의
 * 문구까지 바꿔야 한다. `absolute` 로 **카드 위에 얹고**, 카드 밖으로 나간 부분은
 * `overflow-hidden` 이 자른다 — 베팅 카드의 `참여 완료` 도장(`PLACED_STAMP`)과 같은 수법이고,
 * 잘린 단면이 오히려 "붙인 것" 처럼 보인다.
 *
 * | 폭 | 지름 | 자리 | 잘리는 쪽 |
 * |---|---|---|---|
 * | 640px 이상 | 224px | `-bottom-16 right-20` | 아래 |
 * | 640px 미만 | 112px | `-bottom-6 -right-5` | 아래 · 오른쪽 |
 *
 * ⚠️ **좁은 화면에서 더 작고 더 오른쪽이다.** 카드 폭이 343px 뿐이라 같은 크기·자리를 쓰면
 * 가운데 정렬한 `총 응모권 N장이 쌓였어요.` 와 상품 이름을 덮는다.
 *
 * ⚠️ **그 도장과 달리 `-z-10` 으로 글자 뒤에 깔지 않는다.** 베팅 카드의 도장은 읽을 필요가
 * 없는 장식이라 뒤에 깔려도 되지만, 이쪽은 `결과 확인 →` 이라는 **라벨**이다. 뒤로 보내면
 * 카드 글자와 포개져 둘 다 못 읽는다(실제로 마감 시각 줄과 겹쳤다). 위에 얹는 대신, 덮이는
 * 마감 시각 줄을 이 카드에서만 빼는 쪽을 택했다(`RaffleCard` 아래쪽).
 *
 * ## 🔴 당첨이라고 말하지 않는다
 *
 * 목록 응답(`RaffleEvent`)에 당락이 없다 — `isWinner` 는 결과 API(`MyRaffleResult`)에만
 * 있다. 스티커가 당첨을 암시하면 **낙첨자에게 거짓**이 된다.
 *
 * ## 스티커는 링크가 아니다
 *
 * 카드 전체가 이미 `<Link>` 다. 대신 **그 카드만 목적지가 결과 페이지**로 바뀐다.
 * `pointer-events-none` 이라 마우스 이벤트도 카드가 받는다.
 */
const RESULT_STAMP =
  'pointer-events-none absolute -bottom-6 -right-5 size-28 -rotate-12 sm:-bottom-16 sm:right-20 sm:size-56'

/**
 * 퍼지는 파문.
 *
 * 🔴 `prefers-reduced-motion` 에서는 **멈추는 것이 아니라 사라진다**(`motion-reduce:hidden`).
 * 멈춘 채로 두면 반투명 원이 겹친 의미 없는 잔상이 남는다. 장식이라 없어져도 원·문구·
 * 목적지가 그대로여서 잃는 정보가 없다. 주기 2.4초 — 기본 1초는 재촉하는 인상이 된다.
 */
const RESULT_STAMP_RING =
  'absolute inset-6 rounded-full bg-lime opacity-60 animate-ping [animation-duration:2.4s] motion-reduce:hidden'

/**
 * 라임 채움에 네이비 글자.
 *
 * 흰 카드 위에서 라임 면이 가장 멀리서 보이고, 겹치는 글자들과도 대비가 남는다 —
 * 네이비 10.53:1 · `n-500` 8.09:1 · `n-400` 4.65:1 로 전부 AA(4.5)를 넘는다.
 *
 * 가로 한 줄이다. 두 줄로 쓰면 윗줄이 불투명한 가운데 패널(`bg-n-50`) 뒤로 숨는다.
 *
 * ⚠️ **`font-medium` 을 쓰지 않는다.** `text-h2` 는 크기뿐 아니라 굵기(700)도 함께 나르는
 * 토큰인데(`--text-h2--font-weight`), `font-medium` 을 같이 걸면 500 이 이겨 **디자인시스템이
 * 제목에 준 굵기가 조용히 사라진다.** 좁은 화면의 `text-body-sm` 에는 굵기 토큰이 없어
 * 양쪽 모두에 `font-bold` 를 명시한다.
 *
 * 🔴 **글자가 원의 기하 중심이 아니라 `보이는` 중심에 온다**(`pb-*`). 원은 아래가 카드 밖으로
 * 잘리므로(224px 중 64px) 가운데 정렬하면 글자가 눈에 32px 아래로 처져 보인다. 아래쪽
 * 패딩으로 잘리는 만큼을 상쇄한다 — 좁은 화면은 24px 이 잘리므로 절반인 12px 만큼.
 */
const RESULT_STAMP_FACE =
  'relative flex size-full items-center justify-center whitespace-nowrap rounded-full bg-lime pb-6 text-body-sm font-bold text-navy sm:pb-16 sm:text-h2'

function ResultStamp() {
  return (
    <span className={RESULT_STAMP}>
      <span aria-hidden="true" className={RESULT_STAMP_RING} />
      <span className={RESULT_STAMP_FACE}>결과 확인 →</span>
    </span>
  )
}

/** 쌓인 응모권. 0 에 `0장이 쌓였어요` 라고 쓰지 않는다 — 한국어로 어색하다. */
function totalEntriesLine(event: RaffleEvent): string {
  if (event.totalEntries === 0) return '아직 쌓인 응모권이 없어요.'

  return `총 응모권 ${event.totalEntries.toLocaleString('ko-KR')}장이 쌓였어요.`
}

export default function RaffleCard({ event, now }: RaffleCardProps) {
  const beforeOpen = isBeforeOpen(event, now)
  const panel = panelLine(event, beforeOpen)

  /* 스티커를 붙일지와 목적지를 **한 값으로** 가른다 (S15P21A503-718). 두 곳에서 각자
     판정하면 스티커를 보여주면서 상세로 보내는 카드가 생긴다. */
  const showResult = isDrawnAndEntered(event)

  return (
    /*
      카드 전체가 링크다. 포커스 링은 바깥 Link 가 받는다.

      베팅 카드는 비율 칸이 각자 링크라 카드를 감쌀 수 없어서 투명한 면을 까는 방법
      (stretched link)을 쓰는데, **응모 카드에는 안쪽 링크가 없어 그럴 이유가 없다.**
    */
    <Link
      /*
        추첨이 끝났고 내가 넣은 카드만 결과로 간다 (S15P21A503-718). 그 카드에서 상세로 갈
        방법은 없어지는데, 추첨이 끝난 이벤트의 상세에 남은 정보는 결과 페이지가 더 많이
        보여준다.
      */
      to={showResult ? raffleResultPath(event.id) : raffleDetailPath(event.id)}
      className="block rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
    >
      {/*
        `overflow-hidden` 이 있어야 모서리 뱃지가 카드의 둥근 모서리 밖으로 나오지 않는다.
        `relative` 는 그 뱃지를 모서리에 고정하기 위한 것이다 — 흐름에 두면 가운데 정렬한
        제목을 옆으로 밀어낸다. 여백(`px-4 py-2.5`)도 베팅 카드와 같은 값이다.
      */}
      <article className="relative overflow-hidden rounded-lg border border-n-100 bg-n-0 px-4 py-2.5 hover:border-navy-l2">
        <RaffleStatusChip
          status={event.status}
          beforeOpen={beforeOpen}
          variant="corner"
          openAsAccent
        />

        {showResult ? <ResultStamp /> : null}

        {/*
          🔴 **640px 미만에서는 줄을 그대로 둔다** (`h-7`). 좁은 화면에서는 가운데 정렬한
          제목이 카드 폭을 거의 다 쓰기 때문에, 태그를 왼쪽 위에 띄우면 제목 첫 글자를
          덮는다 — 베팅 카드가 `HOT` 태그에서 겪은 문제다.
        */}
        <div className="flex h-7 items-center sm:h-0">
          {beforeOpen ? (
            <span className={`${OPEN_SOON_TAG} sm:absolute sm:left-4 sm:top-2.5`}>
              {formatGameDateTime(event.opensAt)} 오픈
            </span>
          ) : null}
        </div>

        {/*
          🔴 **제목이 아니라 상품을 크게 쓴다** (S15P21A503-692).

          베팅에서 카드의 정체성은 제목(`8/20 두산 vs 한화`)이지만, 응모에서 사용자가 찾는
          것은 **무엇을 주는가**다. 제목은 관리자 자유 입력이라 `9월 가을야구 기념 응모` 처럼
          상품을 아예 안 말할 수도 있다. 그런 제목을 크게 써 봐야 카드를 고르는 데 쓸모가 없다.

          당첨 인원을 상품 옆에 붙인다 — `직관 티켓 2매 · 당첨 1명` 이 한 덩어리로 읽혀야
          "무엇을 몇 명에게" 가 한 번에 들어온다.
        */}
        <h3 className="break-keep text-center text-h3 text-navy">
          {event.prize.name}
          <span className="font-normal text-n-400"> · 당첨 {event.prize.quantity}명</span>
        </h3>
        {/* 제목은 부제로 내린다. 같은 이벤트를 가리키는 이름이라 지우지는 않는다. */}
        <p className="mt-1 break-keep text-center text-body-sm text-n-400">{event.title}</p>

        {panel === null ? null : <p className={panel.tone}>{panel.node}</p>}

        <p className="mt-2 break-keep text-center text-body-sm tabular-nums text-n-500">
          {totalEntriesLine(event)}
        </p>

        {/*
          아래 줄은 단가(왼쪽)와 마감(오른쪽)이다. 베팅 카드의 `참여 10명` 자리에 단가가
          온다 — 둘 다 **카드를 고르는 데 쓰는 곁가지 수치**이고, 결정에 쓰는 값(내 응모권)은
          가운데 패널로 올라갔다.

          ⚠️ **`break-keep` 이 있어야 한다.** 375px 에서 두 줄이 되는데, 기본 규칙은 한국어를
          글자 단위로 끊어 `23시 / 간` 처럼 깨진다. 어절 단위로 넘긴다.
        */}
        <div className="mt-2 flex items-baseline justify-between gap-3 text-body-sm">
          <p className="break-keep text-n-400">
            응모권 1장 ={' '}
            <span className="font-medium tabular-nums text-n-500">
              {formatMileage(event.entryPrice)} M
            </span>
          </p>
          {/*
            🔴 **스티커가 붙는 카드에서는 마감 시각을 그린다** (S15P21A503-718). 스티커가 이
            자리를 덮어 `응모 마감 2026. 8.` 처럼 잘린 글자만 남는데, 그건 사고처럼 보인다.
            추첨이 끝난 이벤트에서 마감 시각은 카드에서 가장 쓸모가 적은 값이고, 상세·결과
            화면에 그대로 있다.
          */}
          {showResult ? null : (
            <p
              className={`break-keep tabular-nums ${isUrgent(event, now) ? URGENT_TEXT : CALM_TEXT}`}
            >
              {timingLine(event, now)}
            </p>
          )}
        </div>
      </article>
    </Link>
  )
}
