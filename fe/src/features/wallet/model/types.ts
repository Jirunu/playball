// 브라우저 지갑(MetaMask) 연동 도메인 타입.
// 서버와 주고받는 값이 아니라 브라우저 확장과 대화하는 값이라 packages/contracts 대상이 아니다.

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
  /** 그 밖의 provider 오류. */
  UNKNOWN: 'UNKNOWN',
} as const

export type WalletErrorCode = (typeof WALLET_ERROR_CODES)[keyof typeof WALLET_ERROR_CODES]

export const WALLET_ERROR_MESSAGES: Record<WalletErrorCode, string> = {
  NOT_INSTALLED: 'MetaMask 가 설치되어 있지 않습니다. 설치 후 다시 시도해 주세요.',
  USER_REJECTED: '지갑 연결을 취소했습니다.',
  REQUEST_PENDING: '브라우저 우측 상단 MetaMask 아이콘을 눌러 대기 중인 요청을 처리해 주세요.',
  LOCKED: 'MetaMask 잠금을 해제한 뒤 다시 시도해 주세요.',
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

/**
 * 지갑 연결 상태. 화면이 그려야 하는 세 가지가 그대로 타입이 된다.
 * "미설치"와 "설치했지만 미연결"을 구분해야 설치 안내와 연결 버튼을 나눠 보여줄 수 있다.
 */
export type WalletStatus =
  { kind: 'NOT_INSTALLED' } | { kind: 'DISCONNECTED' } | { kind: 'CONNECTED'; address: string }
