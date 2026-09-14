import { useEffect, useRef, useState } from 'react'

import { toChecksumAddress } from '@/features/wallet'

/**
 * 지갑 주소를 접어 두고 필요할 때 펼치는 줄 (S15P21A503-394).
 *
 * 42자리 hex 를 늘 펼쳐 두면 카드에서 가장 큰 덩어리가 되는데 실제로 읽는 일은 드물다 —
 * 지갑을 대조할 때 한 번이다. 그래서 접어 두고 **마우스를 올리거나 누르면 펼친다.**
 *
 * 펼치는 방향은 **카드 폭이 정한다** — 옆에 펼칠 자리가 있으면 오른쪽으로 자라고, 없으면
 * 트리거 아래에 미리 비워 둔 자리에서 나타난다. **어느 쪽이든 다른 요소는 움직이지 않는다.**
 * 아래 상수 주석에 폭 기준과 흔들림의 원인을 적었다.
 *
 * 여는 방법을 둘 다 둔다. hover 만 두면 터치 기기에서 열 방법이 없고, 클릭만 두면 마우스
 * 사용자가 한 번 더 눌러야 한다. 키보드는 버튼에 초점이 오면 열린다(`group-focus-within`).
 *
 * 펼친 뒤에야 복사 버튼이 초점을 받는다(`tabIndex`) — 접힌 채로 탭 순서에 남아 있으면
 * 보이지 않는 버튼에 초점이 들어간다.
 */
/*
  # 자리가 있으면 옆으로, 없으면 아래로 — 기준은 **카드 안쪽 폭**이다

  `@container` 는 카드의 **content box** 를 잰다. 데스크톱 카드는 겉으로 572px 이지만
  좌우 패딩 48px 과 테두리를 뺀 522px 이 기준이 된다 — `@lg`(32rem = 512px)가 그 값에
  걸리는 유일한 토큰이다.

  옆으로 펼치려면 `트리거(110) + 간격(8) + 패널(393) = 511px` 이 필요하다. 512px 부터
  들어오므로 아슬아슬하게 맞는다. 그래서 패널에 `flex-1` 을 줘서 **남는 자리만큼만** 차지하게
  한다 — 넘쳐서 카드를 밀어내는 경우를 없앤다.

  # 흔들림의 원인은 스크롤바였다

  🔴 `max-width` 가 0 에서 자라는 **애니메이션 도중에는 내용이 항상 넘친다.** 그때
  `overflow-x-auto` 면 가로 스크롤바가 그려져 패널이 15px 높아지고, 다 펼쳐지면 사라져 다시
  15px 낮아진다. `items-center` 라서 그 높이 변화가 **트리거를 위아래로 흔들고** 카드도 함께
  늘었다 줄었다 했다.

  그래서 넓은 자리에서는 `overflow-hidden` 으로 **스크롤바를 아예 만들지 않는다.**

  좁은 자리에서는 `break-all` 로 **두 줄로 접어** 보여준다. 스크롤바가 필요 없고 높이가 늘
  같다. 전에 `break-all` 이 한 글자씩 찌그러진 것은 패널이 flex 항목으로 눌렸을 때이고,
  지금은 카드 폭을 다 쓰는 블록이라 그 일이 생기지 않는다.
*/
const PANEL_BASE =
  'mt-2 flex w-full min-w-0 items-center gap-2 rounded-md bg-navy px-2 py-2 font-mono text-body-sm break-all text-lime transition-all duration-200 @lg:mt-0 @lg:w-auto @lg:flex-1 @lg:overflow-hidden @lg:whitespace-nowrap'

/*
  🔴 **자리를 미리 비워 둔다.** 좁은 카드에서 패널이 열리면서 아래 줄로 떨어지면, 트리거
  옆에서 자라다가 한 프레임 뒤에 아래로 튀는 것이 버벅임으로 보인다. 그래서 좁으면
  **처음부터 트리거 아래 블록으로** 두고 흐름에서 빼지 않는다 — 내용이 바뀌지 않으니 높이가
  늘 같고, 여닫을 때 바뀌는 것은 `opacity` 하나다. **아무것도 밀리지 않는다.**

  닫힌 동안 `pointer-events-none` 을 준다. 보이지 않는 복사 버튼이 눌리는 것을 막는다
  (초점은 `tabIndex` 가 이미 막고 있다).
*/
const PANEL_OPEN = 'opacity-100 @lg:max-w-full'

const PANEL_CLOSED = 'pointer-events-none opacity-0 @lg:max-w-0 @lg:px-0'

const TRIGGER =
  'inline-flex items-center gap-1 rounded-md text-body-sm font-medium text-navy underline outline-none hover:text-navy-l1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const COPY_BUTTON =
  'shrink-0 rounded border border-lime px-2 py-1 text-body-sm text-lime outline-none hover:bg-navy-l1 focus-visible:ring-3 focus-visible:ring-lime'

