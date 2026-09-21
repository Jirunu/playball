import { NO_WINNER_OPTION_INDEX } from '@app/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import {
  authAdapter,
  ConnectedWalletCard,
  useAuth,
  useCurrentUserId,
  useWalletBinding,
} from '@/features/auth'
import { claimsAdapter } from '@/features/claims/adapters/claimsAdapter'
// 상태 칩의 문구·색. 내 참가 내역의 모서리 칩과 **같은 맵**이다 (S15P21A503-736).
import { CLAIM_STATUS_LABELS, CLAIM_STATUS_STYLES } from '@/features/claims/lib/claimStatus'
import { formatPoint } from '@/features/claims/lib/formatPoint'
import { toSubmitRequest } from '@/features/claims/lib/toSubmitRequest'
import type { MyClaim } from '@/features/claims/model/types'
import {
  recoverTypedDataSigner,
  signTypedData,
  WALLET_ERROR_CODES,
  WALLET_ERROR_MESSAGES,
  WalletError,
} from '@/features/wallet'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const PRIMARY_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const SECONDARY_BUTTON =
  'inline-block rounded-md border border-navy px-4 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const DEV_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy'

/**
 * 폴링 간격·상한. 백엔드가 정해준 값이다(`my-claims.response.dto.ts`).
 * 확정 반영이 인덱서 주기에 묶여 있어 더 자주 물어도 일찍 알 수 없다.
 */
const POLL_INTERVAL_MS = 3000

/**
 * 상한을 **횟수가 아니라 경과 시간**으로 잰다. 브라우저가 숨겨진 탭의 타이머를 조여서,
 * 횟수로 세면 다른 탭을 보는 동안 상한이 몇 배로 늘어난다 (인출·충전 화면과 같은 판단).
 */
const POLL_TIMEOUT_MS = 60_000

/**
 * 다시 눌러도 결과가 같은 코드. 상태가 바뀌기 전에는 몇 번을 눌러도 같은 답이 온다.
 *
 * `CLAIM_CHAIN_REJECTED` 는 여기 없다 — 정산 로그와 프로젝션 사이의 시차로 거절된 경우라
 * 잠시 뒤 통과할 수 있고, **되돌아간 트랜잭션이라 잃은 것도 없다.**
 */
const TERMINAL_CODES = [
  'CLAIM_NOT_SETTLED',
  'CLAIM_NOTHING_TO_CLAIM',
  'CLAIM_ALREADY_CLAIMED',
  'NOT_FOUND',
]

type Submit =
  | { kind: 'idle' }
  | { kind: 'issuing' }
  | { kind: 'signing' }
  | { kind: 'submitting' }
  | { kind: 'failed'; failure: SubmitFailure }

/**
 * 실패의 성격.
 *
 * 🔴 **`outcomeUnknown` 은 502 전용이다.** 그 경우 트랜잭션이 이미 나갔을 수 있어서
 * "수령되지 않았습니다" 라고 쓰면 사용자가 없는 사실을 믿는다. 반대로 409·422 는 체인이
 * 되돌렸거나 애초에 보내지 않은 것이라 **잔액이 움직이지 않았다**고 단정해도 된다.
 */
type SubmitFailure = {
  message: string
  requestId?: string
  canRetry: boolean
  outcomeUnknown: boolean
}

function toSubmitFailure(cause: unknown): SubmitFailure {
  const view = toErrorView(cause, '수령을 접수하지 못했어요.')
  const code = cause instanceof ApiError ? cause.code : undefined
  const status = cause instanceof ApiError ? cause.status : undefined

  const failure: SubmitFailure = {
    message: view.message,
    canRetry: code === undefined ? true : !TERMINAL_CODES.includes(code),
    outcomeUnknown: status === 502 || code === 'CHAIN_SEND_FAILED',
  }
  if (view.requestId !== undefined) failure.requestId = view.requestId

  // 결과를 모르는 실패에는 다시 보낼 수단을 주지 않는다. 상태를 먼저 확인해야 한다.
  if (failure.outcomeUnknown) failure.canRetry = false

  return failure
}

