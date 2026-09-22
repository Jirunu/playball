import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { formatDateTime } from '@/app/datetime'
import { raffleDetailPath, raffleResultPath, ROUTE_PATHS } from '@/app/routePaths'
import { useCurrentUserId } from '@/features/auth'
import { RaffleResultStamp, RaffleStatusChip, readSeenResults } from '@/features/raffle-events'
import { raffleEntriesAdapter } from '@/features/raffle-entries/adapters/raffleEntriesAdapter'
import type { MyRaffleEntriesPage, MyRaffleEntry } from '@/features/raffle-entries/model/types'

/**
 * 한 쪽에 보여줄 줄 수. 서버 기본값과 같다.
 *
 * 응모 목록(`RaffleListPage`)과 달리 **여기는 쪽을 넘긴다** — 응모를 많이 한 사람일수록
 * 줄이 많고, 20건에서 끊으면 오래된 응모를 영영 못 본다.
 */
const PAGE_SIZE = 20

/**
 * 카드 한 장 = **응모 한 번**이다 (이벤트 하나가 아니다).
 *
 * 🔴 **응모 목록 카드(`RaffleCard`)와 같은 값을 쓴다** — 둥글기·테두리·여백(`px-4 py-2.5`)·
 * 가운데 정렬·모서리 칩·`hover:border-navy-l2` 까지. 두 화면의 카드가 나란히 기억되는데
 * 한쪽만 다르면 같은 종류로 안 읽힌다.
 *
 * `relative overflow-hidden` 은 모서리 칩을 위한 것이다. 칩은 카드 모서리에 닿아야 하고,
 * 삐져나온 둥근 부분은 카드가 잘라 낸다.
 */
const ENTRY_CARD =
  'relative overflow-hidden rounded-lg border border-n-100 bg-n-0 px-4 py-2.5 hover:border-navy-l2'

/** 카드를 감싸는 링크. 포커스 링은 여기가 받는다 (`RaffleCard` 와 같다). */
const CARD_LINK =
  'block rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/**
 * 가운데 패널. `RaffleCard` 의 같은 자리이고 **같은 값**이다.
 *
 * 그 카드는 여기에 "내 상태와 다음 행동" 을 넣는데, 이 화면에서 그 자리에 오는 것은
 * **추첨 결과**다 — 내역을 훑는 사람이 카드마다 찾는 값이 그 하나다.
 */
const PANEL_WON =
  'mt-3 rounded-md bg-navy-l2/20 px-3 py-2 text-center text-body-sm font-medium text-navy'
const PANEL_MUTED = 'mt-3 rounded-md bg-n-50 px-3 py-2 text-center text-body-sm text-n-500'

const PAGE_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

/**
 * 표시용 천 단위 구분. **소비자가 이 파일 하나뿐이라 `lib/` 로 빼지 않는다** (코드 규칙 7).
 *
 * 읽을 수 없으면 원본을 그대로 보여준다 — 여기서 던지면 내역 전체가 오류 화면이 된다
 * (`features/raffle-events/lib/formatMileage` 와 같은 판단).
 */
function formatMileage(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    return value
  }
}

/**
 * 결과 한 줄.
 *
 * | 상태 | 문구 |
 * |---|---|
 * | `OPEN` · `CLOSED` | `추첨을 기다리는 중이에요` |
 * | `DRAWN` + 당첨 | `당첨 — {상품}` (상품 이름이 없으면 `당첨됐어요`) |
 * | `DRAWN` + 낙첨 | `아쉽게 안 됐어요` |
 *
 * 🔴 **`raffleStatus` 를 먼저 본다.** `isWinner` 부터 보면 추첨 전의 `null` 을 낙첨으로
 * 그리게 된다 — `false` 는 "떨어졌다" 이고 `null` 은 "아직 모른다" 다.
 *
 * 🔴 **글자로 말한다.** 당첨을 색이나 뱃지로만 알리지 않는다 (`AGENTS.md`).
 */
function resultLine(entry: MyRaffleEntry): { text: string; tone: string } {
  if (entry.raffleStatus !== 'DRAWN') {
    return { text: '추첨을 기다리는 중이에요.', tone: PANEL_MUTED }
  }

  if (entry.isWinner === true) {
    const prize = entry.prizeName === null ? '당첨됐어요!' : `당첨 — ${entry.prizeName}`
    return { text: `🎉 ${prize}`, tone: PANEL_WON }
  }

  /*
    추첨이 끝났는데 `null` 이 오면 서버가 안 보내야 할 것을 보낸 것이다. 낙첨으로 단정하지
    않고 추첨 전과 같은 중립 문구로 떨어뜨린다 — 사용자에게 없는 사실을 말하지 않는다.
  */
  if (entry.isWinner === null) {
    return { text: '결과를 확인할 수 없어요.', tone: PANEL_MUTED }
  }

  return { text: '아쉽게 안 됐어요.', tone: PANEL_MUTED }
}

