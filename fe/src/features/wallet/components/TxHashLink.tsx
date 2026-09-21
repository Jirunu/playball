// 배럴(`@/features/wallet`)이 아니라 말단 모듈을 가리킨다. 배럴이 이 파일을 다시 export 하므로
// 배럴을 import 하면 고리가 생긴다 (`PayoutQuoteLine` 이 `odds.ts` 를 깊게 가져오는 것과 같다).
import { describeChain, targetChain } from '@/features/wallet/model/networks'

/**
 * 해시 링크 스타일. 글꼴·글자 크기를 정하지 않는다 — `font-mono`·`tabular-nums`·`text-body-sm`
 * 은 상속되는 속성이라 호출부의 부모 요소가 이미 정해 둔 것을 그대로 물려받는다. 여기서 다시
 * 정하면 화면마다 다른 기존 배치(`-734`·`-736`)를 이 파일이 덮어쓰게 된다.
 *
 * 밑줄·네이비·포커스 링은 `MyBetsPage` 의 `BACK_LINK` 와 같은 규칙이다.
 */
const TX_LINK =
  'rounded-md break-all text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy'

/**
 * 트랜잭션 해시 한 값 (S15P21A503-846).
 *
 * ## 무엇을 하고 무엇을 안 하나
 *
 * **해시 글자와 탐색기 링크만 담당한다.** 라벨(`수령 트랜잭션` 처럼)과 바깥 상자는 호출부에
 * 남는다 — 해시가 놓이는 자리가 화면마다 `<p>` 한 줄 · `<dl>` 의 `<dd>` · 표의 `<td>` · 카드
 * 블록으로 전부 다르고, **그 배치는 이미 다른 티켓들이 이유를 갖고 정해 뒀다**
 * (`-734` 자리 옮김, `-736` 마지막 줄, `-815` 행 높이 고정). 라벨까지 이 컴포넌트가 그리면
 * 그 결정들을 전부 덮어쓴다.
 *
 * 안내 문구도 여기서 그리지 않는다. `lib/txHashNotice.ts` 가 문자열로 돌려주고, 넣는 자리는
 * 호출부가 정한다 (사용자 화면 5곳만 — 관리자는 해시가 무엇인지 안다).
 *
 * 🔴 **해시를 줄이지 않는다.** 온체인 기록은 그대로여야 다른 곳에 붙여 넣어 확인할 수 있다
 * (사용자 지시, `-734`·`-736`). 목록처럼 66자가 줄을 깨는 자리에서는 **호출부가** 짧게 줄인
 * 값을 넘긴다 — 줄일지 말지는 배치의 문제라 이 파일이 정하지 않는다.
 *
 * ## 체인
 *
 * 줄마다 다를 수 있다 (`-399`). 서버가 준 `chainId` 를 먼저 쓰고, 없으면 지금 설정된 체인으로
 * 떨어진다 — 응답에 그 칸이 없는 화면(`MyClaim`)이 있기 때문이다.
 *
 * 로컬 체인에는 탐색기가 없다(`explorerUrl: null`). 그때는 링크 없이 글자만 남는다 — 열리지
 * 않을 링크를 걸면 개발 환경에서 화면이 거짓말을 한다.
 */
export function TxHashLink({ chainId, txHash }: { chainId?: number | null; txHash: string }) {
  const explorerUrl = describeChain(chainId ?? targetChain.chainId)?.explorerUrl ?? null

  if (explorerUrl === null) return <span className="break-all">{txHash}</span>

  return (
    <a className={TX_LINK} href={`${explorerUrl}/tx/${txHash}`} rel="noreferrer" target="_blank">
      {txHash}
    </a>
  )
}
