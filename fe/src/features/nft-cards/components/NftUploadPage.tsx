import { useEffect, useId, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router'

import { KBO_TEAMS, NFT_MINT_COST, type KboTeamCode } from '@app/shared'

import { ApiError } from '@/app/api/client'
import { toErrorMessage, toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, useCurrentUserId } from '@/features/auth'
import { nftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapter'
import { useMintStatus } from '@/features/nft-cards/hooks/useMintStatus'
import {
  ExternalTransferConsentText,
  PermanenceConsentText,
} from '@/features/nft-cards/legal/NftMintConsentText'
import { CONSENT_TITLES } from '@/features/nft-cards/legal/nftMintConsentCopy'
import { checkPhotoFile, formatFileSize } from '@/features/nft-cards/lib/photoFile'
import {
  GENERATION_TIMEOUT_SECONDS,
  NFT_CARD_GENDERS,
  PHOTO_MAX_BYTES,
  PHOTO_MIME_TYPES,
  type NftCardGender,
  type NftMint,
} from '@/features/nft-cards/model/types'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'
/* 입력칸 공통 테두리. `AdminEventCreate`·`ProfileFieldRow` 와 같은 값이다 — 공용으로 빼지
   않은 것은 지금 세 곳이 각자 조금씩 다른 폭 규칙을 쓰기 때문이다. */
const FIELD =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60'

const SUBMIT_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const OUTLINE_BUTTON =
  'inline-block rounded-md border border-navy px-4 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/**
 * 채워진 네이비 버튼 (S15P21A503-907).
 *
 * 🔴 **화면의 accent(라임) 면은 맨 아래 제출 버튼 하나뿐이다.** 단계 확인처럼 눈에 띄어야
 * 하지만 최종 액션은 아닌 자리에 라임을 또 쓰면 둘 다 신호가 아니게 된다. design-system §6
 * 이 *"두 번째 액션은 primary 로"* 라고 적어 둔 자리가 여기다.
 */
const PRIMARY_BUTTON =
  'inline-block rounded-md bg-navy px-4 py-3 font-medium text-n-0 outline-none hover:bg-navy-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const CHECKBOX =
  'mt-1 size-4 shrink-0 accent-navy outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/**
 * 성별 라디오 (S15P21A503-875).
 *
 * **동그라미를 감추지 않는다.** 테두리 색만으로 선택을 알리면 색을 구분하지 못하는
 * 사용자에게 아무것도 전달되지 않는다 — `EventOddsPanel` 의 선택지 라디오와 같은 판단이다.
 * 위 `CHECKBOX` 와 달리 `mt-1` 이 없는 것은 한 줄짜리 라벨과 가운데를 맞추기 때문이다.
 */
const RADIO =
  'size-4 shrink-0 accent-navy outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/** 문장 안에 섞이는 링크. 저장소의 인라인 링크 차림새 그대로다 (`LoginPage` 등). */
const INLINE_LINK =
  'font-medium text-navy-l1 underline underline-offset-4 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const FILE_INPUT =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm outline-none file:mr-3 file:rounded-md file:border-0 file:bg-n-50 file:px-3 file:py-1.5 file:font-medium file:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/** 생성이 끝나기를 기다린다. 모듈 상수여야 한다 — 훅의 effect 의존성에 들어간다. */
const POLL_WHILE = ['GENERATING'] as const

/**
 * 업로드 제출 실패.
 *
 * `teamRequired` 를 따로 두는 것은 **문구가 아니라 동선을 가르기 때문**이다. 이 실패
 * 하나만 사용자가 다른 화면에서 고칠 수 있고, 나머지는 여기서 끝난다.
 */
type SubmitFailure = ErrorView & { teamRequired: boolean }

/**
 * 응원 구단 미선택 (422). **BE 가 GPU 를 부르기 전에 막는다** — 생성 파이프라인이
 * `generate_avatar(사진, team_key)` 라 어느 구단 유니폼을 입힐지 모르면 만들 수가 없고,
 * `team_key` 의 정본인 `users.supportedTeam` 은 **선택 항목이라 비어 있을 수 있다**
 * (`docs/ai_api_contract.md` §7-2 · S15P21A503-665).
 */
const TEAM_REQUIRED_CODE = 'NFT_MINT_TEAM_REQUIRED'

/**
 * 구단을 고르지 않았을 때 하는 말.
 *
 * **제출 전 안내와 제출 후 배너가 같은 문장이어야 한다** (S15P21A503-841). 미리 막았는데도
 * 서버가 거절하는 경우(다른 탭에서 구단을 비운 경우)에 두 문장이 다르면, 사용자는 방금 본
 * 것과 다른 문제가 생겼다고 읽는다.
 */
const TEAM_REQUIRED_MESSAGE = '응원 구단을 먼저 골라 주세요.'

/*
  업로드가 거절되는 코드마다의 화면 문구.

  **문구를 여기서 정하는 이유는 말투다.** 사전(`client.ts`)은 합쇼체로 통일돼 있고 이
  화면은 요체라, 받은 문구를 그대로 띄우면 배너 한 줄만 말투가 튄다. 인출 확인 화면이
  `FAILURE_COPY.headline` 으로 같은 자리를 만들어 뒀다 (S15P21A503-526).

  🔴 **덮지 않으면 사전을 고쳐도 소용이 없다** (S15P21A503-827). BE 는 이 코드들에 자기
  문구를 **실어서** 보내고(`nft-image-upload.ts` · `nft-mints.service.ts`) `ApiError` 는
  실려 온 문구를 사전보다 먼저 쓴다. 배포본에서 말투를 정하는 것은 이 표뿐이다.

  🔴 **크기 두 줄은 `PHOTO_MAX_BYTES` 에서 숫자를 읽는다.** `checkPhotoFile` 이 고르는
  즉시 띄우는 문장과 **같은 말이어야** 한다 — 같은 제약을 두 문장으로 말하면 사용자는
  한도가 둘인 줄 안다. 그래서 상수에서 만든다.
*/
const UPLOAD_FAILURE_COPY: Record<string, string> = {
  [TEAM_REQUIRED_CODE]: TEAM_REQUIRED_MESSAGE,
  NFT_IMAGE_UNSUPPORTED_TYPE: 'PNG 또는 JPEG 파일만 올릴 수 있어요.',
  NFT_IMAGE_TOO_LARGE: `사진 크기는 ${formatFileSize(PHOTO_MAX_BYTES)} 까지예요. 더 작은 사진으로 다시 골라 주세요.`,
  // 되돌릴 방법이 없다. '다시 시도' 를 권하지 않고 이미 있는 카드로 안내한다.
  NFT_ALREADY_MINTED: '이미 카드를 발행하셨어요. 카드는 계정당 한 번만 만들 수 있어요.',
  // 잃은 것이 없는 거절이다. 진행 중인 발행이 끝나면 이 화면이 알아서 다음 단계로 보낸다.
  NFT_MINT_IN_PROGRESS: '이미 진행 중인 발행이 있어요. 잠시 뒤 다시 들어오시면 진행 상황을 볼 수 있어요.',
  /*
    아래 둘은 생성 파이프라인 쪽 거절이다 (S15P21A503-759 가 추가). 위 넷과 달리
    **사용자가 고칠 것이 없고 시간이 해결한다.**

    🔴 **"사진을 다시 골라" 라고 쓰지 않는다.** 서버가 원본을 들고 있지 않는 것은 맞지만
    (ADR-0014 정정) 브라우저는 고른 `File` 을 폼 상태에 그대로 쥐고 있다 — 실패해도
    `file` 을 비우지 않는다. 다시 고르라고 하면 안 해도 될 일을 시키는 것이다.
  */
  NFT_GENERATION_UNAVAILABLE: '지금은 카드를 만들 수 없어요. 고른 사진은 그대로 있으니 잠시 뒤 다시 올려 주세요.',
  NFT_GENERATION_BUSY: '사용량이 많아 지금은 카드를 만들 수 없어요. 잠시 뒤 다시 올려 주세요.',
  /*
    🔴 **nginx 가 끊은 요청이다** (S15P21A503-827). 서버 코드가 아니라 `client.ts` 가
    봉투 없는 413 을 보고 만든 코드다. 위 `NFT_IMAGE_TOO_LARGE` 와 **사용자가 할 일이
    같아서** 문장도 같은 뜻으로 맞춘다 — 어느 층이 끊었는지는 사용자가 알 바 아니다.
  */
  PAYLOAD_TOO_LARGE: `사진이 너무 커서 올리지 못했어요. 사진 크기는 ${formatFileSize(PHOTO_MAX_BYTES)} 까지예요.`,
}

/**
 * 성별 선택지의 화면 문구 (S15P21A503-875).
 *
 * 🔴 **전송값과 보이는 말을 섞지 않는다.** `male`·`female` 은 GPU 계약이 정한 값이라
 * 화면에 그대로 내보낼 수 없고, 반대로 한국어를 보내면 생성이 400 이 된다.
 *
 * 사용자의 신원 정보를 묻는 칸이 아니라 **카드 그림의 생김새를 정하는 값**이다. 아래
 * 설명줄이 그것을 말하지 않으면 회원 정보를 요구하는 것으로 읽힌다.
 */
const GENDER_LABELS: Record<NftCardGender, string> = {
  male: '남성',
  female: '여성',
}

/**
 * 구단 코드를 사람이 읽는 이름으로 (`'LG'` → `'LG 트윈스'`).
 *
 * **모르는 코드는 그대로 보여준다.** 서버가 목록에 없는 값을 주는 날 숨겨 버리면 원인을
 * 못 찾는다 — `MyProfilePage` 의 같은 함수와 같은 판단이다. 그 함수를 꺼내 쓰지 않고 두
 * 줄을 다시 쓰는 것은, 공용화하려면 `features/auth` 의 공개 API 를 넓혀야 하기 때문이다.
 */
function teamName(code: string): string {
  return KBO_TEAMS.find((team) => team.code === code)?.name ?? code
}

/**
 * 고르기 한 단계를 담는 카드 (S15P21A503-907).
 *
 * **번호 칩만 이 컴포넌트가 그린다.** 제목은 단계마다 태그가 달라야 해서 `children` 이
 * 가져온다 — 사진은 `<label htmlFor>`, 성별은 `<legend>`, 구단은 그냥 `<p>` 다. 제목을
 * 여기서 `<p>` 로 통일하면 파일 입력이 라벨을 잃고 라디오 묶음이 이름을 잃는다.
 *
 * ## 🔴 아직 차례가 아닌 단계도 **자리에 있다**
 *
 * 처음에는 차례가 온 단계만 렌더했는데, 카드가 없다가 튀어나오면 옆 카드가 밀리고 화면
 * 높이가 바뀐다 (사용자 지적, 2026-09-23). 셋을 늘 그려 두고 **흐리게만** 한다 — 몇
 * 단계짜리 흐름인지도 처음부터 보인다.
 *
 * ⚠️ **흐리게 하는 것으로 끝내지 않는다.** 안의 입력에 `disabled` 를 함께 내려야 탭
 * 순서에서 빠진다. 보이기만 흐린 채 포커스가 들어가면 키보드 사용자는 아무 반응 없는
 * 칸에 갇힌다.
 *
 * @param step 화면에 보이는 번호. 1부터
 * @param done 이 단계를 끝냈는가. 칩 색을 바꾼다
 * @param locked 아직 차례가 아닌가. 카드를 흐리게 한다 (입력 잠금은 호출부가 한다)
 */
function StepCard({
  step,
  done,
  locked = false,
  children,
}: {
  step: number
  done: boolean
  locked?: boolean
  children: React.ReactNode
}) {
  return (
    <div className={`${CARD} ${locked ? 'opacity-55' : ''}`}>
      {/*
        번호는 **장식이다.** 순서는 DOM 에 이미 있고, 읽어 주면 제목 앞에 숫자가 한 번 더
        들린다. 끝낸 단계를 네이비로 채우는 것도 같은 이유로 색만 쓴다 — 상태를 말로
        전해야 한다면 그건 칩이 아니라 제목이 할 일이다.
      */}
      <span
        aria-hidden="true"
        className={`flex size-7 items-center justify-center rounded-full text-body-sm font-medium ${
          done ? 'bg-navy text-n-0' : 'bg-n-50 text-n-500'
        }`}
      >
        {step}
      </span>
      <div className="mt-3">{children}</div>
    </div>
  )
}

function toSubmitFailure(cause: unknown): SubmitFailure {
  const view = toErrorView(cause, '사진을 올리지 못했어요.')
  const code = cause instanceof ApiError ? cause.code : null

  // 모르는 코드면 받은 문구를 그대로 쓴다. 표에 없다고 폴백으로 떨어뜨리면 서버가 애써
  // 실어 보낸 사유가 사라진다.
  const copy = code === null ? undefined : UPLOAD_FAILURE_COPY[code]

  return { ...view, message: copy ?? view.message, teamRequired: code === TEAM_REQUIRED_CODE }
}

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
  // 조회·폴링은 결정 화면과 공유한다 (S15P21A503-767 이 두 번째 사용처를 만들며 뺐다).
  const { state, reload, apply } = useMintStatus(userId, POLL_WHILE)

  if (state.kind === 'loading') {
    return <p className="text-body text-n-400">불러오는 중이에요…</p>
  }

  if (state.kind === 'error') {
    return (
      <section className={`${CARD} max-w-read`} role="alert">
        <p className="text-body break-words text-failed">{state.error.message}</p>
        {state.retryable ? (
          <button
            className={`${OUTLINE_BUTTON} mt-3`}
            onClick={reload}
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
    <section aria-labelledby="card-new-heading" className="space-y-6">
      {/* 제목은 폭 전체를 쓰되 **글줄은 좁게** 둔다 — 설명이 1200px 한 줄이 되면 읽히지 않는다. */}
      <div className="max-w-read">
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
        <UploadForm previousStatus={state.mint.status} onUploaded={apply} userId={userId} />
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
    // 나눌 내용이 없어 한 열이다 (S15P21A503-907). 폭까지 1200 으로 늘리면 문장이 화면을
    // 가로지른다.
    <div aria-live="polite" className={CARD + " max-w-read"}>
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
  /** 라디오 묶음의 `name`. 한 화면에 폼이 둘 생겨도 서로의 선택을 빼앗지 않는다. */
  const genderName = useId()

  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  /**
   * 카드 그림의 성별 (S15P21A503-875).
   *
   * **미리 하나를 골라 두지 않는다.** 기본값을 넣으면 "고르지 않았다" 와 "고랐다" 가
   * 구분되지 않아, 아무 생각 없이 지나간 값이 그대로 생성에 쓰인다.
   */
  const [gender, setGender] = useState<NftCardGender | null>(null)
  const [agreedPermanence, setAgreedPermanence] = useState(false)
  const [agreedTransfer, setAgreedTransfer] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<SubmitFailure | null>(null)
  /**
   * 카드에 입혀질 구단 (S15P21A503-841).
   *
   * 🔴 **`undefined` 와 `null` 을 뭉개지 않는다.** `undefined` 는 *"아직 모른다"*(조회 전 ·
   * 조회 실패)이고 `null` 은 *"고르지 않았다"* 는 확정이다. 뭉개면 조회가 끝나기 전에 폼이
   * 잠겼다 풀렸다 한다.
   */
  const [supportedTeam, setSupportedTeam] = useState<string | null | undefined>(undefined)

  /*
    구단 선택칸의 임시값 (S15P21A503-894). `supportedTeam` 과 **따로 둔다** — 저장 전까지는
    화면에서 고른 것일 뿐 서버의 값이 아니다. 저장이 성공해야 `supportedTeam` 으로 옮긴다.
  */
  const [teamDraft, setTeamDraft] = useState<KboTeamCode | ''>('')
  const [savingTeam, setSavingTeam] = useState(false)
  /** `바꾸기` 로 연 편집 모드. 미선택일 때는 이 값과 무관하게 늘 열려 있다. */
  const [editingTeam, setEditingTeam] = useState(false)
  const [teamError, setTeamError] = useState<string | null>(null)

  /**
   * 1단계를 사용자가 **확인했는가** (S15P21A503-907).
   *
   * 🔴 **`supportedTeam` 이 있다는 것만으로 참이 되지 않는다.** 가입 때 고른 사람이
   * 대부분이라 값으로 판정하면 그 사람들은 1단계를 본 적도 없이 2단계부터 시작한다 —
   * 단계감이 사람마다 달라지고, 자기 구단이 무엇인지 확인할 자리도 사라진다
   * (사용자 결정, 2026-09-23).
   *
   * ⚠️ **한 번 참이 되면 되돌리지 않는다.** 나중에 `바꾸기` 로 구단을 고쳐도 뒤 단계를
   * 닫지 않는다 — 닫으면 고른 사진이 화면에서 사라진 것처럼 보인다.
   */
  const [teamConfirmed, setTeamConfirmed] = useState(false)

  /*
    프로필을 한 번 읽는다. `GENERATING` 동안에는 이 컴포넌트가 아예 렌더되지 않으므로
    폴링 중에 딸려 도는 조회가 없다.
  */
  useEffect(() => {
    const controller = new AbortController()

    void authAdapter.getMyProfile(userId, controller.signal).then(
      (profile) => {
        if (!controller.signal.aborted) setSupportedTeam(profile.supportedTeam)
      },
      () => {
        // 모르는 채로 둔다. 끊긴 요청도 여기로 온다.
      },
    )

    return () => controller.abort()
  }, [userId])

  /** 고르지 않은 것이 **확정**일 때만 참이다. 조회 실패(`undefined`)는 여기 오지 않는다. */
  const teamMissing = supportedTeam === null

  const canSubmit =
    file !== null &&
    fileError === null &&
    gender !== null &&
    agreedPermanence &&
    agreedTransfer &&
    !teamMissing

  /** 3단계(성별)의 차례가 왔는가. 잠금과 흐리기를 같은 값으로 묶는다. */
  const genderUnlocked = teamConfirmed && file !== null

  /** 세 단계를 다 골랐는가. 동의 묶음이 나오는 조건이자 자동 스크롤의 방아쇠다. */
  const allPicked = genderUnlocked && gender !== null

  const consentRef = useRef<HTMLDivElement>(null)
  /** 한 번만 데려간다. 없으면 체크를 켰다 껐다 할 때마다 화면이 다시 내려간다. */
  const scrolledToConsent = useRef(false)

  /*
    세 단계를 마치면 동의 묶음으로 데려간다 (S15P21A503-907).

    🔴 **`focus` 를 옮기지 않고 스크롤만 한다.** 사용자가 방금 라디오를 골랐는데 초점이
    다른 데로 뛰면 키보드로 다시 고를 수가 없다. 화면을 옮기는 것과 초점을 빼앗는 것은
    다른 일이고, 여기서 필요한 것은 앞의 것뿐이다.

    ⚠️ **`prefers-reduced-motion` 을 본다.** 움직임에 민감한 사용자에게 부드러운 스크롤은
    증상을 부르는 동작이라, 그 경우 즉시 이동으로 바꾼다.
  */
  useEffect(() => {
    if (!allPicked || scrolledToConsent.current) return
    scrolledToConsent.current = true

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    consentRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
  }, [allPicked])

  /**
   * 구단을 저장한다 (S15P21A503-894).
   *
   * 🔴 **성공해야 `supportedTeam` 을 옮긴다.** 그 순간 `teamMissing` 이 거짓이 되고
   * `canSubmit` 이 풀린다 — 잠금 해제를 따로 만들 필요가 없다.
   *
   * 🔴 **사진·동의를 건드리지 않는다.** 같은 컴포넌트 안이라 그대로 남고, 그것이 링크로
   * 보내던 방식을 뒤집은 이유다.
   *
   * ⚠️ **업로드를 자동으로 이어가지 않는다** (사용자 결정 2026-09-22). 사진과 동의가 이미
   * 채워져 있어 사용자가 버튼을 한 번 더 누르면 되고, 자동 실행은 예측하기 어렵다.
   */
  async function handleSaveTeam() {
    if (savingTeam || teamDraft === '') return

    setSavingTeam(true)
    setTeamError(null)

    try {
      const profile = await authAdapter.updateMyProfile(userId, { supportedTeam: teamDraft })
      setSupportedTeam(profile.supportedTeam)
      setEditingTeam(false)
    } catch (cause) {
      setTeamError(toErrorMessage(cause, '구단을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.'))
    } finally {
      setSavingTeam(false)
    }
  }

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
    //
    // `canSubmit` 안에 이미 있는 두 조건(`file`·`gender`)을 다시 적는 것은 **타입 때문**이다.
    // 이 줄을 지나야 둘이 `File` 과 `NftCardGender` 로 좁혀져 어댑터에 넘어간다.
    if (submitting || file === null || gender === null || !canSubmit) return

    setSubmitting(true)
    setSubmitError(null)

    try {
      onUploaded(await nftMintsAdapter.uploadPhoto(userId, file, gender))
    } catch (cause) {
      setSubmitError(toSubmitFailure(cause))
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
        <p className={`${CARD} max-w-read text-body-sm break-words`} role="status">
          {/*
            🔴 **`EXPIRED` 가 되는 길이 둘이다** (S15P21A503-767 에서 늘었다) — 30분이 지나
            만료 배치가 지운 경우와, 결정 화면에서 사용자가 **직접 버린** 경우. 서버 상태로는
            구분되지 않으므로 **원인을 단정하지 않는다.** 전에는 "30분이 지나 사라졌어요" 라고
            적혀 있었는데, 방금 스스로 버린 사람에게는 틀린 말이다.
          */}
          {previousStatus === 'EXPIRED'
            ? '지난번에 만든 결과는 남아 있지 않아요. 다시 만들어 보실 수 있어요.'
            : '지난번 시도가 끝내 실패했어요. 마일리지는 그대로니 다시 시도하실 수 있어요.'}
        </p>
      )}
      {/*
        ── 비용 공지 (S15P21A503-907) ──

        **맨 위 가로 배너다.** 무엇이 얼마에 만들어지는지는 고르기 시작하기 전에 알아야
        하는 것이라 흐름 밖에 둔다 — 단계 카드 사이에 끼면 *"이것도 골라야 하나"* 로 읽힌다.

        🔴 **면이 `n-25`(sunken)다.** 단계 카드가 `n-0` + 테두리(default)라, 같은 면을 쓰면
        배너가 네 번째 카드로 보인다. 한 단 내려앉은 면이 *"읽을 것"* 과 *"할 것"* 을 가른다
        (design-system §5 — surface 와 shadow 를 짝지어 쓴다. 여기는 그림자 없음).

        숫자 규격은 응모 상세 지표 카드 그대로다 — 라벨 `body-sm/n-400`, 숫자
        `metric-md/navy/tabular-nums`, 단위는 더 작고 가벼운 `body-sm/n-500`.
        **두 값의 크기를 같게 둔다** (S15P21A503-708).
      */}
      <div className="flex flex-wrap items-center gap-x-10 gap-y-3 rounded-lg border border-n-100 bg-n-25 px-6 py-4">
        <dl className="flex flex-wrap items-baseline gap-x-10 gap-y-2">
          <div className="flex items-baseline gap-3">
            <dt className="text-body-sm text-n-400">발행 비용</dt>
            {/* 화면에 1,000 을 적지 않는다. 값이 바뀌면 @app/shared 한 곳만 바뀐다. */}
            <dd className="text-metric-md tabular-nums text-navy">
              {NFT_MINT_COST.toLocaleString('ko-KR')}
              <span className="text-body-sm font-normal text-n-500"> M</span>
            </dd>
          </div>
          <div className="flex items-baseline gap-3">
            <dt className="text-body-sm text-n-400">계정당 발행 횟수</dt>
            <dd className="text-metric-md tabular-nums text-navy">
              1<span className="text-body-sm font-normal text-n-500">회</span>
            </dd>
          </div>
        </dl>

        {/*
          🔴 `<dl>` **안이 아니라 옆이다.** `dl` 의 자식으로는 `dt`·`dd`·`div` 만 올 수 있어
          `p` 를 넣으면 문서가 깨진다. 값이 아니라 그 값이 언제 움직이는지에 대한 안내라
          의미상으로도 목록 밖이 맞다.
        */}
        <p className="min-w-0 flex-1 text-body-sm break-keep text-n-400">
          마일리지는 <strong className="text-navy">지금 차감되지 않아요.</strong> 만들어진
          이미지를 보고 발행을 누르시는 순간에 빠집니다.
        </p>
      </div>

      {/*
        ── 고르기 3단계 (S15P21A503-907) ──

        **왼쪽에서 오른쪽으로 흐른다.** 한 단계를 끝내야 다음 카드가 나오므로, 화면이 지금
        어디까지 왔는지를 카드 개수가 말한다.

        ## 🔴 여기만 `flex-wrap` 이 아니라 **격자 + 미디어 쿼리**다

        `flex-wrap` 은 셋을 `3 → 2+1 → 1` 로 접는다. 중간의 **2+1 이 보기 나쁘다** — 한 줄에
        둘, 아랫줄에 하나가 덩그러니 남는다. 사용자가 원한 것은 *"헤더가 두 줄이 되기 전까지
        셋이 같이 좁아지고, 두 줄이 되면 위에서 아래로"* 라, **중간 단계가 없어야 한다.**
        `grid-cols-3 → grid-cols-1` 은 그 all-or-nothing 을 그대로 표현한다.

        🔴 **960px 은 헤더가 두 줄이 되는 폭을 실측한 값이다.** 브라우저에서 재 보니 960 에서
        한 줄(62px), 940 에서 두 줄(98px)이었다. Tailwind 기본 단계(`lg` 1024 · `md` 768)는
        둘 다 그 자리가 아니라 임의값을 쓴다.

        ⚠️ **이 값은 헤더 내용에 딸려 있다.** 닉네임이 길거나 잔액 자릿수가 늘면 헤더가 더
        일찍 접히고, 그러면 카드가 아직 3열인 채로 헤더만 두 줄이 된다. 기준을 코드가 아니라
        **글자 수**가 정하는 구조라, 헤더가 바뀌면 이 숫자도 함께 봐야 한다.

        `items-start` 가 없는 것도 의도다 — 격자의 기본 `stretch` 가 **세 카드의 높이를
        맞춘다.** 내용 길이가 달라도 아랫변이 한 줄로 떨어진다.
      */}
      <div className="grid grid-cols-1 gap-6 min-[960px]:grid-cols-3">
        {/*
          ── 1단계 · 응원 구단 (S15P21A503-841 · -894) ──

          🔴 **`undefined` 에는 고르는 칸을 그리지 않는다.** 조회 전과 조회 실패가 그 값인데,
          빈 칸을 내면 *"구단이 없다"* 로 읽혀 사용자가 고르지 않아도 될 것을 고른다.
          제출 뒤의 422 가 그 경우를 받는다 — 구단의 정본은 여전히 서버다.

          ⚠️ **이미 구단이 있어도 확인을 받는다** (사용자 결정, 2026-09-23). 값이 있다고
          2단계를 열어 버리면 단계감이 사람마다 달라지고, *"내 구단이 이것이었나"* 를
          확인할 자리도 사라진다.
        */}
        <StepCard done={teamConfirmed} step={1}>
          <p className="text-body font-medium">구단 고르기</p>

          {supportedTeam === undefined ? (
            <p className="mt-3 text-body-sm text-n-400">구단을 불러오는 중이에요…</p>
          ) : teamMissing || editingTeam ? (
            <>
              <p className="mt-1 text-body-sm break-keep text-n-400">
                {teamMissing
                  ? `${TEAM_REQUIRED_MESSAGE} 카드는 응원 구단 유니폼으로 만들어져요.`
                  : '어느 구단 유니폼으로 만들까요?'}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor="nft-supported-team">
                  응원 구단
                </label>
                <select
                  className={FIELD}
                  disabled={savingTeam}
                  id="nft-supported-team"
                  onChange={(event) => {
                    /*
                      🔴 **`as` 로 좁히지 않는다.** 목록에서 되찾으면 값이 실제로 `KBO_TEAMS`
                      에 있다는 것이 타입과 런타임 양쪽에서 성립한다. `features/auth` 의
                      `toSupportedTeam` 이 같은 일을 하지만 그쪽은 public index 에 없어
                      깊은 import 가 된다 (코드 규칙 3).
                    */
                    const picked = event.currentTarget.value
                    setTeamDraft(KBO_TEAMS.find((team) => team.code === picked)?.code ?? '')
                    setTeamError(null)
                  }}
                  value={teamDraft}
                >
                  {/* 자리표시를 고를 수 없게 둔다. 값이 빈 문자열이라 저장 버튼도 잠긴다. */}
                  <option disabled value="">
                    구단을 골라 주세요
                  </option>
                  {KBO_TEAMS.map((team) => (
                    <option key={team.code} value={team.code}>
                      {team.name}
                    </option>
                  ))}
                </select>
                <button
                  className={OUTLINE_BUTTON}
                  disabled={teamDraft === '' || savingTeam}
                  onClick={() => void handleSaveTeam()}
                  type="button"
                >
                  {savingTeam ? '저장 중…' : '저장'}
                </button>
                {/*
                  미선택일 때는 취소가 없다. 닫을 곳이 없고, 고르지 않으면 어차피 다음
                  단계가 열리지 않아 "취소" 가 아무것도 되돌리지 않는다.
                */}
                {teamMissing ? null : (
                  <button
                    className={INLINE_LINK}
                    disabled={savingTeam}
                    onClick={() => {
                      setEditingTeam(false)
                      setTeamError(null)
                    }}
                    type="button"
                  >
                    취소
                  </button>
                )}
              </div>
              {/*
                🔴 **업로드 실패(`submitError`)와 같은 칸에 넣지 않는다.** 섞으면 프로필
                저장이 실패한 것을 사용자가 *"사진이 잘못됐나"* 로 읽는다.
              */}
              {teamError === null ? null : (
                <p className="mt-2 text-body-sm break-words text-failed">{teamError}</p>
              )}
            </>
          ) : (
            <>
              <p className="mt-3 text-body font-medium break-keep text-navy">
                {teamName(supportedTeam)}
              </p>
              <p className="mt-1 text-body-sm break-keep text-n-400">
                이 구단 유니폼으로 만들어져요.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {/*
                  🔴 **라임이 아니라 네이비(primary)다.** 이 화면의 accent 면은 맨 아래 제출
                  버튼 하나뿐이고, 둘이 되면 둘 다 신호가 아니게 된다. *"두 번째 액션은
                  primary 로"* 가 design-system §6 의 문장이다.
                */}
                {teamConfirmed ? null : (
                  <button
                    className={PRIMARY_BUTTON}
                    onClick={() => setTeamConfirmed(true)}
                    type="button"
                  >
                    이 구단으로 할게요
                  </button>
                )}
                <button
                  className={OUTLINE_BUTTON}
                  onClick={() => {
                    /*
                      지금 값을 초깃값으로 연다. 빈 칸에서 시작하면 뭘 바꾸는지 안 보인다.
                      셀렉트와 같은 방식으로 좁힌다 — 서버가 목록에 없는 코드를 주면
                      자리표시로 떨어지고, `as` 로 덮어 두면 그 값이 그대로 다시 저장된다.
                    */
                    setTeamDraft(KBO_TEAMS.find((team) => team.code === supportedTeam)?.code ?? '')
                    setTeamError(null)
                    setEditingTeam(true)
                  }}
                  type="button"
                >
                  바꾸기
                </button>
              </div>
            </>
          )}
        </StepCard>

        {/*
          ── 2단계 · 사진 ──

          ⚠️ **`teamConfirmed` 를 되돌리지 않는다.** 나중에 `바꾸기` 로 구단을 고쳐도 이
          단계는 잠기지 않는다 — 잠그면 고른 사진을 못 바꾸게 된다.
        */}
        <StepCard done={file !== null} locked={!teamConfirmed} step={2}>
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
            // 흐리게 하는 것만으로는 부족하다 — 탭 순서에서도 빠져야 한다 (StepCard 머리말).
            disabled={!teamConfirmed}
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
        </StepCard>

        {/*
          ── 3단계 · 성별 (S15P21A503-875) ──

          🔴 **응원 구단처럼 서버에서 읽어 올 수 없다.** `users` 에 성별 칼럼이 없어서, BE 가
          GPU 에 넘길 값의 출처가 이 칸뿐이다.

          ⚠️ 사진을 **못 쓰는 파일로 다시 고르면** 이 단계가 다시 잠긴다 (`file` 이 `null` 로
          돌아가므로). 고른 성별은 상태에 남아 있어, 쓸 수 있는 사진을 고르면 그대로
          되살아난다. 사진 없이 성별만 고른 상태를 만들지 않는 편이 맞다고 봤다.
        */}
        <StepCard done={gender !== null} locked={!genderUnlocked} step={3}>
          {/*
            ⚠️ `CARD` 를 `fieldset` 에 직접 걸지 않는다. 테두리가 있는 `fieldset` 은
            브라우저가 `legend` 자리에 테두리를 끊어 놓아, 둥근 카드 윗변이 파인 것처럼
            보인다. 카드는 `StepCard` 가 그리고 `fieldset` 은 묶음과 잠금만 맡는다.
          */}
          <fieldset disabled={!genderUnlocked}>
            <legend className="text-body font-medium">성별 고르기</legend>
            <p className="mt-1 text-body-sm break-words text-n-400">
              AI 가 카드 이미지를 만들 때 써요.
            </p>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
              {NFT_CARD_GENDERS.map((value) => (
                <label className="flex items-center gap-2 text-body" key={value}>
                  <input
                    checked={gender === value}
                    className={RADIO}
                    name={genderName}
                    onChange={() => setGender(value)}
                    type="radio"
                    value={value}
                  />
                  {GENDER_LABELS[value]}
                </label>
              ))}
            </div>
          </fieldset>
        </StepCard>
      </div>

      {/*
        ── 다 고른 뒤: 동의와 제출 ──

        **세 단계를 마쳐야 나온다.** 되돌릴 수 없는 구간으로 들어가는 마지막 관문이라,
        무엇이 만들어지는지 정해지기 전에 읽히면 동의의 대상이 흐려진다.

        🔴 **`fieldset` 의 `disabled={teamMissing}` 을 걷었다** (S15P21A503-907). 구단 없이는
        1단계를 넘지 못해 여기까지 오는 길이 없다 — 남겨 두면 영원히 참이 되지 않는 분기다.
        `canSubmit` 의 `!teamMissing` 은 그대로 둔다. 그쪽은 제출 직전의 마지막 방어다.
      */}
      {allPicked ? (
        <div className="space-y-6" ref={consentRef}>
          <fieldset>
            {/*
              🔴 **두 동의를 하나로 묶지 않는다.** 영속성(지울 수 없음)과 외부 전송은
              사용자가 감수하는 것이 다르다. 하나로 묶으면 둘 중 하나만 읽고 넘어갈 자리가
              생기고, 나중에 "무엇에 동의했는가" 를 되짚을 때도 갈라 보이지 않는다.
            */}
            <legend className="text-body font-medium">아래 두 가지에 동의해 주세요</legend>

            {/*
              ── 둘을 나란히 (S15P21A503-907) ──

              🔴 **한 덩어리로 1200px 까지 늘리지 않는다.** 그러면 동의 본문 한 줄이 70자를
              넘어 *"읽는 글은 720px"* 규칙을 정면으로 깬다 (design-system §4 — 한 줄이
              길어지면 눈이 다음 줄 시작점을 잃는다). **둘로 나누면 폭은 다 쓰면서 줄 길이는
              절반**이고, 위 단계 카드 줄과도 같은 리듬이 된다.

              접는 기준(960px)은 단계 카드와 같다. 화면 안에서 접히는 자리가 둘이면 폭을
              줄일 때 레이아웃이 두 번 흔들린다.

              격자의 기본 `stretch` 가 두 상자의 높이를 맞춘다 — 글 길이가 달라도 아랫변이
              한 줄로 떨어진다.
            */}
            <div className="mt-3 grid grid-cols-1 gap-3 min-[960px]:grid-cols-2">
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
            </div>
          </fieldset>

          {submitError === null ? null : (
            <div className={CARD} role="alert">
              <p className="text-body break-words text-failed">{submitError.message}</p>
              {/*
                🔴 **고칠 자리로 보낸다.** 이 실패만 사용자가 다른 화면에서 푸는 것이라,
                문구만 띄우면 "어디서 고치지" 로 끝난다. 인출 확인 화면이
                `WITHDRAW_NONCE_DUPLICATED` 에 `내 정보로` 링크를 붙인 것과 같은 모양이다
                (S15P21A503-526).

                ⚠️ **새 탭으로 열지 않는다.** 그러면 고른 사진과 동의가 살아남지만, 이
                저장소의 `target="_blank"` 는 전부 외부 링크라 내부 경로에 쓰면 관례가
                갈리고, 새 탭이 열린 것을 못 본 사용자에게는 아무 일도 안 일어난 화면이
                된다. 돌아와 다시 올리는 비용(사진 다시 고르기)은 `File` 이 내비게이션을
                넘지 못해 어차피 드는 비용이다.
              */}
              {submitError.teamRequired ? (
                <>
                  <p className="mt-2 text-body-sm break-words text-n-400">
                    내 정보에서 응원 구단을 고른 뒤 다시 올려 주세요.
                  </p>
                  <Link className={`${OUTLINE_BUTTON} mt-3`} to={ROUTE_PATHS.me}>
                    내 정보에서 구단 고르기
                  </Link>
                </>
              ) : null}
            </div>
          )}

          <button className={SUBMIT_BUTTON} disabled={!canSubmit || submitting} type="submit">
            {submitting ? '올리는 중이에요…' : '사진 올리고 이미지 만들기'}
          </button>
        </div>
      ) : null}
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
