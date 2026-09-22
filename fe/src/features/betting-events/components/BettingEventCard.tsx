import { Link } from 'react-router'
import {
  formatDateTime,
  formatDateTimeSeconds,
  formatGameDateTime,
  remainingTime,
} from '@/app/datetime'
import { eventDetailPath } from '@/app/routePaths'
import { lerp, useValueTransition } from '@/features/betting-events/hooks/useValueTransition'
import { STATUS_LABELS, STATUS_STYLES } from '@/features/betting-events/lib/eventStatus'
import { formatOdds, formatPoolShare } from '@/features/betting-events/lib/odds'
import { teamNameOf } from '@/features/betting-events/lib/optionLabel'
import { settlementResultOf } from '@/features/betting-events/lib/settlementResult'
import { teamColorOf } from '@/features/betting-events/lib/teamColor'
import type { BettingEvent, BettingEventOption } from '@/features/betting-events/model/types'

type BettingEventCardProps = {
  event: BettingEvent
  /**
   * 지금 시각. **카드가 직접 `Date.now()` 를 부르지 않는다** — 카드마다 부르면 한 화면에
   * 타이머가 20개 생기고 값도 미세하게 어긋난다. 목록이 하나 돌려 내려 준다.
   */
  now: number
  /**
   * `HOT` 태그를 붙일지.
   *
   * 🔴 **판정은 목록이 한다.** "인기" 는 카드 한 장만 보고는 알 수 없고, 목록 전체를 견줘야
   * 나오는 값이다. 카드는 받은 대로 그린다.
   */
  hot?: boolean
  /**
   * 마감 두 개(온체인 · 베팅)를 초 단위로 함께 적을지 (S15P21A503-791).
   *
   * 켜면 **마감 줄({@link timingLine})을 {@link CloseTimes} 두 줄로 갈음한다** — 베팅 마감까지
   * 남은 시간과 마감 임박 표시가 같이 사라지고, 대신 두 마감이 초까지 적힌다. 관리자가 두
   * 값의 간격을 읽어야 하는 자리다.
   *
   * 이 카드의 마감 줄({@link timingLine})은 `displayClosesAt` 하나만, 그것도 분까지만
   * 보여준다. 두 값의 간격이 로컬 15초 · 운영 45초라 **관리자가 `11:00` 으로 만든 이벤트가
   * 화면에서 `10:59` 로 읽힌다** — `Intl` 이 초를 버릴 때 내림하기 때문이다. 두 값을
   * 나란히 적으면 1분 어긋난 것이 아니라 여유 구간이라는 것이 보인다.
   *
   * 🔴 **카드가 "관리자인지" 를 묻지 않는다.** `hot` 과 같은 규칙이다 — 판정은 부르는 쪽이
   * 하고 카드는 받은 대로 그린다. 켜는 곳은 `AdminBettingEventCard` 하나뿐이고, 공개
   * 목록(`PublicEventList`)은 넘기지 않아 **기본값이 꺼짐**이다.
   *
   * 사용자 화면에 온체인 마감을 노출하지 않는 것은 팀 결정이다 — 투명성 외에 이득이 없고,
   * 마감이 둘로 보이면 **어디까지 걸 수 있는지**를 매번 판단하게 만든다.
   */
  showCloseTimes?: boolean
}

/**
 * 오른쪽 위 모서리에 붙는 상태 뱃지.
 *
 * 카드와 닿는 모서리(오른쪽 위)는 카드의 둥글기를 그대로 따르고, 반대쪽(왼쪽 아래)만 크게
 * 둥글린다. 음수 여백으로 카드의 `p-4` 를 되돌려 모서리까지 닿게 하고, 카드의
 * `overflow-hidden` 이 삐져나온 부분을 잘라 낸다.
 */
const CORNER_BADGE =
  'absolute right-0 top-0 rounded-tr-lg rounded-bl-full py-2 pl-6 pr-4 text-body-sm font-medium'

/**
 * 베팅 중만 라임이다. **지금 할 수 있는 것 하나만 눈에 띄어야** 하고, 마감·정산·취소는
 * 이미 끝난 일이라 중립색(`STATUS_STYLES`)으로 둔다.
 *
 * 마우스를 올리면 네이비로 뒤집힌다 — 카드 전체가 링크라는 신호다. `group-hover` 를 쓰므로
 * 카드(`article`)에 `group` 이 있어야 한다.
 */
const OPEN_TONE = 'bg-lime text-navy group-hover:bg-navy group-hover:text-n-0'

/**
 * `HOT` 태그. 면을 꽉 채운 붉은 알약이다.
 *
 * ⚠️ 12시간 미만 마감 경고도 붉다. 그쪽은 **글자만** 붉고 이쪽은 **면**이 붉어 갈라지지만,
 * 한 카드에 둘이 같이 뜨면 여전히 붉은 것이 둘이다. 색을 더 벌려야 할 수 있다.
 */
const HOT_TAG = 'rounded-full bg-failed px-2 py-0.5 text-body-sm font-bold text-n-0'

