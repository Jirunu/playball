import { useRef, useState } from 'react'

import { ApiError } from '@/app/api/client'
import { toErrorView } from '@/app/api/errorView'
import { useWalletBinding } from '@/features/auth/hooks/useWalletBinding'
import type { WalletBindingView } from '@/features/auth/hooks/useWalletBinding'
import { betsAdapter } from '@/features/bets/adapters/betsAdapter'
import { checkBetAmount, resolveBetGate } from '@/features/bets/lib/betAmount'
import { isPlacedBet } from '@/features/bets/lib/findMyBet'
import type { BetAmountCheck, BetGate } from '@/features/bets/lib/betAmount'
import { toSubmitRequest } from '@/features/bets/lib/toSubmitRequest'
import type { BetIntentRequest, BetReceipt, BetStatus } from '@/features/bets/model/types'
// 타입만 가져온다. 값으로 가져오면 betting-events 쪽 화면이 이 훅을 쓸 때 모듈 고리가 생긴다.
import type { BettingEventDetail } from '@/features/betting-events/model/types'
import {
  recoverTypedDataSigner,
  signTypedData,
  WALLET_ERROR_CODES,
  WALLET_ERROR_MESSAGES,
  WalletError,
} from '@/features/wallet'

/**
 * 제출 진행 단계.
 *
 * `isSubmitting` 불리언 하나로 두지 않는다. **세 단계의 안내가 다르다** — "지갑에서 서명해
 * 주세요" 를 발급 중에 띄우면 사용자가 없는 창을 찾는다.
 */
export type SubmitState =
  | { kind: 'idle' }
  /** 서명 문서 발급 중. 서버에 저장되는 것이 없다. */
  | { kind: 'issuing' }
  /** 지갑 창이 열려 있다. 여기서 거절해도 아무 일도 일어나지 않는다. */
  | { kind: 'signing' }
  /** 접수 중. **이 단계에서 금액이 묶인다** — 차감이 아니라 예약이다(S15P21A503-355). */
  | { kind: 'placing' }
  | { kind: 'placed'; receipt: BetReceipt }
  /** `canRetry` 는 같은 화면에서 다시 눌러 볼 여지가 있는지다. */
  | { kind: 'failed'; message: string; canRetry: boolean }

/** 다시 눌러도 결과가 같은 오류. 버튼을 열어 두면 사용자가 헛되게 반복한다. */
const TERMINAL_CODES = ['BET_ALREADY_PLACED', 'BET_EVENT_CLOSED', 'NOT_FOUND']

export const STEP_LABELS: Record<'issuing' | 'signing' | 'placing', string> = {
  issuing: '서명할 내용을 준비하는 중…',
  signing: '지갑에서 서명해 주세요…',
  placing: '접수하는 중…',
}

type UseBetSubmissionInput = {
  event: BettingEventDetail
  boundAddress: string
  pointBalance: string
  /**
   * 마감 판정 시각. 주지 않으면 훅이 처음 그려진 시각을 쓴다.
   *
   * 상세 화면처럼 **이미 "이 시각 기준" 을 표시하고 있는 화면**은 그 값을 넘긴다. 그러지
   * 않으면 화면이 말하는 기준 시각과 마감 판정 기준이 서로 다른 값이 된다.
   */
  now?: number
  /**
   * 들어올 때 미리 골라 둘 선택지 번호 (S15P21A503-528).
   *
   * 목록 카드에서 선택지 칸을 눌러 들어오면 그쪽이 이미 골라진 상태여야 한다 — 목록에서
   * 고르고 상세에서 또 고르게 하면 같은 선택을 두 번 하는 셈이다.
   *
   * ⚠️ **주소창에서 오는 값이다.** 이벤트에 없는 번호면 무시한다 — 없는 선택지가 골라진
   * 것처럼 보이면 제출 버튼이 열린 채로 접수가 실패한다. 판정은 호출부가 한다(그쪽이
   * 이벤트의 선택지 목록을 안다).
   */
  initialOptionIndex?: number | null
  /**
   * 이 경기에 내가 이미 건 베팅의 상태 (S15P21A503-647). 화면이 진입할 때 조회해 넘긴다
   * (`findMyBet`).
   *
   * 🔴 **`null` 은 "베팅한 적 없다" 가 아니라 "못 찾았다" 다.** 조회 실패·401·101번째보다
   * 오래된 베팅이 전부 여기로 떨어지며, 그때는 **막지 않는다** — 막으면 한 번도 베팅한 적
   * 없는 사용자가 베팅을 못 한다. 놓친 경우는 접수 후 409 와 그때의 입력칸 잠금이 받는다.
   */
  existingBetStatus?: BetStatus | null
}

