import {
  lerp,
  lerpAmount,
  lerpOdds,
  useValueTransition,
} from '@/features/betting-events/hooks/useValueTransition'
import {
  formatOdds,
  formatPool,
  formatPoolShare,
  hasAnyPool,
  type OddsDisplay,
} from '@/features/betting-events/lib/odds'
import { teamNameOf } from '@/features/betting-events/lib/optionLabel'
import { settlementResultOf } from '@/features/betting-events/lib/settlementResult'
import { teamColorOf } from '@/features/betting-events/lib/teamColor'
import type {
  BettingEventDetailOption,
  BettingEventStatus,
} from '@/features/betting-events/model/types'

type EventOddsPanelProps = {
  options: BettingEventDetailOption[]
  totalPool: string
  status: BettingEventStatus
  /**
   * 체인이 확정한 승리 선택지 (S15P21A503-824). 값의 뜻(`null` · 예약 번호)은
   * `BettingEvent.winningOptionIndex` 주석에 있고, 판정은 {@link settlementResultOf} 가 한다.
   *
   * 선택 prop 인 이유는 응답의 그 칸과 같다 — 없으면 결과를 그리지 않을 뿐이다.
   */
  winningOptionIndex?: number | null
  /** 지금 고른 선택지. `onSelect` 를 줄 때만 의미가 있다. */
  selectedOptionIndex?: number | null
  /**
   * 주면 각 선택지를 고를 수 있게 된다. 안 주면 지금까지처럼 표시 전용이다.
   *
   * 불리언 플래그(`selectable`)를 따로 두지 않는다 — 고를 수 있는데 고른 값을 받을 곳이
   * 없는 조합이 타입으로 만들어지지 않게 한다.
   */
  onSelect?: (optionIndex: number) => void
  /**
   * 내가 이미 건 선택지 (S15P21A503-909). **표시 전용일 때만** 쓴다 — 고를 수 있을 때는
   * `selectedOptionIndex` 가 같은 모양을 그린다.
   *
   * 카드를 고른 카드처럼 채울 뿐 글자를 붙이지 않는다. 같은 사실을 글자로 말하는 것은 화면 위쪽
   * 안내 상자다 (색만으로 전달하지 않는다 — `fe/docs/conventions/coding.md`).
   */
  myOptionIndex?: number | null
}

/**
 * 선택지 카드 (S15P21A503-705).
 *
 * 테두리를 2px 로 세운다 — 구단색을 여기에 입히므로 1px 로는 어느 팀 칸인지 눈에 안 들어온다.
 * 경계 색은 1.4.11 때문에 `n-400` 아래로 못 내린다 (색표에 없는 팀의 폴백).
 *
 * `relative overflow-hidden` 은 호버 때 퍼지는 원을 카드 안에 가두기 위한 것이다.
 */
const OPTION_CARD = 'relative block h-full overflow-hidden rounded-md border-2 p-3'
const OPTION_SELECTED = `${OPTION_CARD} border-navy bg-navy text-n-0`
const OPTION_IDLE = `${OPTION_CARD} border-n-400 bg-n-0`

/**
 * 커서가 들어온 **지점**을 카드에 적어 둔다 (S15P21A503-705).
 *
 * 🔴 **`useState` 를 쓰지 않는다.** 마우스가 들어올 때마다 리렌더가 돌면, 이 화면은 배당이
 * 카운트업 중일 수도 있어서 애니메이션 두 개가 겹친다. 좌표는 화면에 그리는 값이 아니라
 * **CSS 가 읽는 값**이라 DOM 에 바로 적는 편이 맞다.
 */
function placeRipple(event: React.PointerEvent<HTMLElement>): void {
  const box = event.currentTarget.getBoundingClientRect()
  event.currentTarget.style.setProperty('--ripple-x', `${event.clientX - box.left}px`)
  event.currentTarget.style.setProperty('--ripple-y', `${event.clientY - box.top}px`)
}

/**
 * 호버 때 커서 지점에서 퍼지는 원.
 *
 * 🔴 **`styling.md` 의 애니메이션이 미합의 항목이라 이 카드 안에만 둔다.** 공용 유틸리티로
 * 빼지 않고 디자인 시스템 문서에도 적지 않는다.
 *
 * 🔴 **`prefers-reduced-motion` 에서는 퍼지지 않는다** (`motion-reduce:transition-none`).
 * 원이 카드보다 커서 그 순간 은은한 배경 한 겹으로 보인다 — 효과는 사라지고 "여기에 커서가
 * 있다" 는 사실만 남는다.
 *
 * 색을 모르면 아무것도 그리지 않는다. 지어낸 색으로 퍼지게 하지 않는다.
 */