/**
 * `참여 완료` 원형 고무도장 (S15P21A503-579 → -646 에서 모양을 바꿨다).
 *
 * ## 왜 원형이고 왜 카드 뒤로 갔나
 *
 * 앞서는 비율 바 위쪽에 가로로 찍히는 도장이었다. 그 자리를 비우려면 바 위에 80px 짜리
 * 여백이 있어야 했는데, **그 여백이 카드를 한 화면에 한 장밖에 안 보이게 만드는 가장 큰
 * 원인**이었다. 도장을 카드 왼쪽 위 **배경으로** 내리면 그 80px 이 통째로 사라진다.
 *
 * ## 글자 아래에 깔린다
 *
 * 🔴 **`-z-10` 이 동작하려면 카드에 `isolate` 가 있어야 한다.** `position: relative` 만으로는
 * 쌓임 맥락(stacking context)이 안 생겨서, 음수 z-index 가 이 카드가 아니라 **문서 루트를
 * 기준으로** 내려간다. 그러면 도장이 카드의 흰 배경(`bg-n-0`) 뒤로 숨어 아무것도 안 보인다.
 * `isolate` 가 카드를 맥락으로 만들어 "카드 배경 위 · 모든 글자 아래" 에 놓이게 한다.
 *
 * 그래서 도장은 제목·경기 정보와 겹쳐도 글자를 가리지 않는다. **비율 바는 불투명한 면이라
 * 도장을 가린다** — 바에 닿는 부분은 안 보인다.
 *
 * ## 색
 *
 * `n-200`(#C2CCD9) 이다. 레퍼런스는 붉은 도장이지만 **이 카드에 붉은 것은 이미 둘**
 * (HOT 태그 · 마감 임박 문구)이고, 참여 완료는 이미 끝난 사실이라 앞으로 나설 이유가 없다 —
 * 끝난 상태를 중립색으로 두는 `STATUS_STYLES` 와 같은 판단이다.
 *
 * ⚠️ **글자가 도장 위에 겹치는 자리는 대비가 떨어진다.** 네이비 제목은 7.6 으로 넉넉하지만
 * 경기장·일시 줄(`n-400`)이 도장 위에 놓이면 3.3 으로 AA(4.5) 밑이다. 도장을 카드 **왼쪽**에
 * 두고 그 줄들은 가운데 정렬이라 넓은 화면에서는 안 겹치지만, 좁은 화면에서는 겹친다.
 * 더 옅게(`n-100`) 하면 도장이 거의 안 보이고, 더 진하게 하면 겹침이 더 나빠진다.
 *
 * ⚠️ 레퍼런스의 **거친 질감(잉크가 번지고 끊긴 자국)은 재현하지 않았다.** CSS·SVG 로는 안
 * 되고 이미지가 필요한데, 도장 하나 때문에 래스터 자산을 들이는 값이 크다고 봤다.
 */

/**
 * 꼭짓점 다섯 개짜리 별 하나. 중심이 원점이고 바깥 반지름이 1 이다.
 *
 * 좌표는 `-90° + 36°n` 마다 바깥(1)과 안쪽(0.382)을 번갈아 찍은 값이다. 0.382 는 정오각별의
 * 안쪽 반지름 비율이고, 이 값이 아니면 별의 팔 두께가 어긋난다.
 */
const STAR_PATH =
  'M0 -1 L.225 -.309 L.951 -.309 L.363 .118 L.588 .809 L0 .382 L-.588 .809 L-.363 .118 L-.951 -.309 L-.225 -.309 Z'

/**
 * 별이 놓이는 각도(도)와 크기. 위 호와 아래 호에 일곱 개씩이고 **좌우는 비운다** —
 * 글자가 그쪽으로 지나가서 겹치면 둘 다 안 읽힌다.
 *
 * 크기를 6 → 8 → 6 으로 부풀리는 것은 레퍼런스를 따른 것이다. 다 같은 크기면 기계가 찍은
 * 눈금처럼 보인다.
 */
const STARS = [-145, -130, -115, -100, -85, -70, -55, 35, 50, 65, 80, 95, 110, 125].map(
  (degree, index) => ({ degree, size: [6, 7, 8, 8, 8, 7, 6][index % 7] ?? 7 }),
)

/** 별이 놓이는 원의 반지름. 두 안쪽 테두리 사이다. */
const STAR_RADIUS = 79

/**
 * 도장의 자리. 카드 왼쪽 위에서 **밖으로 삐져나가고, 카드의 `overflow-hidden` 이 자른다.**
 * 잘린 단면이 도장을 "찍다 만" 것처럼 보이게 한다.
 *
 * 좁은 화면에서는 작다(`size-56`). 카드 폭이 343px 밖에 안 되어 큰 도장을 그대로 쓰면
 * 카드가 통째로 회색 무늬가 된다.
 */
const PLACED_STAMP =
  'pointer-events-none absolute -left-10 -top-20 -z-10 size-56 -rotate-12 text-n-200 sm:-left-14 sm:-top-26 sm:size-72'

function PlacedStamp() {
  return (
    <svg
      aria-hidden="true"
      className={PLACED_STAMP}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 200 200"
    >
      {/* 바깥 굵은 테두리와 그 안쪽 가는 선 — 레퍼런스의 이중 원이다. */}
      <circle cx="100" cy="100" r="96" strokeWidth="7" />
      <circle cx="100" cy="100" r="87" strokeWidth="3" />
      {/* 안쪽 원. 글자가 이 원을 가로질러 넘어간다. */}
      <circle cx="100" cy="100" r="64" strokeWidth="4" />
      {STARS.map(({ degree, size }) => {
        const radian = (degree * Math.PI) / 180

        return (
          <path
            d={STAR_PATH}
            fill="currentColor"
            key={degree}
            stroke="none"
            transform={`translate(${100 + STAR_RADIUS * Math.cos(radian)} ${100 + STAR_RADIUS * Math.sin(radian)}) scale(${size})`}
          />
        )
      })}
      {/*
        글자만 한 번 더 기울인다. 레퍼런스는 **테두리는 똑바로, 글자만 기울어** 있어서
        손으로 찍은 느낌이 난다.
      */}
      <text
        dominantBaseline="central"
        fill="currentColor"
        fontSize="34"
        fontWeight="800"
        stroke="none"
        textAnchor="middle"
        transform="rotate(-14 100 100)"
        x="100"
        y="100"
      >
        참여완료
      </text>
    </svg>
  )
}

/** 홈 팀 표시. 제목 안에 끼우므로 `inline-flex` 다. */
const HOME_BADGE =
  'ml-1 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-n-100 align-middle text-body-sm font-normal text-n-500'

/**
 * 제목에 홈 표시를 끼운다.
 *
 * 사진처럼 **홈 팀 이름 바로 뒤**에 붙여야 어느 쪽이 홈인지 한눈에 보인다.
 *
 * 🔴 **제목을 다시 조립하지 않는다.** `title` 은 서버가 저장해 둔 값이고, 관리자가 만든
 * 이벤트에서는 자유 입력이라 조립하면 관리자가 쓴 제목이 화면에서 사라진다. 대신 **홈 팀
 * 이름이 제목 안에 실제로 있는지 확인하고**, 있을 때만 그 뒤에 끼운다. 없으면 제목만 쓴다.
 *
 * 🔴 **홈 팀 이름을 `game.homeTeam` 에서 읽는다** (S15P21A503-590). 옵션 라벨이 아니다 —
 * 제목을 만든 값이 곧 `game.homeTeam` 이라 그것으로 찾는 것이 정확하다. 자동 생성분은
 * 지금 라벨도 같은 축약명이라 결과가 같지만(S15P21A503-684), **관리자 수동 생성분은
 * 라벨이 자유 입력**(`한화 이글스 승`)이라 제목과 어긋날 수 있다.
 *
 * **`game === null` 인 수동 생성 이벤트에는 배지가 안 붙는다** — 판정 근거가 없다.
 *
 * `lastIndexOf` 로 찾는다. 홈 팀은 `vs` 뒤, 즉 제목의 마지막 토큰이다.
 */
