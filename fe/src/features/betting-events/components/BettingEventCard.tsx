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

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

export default function BettingEventCard({ event }: BettingEventCardProps) {
  return (
    <article className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">이벤트 #{event.id}</p>
          <h2 className="mt-1 font-semibold text-slate-900">{event.title}</h2>
        </div>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
          {STATUS_LABELS[event.status]}
        </span>
      </div>
      <p className="mt-3 text-sm text-slate-600">
        선택지: {event.options.map((option) => option.label).join(' · ')}
      </p>
      <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          {/*
            온체인 마감(closesAt)이 아니라 화면 마감을 보여준다. 사용자가 실제로 참가할 수
            있는 시각이 이쪽이고, 그 사이 구간은 대기 중인 베팅을 체인에 밀어 넣는 여유다.
          */}
          <dt className="inline text-slate-500">참가 마감 </dt>
          <dd className="inline font-medium">{formatDate(event.displayClosesAt)}</dd>
        </div>
        <div>
          <dt className="inline text-slate-500">경기 시작 </dt>
          <dd className="inline font-medium">{formatDate(event.startsAt)}</dd>
        </div>
        <div>
          <dt className="inline text-slate-500">베팅 금액 </dt>
          <dd className="inline font-medium">
            {event.minBet} ~ {event.maxBet}
          </dd>
        </div>
        <div>
          <dt className="inline text-slate-500">생성 </dt>
          <dd className="inline font-medium">{formatDate(event.createdAt)}</dd>
        </div>
      </dl>
    </article>
  )
}
