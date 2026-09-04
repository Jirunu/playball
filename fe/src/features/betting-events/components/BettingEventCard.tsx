import type {
  BettingEvent,
  BettingEventStatus,
} from '@/features/betting-events/model/types'

type BettingEventCardProps = {
  event: BettingEvent
}

const STATUS_LABELS: Record<BettingEventStatus, string> = {
  OPEN: '진행 중',
  CLOSED: '마감',
  SETTLED: '정산 완료',
  CANCELLED: '취소',
}

const STATUS_STYLES: Record<BettingEventStatus, string> = {
  OPEN: 'bg-info-bg text-info',
  CLOSED: 'bg-n-50 text-n-500',
  SETTLED: 'bg-success-bg text-success',
  CANCELLED: 'bg-pending-bg text-pending',
}

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

function isJoinable(event: BettingEvent): boolean {
  if (event.status !== 'OPEN') return false

  const displayClosesAt = new Date(event.displayClosesAt).getTime()
  return !Number.isNaN(displayClosesAt) && displayClosesAt > Date.now()
}

export default function BettingEventCard({ event }: BettingEventCardProps) {
  return (
    <article className="rounded-lg border border-n-100 bg-n-0 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-body-sm tabular-nums text-n-400">이벤트 #{event.id}</p>
          <h2 className="mt-1 text-h3">{event.title}</h2>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            className={`rounded-full px-3 py-1 text-body-sm font-medium ${STATUS_STYLES[event.status]}`}
          >
            {STATUS_LABELS[event.status]}
          </span>
          {isJoinable(event) && (
            <span className="text-body-sm font-medium text-info">참가 가능</span>
          )}
        </div>
      </div>
      <p className="mt-3 text-body-sm text-n-400">
        선택지: {event.options.map((option) => option.label).join(' · ')}
      </p>
      {event.status === 'SETTLED' && event.aiSummary ? (
        <p className="mt-3 text-body-sm">경기 요약: {event.aiSummary}</p>
      ) : null}
      <dl className="mt-4 grid grid-cols-2 gap-2 text-body-sm">
        <div>
          {/*
            온체인 마감(closesAt)이 아니라 화면 마감을 보여준다. 사용자가 실제로 참가할 수
            있는 시각이 이쪽이고, 그 사이 구간은 대기 중인 베팅을 체인에 밀어 넣는 여유다.
          */}
          <dt className="inline text-n-400">참가 마감 </dt>
          <dd className="inline font-medium">{formatDate(event.displayClosesAt)}</dd>
        </div>
        <div>
          <dt className="inline text-n-400">경기 시작 </dt>
          <dd className="inline font-medium">{formatDate(event.startsAt)}</dd>
        </div>
        <div>
          <dt className="inline text-n-400">베팅 금액 </dt>
          <dd className="inline text-metric-sm tabular-nums">
            {event.minBet} ~ {event.maxBet}
          </dd>
        </div>
        <div>
          <dt className="inline text-n-400">생성 </dt>
          <dd className="inline font-medium">{formatDate(event.createdAt)}</dd>
        </div>
      </dl>
    </article>
  )
}
