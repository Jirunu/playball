import { NO_WINNER_OPTION_INDEX } from '@app/shared'
import { useRef, useState } from 'react'

import { toErrorMessage } from '@/app/api/errorView'
import { adminBettingEventsAdapter } from '@/features/betting-events/adapters/adminBettingEventsAdapter'
import BettingEventCard from '@/features/betting-events/components/BettingEventCard'
import {
  canCancelBettingEvent,
  canSettleBettingEvent,
  CANCELLATION_BLOCKED_MESSAGE,
  SETTLEMENT_BLOCKED_MESSAGE,
  type BettingEvent,
  type CancelBettingEventResponse,
  type SettleBettingEventResponse,
} from '@/features/betting-events/model/types'
import { describeChain, TxHashLink } from '@/features/wallet'

/**
 * 체인 이름 (S15P21A503-846). 전에는 `80002` 라는 번호가 그대로 찍혔다 — 저장된 값이지만
 * 그 번호가 어느 망인지는 관리자도 외우고 있지 않다.
 *
 * **모르는 체인이면 번호를 그대로 둔다.** 기록에 남은 chainId 는 지금 설정된 체인과 다를 수
 * 있고(`describeChain` 주석), 이름을 모른다고 값을 감추면 근거가 사라진다.
 */
function chainLabel(chainId: number): string {
  return describeChain(chainId)?.name ?? String(chainId)
}

type AdminBettingEventCardProps = {
  event: BettingEvent
  /** 남은 시간 뱃지가 쓰는 시각. 목록이 타이머 하나를 돌려 내려 준다 (S15P21A503-528). */
  now: number
}

