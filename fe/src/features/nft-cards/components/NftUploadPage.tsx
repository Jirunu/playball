import { useCallback, useEffect, useId, useState } from 'react'
import { Navigate } from 'react-router'

import { NFT_MINT_COST } from '@app/shared'

import { toErrorView, isRetryableError, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { useCurrentUserId } from '@/features/auth'
import { nftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapter'
import {
  ExternalTransferConsentText,
  PermanenceConsentText,
} from '@/features/nft-cards/legal/NftMintConsentText'
import { CONSENT_TITLES } from '@/features/nft-cards/legal/nftMintConsentCopy'
import { checkPhotoFile, formatFileSize } from '@/features/nft-cards/lib/photoFile'
import {
  GENERATION_TIMEOUT_SECONDS,
  PHOTO_MAX_BYTES,
  PHOTO_MIME_TYPES,
  STATUS_POLL_INTERVAL_MS,
  type NftMint,
} from '@/features/nft-cards/model/types'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const SUBMIT_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const OUTLINE_BUTTON =
  'inline-block rounded-md border border-navy px-4 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const CHECKBOX =
  'mt-1 size-4 shrink-0 accent-navy outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const FILE_INPUT =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm outline-none file:mr-3 file:rounded-md file:border-0 file:bg-n-50 file:px-3 file:py-1.5 file:font-medium file:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView; retryable: boolean }
  | { kind: 'ready'; mint: NftMint }

/**
 * 사진 업로드 화면 — `/card/new` (S15P21A503-766).
 *
 * ## 🔴 이 화면이 파일 입력 하나가 아닌 이유
 *
 * 뒤에 오는 일이 되돌릴 수 없다. 흐름은 *업로드 → 생성 → 결정 → **민팅(영구)*** 인데,
 * ADR-0014 가 *"되돌릴 수 있는 단계를 앞에 두고, 되돌릴 수 없는 단계를 사용자의 명시적
 * 선택 뒤로 미룬다"* 로 설계를 잡았다. **그 명시적 선택의 첫 지점이 여기**라서, 동의를
 * 받지 않고 지나가면 사용자는 자기 얼굴 사진이 외부로 나가는 것도 민팅된 이미지를 지울 수
 * 없다는 것도 모른 채 흐름에 들어간다.
 *
 * ## 서버 status 가 화면을 정한다
 *
 * 프론트가 자기 판단으로 단계를 정하지 않는다. 진입할 때마다 현재 상태를 읽고 그 값으로
 * 가른다 — 새로고침·직접 진입·뒤로가기가 전부 같은 결과가 된다.
 *
 * | status | 화면 |
 * |---|---|
 * | `null` · `FAILED` · `EXPIRED` | 업로드 폼 (**다시 올릴 수 있다**) |
 * | `GENERATING` | 진행 패널 + 폴링 |
 * | `DECIDING` | `/card/decide` 로 보낸다 |
 * | `MINTING` · `MINTED` | `/card` 로 보낸다 |
 *
 * `FAILED`·`EXPIRED` 에서 다시 올릴 수 있는 것은 **BE 의 부분 유니크 인덱스가 그 둘을
 * 조건에서 뺐기 때문**이다(`nft_mints_user_active_unique`). 화면이 임의로 허용하는 것이
 * 아니다.
 */
export default function NftUploadPage() {
  const userId = useCurrentUserId()
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  // 재시도 트리거. 같은 값으로 setState 하면 effect 가 다시 돌지 않는다.
  const [reloadKey, setReloadKey] = useState(0)

  const status = state.kind === 'ready' ? state.mint.status : null

  /* ① 진입 시 한 번 (+ 재시도). */
  useEffect(() => {
    const controller = new AbortController()

    void nftMintsAdapter.getStatus(userId, controller.signal).then(
      (mint) => {
        if (!controller.signal.aborted) setState({ kind: 'ready', mint })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        setState({
          kind: 'error',
          error: toErrorView(cause, '발행 상태를 불러오지 못했어요.'),
          retryable: isRetryableError(cause),
        })
      },
    )

    return () => controller.abort()
  }, [userId, reloadKey])

  /*
    ② 생성 중일 때만 폴링한다. 의존성이 `status` 라 업로드 직후에도 **저절로** 켜진다 —
    제출 핸들러가 타이머를 따로 챙기지 않는다.

    🔴 `setInterval` 이 아니라 **끝나면 다음을 잡는 setTimeout 사슬**이다. 응답이 폴링
    간격보다 느릴 때 interval 은 요청을 겹쳐 쌓지만 사슬은 그럴 수 없다.

    상태를 덮어쓰기만 하고 오류로 떨어뜨리지 않는다. 폴링 한 번이 실패한 것과 화면을 못
    그리는 것은 다르다 — 다음 차례에 회복되는 것을 오류 화면으로 가리지 않는다.
  */
  useEffect(() => {
    if (status !== 'GENERATING') return

    const controller = new AbortController()
    let timer: number | undefined

    const poll = () => {
      timer = window.setTimeout(() => {
        void nftMintsAdapter.getStatus(userId, controller.signal).then(
          (mint) => {
            if (controller.signal.aborted) return
            setState({ kind: 'ready', mint })
            if (mint.status === 'GENERATING') poll()
          },
          () => {
            if (!controller.signal.aborted) poll()
          },
        )
      }, STATUS_POLL_INTERVAL_MS)
    }

    poll()

    return () => {
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [status, userId])

  const handleUploaded = useCallback((mint: NftMint) => {
    setState({ kind: 'ready', mint })
  }, [])

  if (state.kind === 'loading') {
    return <p className="text-body text-n-400">불러오는 중이에요…</p>
  }

  if (state.kind === 'error') {
    return (
      <section className={`${CARD} max-w-read`} role="alert">
        <p className="text-body break-words text-failed">{state.error.message}</p>
        {state.error.requestId === undefined ? null : (
          <p className="mt-1 text-body-sm text-n-400">오류 번호 {state.error.requestId}</p>
        )}
        {state.retryable ? (
          <button
            className={`${OUTLINE_BUTTON} mt-3`}
            onClick={() => setReloadKey((key) => key + 1)}
            type="button"
          >
            다시 시도
          </button>
        ) : null}
      </section>
    )
  }

  /*
    결정 대기는 결정 화면이, 발행을 마쳤거나 전송 중인 것은 조회 화면이 맡는다.
    `replace` 라 뒤로가기가 이 화면으로 되돌아오지 않는다 — 되돌아와도 같은 판정을
    다시 해 제자리로 튕길 뿐이다.

    ⚠️ 두 경로의 화면은 **아직 없다**(S15P21A503-767 · -768). 그때까지는 404 가 뜬다.
  */
  if (state.mint.status === 'DECIDING') {
    return <Navigate replace to={ROUTE_PATHS.cardDecide} />
  }
  if (state.mint.status === 'MINTING' || state.mint.status === 'MINTED') {
    return <Navigate replace to={ROUTE_PATHS.card} />
  }

  return (
    <section aria-labelledby="card-new-heading" className="max-w-read space-y-6">
      <div>
        {/* 헤더 메뉴와 같은 이름이다. 메뉴에서 누른 말과 화면 제목이 다르면 잘못 온 줄 안다. */}
        <h1 className="break-keep text-h1" id="card-new-heading">
          NFT 사진 만들기
        </h1>
        <p className="mt-2 text-body text-n-400">
          사진을 올리면 AI 가 나만의 카드 이미지를 만들어요. 마음에 들면 NFT 로 발행할 수
          있어요.
        </p>
      </div>

      {state.mint.status === 'GENERATING' ? (
        <GeneratingPanel />
      ) : (
        <UploadForm
          previousStatus={state.mint.status}
          onUploaded={handleUploaded}
          userId={userId}
        />
      )}
    </section>
  )
}

/**
 * 생성 중 패널.
 *
 * **몇 %인지 보여주지 않는다.** 서버가 주는 것은 `GENERATING` 하나뿐이고, 없는 진행률을
 * 지어내면 멈춘 막대가 고장으로 읽힌다. 대신 기다릴 만한 시간의 상한을 말한다.
 */
function GeneratingPanel() {
  return (
    <div aria-live="polite" className={CARD}>
      <p className="text-body font-medium">이미지를 만들고 있어요…</p>
      <p className="mt-2 text-body-sm text-n-400">
        보통 1분 안에 끝나고, 길어도 {Math.round(GENERATION_TIMEOUT_SECONDS / 60)}분을 넘지
        않아요. 이 화면을 닫았다가 다시 오셔도 괜찮아요.
      </p>
      <p className="mt-1 text-body-sm text-n-400">
        아직 마일리지가 빠지지 않았어요. 결과를 보고 발행할지 정하시면 돼요.
      </p>
    </div>
  )
}

type UploadFormProps = {
  userId: string
  /** 직전 발행의 결말. `FAILED`·`EXPIRED` 면 왜 다시 올리게 됐는지 알려 준다. */
  previousStatus: NftMint['status']
  onUploaded: (mint: NftMint) => void
}

function UploadForm({ userId, previousStatus, onUploaded }: UploadFormProps) {
  const fileInputId = useId()
  const fileErrorId = useId()

  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [agreedPermanence, setAgreedPermanence] = useState(false)
  const [agreedTransfer, setAgreedTransfer] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<ErrorView | null>(null)

  const canSubmit = file !== null && fileError === null && agreedPermanence && agreedTransfer

  function handleFileChange(selected: File | undefined) {
    setSubmitError(null)

    if (selected === undefined) {
      setFile(null)
      setFileError(null)
      return
    }

    // 고른 즉시 본다. 제출 버튼을 눌러야 알려 주면 동의까지 다 켠 뒤에 막히게 된다.
    const reason = checkPhotoFile(selected)
    setFile(reason === null ? selected : null)
    setFileError(reason)
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()

    // 진입 시 한 번 더 본다. React state 갱신 전에 두 번 눌리는 것을 막는다 (코드 규칙 8).
    if (submitting || file === null || !canSubmit) return

    setSubmitting(true)
    setSubmitError(null)

    try {
      onUploaded(await nftMintsAdapter.uploadPhoto(userId, file))
    } catch (cause) {
      setSubmitError(toErrorView(cause, '사진을 올리지 못했어요.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="space-y-6" onSubmit={(event) => void handleSubmit(event)}>
      {/*
        🔴 **`FAILED` 에 이르는 길이 둘이다** (S15P21A503-759 부터).

        | 어디서 | 마일리지 |
        |---|---|
        | 생성 실패 (`GENERATING → FAILED`) | **빠진 적이 없다.** 차감은 발행 관문에서 일어난다 |
        | 전송 확정 실패 (`MINTING → FAILED`) | 빠졌다가 환불됐다 (-762) |

        예전 문구는 *"마일리지는 돌려드렸고"* 였는데 앞쪽 경로에서는 **거짓말**이다 —
        돌려준 적이 없다. 상태 응답은 둘을 구분할 근거를 주지 않으므로(`status` 만 온다)
        **양쪽에 모두 참인 말**로 적는다. 결과적으로 잔액이 그대로인 것은 둘 다 같다.
      */}
      {previousStatus === null ? null : (
        <p className={`${CARD} text-body-sm break-words`} role="status">
          {previousStatus === 'EXPIRED'
            ? '지난번 결과는 30분이 지나 사라졌어요. 다시 만들어 보실 수 있어요.'
            : '지난번 시도가 끝내 실패했어요. 마일리지는 그대로니 다시 시도하실 수 있어요.'}
        </p>
      )}

      {/*
        ── 비용과 1회 제한. 누르기 전에 알아야 하는 것이라 폼 맨 위다. ──

        응모 상세(`RaffleDetailPage`)의 지표 카드와 **같은 규격**이다 — `dt` 는
        `body-sm/n-400`, 숫자는 `metric-md/navy/tabular-nums`, 단위는 그보다 작고 가벼운
        `body-sm/n-500`. 마일리지 단위를 ` M` 으로 쓰는 것도 그쪽(`응모권 1장 100 M`)과
        헤더 자산 칩을 따른다.

        **두 값의 크기를 같게 둔다** (S15P21A503-708). 한쪽만 크면 견주는 값이 아니라
        주·부로 읽힌다.
      */}
      <div className="space-y-2">
        <dl className={`${CARD} grid grid-cols-2 gap-4`}>
          <div>
            <dt className="text-body-sm text-n-400">발행 비용</dt>
            {/* 화면에 1,000 을 적지 않는다. 값이 바뀌면 @app/shared 한 곳만 바뀐다. */}
            <dd className="mt-1 text-metric-md tabular-nums text-navy">
              {NFT_MINT_COST.toLocaleString('ko-KR')}
              <span className="text-body-sm font-normal text-n-500"> M</span>
            </dd>
          </div>
          <div>
            <dt className="text-body-sm text-n-400">계정당 발행 횟수</dt>
            <dd className="mt-1 text-metric-md tabular-nums text-navy">
              1<span className="text-body-sm font-normal text-n-500">회</span>
            </dd>
          </div>
        </dl>

        {/*
          카드 밖이다. 카드는 **읽을 것**(가격표)이고 이 줄은 그 값이 언제 움직이는지에 대한
          안내다 — 응모 상세가 단가 카드와 진입점 안내를 가른 것과 같은 자리 배치다.
          가격표에 딸린 말이라 카드와 가깝게 붙인다 (`space-y-2`).
        */}
        <p className="text-body-sm text-n-400">
          마일리지는 <strong className="text-navy">지금 빠지지 않아요.</strong> 만들어진
          이미지를 보고 발행을 누르시는 순간에 빠집니다.
        </p>
      </div>

      {/* ── 사진 ── */}
      <div className={CARD}>
        <label className="text-body font-medium" htmlFor={fileInputId}>
          사진 고르기
        </label>
        <p className="mt-1 text-body-sm text-n-400">
          PNG 또는 JPEG, {formatFileSize(PHOTO_MAX_BYTES)} 까지
        </p>
        <input
          accept={PHOTO_MIME_TYPES.join(',')}
          aria-describedby={fileError === null ? undefined : fileErrorId}
          aria-invalid={fileError !== null}
          className={`${FILE_INPUT} mt-3`}
          id={fileInputId}
          onChange={(event) => handleFileChange(event.currentTarget.files?.[0])}
          type="file"
        />
        {fileError === null ? null : (
          <p className="mt-2 text-body-sm break-words text-failed" id={fileErrorId} role="alert">
            {fileError}
          </p>
        )}
        {file === null ? null : (
          <p className="mt-2 text-body-sm break-words text-n-400">
            {file.name} · {formatFileSize(file.size)}
          </p>
        )}
      </div>

      {/* ── 동의 두 가지 ── */}
      <fieldset className="space-y-3">
        {/*
          🔴 **두 동의를 하나로 묶지 않는다.** 영속성(지울 수 없음)과 외부 전송은 사용자가
          감수하는 것이 다르다. 하나로 묶으면 둘 중 하나만 읽고 넘어갈 자리가 생기고,
          나중에 "무엇에 동의했는가" 를 되짚을 때도 갈라 보이지 않는다.
        */}
        <legend className="text-body font-medium">아래 두 가지에 동의해 주세요</legend>

        <ConsentBox
          checked={agreedPermanence}
          onChange={setAgreedPermanence}
          title={CONSENT_TITLES.permanence}
        >
          <PermanenceConsentText />
        </ConsentBox>

        <ConsentBox
          checked={agreedTransfer}
          onChange={setAgreedTransfer}
          title={CONSENT_TITLES.externalTransfer}
        >
          <ExternalTransferConsentText />
        </ConsentBox>
      </fieldset>

      {submitError === null ? null : (
        <div className={CARD} role="alert">
          <p className="text-body break-words text-failed">{submitError.message}</p>
          {submitError.requestId === undefined ? null : (
            <p className="mt-1 text-body-sm text-n-400">오류 번호 {submitError.requestId}</p>
          )}
        </div>
      )}

      <button className={SUBMIT_BUTTON} disabled={!canSubmit || submitting} type="submit">
        {submitting ? '올리는 중이에요…' : '사진 올리고 이미지 만들기'}
      </button>
    </form>
  )
}

type ConsentBoxProps = {
  title: string
  checked: boolean
  onChange: (checked: boolean) => void
  children: React.ReactNode
}

/**
 * 동의 하나.
 *
 * **본문을 접지 않는다.** 가입 동의(`SignupConsentStep`)는 약관 전문이 길어 `<details>` 로
 * 접었지만, 여기 두 글은 세 문장씩이고 **읽지 않으면 되돌릴 수 없는 내용**이다. 접으면
 * 펼치지 않는 사람이 대부분이라는 것이 그쪽 주석에 이미 적혀 있다.
 */
function ConsentBox({ title, checked, onChange, children }: ConsentBoxProps) {
  const checkboxId = useId()

  return (
    <div className="rounded-md border border-n-100 p-4">
      <div className="flex items-start gap-2">
        <input
          checked={checked}
          className={CHECKBOX}
          id={checkboxId}
          onChange={(event) => onChange(event.currentTarget.checked)}
          type="checkbox"
        />
        <label className="text-body font-medium break-words" htmlFor={checkboxId}>
          {title} <span className="text-body-sm text-n-400">(필수)</span>
        </label>
      </div>
      <div className="mt-3 rounded-md bg-n-50 p-4 text-n-500">{children}</div>
    </div>
  )
}
