import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { REJECT_REASON_MESSAGES, type BetStatus } from '@app/shared'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { formatDateTime } from '@/app/datetime'
import { claimPath, eventDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import { useAuth, useCurrentUserId } from '@/features/auth'
import { betsAdapter } from '@/features/bets/adapters/betsAdapter'
import { formatPoint } from '@/features/bets/lib/betAmount'
// ClaimStatus 의 정의는 features/claims 에 있고, model/types 가 재수출한다.
import type {
  ClaimStatus,
  MyBet,
  MyBetsPage as MyBetsPageData,
  SettlementType,
} from '@/features/bets/model/types'
import { describeChain, targetChain } from '@/features/wallet'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const BACK_LINK =
  'rounded-md text-body-sm text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy'

const PAGE_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

const PAGE_SIZE = 20

/**
 * 접힌 채로 보여 주는 공 수 (S15P21A503-511). 한 줄에 딱 맞는 만큼이다.
 *
 * 나머지는 아래 화살표를 눌러 편다. **쪽을 넘기지 않는다** — 공은 눈으로 흐름을 보는
 * 그림이라 앞뒤로 끊어 놓으면 한눈에 안 들어온다.
 */
const DOT_PREVIEW_COUNT = 15

/**
 * 공이 한 번에 읽어 오는 기록 수.
 *
 * 공은 **전 기록**을 그린다. 목록이 20건씩 끊어 오는 것과 무관해야 하므로(사용자 결정)
 * 카드가 자기 요청을 따로 내서 한 번에 다 읽는다.
 *
 * ⚠️ **서버 `size` 상한은 확인되지 않았다.** 넘으면 잘린 만큼만 공이 되고 퍼센트는
 * 그대로다 — 숫자와 공이 어긋나 보이므로, 연동 때 상한을 물어 이 값을 맞춰야 한다.
 */
const DOT_FETCH_SIZE = 100

/** 원그래프가 채워지는 시간(ms). 퍼센트 숫자도 같은 값을 쓴다 — 따로 두면 둘이 어긋난다. */
const SWEEP_MS = 900

/** 반지름 25 짜리 원의 둘레. `strokeDasharray` 가 이 길이를 기준으로 조각을 자른다. */
const PIE_CIRCUMFERENCE = 157.08

/** 공 한 개. 맞힌 것은 네이비로 채우고, 빗나간 것은 테두리만 남긴다. */
const DOT_BASE =
  // 링크는 기본이 inline 이라 size 가 먹지 않는다. block 으로 바꿔야 원이 된다.
  'block size-7 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'
// 실밥 색은 `currentColor` 라 여기서 글자색으로 정한다. 네이비 공에는 흰 실, 흰 공에는 네이비.
const DOT_HIT = `${DOT_BASE} border border-navy bg-navy text-n-0 hover:bg-navy-l1`
const DOT_MISS = `${DOT_BASE} border border-n-400 bg-n-0 text-navy hover:bg-n-50`

/** 마우스를 올렸을 때만 드러나는 야구공 실밥. 평소에는 민 원이다. */
const DOT_SEAM =
  'size-full opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none'

/**
 * 공 위에 뜨는 경기 이름.
 *
 * `title` 속성을 쓰지 않는다 — 브라우저 기본 툴팁은 1초쯤 머물러야 뜨고, 앱 안에 박힌
 * 브라우저처럼 아예 안 띄우는 환경도 있다. 공은 28px 짜리라 어느 경기인지 알 방법이
 * 이것뿐이므로 직접 그린다. 낭독기는 `aria-label` 로 이미 같은 말을 듣는다.
 */
const DOT_TOOLTIP =
  'pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 rounded-md bg-navy px-2 py-1 text-body-sm whitespace-nowrap text-n-0 group-hover:block group-focus-within:block'

/** 나머지 공을 펴는 화살표. 글자 없이 방향만 두고, 무슨 뜻인지는 `aria-label` 이 말한다. */
const DOT_TOGGLE =
  'mx-auto flex size-8 items-center justify-center rounded-full text-n-500 outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy'

const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  PENDING_SETTLEMENT: '결과 대기 중',
  CLAIMABLE: '수령 가능',
  // 접수됐지만 아직 안 보냈다 (S15P21A503-693). 사용자에게는 둘 다 "처리 중" 이다 —
  // 큐에 있는지 체인에 있는지는 알 필요가 없고, 기다리라는 뜻은 같다.
  ACCEPTED: '수령 처리 중',
  CLAIMING: '수령 처리 중',
  CLAIMED: '수령 완료',
  NOTHING_TO_CLAIM: '수령할 금액 없음',
}

