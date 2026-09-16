import { useEffect, useState } from 'react'

import {
  formatOdds,
  formatPool,
  formatPoolShare,
  hasAnyPool,
  type OddsDisplay,
} from '@/features/betting-events/lib/odds'
import { teamNameOf } from '@/features/betting-events/lib/optionLabel'
import { teamColorOf } from '@/features/betting-events/lib/teamColor'
import type {
  BettingEventDetailOption,
  BettingEventStatus,
} from '@/features/betting-events/model/types'

type EventOddsPanelProps = {
  options: BettingEventDetailOption[]
  totalPool: string
  status: BettingEventStatus
  /** 지금 고른 선택지. `onSelect` 를 줄 때만 의미가 있다. */
  selectedOptionIndex?: number | null
  /**
   * 주면 각 선택지를 고를 수 있게 된다. 안 주면 지금까지처럼 표시 전용이다.
   *
   * 불리언 플래그(`selectable`)를 따로 두지 않는다 — 고를 수 있는데 고른 값을 받을 곳이
   * 없는 조합이 타입으로 만들어지지 않게 한다.
   */
  onSelect?: (optionIndex: number) => void
}

/** 선택지 카드. 경계는 1.4.11 때문에 `n-400` 아래로 못 내린다. */
const OPTION_CARD = 'block h-full rounded-md border p-3'
const OPTION_SELECTED = `${OPTION_CARD} border-navy bg-n-50`
const OPTION_IDLE = `${OPTION_CARD} border-n-400 bg-n-0 hover:bg-n-50`

/** 값을 읽을 수 없을 때. 목록 카드가 잘못된 시각에 쓰는 문구와 같다. */
const UNREADABLE = '확인 필요'

/** 배당을 산정할 수 없을 때. 서버 DTO 가 센티널에 지정한 표기다. */
const UNAVAILABLE = '—'

/** 카운트업이 도는 시간(ms). */
const COUNT_UP_MS = 900

/** 진행도를 정수로 다루는 배율. 금액은 `BigInt` 라 소수를 곱할 수 없다. */
const PERMILLE = 1000n

function oddsText(odds: OddsDisplay): string {
  if (odds.kind === 'value') return odds.text
  return odds.kind === 'unavailable' ? UNAVAILABLE : UNREADABLE
}

function oddsLabel(status: BettingEventStatus): string {
  return status === 'SETTLED' ? '확정 배당' : '예상 배당'
}

function oddsNotice(status: BettingEventStatus): string {
  return status === 'SETTLED'
    ? '배당률은 정산 결과가 반영된 확정 값입니다.'
    : '배당률은 현재 참여 현황 기준 예상값이며 정산 전까지 변동될 수 있습니다.'
}

/**
 * 화면을 연 직후 한 번 0 에서 1 까지 오르는 진행도 (S15P21A503-653).
 *
 * **값이 변했다는 신호가 아니라 화면을 열었다는 연출이다.** 상세는 진입할 때 한 번만
 * 조회하고 폴링하지 않으므로, 이것이 도는 동안 실제 숫자는 아무것도 바뀌지 않는다.
 *
 * 🔴 `prefers-reduced-motion: reduce` 면 **돌지 않는다.** 처음부터 1 을 돌려준다.
 *
 * ⚠️ animation 은 `fe/docs/conventions/styling.md` §Deferred Decisions 가 아직 합의 전으로
 * 둔 항목이다. 그래서 이 파일 안에 국소로 두고 **공용 훅으로 빼지 않는다.**
 */
