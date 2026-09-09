import { Link } from 'react-router'

import { raffleDetailPath } from '@/app/routePaths'
import { formatMileage } from '@/features/raffle-events/lib/formatMileage'
import type { RaffleEvent } from '@/features/raffle-events/model/types'

import RaffleStatusChip from './RaffleStatusChip'

type RaffleCardProps = {
  event: RaffleEvent
}

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

/**
 * 아직 열리지 않은 이벤트인가.
 *
 * 서버 `status` 판정에 `opensAt` 이 들어가지 않아서, **시작 전 이벤트도 `OPEN` 으로 온다**
 * (`model/types.ts` 주석). 그래서 칩만 보면 진행 중과 구분되지 않는다.
 *
 * 칩은 서버 값 그대로 두고 — 프론트가 자기 시계로 상태를 뒤집지 않는다 — 안내를 한 줄
 * 덧붙이는 쪽을 택했다. `BettingEventCard` 의 "참가 가능" 라벨과 같은 방법이다.
 */
function isBeforeOpen(event: RaffleEvent): boolean {
  if (event.status !== 'OPEN') return false

  const opensAt = new Date(event.opensAt).getTime()
  return !Number.isNaN(opensAt) && opensAt > Date.now()
}

export default function RaffleCard({ event }: RaffleCardProps) {
  return (
    // 카드 전체가 링크다. 포커스 링은 바깥 Link 가 받는다.
    <Link
      to={raffleDetailPath(event.id)}
      className="block rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
    >
      <article className="rounded-lg border border-n-100 bg-n-0 p-6 hover:border-navy-l2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h3 className="break-words text-h3 text-navy">{event.title}</h3>
          <div className="flex flex-col items-end gap-1">
            <RaffleStatusChip status={event.status} />
            {isBeforeOpen(event) && (
              <span className="text-body-sm font-medium text-n-400">
                {formatDate(event.opensAt)} 오픈
              </span>
            )}
          </div>
        </div>

        <p className="mt-3 text-body-sm text-n-400">
          상품 <span className="font-medium text-n-500">{event.prize.name}</span> · 당첨{' '}
          {event.prize.quantity}명
        </p>

        <dl className="mt-4 grid grid-cols-2 gap-2 text-body-sm">
          <div>
            <dt className="inline text-n-400">1엔트리 </dt>
            <dd className="inline text-metric-sm tabular-nums">
              {formatMileage(event.entryPrice)} M
            </dd>
          </div>
          <div>
            <dt className="inline text-n-400">총 엔트리 </dt>
            <dd className="inline text-metric-sm tabular-nums">{event.totalEntries}</dd>
          </div>
          {/*
            null 은 비로그인, 0 은 로그인했고 안 넣음이다. `?? 0` 으로 덮으면 비로그인
            사용자에게 "0개 넣었다" 고 말하게 된다. 모르면 아예 그리지 않는다.
          */}
          {event.myEntries !== null && (
            <div>
              <dt className="inline text-n-400">내 엔트리 </dt>
              <dd className="inline text-metric-sm tabular-nums">{event.myEntries}</dd>
            </div>
          )}
          <div>
            <dt className="inline text-n-400">응모 마감 </dt>
            <dd className="inline font-medium">{formatDate(event.closesAt)}</dd>
          </div>
        </dl>
      </article>
    </Link>
  )
}
