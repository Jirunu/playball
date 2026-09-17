import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { formatPoint } from '@/features/bets/lib/betAmount'
import type { BetReceipt } from '@/features/bets/model/types'

/*
  네이비 면이다 (S15P21A503-711). 전에는 `pending-bg`(베이지)로 카드 전체를 덮고 그 위에
  `n-400`/`n-500` 본문을 얹었는데, **그 조합은 팔레트가 의도한 것이 아니다** — `*-bg` 는 같은
  계열 상태색 글자와 짝이 되는 면이고, 회색 본문을 올리면 대비가 4.57 로 AA 하한(4.5)에 붙는다.

  디자인 시스템 §7-4 대로 **네이비 면 위에서는 상태색을 `-on` 변형으로 교체한다.** 저장소에서
  `-on` 토큰을 쓰는 첫 자리다. 면 자체의 관례는 이미 있다(`WalletAddressReveal`·`AppHeader`) —
  본문은 `n-0`, 링크와 포커스 링은 `lime`.

  강조는 `lime` 하나로 둔다 (2026-09-17). 처음에는 `pending-on`(황토)으로 "대기" 를 색으로도
  말하려 했는데, 같은 화면에 구단색이 들어오면서 **한 화면에 색이 너무 많아졌다.** 대기라는
  사실은 칩 글자와 두 줄의 설명이 이미 말하고 있어 색까지 따로 쓸 이유가 없다.

  대비(네이비 위): 본문 `n-0` 12.27 · 보조 `n-200` 7.58 · `lime` 10.58 · 라임 면 위 `navy` 10.53. **`n-300` 은 쓰지 않는다**(§7-13) — 보조 글자를 두 톤으로 나누지 않고 `n-200`
  하나로 둔다. 위계는 크기와 위치가 만든다.
*/
const CARD = 'rounded-md bg-navy p-4 text-n-0 sm:p-6'

/* 칩은 `rounded-full` (§상태 표시). 면이 어두워 글자는 `navy` 다. */
const CHIP = 'rounded-full bg-lime px-3 py-1 text-body-sm font-medium text-navy'

/*
  구역을 가르는 선. 세 가지를 차례로 답하는 카드다 — **무슨 일이 일어났나 / 내 돈은 어떻게
  되나 / 다음은 뭔가.** 전에는 여섯 줄이 같은 크기 회색으로 구분 없이 쌓여 있어서, 핵심 숫자와
  면책 문구가 같은 무게로 읽혔다.
*/
const SECTION = 'mt-4 border-t border-navy-l1 pt-4'

/* `navy-l1` 은 이 면 위에서 보이지 않는다. 링크는 `lime`, 포커스 링도 `lime` 이다. */
const LINK =
  'rounded-md text-body-sm text-lime underline outline-none focus-visible:ring-3 focus-visible:ring-lime'

/**
 * 접수됨 카드 (S15P21A503-334 · -711).
 *
 * 지금은 이벤트 상세의 인라인 베팅 하나가 쓴다. **파일로 뺀 것은 화면이 둘이던 시절의
 * 결정이다**(S15P21A503-711) — 같은 카드가 40줄씩 복제돼 있었고, 문구를 한 글자까지 같게 두라는
 * 규칙(S15P21A503-417)이 주석으로만 있어서 **실제로 갈라졌다**(인라인 쪽에 `role="status"` 가
 * 빠져 있었다). 전용 베팅 화면은 S15P21A503-728 에서 지웠고, **이 파일은 그대로 둔다** — 소비자가
 * 하나여도 카드 한 덩어리가 자기 파일을 갖는 편이 읽기 쉽다.
 *
 * 🔴 **success 톤을 쓰지 않는다.** 접수는 끝이 아니라 대기의 시작이고, 초록 배지를 달면
 * 사용자가 온체인 확정으로 읽는다. `pending` 계열은 상태 칩이 CANCELLED 에 쓰는 것과 같은
 * 계열이라 저장소 안에서 뜻이 어긋나지 않는다.
 */