/** 복사됨·실패 표시를 되돌리는 시간. 눌렀다는 것만 알리면 되므로 짧게 둔다. */
const COPIED_RESET_MS = 2000

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={`size-4 shrink-0 transition-transform duration-200 ${open ? 'rotate-90' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

type WalletAddressRevealProps = {
  /** 소문자 주소. 표시할 때 체크섬 대문자로 바꾼다. */
  address: string
  /** 접혔을 때 보이는 글자. 화면마다 무슨 지갑인지가 달라 밖에서 정한다. */
  label: string
}

export default function WalletAddressReveal({ address, label }: WalletAddressRevealProps) {
  /*
    # 여닫는 규칙 — 클릭이 마우스보다 세다

    🔴 전에는 hover·focus 를 CSS(`group-hover`·`group-focus-within`)로 열었다. 그래서
    **클릭으로 닫을 수 없었다** — 누른 직후에도 마우스는 여전히 트리거 위에 있고 초점도 그
    버튼에 있어서, 상태는 닫혔는데 CSS 가 곧바로 다시 열었다.

    그래서 셋 다 상태로 옮긴다.

    | 상태 | 뜻 |
    | --- | --- |
    | `pinned` | 클릭으로 고정했다. 마우스를 치워도 열려 있다 |
    | `previewing` | 마우스가 얹혀 있거나 초점이 안에 있다. 치우면 닫힌다 |
    | `previewBlocked` | **닫는 클릭 직후.** 마우스가 그대로 얹혀 있어도 다시 열지 않는다 |

    `previewBlocked` 는 포인터나 초점이 영역을 **벗어날 때** 풀린다. 다시 들어오면 미리보기가
    살아난다 — 한 번 닫았다고 영구히 막으면 마우스를 올려도 안 열리는 줄로 안다.
  */
  const [pinned, setPinned] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [previewBlocked, setPreviewBlocked] = useState(false)
  const boxRef = useRef<HTMLDivElement | null>(null)
  /** `idle` · `copied` · `failed`. 눌렀는데 아무 일도 없으면 사용자는 복사된 줄로 안다. */
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // 화면을 떠난 뒤 타이머가 살아 있으면 없는 컴포넌트의 상태를 바꾼다.
  useEffect(() => () => clearTimeout(timer.current), [])

  const open = pinned || (previewing && !previewBlocked)

  const toggle = () => {
    const next = !pinned
    setPinned(next)
    // 닫는 클릭일 때만 막는다. 여는 클릭은 미리보기를 막을 이유가 없다.
    setPreviewBlocked(!next)
  }

  /*
    마우스·초점은 **네이티브 리스너**로 받는다. React 의 `onMouseEnter` 는 `mouseover` 와
    `mouseout` 을 재조립해 만드는 합성 이벤트라 `relatedTarget` 조건이 붙는데, 네이티브
    `mouseenter` 는 요소 자신에게만 와서 조건이 없다 — 동작이 같고 검증이 된다.

    `focusout` 은 자식에서 올라온다. 트리거에서 복사 버튼으로 초점이 옮겨갈 때도 뜨는데
    그때 닫으면 키보드로는 복사 버튼에 닿을 수 없다. 그래서 **다음 초점이 안쪽이면** 떠난
    것으로 보지 않는다.
  */
  useEffect(() => {
    const box = boxRef.current
    if (box === null) return

    const preview = () => setPreviewing(true)
    const release = () => {
      setPreviewing(false)
      setPreviewBlocked(false)
    }
    const releaseIfOutside = (event: FocusEvent) => {
      const next = event.relatedTarget
      if (next instanceof Node && box.contains(next)) return
      release()
    }

    box.addEventListener('mouseenter', preview)
    box.addEventListener('mouseleave', release)
    box.addEventListener('focusin', preview)
    box.addEventListener('focusout', releaseIfOutside)

    return () => {
      box.removeEventListener('mouseenter', preview)
      box.removeEventListener('mouseleave', release)
      box.removeEventListener('focusin', preview)
      box.removeEventListener('focusout', releaseIfOutside)
    }
  }, [])

  const checksum = toChecksumAddress(address)

  const copy = async () => {
    /*
      `navigator.clipboard` 는 보안 컨텍스트(https·localhost)에서만 있다. 실패하면 **버튼
      글자로** 알린다 — 대화상자를 띄우면 화면이 멈추고, 조용히 지나가면 복사된 줄로 안다.
      주소는 펼쳐져 있으므로 직접 선택해 복사할 수 있다.
    */
    try {
      await navigator.clipboard.writeText(checksum)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }

    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopyState('idle'), COPIED_RESET_MS)
  }

  /*
    `flex-wrap` 을 두지 않는다. 넘칠 때 줄을 바꿔 주는 것이 친절해 보이지만, 그 순간 카드가
    세로로 늘어 화면이 튄다. 자리가 충분한 폭에서만 이 모드로 들어온다.
  */
  return (
    <div className="mt-2 @lg:flex @lg:items-center @lg:gap-2" ref={boxRef}>
      <button aria-expanded={open} className={TRIGGER} onClick={toggle} type="button">
        {label}
        <Chevron open={open} />
      </button>

      <div aria-hidden={!open} className={`${PANEL_BASE} ${open ? PANEL_OPEN : PANEL_CLOSED}`}>
        <span>{checksum}</span>
        <button
          className={COPY_BUTTON}
          onClick={() => void copy()}
          tabIndex={open ? 0 : -1}
          type="button"
        >
          {copyState === 'copied' ? '복사됨' : copyState === 'failed' ? '복사 실패' : '복사'}
        </button>
      </div>
    </div>
  )
}