/**
 * 카드 한 장. **전체가 링크다** (S15P21A503-857, 사용자 요청).
 *
 * 🔴 **안에 링크를 또 두지 않는다.** 카드가 `<Link>` 라 중첩하면 HTML 규칙 위반이고
 * 키보드·낭독기에서 깨진다. 오른쪽 아래의 `결과 보기 →` 는 **글자일 뿐** 목적지는 카드와
 * 같다 — `RaffleCard` 의 `추가 응모하기 →` 가 같은 이유로 링크가 아니다.
 *
 * 목적지는 `RaffleCard` 와 같은 규칙으로 가른다. 추첨이 끝났으면 결과 화면이고, 그 전에는
 * 상세다 — 추첨 전에 결과 API 를 부르면 409 라 막다른 길이 된다.
 */
function EntryCard({ entry, seen }: { entry: MyRaffleEntry; seen: boolean }) {
  const result = resultLine(entry)
  const drawn = entry.raffleStatus === 'DRAWN'
  /*
    아직 결과를 안 봤으면 **결과 대신 스티커**를 붙인다 (S15P21A503-866). 응모 목록 카드와
    같은 스티커·같은 규칙이다 — 두 화면이 같은 이벤트를 다르게 말하지 않는다.

    🔴 **당락을 여기서 캐시로 읽지 않는다.** 이 화면에는 서버가 준 `isWinner` 라는 정본이
    있다. 캐시는 "봤나" 판정에만 쓴다.
  */
  const showStamp = drawn && !seen

  return (
    <Link
      className={CARD_LINK}
      to={drawn ? raffleResultPath(entry.raffleEventId) : raffleDetailPath(entry.raffleEventId)}
    >
      <article className={ENTRY_CARD}>
        {/*
          ⚠️ `beforeOpen` 을 주지 않는다. 이 응답에는 `opensAt` 이 없어 "시작 전" 을 판정할
          수 없다. 넣어 둔 응모가 있는 이벤트라 이미 열렸던 것이고, 실제로 어긋나는 경우는
          관리자가 오픈 시각을 미래로 고친 때뿐이다.
        */}
        <RaffleStatusChip status={entry.raffleStatus} variant="corner" openAsAccent />

        {showStamp ? <RaffleResultStamp /> : null}

        {/*
          모서리 칩이 차지하는 줄. `RaffleCard` 와 같은 값(`h-7 sm:h-0`)이라 두 화면의 카드
          높이가 같다. 좁은 화면에서 이 줄이 없으면 가운데 정렬한 제목이 칩에 닿는다.
        */}
        <div className="h-7 sm:h-0" />

        {/*
          🔴 **상품이 아니라 제목을 크게 쓴다.** `RaffleCard` 는 상품을 크게 쓰지만 이쪽은
          그럴 수 없다 — 내 응모 내역 응답에 `prize` 가 통째로 오지 않고 `raffleEventTitle`
          만 온다. 상품 이름은 **당첨됐을 때만** `prizeName` 으로 와서 가운데 패널에 들어간다.
        */}
        <h3 className="break-keep text-center text-h3 text-navy">{entry.raffleEventTitle}</h3>

        {/*
          스티커가 붙는 카드에는 결과 문구를 쓰지 않는다. 아직 안 본 사람에게 여기서 당락을
          말해 버리면 스티커(`결과 확인 →`)가 할 일이 없어진다.
        */}
        {showStamp ? null : <p className={result.tone}>{result.text}</p>}

        {/* `RaffleCard` 의 `총 응모권 N장이 쌓였어요.` 자리. 이쪽은 **내가 넣은 것**이다. */}
        <p className="mt-2 break-keep text-center text-body-sm tabular-nums text-n-500">
          응모권 <span className="text-metric-sm">{entry.quantity}</span>장 ·{' '}
          {formatMileage(entry.mileageSpent)} M
        </p>

        {/*
          아래 줄은 응모 시각(왼쪽)과 갈 곳(오른쪽). `RaffleCard` 의 단가·마감 줄 자리다.

          🔴 **스티커가 붙으면 오른쪽 글자를 뺀다** (S15P21A503-866). 스티커가 그 자리를 덮어
          `결과 보`처럼 잘린 글자만 남는데 그건 사고처럼 보인다 — 응모 목록 카드가 마감 시각
          줄에서 같은 선택을 했다. 스티커 자체가 `결과 확인 →` 이라 갈 곳도 이미 말하고 있다.
        */}
        <div className="mt-2 flex items-baseline justify-between gap-3 text-body-sm">
          <p className="break-keep tabular-nums text-n-400">
            {formatDateTime(entry.createdAt, entry.createdAt)}
          </p>
          {showStamp ? null : (
            <p className="whitespace-nowrap text-n-400">
              {drawn ? '결과 보기' : '이벤트 보기'} <span aria-hidden="true">→</span>
            </p>
          )}
        </div>
      </article>
    </Link>
  )
}