export default function BetReceiptCard({
  receipt,
  /**
   * "반영이 확정되면 …" 한 줄을 붙일지.
   *
   * 이벤트 상세에서만 참이다 — 그 화면은 배당·지분을 **같은 화면에 남겨 둔 채** 이 카드를
   * 띄우므로, 방금 넣은 참여가 빠진 숫자가 그대로 보인다. 조용히 다시 불러오지 않는다: 접수는
   * 아직 온체인 확정이 아니라 서버 값도 곧바로 바뀌지 않을 수 있고, 숫자만 슬쩍 바뀌면
   * 사용자는 무엇 때문에 바뀌었는지 모른다.
   *
   * 전용 베팅 화면에는 배당 패널이 없어 붙일 이유가 없다. **이 한 줄 때문에 카드 전체가
   * 복제돼 있었다.**
   */
  showPendingEffectNote = false,
}: {
  receipt: BetReceipt
  showPendingEffectNote?: boolean
}) {
  return (
    <div className={CARD} role="status">
      <div className="flex flex-wrap items-center gap-2">
        {/*
          접수 번호가 칩 안에 있다. 확정·거절 조회가 붙기 전까지 **사용자가 이 베팅을 가리킬
          수 있는 유일한 값**인데, 아래 설명 문단들 사이에 한 줄로 섞여 있어 찾기 어려웠다.

          "접수 번호" 라는 말은 `sr-only` 로 남긴다 — 눈으로는 `#` 로 충분하지만 스크린리더에
          "샵 삼십이" 만 읽히면 무슨 번호인지 알 수 없다.
        */}
        <span className={CHIP}>
          접수됨 <span className="sr-only">접수 번호 </span>#{receipt.id}
        </span>
        <p className="text-body font-medium">
          {formatPoint(receipt.amount)} P 베팅이 접수되었습니다.
        </p>
      </div>

      {/*
        두 금액을 나란히 둔다. 접수는 차감이 아니라 **예약**이라(S15P21A503-355), 금액은 잔액에
        남아 있지만 쓸 수 없게 묶여 있다. 하나만 보여주면 "빠져나갔다" 거나 "아무 일도 없었다"
        거나 어느 쪽이든 오해를 만든다.

        `justify-between` 으로 한 줄에 라벨·값을 밀어 두지 않는다 — 넓은 화면에서 둘이 수백
        픽셀 떨어져 눈으로 짝을 맞춰야 했다. `dt` 위 `dd` 아래로 쌓고 두 칸으로 나눈다
        (형제 결과 화면 `ChargeResultPage` 와 같은 구조). 375px 에서는 한 칸으로 떨어진다.

        🔴 **묶인 금액만 `pending-on`** 이다. 장식이 아니라 "이게 지금 묶여 있는 쪽" 이라는 뜻.
      */}
      <dl className={`${SECTION} grid gap-4 sm:grid-cols-2`}>
        <div>
          <dt className="text-body-sm text-n-200">지금 쓸 수 있는 잔액</dt>
          <dd className="mt-1">
            <span className="text-metric-md tabular-nums">{formatPoint(receipt.pointBalance)}</span>{' '}
            P
          </dd>
        </div>
        <div>
          <dt className="text-body-sm text-n-200">묶인 금액</dt>
          <dd className="mt-1 text-lime">
            <span className="text-metric-md tabular-nums">{formatPoint(receipt.amount)}</span> P
          </dd>
        </div>
      </dl>

      <div className={SECTION}>
        <p className="text-body-sm break-words text-n-200">
          온체인 확정은 대기열이 체인에 오른 뒤 정해집니다. 반영에 실패하면 묶인{' '}
          {formatPoint(receipt.amount)} P 가 풀립니다.
        </p>
        {/*
          바로 위 줄이 **실패했을 때**를 말하므로 여기서 **확정됐을 때**를 말한다. 둘이 짝이
          되어야 사용자가 지금 어느 갈래에 서 있는지 안다 (S15P21A503-711).

          ⚠️ "차감" 은 **총 보유 포인트**에서 빠진다는 뜻이다. 위에 적힌 "지금 쓸 수 있는
          잔액" 은 예약이 이미 빠진 값이라 확정돼도 그 숫자는 변하지 않는다.
        */}
        {showPendingEffectNote ? (
          <p className="mt-2 text-body-sm break-words text-n-200">
            반영이 확정되면 {formatPoint(receipt.amount)} P 가 정상적으로 차감되고, 배당과 참여
            현황도 달라집니다.
          </p>
        ) : null}
        {/* 지금은 이 링크가 참가 내역으로 가는 유일한 경로다(내비게이션 추가는 별도 결정). */}
        <Link className={`${LINK} mt-3 inline-block`} to={ROUTE_PATHS.myBets}>
          내 참가 내역 보기
        </Link>
      </div>
    </div>
  )
}