function HoverRipple({ color }: { color: string | undefined }) {
  if (color === undefined) return null

  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute h-[300%] w-[300%] -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full opacity-0 transition-[transform,opacity] duration-300 ease-out group-hover:scale-100 group-hover:opacity-100 motion-reduce:transition-none"
      style={{
        left: 'var(--ripple-x, 50%)',
        top: 'var(--ripple-y, 50%)',
        // 12%. 면을 덮지 않아 글자 대비가 그대로 남는다.
        backgroundColor: `${color}1F`,
      }}
    />
  )
}

/** 값을 읽을 수 없을 때. 목록 카드가 잘못된 시각에 쓰는 문구와 같다. */
const UNREADABLE = '확인 필요'

/** 배당을 산정할 수 없을 때. 서버 DTO 가 센티널에 지정한 표기다. */
const UNAVAILABLE = '—'

function oddsText(odds: OddsDisplay): string {
  if (odds.kind === 'value') return odds.text
  return odds.kind === 'unavailable' ? UNAVAILABLE : UNREADABLE
}

function oddsLabel(status: BettingEventStatus): string {
  return status === 'SETTLED' ? '확정 배당' : '예상 배당'
}

function oddsNotice(status: BettingEventStatus): string {
  return status === 'SETTLED'
    ? '배당률은 정산 결과가 반영된 확정 값이에요.'
    : '배당률은 현재 참여 현황 기준 예상값이며 정산 전까지 변동될 수 있어요.'
}

/**
 * 흐름 한 칸분. 선택지 번호로 찾는다 (S15P21A503-813).
 *
 * 바 폭(`barBp`)과 퍼센트 글자(`shareBp`)를 따로 두는 것은 **첫 진입의 출발점이 다르기
 * 때문**이다 (S15P21A503-653). 바는 균등분할에서 벌어지고 퍼센트 글자는 0 에서 올라간다 —
 * 칸 폭처럼 균등값에서 출발시켜 봤더니 반반인 경기에서는 균등값이 곧 실제값이라 글자가
 * 아무것도 안 움직였다. 한 번 흐르고 나면 둘이 같은 값으로 만난다.
 */
type OptionFlow = { barBp: number; shareBp: number; pool: string; oddsBp: string }

/** 선택지 번호 → 흐름. 배열 인덱스로 두면 지분 0 인 칸이 빠질 때 자리가 밀린다. */
type Flow = Record<number, OptionFlow>

/**
 * 상세 화면의 선택지 칸. 비율 바 하나와 선택지 카드들로 그린다 (S15P21A503-653).
 *
 * **목록 카드와 같은 분할 바를 쓴다.** 목록에서 보던 그림이 상세에서 이어져야 어느 경기를
 * 열었는지 눈이 먼저 안다. 구단색도 같은 `teamColorOf` 에서 가져온다.
 *
 * 아무도 걸지 않은 이벤트에서는 서버가 지분 `0` 과 배당률 센티널을 내린다. 그때
 * **`50 : 50` · `1.0배` 로 그리지 않는다** — 배당률은 원금을 포함하고 수수료 5% 가 이미
 * 빠져서 최대치가 `0.95배` 이고, `1.0배` 는 "건 만큼은 돌려받는다" 로 읽히는 거짓 정보다.
 * 지분도 실제로는 "0 대 0" 이지 "반반" 이 아니다. 바 대신 빈 자리표시를 둔다.
 *
 * 지분 `0` 인 칸을 빼는 규칙은 **목록 카드도 같다** (S15P21A503-712). 예전에는 목록만
 * `flexGrow: share || 1` 로 `100 : 0` 을 `10000 : 1` 로 그렸는데, 폭이 0.01% 로 눌린 칸의
 * 글자가 옆 칸 위로 얹혀 겹쳐 읽혔다. 같은 판을 두 화면이 다르게 그릴 이유가 없다.
 */