function TitleWithHomeBadge({ event }: { event: BettingEvent }) {
  const homeName = event.game?.homeTeam ?? null
  const at = homeName === null ? -1 : event.title.lastIndexOf(homeName)

  if (homeName === null || at < 0) return <>{event.title}</>

  const cut = at + homeName.length

  return (
    <>
      {event.title.slice(0, cut)}
      <span aria-hidden="true" className={HOME_BADGE}>
        H
      </span>
      <span className="sr-only"> (홈) </span>
      {event.title.slice(cut)}
    </>
  )
}

/** 남은 시간이 12시간 미만일 때의 글자색. 글자로도 급함이 드러나므로 색만으로 전달하지 않는다. */
const URGENT_TEXT = 'text-failed'
const CALM_TEXT = 'text-n-400'

/**
 * 마감 줄. 카드 오른쪽 아래에 둔다.
 *
 * | 상태 | 내용 |
 * |---|---|
 * | 베팅 중 | `베팅 마감까지 2일 3시간 12분` — 실시간으로 줄어든다 |
 * | 그 외 | `베팅 마감 2026. 10. 2. 오후 5:59` |
 *
 * 마감·정산·취소에는 "남은 시간" 이라는 것이 없다. 그렇다고 줄을 비우면 카드 높이가
 * 달라지므로, 같은 성격(마감 정보)인 절대 시각을 같은 자리에 둔다.
 */
function timingLine(event: BettingEvent, now: number): string {
  const closedAtText = `베팅 마감 ${formatDateTime(event.displayClosesAt)}`
  if (event.status !== 'OPEN') return closedAtText

  const left = remainingTime(event.displayClosesAt, now)

  /*
    ⚠️ 카운트다운이 0이 되어도 `status` 를 뒤집지 않는다 (코드 규칙 6). 프론트가 자기 시계로
    서버 상태를 앞질러 판정하면, 서버는 아직 열어 둔 이벤트를 화면만 닫아 버린다.

    읽을 수 없는 시각에는 남은 시간을 꾸며 내지 않고 원본을 그대로 보여 준다.
  */
  if (left.kind === 'unreadable') return closedAtText
  if (left.kind === 'closed') return '베팅 마감 시각이 지났어요'

  return `베팅 마감까지 ${left.duration}`
}

function isUrgent(event: BettingEvent, now: number): boolean {
  if (event.status !== 'OPEN') return false

  const left = remainingTime(event.displayClosesAt, now)
  return left.kind === 'remaining' && left.urgent
}

/**
 * 돈이 덜 몰린 쪽의 선택지 번호.
 *
 * 🔴 **`poolShareBp` 가 있어야 판정한다.** `oddsBp` 로 역산하지 않는다 — 수수료율을
 * 프론트에 박아야 하고, 무엇보다 두 값의 출처가 다르다(`poolShareBp` 는 DB 집계,
 * `oddsBp` 는 체인이 센 풀). 역산하면 체인 기준 숫자를 DB 기준 비율인 척 보여주게 된다.
 *
 * 반반이면 소수가 없다 — 어느 쪽을 골라도 이득이 같아서 권할 이유가 없다.
 */
function minorityOptionIndex(options: BettingEventOption[]): number | null {
  const [first, second] = options
  if (first?.poolShareBp === undefined || second?.poolShareBp === undefined) return null
  if (first.poolShareBp === second.poolShareBp) return null

  return first.poolShareBp < second.poolShareBp ? first.optionIndex : second.optionIndex
}

/**
 * 비율 바 한 칸. **링크다** — 누르면 그 선택지가 골라진 상태로 상세에 들어간다.
 *
 * 면 색은 **구단 대표색**이다 (S15P21A503-646, `lib/teamColor.ts`). 그전에는 왼쪽이
 * 연네이비 · 오른쪽이 회색이라 카드를 열 장 늘어놓아도 색이 아무것도 알려주지 않았다 —
 * 어느 팀 칸인지는 글자를 읽어야만 알 수 있었다. 색표에 없는 팀은 그 옛 중립색으로
 * 돌아간다. **색을 지어내지 않는다.**
 *
 * `justify-between` 이라 팀 이름과 퍼센트가 칸의 양 끝으로 벌어진다. 오른쪽 칸만
 * `flex-row-reverse` 를 더해 뒤집으므로, 바 전체로 보면 **팀 이름 둘은 바깥 양 끝, 퍼센트
 * 둘은 가운데 경계를 사이에 두고 마주 본다.** 견줄 값 둘을 붙여 놓는 것이 목적이다 —
 * 가운데 정렬이던 때는 값 네 개가 바 가운데 뭉쳐 어느 칸의 값인지 눈이 한 번 더 따라가야
 * 했다.
 */
const SHARE_CELL =
  'flex min-w-0 items-center justify-between gap-2 px-3 py-2 text-body-sm outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-inset'

/**
 * 선택지 두 칸.
 *
 * **비율을 아는 만큼만 그린다.** `poolShareBp` 가 없으면(목록 응답에 아직 없다) 폭을 반반으로
 * 두는 대신 **퍼센트를 쓰지 않는다** — 반반으로 채우면 25:75 인 판을 50:50 으로 오해시킨다.
 *
 * 🔴 **칸마다 링크라 카드를 `<a>` 로 감쌀 수 없다.** 링크 안의 링크는 HTML 규칙 위반이고
 * 키보드·낭독기에서 깨진다. 그래서 카드 전체 클릭은 제목 링크가 깔아 둔 투명한 면이
 * 맡는다(S15P21A503-579) — 이 칸들은 `relative z-10` 으로 그 면 위에 떠서 자기 목적지를
 * 지킨다.
 */
