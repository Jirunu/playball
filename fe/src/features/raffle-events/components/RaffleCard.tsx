import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { formatDateTime, formatGameDateTime, remainingTime } from '@/app/datetime'
import { raffleDetailPath, raffleResultPath } from '@/app/routePaths'
import { formatMileage } from '@/features/raffle-events/lib/formatMileage'
import type { SeenResult } from '@/features/raffle-events/lib/resultSeen'
import type { RaffleEvent } from '@/features/raffle-events/model/types'

import RaffleResultStamp from './RaffleResultStamp'
import RaffleStatusChip from './RaffleStatusChip'

type RaffleCardProps = {
  event: RaffleEvent
  /**
   * 지금 시각. **카드가 직접 `Date.now()` 를 부르지 않는다** — 카드마다 부르면 한 화면에
   * 타이머가 20개 생기고 값도 미세하게 어긋난다. 목록이 하나 돌려 내려 준다
   * (`BettingEventCard` 와 같은 방식).
   */
  now: number
  /**
   * 이 이벤트의 결과를 이미 봤다면 그때 본 내용 (S15P21A503-866). 안 봤으면 `undefined`.
   *
   * **카드가 직접 `localStorage` 를 읽지 않는다** — `now` 와 같은 이유다. 목록이 한 번 읽어
   * 내려 주면 카드가 20개여도 읽기는 한 번이다.
   */
  seenResult?: SeenResult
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
  seenResult: SeenResult | undefined,
): { node: ReactNode; tone: string } | null {
  if (beforeOpen) return { node: '곧 응모가 열려요', tone: PANEL_MUTED }

  /*
    결과를 이미 본 이벤트에는 **결과를 쓴다** (S15P21A503-866). 스티커가 떨어져 나간 자리이고,
    사용자가 이 카드에서 알고 싶은 것은 이제 "가서 봐라" 가 아니라 됐나 안 됐나다.

    🔴 **참여하지 않았으면 결과를 말하지 않는다.** 미참여자에게 `아쉽게 안 됐어요` 는 거짓이다
    — 아래로 흘려보내 평소 문구(끝난 이벤트면 아무것도 안 그린다)를 쓴다.

    ⚠️ 이 값은 **결과 페이지에서 본 것을 적어 둔 것**이다. 목록 응답에는 당락이 없다
    (`model/types.ts`). 그래서 본 적 없는 사용자에게는 여기까지 오지 않는다.
  */
  if (seenResult !== undefined && seenResult.isEntered) {
    if (seenResult.isWinner) {
      const prize = seenResult.prizeName === null ? '당첨됐어요!' : `당첨 — ${seenResult.prizeName}`
      return { node: `🎉 ${prize}`, tone: PANEL_ACTION }
    }
    return { node: '아쉽게 안 됐어요.', tone: PANEL_MUTED }
  }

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

/** 쌓인 응모권. 0 에 `0장이 쌓였어요` 라고 쓰지 않는다 — 한국어로 어색하다. */
function totalEntriesLine(event: RaffleEvent): string {
  if (event.totalEntries === 0) return '아직 쌓인 응모권이 없어요.'

  return `총 응모권 ${event.totalEntries.toLocaleString('ko-KR')}장이 쌓였어요.`
}

export default function RaffleCard({ event, now, seenResult }: RaffleCardProps) {
  const beforeOpen = isBeforeOpen(event, now)
  const panel = panelLine(event, beforeOpen, seenResult)

  /*
    🔴 **두 값을 여기서 함께 만든다** (S15P21A503-866). 원래 `showResult` 하나가 셋(스티커·
    목적지·마감 시각 줄)을 갈랐고, `-718` 이 *"여러 곳에서 각자 판정하면 스티커를 보여주면서
    상세로 보내는 카드가 생긴다"* 며 하나로 모은 자리다. 스티커만 조건이 달라져 둘로 나뉘는데,
    **같은 자리에서 나란히** 만들어 그 어긋남이 다시 생기지 않게 한다.

    ⚠️ **참여 여부를 보지 않는다** (S15P21A503-727). 당첨자 명단은 원래 공개이고 결과 화면은
    비로그인도 보게 설계돼 있다 — 추첨이 끝났으면 누구에게나 보여줄 것이 있다.

    🔴 **`CLOSED`(마감·추첨 전)는 넣지 않는다.** 결과 API 가 409 라 "아직 추첨 전이에요"
    안내만 보이는 막다른 길이 된다.
  */
  const drawn = event.status === 'DRAWN'
  /*
    스티커는 **아직 안 본 사람에게만** 붙는다. 본 뒤에도 목적지는 그대로 결과 화면이다 —
    "가서 봐라" 라는 부름만 거두는 것이지, 갈 곳이 바뀌는 것이 아니다.
  */
  const showStamp = drawn && seenResult === undefined

  return (
    /*
      카드 전체가 링크다. 포커스 링은 바깥 Link 가 받는다.

      베팅 카드는 비율 칸이 각자 링크라 카드를 감쌀 수 없어서 투명한 면을 까는 방법
      (stretched link)을 쓰는데, **응모 카드에는 안쪽 링크가 없어 그럴 이유가 없다.**
    */
    <Link
      /*
        추첨이 끝난 카드는 결과로 간다 (S15P21A503-718, -727). 그 카드에서 상세로 갈 방법은
        없어지는데, 추첨이 끝난 이벤트의 상세에 남은 정보는 결과 페이지가 더 많이 보여준다.
      */
      to={drawn ? raffleResultPath(event.id) : raffleDetailPath(event.id)}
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

        {showStamp ? <RaffleResultStamp /> : null}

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
          {showStamp ? null : (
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
