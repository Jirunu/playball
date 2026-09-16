// 브라우저 지갑(MetaMask) 연동 도메인 타입.
// 서버와 주고받는 값이 아니라 브라우저 확장과 대화하는 값이라 @app/shared 대상이 아니다.

export const WALLET_ERROR_CODES = {
  /** window.ethereum 이 없다. 설치 안내를 보여준다. */
  NOT_INSTALLED: 'NOT_INSTALLED',
  /** 사용자가 연결 창에서 거부했다. 오류가 아니라 선택이므로 조용히 원래 화면으로 돌아간다. */
  USER_REJECTED: 'USER_REJECTED',
  /**
   * 앞선 연결 요청이 아직 열려 있다.
   * 팝업 창을 닫아도 요청은 확장 안에 남아 있어서, 새로고침으로는 안 풀린다.
   * 확장 아이콘을 눌러야 대기 중인 요청 화면이 나온다.
   */
  REQUEST_PENDING: 'REQUEST_PENDING',
  /** 지갑이 잠겨 있어 계정을 내주지 않는다. */
  LOCKED: 'LOCKED',
  /** 지원하지 않는 체인에 연결되어 있다. 전환을 요청해야 한다. */
  WRONG_NETWORK: 'WRONG_NETWORK',
  /**
   * 네트워크 전환·등록 창에서 거부했다.
   * provider 는 연결 거부와 똑같이 4001 을 주지만 안내 문구가 달라야 해서 코드를 나눈다.
   */
  SWITCH_REJECTED: 'SWITCH_REJECTED',
  /** 지갑에 그 네트워크가 없고, 등록에 쓸 RPC 주소도 설정되어 있지 않다. */
  NETWORK_NOT_ADDED: 'NETWORK_NOT_ADDED',
  /**
   * 서명 창에서 거부했다.
   * provider 는 연결 거부·전환 거부와 똑같이 4001 을 주지만 안내 문구가 달라야 한다 --
   * 이미 연결한 사람에게 "지갑 연결을 취소했습니다" 가 나가면 틀린 안내다.
   */
  SIGNATURE_REJECTED: 'SIGNATURE_REJECTED',
  /**
   * 서명한 계정이 연결된 주소와 다르다.
   * 서명 창은 그 시점의 활성 계정으로 서명하는데, MetaMask 계정 전환은 클릭 두 번이라
   * 사용자가 무심코 바꿀 수 있다. 서버가 어떻게 판단하든 이 서명은 통과할 수 없다.
   */
  SIGNATURE_ADDRESS_MISMATCH: 'SIGNATURE_ADDRESS_MISMATCH',
  /** 서명값에서 주소를 복구하지 못했다. 값이 깨졌거나 형식이 아니다. */
  SIGNATURE_MALFORMED: 'SIGNATURE_MALFORMED',
  /** 그 밖의 provider 오류. */
  UNKNOWN: 'UNKNOWN',
} as const

export type WalletErrorCode = (typeof WALLET_ERROR_CODES)[keyof typeof WALLET_ERROR_CODES]

export const WALLET_ERROR_MESSAGES: Record<WalletErrorCode, string> = {
  NOT_INSTALLED: 'MetaMask 가 설치되어 있지 않습니다. 설치 후 다시 시도해 주세요.',
  USER_REJECTED: '지갑 연결을 취소했습니다.',
  // "우측 상단" 이라고 쓰지 않는다 (S15P21A503-672). MetaMask 를 고정(pin)해 두지 않은
  // 사용자에게는 퍼즐 모양 확장 아이콘 뒤에 숨어 있어, 그 자리에 아무것도 없다.
  // 줄바꿈은 **표시 힌트**다. `whitespace-pre-line` 으로 그리는 곳에서만 두 줄이 되고,
  // 그냥 그리는 곳에서는 공백 하나로 접힌다 — 어디서 쓰든 문장이 깨지지 않는다.
  REQUEST_PENDING:
    '지갑이 안 보인다면 브라우저 확장 아이콘(퍼즐 모양)에서\nMetaMask 를 열어 대기 중인 요청을 처리해 주세요.',
  LOCKED: 'MetaMask 잠금을 해제한 뒤 다시 시도해 주세요.',
  WRONG_NETWORK: '지원하지 않는 네트워크에 연결되어 있습니다. 네트워크를 전환해 주세요.',
  SWITCH_REJECTED: '네트워크 전환을 취소했습니다.',
  NETWORK_NOT_ADDED: 'MetaMask 에 네트워크를 직접 추가한 뒤 다시 시도해 주세요.',
  SIGNATURE_REJECTED: '서명을 취소했습니다.',
  SIGNATURE_ADDRESS_MISMATCH:
    '연결된 지갑과 다른 계정으로 서명했습니다. MetaMask 에서 계정을 확인한 뒤 다시 시도해 주세요.',
  SIGNATURE_MALFORMED: '서명을 읽지 못했습니다. 다시 시도해 주세요.',
  UNKNOWN: '지갑에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.',
}

export class WalletError extends Error {
  readonly code: WalletErrorCode

  constructor(code: WalletErrorCode, message?: string) {
    super(message ?? WALLET_ERROR_MESSAGES[code])
    this.name = 'WalletError'
    this.code = code
  }
}

/** EIP-712 타입 정의 한 줄. */
export type TypedDataField = { name: string; type: string }

/**
 * 지갑에 넘길 EIP-712 서명 문서.
 *
 * **도메인을 모르는 최소 모양이다.** `features/bets` 의 `BetSigningDocument` 를 여기서
 * import 하지 않는다 — wallet 은 베팅을 모르는 아래층이고, 수령·인출 서명(`@app/shared` 에
 * 타입이 이미 있다)도 같은 함수를 쓸 것이다.
 *
 * `message` 를 `Record<string, unknown>` 이 아니라 `object` 로 둔다. `@app/shared` 의
 * `BetSignaturePayload` 가 **interface** 라 인덱스 시그니처가 없어 `Record` 에 대입되지
 * 않는다.
 */
export type TypedDataDocument<TMessage extends object = object> = {
  primaryType: string
  domain: { name: string; version: string; chainId: number; verifyingContract: string }
  /** `EIP712Domain` 항목을 포함한다. 지갑이 요구한다. */
  types: Record<string, TypedDataField[]>
  message: TMessage
}

/**
 * 지갑 연결 상태. 화면이 그려야 하는 세 가지가 그대로 타입이 된다.
 * "미설치"와 "설치했지만 미연결"을 구분해야 설치 안내와 연결 버튼을 나눠 보여줄 수 있다.
 */
export type WalletStatus =
  { kind: 'NOT_INSTALLED' } | { kind: 'DISCONNECTED' } | { kind: 'CONNECTED'; address: string }