function OptionSplit({ event }: { event: BettingEvent }) {
  /*
    지분이 바뀌면 **직전 값에서** 새 값으로 흐른다 (S15P21A503-813). 폴링이 30초마다 목록을
    갈아끼우므로, 그냥 두면 바가 툭 바뀐다.

    🔴 **훅을 조기 반환보다 먼저 부른다.** 아래 `first === undefined` 반환 뒤에 두면 선택지가
    두 개가 아닌 이벤트에서 훅 개수가 달라져 리액트가 상태를 뒤섞는다.

    🔴 **첫 진입에는 안 움직인다** — `initialFrom` 이 지금 값이다. 상세는 진입 연출이 있지만
    (S15P21A503-653) 목록은 카드가 여덟 장이라, 들어갈 때마다 여덟 개가 한꺼번에 벌어지면
    훑어보기를 방해한다. **값이 실제로 바뀐 폴링에서만** 움직인다.
  */
  const flowTarget = [event.options[0]?.poolShareBp ?? 0, event.options[1]?.poolShareBp ?? 0]
  const { from: flowFrom, progress } = useValueTransition(
    flowTarget,
    flowTarget.join(':'),
    flowTarget,
  )

  const [first, second] = event.options
  if (first === undefined || second === undefined) return null

  const shares = [first.poolShareBp, second.poolShareBp]
  const hasShares = shares.every((share) => share !== undefined)

  /*
    🔴 **한쪽에만 돈이 몰린 판** (S15P21A503-712). 이때 0% 칸을 그리지 않는다.

    아래 `flexGrow` 의 `|| 1` 이 0 을 1 로 바꾸므로 `100 : 0` 은 `10000 : 1` 로 그려진다.
    0% 칸의 폭은 바의 0.01% 인데 **그 안의 글자는 줄지 않는다** — 퍼센트가 `shrink-0` 고
    `SHARE_CELL` 의 `px-3` 도 그대로라, 옆 칸 위로 얹혀 `100.0000%` 처럼 겹쳐 읽혔다.
    값을 보여주려던 타협이 값을 못 읽게 만들고 있었다.

    상세의 `EventOddsPanel` 은 처음부터 `poolShareBp > 0` 인 칸만 그린다. 목록이 그쪽을
    따라간다 — 같은 판을 두 화면이 다르게 그릴 이유가 없다.

    **양쪽 다 0% (참여 0건)는 걸리지 않는다.** 두 번째 조건이 거짓이다. 그 판은 `1 : 1`
    반반에 양쪽 `0.00%` 인 게 사실이고, 폭이 반반이라 겹치지도 않는다.
  */
  const oneSided =
    hasShares && shares.some((share) => share === 0) && shares.some((share) => share !== 0)

  /*
    🔴 **걸 수 있는 경기에서만 누를 수 있다.** 마감·정산·취소에서 칸을 누르면 "그 선택지로
    베팅하기" 로 들어가는데 거기서는 걸 수 없다 — 누를 수 있게 보여 놓고 막는 셈이다.
    그 상태에서는 칸이 그냥 비율 표시다(돈이 어디로 몰렸는지는 끝난 뒤에도 볼 값이다).

    **이미 건 경기도 같다** (S15P21A503-579). 한 경기에 한 번만 걸 수 있어서, 열려 있어도
    내 몫은 끝났다. 링크를 살려 두면 선택지를 고르고 금액을 넣고 지갑 서명까지 한 뒤에야
    409 를 받는다 — 도장은 그 사실을 눈에 알리고, 이 줄이 실제로 길을 막는다.

    `=== true` 로만 막는다. `null`(비로그인)과 `undefined`(칸이 없던 응답)는 "안 걸었다" 가
    아니라 **"알 수 없다"** 이므로 길을 열어 둔다 — 정말 걸었다면 서버가 409 로 막는다.

    상태 판정은 서버 값만 본다. 카운트다운이 0이 되어도 `status` 는 그대로다(코드 규칙 6) —
    여기서 시각으로 한 번 더 막으면 서버가 아직 받는 베팅을 화면이 거부한다.
  */
  const joinable = event.status === 'OPEN' && event.myBetPlaced !== true

  /*
    두 칸 사이의 구분선 색 (S15P21A503-812).

    🔴 **구단색 45쌍 중 15쌍이 인접 대비 1.5 미만이다.** 롯데 vs 두산은 1.02 로 사실상 같은
    색이라, 꽉 채운 두 칸이 한 덩어리로 읽힌다. 네이비 4구단과 빨강 3구단이 서로 뭉치는
    색표의 성질이라 **색표를 고쳐서 풀 수 없다**(구단이 가진 색이다, ADR-0013).

    🔴 **옅은 바에는 흰 선이 안 보인다.** 구단색을 모르는 칸은 `#E0E8F3` · `#EDF1F5` 라
    그 위의 흰 선이 대비 1.1 이다. 그 바도 같은 문제를 갖고 있으므로 어두운 선으로 함께
    고친다 (2026-09-20 결정).

    **한쪽만 구단색인 섞인 바는 흰 선이다.** 진한 칸과 옅은 칸이라 경계가 이미 보인다.

    판정을 칸 루프 밖에서 하는 이유: 고르는 것이 칸의 색이 아니라 **바 하나가 옅은 바인가**
    라서다. 루프 안에서는 옆 칸을 모른다.
  */
  const dividerTone = [first, second].every(
    (option) => teamColorOf(teamNameOf(option.label)) === undefined,
  )
    ? 'divide-n-300'
    : 'divide-n-0'

  return (
    // 여백은 바깥 래퍼가 든다 (S15P21A503-579). 도장이 이 상자의 `overflow-hidden` 에
    // 잘리므로 도장은 래퍼에 붙고, 위로 내미는 만큼의 자리도 래퍼가 마련한다.
    /*
      🔴 **`divide-x` 는 마지막이 아닌 칸의 바깥쪽 테두리다** (S15P21A503-812). Tailwind 4 가
      내는 규칙이 `:where(& > :not(:last-child))` 의 `border-inline-end-width` 라, 실제로
      그려지는 것은 **첫 칸의 오른쪽 테두리**다 (2026-09-20 브라우저에서 확인).

      🔴 **그래서 칸이 하나면 선이 저절로 안 그려진다.** 지분 0 인 칸이 빠지면
      (`oneSided`, S15P21A503-712) 남은 칸이 곧 `:last-child` 라 규칙에 안 걸린다.

      ⚠️ 인덱스로 판정했으면 틀렸다 — 첫 칸이 0% 인 판에서는 살아남는 칸의 `index` 가
      `1` 이라 `index > 0` 조건이 **칸 하나짜리 바에 선을 그린다.**

      폭은 `border-box` 라 2px 이 첫 칸 안쪽에서 빠진다. 바 전체 폭은 그대로 100% 다.
    */
    <div className={`flex divide-x-2 ${dividerTone} overflow-hidden rounded-md`}>
      {[first, second].map((option, index) => {
        /*
          0% 칸을 빼는 자리 (`oneSided` 주석). **걸러 낸 배열을 `map` 하지 않고 `null` 을
          돌려준다** — 아래 `direction` 과 `tone` 폴백이 배열 인덱스에 묶여 있어서다.
          걸러 내면 살아남은 칸이 무조건 `index 0` 이 되어, **오른쪽 팀이 100% 인 판에서
          팀 이름이 왼쪽으로 튄다.**
        */
        if (oneSided && option.poolShareBp === 0) return null

        const teamName = teamNameOf(option.label)
        const teamColor = teamColorOf(teamName)

        /*
          아는 팀은 구단색을 꽉 채우고 흰 글씨를 얹는다. **모르는 팀은 옛 중립색 그대로**다 —
          라벨은 관리자 자유 입력이라 표에 없는 이름이 올 수 있고, 그때 색을 지어내면
          구단색인 척하는 가짜 색이 생긴다.

          호버가 `hover:brightness-95` 인 이유: 배경색이 인라인 `style` 이라 `hover:bg-*`
          유틸리티로는 못 덮는다(인라인이 이긴다).
        */
        const tone =
          teamColor === undefined
            ? index === 0
              ? `bg-navy-l2/20 text-navy${joinable ? ' hover:bg-navy-l2/35' : ''}`
              : `bg-n-50 text-n-500${joinable ? ' hover:bg-n-100' : ''}`
            : `text-n-0${joinable ? ' hover:brightness-95' : ''}`
        // 오른쪽 칸만 뒤집어 팀 이름을 바깥쪽 끝으로 보낸다 (`SHARE_CELL` 주석).
        const direction = index === 0 ? '' : ' flex-row-reverse'
        /*
          흐르는 중의 지분 (S15P21A503-813). 값이 안 바뀌면 진행도가 1 이라 목표값 그대로다.

          🔴 **칸을 뺄지 말지(`oneSided`)는 흐른 값이 아니라 목표값으로 판정한다.** 흐르는
          도중에 0 을 스쳐 지나가면 칸이 한 프레임 사라졌다 나타난다.
        */
        const flowed = lerp(flowFrom[index] ?? 0, shares[index] ?? 0, progress)

        // 비율을 알면 그 비율로 폭을 나눈다. 모르면 반반이지만 퍼센트를 쓰지 않는다.
        // `|| 1` 이 걸리는 경우는 이제 **양쪽 다 0% (참여 0건)** 하나뿐이다 — 한쪽만 0% 인
        // 칸은 위에서 이미 빠졌다. 그 판은 반반이 맞는 그림이다.
        const style = {
          flexGrow: hasShares ? flowed || 1 : 1,
          flexBasis: 0,
          ...(teamColor === undefined ? {} : { backgroundColor: teamColor }),
        }
        const content = (
          <>
            {/*
              바가 좁아서 `승` 까지 넣으면 잘린다. 팀 이름과 퍼센트만 읽히면 된다.
              홈 표시는 제목에 있다 — 여기 또 넣으면 한 카드에 같은 정보가 두 번 나온다.
            */}
            <span className="truncate font-medium">{teamName}</span>
            {/*
              `shrink-0` 다 — 한쪽에 돈이 몰려 칸이 좁아져도 퍼센트는 줄지 않는다. 줄어들
              수 있게 두면 좁은 칸에서 `66.66%` 가 `66.…` 로 눌린다.
            */}
            {hasShares ? (
              <span className="shrink-0 tabular-nums">
                {formatPoolShare(Math.round(flowed)) ?? ''}
              </span>
            ) : null}
          </>
        )

        return joinable ? (
          <Link
            aria-label={`${option.label} 골라서 베팅하기`}
            // `relative z-10` 은 제목 링크가 깔아 둔 카드 전체 면 위로 이 칸을 띄운다.
            // 없으면 칸을 눌러도 선택지 없는 상세로 간다.
            className={`${SHARE_CELL}${direction} ${tone} relative z-10`}
            key={option.optionIndex}
            style={style}
            to={`${eventDetailPath(event.id)}?option=${option.optionIndex}`}
          >
            {content}
          </Link>
        ) : (
          <div
            className={`${SHARE_CELL}${direction} ${tone}`}
            key={option.optionIndex}
            style={style}
          >
            {content}
          </div>
        )
      })}
    </div>
  )
}