const CLAIM_STATUS_STYLES: Record<ClaimStatus, string> = {
  PENDING_SETTLEMENT: 'bg-pending-bg text-pending',
  CLAIMABLE: 'bg-info-bg text-info',
  ACCEPTED: 'bg-pending-bg text-pending',
  CLAIMING: 'bg-pending-bg text-pending',
  CLAIMED: 'bg-success-bg text-success',
  NOTHING_TO_CLAIM: 'bg-n-50 text-n-500',
}

/**
 * 상태 배지.
 *
 * `BettingEventStatusChip` 을 재사용하지 않는다 — 그쪽은 **이벤트 상태**(OPEN/CLOSED/…)라
 * 축이 다르다. 색 규칙만 같게 둔다: 대기는 pending(황토), 확정은 success, 거절은 failed.
 * **접수됨에 success 를 쓰지 않는 것이 요점**이다(S15P21A503-334 와 같은 판단).
 */
const STATUS_LABELS: Record<BetStatus, string> = {
  QUEUED: '접수됨',
  CONFIRMED: '확정',
  REJECTED: '거절',
}

const STATUS_STYLES: Record<BetStatus, string> = {
  QUEUED: 'bg-pending-bg text-pending',
  CONFIRMED: 'bg-success-bg text-success',
  REJECTED: 'bg-failed-bg text-failed',
}

const SETTLEMENT_LABELS: Record<SettlementType, string> = {
  UNSETTLED: '미정산',
  PAYOUT: '일반 배당',
  NO_WINNER: '적중자 0명 · 미지급',
  NO_PAYOUT: '미적중 · 미지급',
  CANCELLED_REFUND: '이벤트 취소 · 전액 환불',
}

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView }
  | { kind: 'ready'; page: MyBetsPageData }

/**
 * 거절 사유 코드를 문구로 옮긴다.
 *
 * `@app/shared` 의 맵을 쓰고, **모르는 코드는 일반 문구로 떨어진다** — 컨트랙트가 사유를
 * 먼저 늘리고 백엔드·프론트가 나중에 따라가는 것이 정상 순서라, 모르는 값에 화면이 깨지면
 * 그 순서를 지킬 수 없다.
 */
function describeRejectReason(code: string | null): string {
  const known = (REJECT_REASON_MESSAGES as Record<string, string | undefined>)[code ?? '']
  const reason = known ?? '온체인 반영에 실패했습니다'
  // 접수는 차감이 아니라 예약이었다(S15P21A503-355). 거절되면 백엔드가 그 예약을 풀므로
  // "차감되지 않았다" 가 아니라 "묶여 있던 것이 풀렸다" 가 실제로 일어난 일이다. 인출 실패
  // 화면(`WithdrawConfirmPage`)이 -391 에서 같은 문장으로 정리했다.
  return `${reason}. 묶여 있던 포인트는 다시 쓸 수 있습니다.`
}

function formatSettlementAmount(value: string | null): string {
  return value === null ? '확인할 수 없음' : `${formatPoint(value)} P`
}

function settlementAmountLabel(bet: MyBet): string {
  const amount = formatSettlementAmount(bet.payoutAmount)

  if (bet.settlementType === 'CANCELLED_REFUND') {
    return bet.payoutAmount === null ? '환불 금액을 확인할 수 없음' : `원금 ${amount} 전액 환불`
  }

  if (bet.settlementType === 'NO_WINNER' || bet.settlementType === 'NO_PAYOUT') {
    return `수령액 ${amount}`
  }

  return `수령 가능액 ${amount}`
}

function settlementMessage(type: SettlementType): string {
  if (type === 'PAYOUT') return '수수료 5%가 반영된 서버 정산 결과입니다.'
  if (type === 'NO_WINNER') return '수령액 0 P · 적중자가 없어 전원 미지급됩니다.'
  if (type === 'NO_PAYOUT') return '수령액 0 P · 미적중으로 지급되지 않습니다.'
  return '이벤트가 취소되어 베팅액이 수수료 없이 전액 환불됩니다.'
}

