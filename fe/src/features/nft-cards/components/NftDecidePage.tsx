import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router'

import { NFT_MINT_COST } from '@app/shared'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import {
  ConnectedWalletCard,
  useAuth,
  useCurrentUserId,
  useWalletBinding,
} from '@/features/auth'
import {
  getCurrentChainId,
  recoverTypedDataSigner,
  signTypedData,
  targetChain,
  WALLET_ERROR_CODES,
  WALLET_ERROR_MESSAGES,
  WalletError,
} from '@/features/wallet'
import { nftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapter'
import { toSubmitSignatureRequest } from '@/features/nft-cards/api/nftMintsApi'
import { useMintStatus } from '@/features/nft-cards/hooks/useMintStatus'
import { useProfileImage } from '@/features/nft-cards/hooks/useProfileImage'
import { formatRemaining, remainingMs } from '@/features/nft-cards/lib/decideCountdown'
import type { MintCardSigningDocument, NftMint } from '@/features/nft-cards/model/types'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const ACCENT_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const OUTLINE_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-4 py-3 font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60'

/** 전송이 끝나기를 기다린다. 모듈 상수여야 한다 — 훅의 effect 의존성에 들어간다. */
const POLL_WHILE = ['MINTING'] as const

/** 민팅 흐름 한 걸음. **`signing` 부터는 되돌릴 수 없는 구간이다.** */
type MintFlow =
  | { kind: 'idle' }
  /** `POST mint` 진행 중. 아직 차감 전일 수도, 직후일 수도 있다 */
  | { kind: 'minting' }
  /** 🔴 차감·핀이 끝났다. 지갑 서명을 기다린다 */
  | { kind: 'signing'; document: MintCardSigningDocument }
  /** 서명을 받아 제출하는 중 */
  | { kind: 'submitting'; document: MintCardSigningDocument }
  /** 🔴 차감은 됐는데 서명을 못 받았다. 문서가 살아 있어 재시도할 수 있다 */
  | { kind: 'signFailed'; document: MintCardSigningDocument; message: string }
  /** 차감 전에 막혔다. 잃은 것이 없다 */
  | { kind: 'mintFailed'; error: ErrorView }

/**
 * 생성 결과 확인·민팅 서명 화면 — `/card/decide` (S15P21A503-767).
 *
 * ## 🔴 돈이 서명보다 **먼저** 나간다
 *
 * ```text
 * POST :mintId/mint       → 이 응답이 오는 순간 차감·핀이 이미 끝나 있다
 *    ↓
 * 지갑 서명                ← 사용자가 [거부] 할 수 있다
 *    ↓
 * POST :mintId/signature  → 이것이 성공해야 워커가 체인 전송을 시작한다
 * ```
 *
 * 서명을 끝내 내지 않으면 `NftRefundService` 가 **10분 뒤** 마일리지를 돌려주고 재발행을
 * 푼다. 즉시 복구가 아니다. 그래서 이 화면은 **서명 문서를 상태에 들고 있다가 재서명을
 * 허용한다** — 문서 유효 기간이 10분이라 거부한 사람이 마음을 바꾸면 같은 문서로 다시
 * 서명하면 되고, 그것이 유일한 즉시 복구 경로다. `mint` 를 다시 부르면 409 다.
 *
 * ## 서버 status 가 화면을 정한다
 *
 * | status | 화면 |
 * |---|---|
 * | `DECIDING` | 결과 + 카운트다운 + 민팅·버리고 다시 만들기 |
 * | `MINTING` · `MINTED` | 진행 안내 (`MINTED` 는 `/card`) |
 * | 그 밖 | `/card/new` 로 되돌린다 |
 */
export default function NftDecidePage() {
  const { user } = useAuth()

  // AuthRouteGuard 가 authenticated 만 통과시키므로 user 는 항상 있다. 아래가 훅을 여러 개
  // 쓰는데 훅은 조건부로 부를 수 없어서, 지갑 주소가 확정된 뒤를 분리했다 (WithdrawPage 와 같다).
  if (user === null) return null

  return <DecideContent boundAddress={user.walletAddress} />
}

function DecideContent({ boundAddress }: { boundAddress: string }) {
  const userId = useCurrentUserId()
  const navigate = useNavigate()
  const { state, reload, apply } = useMintStatus(userId, POLL_WHILE)

  /*
    🔴 **돈을 쓰기 전에 지갑부터 본다** (S15P21A503-767 구현 중 발견).

    관문(`POST mint`)이 지갑 서명보다 **먼저** 일어난다. 지갑이 없거나 다른 계정이 연결돼
    있으면 순서가 이렇게 된다 — 마일리지 1,000 M 이 빠지고 → 서명 창이 뜨지 않거나 지갑이
    거절하고 → 사용자는 **10분 환불을 기다리는 수밖에 없다.** 잃을 것이 없는 검사를 먼저
    해서 그 경로를 막는다.

    수령(`ClaimPage`)·충전이 같은 판정으로 버튼을 잠근다.
  */
  const { binding } = useWalletBinding(boundAddress)
  const walletReady = binding?.kind === 'MATCHED'

  /*
    발행이 끝난 카드의 CID. **`mint()` 응답에서 받아 들고 있는다** — 프로필 사진으로
    쓸지 묻는 데 필요하고, 그 값이 손에 있어 추가 조회가 없다 (S15P21A503-830).

    `null` 이면 아직 발행하지 않았거나 이 화면에서 발행한 것이 아니다. 새로고침하면
    사라지는데, 그래도 되는 것은 **`/card` 에서 언제든 켤 수 있기 때문**이다.
  */
  const [mintedCid, setMintedCid] = useState<string | null>(null)

  const [flow, setFlow] = useState<MintFlow>({ kind: 'idle' })
  // 버튼 disabled 만으로는 부족하다 — React state 갱신 전에 두 번째 클릭이 들어오면
  // `POST mint` 가 두 번 나간다 (코드 규칙 8, ClaimPage 와 같은 방어).
  const inFlight = useRef(false)

  const mint = state.kind === 'ready' ? state.mint : null
  /*
    🔴 **관문을 지나면 결정할 것이 남아 있지 않다.** `mint` 가 성공한 뒤로는 서버 행이
    이미 `MINTING` 이라 폐기도 재발행도 409 다. 그런데 화면의 `status` 는 폴링이 한 바퀴
    돌기 전까지 `DECIDING` 그대로다 — 그 틈에 "다시 만들 수 있어요" 라고 말하면 거짓이 된다.

    서버 상태가 아니라 **이 화면이 방금 한 일**로 판단한다.
  */
  const locked =
    flow.kind === 'signing' || flow.kind === 'submitting' || flow.kind === 'signFailed'
  // 되돌릴 수 없는 구간 — 서버가 이미 `MINTING` 이거나, 이 화면이 방금 관문을 지났거나.
  const minting = locked || (state.kind === 'ready' && state.mint.status === 'MINTING')

  if (state.kind === 'loading') {
    return <p className="text-body text-n-400">불러오는 중이에요…</p>
  }

  if (state.kind === 'error') {
    return (
      <section className={`${CARD} max-w-read`} role="alert">
        <p className="text-body break-words text-failed">{state.error.message}</p>
        {state.retryable ? (
          <button className={`${OUTLINE_BUTTON} mt-3`} onClick={reload} type="button">
            다시 시도
          </button>
        ) : null}
      </section>
    )
  }

  /*
    발행이 끝났으면 조회 화면이 맡는다. `replace` 라 뒤로가기가 여기로 되돌아오지 않는다.
    ⚠️ `/card` 화면은 S15P21A503-768 이 만든다 — 그때까지는 404 다.
  */
  if (mint?.status === 'MINTED') return <Navigate replace to={ROUTE_PATHS.card} />

  /*
    결정할 것이 없는 상태는 전부 업로드 화면으로 되돌린다 — 아직 만드는 중(`GENERATING`)도,
    폐기됐거나 실패한 것도, 시작한 적 없는 것(`null`)도 거기서 이어진다.

    🔴 **`MINTING` 은 여기 없다.** 그 상태는 이 화면이 직접 안내한다 (§아래).
  */
  if (mint === null || (mint.status !== 'DECIDING' && mint.status !== 'MINTING')) {
    return <Navigate replace to={ROUTE_PATHS.cardNew} />
  }

  async function handleMint(mintId: string) {
    // 진입 시 상태를 한 번 더 본다. disabled 는 렌더 뒤에야 걸린다.
    // 🔴 `walletReady` 를 여기서도 본다 — 이 검사를 놓치면 돈만 나가고 서명을 못 받는다.
    if (!walletReady || inFlight.current || flow.kind === 'minting' || flow.kind === 'submitting')
      return
    inFlight.current = true

    setFlow({ kind: 'minting' })
    try {
      /*
        🔴 **네트워크를 먼저 본다.** `walletReady` 는 주소만 대조한다(`walletBinding.ts`).
        지갑이 다른 체인에 있으면 MetaMask 가 **서명 자체를 거절한다** — 서명 문서의
        `domain.chainId` 와 활성 체인이 달라서다. 그 거절은 ① 뒤에 오므로 **돈만 나가고
        10분을 기다리게 된다.** 잃을 것이 없는 이 검사를 ① 앞에 둔다.

        구독하지 않고 이 자리에서 한 번 묻는다 — 사용자가 누르는 순간의 값이면 충분하고,
        상태를 하나 더 들고 있을 이유가 없다.
      */
      if ((await getCurrentChainId()) !== targetChain.chainId) {
        setFlow({
          kind: 'mintFailed',
          error: { message: `지갑을 ${targetChain.name} 네트워크로 바꾼 뒤 다시 눌러 주세요.` },
        })
        return
      }

      // ① 🔴 되돌릴 수 없는 지점. 이 응답이 오면 마일리지가 이미 빠졌다.
      const result = await nftMintsAdapter.mint(userId, mintId)
      setMintedCid(result.cid)
      await runSigning(mintId, result.signingDocument)
    } catch (cause) {
      // 여기서 잡히는 것은 ① 의 실패다 — 차감도 핀도 남지 않는다.
      setFlow({ kind: 'mintFailed', error: toErrorView(cause, '발행하지 못했어요.') })
    } finally {
      inFlight.current = false
    }
  }

  /**
   * 지갑 서명 → 제출. **차감이 끝난 뒤에만 불린다.**
   *
   * 실패해도 `document` 를 버리지 않는다. 그것이 재서명을 가능하게 하는 유일한 값이고,
   * 잃으면 10분 환불을 기다리는 수밖에 없다 — 서명 문서를 다시 발급받는 엔드포인트가 없다.
   */
  async function runSigning(mintId: string, document: MintCardSigningDocument) {
    setFlow({ kind: 'signing', document })

    let signature: string
    try {
      signature = await signTypedData(boundAddress, document)
    } catch (cause) {
      const message =
        cause instanceof WalletError && cause.code === WALLET_ERROR_CODES.SIGNATURE_REJECTED
          ? '서명을 취소하셨어요.'
          : toErrorView(cause, '서명하지 못했어요.').message
      setFlow({ kind: 'signFailed', document, message })
      return
    }

    /*
      서명 창이 열려 있는 사이 MetaMask 에서 계정을 바꿀 수 있다(클릭 두 번이다).
      그 서명은 서버가 거절하므로 **제출을 보내지 않는다** (ClaimPage 와 같은 방어).
    */
    if (recoverTypedDataSigner(document, signature) !== boundAddress.toLowerCase()) {
      setFlow({
        kind: 'signFailed',
        document,
        message: WALLET_ERROR_MESSAGES.SIGNATURE_ADDRESS_MISMATCH,
      })
      return
    }

    setFlow({ kind: 'submitting', document })
    try {
      // ③ 이것이 성공해야 워커가 전송한다. 응답이 최신 상태라 한 왕복을 아낀다.
      apply(await nftMintsAdapter.submitSignature(userId, mintId, toSubmitSignatureRequest(document, signature)))
      setFlow({ kind: 'idle' })
    } catch (cause) {
      setFlow({
        kind: 'signFailed',
        document,
        message: toErrorView(cause, '서명을 접수하지 못했어요.').message,
      })
    }
  }

  /**
   * 생성 결과를 버리고 업로드 화면으로 돌아간다.
   *
   * **폐기와 이동이 한 몸이다** (S15P21A503-867). 전에는 `다시 만들기`·`버리기` 두 버튼이
   * 같은 폐기를 부르고 뒤처리만 갈렸는데(`navigate` vs `reload`), **도착지가 어차피 같았다**
   * — 폐기된 상태는 위 가드가 전부 `/card/new` 로 보낸다. 선택은 둘인데 결과가 하나여서
   * 합쳤다.
   *
   * `replace` 라 뒤로가기가 방금 버린 결정 화면으로 돌아오지 않는다.
   */
  async function handleDiscard(mintId: string) {
    if (inFlight.current) return
    inFlight.current = true
    try {
      await nftMintsAdapter.discard(userId, mintId)
      void navigate(ROUTE_PATHS.cardNew, { replace: true })
    } catch (cause) {
      setFlow({ kind: 'mintFailed', error: toErrorView(cause, '폐기하지 못했어요.') })
    } finally {
      inFlight.current = false
    }
  }

  return (
    <section aria-labelledby="card-decide-heading" className="max-w-read space-y-6">
      {/*
        🔴 **제목이 상태를 따라간다.** `MINTING` 으로 직접 들어온 사용자에게 "다시 만들 수
        있어요" 라고 하면 거짓이다 — 그 구간은 이미 돈이 나갔고 되돌릴 수 없다.
        서버 상태(`MINTING`)와 이 화면이 방금 한 일(`locked`) 둘 다를 본다.
      */}
      <div>
        <h1 className="break-keep text-h1" id="card-decide-heading">
          {minting ? '카드를 발행하고 있어요' : '카드가 만들어졌어요'}
        </h1>
        <p className="mt-2 text-body text-n-400">
          {minting
            ? '지갑 서명까지 마치면 체인에 기록돼요.'
            : '마음에 들면 NFT 로 발행하고, 아니면 다시 만들 수 있어요.'}
        </p>
      </div>

      {mint.status === 'MINTING' ? (
        <>
          <MintingPanel />
          {/*
            방금 이 화면에서 발행한 사람에게만 묻는다. 새로고침 뒤 들어온 사람에게는
            `mintedCid` 가 없어 나오지 않는데, **그래도 되는 것은 `/card` 에 같은 토글이
            있기 때문**이다 (S15P21A503-830).
          */}
          {mintedCid === null ? null : <ProfileImageAsk cid={mintedCid} />}
        </>
      ) : (
        <DecidePanel
          boundAddress={boundAddress}
          flow={flow}
          locked={locked}
          mint={mint}
          onDiscard={() => {
            if (mint.mintId !== null) void handleDiscard(mint.mintId)
          }}
          onMint={() => {
            if (mint.mintId !== null) void handleMint(mint.mintId)
          }}
          onRetrySign={(document) => {
            if (mint.mintId !== null) void runSigning(mint.mintId, document)
          }}
          userId={userId}
          walletReady={walletReady}
        />
      )}
    </section>
  )
}

/**
 * 발행 진행 중.
 *
 * 🔴 **"서명 대기" 와 "전송 대기" 를 구분할 수 없다.** `GET status` 응답에 서명 제출
 * 여부가 없어서(`MINTING` + `txHash: null` 이 둘 다에 해당한다), **양쪽 모두에 맞는 한
 * 문장**을 쓴다. BE 에 `signed: boolean` 추가를 요청해 두었다.
 */
function MintingPanel() {
  return (
    // 제목이 이미 "발행하고 있어요" 라고 말한다. 여기서 되풀이하지 않고 **그 다음에 무슨
    // 일이 일어나는지**만 적는다.
    <div aria-live="polite" className={CARD}>
      <p className="text-body font-medium">체인에 기록되면 카드를 보실 수 있어요.</p>
      <p className="mt-2 text-body-sm text-n-400">
        서명을 마치지 않으셨다면 10분쯤 뒤에 마일리지가 자동으로 돌아가요.
      </p>
    </div>
  )
}

/**
 * 발행 직후 한 번 묻기 (S15P21A503-830).
 *
 * **발행 흐름의 끝이라 사용자가 결과를 막 본 시점**이다. 여기서 놓치면 다시 물을 자리가
 * 없는데, `/card` 의 토글이 그 뒤를 받는다.
 *
 * 🔴 **실패해도 발행은 끝난 상태다.** 문구가 발행이 되돌아간 것처럼 읽히지 않게 한다 —
 * 여기서 잘못 쓰면 사용자는 1,000 M 을 날린 줄 안다.
 */
function ProfileImageAsk({ cid }: { cid: string }) {
  const userId = useCurrentUserId()
  const { cid: current, save, saving, error } = useProfileImage(userId)
  const [dismissed, setDismissed] = useState(false)

  // 이미 이 카드를 쓰고 있거나(재진입), 조회 전이거나, 사용자가 넘겼으면 묻지 않는다.
  if (dismissed || current === undefined || current === cid) return null

  return (
    <div className={CARD}>
      <p className="text-body font-medium">이 사진을 프로필 사진으로 쓸까요?</p>
      {error === null ? (
        <p className="mt-2 text-body-sm text-n-400">나중에 카드 화면에서도 바꿀 수 있어요.</p>
      ) : (
        <p className="mt-2 text-body-sm break-words text-failed" role="alert">
          {/* 🔴 "카드는 발행됐어요" 를 반드시 함께 말한다. */}
          프로필 사진만 설정하지 못했어요. 카드는 발행됐어요.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-3">
        <button
          className={ACCENT_BUTTON}
          disabled={saving}
          onClick={() => void save(cid)}
          type="button"
        >
          {saving ? '설정하는 중이에요…' : '네, 쓸게요'}
        </button>
        <button
          className={OUTLINE_BUTTON}
          disabled={saving}
          onClick={() => setDismissed(true)}
          type="button"
        >
          나중에
        </button>
      </div>
    </div>
  )
}

type DecidePanelProps = {
  userId: string
  boundAddress: string
  mint: NftMint
  flow: MintFlow
  /** 등록된 지갑이 연결돼 있는가. 아니면 발행 버튼을 잠근다. */
  walletReady: boolean
  /** 관문을 지났다. 결정 UI 를 걷어낸다 — 근거는 호출부 주석에 있다. */
  locked: boolean
  onMint: () => void
  onRetrySign: (document: MintCardSigningDocument) => void
  /** 결과를 버리고 업로드 화면으로 돌아간다. 폐기와 이동이 한 몸이다 (S15P21A503-867) */
  onDiscard: () => void
}

function DecidePanel({
  userId,
  boundAddress,
  mint,
  flow,
  locked,
  walletReady,
  onMint,
  onRetrySign,
  onDiscard,
}: DecidePanelProps) {
  const [image, setImage] = useState<string | null>(null)
  const [imageError, setImageError] = useState(false)
  // 카운트다운이 1초마다 다시 그리게 하는 값. 남은 초를 저장하지 않고 **만료 시각과 지금**
  // 으로 매번 계산한다 (lib/decideCountdown.ts 머리말).
  const [now, setNow] = useState(() => Date.now())

  const mintId = mint.mintId

  /*
    이미지는 **진입 시 한 번만** 받는다. 상태는 폴링하지만 이것은 수 MB 짜리 data URI 라
    폴링에 실을 수 없다 — BE 가 엔드포인트를 나눈 이유가 그것이다.
  */
  useEffect(() => {
    if (mintId === null) return
    const controller = new AbortController()

    void nftMintsAdapter.getGeneratedImage(userId, mintId, controller.signal).then(
      (dataUri) => {
        if (!controller.signal.aborted) setImage(dataUri)
      },
      () => {
        if (!controller.signal.aborted) setImageError(true)
      },
    )

    return () => controller.abort()
  }, [userId, mintId])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [])

  const left = remainingMs(mint.decideExpiresAt, now)
  const expired = left === 0

  // 잠긴 동안에는 카운트다운도 감춘다 — 이미 결정했으므로 셈할 것이 없다.
  const busy = flow.kind === 'minting' || flow.kind === 'signing' || flow.kind === 'submitting'

  return (
    <div className="space-y-6">
      <div className={CARD}>
        {imageError ? (
          <p className="text-body break-words text-failed">
            결과 이미지를 불러오지 못했어요. 새로고침해 주세요.
          </p>
        ) : (
          <img
            alt="생성된 카드 이미지"
            className="mx-auto block w-full max-w-sm rounded-md border border-n-100 bg-n-25"
            src={image ?? undefined}
          />
        )}
      </div>

      {/* 남은 시간. 숫자가 1초마다 바뀌므로 `aria-live` 를 걸지 않는다 — 매초 읽어 준다. */}
      {locked ? null : (
        <div className={CARD}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-body-sm text-n-400">결정 시간</span>
            <span className="text-metric-md tabular-nums text-navy">
              {expired ? '0:00' : formatRemaining(left)}
            </span>
          </div>
          <p className="mt-2 text-body-sm text-n-400">
            {expired
              ? '시간이 지나 곧 사라져요. 처음부터 다시 만들어 주세요.'
              : '이 시간이 지나면 만들어진 이미지는 사라져요. 발행하지 않으시면 비용도 들지 않아요.'}
          </p>
        </div>
      )}

      <FlowNotice flow={flow} onRetrySign={onRetrySign} />

      {/*
        서명이 필요한 흐름이라 등록 지갑이 연결돼 있어야 문장이 성립한다. 카드를 함께 두는
        것은 **여기서 바로 풀 수 있어야** 하기 때문이다 — 안내만 있으면 사용자가 다른 화면을
        찾아 나갔다가 30분 결정 시간을 흘려보낸다.
      */}
      {locked || walletReady ? null : (
        <div className="space-y-3">
          <div className="rounded-md border border-n-400 bg-n-50 p-3">
            <p className="text-body-sm break-words">
              발행은 등록한 지갑의 서명이 필요해요. 아래에서 연결해 주세요.
            </p>
          </div>
          {/*
            `note` 기본값("충전할 코인은 이 지갑에서 나가요")은 여기서 **틀린 말**이다.
            발행 비용은 마일리지고 지갑은 서명만 한다 — 그 prop 이 존재하는 이유가 이것이다.
          */}
          <ConnectedWalletCard
            boundAddress={boundAddress}
            note="발행 비용은 마일리지로 내고, 지갑은 서명만 해요."
            switchAsAccent
          />
        </div>
      )}

      {locked ? null : (
        <div className="flex flex-wrap gap-3">
          {/*
            🔴 **버튼 문구가 확인 단계를 대신한다.** 무엇이 나가는지가 누르는 대상에 적혀
            있다. 충전·인출이 확인 화면을 따로 둔 것과 갈리는데, 그쪽은 금액을 사용자가
            입력해 오타가 가능하고 이쪽은 고정 상수라 확인할 값이 없다.
          */}
          <button
            className={ACCENT_BUTTON}
            disabled={!walletReady || busy || expired || mintId === null}
            onClick={onMint}
            type="button"
          >
            {flow.kind === 'minting'
              ? '발행하는 중이에요…'
              : `${NFT_MINT_COST.toLocaleString('ko-KR')} M 내고 발행하기`}
          </button>
          {/*
            🔴 **문구가 두 가지를 다 말한다** (S15P21A503-867). `버리기` 만 쓰면 도착지가
            업로드 화면이라는 것을 숨기고, `다시 만들기` 만 쓰면 **지금 결과가 사라진다는
            사실**을 숨긴다. 되돌릴 수 없는 쪽이 이름에 남아 있어야 한다.
          */}
          <button
            className={OUTLINE_BUTTON}
            disabled={busy || mintId === null}
            onClick={onDiscard}
            type="button"
          >
            버리고 다시 만들기
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * 흐름 안내.
 *
 * 🔴 **`signing` 부터는 마일리지가 이미 빠진 상태다.** 그래서 "거부하면 손해" 가 아니라
 * **"다시 서명하면 이어진다"** 를 먼저 말한다 — 문서가 살아 있는 동안은 즉시 복구가
 * 되고, 10분을 기다려야 하는 것은 그대로 두었을 때뿐이다. 순서를 뒤집으면 실제 동작보다
 * 나쁘게 읽힌다.
 */
function FlowNotice({
  flow,
  onRetrySign,
}: {
  flow: MintFlow
  onRetrySign: (document: MintCardSigningDocument) => void
}) {
  if (flow.kind === 'idle' || flow.kind === 'minting') return null

  if (flow.kind === 'mintFailed') {
    return (
      <div className={CARD} role="alert">
        <p className="text-body break-words text-failed">{flow.error.message}</p>
        <p className="mt-2 text-body-sm text-n-400">마일리지는 빠지지 않았어요.</p>
      </div>
    )
  }

  if (flow.kind === 'signing' || flow.kind === 'submitting') {
    return (
      <div aria-live="polite" className={CARD}>
        <p className="text-body font-medium">
          마일리지 {NFT_MINT_COST.toLocaleString('ko-KR')} M 가 빠졌어요.
          {flow.kind === 'signing' ? ' 이제 지갑에서 서명해 주세요.' : ' 서명을 접수하고 있어요…'}
        </p>
        {flow.kind === 'signing' ? (
          <p className="mt-2 text-body-sm text-n-400">
            거부하셔도 다시 서명하실 수 있어요. 지갑 서명을 거부하시면 10분쯤 뒤에
            마일리지가 자동으로 돌아가요.
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div className={CARD} role="alert">
      <p className="text-body break-words text-failed">{flow.message}</p>
      <p className="mt-2 text-body-sm text-n-400">10분 뒤에 마일리지가 돌아가요.</p>
      <button
        className={`${OUTLINE_BUTTON} mt-3`}
        onClick={() => onRetrySign(flow.document)}
        type="button"
      >
        다시 서명하기
      </button>
    </div>
  )
}