export type BetSubmission = {
  selected: number | null
  setSelected: (optionIndex: number) => void
  selectedOption: BettingEventDetail['options'][number] | undefined
  input: string
  setInput: (value: string) => void
  setDirty: () => void
  /** 접수 응답으로 갈아탄 잔액. 진입 시점 값에 머물지 않는다. */
  balance: string
  check: BetAmountCheck
  /**
   * 보여줄 검증 사유. 아직 손대지 않은 입력과 **입력칸이 잠긴 상태**에서는 null 이다
   * (S15P21A503-710).
   */
  reason: string | null
  gate: BetGate
  binding: WalletBindingView['binding']
  isMismatched: boolean
  walletReady: boolean
  submit: SubmitState
  isBusy: boolean
  /**
   * 제출 전 재확인에 쓸 값. 선택지와 금액이 **둘 다** 갖춰졌을 때만 채워진다.
   *
   * `isReady` 불리언으로 두지 않는다 — 불리언은 호출부에서 `selectedOption` 과 `check` 를
   * 다시 좁혀 주지 못해서, 화면이 `!` 나 단언으로 우회하게 된다.
   */
  confirmation: { option: BettingEventDetail['options'][number]; amount: string } | null
  /** 진행 중 단계의 안내 문구. 진행 중이 아니면 null 이다. */
  busyLabel: string | null
  /**
   * 이미 참여해 되돌릴 수 없는 경기인가. 화면은 이 값으로 **안내 문구**를 낸다.
   *
   * `canEditAmount` 와 따로 주는 이유는 잠긴 이유가 셋이기 때문이다(이미 참여·진행 중·
   * 터미널 실패). 나머지 둘은 각자 자기 문구를 이미 갖고 있다.
   */
  alreadyPlaced: boolean
  /**
   * 금액 입력칸을 열어 둘 수 있는가.
   *
   * 화면이 자기 판단으로 다시 적지 않는다 — 잠그는 조건이 넷이라(이미 참여·진행 중·터미널
   * 실패·접수 완료) 화면에 흩어 두면 하나만 고쳐지는 날이 온다.
   */
  canEditAmount: boolean
  canPress: boolean
  handleSubmit: (formEvent: React.FormEvent) => Promise<void>
}

/**
 * 베팅 한 건을 접수하기까지의 상태와 절차.
 *
 * **화면을 그리지 않는다.** 선택지를 어떻게 고르게 할지는 화면마다 다르다 — 베팅 페이지는
 * 자체 라디오 목록을, 이벤트 상세는 배당 패널을 쓴다. 반면 **발급 → 서명 → 접수와 그
 * 안전장치는 두 화면에서 한 글자도 달라선 안 되므로** 그쪽만 여기에 둔다.
 *
 * 🔴 돈이 움직이는 절차다. 아래 세 가지는 과거에 실제로 사고가 났던 자리이고, 옮기면서
 * 하나도 바꾸지 않았다.
 *   - `inFlight` ref 래치 — state 로는 같은 tick 의 두 번째 클릭을 못 막는다
 *   - 서명 후 서명자 재확인 — 서명 창이 열린 사이 계정이 바뀌면 접수를 보내지 않는다
 *   - `TERMINAL_CODES` 분류 — 다시 눌러도 결과가 같은 실패에서는 버튼을 잠근다
 */
