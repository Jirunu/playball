import { useEffect, useState } from 'react'
import { CHARGE_STATUSES, type ChargeStatus } from '@app/shared'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { chargeAdapter } from '@/features/point-charge/adapters/chargeAdapter'
import { formatAmount } from '@/features/point-charge/lib/chargeAmount'
import type { ChargeResult } from '@/features/point-charge/model/types'

const FAILED = CHARGE_STATUSES[3]

const PAGE_SIZE = 10

/**
 * 상태 표시.
 *
 * **`PAID` 는 "처리 중" 이다.** 결제는 끝났고 민팅 확정을 기다리는 상태이며, 잔액은 아직
 * 늘지 않았다. 여기서 "완료" 라고 쓰면 사용자가 지갑에 없는 포인트를 있다고 읽는다.
 * `REQUESTED` 는 모킹 PG 흐름에 나타나지 않지만, 상태값 집합이 넷이라 표에는 둔다.
 */
const STATUS_LABELS: Record<ChargeStatus, string> = {
  REQUESTED: '접수됨',
  PAID: '처리 중',
  COMPLETED: '완료',
  FAILED: '실패',
}

const STATUS_TONES: Record<ChargeStatus, string> = {
  REQUESTED: 'text-n-400',
  PAID: 'text-pending',
  COMPLETED: 'text-success',
  FAILED: 'text-failed',
}

/**
 * 서버가 준 ISO 문자열을 그대로 보여줄 수 없으니 표시용으로 바꾼다.
 *
 * `Intl` 로만 다룬다 — 날짜 라이브러리를 팀 합의 없이 들이지 않는다. 값이 이상하면 원본을
 * 보여준다. 시각을 못 읽었다고 내역 전체를 죽이는 것보다 낫다.
 */
function formatMoment(value: string | undefined): string {
  if (value === undefined) return '-'

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value

  return new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed)
}

export default function ChargeHistory() {
  const [page, setPage] = useState<ChargeResult[] | null>(null)
  const [totalPages, setTotalPages] = useState(1)
  const [pageNumber, setPageNumber] = useState(1)
  const [error, setError] = useState<ErrorView | null>(null)
  // 재시도 트리거. 같은 페이지 번호로 setState 하면 값이 안 바뀌어 effect 가 다시 돌지 않는다.
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount

    void chargeAdapter
      .getCharges({ page: pageNumber, size: PAGE_SIZE }, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return
        setPage(value.items)
        setTotalPages(value.totalPages)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '충전 내역을 불러오지 못했습니다.'))
      })

    return () => controller.abort()
  }, [pageNumber, retryCount])

  if (error !== null) {
    return (
      <div className="rounded-md border border-failed bg-failed-bg p-4" role="alert">
        <p className="text-body-sm break-words text-failed">{error.message}</p>
        {error.requestId === undefined ? null : (
          <p className="mt-1 text-body-sm break-all text-failed">오류 번호: {error.requestId}</p>
        )}
        <button
          className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed hover:bg-n-50"
          onClick={() => {
            setError(null)
            setRetryCount((value) => value + 1)
          }}
          type="button"
        >
          다시 시도
        </button>
      </div>
    )
  }

  if (page === null) {
    return <p className="py-8 text-center text-body-sm text-n-400">불러오는 중…</p>
  }

  if (page.length === 0) {
    // 빈 목록은 오류가 아니다. 아직 충전한 적이 없을 뿐이다.
    return <p className="py-8 text-center text-body-sm text-n-400">아직 충전 내역이 없습니다.</p>
  }

  return (
    <div>
      {/* 표가 좁은 화면에서 잘리지 않게 가로 스크롤을 이 안에 가둔다. */}
      <div className="overflow-x-auto">
        <table className="w-full text-body-sm">
          <thead>
            <tr className="border-b border-n-100 text-left text-n-400">
              <th className="py-2 font-medium">일시</th>
              <th className="py-2 font-medium">금액</th>
              <th className="py-2 font-medium">상태</th>
              <th className="py-2 font-medium">트랜잭션</th>
            </tr>
          </thead>
          <tbody>
            {page.map((row) => (
              <tr className="border-b border-n-100 last:border-b-0" key={row.id}>
                <td className="py-3 whitespace-nowrap">{formatMoment(row.createdAt)}</td>
                <td className="py-3 tabular-nums whitespace-nowrap">
                  {formatAmount(row.amount)} P
                </td>
                <td className={`py-3 whitespace-nowrap ${STATUS_TONES[row.status]}`}>
                  {/* 색만으로 상태를 전달하지 않는다 — 문구가 상태를 말한다. */}
                  {STATUS_LABELS[row.status]}
                  {row.status === FAILED && row.failReason !== null ? (
                    <span className="block text-n-400">{row.failReason}</span>
                  ) : null}
                </td>
                <td className="py-3">
                  {/*
                    txHash 가 없다고 실패로 읽지 않는다 — "안 보냈다" 가 아니라 "보냈는지
                    모른다" 다(백엔드 DTO). 그래서 빈 칸으로만 둔다.
                  */}
                  {row.txHash === null ? (
                    <span className="text-n-400">-</span>
                  ) : (
                    <span className="font-mono break-all">{row.txHash}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages <= 1 ? null : (
        <div className="mt-4 flex items-center justify-center gap-3">
          <button
            className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium hover:bg-n-50 disabled:cursor-not-allowed disabled:opacity-60"
            disabled={pageNumber <= 1}
            onClick={() => {
              setPageNumber((value) => value - 1)
            }}
            type="button"
          >
            이전
          </button>
          <span className="text-body-sm tabular-nums text-n-400">
            {pageNumber} / {totalPages}
          </span>
          <button
            className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium hover:bg-n-50 disabled:cursor-not-allowed disabled:opacity-60"
            disabled={pageNumber >= totalPages}
            onClick={() => {
              setPageNumber((value) => value + 1)
            }}
            type="button"
          >
            다음
          </button>
        </div>
      )}

      {/* PAID 가 무슨 뜻인지 표에서만은 알기 어렵다. 표 밖에 한 번 설명한다. */}
      <p className="mt-3 text-body-sm text-n-400">
        “처리 중”은 결제가 끝나고 블록체인 반영을 기다리는 상태입니다. 반영되면 잔액에 더해집니다.
      </p>
    </div>
  )
}
