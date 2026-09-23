import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { formatDateTime, formatDeadline } from '@/app/datetime'
import { raffleDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'
import { raffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapter'
import {
  DRAW_FIXED_NOTE,
  DRAW_INTRO_NOTE,
  DRAW_SEED_NOTE,
} from '@/features/raffle-events/lib/drawAuditText'
import { markResultSeen } from '@/features/raffle-events/lib/resultSeen'
import { BANNER, CARD, READ_WIDTH, SECONDARY_ACTION } from '@/features/raffle-events/lib/styles'
import type { MyRaffleResult, RaffleResult } from '@/features/raffle-events/model/types'

import { CORNER_BADGE } from './RaffleStatusChip'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'missing' }
  /** 아직 추첨 전이다(409). **오류가 아니라 안내다.** */
  | { kind: 'notDrawn' }
  | { kind: 'error'; error: ErrorView }
  | { kind: 'ready'; result: RaffleResult }

type Loaded = { id: string; state: Exclude<LoadState, { kind: 'loading' }> }

/**
 * 추첨 결과 화면 (S15P21A503-380).
 *
 * ## 가드를 씌우지 않는다
 *
 * **비로그인도 공개 명단을 본다.** 로그인 여부는 `myResult` 가 `null` 인지로 드러나고,
 * 그때는 개인 결과 영역을 **아예 그리지 않는다** — "미참여" 로 표시하면 로그인한 미참여자와
 * 구분되지 않는다.
 *
 * ## 개인 결과는 네 갈래다
 *
 * | 경우 | `myResult` | 화면 |
 * |---|---|---|
 * | 당첨 | `isWinner: true` | **네이비 면 + 라임 강조.** 축하 문구·상품명·발송 안내 |
 * | 낙첨 | `isEntered: true`, `isWinner: false` | 중립. **빨강을 쓰지 않는다** |
 * | 미참여 | `isEntered: false` | 중립. 참여하지 않았다는 사실만 (수치 없음) |
 * | 비로그인 | `null` | **영역 자체가 없다** |
 *
 * 🔴 **이 화면은 초록(`success`)을 쓰지 않는다** (S15P21A503-727, 사용자 결정). 강조는 전부
 * 라임이다 — 당첨 카드, 모서리 칩, 명단의 내 줄 배지.
 *
 * ## 명단에서 내 줄을 찾는 열쇠는 닉네임뿐이다
 *
 * 공개 응답의 당첨자에는 `userId` 가 없고(서버가 지운다) `MyRaffleResult` 에도 닉네임이
 * 없다. 그래서 로그인한 사용자의 닉네임(`useAuth`)과 맞춘다 — 닉네임은 DB 에서 UNIQUE 이고
 * 가입 때 중복 확인까지 하므로 한 사람만 맞는다 (S15P21A503-727).
 *
 * ## 지어내지 않는다
 *
 * 낙첨·미참여자에게 `prize` 를 그리지 않는다. 서버가 `null` 로 주므로 화면이 임의로 채우지
 * 않는다. 당첨자 명단에는 **등수와 닉네임만** 있다 — `userId`·지갑 주소를 기대하는 코드를
 * 쓰지 않는다(서버가 공개 응답에서 지운다).
 */
export default function RaffleResultPage() {
  const { id } = useParams<{ id: string }>()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  /**
   * 봤다고 적을 때 쓰는 사용자 (S15P21A503-866). **비로그인이면 `null`** 이고 그때는 적지
   * 않는다 — `myResult` 가 통째로 `null` 이라 적을 당락이 없고, 키에 넣을 ID 도 없다.
   */
  const { user } = useAuth()
  const userId = user?.userId ?? null

  useEffect(() => {
    if (id === undefined) return

    const controller = new AbortController()

    void raffleEventsAdapter
      .getResult(id, controller.signal)
      .then((result) => {
        setLoaded({ id, state: { kind: 'ready', result } })
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        if (cause instanceof ApiError && cause.status === 404) {
          setLoaded({ id, state: { kind: 'missing' } })
          return
        }
        /*
          409 는 **추첨 전**이라는 뜻이다(포트 주석). 오류 화면으로 보이게 하지 않는다 —
          사용자가 잘못한 것이 없고, 기다리면 되는 상태다.
        */
        if (cause instanceof ApiError && cause.status === 409) {
          setLoaded({ id, state: { kind: 'notDrawn' } })
          return
        }
        setLoaded({
          id,
          state: { kind: 'error', error: toErrorView(cause, '추첨 결과를 불러오지 못했어요.') },
        })
      })

    return () => {
      controller.abort()
    }
  }, [id])

  /*
    **본 결과를 적어 둔다** (S15P21A503-866). 응모 목록과 내 응모 내역이 이 값으로
    `결과 확인 →` 스티커를 뗀다.

    🔴 **조회 effect 안이 아니라 여기다.** 이 화면은 가드가 없어 **세션 조회가 결과 응답보다
    늦게 끝날 수 있다.** 조회 안에서 적으면 그때 `userId` 가 아직 `null` 이라 조용히 건너뛰고,
    사용자는 결과를 봤는데 스티커가 그대로 남는다. 세션이 확인되면 이 effect 가 다시 돈다.

    🔴 **결과를 실제로 받았을 때만 적는다.** 404·409(추첨 전)·오류에는 볼 결과가 없었고,
    적어 두면 보지도 않은 이벤트의 스티커가 사라진다.

    비로그인이면 적지 않는다 — `myResult` 가 `null` 이라 적을 당락이 없고 키에 넣을 ID 도 없다.
  */
  useEffect(() => {
    if (userId === null || loaded === null || loaded.state.kind !== 'ready') return

    const { result } = loaded.state
    if (result.myResult === null) return

    markResultSeen(userId, result.id, {
      isEntered: result.myResult.isEntered,
      isWinner: result.myResult.isWinner,
      prizeName: result.myResult.prize?.name ?? null,
    })
  }, [userId, loaded])

  // 렌더 중 파생. effect 로 만들면 렌더가 연쇄되고, 이동 직후 이전 결과가 한 프레임 남는다.
  const state: LoadState =
    id === undefined
      ? { kind: 'missing' }
      : loaded === null || loaded.id !== id
        ? { kind: 'loading' }
        : loaded.state

  /** 머리말이 제목을 쓸 수 있을 때만 채워진다. */
  const ready = state.kind === 'ready' ? state.result : null

  return (
    <section aria-labelledby="raffle-result-title" aria-live="polite">
      {/*
        🔴 **결과를 받았으면 h1 은 이벤트 제목이다** (S15P21A503-727). 전에는 h1 이
        `추첨 결과` 고 이벤트 제목이 그 아래 h2 였는데, 상세 화면(S15P21A503-697)은 제목이
        h1 이다. 같은 이벤트를 두 화면이 다른 순서로 소개하고 있었다.

        아직 못 받았을 때(로딩·404·추첨 전·오류)는 제목을 모르므로 `추첨 결과` 를 h1 로 쓰고
        눈썹에서 그 말을 뺀다 — 같은 말이 두 줄에 겹치지 않게.
      */}
      <p className="text-body-sm font-medium text-n-400">
        {ready === null ? '응모 이벤트' : '응모 이벤트 · 추첨 결과'}
      </p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
        <h1 className="break-keep break-words text-h1" id="raffle-result-title">
          {ready === null ? '추첨 결과' : ready.title}
        </h1>
      </div>

      <div className="mt-6">
        {state.kind === 'loading' && (
          <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
        )}

        {state.kind === 'missing' && (
          <div className={`${CARD} text-center`}>
            <p className="text-body-sm font-medium text-n-500">이벤트를 찾을 수 없어요.</p>
            <Link className={`${SECONDARY_ACTION} mt-4`} to={ROUTE_PATHS.raffles}>
              응모 목록으로
            </Link>
          </div>
        )}

        {state.kind === 'notDrawn' && id !== undefined && (
          <div className={CARD}>
            <p className={BANNER.neutral}>
              아직 추첨 전이에요. 추첨이 끝나면 이 화면에서 결과를 볼 수 있어요.
            </p>
            <Link className={`${SECONDARY_ACTION} mt-4`} to={raffleDetailPath(id)}>
              이벤트 상세로
            </Link>
          </div>
        )}

        {state.kind === 'error' && (
          <div className={`${CARD} text-center`}>
            <p className="break-words text-body-sm text-failed">{state.error.message}</p>
            <Link className={`${SECONDARY_ACTION} mt-4`} to={ROUTE_PATHS.raffles}>
              응모 목록으로
            </Link>
          </div>
        )}

        {state.kind === 'ready' && <ResultBody result={state.result} />}
      </div>
    </section>
  )
}

function ResultBody({ result }: { result: RaffleResult }) {
  /*
    명단에서 내 줄을 찾는 열쇠다. 비로그인이면 `null` 이라 아무 줄도 맞지 않는다 —
    강조가 사라질 뿐 명단은 그대로 보인다.
  */
  const { user } = useAuth()
  const myNickname = user?.nickname ?? null

  return (
    <>
      {/* 개인 결과. 비로그인이면 영역 자체가 없다. */}
      {result.myResult !== null && (
        <MyResultCard drawnAt={result.drawnAt} myResult={result.myResult} nickname={myNickname} />
      )}

      {/*
        🔴 **상태 칩은 화면에 하나뿐이고, 카드 모서리에만 산다** (S15P21A503-727).
        개인 결과 카드가 있으면 거기에 붙고, 비로그인이라 그 카드가 없으면 여기로 온다 —
        안 그러면 추첨이 끝났다는 표시가 화면에서 통째로 사라진다.

        공용 `RaffleStatusChip` 을 쓰지 않는 이유는 그 칩의 `DRAWN` 색이 초록
        (`bg-success-bg text-success`)인데 **이 화면은 초록을 쓰지 않기** 때문이다. 목록·상세·
        관리자가 같은 칩을 쓰므로 거기서 색을 바꿀 수는 없다.
      */}
      <div className={`${CARD} relative mt-4 overflow-hidden`}>
        {result.myResult === null && <CornerChip onNavy={false} />}
        <h3 className="text-h4">당첨자</h3>
        {/*
          🔴 **예정 인원과 다르면 그 사실만 적는다** (S15P21A503-727). 1인 1당첨이라 고유
          참여자가 당첨 인원보다 적으면 덜 뽑히는데, **화면은 그 이유를 알 수 없다** —
          공개 응답에 `totalParticipants` 가 없다(관리자 응답에만 있다). "응모자가 적어서"
          라고 쓰면 근거 없는 단정이 된다.
        */}
        <p
          className={`mt-1 break-keep wrap-anywhere text-body-sm text-n-400 ${result.myResult === null ? 'pr-24' : ''}`}
        >
          상품 <span className="font-medium text-n-500">{result.prize.name}</span> · 당첨{' '}
          <span className="text-metric-sm tabular-nums text-navy">{result.totalWinners}</span>명
          {result.totalWinners === result.prize.quantity
            ? null
            : ` (예정 ${result.prize.quantity}명)`}{' '}
          · 총 응모권{' '}
          <span className="text-metric-sm tabular-nums text-navy">{result.totalEntries}</span>장
        </p>

        {/*
          닉네임만 공개된다. userId·지갑 주소는 서버가 지운다 — 그 값을 기대하는 코드를
          쓰지 않는다.
        */}
        {result.winners.length === 0 ? (
          <p className={`${BANNER.neutral} mt-4`}>당첨자가 없어요.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {result.winners.map((winner, index) => {
              const mine = myNickname !== null && winner.nickname === myNickname

              return (
                <li
                  className="flex items-baseline justify-between gap-2 border-b border-n-100 pb-3 last:border-b-0 last:pb-0"
                  key={`${winner.rank}-${winner.nickname}-${index}`}
                >
                  <span className="break-words text-body-sm font-medium">
                    {winner.nickname}
                    {/*
                      🔴 **라임을 글자색으로 쓰지 않는다.** 흰 면 위 라임은 대비가 1.3:1 이라
                      읽히지 않는다. 면으로 칠하고 글자를 네이비로 둔다 (S15P21A503-727).

                      🔴 색만으로 알리지 않는다 — `나` 라는 글자가 함께 간다. 낭독기가
                      '왕밤빵나' 로 붙여 읽지 않도록 앞에 공백을 둔다.
                    */}
                    {mine && (
                      <>
                        {' '}
                        <span className="rounded-full bg-lime px-2 py-0.5 text-body-sm font-bold text-navy">
                          나
                        </span>
                      </>
                    )}
                  </span>
                  <span className="text-body-sm text-n-400">{winner.rank}등</span>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <AuditLog result={result} />

      {/* 정상 화면에도 돌아갈 곳을 둔다. 전에는 404·오류에만 있었다 (S15P21A503-727). */}
      <div className="mt-6">
        <Link className={SECONDARY_ACTION} to={ROUTE_PATHS.raffles}>
          응모 목록으로
        </Link>
      </div>
    </>
  )
}

/**
 * 내 결과.
 *
 * 🔴 **낙첨에 빨강을 쓰지 않는다.** 낙첨은 오류가 아니라 정상 결과다
 * (`design-system.md` §7-19 와 같은 규칙 — 예측 미적중에도 `failed` 를 쓰지 않는다).
 *
 * 🔴 **상품명은 `metric` 이 아니라 heading 이다.** 숫자가 아니기 때문이다 (§7-15).
 */
/** 내 응모권 수. **숫자만 키운다** — 이 문장에서 찾는 값은 그 하나다(목록 카드와 같은 방법). */
function MyEntries({ count, tone = 'text-navy' }: { count: number; tone?: string }) {
  return (
    <span className={`text-metric-sm tabular-nums ${tone}`}>{count.toLocaleString('ko-KR')}</span>
  )
}

/**
 * 당첨 카드. **네이비 면에 라임 강조다** (S15P21A503-727).
 *
 * ## 왜 이 카드만 뒤집는가
 *
 * 화면에서 가장 기쁜 순간이고, 흰 카드가 세 장 이어지는 사이에서 **면이 뒤집히는 것만큼
 * 확실한 신호가 없다.** 상태 칩도 이 카드의 모서리로 들어와, 카드 하나가 "추첨이 끝났고
 * 당신이 됐다" 를 통째로 말한다.
 *
 * ## 🔴 초록(`success`)을 쓰지 않는다
 *
 * 디자인시스템은 적중을 `success` 로 두지만, 이 화면에서는 강조를 **라임으로 통일**했다
 * (사용자 결정, 2026-09-17). 네이비 면 위에서 라임은 대비 10.53:1 이고, 초록(`success`
 * #1B7A45)은 네이비 위에서 1.9:1 이라 애초에 올릴 수 없다.
 *
 * ⚠️ 그래서 **이 화면만 디자인시스템 §7 의 색 배정에서 벗어난다.** 결과 문서에 남겼다.
 */
const WIN_CARD = 'relative mt-6 overflow-hidden rounded-lg bg-navy p-6 text-center shadow-raised'

/** 상품 발송 정보를 고칠 수 있는 기한. **추첨 시각 + 3일**이다. */
const SHIPPING_EDIT_DAYS = 3

function shippingDeadline(drawnAt: string): Date {
  return new Date(new Date(drawnAt).getTime() + SHIPPING_EDIT_DAYS * 24 * 60 * 60 * 1000)
}

/**
 * 모서리 칩. 모양만 `RaffleStatusChip` 에서 가져오고 **색은 카드가 정한다** — 이 화면은
 * 초록을 쓰지 않는다 (S15P21A503-727).
 */
function CornerChip({ onNavy }: { onNavy: boolean }) {
  return (
    <span className={`${CORNER_BADGE} ${onNavy ? 'bg-lime text-navy' : 'bg-n-50 text-n-500'}`}>
      추첨 완료
    </span>
  )
}

function MyResultCard({
  drawnAt,
  myResult,
  nickname,
}: {
  drawnAt: string
  myResult: MyRaffleResult
  /** 로그인 사용자의 닉네임. 이 카드가 보이는 시점에는 항상 있다(비로그인은 카드가 없다). */
  nickname: string | null
}) {
  if (!myResult.isEntered) {
    /*
      미참여. **수치를 쓰지 않는다** — 넣은 것이 없어서 남길 사실이 없다. 낙첨과 면·글자색이
      같은데(둘 다 중립), 가르는 것은 색이 아니라 **이 수치의 유무와 문장**이다. 색을 벌리면
      "미적중은 중립" 규칙(design-system.md §7-19)을 깨게 된다.
    */
    return (
      <div className={`${CARD} relative mt-6 overflow-hidden`}>
        <CornerChip onNavy={false} />
        <p className={`${BANNER.neutral} pr-24`}>이 이벤트에는 응모하지 않았어요.</p>
      </div>
    )
  }

  if (myResult.isWinner) {
    return (
      <div className={WIN_CARD} role="status">
        <CornerChip onNavy />

        <p className="text-h3 text-lime">축하드려요!</p>
        {/* 닉네임이 없을 리 없지만, 없으면 이 줄을 지운다 — `님` 만 남기지 않는다. */}
        {nickname !== null && <p className="mt-1 break-all text-h3 text-n-0">{nickname}님</p>}

        {/*
          서버가 준 상품만 그린다. `prize` 가 없으면 이름을 지어내지 않는다 — 응답이
          어긋났을 때 없는 상품을 약속하는 것보다 비워 두는 편이 낫다.

          🔴 **상품명이 이 카드의 주인공이다** (S15P21A503-727). 전에는 h2 였고 그 위 칩
          하나가 당첨의 전부였다.
        */}
        {myResult.prize !== null && (
          <h2 className="mt-4 break-keep break-words text-h1 text-lime">{myResult.prize.name}</h2>
        )}
        <p className="mt-2 break-keep text-body-sm text-n-200">
          내 응모권 <MyEntries count={myResult.myEntries} tone="text-lime" />
          장으로 당첨됐어요!
        </p>

        {/*
          발송 안내. **기한은 추첨 시각 + 3일**이다(사용자 결정, 2026-09-17).

          🔴 API 에 "정보 수정 마감" 필드가 없어 프론트가 계산한다. 화면을 연 시각 기준으로
          잡으면 볼 때마다 사흘씩 밀려 **지키지 않는 마감**이 되므로, 누가 언제 보든 같은 값이
          나오는 `drawnAt` 을 기준으로 삼는다. 기한이 지난 뒤에도 그대로 보여준다 — 마감이
          지났다는 사실 자체가 정보다.
        */}
        {/*
          🔴 **선이 아니라 면으로 가른다.** 축하(네이비 면)와 할 일(흰 면)은 성격이 다른
          덩어리라, 같은 면 위에서 선 하나로 나누는 것보다 면을 갈아 끼우는 쪽이 읽힌다.

          흰 면이라 **글자와 링크가 라임일 수 없다** — 흰 위 라임은 대비 1.3:1 이다. 이 안은
          네이비로 뒤집는다(11.4:1 · 링크 밑줄은 그대로).
        */}
        <div className="mt-5 break-keep rounded-md bg-n-0 p-4 text-center text-body-sm text-n-500">
          <p>
            <Link
              className="font-medium text-navy underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              to={ROUTE_PATHS.me}
            >
              내 정보
            </Link>
            에 저장된 전화번호로 상품을 발송할 예정이에요.
          </p>
          <p className="mt-1">
            <span className="font-medium tabular-nums text-navy">
              {formatDeadline(shippingDeadline(drawnAt))}
            </span>{' '}
            전까지 정확한 정보로 수정해주세요.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className={`${CARD} relative mt-6 overflow-hidden`}>
      <CornerChip onNavy={false} />
      <p className={`${BANNER.neutral} pr-24`}>아쉽지만 이번에는 당첨되지 않았어요.</p>
      <p className="mt-3 break-keep text-body-sm text-n-400">
        내 응모권 <MyEntries count={myResult.myEntries} />
        장을 넣었어요.
      </p>
    </div>
  )
}

/**
 * 추첨 감사 로그.
 *
 * 추첨을 온체인으로 하지 않는 대신 **시드와 계산식을 공개해** 누구나 같은 계산을 다시 돌려
 * 확인할 수 있게 한다. 기본은 접어 둔다 — 대부분의 사용자에게는 과한 정보이고, 필요한
 * 사람만 펴 보면 된다.
 */
function AuditLog({ result }: { result: RaffleResult }) {
  return (
    <details className={`${CARD} mt-4`}>
      <summary className="cursor-pointer text-body-sm font-medium text-n-500 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2">
        추첨 근거 보기
      </summary>

      {/*
        🔴 **설명이 값보다 먼저 온다** (S15P21A503-846, 사용자 지적). 값 셋을 먼저 보여주고
        밑에서 설명하면, 읽는 사람은 무슨 화면인지 모르는 채로 66자 hex 를 먼저 지나친다.
      */}
      <p className={`${READ_WIDTH} mt-4 text-body-sm break-words text-n-400`}>{DRAW_INTRO_NOTE}</p>

      <dl className={`${READ_WIDTH} mt-3 space-y-3 text-body-sm text-n-400`}>
        <div>
          <dt className="font-medium text-n-500">추첨 시각</dt>
          <dd className="mt-1">{formatDateTime(result.drawnAt)}</dd>
        </div>
        <div>
          <dt className="font-medium text-n-500">추첨 시드</dt>
          <dd className="mt-1">
            {/*
              66자 hex 라 줄바꿈을 허용한다. 안 하면 카드 밖으로 넘친다. **값에만 건다** —
              칸 전체에 걸면 아래 설명 문장까지 글자 단위로 끊긴다 (S15P21A503-846).
            */}
            <span className="break-all">{result.randomValue}</span>
            <span className="mt-1 block break-words">{DRAW_SEED_NOTE}</span>
          </dd>
        </div>
        <div>
          <dt className="font-medium text-n-500">계산식</dt>
          <dd className="mt-1 break-words">{result.formula}</dd>
        </div>
      </dl>

      {/* 값이 고정돼 있다는 사실이 무엇을 보장하는지로 닫는다. 확인을 권하지 않는다 — 길이 없다. */}
      <p className={`${READ_WIDTH} mt-3 text-body-sm break-words text-n-400`}>{DRAW_FIXED_NOTE}</p>
    </details>
  )
}