export function useBetSubmission({
  event,
  boundAddress,
  pointBalance,
  now,
  initialOptionIndex = null,
  existingBetStatus = null,
}: UseBetSubmissionInput): BetSubmission {
  const [selected, setSelected] = useState<number | null>(initialOptionIndex)
  const [input, setInput] = useState('')
  // 검증 사유를 처음부터 띄우지 않는다. 들어서자마자 빨간 문구가 떠 있으면 사용자가
  // 뭔가 잘못한 것처럼 보인다.
  const [isDirty, setIsDirty] = useState(false)
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' })
  /*
    잔액은 진입 시점 값에 머물지 않는다. 접수 응답이 **예약이 빠진 가용 베팅액**을 주므로
    그것으로 갈아탄다 — 예약과 접수가 한 트랜잭션이라 이미 확정된 값이다
    (`be/src/modules/bets/bets.service.ts:481` 의 `availableForBet`).

    정본은 여전히 `GET /api/v1/users/{userId}` 다(이 베팅이 거절되면 예약이 풀려 다시
    늘어난다). 화면을 떠났다 돌아오면 다시 읽으므로 여기서는 갱신만 한다.
  */
  const [balance, setBalance] = useState(pointBalance)
  /*
    연속 클릭 래치. **state 로는 막을 수 없다** — 같은 tick 에 들어온 두 번째 클릭은 아직
    갱신되지 않은 렌더의 값을 보고 통과한다(실제로 세 번 눌러 서명 요청이 세 번 나갔다).
    ref 는 즉시 쓰이므로 그 틈이 없다.
  */
  const inFlight = useRef(false)

  // 지갑 카드와 같은 훅을 쓴다. 인스턴스는 둘이지만 같은 accountsChanged 에서 파생되므로
  // 두 표시가 갈라지지 않는다.
  const { binding } = useWalletBinding(boundAddress)

  // 마감은 화면을 여는 순간에 한 번 판정한다. 초 단위로 다시 그리지 않는다 —
  // 카운트다운은 요청받지 않았고, 마감 직전 값은 서버와 컨트랙트가 다시 본다.
  //
  // 렌더 중에 Date.now() 를 부르지 않는다. 매 렌더마다 값이 달라지면 입력 중에 판정이
  // 뒤집혀 폼이 사라질 수 있고, 린터(react/purity)도 그것을 잡는다.
  const [openedAt] = useState(() => Date.now())
  const gate = resolveBetGate(event, now ?? openedAt)
  const check = checkBetAmount(input, {
    minBet: event.minBet,
    maxBet: event.maxBet,
    pointBalance: balance,
  })

  /*
    다른 지갑이 물려 있으면 진행시키지 않는다. 서명은 그 시점의 활성 계정으로 만들어지고,
    바인딩 지갑과 다른 서명은 서버가 400(SIGNATURE_INVALID)으로 막는다 — 지갑 창까지 갔다가
    거절당하는 것보다 여기서 막는 편이 낫다 (충전 화면과 같은 판단, S15P21A503-289).

    연결이 아예 없는 상태(DISCONNECTED)는 막지 않는다 — 지갑을 안 연 사람과 남의 지갑을 연
    사람은 다르고, 서명 요청 시점에 연결이 필요해진다.
  */
  const isMismatched = binding?.kind === 'MISMATCHED'

  const selectedOption = event.options.find((option) => option.optionIndex === selected)

  /*
    서명이 실제로 필요한 단계라 지갑 상태를 좁게 본다. -332 는 MISMATCHED 만 막았지만,
    미설치·미연결 상태에서는 서명 요청 자체가 실패한다 — 누르기 전에 막고 옆 카드로 보낸다.
    binding 이 null 인 동안(조회 중)도 잠근다. "연결 안 됨" 을 먼저 보여줬다가 바뀌면
    사용자가 없는 문제를 걱정한다.
  */
  const walletReady = binding?.kind === 'MATCHED'
  const isBusy = submit.kind === 'issuing' || submit.kind === 'signing' || submit.kind === 'placing'
  const isReady = selectedOption !== undefined && check.kind === 'VALID' && !isMismatched
  /*
    다시 눌러도 결과가 같은 실패(마감·중복 참가)에서는 버튼을 잠근다. 열어 두면 사용자가
    같은 오류를 반복해서 받는다 — 값을 고치면 clearRetryableFailure 가 아니라 화면을
    떠나야 풀리는 종류다.
  */
  const isTerminalFailure = submit.kind === 'failed' && !submit.canRetry
  /*
    이미 참여해 되돌릴 수 없는 경기 (S15P21A503-647). REJECTED 를 빼는 규칙은 `isPlacedBet`
    에 있다 — 상세 화면이 내가 건 카드를 칠할 때도 같은 함수를 쓴다 (S15P21A503-909).
  */
  const alreadyPlaced = existingBetStatus !== null && isPlacedBet(existingBetStatus)
  /*
    금액 입력칸을 열어 둘 조건. 버튼만 잠그던 것을 입력칸까지 넓힌다 — 눌러도 소용없는
    상태에서 숫자를 계속 칠 수 있으면, 사용자는 값이 문제인 줄 알고 고치기를 반복한다.

    진행 중(isBusy)도 잠근다. 서명 창이 열린 사이 금액을 고쳐 봐야 접수되는 것은 서명한
    금액이다.
  */
  const canEditAmount = !alreadyPlaced && !isBusy && !isTerminalFailure && submit.kind !== 'placed'
  /*
    보여줄 검증 사유. **입력칸을 고칠 수 없으면 내지 않는다** (S15P21A503-710).

    🔴 접수가 성공하면 잔액이 예약분만큼 줄어드는데(`setBalance(receipt.pointBalance)`) 입력칸에는
    방금 건 금액이 그대로 남아, 같은 값을 줄어든 잔액과 다시 비교하게 된다. 그래서 **접수됨 카드
    바로 위에 "충전 후 다시 시도해 주세요" 가 떴다** — 보유액 절반을 넘게 걸면 항상 그랬다.
    검증 문구는 `role="alert"` 라 스크린리더가 접수됨 카드(`role="status"`)보다 먼저 읽었다.

    `submit.kind !== 'placed'` 로 좁히지 않는다. 같은 문제가 터미널 실패(마감·중복 참가)에도
    있고, 나중에 잠금 사유가 하나 더 생기면 또 빠뜨린다. 잠긴 칸에 값을 고치라고 하지 않는다는
    규칙 하나로 둔다 — 잠긴 이유는 각 상태가 자기 문구로 이미 말하고 있다.
  */
  const reason = check.kind === 'INVALID' && isDirty && canEditAmount ? check.reason : null
  const canPress =
    isReady &&
    walletReady &&
    !isBusy &&
    submit.kind !== 'placed' &&
    !isTerminalFailure &&
    !alreadyPlaced

  /** 값을 고치면 지난 실패 문구를 지운다. 남겨 두면 방금 고친 값이 틀린 것처럼 보인다. */
  const clearRetryableFailure = () => {
    if (submit.kind === 'failed' && submit.canRetry) setSubmit({ kind: 'idle' })
  }

  const handleSubmit = async (formEvent: React.FormEvent) => {
    formEvent.preventDefault()
    setIsDirty(true)

    /*
      진입 시 상태를 한 번 더 확인한다(코드 규칙 8). 버튼 disabled 만으로는 부족하다 —
      React state 갱신 전에 두 번째 클릭이 들어오면 발급·접수가 두 번 나가고, 두 번째는
      논스가 달라 **두 건이 접수된다.** 돈이 두 번 빠지는 종류의 사고다.
    */
    if (inFlight.current || isBusy || submit.kind === 'placed') return
    if (selectedOption === undefined || check.kind !== 'VALID' || !walletReady) return
    inFlight.current = true

    const request: BetIntentRequest = {
      eventId: event.id,
      optionIndex: selectedOption.optionIndex,
      amount: check.amount,
    }

    setSubmit({ kind: 'issuing' })
    try {
      // ① 서명할 문서를 받는다. 아무것도 저장되지 않는다.
      const document = await betsAdapter.createIntent(request)

      // ② 지갑 서명. MATCHED 라 연결 주소가 바인딩 주소와 같다(MATCHED 는 주소를 담지 않는다).
      setSubmit({ kind: 'signing' })
      const signature = await signTypedData(boundAddress, document)

      /*
        서명자가 바인딩 지갑과 다르면 서버가 400 SIGNATURE_INVALID 로 막는다. 접수까지 갔다가
        거절당하는 것보다 여기서 끝내는 편이 낫다 — 예약이 잡히지 않는 경로로 남긴다.

        ⚠️ 전에는 *"서명 창이 열린 사이 계정을 바꾸면 그 계정으로 서명된다"* 고 적어 두었는데
        **틀린 전제였다** (S15P21A503-391 에서 실제 MetaMask 로 확인). 계정을 바꿔도
        `eth_signTypedData_v4` 는 `params[0]` 의 주소로 서명한다. 검사를 남기는 이유는
        `recoverTypedDataSigner` 주석에 있다 — 지갑이 MetaMask 하나가 아니다.
      */
      if (recoverTypedDataSigner(document, signature) !== boundAddress.toLowerCase()) {
        setSubmit({
          kind: 'failed',
          message: WALLET_ERROR_MESSAGES.SIGNATURE_ADDRESS_MISMATCH,
          canRetry: true,
        })
        return
      }

      // ③ 접수. 이 호출이 성공하면 금액이 묶인다 — 차감이 아니라 **예약**이고, 거절되면
      //    백엔드가 그 예약을 푼다 (S15P21A503-355).
      setSubmit({ kind: 'placing' })
      const receipt = await betsAdapter.placeBet(toSubmitRequest(request, document, signature))
      setSubmit({ kind: 'placed', receipt })
      // 응답의 잔액이 곧 예약이 빠진 가용 베팅액이다. 다시 조회하지 않는다.
      setBalance(receipt.pointBalance)
    } catch (cause) {
      // 서명 취소는 오류가 아니라 선택이다. 빨간 문구 없이 원래 자리로 되돌린다.
      if (cause instanceof WalletError && cause.code === WALLET_ERROR_CODES.SIGNATURE_REJECTED) {
        setSubmit({ kind: 'idle' })
        return
      }

      const view = toErrorView(cause, '베팅을 접수하지 못했어요.')
      const code = cause instanceof ApiError ? cause.code : undefined

      setSubmit({
        kind: 'failed',
        message: view.message,
        /*
          BET_NONCE_DUPLICATED 는 **발급부터 다시** 받아야 하는 경우이고, 버튼을 다시 누르면
          그렇게 된다(흐름이 ①부터 시작한다). 마감·중복 참가는 다시 눌러도 결과가 같아
          버튼을 잠근다.
        */
        canRetry: code === undefined ? true : !TERMINAL_CODES.includes(code),
      })
    } finally {
      // 성공했어도 푼다. 그 뒤는 submit.kind === 'placed' 가 막는다.
      inFlight.current = false
    }
  }

  return {
    selected,
    // 선택을 바꾸는 것도 "값을 고친 것" 이다. 지난 실패 문구를 함께 지운다.
    setSelected: (optionIndex: number) => {
      /*
        금액 칸이 잠긴 동안은 선택도 바꾸지 않는다 (S15P21A503-911). 화면이 `onSelect` 를 빼는
        것에만 기대지 않는다 — 접수를 마친 뒤 선택이 바뀌면 확인 패널이 건 적 없는 팀을 말한다.
      */
      if (!canEditAmount) return
      setSelected(optionIndex)
      clearRetryableFailure()
    },
    selectedOption,
    input,
    setInput: (value: string) => {
      setInput(value)
      setIsDirty(true)
      clearRetryableFailure()
    },
    setDirty: () => {
      setIsDirty(true)
    },
    balance,
    check,
    reason,
    gate,
    binding,
    isMismatched,
    walletReady,
    submit,
    isBusy,
    confirmation:
      selectedOption !== undefined && check.kind === 'VALID' && !isMismatched
        ? { option: selectedOption, amount: check.amount }
        : null,
    busyLabel:
      submit.kind === 'issuing' || submit.kind === 'signing' || submit.kind === 'placing'
        ? STEP_LABELS[submit.kind]
        : null,
    alreadyPlaced,
    canEditAmount,
    canPress,
    handleSubmit,
  }
}
