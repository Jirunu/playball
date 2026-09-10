import WalletBindingStatus from '@/features/auth/components/WalletBindingStatus'
import { useWalletBinding } from '@/features/auth/hooks/useWalletBinding'

/*
  두 지갑 카드는 **같은 위계를 쓴다** (S15P21A503-394). 제목(`text-h4`) → 주소 펼치기(`mt-2`)
  → 본문(`mt-5`) → 별표 각주(`mt-3`) → 액션 버튼. 두 카드가 나란히 서므로 같은 층의 글자
  크기·굵기·간격이 어긋나면 같은 층으로 읽히지 않는다. **한쪽을 고치면 다른 쪽도 고친다.**

  `@container` 는 주소 패널이 **화면 폭이 아니라 카드 폭**으로 펼치는 방향을 정하게 한다
  (`WalletAddressReveal`).

  `min-w-0` 이 필요하다. 그리드·플렉스 항목의 기본 `min-width: auto` 는 **내용의 최소 폭까지
  칸을 늘린다** — 지갑 주소 한 줄(약 390px)이 들어오면서 375px 화면에서 카드가 443px 로
  불어나 페이지를 가로로 밀어냈다.

  `flex flex-col` 은 두 카드가 그리드에서 같은 높이로 늘어난 뒤 **액션을 바닥에 붙일 수
  있게** 한다.
*/
const CARD =
  '@container flex min-w-0 flex-col rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

/** 불일치일 때. 면 전체가 문제를 말한다. 나머지는 `CARD` 와 같아야 한다. */
const CARD_ALERT =
  '@container flex min-w-0 flex-col rounded-lg border border-failed bg-failed-bg p-6 shadow-raised'

/**
 * 버튼 자리 — 카드 왼쪽 아래.
 *
 * `mt-auto` 가 옆 카드에 맞춰 늘어난 높이의 바닥으로 밀어 준다. 흐름대로 두면 상태에 따라
 * 위치가 오르내려서 매번 눈으로 찾아야 한다.
 */
const OPEN_SLOT = 'mt-auto pt-4'

/*
  크기를 포인트 카드의 `충전하기`·`인출하기` 와 맞춘다 (S15P21A503-394). 같은 층의 액션인데
  한쪽만 `text-body-sm px-3 py-2` 라 작아 보였다 — 두 카드가 나란히 서면 그 차이가 위계
  차이로 읽힌다.
*/
const OPEN_BUTTON =
  'rounded-md border px-4 py-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

/** 문제가 없을 때 — 브랜드 조합(navy 면 + lime 글자, 대비 10.53). */
const OPEN_DEFAULT = `${OPEN_BUTTON} border-navy bg-navy text-lime hover:bg-navy-d1`

/** 불일치 + 화면에 다른 accent 가 없을 때. 여기서 눌러야 할 단 하나다. */
const OPEN_ACCENT = `${OPEN_BUTTON} border-lime bg-lime text-navy hover:bg-lime-d1`

/** 불일치 + 화면에 살아 있는 accent 가 따로 있을 때. 경고 톤으로 물러난다. */
const OPEN_ALERT = `${OPEN_BUTTON} border-failed bg-n-0 text-failed hover:bg-failed-bg`

/**
 * 경고 표시.
 *
 * 색만으로 상태를 전달하지 않는다는 규칙(design-system.md §6)의 아이콘 쪽 절반이다. 카드가
 * 빨개진 이유를 제목 옆에서 바로 말해 준다. 아이콘 라이브러리를 들이지 않는다 — 지금 필요한
 * 모양이 이것 하나다.
 */
function AlertIcon() {
  return (
    <svg
      aria-hidden="true"
      className="size-4 shrink-0 text-failed"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="M12 3 2 21h20L12 3Z" strokeLinejoin="round" />
      <path d="M12 10v4" strokeLinecap="round" />
      <path d="M12 17.5v.01" strokeLinecap="round" />
    </svg>
  )
}

type ConnectedWalletCardProps = {
  /** 서버에 등록된 지갑 주소 (소문자). */
  boundAddress: string
  /**
   * **불일치일 때** 버튼을 accent(라임)로 그릴지. 문제가 없을 때는 이 값과 무관하게 브랜드
   * 기본(navy 면 + lime 글자)이다.
   *
   * 화면당 accent 는 하나다(design-system.md §6). 충전 화면은 불일치인 동안 충전 버튼이
   * 잠겨서 이 버튼이 유일한 주 액션이 되지만, 내 정보에는 살아 있는 "포인트 충전하기" 라임
   * 버튼이 따로 있어 둘이 겹친다. 그래서 화면이 정한다.
   */
  switchAsAccent?: boolean
  /**
   * 별표 각주 문구. 화면마다 이 지갑이 하는 일이 달라서 기본값을 그대로 쓰면 틀린 말이 된다
   * — 베팅 화면에서 "충전할 코인이 나갑니다" 는 사실이 아니다(포인트를 쓰고, 지갑은 서명만 한다).
   * 불일치일 때는 위 안내가 이미 재연결을 요구하므로 어느 문구도 그리지 않는다.
   *
   * **바꿀 수 없다는 사실은 여기 적지 않는다** — 화면과 무관하게 늘 같은 말이라 카드가
   * 별표 두 번째 줄로 항상 붙인다 (S15P21A503-394).
   */
  note?: string
}