function settlementFeeLabel(type: SettlementType): string {
  if (type === 'NO_WINNER') return '수수료 (적중자 0명)'
  if (type === 'CANCELLED_REFUND') return '수수료'
  return '수수료 (5%)'
}

/** 공 한 묶음. 한 줄에 15개씩 접힌다. 공을 누르면 그 경기의 내 내역으로 간다. */
function DotRows({ bets, className = '' }: { bets: MyBet[]; className?: string }) {
  return (
    <ul className={`${className} mx-auto grid w-fit grid-cols-15 gap-2.5`}>
      {bets.map((bet) => (
        <li className="group relative" key={bet.eventId}>
          <Link
            aria-label={`${bet.eventTitle} ${bet.isHit === true ? '적중' : '빗나감'}`}
            className={bet.isHit === true ? DOT_HIT : DOT_MISS}
            to={claimPath(bet.eventId)}
          >
            {/* 야구공 실밥 두 줄. 원 안쪽으로 휘어야 공처럼 보인다. */}
            <svg
              aria-hidden="true"
              className={DOT_SEAM}
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="1.6"
              viewBox="0 0 24 24"
            >
              <path d="M7.5 3.5c2.6 4.6 2.6 12.4 0 17" />
              <path d="M16.5 3.5c-2.6 4.6-2.6 12.4 0 17" />
            </svg>
            <span className="sr-only">{bet.eventTitle}</span>
          </Link>
          <span aria-hidden="true" className={DOT_TOOLTIP}>
            {bet.eventTitle}
          </span>
        </li>
      ))}
    </ul>
  )
}

/**
 * 적중 요약 (S15P21A503-511).
 *
 * 서버가 봉투에 실어 주는 세 값을 그린다. **프론트가 다시 계산하지 않는다** — 분모에서 무엇을
 * 빼는지(취소된 경기·QUEUED·REJECTED)는 서버의 판단이고, 두 곳이 각자 세면 갈라진다.
 */