/**
 * 내 응모 내역 (S15P21A503-857).
 *
 * ## 한 이벤트가 여러 줄로 나올 수 있다
 *
 * 응모는 나눠 넣을 수 있고 넣을 때마다 서버에 줄이 하나 생긴다. **화면에서 묶지 않는다** —
 * 같은 이벤트의 줄이 쪽 경계에 걸치면 합계가 틀리고, 서버가 주는 모양이 줄 단위다
 * (`MyBetsPage` 도 베팅 한 건이 한 줄이다).
 *
 * ## 머리 합계에 금액을 쓰지 않는다
 *
 * 서버가 **쓴 마일리지 합계를 주지 않는다.** 현재 쪽의 합으로 말하면 2쪽으로 넘어갔을 때
 * 숫자가 줄어드는 화면이 된다. 전체를 셀 수 있는 것은 `totalElements`(건수)뿐이라 그것만
 * 말한다 (2026-09-22 사용자 결정).
 */
export default function MyRafflesPage() {
  const userId = useCurrentUserId()
  /*
    이미 본 추첨 결과 (S15P21A503-866). **화면이 한 번 읽어 카드에 내려 준다** — 카드마다
    읽으면 `localStorage` 접근이 줄 수만큼 생긴다 (응모 목록과 같은 방식).

    여기서 쓰는 것은 **"봤나" 뿐**이다. 당락은 서버가 준 `isWinner` 를 쓴다.
  */
  const seenResults = readSeenResults(userId)
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<MyRaffleEntriesPage | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount
    void raffleEntriesAdapter
      .getMyEntries(userId, { page, size: PAGE_SIZE }, controller.signal)
      .then(setResult)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '내 응모 내역을 불러오지 못했어요.'))
      })
    return () => controller.abort()
  }, [userId, page, retryCount])

  /** 쪽을 옮긴다. **목록을 먼저 비운다** — 안 비우면 새 응답이 올 때까지 앞 쪽이 남아 있다. */
  function movePage(next: number): void {
    setResult(null)
    // 앞 쪽에서 난 오류를 여기서 지운다. 안 지우면 다음 쪽이 정상으로 떠도 오류 상자가 남는다.
    setError(null)
    setPage(next)
  }

  return (
    <section aria-labelledby="my-raffles-title">
      <h1 id="my-raffles-title" className="text-h1">
        내 응모
      </h1>
      <p className="mt-2 text-body-sm text-n-400">
        응모는 나눠 넣을 수 있어요. 넣은 횟수만큼 줄이 쌓여요.
      </p>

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
            <p className="text-body-sm font-medium text-n-500">아직 응모한 이벤트가 없어요.</p>
            <p className="mt-1 text-body-sm text-n-400">
              마음에 드는 상품을 골라 마일리지를 넣어 보세요.
            </p>
            <Link
              className="mt-3 inline-block rounded-full bg-navy px-5 py-2.5 text-body-sm font-medium text-n-0 outline-none hover:bg-navy-l1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              to={ROUTE_PATHS.raffles}
            >
              응모하러 가기 <span aria-hidden="true">›</span>
            </Link>
          </div>
        )}

        {result && result.items.length > 0 && (
          <>
            <p className="mb-3 text-body-sm text-n-400">
              지금까지{' '}
              <span className="text-metric-sm tabular-nums text-navy">{result.totalElements}</span>
              번 응모했어요.
            </p>

            <ul className="space-y-3">
              {result.items.map((entry) => (
                <li key={entry.id}>
                  <EntryCard entry={entry} seen={seenResults[entry.raffleEventId] !== undefined} />
                </li>
              ))}
            </ul>

            {result.totalPages > 1 && (
              <nav
                aria-label="내 응모 내역 페이지"
                className="mt-6 flex items-center justify-center gap-4"
              >
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => movePage(Math.max(1, page - 1))}
                  className={PAGE_BUTTON}
                >
                  이전
                </button>
                <span className="text-metric-sm tabular-nums text-navy">
                  {result.page} / {result.totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= result.totalPages}
                  onClick={() => movePage(page + 1)}
                  className={PAGE_BUTTON}
                >
                  다음
                </button>
              </nav>
            )}
          </>
        )}
      </div>
    </section>
  )
}