/**
 * 소수 쪽 말풍선. 비율 바 **아래**, **그 선택지가 있는 쪽**에 붙는다.
 *
 * 왼쪽이 소수면 왼쪽, 오른쪽이 소수면 오른쪽이다 — 어느 쪽을 말하는지 화살표 없이도
 * 자리로 드러난다.
 *
 * ⚠️ `최대 ... 수령 가능` 이라고 쓴다 — **내가 걸면 그 금액이 풀에 들어가 배당이 내려간다.**
 * `oddsBp` 는 지금 판세이고 내가 받을 배율이 아니므로, 지금 값이 상한이다.
 */
function MinorityBubble({ event }: { event: BettingEvent }) {
  const index = minorityOptionIndex(event.options)
  const option =
    index === null ? undefined : event.options.find((candidate) => candidate.optionIndex === index)

  // 센티널이거나 읽을 수 없으면 배율을 말하지 않는다. 배당 없는 판에 배당을 약속할 수 없다.
  const odds = option === undefined ? undefined : formatOdds(option.oddsBp)
  const shows = event.status === 'OPEN' && odds?.kind === 'value'

  /*
    🔴 **말풍선이 없어도 자리를 차지한다** (`h-9`). 카드 세로폭이 모두 같아야 하는데,
    소수 쪽이 없는 반반 판과 이미 끝난 경기에는 이 줄이 붙지 않는다. 없을 때 줄을 접으면
    그 카드만 짧아진다.

    `mt-3 h-10`(52px)에서 `mt-2 h-9`(44px)로 줄였다 (S15P21A503-646). 말풍선 자체가 30px 라
    h-10 은 아래위로 5px 씩 남았고, 그 여유가 카드마다 쌓여 한 화면에 한 장밖에 안 보이는
    데 한몫했다. **h-9 밑으로는 못 내린다** — 말풍선이 잘린다.
  */
  return (
    <div className={`mt-2 flex h-9 ${index === 0 ? 'justify-start' : 'justify-end'}`}>
      {shows ? (
        <div className="relative">
          {/*
            말풍선 꼬리. 정사각형을 45도 돌려 위를 가리키게 한다 — 바로 위 비율 바의 그
            선택지를 가리킨다. `rotate-45` 라 보이는 폭이 대각선(약 11px)이 되므로 `-top-1`
            로 절반만 위로 내민다.
          */}
          <span
            aria-hidden="true"
            className={`absolute -top-1 size-2 rotate-45 bg-navy ${
              index === 0 ? 'left-4' : 'right-4'
            }`}
          />
          {/*
            배율만 라임으로 띄운다. 이 문장에서 사용자가 찾는 값은 그 숫자 하나이고,
            네이비 면 위의 라임은 카드에서 가장 밝은 조합이다.
          */}
          <p className="relative rounded-full bg-navy px-4 py-1.5 text-body font-medium text-n-0">
            소수 예측, 지금 베팅시 최대{' '}
            <span className="text-metric-sm text-lime">{odds.text}</span> 수령 가능!
          </p>
        </div>
      ) : null}
    </div>
  )
}

