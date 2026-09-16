import { Link } from 'react-router'
import { formatDateTime, formatGameDateTime } from '@/app/datetime'
import { eventDetailPath } from '@/app/routePaths'
import { STATUS_LABELS, STATUS_STYLES } from '@/features/betting-events/lib/eventStatus'
import { formatOdds, formatPoolShare } from '@/features/betting-events/lib/odds'
import { teamNameOf } from '@/features/betting-events/lib/optionLabel'
import { remainingTime } from '@/features/betting-events/lib/remainingTime'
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
 * `참여 완료` 고무도장 (S15P21A503-579). 비율 바 **바로 위, 가운데에 찍힌다.**
 *
 * 모양은 고무도장을 따른다 — **글자 위아래로만 이중선**이 지나고 좌우는 트여 있다
 * (`border-y` + `border-double`). 사방을 두른 상자는 뱃지로 읽히고, 이 카드에는 이미
 * 뱃지가 둘(HOT·상태) 있다.
 *
 * **회색이다.** 카드에서 채워진 면은 이미 HOT(빨강)·상태 뱃지(라임)·비율 칸이라 색을 하나
 * 더 들이면 무엇을 먼저 볼지가 흐려진다. 참여 완료는 **이미 끝난 사실**이라 앞으로 나설
 * 이유도 없다 — 끝난 상태를 중립색으로 두는 `STATUS_STYLES` 와 같은 판단이다.
 *
 * **바탕이 없다** (S15P21A503-646). 원래는 `bg-n-0`(흰 면)이었다 — 비율 칸이 연한 색이라
 * 흰 사각형이 티가 안 났고, 뒤의 글자가 비치는 것을 막아 주었다. 칸이 구단 원색으로
 * 채워지면서 그 흰 사각형이 색 위에 얹혀 **도장이 아니라 라벨처럼** 보이게 됐다.
 *
 * **바 위에 얹지 않는다.** `한화 이글스 66.66%` 처럼 팀 이름이 길면 양쪽 퍼센트를 가리는데,
 * 팀 조합에 따라서만 깨져 **지금 멀쩡하고 나중에 터지는** 종류다. 바 밖으로 빼면 글자를
 * 하나도 안 가리면서 "찍었다" 는 느낌은 그대로다.
 *
 * 🔴 **한동안 실제로는 가리고 있었다** (S15P21A503-646 에서 드러났다). 640px 이상에서
 * `-translate-y-1/2` 로 경계에 반만 걸쳐 두었는데, 기울어진 도장이 화면에서 74px 을
 * 차지해 **38px 짜리 바를 사실상 전부 덮고 있었다.** 흰 바탕(`bg-n-0`)이 그 아래 퍼센트를
 * 가려 놓아 눈에 안 띄었을 뿐이고, 바탕을 빼자마자 드러났다.
 *
 * 그래서 `sm:-translate-y-[118%]` 로 **바 위로 완전히 뺐다.** 도장의 실제 높이는 56px 이고
 * 8도 기울어 화면에서는 74px 이 된다. `top-0` 이 도장 위쪽을 바 위 끝에 붙이므로, 기운
 * 상자의 아래 끝이 바에 닿지 않으려면 `(56 + 74) / 2 / 56 ≒ 116%` 이상 올려야 한다.
 * 118% 면 1.2px 이 남는다.
 *
 * 🔴 **올린 만큼의 자리는 래퍼의 `sm:mt-20` 이 낸다.** 둘 중 하나만 바꾸면 도장이 경기
 * 일시 글자를 파고든다.
 *
 * ## 화면 폭에 따라 크기가 다르다
 *
 * 640px 이상에서 크게(`text-h3`, 약 138×74), 그 아래에서는 작게(`text-body-sm`, 약 74×47)
 * 찍는다. **좁은 화면에서는 비율 바 자체가 309px 밖에 안 되어**, 큰 도장을 그대로 쓰면
 * 팀 이름과 퍼센트를 실제로 덮는다.
 *
 * 좁은 화면(`-translate-y-[78%]`)은 도장이 작아 올리는 양도 적다. 회전 때문에 아래쪽
 * 모서리가 바 위 끝을 몇 px 스치지만 글자를 덮지는 않는다.
 *
 * ⚠️ 이 요소는 카드에서 **유일하게 기울어져 있다.** 도장 느낌의 핵심이라 남겨 두었다.
 * ⚠️ 레퍼런스의 **거친 질감은 재현하지 않았다.** CSS 로는 안 되고 이미지가 필요한데,
 * 도장 하나 때문에 래스터 자산을 들이는 값이 크다고 봤다.
 */