function useCountUpProgress(): number {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const [progress, setProgress] = useState(reduce ? 1 : 0)

  useEffect(() => {
    if (reduce) return

    let frame = 0
    const startedAt = performance.now()

    const step = (now: number) => {
      const elapsed = Math.min(1, (now - startedAt) / COUNT_UP_MS)
      // 끝에서 감속한다. 등속이면 멈추는 순간이 뚝 끊겨 보인다.
      setProgress(1 - Math.pow(1 - elapsed, 3))
      if (elapsed < 1) frame = requestAnimationFrame(step)
    }

    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [reduce])

  return progress
}

/** 표시 단위 정수 문자열을 진행도만큼 줄인다. 읽을 수 없는 값은 그대로 흘려보낸다. */
function scaleAmount(amount: string, progress: number): string {
  if (!/^\d+$/.test(amount)) return amount

  return String((BigInt(amount) * BigInt(Math.round(progress * 1000))) / PERMILLE)
}

/**
 * 배당률을 진행도만큼 줄인다.
 *
 * 🔴 **`0` 까지 떨어뜨리지 않는다.** `0` 은 "산정할 배당이 없다" 는 센티널이라, 그대로 두면
 * 첫 프레임이 `—` 로 보였다가 숫자로 튄다. 최소 `1`(= `0.00배`)에서 출발시킨다. 진짜 센티널과
 * 읽을 수 없는 값은 애초에 건드리지 않는다.
 */
function scaleOdds(oddsBp: string, progress: number): string {
  if (!/^\d+$/.test(oddsBp)) return oddsBp

  const bp = BigInt(oddsBp)
  if (bp === 0n) return oddsBp

  const scaled = (bp * BigInt(Math.round(progress * 1000))) / PERMILLE
  return String(scaled > 0n ? scaled : 1n)
}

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
 * ⚠️ **목록의 `flexGrow: share || 1` 을 따라가지 않는다.** 그 식은 `0` 을 `1` 로 바꿔 놓아
 * `100 : 0` 을 `100 : 1` 로 그린다. 목록에는 값을 보여줄 다른 자리가 없어서 택한 타협이고,
 * 여기에는 아래 카드가 있다.
 */
export default function EventOddsPanel({
  options,
  totalPool,
  status,
  selectedOptionIndex = null,
  onSelect,
}: EventOddsPanelProps) {
  const empty = !hasAnyPool(totalPool)
  const selectable = onSelect !== undefined
  const progress = useCountUpProgress()
  const label = oddsLabel(status)

  /** 바에 실제로 그릴 칸. 지분이 `0` 인 선택지는 빠진다 (아래 🔴 주석). */
  const shown = options.filter((option) => option.poolShareBp > 0)

  /*
    **칸 폭은 균등 분할에서 실제 지분으로 옮겨 간다.** 바 전체 폭은 100% 로 고정이다.

    ⚠️ 처음에는 폭을 `0` 에서 키웠는데, 두 칸이 같은 비율로 늘어나 **경계가 멈춰 있는 것처럼**
    보였다. 비율을 보여주는 바에서 움직여야 하는 것은 경계다.
  */
  const evenShareBp = shown.length === 0 ? 0 : 10_000 / shown.length

  const barWidthBp = (index: number): number => {
    const share = shown[index]?.poolShareBp ?? 0
    return Math.round(evenShareBp + (share - evenShareBp) * progress)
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

      {empty ? (
        <p className="mt-4 flex h-10 items-center justify-center rounded-md border border-dashed border-n-400 text-body-sm text-n-400">
          아직 참여가 없습니다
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
                  {formatPool(scaleAmount(option.pool, progress)) ?? UNREADABLE} P
                </span>
              </div>
            ))}
          </div>

          <div className="mt-1 flex overflow-hidden rounded-md">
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
                    {formatPoolShare(Math.round(option.poolShareBp * progress)) ?? UNREADABLE}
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
            const odds = formatOdds(scaleOdds(option.oddsBp, progress))
            const selected = selectedOptionIndex === option.optionIndex
            const teamColor = teamColorOf(teamNameOf(option.label))

            /*
              고른 카드는 **그 팀의 구단색**을 입는다 — 바에서 고른 칸과 같은 색이라 무엇을
              골랐는지 두 번 확인할 필요가 없다.

              면을 꽉 채우지 않고 8%(`14`) 만 깐다. 꽉 채우면 글자를 흰색으로 바꿔야 하는데
              한화 이글스는 흰 글씨 대비가 3.37 로 AA 미달이다(`teamColor.ts`). 테두리만
              원색으로 세우면 비텍스트 대비 3:1 은 열 팀 모두 넘는다.

              색표에 없는 팀은 `OPTION_SELECTED`(네이비)로 남는다. 색을 지어내지 않는다.
            */
            const selectedTone =
              selected && teamColor !== undefined
                ? { borderColor: teamColor, backgroundColor: `${teamColor}14` }
                : undefined

            /*
              배당은 카드 **오른쪽 아래**에 둔다. 팀 이름과 한 줄로 맞추면 긴 팀 이름이 배당을
              밀어내 640~768px 에서 이름이 잘린다.
            */
            const figure = (
              <span className="mt-4 flex items-baseline justify-end gap-1.5">
                <span className="text-body-sm text-n-400">{label}</span>
                {/*
                  이 화면에서 **가장 큰 숫자**다 (`text-metric-lg`, 디자인 시스템의 최대치).
                  제목과 같은 크기이고 그 위는 없다 — 토큰에 없는 크기를 지어내지 않는다
                  (`styling.md`).
                */}
                <span className="text-metric-lg tabular-nums">{oddsText(odds)}</span>
              </span>
            )

            return (
              <li className="min-w-0" key={option.optionIndex}>
                {selectable ? (
                  <label className={selected ? OPTION_SELECTED : OPTION_IDLE} style={selectedTone}>
                    {/*
                      라디오를 감추지 않는다. 테두리 색만으로 선택을 알리면 색을 구분하지
                      못하는 사용자에게 아무것도 전달되지 않는다.
                    */}
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        checked={selected}
                        className="accent-navy"
                        name="bet-option"
                        onChange={() => onSelect(option.optionIndex)}
                        type="radio"
                        value={option.optionIndex}
                      />
                      <span className="min-w-0 break-words text-body font-medium">
                        {option.label}
                      </span>
                    </span>
                    {figure}
                  </label>
                ) : (
                  <div className={OPTION_IDLE}>
                    <span className="min-w-0 break-words text-body font-medium">
                      {option.label}
                    </span>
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
        <li>※ 비율은 돈이 몰린 정도이며 승리 확률이 아닙니다.</li>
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