function HitSummary({ page, userId }: { page: MyBetsPageData; userId: string }) {
  /*
    닉네임은 `useCurrentUserId` 와 같은 곳에서 온다 — 이 화면은 `AuthRouteGuard` 아래라
    `user` 가 비어 있을 수 없다. 타입만 `null` 을 허용하므로 문장을 둘로 나누지 않고
    이름 조각만 비운다.
  */
  const { user } = useAuth()
  const namePrefix = user === null ? '' : `${user.nickname}님은 `

  const [expanded, setExpanded] = useState(false)
  // 펴고 접는 동안에만 넘치는 부분을 잘라 낸다. 왜 계속 자르면 안 되는지는 쓰는 자리에 적었다.
  const [clipped, setClipped] = useState(true)
  const [allBets, setAllBets] = useState<MyBet[]>([])

  // 접힌 줄의 실제 높이. 이 값이 있어야 카드가 정확한 지점까지만 늘어난다.
  const restRef = useRef<HTMLDivElement>(null)
  const [restHeight, setRestHeight] = useState(0)

  /*
    공 전용 조회다. **목록과 같은 상태를 쓰지 않는다** — 목록은 20건씩 끊어 오는데 공은
    전 기록을 그려야 하고, 둘의 쪽 이동이 서로를 건드리면 안 된다(사용자 결정).

    실패해도 화면을 깨지 않는다. 퍼센트와 문장은 목록 응답이 이미 들고 있고, 공은 그것을
    거드는 그림이라 없으면 안 그리면 된다. 오류 문구를 하나 더 띄울 자리가 아니다.
  */
  useEffect(() => {
    const controller = new AbortController()

    void betsAdapter.getMyBets(userId, { page: 1, size: DOT_FETCH_SIZE }, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setAllBets(result.items)
      },
      () => {
        if (!controller.signal.aborted) setAllBets([])
      },
    )

    return () => controller.abort()
  }, [userId])

  /*
    접힌 줄이 얼마나 높은지는 **그려 보기 전에는 모른다** — 공 수에 따라 줄 수가 달라진다.
    기록이 들어온 뒤에 한 번 재 둔다. 줄바꿈이 `grid-cols-15` 로 고정이라 창 크기가 바뀌어도
    줄 수는 그대로다.
  */
  useEffect(() => {
    setRestHeight(restRef.current?.offsetHeight ?? 0)
  }, [allBets])

  /*
    원그래프가 차오르는 동작 (S15P21A503-511).

    **CSS transition 을 쓰지 않고 프레임마다 값을 옮긴다.** 조각은 `stroke-dasharray` 로,
    퍼센트는 글자로 그리는데 둘을 따로 움직이면 같은 시간 같은 가속도를 두 벌 맞춰야 하고
    한쪽만 고쳐지는 날 숫자와 그림이 어긋난다. 진행도 하나를 둘이 나눠 쓰면 어긋날 수 없다.
  */
  // 움직임을 줄여 달라고 설정한 사람에게는 처음부터 끝 상태를 보여 주고 아무것도 돌리지 않는다.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const [progress, setProgress] = useState(reducedMotion ? 1 : 0)
  const frameRef = useRef<number | undefined>(undefined)

  /*
    값을 옮기는 것은 **프레임 안에서만** 한다. 여기서 곧바로 `setProgress(0)` 을 부르면
    렌더가 한 번 더 도는데(oxlint `react/set-state-in-effect`), 첫 프레임의 경과 시간이
    어차피 0 이라 같은 자리에서 시작한다.
  */
  const playSweep = useCallback(() => {
    if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)

    const startedAt = performance.now()
    const step = (now: number) => {
      const elapsed = Math.min(1, (now - startedAt) / SWEEP_MS)
      // 끝에서 부드럽게 멎는 가속도(ease-out). 처음에 빠르고 갈수록 느려진다.
      setProgress(1 - (1 - elapsed) ** 3)
      if (elapsed < 1) frameRef.current = requestAnimationFrame(step)
    }

    frameRef.current = requestAnimationFrame(step)
  }, [])

  // 화면에 들어올 때마다 한 번 돈다. 적중률이 바뀌면 새 값으로 다시 찬다.
  useEffect(() => {
    if (reducedMotion) return

    playSweep()
    return () => {
      if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)
    }
  }, [playSweep, page.hitRate, reducedMotion])

  /*
    🔴 `hitRate === null` 과 `0` 은 다른 상태다. `null` 은 아직 판정할 것이 없다는 뜻이라
    도넛을 그리지 않는다 — 0% 로 그리면 가입 직후 사용자가 "한 번도 못 맞힌 사람" 이 된다.
  */
  if (page.hitRate === null) {
    return (
      <div className={CARD}>
        <p className="text-center text-body text-n-400">
          아직 정산이 끝난 경기가 없어요. 결과가 나오면 여기에 쌓입니다.
        </p>
      </div>
    )
  }

  // 차오르는 도중의 값. 다 차면 `page.hitRate` 와 같아진다.
  const sweptRate = page.hitRate * progress
  const percent = Math.round(sweptRate * 100)
  /*
    판정된 줄만 공이 된다. 최신순이라 앞쪽이 최근이다.

    분모에서 빠지는 것(정산 전·취소된 경기·QUEUED·REJECTED)은 `isHit` 이 `null` 이라
    여기서도 빠진다. 그래서 공 수가 `settledBets` 와 맞는다 — 34경기면 공도 34개다.
  */
  const judged = allBets.filter((bet) => bet.isHit !== null)
  const preview = judged.slice(0, DOT_PREVIEW_COUNT)
  const rest = judged.slice(DOT_PREVIEW_COUNT)

  /*
    카드를 두 면으로 가른다 — 흰 면에 문장과 공, 라임 면에 퍼센트. 각 면 안에서 가운데
    정렬한다. `CARD` 를 쓰지 않는 이유는 그 상수가 안쪽 여백을 들고 있어서다. 여백이
    바깥에 있으면 라임이 카드 끝까지 닿지 못하고 흰 테두리가 남는다.
  */
  return (
    <div className="flex rounded-lg border border-n-100 bg-n-0 shadow-raised">
      {/*
        🔴 **세로 가운데 정렬로 두지 않는다.** 가운데에 두면 공을 펼 때 늘어난 높이의 절반만큼
        문장이 위로 밀려 올라간다 — 누른 곳은 아래인데 읽던 글이 움직인다. 위에 붙여 두면
        문장은 제자리에 있고 공만 아래로 자란다.

        `pt-17`(68px)은 **접힌 상태를 가운데에 뒀을 때 문장이 있던 자리**다. 위에 붙이기만
        하면 그보다 35px 높이 올라붙어 오른쪽 원그래프와 눈높이가 어긋난다. 카드 높이를
        정하는 것은 오른쪽 라임 면이므로, **원그래프 크기를 바꾸면 이 값도 다시 잡아야 한다.**
      */}
      <div className="flex min-w-0 flex-1 flex-col justify-start px-6 pb-8 pt-17">
        <div className="min-w-0 text-center">
          <p className="text-h1">
            {namePrefix}지금까지 {page.settledBets}경기에 참여해 {page.hitBets}번 적중했어요.
          </p>
          {/* 별표는 눈으로만 읽는 기호다. 낭독기가 "별표" 라고 말하지 않게 숨긴다. */}
          <p className="mt-2 flex justify-center gap-1 text-body-sm text-n-400">
            <span aria-hidden="true">*</span>
            <span>정산이 끝난 경기 기준이에요.</span>
          </p>

          {preview.length === 0 ? null : (
            <>
              {/* 각주와의 간격은 공 위에 뜨는 이름이 들어갈 자리다. 좁히면 글자가 겹친다. */}
              <DotRows bets={preview} className="mt-10" />

              {/*
                접히는 자리. **잰 높이로 움직인다.**

                `max-height` 로 하면 넉넉한 값을 찍어 둬야 하고, 내용이 그보다 짧으면 다 펴진
                뒤에도 빈 칸이 계속 자라 카드가 느리게 늘어난 것처럼 보인다. 실제 높이를
                재면 끝점이 정확하다.

                안쪽 여백은 `pt` 다. `mt` 로 두면 바깥으로 새어 나가(margin collapsing)
                잰 높이가 그만큼 모자란다.
              */}
              {rest.length === 0 ? null : (
                <div
                  className={`transition-all duration-300 ease-out motion-reduce:transition-none ${clipped ? 'overflow-hidden' : ''}`}
                  onTransitionEnd={() => setClipped(!expanded)}
                  style={{ height: expanded ? restHeight : 0 }}
                >
                  {/*
                    움직이는 동안에만 잘라 낸다. 다 편 뒤에도 잘라 두면 **공 위에 뜨는 이름이
                    윗줄 쪽에서 잘린다** — 그 글자는 공보다 위에 그려지기 때문이다.
                  */}
                  <div className="pt-2.5" ref={restRef}>
                    <DotRows bets={rest} />
                  </div>
                </div>
              )}

              {rest.length === 0 ? null : (
                <button
                  aria-expanded={expanded}
                  aria-label={expanded ? '공 접기' : `나머지 ${rest.length}경기 더 보기`}
                  className={`${DOT_TOGGLE} mt-3`}
                  onClick={() => {
                    // 접기 시작 전에 다시 잘라 둔다. 안 그러면 줄어드는 동안 넘쳐 보인다.
                    setClipped(true)
                    setExpanded((current) => !current)
                  }}
                  type="button"
                >
                  {/* 펴면 위를 가리킨다. 방향이 바뀌는 것만으로 접기 버튼이 된다. */}
                  <svg
                    aria-hidden="true"
                    className={`transition-transform duration-300 ease-out motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`}
                    fill="none"
                    height="20"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    viewBox="0 0 24 24"
                    width="20"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              )}
            </>
          )}
        </div>

      </div>

      {/*
        라임 면. `rounded-r-lg` 로 카드의 오른쪽 모서리를 그대로 따라간다 — 없으면 둥근
        모서리 밖으로 라임이 삐져나온다.
      */}
      {/*
        이쪽도 위에 붙인다. 가운데에 두면 공을 펼 때 카드가 높아지면서 원그래프가 같이
        내려간다. 접힌 상태에서도 내용이 면을 거의 채우고 있어 자리는 1px 밖에 안 바뀐다.
      */}
      <div className="flex w-1/3 shrink-0 flex-col items-center justify-start rounded-r-lg bg-lime px-6 py-8">
        {/* 마우스를 올리면 처음부터 다시 찬다. 눌러서 여는 것이 아니라 보기만 하는 그림이다. */}
        <div className="text-center" onMouseEnter={reducedMotion ? undefined : playSweep}>
          {/*
            원그래프는 `stroke-width` 를 반지름의 두 배로 줘서 가운데까지 채운다. 12시에서
            시작하도록 -90도 돌린다. 값은 옆 문장이 말하므로 그림 자체는 숨긴다.

            남은 조각은 흰색이다. 라임으로 두면 바탕에 묻혀 원이 반쪽으로만 보인다.
          */}
          <svg aria-hidden="true" height="176" viewBox="0 0 100 100" width="176">
            <circle cx="50" cy="50" fill="none" r="25" stroke="#FFFFFF" strokeWidth="50" />
            <circle
              cx="50"
              cy="50"
              fill="none"
              r="25"
              stroke="#17355F"
              strokeDasharray={`${(sweptRate * PIE_CIRCUMFERENCE).toFixed(2)} ${PIE_CIRCUMFERENCE}`}
              strokeWidth="50"
              transform="rotate(-90 50 50)"
            />
          </svg>
          <p className="mt-3 text-metric-lg tabular-nums">{percent}%</p>
          {/* 라임 위에서는 회색(`n-400`)이 흐려진다. 디자인시스템의 라임 전용 글자색을 쓴다. */}
          <p className="mt-1 text-body-sm text-lime-tx">내 적중률</p>
        </div>
      </div>
    </div>
  )
}