const PLACED_STAMP =
  'pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 -translate-y-[78%] sm:-translate-y-[118%] -rotate-[8deg] border-y-[6px] sm:border-y-[10px] border-double border-n-400 px-2 sm:px-6 py-0.5 sm:py-1 text-body-sm sm:text-h3 tracking-wide sm:tracking-widest whitespace-nowrap text-n-400'

/** 홈 팀 표시. 제목 안에 끼우므로 `inline-flex` 다. */
const HOME_BADGE =
  'ml-1 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-n-100 align-middle text-body-sm font-normal text-n-500'

/**
 * 제목에 홈 표시를 끼운다.
 *
 * 사진처럼 **홈 팀 이름 바로 뒤**에 붙여야 어느 쪽이 홈인지 한눈에 보인다.
 *
 * 🔴 **제목을 옵션 라벨로 다시 조립하지 않는다.** `title` 은 관리자가 자유 입력한 값이고
 * 옵션 라벨과 다를 수 있어, 조립하면 관리자가 쓴 제목이 화면에서 사라진다. 대신 **홈 팀
 * 이름이 제목 안에 실제로 있는지 확인하고**, 있을 때만 그 뒤에 끼운다. 없으면 제목만 쓴다.
 */
function TitleWithHomeBadge({ event }: { event: BettingEvent }) {
  const home = event.options.find((option) => option.isHome === true)
  const homeName = home === undefined ? null : teamNameOf(home.label)
  const at = homeName === null ? -1 : event.title.indexOf(homeName)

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
  if (left.kind === 'closed') return '베팅 마감 시각이 지났습니다'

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
  const [first, second] = event.options
  if (first === undefined || second === undefined) return null

  const shares = [first.poolShareBp, second.poolShareBp]
  const hasShares = shares.every((share) => share !== undefined)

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

  return (
    // 여백은 바깥 래퍼가 든다 (S15P21A503-579). 도장이 이 상자의 `overflow-hidden` 에
    // 잘리므로 도장은 래퍼에 붙고, 위로 내미는 만큼의 자리도 래퍼가 마련한다.
    <div className="flex overflow-hidden rounded-md">
      {[first, second].map((option, index) => {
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
        // 비율을 알면 그 비율로 폭을 나눈다. 모르면 반반이지만 퍼센트를 쓰지 않는다.
        const style = {
          flexGrow: hasShares ? (shares[index] ?? 0) || 1 : 1,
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
                {formatPoolShare(shares[index] ?? 0) ?? ''}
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
    🔴 **말풍선이 없어도 자리를 차지한다** (`h-8`). 카드 세로폭이 모두 같아야 하는데,
    소수 쪽이 없는 반반 판과 이미 끝난 경기에는 이 줄이 붙지 않는다. 없을 때 줄을 접으면
    그 카드만 38px 짧아진다.
  */
  return (
    <div className={`mt-3 flex h-10 ${index === 0 ? 'justify-start' : 'justify-end'}`}>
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

export default function BettingEventCard({ event, now, hot = false }: BettingEventCardProps) {
  return (
    /*
      `group` 은 모서리 뱃지가 카드 호버를 읽기 위한 것이다 (`OPEN_TONE`).
      `overflow-hidden` 이 있어야 모서리 뱃지가 카드의 둥근 모서리 밖으로 나오지 않는다.
      `relative` 는 그 뱃지를 모서리에 고정하기 위한 것이다 — 흐름에 두면 가운데 정렬한
      제목을 옆으로 밀어낸다.
    */
    <article className="group relative overflow-hidden rounded-lg border border-n-100 bg-n-0 p-4 hover:border-navy-l2">
      <span
        className={`${CORNER_BADGE} ${
          event.status === 'OPEN' ? OPEN_TONE : STATUS_STYLES[event.status]
        }`}
      >
        {STATUS_LABELS[event.status]}
      </span>

      {/*
        태그 줄. **높이를 못 박는다** (`h-7`) — 카드 세로폭이 모두 같아야 하므로, 태그가
        없다고 줄이 사라지거나 태그 높이만큼 늘어나서는 안 된다.
      */}
      <div className="flex h-7 items-center justify-start gap-1.5">
        {hot ? <span className={HOT_TAG}>HOT</span> : null}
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

        🔴 **`after:z-[1]` 이 필요하다.** 비율 바를 감싼 상자가 `relative`(도장을 놓으려고)
        라서, 쌓임 순서상 나중에 오는 그쪽이 이 면을 덮는다. 그러면 **이미 건 경기에서 바
        영역만 클릭이 죽는다** — 칸이 링크가 아닌데 면도 가려져 아무 일도 안 일어난다.
        `1` 이면 바 상자 위로 올라오고, 살아 있는 칸(`z-10`)에는 여전히 진다.
      */}
      <h2 className="mt-1 text-center text-h3">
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

        🔴 **경기장 줄은 값이 없어도 자리를 차지한다** (`h-5`). 서버에 아직 없는 칸이라
        (BE 요청 문서) 목업만 채우는데, 없을 때 줄을 접으면 그 카드만 짧아진다.
      */}
      <p className="mt-1 h-5 text-center text-body-sm text-n-400">{event.venue ?? ''}</p>
      <p className="text-center text-body-sm tabular-nums text-n-500">
        {formatGameDateTime(event.startsAt)}
      </p>

      {/*
        비율 바와 그 위에 놓이는 `참여 완료` 도장 (S15P21A503-579).

        **여백은 도장이 없어도 그대로다.** 도장이 있을 때만 벌리면 카드 높이가 갈린다 —
        이 카드는 태그 줄도 `h-7` 로 못 박아 높이를 지키고 있다. 대가는 도장 없는 카드도
        그만큼 벌어지는 것이고, 그쪽이 목록이 들쭉날쭉해지는 것보다 낫다.

        `mt-5`(20px)에서 두 단계 올렸다. 도장이 이중선(위아래 7px)이라 키가 커서, 그 값에서는
        경기 일시 글자와 도장 사이가 **3px** 밖에 안 남아 붙어 보였다 — 기울어져 있어
        한쪽 모서리가 가장 가깝다.

        🔴 **`sm:mt-20` 은 큰 도장이 설 자리다** (S15P21A503-646). 640px 이상에서 도장은
        키가 56px(회전 포함 74px)이라, 바로 위에 통째로 올리려면 `mt-10`(40px)으로는 모자라
        경기 일시 글자를 파고든다. 80px 이면 도장 위로 **5px** 이 남는다. 도장 크기(`sm:`
        변형)를 바꾸면 이 값도 같이 재야 한다.

        `=== true` 로만 본다. `null`(비로그인)과 `undefined`(칸이 없던 시절의 응답)에는
        아무것도 그리지 않는다 — 둘 다 "안 걸었다" 가 아니라 **"알 수 없다"** 이다.
      */}
      <div className="relative mt-10 sm:mt-20">
        <OptionSplit event={event} />
        {event.myBetPlaced === true ? <span className={PLACED_STAMP}>참여 완료</span> : null}
      </div>
      <MinorityBubble event={event} />

      {/*
        아래 줄은 참여 인원(왼쪽)과 마감(오른쪽)이다. 한 줄에 두 값을 두면 카드 높이가
        늘지 않고, 마감이 가장 마지막에 읽힌다.
      */}
      <div className="mt-3 flex items-baseline justify-between gap-3 text-body-sm">
        <p className="tabular-nums text-n-400">
          {event.participantCount === undefined
            ? null
            : `참여 ${event.participantCount.toLocaleString('ko-KR')}명`}
        </p>
        <p className={`tabular-nums ${isUrgent(event, now) ? URGENT_TEXT : CALM_TEXT}`}>
          {timingLine(event, now)}
        </p>
      </div>
    </article>
  )
}