/**
 * 지금 이 브라우저에 연결된 MetaMask 지갑.
 *
 * **내 정보와 충전 화면이 같은 것을 쓴다.** 두 화면이 확인시키려는 것이 똑같기 때문이다 —
 * 남의 지갑 코인이 내 포인트로 들어오는 것을 막는 것. 각자 만들면 한쪽 문구만 고쳐져 같은
 * 상태를 두 화면이 다르게 말하게 된다.
 *
 * PlayBall 지갑은 여기 없다. 가입할 때 계정에 1:1 로 붙어(`walletAddress` NOT NULL UNIQUE)
 * 확인할 여지가 없는 값이다.
 *
 * 카드 면과 제목을 바꾸려면 판정이 여기에도 필요해 훅을 부른다. 한 화면에서 여러 번 부르는
 * 것은 괜찮다 — 인스턴스들이 같은 `accountsChanged` 에서 파생되므로 값이 갈라지지 않는다
 * (`useWalletBinding` 주석).
 */
export default function ConnectedWalletCard({
  boundAddress,
  switchAsAccent = false,
  note = '충전할 코인은 이 지갑에서 나갑니다.',
}: ConnectedWalletCardProps) {
  const { binding, connect, switchAccount, isConnecting } = useWalletBinding(boundAddress)
  const isMismatched = binding?.kind === 'MISMATCHED'

  /*
    MetaMask 가 있으면 어느 상태든 같은 자리에 같은 버튼을 둔다. 상태마다 버튼이 생겼다
    사라졌다 하면 카드 모양이 달라져서, 사용자가 "지갑을 만지려면 여기" 를 상태별로 다시
    익혀야 한다. 없는 브라우저에서만 뺀다 — 열 것이 없다.
  */
  const isInstalled = binding !== null && binding.kind !== 'NOT_INSTALLED'

  /*
    부르는 메서드는 다르다. 연결이 없으면 연결 요청(eth_requestAccounts)이고, 이미 있으면
    그것으로는 창이 안 떠서 권한 재요청으로 계정 선택 창을 연다.
  */
  const openWallet = binding?.kind === 'DISCONNECTED' ? connect : switchAccount

  /*
    일치 상태에서는 `WalletBindingStatus` 가 주소만 그리고 본문 문구가 없다. 그때 각주가
    카드의 본문 층이 되므로 `mt-5` 로 올려 **옆 카드의 잔액 목록과 같은 줄에서 시작**하게
    한다 (S15P21A503-394). 문구가 있는 상태에서는 그 문구가 본문이고 각주는 각주라 `mt-3` 다.
  */
  const notesGap = binding !== null && binding.kind === 'MATCHED' ? 'mt-5' : 'mt-3'

  return (
    <div className={isMismatched ? CARD_ALERT : CARD}>
      <h2 className="flex items-center gap-2 text-h4">
        {isMismatched ? <AlertIcon /> : null}
        연결된 MetaMask 지갑
      </h2>

      <WalletBindingStatus boundAddress={boundAddress} />

      {/*
        불일치일 때는 위 안내가 이미 "등록한 지갑으로 재연결해 주세요" 로 끝난다. 여기에
        각주를 또 붙이면 별표 두 줄이 같은 말을 반복한다.
      */}
      {/*
        각주를 **줄마다 별표 하나**로 둔다 (S15P21A503-394). 두 문장을 한 줄에 이어 붙이면
        어디까지가 이 화면 이야기이고 어디부터가 늘 참인 제약인지 구분되지 않는다.
      */}
      {isMismatched ? null : (
        <div className={`${notesGap} space-y-1 text-body-sm text-n-400`}>
          <p className="flex gap-1">
            <span aria-hidden="true">*</span>
            <span className="break-words">{note}</span>
          </p>
          <p className="flex gap-1">
            <span aria-hidden="true">*</span>
            <span className="break-words">가입시 등록한 지갑은 바꿀 수 없습니다.</span>
          </p>
        </div>
      )}

      {isInstalled ? (
        <div className={OPEN_SLOT}>
          <button
            className={isMismatched ? (switchAsAccent ? OPEN_ACCENT : OPEN_ALERT) : OPEN_DEFAULT}
            disabled={isConnecting}
            onClick={() => {
              void openWallet()
            }}
            type="button"
          >
            {isConnecting ? 'MetaMask 여는 중…' : 'MetaMask 지갑 열기'}
          </button>
        </div>
      ) : null}
    </div>
  )
}