export default function MyBetsPage() {
  const userId = useCurrentUserId()
  const [page, setPage] = useState(1)
  const [state, setState] = useState<ListState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()

    // 상태 필터를 보내지 않는다 — 전체를 받아 한 화면에서 보여준다(필터는 이 티켓 범위가 아니다).
    void betsAdapter.getMyBets(userId, { page, size: PAGE_SIZE }, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setState({ kind: 'ready', page: result })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        setState({ kind: 'error', error: toErrorView(cause, '참가 내역을 불러오지 못했습니다.') })
      },
    )

    return () => controller.abort()
  }, [userId, page])

  const totalPages = state.kind === 'ready' ? state.page.totalPages : 0

  return (
    <section aria-labelledby="my-bets-heading" className="max-w-content space-y-6">
      <div>
        <Link className={BACK_LINK} to={ROUTE_PATHS.events}>
          베팅 목록으로
        </Link>
        <h1 className="mt-4 text-h1" id="my-bets-heading">
          내 참가 내역
        </h1>
        {/*
          취소·변경 수단을 두지 않는다(Slice 1.4.7 완료 조건). 규칙을 화면에 적어 두는 것이
          버튼을 찾다 포기하게 두는 것보다 낫다.
        */}
        <p className="mt-2 text-body text-n-400">
          한 경기에 한 번만 걸 수 있고, 접수된 베팅은 취소하거나 바꿀 수 없습니다.
        </p>
      </div>

      {state.kind === 'loading' ? <p className="text-body text-n-400">불러오는 중입니다…</p> : null}

      {state.kind === 'error' ? (
        <div className={CARD} role="alert">
          <p className="text-body break-words text-failed">{state.error.message}</p>
          {state.error.requestId === undefined ? null : (
            <p className="mt-1 text-body-sm text-n-400">오류 번호 {state.error.requestId}</p>
          )}
        </div>
      ) : null}

      {state.kind === 'ready' && state.page.items.length === 0 ? (
        <div className={CARD}>
          <p className="text-body text-n-400">아직 참가한 경기가 없습니다.</p>
          <Link className={`${BACK_LINK} mt-2 inline-block`} to={ROUTE_PATHS.events}>
            참가할 경기 보기
          </Link>
        </div>
      ) : null}

      {state.kind === 'ready' && state.page.items.length > 0 ? (
        <>
          <HitSummary page={state.page} userId={userId} />

          <ul className="space-y-3">
            {/* 한 사람이 한 경기에 한 번만 걸 수 있어 eventId 가 유일 키다(응답에 베팅 id 가 없다). */}
            {state.page.items.map((bet) => (
              <li className={CARD} key={bet.eventId}>
                <MyBetRow bet={bet} />
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-center gap-3">
            <button
              className={PAGE_BUTTON}
              disabled={page <= 1}
              onClick={() => setPage((current) => current - 1)}
              type="button"
            >
              이전
            </button>
            <p className="text-body-sm tabular-nums text-n-500">
              {page} / {totalPages} 쪽
            </p>
            <button
              className={PAGE_BUTTON}
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
              type="button"
            >
              다음
            </button>
          </div>
        </>
      ) : null}
    </section>
  )
}

/**
 * 수령 화면으로 보내는 링크 문구. **여기 없는 상태에는 링크를 걸지 않는다.**
 *
 * `PENDING_SETTLEMENT` 는 결과가 안 나와 들어가도 할 일이 없고, `NOTHING_TO_CLAIM` 은
 * 종결된 판정이라 들어가게 하면 받을 것이 있다는 기대를 준다. `null`(확정 안 된 베팅)도 같다.
 */
const CLAIM_LINK_LABELS: Partial<Record<ClaimStatus | 'NONE', string>> = {
  CLAIMABLE: '배당 수령하기',
  CLAIMING: '수령 처리 확인',
  CLAIMED: '수령 내역 보기',
}

function MyBetRow({ bet }: { bet: MyBet }) {
  // 체인은 줄마다 다를 수 있다 (S15P21A503-399). 서버가 준 값을 먼저 쓰고, 없으면 설정된
  // 체인으로 떨어진다 — 로컬처럼 탐색기가 없는 체인이면 링크 없이 해시만 보여준다(충전 내역과
  // 같은 판단).
  const explorerUrl = describeChain(bet.chainId ?? targetChain.chainId)?.explorerUrl ?? null
  const claimLabel = CLAIM_LINK_LABELS[bet.claimStatus ?? 'NONE']

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full px-3 py-1 text-body-sm font-medium ${STATUS_STYLES[bet.betStatus]}`}
          >
            {STATUS_LABELS[bet.betStatus]}
          </span>
          <Link className={BACK_LINK} to={eventDetailPath(bet.eventId)}>
            {bet.eventTitle}
          </Link>
        </div>
        <p className="text-body font-medium tabular-nums">{formatPoint(bet.amount)} P</p>
      </div>

      <p className="text-body-sm break-words text-n-500">
        {bet.optionLabel} · {formatDateTime(bet.createdAt)}
      </p>

      {bet.betStatus === 'QUEUED' ? (
        <p className="text-body-sm text-n-400">
          온체인 확정을 기다리는 중입니다. 금액은 그때까지 묶여 있습니다.
        </p>
      ) : null}

      {bet.betStatus === 'REJECTED' ? (
        <p className="text-body-sm break-words text-failed">
          {describeRejectReason(bet.rejectReason)}
        </p>
      ) : null}

      <SettlementBreakdown bet={bet} />
      {bet.claimStatus === null ? null : <ClaimStatusSummary bet={bet} />}

      {/*
        수령 진입 (S15P21A503-337·-339).

        **금액도 배지도 여기서 만들지 않는다** — 그것은 S15P21A503-343~-347 이 이 행에 붙인다.
        여기 있는 것은 링크 한 줄뿐이고, 판단 근거인 `claimStatus` 도 서버가 준 값을 그대로
        읽는다. 정산 전(`PENDING_SETTLEMENT`)·미적중(`NOTHING_TO_CLAIM`)에는 들어갈 이유가
        없어 링크를 걸지 않는다.
      */}
      {claimLabel === undefined ? null : (
        <Link className={`${BACK_LINK} block`} to={claimPath(bet.eventId)}>
          {/* 취소 환불에 "배당" 이라고 쓰지 않는다. 받는 것이 원금이라 뜻이 다르다. */}
          {bet.settlementType === 'CANCELLED_REFUND'
            ? claimLabel.replace('배당', '환불')
            : claimLabel}
        </Link>
      )}

      {/*
        확정 건의 기록. 해시는 항상 글자로 보여주고 링크는 탐색기가 있을 때만 건다 —
        로컬 체인에는 열어 볼 곳이 없다.
      */}
      {bet.betTxHash === null ? null : (
        <p className="text-body-sm break-all text-n-400">
          기록{' '}
          {explorerUrl === null ? (
            <span className="tabular-nums">{bet.betTxHash}</span>
          ) : (
            <a
              className={BACK_LINK}
              href={`${explorerUrl}/tx/${bet.betTxHash}`}
              rel="noreferrer"
              target="_blank"
            >
              {bet.betTxHash}
            </a>
          )}
        </p>
      )}
    </div>
  )
}

function SettlementBreakdown({ bet }: { bet: MyBet }) {
  if (bet.betStatus !== 'CONFIRMED') return null

  if (bet.settlementType === 'UNSETTLED') {
    return (
      <p className="text-body-sm text-n-400" role="status">
        정산 전입니다. 결과가 확정되면 수령 가능 포인트와 산정 근거가 표시됩니다.
      </p>
    )
  }

  return (
    <section aria-label="정산 정보" className="rounded-md bg-n-25 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-h5">정산 결과</h3>
          <p className="mt-1 text-body-sm text-n-400">{SETTLEMENT_LABELS[bet.settlementType]}</p>
        </div>
        <p className="text-metric-sm text-right tabular-nums">{settlementAmountLabel(bet)}</p>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-body-sm">
        <div>
          <dt className="text-n-400">총 풀</dt>
          <dd className="mt-1 tabular-nums">{formatSettlementAmount(bet.totalPool)}</dd>
        </div>
        <div>
          <dt className="text-n-400">승자 측 풀</dt>
          <dd className="mt-1 tabular-nums">{formatSettlementAmount(bet.winnerPool)}</dd>
        </div>
        <div>
          <dt className="text-n-400">{settlementFeeLabel(bet.settlementType)}</dt>
          <dd className="mt-1 tabular-nums">{formatSettlementAmount(bet.rake)}</dd>
        </div>
        <div>
          <dt className="text-n-400">내 베팅액</dt>
          <dd className="mt-1 tabular-nums">{formatPoint(bet.amount)} P</dd>
        </div>
        {/*
          적립 마일리지 (S15P21A503-338).

          **`null` 이면 칸을 그리지 않는다.** 적중자 0명·경기 취소는 원금이 전액 환불되어
          적립 자체가 없다(S15P21A503-291). `0 M` 로 쓰면 "적립됐는데 0" 으로 읽힌다.
          미적중(`NO_PAYOUT`)에는 값이 있다 — 그게 이 칸이 있는 이유다.
        */}
        {bet.mileageAmount === null ? null : (
          <div>
            <dt className="text-n-400">적립 마일리지</dt>
            <dd className="mt-1 tabular-nums">{formatPoint(bet.mileageAmount)} M</dd>
          </div>
        )}
      </dl>

      <p className="mt-4 text-body-sm text-n-500">{settlementMessage(bet.settlementType)}</p>
      <p className="mt-1 text-body-sm text-n-400">
        정수 나눗셈으로 생긴 잔여분은 분배되지 않습니다.
      </p>
    </section>
  )
}

function ClaimStatusSummary({ bet }: { bet: MyBet }) {
  if (bet.claimStatus === null) return null

  return (
    <div className="space-y-2" aria-label="수령 상태">
      <span
        className={`inline-flex rounded-full px-3 py-1 text-body-sm font-medium ${CLAIM_STATUS_STYLES[bet.claimStatus]}`}
      >
        {CLAIM_STATUS_LABELS[bet.claimStatus]}
      </span>

      {bet.claimStatus === 'PENDING_SETTLEMENT' ? (
        <p className="text-body-sm text-n-400">경기 결과가 확정되면 수령 가능 금액이 정해집니다.</p>
      ) : null}

      {bet.claimStatus === 'CLAIMABLE' && bet.payoutAmount !== null ? (
        <p className="text-body-sm tabular-nums text-info">
          수령 가능액 {formatPoint(bet.payoutAmount)} P
        </p>
      ) : null}

      {bet.claimStatus === 'CLAIMING' ? (
        <p className="text-body-sm text-pending">
          수령 요청을 처리하고 있습니다. 온체인 반영을 기다려 주세요.
        </p>
      ) : null}

      {bet.claimStatus === 'CLAIMED' ? (
        <div className="space-y-1 text-body-sm text-success">
          <p>
            수령 시각{' '}
            {bet.claimedAt === null ? '확인할 수 없습니다' : formatDateTime(bet.claimedAt)}
          </p>
          {bet.payoutAmount === null ? null : (
            <p className="tabular-nums">수령 완료액 {formatPoint(bet.payoutAmount)} P</p>
          )}
        </div>
      ) : null}

      {bet.claimStatus === 'NOTHING_TO_CLAIM' ? (
        <p className="text-body-sm text-n-500">미적중 또는 받을 금액이 없는 정산입니다.</p>
      ) : null}
    </div>
  )
}
