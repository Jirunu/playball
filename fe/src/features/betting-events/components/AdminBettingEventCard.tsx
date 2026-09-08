import { useRef, useState } from 'react'

import { adminBettingEventsAdapter } from '@/features/betting-events/adapters/adminBettingEventsAdapter'
import BettingEventCard from '@/features/betting-events/components/BettingEventCard'
import {
  canSettleBettingEvent,
  SETTLEMENT_BLOCKED_MESSAGE,
  type BettingEvent,
  type SettleBettingEventResponse,
} from '@/features/betting-events/model/types'

type AdminBettingEventCardProps = {
  event: BettingEvent
}

export default function AdminBettingEventCard({ event }: AdminBettingEventCardProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [selectedOptionIndex, setSelectedOptionIndex] = useState<number | null>(null)
  const [isConfirming, setIsConfirming] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [result, setResult] = useState<SettleBettingEventResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const submitLockRef = useRef(false)

  if (!canSettleBettingEvent(event)) return <BettingEventCard event={event} />

  const selectedOption = event.options.find(
    (option) => option.optionIndex === selectedOptionIndex,
  )

  const handleConfirm = async () => {
    if (selectedOptionIndex === null || submitLockRef.current) return
    if (!canSettleBettingEvent(event)) {
      setError(SETTLEMENT_BLOCKED_MESSAGE)
      return
    }

    submitLockRef.current = true
    setIsSubmitting(true)
    setError(null)
    try {
      const response = await adminBettingEventsAdapter.settle({
        eventId: event.id,
        winningOptionIndex: selectedOptionIndex,
      })
      setResult(response)
      setIsConfirming(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '결과 확정 요청을 보내지 못했습니다.')
    } finally {
      submitLockRef.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <div>
      <BettingEventCard event={event} />
      <div className="mt-2 rounded-lg border border-n-100 bg-n-0 p-4">
        {result ? (
          <div className="space-y-3 text-body-sm" role="status">
            <p>
              <span className="font-medium">{selectedOption?.label}</span> 승자 확정 요청을
              접수했습니다. 인덱서가 결과를 반영하면 정산 완료 상태로 바뀝니다.
            </p>
            <dl className="space-y-1 rounded-md bg-n-25 p-3">
              <div>
                <dt className="inline text-n-400">트랜잭션 해시 </dt>
                <dd className="break-all font-mono">{result.txHash}</dd>
              </div>
              <div>
                <dt className="inline text-n-400">체인 </dt>
                <dd className="inline tabular-nums">{result.chainId}</dd>
              </div>
            </dl>
            <p className="text-n-400">
              현재 이벤트는 아직 마감 상태로 보입니다. 목록이 `SETTLED`로 바뀌기 전까지
              확정 요청이 반영 대기 중입니다.
            </p>
          </div>
        ) : (
          <>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => {
                setIsOpen((open) => !open)
                setError(null)
              }}
              className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            >
              {isOpen ? '결과 확정 닫기' : '결과 확정'}
            </button>

            {isOpen && !isConfirming ? (
              <form
                className="mt-4 space-y-4"
                onSubmit={(eventObject) => {
                  eventObject.preventDefault()
                  if (selectedOptionIndex !== null) setIsConfirming(true)
                }}
              >
                <fieldset className="space-y-2">
                  <legend className="text-body-sm font-medium">승자 선택</legend>
                  <p className="text-body-sm text-n-400">마감된 이벤트의 승자 하나를 선택하세요.</p>
                  {event.options.map((option) => (
                    <label key={option.optionIndex} className="flex items-center gap-2 text-body-sm">
                      <input
                        type="radio"
                        name={`settlement-option-${event.id}`}
                        value={option.optionIndex}
                        checked={selectedOptionIndex === option.optionIndex}
                        onChange={() => setSelectedOptionIndex(option.optionIndex)}
                      />
                      {option.label}
                    </label>
                  ))}
                </fieldset>
                <button
                  type="submit"
                  disabled={selectedOptionIndex === null}
                  className="rounded-md bg-navy px-3 py-2 text-body-sm font-medium text-n-0 outline-none hover:bg-navy-l1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  다음
                </button>
              </form>
            ) : null}

            {isOpen && isConfirming ? (
              <div
                className="mt-4 space-y-4"
                role="alertdialog"
                aria-labelledby={`settlement-confirm-${event.id}`}
              >
                {isSubmitting ? (
                  <p className="text-body-sm" role="status">
                    결과 확정 요청을 보내는 중입니다. 잠시만 기다려 주세요.
                  </p>
                ) : null}
                <div>
                  <h3 id={`settlement-confirm-${event.id}`} className="text-body-sm font-medium">
                    확정 내용을 확인하세요
                  </h3>
                  <p className="mt-2 text-body-sm">이벤트 #{event.id}: {event.title}</p>
                  <p className="text-body-sm">승자: <strong>{selectedOption?.label}</strong></p>
                  <p className="mt-2 text-body-sm text-failed">결과 확정은 되돌릴 수 없습니다.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setIsConfirming(false)}
                    disabled={isSubmitting}
                    className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:opacity-50"
                  >
                    다시 선택
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirm()}
                    disabled={isSubmitting}
                    className="rounded-md bg-failed px-3 py-2 text-body-sm font-medium text-n-0 outline-none hover:opacity-90 focus-visible:ring-3 focus-visible:ring-failed focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isSubmitting ? '요청 중…' : '확정 요청 보내기'}
                  </button>
                </div>
              </div>
            ) : null}

            {error ? <p className="mt-3 text-body-sm text-failed" role="alert">{error}</p> : null}
          </>
        )}
      </div>
    </div>
  )
}
