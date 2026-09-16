import { useEffect, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { raffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapter'
import type { RaffleEventsPage } from '@/features/raffle-events/model/types'

import RaffleCard from './RaffleCard'

/*
  최신순 고정이라 정렬·필터가 없고, 쪽 이동 UI 도 두지 않는다.

  ⚠️ 전에는 "예측 이벤트 목록(PublicEventList)과 같은 수준" 이라고 적어 두었는데 **그쪽은
  S15P21A503-571 에서 쪽 이동이 붙어 더 이상 같지 않다.** 응모 목록도 21번째부터는 화면에서
  도달할 수 없다는 뜻이다 — 여기서 고치지 않는 것은 그 티켓 범위 밖이기 때문이고, 별도
  작업이 필요하다.
*/
const PAGE = 1
const PAGE_SIZE = 20

export default function RaffleListPage() {
  const [result, setResult] = useState<RaffleEventsPage | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount
    void raffleEventsAdapter
      .getAll({ page: PAGE, size: PAGE_SIZE }, controller.signal)
      .then(setResult)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '응모 이벤트 목록을 불러오지 못했습니다.'))
      })
    return () => controller.abort()
  }, [retryCount])

  return (
    <section aria-labelledby="raffle-events-title">
      <div>
        <p className="text-body-sm font-medium text-n-400">응모 이벤트</p>
        <h1 id="raffle-events-title" className="mt-1 text-h1">
          응모 목록
        </h1>
        <p className="mt-2 text-body-sm text-n-400">
          마일리지를 넣고 추첨을 기다립니다. 로그인 없이도 열려 있는 이벤트를 확인할 수 있습니다.
        </p>
      </div>

      {/*
        **마일리지 패널이 여기 있었다** (S15P21A503-661 에서 걷어냈다). 헤더 자산 칩이 같은
        값을 `1,200 M` 으로 보여준다. 베팅 목록에도 같은 모양의 포인트 패널이 있었고 둘을
        함께 걷어냈다 — 두 목록이 다르게 생길 이유가 없다는 판단은 그대로다.

        ⚠️ 응답의 `myMileageBalance` 는 **아직 받는다.** 화면이 안 쓸 뿐이고, 목록 응답
        형태를 바꾸는 것은 BE 와 이야기할 일이다.
      */}

      <div className="mt-6" aria-live="polite">
        {!result && !error && (
          <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
        )}
        {error && (
          <div className="rounded-lg border border-failed bg-failed-bg p-6 text-center">
            <p className="text-body-sm text-failed">{error.message}</p>
            {error.requestId === undefined ? null : (
              <p className="mt-1 break-all text-body-sm text-failed">
                오류 번호: {error.requestId}
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                setResult(null)
                setError(null)
                setRetryCount((count) => count + 1)
              }}
              className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            >
              다시 시도
            </button>
          </div>
        )}
        {result?.items.length === 0 && (
          <div className="rounded-lg border border-dashed border-n-400 bg-n-0 py-12 text-center">
            <p className="text-body-sm font-medium text-n-500">
              현재 열려 있는 응모 이벤트가 없습니다.
            </p>
            <p className="mt-1 text-body-sm text-n-400">
              새로운 이벤트가 열리면 이곳에 표시됩니다.
            </p>
          </div>
        )}
        {result && result.items.length > 0 && (
          <>
            <p className="mb-3 text-body-sm text-n-400">
              최신 이벤트{' '}
              <span className="text-metric-sm tabular-nums text-navy">{result.items.length}</span>개
            </p>
            <ul className="space-y-3">
              {result.items.map((event) => (
                <li key={event.id}>
                  <RaffleCard event={event} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}