/**
 * 결과 알약. 비율 바 아래 한 줄에 **승리 팀 또는 `무승부`** 를 적는다 (S15P21A503-824).
 *
 * 🔴 **승리 알약은 그 구단 색이다** (S15P21A503-847 에서 바뀌었다).
 *
 * 처음에는 네이비였고, 그 이유가 *"비율 바가 이미 구단색으로 꽉 차 있어서 거기에 승패까지
 * 색으로 얹으면 구단색과 결과색이 같은 면에서 겹친다"* 였다 (S15P21A503-824). **그 지적은
 * 지금도 맞다** — 이긴 쪽 칸과 알약이 세로로 같은 색 두 덩이가 된다.
 *
 * 그럼에도 뒤집은 것은 **같은 알약이 화면마다 다른 색이면 색이 뜻을 잃기 때문**이다.
 * 내 참가 내역 카드가 먼저 구단색으로 갔고(S15P21A503-844), 같은 경기·같은 문구의 알약이
 * 여기서만 네이비면 사용자는 두 색의 차이를 다른 뜻으로 읽는다.
 *
 * ⚠️ **`AGENTS.md` 의 "색상만으로 상태를 전달하지 않는다" 는 지켜진다.** 알약 안에
 * `{팀} 승리` 라는 글자가 그대로 있어 색이 유일한 전달 수단이 아니다. 이긴 칸을 칠하거나
 * 진 칸을 흐리게 하는 방식(글자 없이 색만으로 말하기)은 여전히 쓰지 않는다.
 *
 * 흰 글씨 대비는 `lib/teamColor.ts` 의 실측표를 따른다 — **한화만 AA 미달(3.37)** 이고
 * 원색 유지가 2026-09-16 팀 결정이다. 같은 값을 이 카드의 비율 바가 이미 쓰고 있다.
 *
 * 🔴 **`무승부` 는 네이비가 아니라 중립색이다.** 승리가 아니기 때문이다 —
 * `design-system.md` §2 가 `n-400`·`n-500` 을 *미적중 · 마감된 이벤트* 에 배정했다.
 * 빨강(`failed`)은 **시스템 오류 전용**이라 여기에 쓸 수 없다.
 *
 * 문구는 관리자 확정 화면·내 참가 내역과 같은 말이다(S15P21A503-659) — 같은 경기를
 * 화면마다 다른 이름으로 부르지 않는다.
 */
const RESULT_PILL = 'max-w-full truncate rounded-full px-3 py-1 text-body-sm font-medium'

/**
 * 승리 알약의 면색을 못 찾았을 때 (S15P21A503-847). **네이비 — 바뀌기 전 색 그대로**라,
 * 색을 모르는 경기의 카드는 지금까지와 똑같이 보인다.
 *
 * `teamColorOf` 가 `undefined` 를 주는 경우이고(표에 없는 라벨), 같은 값을 내 참가 내역
 * 카드가 쓴다 (`MyBetsPage` 의 `WINNER_FALLBACK_COLOR`). ⚠️ 두 화면이 **각자** 들고 있다 —
 * 묶으려면 배럴·순환을 건드려야 해서 값만 맞춘다 (S15P21A503-837 과 같은 판단).
 *
 * 🔴 `bg-navy` 클래스로 되돌리지 않는다. 인라인 `style` 이 클래스를 이기므로 한쪽만
 * 클래스로 두면 폴백이 안 먹는다.
 */
const RESULT_PILL_FALLBACK_COLOR = '#17355F'

/**
 * 비율 바 아래의 **한 줄짜리 자리**. 소수 말풍선과 결과 알약이 **번갈아** 들어간다
 * (S15P21A503-824).
 *
 * 🔴 **둘을 세로로 쌓지 않는다.** 이 자리는 원래 말풍선이 없어도 `h-9` 를 차지하도록
 * 되어 있고(`MinorityBubble` 주석 — 카드 높이를 목록 전체에서 맞추려는 것), 정산된
 * 카드에서는 그 36px 이 **빈 채로 남아 있었다.** 결과 알약이 그 빈자리를 쓰므로 카드
 * 높이가 1px 도 변하지 않는다.
 *
 * 두 표시는 애초에 같이 뜰 수 없다 — 말풍선은 `OPEN` 에서만, 결과는 `SETTLED` 에서만이다.
 *
 * ⚠️ **관리자 목록에서는 결과가 안 뜬다.** 그 응답에 `winningOptionIndex` 칸이 없어
 * {@link settlementResultOf} 가 `none` 을 돌려주고, 이 자리는 지금까지처럼 비어 있다.
 */
