import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'
import { raffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapter'
import { readSeenResults } from '@/features/raffle-events/lib/resultSeen'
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

/**
 * 라임 면 위의 네이비 버튼 (S15P21A503-692).
 *
 * **라임 위에 라임 버튼을 두면 경계가 안 보인다** — `AppHeader` 의 충전 버튼이 같은 이유로
 * 네이비를 쓴다. `focus-visible:ring-offset-lime` 도 그래서 필요하다: 기본 오프셋은 흰색이라
 * 라임 위에서 흰 테두리가 떠 보인다.
 */
const GO_BET_BUTTON =
  'shrink-0 rounded-full bg-navy px-5 py-2.5 font-medium text-n-0 outline-none hover:bg-navy-l1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 focus-visible:ring-offset-lime'

export default function RaffleListPage() {
  /*
    이미 본 추첨 결과 (S15P21A503-866). **목록이 한 번 읽어 카드에 내려 준다** — 카드마다
    읽으면 한 화면에 `localStorage` 접근이 20번 생긴다 (`now` 를 내려 주는 것과 같은 이유).

    화면이 떠 있는 동안 바뀌지 않는다. 결과 페이지를 다녀오면 이 화면은 다시 마운트되고
    그때 새로 읽는다 — 같은 탭에서 값이 바뀌는 경로가 그것뿐이다.

    비로그인이면 빈 객체다. 개인 결과를 받지 못하니 적어 둔 것도 없다.
  */
  const { user } = useAuth()
  const seenResults = readSeenResults(user?.userId ?? null)

  const [result, setResult] = useState<RaffleEventsPage | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  /*
    마감 카운트다운이 쓰는 시각 (S15P21A503-692).

    **타이머는 이 화면에 하나뿐이다.** 카드마다 걸면 한 화면에 20개가 생기고, 값이 서로
    미세하게 어긋나 같은 순간에 다른 분을 가리킨다. 시작 전 판정(`isBeforeOpen`)도 같은
    값을 본다 — 한 카드가 두 시계를 볼 이유가 없다.

    1초 간격이다. 표기는 분까지라 60번 중 59번은 같은 글자를 다시 그리지만, 12시간 경계를
    초 단위로 정확히 잡으려면 이 간격이 필요하다 (`PublicEventList` 와 같은 판단).
  */
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void retryCount
    void raffleEventsAdapter
      .getAll({ page: PAGE, size: PAGE_SIZE }, controller.signal)
      .then(setResult)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '응모 이벤트 목록을 불러오지 못했어요.'))
      })
    return () => controller.abort()
  }, [retryCount])

  return (
    <section aria-labelledby="raffle-events-title">
      <div>
        {/*
          눈썹 문구(`응모 이벤트`)를 뺐다 (S15P21A503-692). 바로 아래 제목이 같은 말을 한 번
          더 하고 있었다.
        */}
        <h1 id="raffle-events-title" className="text-h1">
          응모 이벤트 목록
        </h1>
        {/*
          설명이 무엇을 말해야 하는가 (S15P21A503-692). 전에는 *"마일리지를 넣고 추첨을
          기다립니다"* 로 **무엇인지**를 말했는데, 사용자가 실제로 몰라서 헷갈리는 것은
          **여러 번 넣어도 되는가**다. 비로그인 조회 가능 여부는 화면이 이미 증명한다.
        */}
        <p className="mt-2 text-body-sm text-n-400">응모는 마감 전까지 여러 번 참여할 수 있어요.</p>
      </div>

      {/*
        마일리지를 어디서 얻는지 알린다 (S15P21A503-692).

        🔴 **충전이 아니라 베팅으로 쌓인다.** `mileage_grants.betId` 가 UNIQUE 이고 백엔드
        DTO 가 *"베팅액의 10% 를 적립 시점에 계산해 둔 값"* 이라고 적어 두었다 — 충전에는
        적립이 붙지 않는다. 충전으로 안내하면 돈을 넣고도 마일리지가 안 생긴다.

        **라임 면을 쓴다.** 응모 화면에 온 사람은 마일리지를 쓰러 왔는데 **그것을 어디서
        얻는지 모르는 것**이 이 화면에서 막히는 첫 지점이고, 답이 이 화면 밖(베팅)에 있다.
        작은 회색 한 줄로는 그 길을 알릴 수 없다.

        ⚠️ 헤더의 `충전 ›` 과 카드의 `진행 중` 칩도 라임이다. 면이 가장 넓은 이것이 먼저
        읽히지만, **한 화면의 라임이 셋**이라는 사실은 남는다 (결과 문서에 적었다).
      */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg bg-lime px-6 py-4">
        <div className="min-w-0">
          {/*
            **어디서 쌓이는가**를 크게 쓴다. 비율(10%)은 그 다음 질문이라 괄호로 내린다 —
            이 화면에서 막히는 것은 "얼마나" 가 아니라 "어디서" 다.
          */}
          <p className="break-keep text-h3 text-navy">마일리지는 베팅 참여 시 쌓여요!</p>
          {/* 라임 위에서는 `n-400` 이 흐려진다. 디자인시스템의 라임 전용 글자색을 쓴다. */}
          <p className="mt-0.5 break-keep text-body-sm text-lime-tx">(베팅액의 10%)</p>
        </div>
        <Link className={GO_BET_BUTTON} to={ROUTE_PATHS.events}>
          베팅하러 가기 <span aria-hidden="true">›</span>
        </Link>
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
              현재 열려 있는 응모 이벤트가 없어요.
            </p>
            <p className="mt-1 text-body-sm text-n-400">새로운 이벤트가 열리면 이곳에 표시돼요.</p>
          </div>
        )}
        {result && result.items.length > 0 && (
          <>
            {/*
              🔴 **`items.length` 를 쓰지 않는다** (S15P21A503-692). 목록에는 마감·추첨 완료도
              함께 오므로, 그 수를 `진행 중 이벤트 N개` 라고 부르면 **틀린 말**이 된다.
              시작 전(`opensAt` 이 미래)도 빼고 센다 — 서버 `status` 에는 그 구분이 없다.
            */}
            <p className="mb-3 text-body-sm text-n-400">
              진행 중 이벤트{' '}
              <span className="text-metric-sm tabular-nums text-navy">
                {
                  result.items.filter(
                    (event) => event.status === 'OPEN' && new Date(event.opensAt).getTime() <= now,
                  ).length
                }
              </span>
              개
            </p>
            <ul className="space-y-3">
              {result.items.map((event) => (
                <li key={event.id}>
                  <RaffleCard event={event} now={now} seenResult={seenResults[event.id]} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}