type LoadState =
  { kind: 'loading' } | { kind: 'error'; error: ErrorView } | { kind: 'ready'; claim: MyClaim }

export default function ClaimPage() {
  const { user } = useAuth()
  const { eventId } = useParams()

  // AuthRouteGuard 가 authenticated 만 통과시키므로 user 는 항상 있다.
  if (user === null || eventId === undefined) return null

  // eventId 가 바뀌면 상태를 통째로 새로 세운다 — 이전 경기의 폴링·실패가 남지 않는다.
  return <ClaimView boundAddress={user.walletAddress} eventId={eventId} key={eventId} />
}

function ClaimView({ boundAddress, eventId }: { boundAddress: string; eventId: string }) {
  const userId = useCurrentUserId()
  const { binding } = useWalletBinding(boundAddress)
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [submit, setSubmit] = useState<Submit>({ kind: 'idle' })
  const [isDelayed, setIsDelayed] = useState(false)
  const [balance, setBalance] = useState<string | null>(null)
  const inFlight = useRef(false)

  /**
   * 개발 전용 — 지갑 서명 건너뛰기.
   *
   * **목업 계정의 지갑 주소는 실제 MetaMask 에 존재할 수 없다**(`mockAuthAdapter` 의
   * `0x1111…1111`). 우회 수단이 없으면 목업이 재현하는 분기(409·502·폴링 상한)를 개발자가
   * 한 번도 눌러볼 수 없다. `import.meta.env.DEV` 는 빌드 시점에 상수로 치환되므로
   * **프로덕션 번들에는 이 상태와 버튼이 코드째 들어가지 않는다** (인출 화면과 같은 판단).
   */
  const [skipSigning, setSkipSigning] = useState(false)
  const canSkipSigning = import.meta.env.DEV && skipSigning

  const claim = state.kind === 'ready' ? state.claim : null
  // 🔴 `ACCEPTED`(접수됐지만 아직 안 보냄)를 함께 본다 (S15P21A503-693). 큐 전환으로
  // 생긴 구간이라, 빼면 배출을 기다리는 동안 폴링이 멈추고 사용자가 버튼을 다시 누른다.
  const isClaiming = claim?.claimStatus === 'CLAIMING' || claim?.claimStatus === 'ACCEPTED'

  const load = useCallback(
    (signal?: AbortSignal) =>
      claimsAdapter.getClaim(userId, eventId, signal).then(
        (value) => {
          if (signal?.aborted === true) return
          setState({ kind: 'ready', claim: value })
        },
        (cause: unknown) => {
          if (signal?.aborted === true) return
          setState({ kind: 'error', error: toErrorView(cause, '수령 정보를 불러오지 못했어요.') })
        },
      ),
    [userId, eventId],
  )

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  /**
   * `CLAIMING` 동안만 폴링한다.
   *
   * `PENDING_SETTLEMENT` 는 폴링하지 않는다 — 관리자가 언제 확정할지 알 수 없어서 화면을 켜
   * 두는 것이 의미가 없다(백엔드 DTO 주석이 같은 말을 한다).
   */
  useEffect(() => {
    if (!isClaiming || isDelayed) return

    const controller = new AbortController()
    const startedAt = Date.now()

    const poll = () => {
      if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
        setIsDelayed(true)
        return
      }

      void claimsAdapter
        .getClaim(userId, eventId, controller.signal)
        .then((value) => {
          if (controller.signal.aborted) return
          setState({ kind: 'ready', claim: value })
        })
        .catch(() => {
          // 조회 실패는 조용히 넘긴다. 다음 주기가 다시 묻고, 상한이 결국 막는다.
          // 여기서 오류를 띄우면 잠깐의 네트워크 끊김이 "수령 실패" 처럼 보인다.
        })
    }

    const timer = setInterval(poll, POLL_INTERVAL_MS)

    // 탭으로 돌아오면 다음 주기를 기다리지 않고 바로 확인한다.
    const onVisible = () => {
      if (document.visibilityState === 'visible') poll()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId, eventId, isClaiming, isDelayed])

  /**
   * 확정된 뒤에 잔액을 다시 읽는다.
   *
   * 수령 응답에 잔액이 없는 것은 의도다 — 정본은 `GET /users/{userId}` 하나이고, 두 곳이
   * 잔액을 말하면 인덱서가 표시와 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.
   */
  useEffect(() => {
    if (claim?.claimStatus !== 'CLAIMED') return

    const controller = new AbortController()
    void authAdapter
      .getMyProfile(userId, controller.signal)
      .then((profile) => {
        if (controller.signal.aborted) return
        setBalance(profile.pointBalance)
      })
      .catch(() => {
        // 잔액을 못 읽어도 수령은 끝났다. 잔액 줄만 감춘다.
      })

    return () => controller.abort()
  }, [userId, claim?.claimStatus])

  const walletReady = binding?.kind === 'MATCHED' || canSkipSigning
  const isBusy =
    submit.kind === 'issuing' || submit.kind === 'signing' || submit.kind === 'submitting'

  const handleClaim = async () => {
    /*
      진입 시 상태를 한 번 더 확인한다(코드 규칙 8). 버튼 disabled 만으로는 부족하다 —
      React state 갱신 전에 두 번째 클릭이 들어오면 발급·접수가 두 번 나간다. 컨트랙트가
      AlreadyClaimed 로 막아 주지만, 두 번째 트랜잭션은 가스를 태우고 화면에는 원인 모를
      실패로 남는다.
    */
    if (inFlight.current || isBusy || !walletReady || claim?.claimStatus !== 'CLAIMABLE') return
    inFlight.current = true

    setSubmit({ kind: 'issuing' })
    try {
      // ① 서명할 문서를 받는다. 아무것도 저장되지 않는다.
      //    **재시도할 때마다 여기부터 다시 시작한다** — 되돌아간 수령은 온체인 논스 비트까지
      //    함께 풀려서, 같은 논스를 다시 쓰는 것보다 새로 받는 편이 안전하다.
      const document = await claimsAdapter.createIntent({ eventId })

      // ② 지갑 서명. MATCHED 라 연결 주소가 바인딩 주소와 같다.
      setSubmit({ kind: 'signing' })
      const signature = canSkipSigning
        ? `0x${'0'.repeat(130)}`
        : await signTypedData(boundAddress, document)

      /*
        서명 창이 열려 있는 사이 MetaMask 에서 계정을 바꿀 수 있다(클릭 두 번이다).
        그 서명은 서버가 거절하므로 **접수를 보내지 않는다.**
      */
      if (
        !canSkipSigning &&
        recoverTypedDataSigner(document, signature) !== boundAddress.toLowerCase()
      ) {
        setSubmit({
          kind: 'failed',
          failure: {
            message: WALLET_ERROR_MESSAGES.SIGNATURE_ADDRESS_MISMATCH,
            canRetry: true,
            outcomeUnknown: false,
          },
        })
        return
      }

      // ③ 접수. 202 다 — 여기서 성공해도 아직 돈은 오지 않았다.
      setSubmit({ kind: 'submitting' })
      await claimsAdapter.submitClaim(toSubmitRequest(eventId, document, signature))

      // 접수증의 txHash 를 화면에 직접 넣지 않는다. 곧바로 상태를 다시 읽으면 CLAIMING 과
      // claimTxHash 가 같은 출처(서버)에서 함께 오고, 폴링도 그 값을 갱신한다.
      setSubmit({ kind: 'idle' })
      await load()
    } catch (cause) {
      // 서명 취소는 오류가 아니라 선택이다. 빨간 문구 없이 원래 자리로 되돌린다.
      if (cause instanceof WalletError && cause.code === WALLET_ERROR_CODES.SIGNATURE_REJECTED) {
        setSubmit({ kind: 'idle' })
        return
      }
      setSubmit({ kind: 'failed', failure: toSubmitFailure(cause) })
    } finally {
      inFlight.current = false
    }
  }

  if (state.kind === 'loading') {
    return <p className="text-body text-n-400">불러오는 중이에요…</p>
  }

  if (state.kind === 'error') {
    return (
      <section className="max-w-read space-y-4">
        <div className={CARD} role="alert">
          <p className="text-body break-words text-failed">{state.error.message}</p>
          {state.error.requestId === undefined ? null : (
            <p className="mt-1 text-body-sm text-n-400">오류 번호 {state.error.requestId}</p>
          )}
        </div>
        <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.myBets}>
          내 참가 내역으로
        </Link>
      </section>
    )
  }

  const current = state.claim
  const failure = submit.kind === 'failed' ? submit.failure : null
  const isRefund = current.eventStatus === 'CANCELLED'
  // 서명이 남아 있는 상태에서만 지갑 카드를 보여준다 (아래 쓰는 자리의 주석 참고).
  const showWalletCard = current.claimStatus === 'CLAIMABLE'

  const busyLabel =
    submit.kind === 'issuing'
      ? '서명 준비 중…'
      : submit.kind === 'signing'
        ? '지갑에서 서명해 주세요…'
        : '접수 중…'

  return (
    <section aria-labelledby="claim-heading" className="max-w-content space-y-6">
      <div>
        <h1 className="text-h1" id="claim-heading">
          {HEADINGS[current.claimStatus]}
        </h1>
        <p className="mt-2 text-body break-words text-n-400">{current.eventTitle}</p>
      </div>

      {/*
        좁은 화면에서는 한 칸으로 떨어뜨린다 (베팅·인출 화면과 같은 규칙).

        🔴 **지갑 카드가 없으면 본문이 세 칸을 다 쓴다** (S15P21A503-736). 카드를 숨기면서
        `md:col-span-2` 를 그대로 두면 오른쪽 한 칸이 빈 채로 남는다.
      */}
      <div className="grid gap-6 md:grid-cols-3">
        <div
          className={`${CARD} ${showWalletCard ? 'md:col-span-2' : 'md:col-span-3'}`}
          role="status"
        >
          {/*
            🔴 **상태 칩 + 금액이 카드 머리다** (S15P21A503-736).

            그전에는 `<dl>` 네 줄(선택지 · 건 금액 · 수령 배당 · 현재 포인트)이 구분선만으로
            나열돼 있었고, 이 화면에 온 이유인 **수령 금액이 세 번째 줄**이었다. 상태를 말하는
            곳도 `h1` 문구 하나뿐이어서 네 상태가 흰 카드에 검은 글씨로 똑같아 보였다.

            결론(상태·금액)을 위로, 근거(선택지·건 금액·현재 포인트)를 아래로 — 내 참가 내역
            카드가 `-734` 에서 같은 순서로 바뀌었다.

            **칩은 목록 카드와 같은 맵을 쓴다** (`features/claims/lib/claimStatus.ts`). 거기서
            눌러 들어온 화면이라 같은 상태가 같은 색이어야 이어진다.
          */}
          <span
            className={`inline-flex rounded-full px-3 py-1 text-body-sm font-medium ${CLAIM_STATUS_STYLES[current.claimStatus]}`}
          >
            {CLAIM_STATUS_LABELS[current.claimStatus]}
          </span>

          {/*
            🔴 **라벨이 금액 위다** (사용자 결정). 낭독기가 `2,375 P` 를 맥락 없이 먼저 읽지
            않게 하고, `<dl>` 의 `dt → dd` 순서와도 어긋나지 않는다.

            `(예정)` 은 받을 것이 아직 남아 있을 때만 붙는다. 미적중(0 P)에 붙이면 앞으로
            들어올 돈이 있다는 뜻이 되고, 정산 전에는 금액 자리가 이미 그 말을 한다.
          */}
          <dl className="mt-4">
            <dt className="text-body-sm text-n-400">
              {isRefund ? '환불 원금' : '수령 배당'}
              {current.claimStatus === 'CLAIMABLE' ||
              current.claimStatus === 'ACCEPTED' ||
              current.claimStatus === 'CLAIMING'
                ? ' (예정)'
                : ''}
            </dt>
            <dd className="mt-1">
              {/*
                🔴 payoutAmount 가 null 이면 금액을 만들어 내지 않는다. "0 P" 라고 쓰면 정산 전
                경기가 "받을 것 없음" 으로 보인다 — 서버가 둘을 구분해 주는 이유다. 그때는
                **큰 글씨 자리를 비우고** 문장으로만 말한다.
              */}
              {current.payoutAmount === null ? (
                <span className="text-body text-n-400">아직 정해지지 않았어요</span>
              ) : (
                <>
                  {/*
                    목록 카드가 `text-metric-md`(24px)였으니 전용 화면은 한 단계 크다
                    (`text-metric-lg`, 32px) — 같은 값을 보러 들어온 화면에서 위계가 뒤집히면
                    안 된다.
                  */}
                  <span className="text-metric-lg tabular-nums">
                    {formatPoint(current.payoutAmount)}
                  </span>{' '}
                  P
                </>
              )}
            </dd>
          </dl>

          <p className="mt-4 text-body break-words">{describe(current, { isDelayed, isRefund })}</p>

          {/* 근거 줄. 결론을 읽은 뒤에 보는 값들이라 구분선 위로 내렸다. */}
          <dl className="mt-6 border-t border-n-100">
            <div className="border-b border-n-100 py-3">
              <dt className="text-body-sm text-n-400">내가 건 선택지</dt>
              <dd className="mt-1 break-words">{current.optionLabel}</dd>
            </div>
            <div className={balance === null ? 'py-3' : 'border-b border-n-100 py-3'}>
              <dt className="text-body-sm text-n-400">건 금액</dt>
              <dd className="mt-1 tabular-nums">{formatPoint(current.amount)} P</dd>
            </div>
            {balance === null ? null : (
              <div className="py-3">
                <dt className="text-body-sm text-n-400">현재 포인트</dt>
                <dd className="mt-1 tabular-nums">{formatPoint(balance)} P</dd>
              </div>
            )}
          </dl>

          {/* 서명이 필요한 흐름이라 등록 지갑이 연결돼 있어야 문장이 성립한다. */}
          {current.claimStatus !== 'CLAIMABLE' || walletReady ? null : (
            <div className="mt-4 rounded-md border border-n-400 bg-n-50 p-3">
              <p className="text-body-sm break-words">
                {/* 좁은 화면에서는 지갑 카드가 아래로 내려간다. "옆" 이라고 쓰지 않는다. */}
                수령은 등록한 지갑의 서명이 필요해요. 지갑 카드에서 연결해 주세요.
              </p>
            </div>
          )}

          {failure === null ? null : (
            <div className="mt-4 rounded-md border border-failed bg-failed-bg p-3" role="alert">
              <p className="text-body-sm font-medium break-words text-failed">{failure.message}</p>
              {failure.requestId === undefined ? null : (
                <p className="mt-1 text-body-sm text-n-400">오류 번호 {failure.requestId}</p>
              )}
              <p className="mt-1 text-body-sm break-words text-n-400">
                {failure.outcomeUnknown
                  ? '처리 결과를 확인하지 못했어요. 아래에서 상태를 다시 확인해 주세요.'
                  : '수령은 이루어지지 않았고 잔액도 그대로예요.'}
              </p>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {current.claimStatus === 'CLAIMABLE' ? (
              <button
                className={PRIMARY_BUTTON}
                disabled={!walletReady || isBusy || (failure !== null && !failure.canRetry)}
                onClick={() => void handleClaim()}
                type="button"
              >
                {isBusy
                  ? busyLabel
                  : failure === null
                    ? current.payoutAmount === null
                      ? '수령하기'
                      : `${formatPoint(current.payoutAmount)} P 수령하기`
                    : // 다시 눌러도 소용없는 실패에서 "다시 시도" 라고 적어 두면, 잠긴 버튼이
                      // 고장처럼 보인다. 무엇이 잠긴 것인지 글자로 말한다.
                      failure.canRetry
                      ? '다시 시도'
                      : '지금은 수령할 수 없어요'}
              </button>
            ) : null}

            {/* 결과를 모르는 실패와 폴링 상한에서 사용자가 스스로 확인할 수단. */}
            {failure?.outcomeUnknown === true || isDelayed ? (
              <button
                className={SECONDARY_BUTTON}
                onClick={() => {
                  setIsDelayed(false)
                  setSubmit({ kind: 'idle' })
                  void load()
                }}
                type="button"
              >
                상태 다시 확인
              </button>
            ) : null}

            <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.myBets}>
              내 참가 내역으로
            </Link>
          </div>

          {/*
            🔴 **수령 트랜잭션은 카드의 마지막 줄이다** (S15P21A503-736). 그전에는 버튼 줄
            **위**, 본문 한가운데에 66자가 박혀 있었다 — `CLAIMED` 에서만 나오는 참고값인데
            읽어야 할 문장과 눌러야 할 버튼 사이를 갈라 놓고 있었다.

            **값은 줄이지 않는다.** 온체인 기록은 그대로여야 쓸 수 있다 — 내 참가 내역이
            `-734` 에서 같은 판단을 했다(거기서는 접힌 정산 표의 마지막 줄로 내렸다).

            ⚠️ 여기서는 **접지 않는다.** 경기 하나만 보는 전용 화면이라 목록처럼 스무 개가
            쌓이지 않고, `<details>` 를 하나 두는 것은 얻는 것보다 복잡하다.
          */}
          {current.claimTxHash === null ? null : (
            <div className="mt-6 border-t border-n-100 pt-4">
              <p className="text-body-sm text-n-400">수령 트랜잭션</p>
              <p className="mt-1 font-mono text-body-sm break-all text-n-400">
                {current.claimTxHash}
              </p>
            </div>
          )}

          {/*
            개발 전용. import.meta.env.DEV 는 Vite 가 빌드 시점에 상수로 치환하므로
            프로덕션 번들에는 이 블록이 들어가지 않는다.
          */}
          {import.meta.env.DEV && current.claimStatus === 'CLAIMABLE' ? (
            <div className="mt-6 border-t border-n-100 pt-4">
              <p className="text-body-sm font-medium text-n-400">개발 전용</p>
              <button
                aria-pressed={skipSigning}
                className={`${DEV_BUTTON} mt-2`}
                onClick={() => setSkipSigning((value) => !value)}
                type="button"
              >
                {skipSigning ? '지갑 서명 다시 켜기' : '지갑 서명 건너뛰기'}
              </button>
              {skipSigning ? (
                <p className="mt-2 text-body-sm break-words text-n-400">
                  가짜 서명으로 접수합니다. 목업 어댑터에서만 통과하며, 실서버는 거절합니다.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/*
          🔴 **지갑 카드는 서명이 남아 있을 때만 보여준다** (S15P21A503-736).

          그전에는 모든 상태에서 떠 있었다 — `CLAIMED`(이미 받음) · `NOTHING_TO_CLAIM`(받을 것
          없음) · `PENDING_SETTLEMENT`(정산 전)에서도 *"수령은 이 지갑으로 서명하고, 이 지갑으로
          받습니다"* 를 말했다. **미래 시제 문장인데 할 일이 남지 않은 화면**이라 뜻이 어긋난다.

          `CLAIMABLE` 만 남긴다. `ACCEPTED`·`CLAIMING` 은 **서명을 이미 했고** 진행 안내 문구가
          따로 있어서, 지갑 카드는 지금 할 일을 말하지 않는다.

          ⚠️ 지갑 주소 자체는 내 정보에서 볼 수 있고, `CLAIMED` 에서 어디로 받았는지는 위
          트랜잭션 해시가 근거가 된다.
        */}
        {showWalletCard ? (
          <ConnectedWalletCard
            boundAddress={boundAddress}
            note="수령은 이 지갑으로 서명하고, 이 지갑으로 받아요."
            switchAsAccent
          />
        ) : null}
      </div>
    </section>
  )
}

const HEADINGS: Record<MyClaim['claimStatus'], string> = {
  PENDING_SETTLEMENT: '아직 결과를 기다리고 있어요',
  CLAIMABLE: '수령할 수 있어요',
  ACCEPTED: '수령을 처리하고 있어요',
  CLAIMING: '수령을 처리하고 있어요',
  CLAIMED: '수령이 완료됐어요',
  NOTHING_TO_CLAIM: '수령할 배당이 없어요',
}

/**
 * 상태별 안내 문구.
 *
 * `NOTHING_TO_CLAIM` 은 **틀린 것이 아니라 종결된 판정**이라는 것을 문장으로 말한다 —
 * 여기서 "다시 시도" 를 떠올리게 하면 사용자는 새로고침을 반복한다.
 */
function describe(claim: MyClaim, view: { isDelayed: boolean; isRefund: boolean }): string {
  switch (claim.claimStatus) {
    case 'PENDING_SETTLEMENT':
      return '경기 결과가 확정되면 수령할 수 있어요. 확정 시점은 정해져 있지 않아, 이 화면을 열어 두어도 자동으로 바뀌지 않아요.'
    case 'ACCEPTED':
      // 🔴 `CLAIMING` 과 문구를 나눈다. 아직 체인에 보내기 전이라 "전송했다" 고 말하면
      // 거짓이 되고, 사용자가 탐색기에서 해시를 찾으려 한다.
      return '수령 요청을 접수했어요. 곧 체인으로 전송돼요.'
    case 'CLAIMABLE':
      return view.isRefund
        ? '취소된 경기예요. 건 금액이 그대로 돌아와요.'
        : '축하드려요! 적중했어요.'
    case 'CLAIMING':
      return view.isDelayed
        ? '처리가 지연되고 있어요. 실패한 건 아니니 잠시 후 다시 확인해 주세요.'
        : '체인에 요청을 보냈어요. 지급이 확정되면 이 화면이 바뀌어요.'
    case 'CLAIMED':
      return view.isRefund ? '원금이 지갑으로 돌아갔어요.' : '배당이 지갑으로 지급됐어요.'
    case 'NOTHING_TO_CLAIM':
      /*
        🔴 **둘을 `또는` 으로 뭉개지 않는다** (S15P21A503-659). 예전 문장은
        *"적중하지 않았거나 적중자가 없어"* 로 두 경우를 합쳐 말했는데, 내 참가 내역은
        같은 경기를 `적중자 0명 · 미지급` 과 `미적중 · 미지급` 으로 **갈라서** 보여준다
        (`MyBetsPage` 의 `SETTLEMENT_LABELS`). 한쪽에서 가른 것을 다른 쪽에서 합치면
        같은 경기가 화면마다 다르게 읽힌다.

        판정 근거는 내 참가 내역과 같은 예약 번호다 — 서버가 무승부에 `null` 이 아니라
        `NO_WINNER_OPTION_INDEX` 를 싣는다. 모르는 값이면 원래 문장으로 떨어진다.
      */
      return claim.winningOptionIndex === NO_WINNER_OPTION_INDEX
        ? '무승부로 끝난 경기예요. 적중자가 없어 판돈 전액이 회수되고 아무에게도 지급되지 않아요.'
        : '이 경기에서는 받을 금액이 없어요. 적중하지 않아 지급이 이루어지지 않았어요.'
  }
}