function CardResultSlot({ event }: { event: BettingEvent }) {
  const result = settlementResultOf(event.status, event.winningOptionIndex, event.options)

  // 정산 전 · 취소 · 칸 없음 · 모르는 번호. 지금까지 그리던 것을 그대로 그린다.
  if (result.kind === 'none') return <MinorityBubble event={event} />

  if (result.kind === 'noWinner') {
    return (
      <div className="mt-2 flex h-9 items-center justify-center">
        <span className={`${RESULT_PILL} border border-n-200 bg-n-50 text-n-500`}>무승부</span>
      </div>
    )
  }

  /*
    말풍선과 같은 규칙으로 **이긴 쪽에 붙인다** — 왼쪽 선택지가 이겼으면 왼쪽, 오른쪽이
    이겼으면 오른쪽이다. 어느 쪽을 말하는지가 화살표 없이 자리로 드러난다.

    팀 이름만 쓴다(`teamNameOf`). 관리자 수동 생성 라벨(`한화 이글스 승`)을 그대로 두면
    `한화 이글스 승 승리` 가 된다. **그 이름이 곧 색표의 열쇠**라 여기서 한 번만 깎는다
    (ADR-0013 · `lib/teamColor.ts`).
  */
  const teamName = teamNameOf(result.option.label)

  return (
    <div
      className={`mt-2 flex h-9 items-center ${result.position === 0 ? 'justify-start' : 'justify-end'}`}
    >
      <span
        className={`${RESULT_PILL} text-n-0`}
        style={{ backgroundColor: teamColorOf(teamName) ?? RESULT_PILL_FALLBACK_COLOR }}
      >
        {teamName} 승리
      </span>
    </div>
  )
}

/**
 * 관리자 카드에만 붙는 마감 두 줄 (S15P21A503-791). 왜 두 개인지는 `showCloseTimes` 주석에.
 *
 * **상태로 가르지 않는다.** 끝난 이벤트의 마감 시각도 관리자에게는 기록이고, 조건이 없어야
 * 목록 전체에서 카드 높이가 같다.
 *
 * 이 두 줄이 켜지면 **윗줄의 마감(`timingLine`)은 그리지 않는다.** 한 카드가 같은 마감을
 * 덜 정밀하게 한 번 더 말할 이유가 없다.
 *
 * ## 온체인 마감은 「확정 가능 시각」이 아니다 (S15P21A503-781)
 *
 * 확정 가드가 마감에 더해 **경기 시작**까지 보게 되면서, `closesAt` 은 *"관리자가 넣은 마감이
 * 온체인에 이렇게 박혔다"* 를 확인하는 값으로만 남는다. 라벨이 그 사실을 말한다.
 *
 * 791 이 이 줄에 붙였던 초 카운트다운은 뗐다. 그것은 **버튼이 왜 아직인지를 초 단위로 읽게
 * 하는 인지 장치**였고, 대상이던 마감 여유 구간(운영 45초)의 어긋남은 806 이 `settleable` 로
 * 없앴다. 확정 시점이 `closesAt + 30분` 으로 옮겨간 지금은 마감 60초 전을 세어 줘 봐야 그
 * 시각에 관리자가 할 일이 없다. 기다리는 시각은 카드 본문의 경기 일시가 말한다.
 */
function CloseTimes({ event }: { event: BettingEvent }) {
  return (
    <dl className="mt-2 space-y-0.5 border-t border-n-100 pt-2 text-body-sm text-n-400">
      <div className="flex flex-wrap justify-between gap-x-2">
        <dt>온체인 마감 (결산 기준 · 결과 확정은 경기 시작 이후)</dt>
        <dd className="tabular-nums">{formatDateTimeSeconds(event.closesAt)}</dd>
      </div>
      <div className="flex flex-wrap justify-between gap-x-2">
        <dt>베팅 마감 (접수 마감)</dt>
        <dd className="tabular-nums">{formatDateTimeSeconds(event.displayClosesAt)}</dd>
      </div>
    </dl>
  )
}

