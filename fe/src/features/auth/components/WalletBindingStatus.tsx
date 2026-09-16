import WalletAddressReveal from '@/features/auth/components/WalletAddressReveal'
import { useWalletBinding } from '@/features/auth/hooks/useWalletBinding'
import { toChecksumAddress } from '@/features/wallet'

type WalletBindingStatusProps = {
  /** 서버에 등록된 지갑 주소 (소문자). */
  boundAddress: string
}

/**
 * 등록 지갑과 연결 지갑의 대조 결과를 글로 말한다.
 *
 * **MetaMask 를 여는 버튼은 여기 없다.** 그 버튼은 문제가 없을 때도 있어야 해서 카드 바닥에
 * 고정된 자리를 갖는다 — `ConnectedWalletCard` 가 그린다.
 *
 * 🔴 **자리 규칙은 옆 카드와 공유한다** (S15P21A503-394). 주소 펼치기는 제목 바로 아래
 * (`WalletAddressReveal` 자신의 `mt-2`)이고 **상태 문구는 본문 층(`mt-5`)** 이다. 포인트
 * 카드의 제목 → 주소 → 잔액 목록과 같은 리듬이라 두 카드가 같은 층으로 읽힌다.
 */
export default function WalletBindingStatus({ boundAddress }: WalletBindingStatusProps) {
  // 상태 조회·구독·연결은 useWalletBinding 이 한다. 같은 판정을 충전 화면도 쓰기 때문이다.
  const { binding, error } = useWalletBinding(boundAddress)

  if (error !== null) {
    return (
      <div className="mt-5" role="alert">
        <p className="text-body-sm break-words text-failed">{error.message}</p>
        {error.requestId === undefined ? null : (
          <p className="mt-1 text-body-sm break-all text-failed">오류 번호: {error.requestId}</p>
        )}
      </div>
    )
  }

  // 조회 중에는 아무것도 그리지 않는다. "연결 안 됨" 을 먼저 보여줬다가 바뀌면
  // 사용자가 없는 문제를 걱정하게 된다.
  if (binding === null) return null

  if (binding.kind === 'MATCHED') {
    return (
      <>
        {/*
          맞을 때는 주소만 둔다 (S15P21A503-394). "가입시 등록한 지갑이 연결되어 있습니다" 를
          함께 적었더니 바로 아래 별표의 "가입시 등록한 지갑은 바꿀 수 없습니다" 와 같은 말을
          두 번 하는 카드가 됐다. 불일치는 카드 면이 빨개지고 문장이 붙으므로, 아무 경고가
          없는 것이 곧 일치라는 신호다.

          주소는 **접어 둔다** — 문제가 없는 상태에서 42자리 hex 가 카드를 다 차지할 이유가
          없다. 그래도 빼지는 않는다: 이 카드가 하는 일이 "지금 무슨 지갑이 물려 있나" 를
          확인시키는 것이라, 확인해야 할 값이 없으면 카드가 할 말이 없어진다.

          MATCHED 는 연결 주소를 따로 싣지 않는다 — 등록 주소와 같다는 것이 이 상태의
          정의라서다. 그래서 boundAddress 를 그대로 쓴다.
        */}
        <WalletAddressReveal address={boundAddress} label="지갑 주소 보기" />
      </>
    )
  }

  if (binding.kind === 'MISMATCHED') {
    return (
      // 나머지 상태는 "아직 안 했다" 지만 이건 **잘못된 지갑으로 무언가를 할 수 있는**
      // 상태다. 지금 화면은 읽기 전용이라 피해가 없지만 베팅에서 드러난다.
      <div className="mt-5" role="alert">
        <p className="font-medium break-words text-failed">
          등록한 지갑과 다른 지갑이 연결되어 있습니다.
        </p>

        {/*
          두 주소를 나란히 놓는다. 전에는 연결된 주소만 빨간 글씨로 있어서, 사용자가 "그래서
          내 지갑은 뭔데" 를 알려면 옆 카드까지 눈을 옮겨야 했다. 흰 면에 올리는 것도 같은
          이유다 — 40자리 hex 를 연분홍 위 빨간 글씨로 읽게 하면 대조가 안 된다.
        */}
        <dl className="mt-3 rounded-md border border-failed bg-n-0 p-3 text-body-sm">
          <dt className="text-n-400">가입시 등록한 지갑</dt>
          <dd className="mt-1 font-mono break-all">{toChecksumAddress(boundAddress)}</dd>
          <dt className="mt-3 text-n-400">지금 연결된 지갑</dt>
          <dd className="mt-1 font-mono break-all text-failed">
            {toChecksumAddress(binding.connectedAddress)}
          </dd>
        </dl>

        {/*
          별표를 글자와 같은 흐름에 두면 두 번째 줄이 별표 아래로 파고든다. 두 칸으로 나눠
          붙임표처럼 걸어 둔다 — 줄이 넘어가도 본문끼리 왼쪽이 맞는다.
        */}
        <p className="mt-2 flex gap-1 text-body-sm text-n-400">
          <span aria-hidden="true">*</span>
          <span className="break-words">MetaMask 에서 가입시 등록한 지갑으로 재연결해 주세요.</span>
        </p>
      </div>
    )
  }

  if (binding.kind === 'DISCONNECTED') {
    return (
      <div className="mt-5">
        {/* 두 문장을 각자 한 줄로 끊는다. 흘려 두면 폭에 따라 첫 문장 끝이 둘째 줄로 넘어간다. */}
        <p className="text-body-sm break-words text-n-400">
          <span className="block">이 브라우저에 연결되어 있지 않습니다.</span>
          <span className="block">아래에서 MetaMask 를 열어 연결해 주세요.</span>
        </p>
      </div>
    )
  }

  return (
    <p className="mt-5 text-body-sm break-words text-n-400">
      <span className="block">이 브라우저에 MetaMask 가 설치되어 있지 않습니다.</span>
      <span className="block">등록된 지갑은 그대로 유지됩니다.</span>
    </p>
  )
}
