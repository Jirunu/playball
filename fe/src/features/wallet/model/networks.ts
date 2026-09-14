// 지원 체인 정의. 값은 contracts/hardhat.config.ts 와 ADR-0003 에서 가져왔다.
//
// 한 번에 한 체인만 지원한다. 컨트랙트 주소가 체인마다 달라서 두 체인을 동시에 허용하려면
// 주소도 체인별로 들고 있어야 한다. 로컬은 hardhat, 배포는 Polygon Amoy — 환경이 체인을 결정한다.

/** wallet_addEthereumChain 이 요구하는 모양 그대로 둔다. */
type NativeCurrency = {
  name: string
  symbol: string
  decimals: number
}

export type ChainMeta = {
  name: string
  nativeCurrency: NativeCurrency
  /** 로컬 체인에는 익스플로러가 없다. */
  explorerUrl: string | null
}

const KNOWN_CHAINS: Record<number, ChainMeta> = {
  31337: {
    name: 'Hardhat Local',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    explorerUrl: null,
  },
  11155111: {
    name: 'Sepolia',
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
    explorerUrl: 'https://sepolia.etherscan.io',
  },
  80002: {
    name: 'Polygon Amoy',
    nativeCurrency: { name: 'POL', symbol: 'POL', decimals: 18 },
    explorerUrl: 'https://amoy.polygonscan.com',
  },
}

export type TargetChain = ChainMeta & {
  chainId: number
  /** 지갑 API 는 16진수 문자열을 요구한다. 31337 -> '0x7a69' */
  chainIdHex: string
  /** 네트워크 등록에만 쓴다. 없으면 등록을 시도하지 않고 안내로 떨어진다. */
  rpcUrl: string | null
}

function resolveTargetChain(): TargetChain {
  const raw: string | undefined = import.meta.env.VITE_CHAIN_ID
  const chainId = Number(raw)
  const meta = KNOWN_CHAINS[chainId]

  // 오타가 조용히 넘어가면 엉뚱한 체인에 서명하게 된다. 로드 시점에 막는다.
  if (meta === undefined) {
    const supported = Object.keys(KNOWN_CHAINS).join(' 또는 ')
    throw new Error(`VITE_CHAIN_ID 가 올바르지 않습니다: ${String(raw)}. ${supported} 여야 합니다.`)
  }

  const rpcUrl: string | undefined = import.meta.env.VITE_CHAIN_RPC_URL
  return {
    ...meta,
    chainId,
    chainIdHex: `0x${chainId.toString(16)}`,
    rpcUrl: rpcUrl === undefined || rpcUrl === '' ? null : rpcUrl,
  }
}

export const targetChain: TargetChain = resolveTargetChain()

export function isSupportedChain(chainId: number): boolean {
  return chainId === targetChain.chainId
}

/**
 * 임의의 chainId 를 사람이 읽는 정보로 바꾼다. 모르는 체인이면 null.
 *
 * `targetChain` 과 용도가 다르다. 그쪽은 "지금 연결해야 하는 체인" 이고 이쪽은 "기록에 남은
 * 체인" 이다 — 개발 중 두 체인을 오가면 지난 기록에 다른 chainId 가 섞이는데, 그것도
 * 읽을 수 있어야 한다.
 */
export function describeChain(chainId: number): ChainMeta | null {
  return KNOWN_CHAINS[chainId] ?? null
}