export default function BettingEventCard({
  event,
  now,
  hot = false,
  showCloseTimes = false,
}: BettingEventCardProps) {
  return (
    /*
      `group` 은 모서리 뱃지가 카드 호버를 읽기 위한 것이다 (`OPEN_TONE`).
      `overflow-hidden` 이 있어야 모서리 뱃지가 카드의 둥근 모서리 밖으로 나오지 않는다.
      `relative` 는 그 뱃지를 모서리에 고정하기 위한 것이다 — 흐름에 두면 가운데 정렬한
      제목을 옆으로 밀어낸다.
    */
    <article className="group relative isolate overflow-hidden rounded-lg border border-n-100 bg-n-0 px-4 py-2.5 hover:border-navy-l2">
      {/*
        🔴 **도장이 다른 것보다 먼저 온다.** 음수 z-index 라 순서가 화면에 드러나지는 않지만,
        낭독기와 DOM 순서에서 배경 장식이 내용 앞에 있어야 자연스럽다. 시각적으로 어디에
        놓이는지는 `PLACED_STAMP` 가 정한다.

        `=== true` 로만 본다. `null`(비로그인)과 `undefined`(칸이 없던 시절의 응답)에는
        아무것도 그리지 않는다 — 둘 다 "안 걸었다" 가 아니라 **"알 수 없다"** 이다.
      */}
      {event.myBetPlaced === true ? (
        <>
          <PlacedStamp />
          {/* 도장은 그림이라 낭독기가 못 읽는다. 사실 자체는 글자로도 남긴다. */}
          <span className="sr-only">참여 완료</span>
        </>
      ) : null}

      <span
        className={`${CORNER_BADGE} ${
          event.status === 'OPEN' ? OPEN_TONE : STATUS_STYLES[event.status]
        }`}
      >
        {STATUS_LABELS[event.status]}
      </span>

      {/*
        `HOT` 태그는 **흐름 밖이다** (S15P21A503-646). 전에는 `h-7` 짜리 줄을 만들어 담았는데,
        태그가 없는 카드도 그 28px 을 그대로 물고 있었다. 오른쪽 위 상태 뱃지와 같은 방식으로
        모서리에 띄우면 그 줄이 통째로 사라진다.

        🔴 **640px 미만에서는 줄을 그대로 둔다** (`h-7`). 좁은 화면에서는 가운데 정렬한
        제목이 카드 폭을 거의 다 쓰기 때문에, 태그를 왼쪽 위에 띄우면 **제목 첫 글자를
        덮는다** — 375px 에서 `한화 이글스` 의 `한화` 가 가려지는 것을 확인했다.
        `sm:h-0` 으로 줄만 접고 태그를 띄우는 것은 640px 이상에서만 한다.
      */}
      <div className="flex h-7 items-center sm:h-0">
        {hot ? <span className={`${HOT_TAG} sm:absolute sm:left-4 sm:top-2.5`}>HOT</span> : null}
      </div>

      {/*
        제목 링크가 **카드 전체를 덮는다** (S15P21A503-579).

        `<a>` 안에 `<a>` 를 넣을 수 없어 카드를 링크로 감쌀 수는 없다(비율 칸도 링크다).
        대신 제목 링크에 `after:absolute after:inset-0` 로 투명한 면을 깔아 카드 전체를
        누를 수 있게 한다 — 흔히 stretched link 라고 부르는 방법이다.

        이렇게 하면 **키보드 포커스와 새 탭 열기(Ctrl+클릭)가 그대로 산다.** `onClick` 으로
        `navigate()` 를 부르는 방식은 둘 다 잃는다.

        비율 칸은 `relative z-10` 으로 이 면 위에 뜬다(`OptionSplit`). 목적지도 같은 상세라
        어느 쪽을 눌러도 사용자가 느끼는 결과는 하나다 — 칸을 누르면 그 선택지가 골라져 있을
        뿐이다.

        `after:z-[1]` 은 이 면을 바 상자 위로 올리고, 살아 있는 칸(`z-10`)에는 여전히 지게
        한다. 예전에는 바 상자가 `relative`(도장을 놓으려고)라서 **이미 건 경기에서 바
        영역만 클릭이 죽는** 문제가 있었고 이 값이 그것을 막았다. 도장이 카드 배경으로
        내려가며(S15P21A503-646) 그 `relative` 는 사라졌지만, 값은 그대로 둔다 — 순서를
        글로 못 박아 두는 편이 나중에 누가 다시 `relative` 를 붙였을 때 안전하다.
      */}
      <h2 className="text-center text-h3">
        <Link
          // 밑줄을 걸지 않는다. 카드 전체가 눌리므로 제목만 밑줄이 그어져 있으면 거기만
          // 링크처럼 보인다. 포커스 링은 그대로 둔다.
          className="break-words rounded-md text-navy outline-none after:absolute after:inset-0 after:z-[1] after:content-[''] focus-visible:ring-3 focus-visible:ring-navy"
          to={eventDetailPath(event.id)}
        >
          <TitleWithHomeBadge event={event} />
        </Link>
      </h2>
      {/*
        경기장과 일시를 두 줄로 나눈다 (사진 구조).

        🔴 **경기장은 `game.stadium` 이다** (S15P21A503-590). 최상위에 `venue` 라는 칸은
        서버에 없다.

        🔴 **값이 없어도 자리를 차지한다** (`h-5`). `game` 이 `null`(수동 생성)이거나
        `stadium` 이 `null`(수집 잡이 채우기 전 행)인 경우가 정상적으로 있는데, 그때 줄을
        접으면 그 카드만 짧아져 목록이 들쭉날쭉해진다.
      */}
      <p className="mt-1 h-5 text-center text-body-sm text-n-400">{event.game?.stadium ?? ''}</p>
      <p className="text-center text-body-sm tabular-nums text-n-500">
        {formatGameDateTime(event.startsAt)}
      </p>

      {/*
        비율 바.

        **여백이 `mt-4`(16px)까지 내려왔다** (S15P21A503-646). `mt-10` → `sm:mt-20` 까지
        올라갔던 것은 전부 **바 위에 찍히던 도장이 설 자리**였다. 도장이 카드 배경으로
        내려가면서(`PlacedStamp`) 그 자리가 필요 없어졌고, 카드 한 장이 80px 짧아졌다.

        래퍼를 남겨 둔 이유는 여백이 **카드의 사정**이지 비율 바의 사정이 아니어서다.
        `OptionSplit` 은 자기가 카드 어디에 놓이는지 몰라야 한다.
      */}
      <div className="mt-3">
        <OptionSplit event={event} />
      </div>
      {/* 소수 말풍선(`OPEN`)과 결과 알약(`SETTLED`)이 번갈아 드는 한 줄이다. */}
      <CardResultSlot event={event} />

      {/*
        아래 줄은 참여 인원(왼쪽)과 마감(오른쪽)이다. 한 줄에 두 값을 두면 카드 높이가
        늘지 않고, 마감이 가장 마지막에 읽힌다.
      */}
      <div className="mt-2 flex items-baseline justify-between gap-3 text-body-sm">
        {/*
          왼쪽은 집계 수 두 개다 (S15P21A503-810 에서 댓글이 붙었다).

          🔴 **세는 대상이 서로 다르다** — 참여는 사람 수, 댓글은 글 수다. 한 사람이 열 번
          쓰면 `참여 1명 · 댓글 10개` 가 정상이다.

          🔴 **모르는 값은 그 조각만 뺀다.** `0` 으로 꾸미지 않는다 — 관리자 목록 응답에는
          댓글 칸이 아예 없고, 그때 `댓글 0개` 를 그리면 **없는 사실을 단언**하게 된다.
          서버가 주는 `0` 은 "댓글이 없다" 라 그대로 그리는 것이 맞다.

          가운뎃점은 두 조각이 다 있을 때만 들어간다. 한쪽만 있으면 줄 끝에 점이 남는다.
        */}
        <p className="tabular-nums text-n-400">
          {[
            event.participantCount === undefined
              ? null
              : `참여 ${event.participantCount.toLocaleString('ko-KR')}명`,
            event.commentCount === undefined
              ? null
              : `댓글 ${event.commentCount.toLocaleString('ko-KR')}개`,
          ]
            .filter((part) => part !== null)
            .join(' · ')}
        </p>
        {/*
          🔴 **`showCloseTimes` 가 켜지면 이 줄을 아예 안 그린다** (S15P21A503-791).
          아래 두 줄이 같은 마감을 초까지 적으므로, 이 줄이 남으면 한 카드가 같은 값을
          **덜 정밀하게 한 번 더** 말한다 (`오후 2:42` 와 `14:42:02`).

          ⚠️ 같이 사라지는 것이 있다 — 참여 가능한 이벤트의 **남은 시간**(`3시간 12분`)과
          12시간 미만일 때의 붉은 글자다. 관리자 카드는 마감을 아래 두 줄로만 말하기로 했다
          (상태마다 있다 없다 하면 "왜 지금은 없지" 를 설명할 자리가 없다).
        */}
        {showCloseTimes ? null : (
          <p className={`tabular-nums ${isUrgent(event, now) ? URGENT_TEXT : CALM_TEXT}`}>
            {timingLine(event, now)}
          </p>
        )}
      </div>

      {showCloseTimes ? <CloseTimes event={event} /> : null}
    </article>
  )
}