export default function EventOddsPanel({
  options,
  totalPool,
  status,
  winningOptionIndex,
  selectedOptionIndex = null,
  onSelect,
  myOptionIndex = null,
}: EventOddsPanelProps) {
  const empty = !hasAnyPool(totalPool)
  const selectable = onSelect !== undefined
  const label = oddsLabel(status)
  /*
    정산 결과 (S15P21A503-824). **목록 카드와 같은 함수**가 판정한다 — 두 화면이 각자
    해석하면 같은 경기가 한쪽에서만 무승부가 된다.
  */
  const result = settlementResultOf(status, winningOptionIndex, options)

  /** 바에 실제로 그릴 칸. 지분이 `0` 인 선택지는 빠진다 (아래 🔴 주석). */
  const shown = options.filter((option) => option.poolShareBp > 0)

  /**
   * 두 칸 사이의 구분선 색 (S15P21A503-812). **목록 카드와 같은 판단**이고 근거도 거기
   * 적어 두었다 — 구단색 두 개가 비슷하면 경계가 안 보이고, 구단색을 모르는 옅은 바에는
   * 흰 선이 안 보인다.
   *
   * **그릴 칸만 본다.** 한 칸짜리 바에서는 선이 아예 안 그려지므로 값이 쓰이지 않지만,
   * 빠진 칸의 색까지 세면 판정이 화면과 어긋난다.
   */
  const dividerTone = shown.every((option) => teamColorOf(teamNameOf(option.label)) === undefined)
    ? 'divide-n-300'
    : 'divide-n-0'

  /*
    **칸 폭은 균등 분할에서 실제 지분으로 옮겨 간다.** 바 전체 폭은 100% 로 고정이다.

    ⚠️ 처음에는 폭을 `0` 에서 키웠는데, 두 칸이 같은 비율로 늘어나 **경계가 멈춰 있는 것처럼**
    보였다. 비율을 보여주는 바에서 움직여야 하는 것은 경계다.
  */
  const evenShareBp = shown.length === 0 ? 0 : 10_000 / shown.length

  /*
    지금 목표값과 첫 진입의 출발점 (S15P21A503-813).

    🔴 **선택지 번호로 찾는다.** 배열 인덱스로 두면 지분 0 인 칸이 생겼다 사라질 때
    자리가 한 칸씩 밀려 **엉뚱한 칸의 값에서 흘러간다.**
  */
  const target: Flow = {}
  const initialFrom: Flow = {}
  for (const option of options) {
    target[option.optionIndex] = {
      barBp: option.poolShareBp,
      shareBp: option.poolShareBp,
      pool: option.pool,
      oddsBp: option.oddsBp,
    }
    initialFrom[option.optionIndex] = {
      barBp: evenShareBp,
      shareBp: 0,
      pool: '0',
      oddsBp: '0',
    }
  }

  /*
    값이 바뀔 때마다 **직전 값에서** 새 값으로 흐른다 (S15P21A503-813). 첫 진입만
    `initialFrom` 에서 출발하므로 `-653` 의 연출이 그대로 남는다.

    지문에 `fetchedAt` 을 넣지 않는다 — 응답마다 바뀌어서 **폴링이 돌 때마다 값이 그대로여도
    다시 흐른다.**
  */
  const changeKey = options
    .map((o) => `${String(o.optionIndex)}:${String(o.poolShareBp)}:${o.pool}:${o.oddsBp}`)
    .join(',')
  const { from, progress } = useValueTransition(target, changeKey, initialFrom)

  /** 그 선택지의 출발점. 처음 보는 번호면 지금 값에서 시작한다(= 안 움직인다). */
  const flowFrom = (optionIndex: number): OptionFlow =>
    from[optionIndex] ?? target[optionIndex] ?? { barBp: 0, shareBp: 0, pool: '0', oddsBp: '0' }

  const barWidthBp = (index: number): number => {
    const option = shown[index]
    if (option === undefined) return 0

    return Math.round(lerp(flowFrom(option.optionIndex).barBp, option.poolShareBp, progress))
  }

  return (
    <section aria-labelledby="event-options-heading" className="mt-6">
      {/*
        고를 수 있을 때만 고르라고 한다. 마감·정산·취소된 경기와 비로그인 방문자에게는 이 칸이
        **표시 전용**이라, 거기서도 "베팅하실건가요" 라고 물으면 화면이 할 수 없는 일을 시키는
        셈이다.
      */}
      <h2 id="event-options-heading" className="text-h3">
        {selectable ? '어느 팀에 베팅하실건가요?' : '참여 현황'}
      </h2>

      {/*
        결과 줄 (S15P21A503-824). **숫자보다 먼저** 온다 — 정산이 끝난 경기를 연 사람이
        가장 먼저 찾는 것은 배당이 아니라 *누가 이겼나* 다.

        🔴 **`결과 —` 로 끊는다.** 관리자 확인 화면이 쓰는 방식과 같다
        (`AdminBettingEventCard`) — `무승부로` / `두산 승으로` 처럼 조사가 갈리는 것을
        피하려고 이름 앞에서 문장을 끊는다.

        🔴 **무승부만 돈이 어디로 갔는지까지 말한다.** 무승부는 취소(전액 환불)와 헷갈리기
        쉬운 상태라, 그 구별이 문장 안에 있어야 한다 — 수령 화면·내 참가 내역이 같은 말을
        한다(S15P21A503-659). 빨간 면을 쓰지 않는다: 무승부는 시스템 오류가 아니다.

        모르는 번호와 정산 전에는 이 줄 자체가 없다 (`settlementResultOf`).
      */}
      {result.kind === 'none' ? null : (
        <p className="mt-2 rounded-md bg-n-50 px-4 py-2 text-body font-medium text-navy">
          {result.kind === 'noWinner'
            ? '결과 — 무승부 · 적중자가 없어 판돈 전액이 회수돼요.'
            : `결과 — ${teamNameOf(result.option.label)} 승리`}
        </p>
      )}

      {empty ? (
        <p className="mt-4 flex h-10 items-center justify-center rounded-md border border-dashed border-n-400 text-body-sm text-n-400">
          아직 참여가 없어요
        </p>
      ) : (
        <>
          {/*
            각 선택지의 풀 금액. **바 안이 아니라 바 밖 위**에 두고, 칸 폭을 따라가되 글자는
            **퍼센트 숫자 쪽(가운데 경계)으로 붙인다** — 금액과 퍼센트가 세로로 짝을 이뤄
            경계가 움직일 때 함께 움직인다.

            지분이 `0` 인 칸에는 금액을 그리지 않는다.

            **숫자는 `0` 에서 올라간다.** 칸 폭처럼 균등값에서 출발시켜 봤더니 `50 : 50` 인
            경기에서는 균등값이 곧 실제값이라 **아무것도 움직이지 않았다.**
          */}
          <div className="mt-4 flex text-body-sm tabular-nums text-n-400">
            {shown.map((option, index) => (
              <div
                className={`min-w-0 px-3 ${index === 0 ? 'text-right' : ''}`}
                key={option.optionIndex}
                style={{ width: `${barWidthBp(index) / 100}%` }}
              >
                <span className="block truncate">
                  {formatPool(
                    lerpAmount(flowFrom(option.optionIndex).pool, option.pool, progress),
                  ) ?? UNREADABLE}{' '}
                  P
                </span>
              </div>
            ))}
          </div>

          {/*
            두 칸 사이의 구분선 (S15P21A503-812). **목록 카드와 같은 규칙이다** — 근거는
            `BettingEventCard` 의 `dividerTone` 주석에 있다.

            `divide-x` 는 마지막이 아닌 칸의 바깥쪽 테두리라(Tailwind 4 의
            `:not(:last-child)` + `border-inline-end`), 지분 0 인 칸이 `shown` 에서 빠져
            자식이 하나면 남은 칸이 곧 `:last-child` 여서 선이 안 그려진다. 경계가
            count-up 으로 움직여도 선이 **첫 칸의 오른쪽 끝**이라 따라간다.
          */}
          <div className={`mt-1 flex divide-x-2 ${dividerTone} overflow-hidden rounded-md`}>
            {/*
              🔴 지분이 `0` 인 칸은 **아예 그리지 않는다.** 폭을 0 으로 줘도 좌우 `px-3` 은
              남아서, 24px 짜리 색 사리가 옆 칸의 퍼센트 위로 겹쳐 그려진다. `100 : 0` 에서
              실제로 나온 모습이다. 그 선택지의 팀 이름과 배당은 아래 카드에 그대로 있다.
            */}
            {shown.map((option, index) => {
              const teamName = teamNameOf(option.label)
              const teamColor = teamColorOf(teamName)

              /*
                아는 팀은 구단색을 꽉 채우고 흰 글씨를 얹는다. **모르는 팀은 중립색**이다 —
                라벨은 관리자 자유 입력이라 표에 없는 이름이 올 수 있고, 그때 색을 지어내면
                구단색인 척하는 가짜 색이 생긴다. 목록 카드와 같은 판단이다.
              */
              const tone =
                teamColor === undefined
                  ? index === 0
                    ? 'bg-navy-l2/20 text-navy'
                    : 'bg-n-50 text-n-500'
                  : 'text-n-0'

              return (
                <div
                  className={`flex min-w-0 items-center justify-between gap-2 px-3 py-2 text-body-sm tabular-nums ${tone} ${
                    index === 0 ? '' : 'flex-row-reverse'
                  }`}
                  key={option.optionIndex}
                  style={{
                    width: `${barWidthBp(index) / 100}%`,
                    ...(teamColor === undefined ? {} : { backgroundColor: teamColor }),
                  }}
                >
                  <span className="truncate font-medium">{teamName}</span>
                  <span>
                    {formatPoolShare(
                      Math.round(
                        lerp(flowFrom(option.optionIndex).shareBp, option.poolShareBp, progress),
                      ),
                    ) ?? UNREADABLE}
                  </span>
                </div>
              )
            })}
          </div>
        </>
      )}

      {/*
        고를 수 있을 때만 fieldset 으로 묶는다. 라디오 묶음은 그룹 이름이 있어야 보조기술이
        "몇 개 중 몇 번째" 를 읽어 준다. 표시 전용일 때는 묶을 것이 없다.
      */}
      <Group selectable={selectable}>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {options.map((option) => {
            const odds = formatOdds(
              lerpOdds(flowFrom(option.optionIndex).oddsBp, option.oddsBp, progress),
            )
            const selected = selectedOptionIndex === option.optionIndex
            /*
              내가 이미 건 카드 (S15P21A503-909). 고른 카드와 **같은 모양**으로 채운다 — 새 색을
              만들지 않는다. 고를 수 있는 화면에서는 쓰지 않는다: 거기서는 `selected` 가 그린다.
            */
            const mine = !selectable && myOptionIndex === option.optionIndex
            const filled = selected || mine
            const teamColor = teamColorOf(teamNameOf(option.label))

            /*
              🔴 **고른 카드는 그 팀의 구단색으로 꽉 찬다** (S15P21A503-705).

              전에는 8%(`14`)만 깔았다. 근거는 *"꽉 채우면 글자를 흰색으로 해야 하는데 한화가
              3.37 로 AA 미달"* 이었는데, 10팀을 다시 재 보니 **한화 하나만 걸리고 large
              text 기준(3:1)은 열 팀 모두 넘는다.** 그래서 **글자를 키워서 풀었다** — 팀 이름
              `text-h3`(20px bold), 배당 `text-metric-xl`(40px bold) 둘 다 large 에 해당한다.

              ⚠️ 작은 `예상 배당` 라벨(14px)만 한화에서 미달로 남는다. **그대로 두기로 했다**
              (2026-09-16 결정) — 숫자가 주 정보이고 라벨은 그 설명이며, 미선택 상태에서는 같은
              라벨이 네이비로 또렷하다. 색을 어둡게 하면 통과하지만 그건 구단 색이 아니게 된다.

              테두리는 고르지 않았을 때도 구단색이다. 어느 팀 칸인지 **고르기 전에** 알아야 한다.
              색표에 없는 팀은 네이비·회색으로 남는다 — 색을 지어내지 않는다.
            */
            const tone =
              teamColor === undefined
                ? undefined
                : filled
                  ? { borderColor: teamColor, backgroundColor: teamColor }
                  : { borderColor: teamColor }

            /*
              배당은 카드 **오른쪽 아래**에 둔다. 팀 이름과 한 줄로 맞추면 긴 팀 이름이 배당을
              밀어내 640~768px 에서 이름이 잘린다.
            */
            const figure = (
              <span className="mt-4 flex items-baseline justify-end gap-1.5">
                <span className={filled ? 'text-body-sm' : 'text-body-sm text-n-400'}>
                  {label}
                </span>
                <span className="text-metric-xl tabular-nums">{oddsText(odds)}</span>
              </span>
            )
            /*
              이긴 선택지에 뱃지를 붙인다 (S15P21A503-824). 위의 결과 줄이 이름을 말하지만,
              카드 둘이 나란히 있을 때 **어느 쪽인지는 글자를 맞춰 읽어야** 알 수 있었다.

              🔴 **색이 아니라 글자다.** 테두리를 이긴 쪽만 굵게 하거나 진 쪽을 흐리게 하는
              방식은 색·명암만으로 말하는 것이라 쓰지 않는다 (`fe/AGENTS.md`).

              ⚠️ **채워진 카드 위에서는 뱃지를 뒤집는다** (S15P21A503-909). 내가 건 팀이 이기면
              정산된 경기에서도 카드가 구단색으로 찬다 — 네이비 뱃지를 그대로 두면 네이비
              계열 구단(롯데 등) 면 위에서 안 보인다.
            */
            const isWinner =
              result.kind === 'winner' && result.option.optionIndex === option.optionIndex

            const name = (
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 break-words text-h3">{option.label}</span>
                {isWinner ? (
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-body-sm font-medium ${
                      filled ? 'bg-n-0 text-navy' : 'bg-navy text-n-0'
                    }`}
                  >
                    승리
                  </span>
                ) : null}
              </span>
            )

            return (
              <li className="min-w-0" key={option.optionIndex}>
                {selectable ? (
                  <label
                    className={`group ${selected ? OPTION_SELECTED : OPTION_IDLE}`}
                    onPointerEnter={placeRipple}
                    style={tone}
                  >
                    <HoverRipple color={teamColor} />
                    {/*
                      라디오를 감추지 않는다. 테두리 색만으로 선택을 알리면 색을 구분하지
                      못하는 사용자에게 아무것도 전달되지 않는다. 채워진 면 위에서는 흰색으로
                      그린다 — `accent-navy` 는 구단색에 묻힌다.
                    */}
                    <span className="relative flex min-w-0 items-center gap-2">
                      <input
                        checked={selected}
                        className={selected ? 'accent-n-0' : 'accent-navy'}
                        name="bet-option"
                        onChange={() => onSelect(option.optionIndex)}
                        type="radio"
                        value={option.optionIndex}
                      />
                      {name}
                    </span>
                    <span className="relative block">{figure}</span>
                  </label>
                ) : (
                  // 마감된 이벤트. 고를 수 없으니 퍼짐 효과도 없지만, 어느 팀 칸인지는
                  // 그때도 알아야 하므로 구단색 테두리는 그대로 둔다. 내가 건 칸은 채운다.
                  <div className={mine ? OPTION_SELECTED : OPTION_IDLE} style={tone}>
                    {name}
                    {figure}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </Group>

      {/*
        숫자를 어떻게 읽어야 하는지에 대한 주석 둘. **숫자 아래에 모아 둔다** (S15P21A503-653).
        예전에는 하나가 제목 밑에, 하나가 칸 아래에 흩어져 있었는데, 제목 밑의 것은 **아직 보지도
        않은 숫자를 설명하는 자리**였다. 구분선이 "숫자 / 숫자에 대한 주석" 을 가른다.

        전체 풀은 카드 머리(참여 인원 옆)로 옮겼다.

        ⚠️ `ℹ️` 같은 아이콘을 쓰지 않는다 — `styling.md` §Deferred Decisions 가 icon set 을
        미합의로 두고 있어, 여기서만 쓰면 나중에 세트가 정해질 때 전부 바꿔야 한다.
      */}
      <ul className="mt-4 flex flex-col gap-1 border-t border-n-100 pt-3 text-body-sm text-n-400">
        <li>※ {oddsNotice(status)}</li>
        <li>※ 비율은 돈이 몰린 정도이며 승리 확률이 아니에요.</li>
      </ul>
    </section>
  )
}

/**
 * 선택지 목록을 감싸는 껍데기.
 *
 * 고를 수 있을 때만 `fieldset` 이 된다. 표시 전용인데 `fieldset` 을 씌우면 보조기술이
 * 폼 그룹이라고 알리고, 사용자는 있지도 않은 입력을 찾는다.
 */
function Group({ selectable, children }: { selectable: boolean; children: React.ReactNode }) {
  if (!selectable) return children

  return (
    <fieldset>
      {/* 화면에는 바로 위 h2 가 이미 같은 말을 하고 있다. 두 번 보이게 두지 않는다. */}
      <legend className="sr-only">베팅할 팀 (하나만)</legend>
      {children}
    </fieldset>
  )
}