export default function AdminBettingEventCard({ event, now }: AdminBettingEventCardProps) {
  const [isSettlementOpen, setIsSettlementOpen] = useState(false)
  const [selectedOptionIndex, setSelectedOptionIndex] = useState<number | null>(null)
  const [isSettlementConfirming, setIsSettlementConfirming] = useState(false)
  const [isSettlementSubmitting, setIsSettlementSubmitting] = useState(false)
  const [settlementResult, setSettlementResult] = useState<SettleBettingEventResponse | null>(null)
  const [settlementError, setSettlementError] = useState<string | null>(null)
  const [isCancellationOpen, setIsCancellationOpen] = useState(false)
  const [isCancellationConfirming, setIsCancellationConfirming] = useState(false)
  const [isCancellationSubmitting, setIsCancellationSubmitting] = useState(false)
  const [cancellationResult, setCancellationResult] = useState<CancelBettingEventResponse | null>(
    null,
  )
  const [cancellationError, setCancellationError] = useState<string | null>(null)
  const settlementSubmitLockRef = useRef(false)
  const cancellationSubmitLockRef = useRef(false)

  const selectedOption = event.options.find(
    (option) => option.optionIndex === selectedOptionIndex,
  )

  /*
    🔴 **무승부는 `event.options` 에 없다** (S15P21A503-659). 고를 선택지가 없는 것이
    무승부이고, 그래서 예약 번호(`NO_WINNER_OPTION_INDEX`)를 쓴다. `selectedOption` 은
    그 번호에서 `undefined` 가 되므로 확인·접수 화면이 `승자: ` 뒤를 비운 채 띄운다.

    **되돌릴 수 없는 요청을 확인시키는 자리라 빈 칸을 허용하지 않는다.** 표시용 이름은
    여기 한 곳에서 정하고 아래 두 자리가 같은 값을 읽는다.
  */
  const isNoWinnerSelected = selectedOptionIndex === NO_WINNER_OPTION_INDEX
  const selectedResultLabel = isNoWinnerSelected ? '무승부' : (selectedOption?.label ?? null)

  const handleSettlementConfirm = async () => {
    if (selectedOptionIndex === null || settlementSubmitLockRef.current) return
    if (!canSettleBettingEvent(event)) {
      setSettlementError(SETTLEMENT_BLOCKED_MESSAGE)
      return
    }

    settlementSubmitLockRef.current = true
    setIsSettlementSubmitting(true)
    setSettlementError(null)
    try {
      const response = await adminBettingEventsAdapter.settle({
        eventId: event.id,
        winningOptionIndex: selectedOptionIndex,
      })
      setSettlementResult(response)
      setIsSettlementConfirming(false)
    } catch (cause) {
      setSettlementError(toErrorMessage(cause, '결과 확정 요청을 보내지 못했습니다.'))
    } finally {
      settlementSubmitLockRef.current = false
      setIsSettlementSubmitting(false)
    }
  }

  const handleCancellationConfirm = async () => {
    if (cancellationSubmitLockRef.current) return
    if (!canCancelBettingEvent(event)) {
      setCancellationError(CANCELLATION_BLOCKED_MESSAGE)
      return
    }

    cancellationSubmitLockRef.current = true
    setIsCancellationSubmitting(true)
    setCancellationError(null)
    try {
      const response = await adminBettingEventsAdapter.cancel({ eventId: event.id })
      setCancellationResult(response)
      setIsCancellationConfirming(false)
    } catch (cause) {
      setCancellationError(toErrorMessage(cause, '이벤트 취소 요청을 보내지 못했습니다.'))
    } finally {
      cancellationSubmitLockRef.current = false
      setIsCancellationSubmitting(false)
    }
  }

  const showSettlement = canSettleBettingEvent(event)
  const showCancellation = canCancelBettingEvent(event)

  return (
    <div>
      {/*
        마감 두 개를 초까지 적게 켠다 (S15P21A503-791). **관리자 화면에서만 켠다** — 결과
        확정을 누르는 사람에게는 두 값의 간격이 곧 자기 일의 타이밍이다. 그리는 것은
        카드가 하고 판정은 여기서 한다 (`hot` 과 같은 규칙).
      */}
      <BettingEventCard event={event} now={now} showCloseTimes />
      {showSettlement ? (
        <div className="mt-2 rounded-lg border border-n-100 bg-n-0 p-4">
          {settlementResult ? (
            <div className="space-y-3 text-body-sm" role="status">
              {/*
                `승자 확정` 이라고 단정하지 않는다 — 무승부는 승자가 없는 확정이다.
                조사를 피해 `결과 —` 로 끊는다 (`무승부로` / `두산 베어스 승으로` 처럼
                받침에 따라 갈리는 말을 넣지 않는다).
              */}
              <p>
                결과 확정 요청을 접수했습니다 — <span className="font-medium">{selectedResultLabel}</span>.
                인덱서가 결과를 반영하면 정산 완료 상태로 바뀝니다.
              </p>
              <dl className="space-y-1 rounded-md bg-n-25 p-3">
                <div>
                  <dt className="inline text-n-400">트랜잭션 해시 </dt>
                  <dd className="break-all font-mono">
                    <TxHashLink
                      chainId={settlementResult.chainId}
                      txHash={settlementResult.txHash}
                    />
                  </dd>
                </div>
                <div>
                  <dt className="inline text-n-400">체인 </dt>
                  <dd className="inline">{chainLabel(settlementResult.chainId)}</dd>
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
                aria-expanded={isSettlementOpen}
                onClick={() => {
                  setIsSettlementOpen((open) => !open)
                  setSettlementError(null)
                }}
                className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              >
                {isSettlementOpen ? '결과 확정 닫기' : '결과 확정'}
              </button>
              {isSettlementOpen && !isSettlementConfirming ? (
                <form
                  className="mt-4 space-y-4"
                  onSubmit={(eventObject) => {
                    eventObject.preventDefault()
                    if (selectedOptionIndex !== null) setIsSettlementConfirming(true)
                  }}
                >
                  <fieldset className="space-y-2">
                    <legend className="text-body-sm font-medium">결과 선택</legend>
                    <p className="text-body-sm text-n-400">
                      마감된 이벤트의 결과를 하나 선택하세요.
                    </p>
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
                    {/*
                      🔴 **무승부는 선택지 목록 밖에서 온다** (S15P21A503-659). 승패 선택지
                      뒤에 두어 `event.options` 의 순서(= 온체인 `optionIndex`)를 건드리지
                      않는다 — 그 순서는 메타데이터 해시에 들어간다.

                      보내는 값은 `NO_WINNER_OPTION_INDEX` 다. **255 를 손으로 적지 않는다** —
                      컨트랙트(`PredictionMarket._NO_WINNER`)·BE 와 같은 상수를 써야 한쪽만
                      바뀌었을 때 무승부가 일반 정산으로 조용히 처리되는 사고가 없다.

                      괄호 안이 결과를 말한다. 관리자가 "무승부" 만 보고 취소(전액 환불)와
                      같은 것으로 짐작하지 않게 한다.
                    */}
                    <label className="flex items-center gap-2 text-body-sm">
                      <input
                        type="radio"
                        name={`settlement-option-${event.id}`}
                        value={NO_WINNER_OPTION_INDEX}
                        checked={isNoWinnerSelected}
                        onChange={() => setSelectedOptionIndex(NO_WINNER_OPTION_INDEX)}
                      />
                      무승부 (적중자 0명 · 판돈 전액 회수)
                    </label>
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
              {isSettlementOpen && isSettlementConfirming ? (
                <div
                  className="mt-4 space-y-4"
                  role="alertdialog"
                  aria-labelledby={`settlement-confirm-${event.id}`}
                >
                  {isSettlementSubmitting ? (
                    <p className="text-body-sm" role="status">
                      결과 확정 요청을 보내는 중입니다. 잠시만 기다려 주세요.
                    </p>
                  ) : null}
                  <div>
                    <h3 id={`settlement-confirm-${event.id}`} className="text-body-sm font-medium">
                      확정 내용을 확인하세요
                    </h3>
                    <p className="mt-2 text-body-sm">이벤트 #{event.id}: {event.title}</p>
                    <p className="text-body-sm">결과: <strong>{selectedResultLabel}</strong></p>
                    {/*
                      무승부만 **돈이 어디로 가는지**를 한 줄 더 적는다. 취소와 결과가
                      정반대(전액 회수 ↔ 전액 환불)인데 관리자 화면에서 두 버튼이 나란히
                      있어서, 여기서 갈라 주지 않으면 되돌릴 수 없는 요청을 바꿔 누를 수 있다.
                    */}
                    {isNoWinnerSelected ? (
                      <p className="mt-2 text-body-sm">
                        참가자 전원이 미지급되고 판돈 전액이 회수됩니다. 원금이 돌아가는
                        이벤트 취소와 다릅니다.
                      </p>
                    ) : null}
                    <p className="mt-2 text-body-sm text-failed">결과 확정은 되돌릴 수 없습니다.</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setIsSettlementConfirming(false)}
                      disabled={isSettlementSubmitting}
                      className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:opacity-50"
                    >
                      다시 선택
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSettlementConfirm()}
                      disabled={isSettlementSubmitting}
                      className="rounded-md bg-failed px-3 py-2 text-body-sm font-medium text-n-0 outline-none hover:opacity-90 focus-visible:ring-3 focus-visible:ring-failed focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isSettlementSubmitting ? '요청 중…' : '확정 요청 보내기'}
                    </button>
                  </div>
                </div>
              ) : null}
              {settlementError ? (
                <p className="mt-3 text-body-sm text-failed" role="alert">{settlementError}</p>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {showCancellation ? (
        <div className="mt-2 rounded-lg border border-n-100 bg-n-0 p-4">
          {cancellationResult ? (
            <div className="space-y-3 text-body-sm" role="status">
              <p>
                이벤트 취소 요청을 접수했습니다. 참가자 전원의 원금이 전액 환불되며 수수료(rake)는
                없습니다. 인덱서가 반영하면 취소 상태로 바뀝니다.
              </p>
              <dl className="space-y-1 rounded-md bg-n-25 p-3">
                <div>
                  <dt className="inline text-n-400">트랜잭션 해시 </dt>
                  <dd className="break-all font-mono">
                    <TxHashLink
                      chainId={cancellationResult.chainId}
                      txHash={cancellationResult.txHash}
                    />
                  </dd>
                </div>
                <div>
                  <dt className="inline text-n-400">체인 </dt>
                  <dd className="inline">{chainLabel(cancellationResult.chainId)}</dd>
                </div>
              </dl>
              <p className="text-n-400">
                목록이 `CANCELLED`로 바뀌기 전까지 취소 요청이 반영 대기 중입니다.
              </p>
            </div>
          ) : (
            <>
              <button
                type="button"
                aria-expanded={isCancellationOpen}
                onClick={() => {
                  setIsCancellationOpen((open) => !open)
                  setCancellationError(null)
                }}
                className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              >
                {isCancellationOpen ? '이벤트 취소 닫기' : '이벤트 취소'}
              </button>
              {isCancellationOpen && !isCancellationConfirming ? (
                <div className="mt-4 space-y-3 text-body-sm">
                  <p>
                    참가자 전원의 원금이 전액 환불됩니다. 취소 처리에는 수수료(rake)가 없습니다.
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsCancellationConfirming(true)}
                    className="rounded-md bg-failed px-3 py-2 text-body-sm font-medium text-n-0 outline-none hover:opacity-90 focus-visible:ring-3 focus-visible:ring-failed focus-visible:ring-offset-2"
                  >
                    다음
                  </button>
                </div>
              ) : null}
              {isCancellationOpen && isCancellationConfirming ? (
                <div
                  className="mt-4 space-y-4"
                  role="alertdialog"
                  aria-labelledby={`cancellation-confirm-${event.id}`}
                >
                  {isCancellationSubmitting ? (
                    <p className="text-body-sm" role="status">
                      이벤트 취소 요청을 보내는 중입니다. 잠시만 기다려 주세요.
                    </p>
                  ) : null}
                  <div>
                    <h3 id={`cancellation-confirm-${event.id}`} className="text-body-sm font-medium">
                      취소 내용을 확인하세요
                    </h3>
                    <p className="mt-2 text-body-sm">이벤트 #{event.id}: {event.title}</p>
                    <p className="text-body-sm">참가자 원금: 전액 환불</p>
                    <p className="text-body-sm">수수료(rake): 없음</p>
                    <p className="mt-2 text-body-sm text-failed">이벤트 취소는 되돌릴 수 없습니다.</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setIsCancellationConfirming(false)}
                      disabled={isCancellationSubmitting}
                      className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:opacity-50"
                    >
                      다시 확인
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCancellationConfirm()}
                      disabled={isCancellationSubmitting}
                      className="rounded-md bg-failed px-3 py-2 text-body-sm font-medium text-n-0 outline-none hover:opacity-90 focus-visible:ring-3 focus-visible:ring-failed focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isCancellationSubmitting ? '요청 중…' : '취소 요청 보내기'}
                    </button>
                  </div>
                </div>
              ) : null}
              {cancellationError ? (
                <p className="mt-3 text-body-sm text-failed" role="alert">{cancellationError}</p>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
