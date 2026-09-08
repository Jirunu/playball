import {
  formatOdds,
  formatPool,
  formatPoolShare,
  hasAnyPool,
  type OddsDisplay,
} from '@/features/betting-events/lib/odds'
import type {
  BettingEventDetailOption,
  BettingEventStatus,
} from '@/features/betting-events/model/types'

type EventOddsPanelProps = {
  options: BettingEventDetailOption[]
  totalPool: string
  status: BettingEventStatus
}

/** 값을 읽을 수 없을 때. 목록 카드가 잘못된 시각에 쓰는 문구와 같다. */
const UNREADABLE = '확인 필요'

/** 배당을 산정할 수 없을 때. 서버 DTO 가 센티널에 지정한 표기다. */
const UNAVAILABLE = '—'

function oddsText(odds: OddsDisplay): string {
  if (odds.kind === 'value') return odds.text
  return odds.kind === 'unavailable' ? UNAVAILABLE : UNREADABLE
}

function oddsPresentation(status: BettingEventStatus) {
  if (status === 'SETTLED') {
    return {
      label: '확정 배당',
      description: '정산 결과가 반영된 확정 배당입니다.',
      className: 'bg-success-bg text-success',
    }
  }

  return {
    label: '예상 배당',
    description: '현재 참여 현황 기준 예상값이며 정산 전까지 변동될 수 있습니다.',
    className: 'bg-info-bg text-info',
  }
}

/**
 * 상세 화면의 선택지 칸. 선택지마다 풀·풀 지분·현재 풀 기준 배당률을 함께 그린다.
 *
 * **선택지 목록과 참여 현황을 한 칸으로 합쳐 둔다.** 따로 두면 같은 팀 이름이 한 화면에 두 번
 * 나오고, 사용자가 두 목록을 눈으로 대조해야 한다.
 *
 * 아무도 걸지 않은 이벤트에서는 서버가 지분 `0` 과 배당률 센티널을 내린다. 그때
 * **`50 : 50` · `1.0배` 로 그리지 않는다** — 배당률은 원금을 포함하고 수수료 5% 가 이미
 * 빠져서 최대치가 `0.95배` 이고, `1.0배` 는 "건 만큼은 돌려받는다" 로 읽히는 거짓 정보다.
 * 지분도 실제로는 "0 대 0" 이지 "반반" 이 아니다. 빈 막대로 어느 쪽도 유리해 보이지 않게 한다.
 */
export default function EventOddsPanel({ options, totalPool, status }: EventOddsPanelProps) {
  const empty = !hasAnyPool(totalPool)
  const presentation = oddsPresentation(status)

  return (
    <section aria-labelledby="event-options-heading" className="mt-6">
      <h2 id="event-options-heading" className="text-h3">
        선택지
      </h2>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-3 py-1 text-body-sm font-medium ${presentation.className}`}>
          {presentation.label}
        </span>
        <p className="text-body-sm text-n-400">{presentation.description}</p>
      </div>

      {empty && (
        <p className="mt-3 text-body-sm text-n-400">
          아직 참여가 없습니다. 첫 참여가 들어오면 풀 비율과 배당률이 표시됩니다.
        </p>
      )}

      <ul className="mt-3 flex flex-col gap-4">
        {options.map((option) => {
          const share = formatPoolShare(option.poolShareBp)
          const pool = formatPool(option.pool)
          const odds = formatOdds(option.oddsBp)

          // 두 지분의 합이 100% 가 아닐 수 있다 — 서버가 기준점을 내림해 66.66 + 33.33 이
          // 된다. 없는 0.01% 를 어느 쪽에 붙일 근거가 없어 각자의 값으로 그린다.
          // 1200px 컨테이너에서 0.01% 는 0.12px 라 눈에 보이지 않는다.
          const fillWidth = empty || share === null ? 0 : option.poolShareBp / 100

          return (
            <li key={option.optionIndex} className="min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="min-w-0 break-words text-body font-medium">{option.label}</span>
                <span className="text-metric-md tabular-nums">{oddsText(odds)}</span>
              </div>
              <div
                role="img"
                aria-label={`${option.label} 풀 비율 ${empty ? '없음' : (share ?? UNREADABLE)}`}
                className="mt-2 h-3 w-full overflow-hidden rounded-sm border border-n-400 bg-n-50"
              >
                <div className="h-full bg-navy" style={{ width: `${fillWidth}%` }} />
              </div>
              <p className="mt-1 text-body-sm text-n-400">
                <span className="text-metric-sm tabular-nums text-navy">
                  {empty ? UNAVAILABLE : (share ?? UNREADABLE)}
                </span>
                {' · '}
                <span className="tabular-nums">{pool ?? UNREADABLE}</span> 포인트
              </p>
            </li>
          )
        })}
      </ul>

      <p className="mt-4 text-body-sm text-n-400">
        전체 <span className="text-metric-sm tabular-nums text-navy">
          {formatPool(totalPool) ?? UNREADABLE}
        </span>{' '}
        포인트
      </p>

      <ul className="mt-3 flex flex-col gap-1 text-body-sm text-n-400">
        <li>비율은 돈이 몰린 정도이며 승리 확률이 아닙니다.</li>
        <li>배당률은 현재 풀 기준이라 마감까지 바뀌고, 내가 걸 금액은 반영되어 있지 않습니다.</li>
      </ul>
    </section>
  )
}
