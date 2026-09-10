import { useEffect, useRef, useState } from 'react'

import { toChecksumAddress } from '@/features/wallet'

/**
 * 지갑 주소를 접어 두고 필요할 때 펼치는 줄 (S15P21A503-394).
 *
 * 42자리 hex 를 늘 펼쳐 두면 카드에서 가장 큰 덩어리가 되는데 실제로 읽는 일은 드물다 —
 * 지갑을 대조할 때 한 번이다. 그래서 접어 두고 **마우스를 올리거나 누르면 오른쪽으로 펼친다.**
 *
 * 여는 방법을 둘 다 둔다. hover 만 두면 터치 기기에서 열 방법이 없고, 클릭만 두면 마우스
 * 사용자가 한 번 더 눌러야 한다. 키보드는 버튼에 초점이 오면 열린다(`group-focus-within`).
 *
 * 펼친 뒤에야 복사 버튼이 초점을 받는다(`tabIndex`) — 접힌 채로 탭 순서에 남아 있으면
 * 보이지 않는 버튼에 초점이 들어간다.
 */
/*
  `break-all` 을 쓰지 않는다. 그러면 최소 폭이 한 글자가 되어 **줄을 넘기는 대신 찌그러진다**
  — 좁은 자리에서 42자리가 한 글자씩 세로로 쌓였다. 한 줄로 붙여 두면 자리가 부족할 때
  flex 가 다음 줄로 내려 보내므로, 넓은 화면에서는 오른쪽으로 펼쳐지고 좁은 화면에서는
  아래로 떨어진다.
*/
const PANEL_BASE =
  'flex min-w-0 items-center gap-2 rounded-md bg-navy px-2 py-2 font-mono text-body-sm whitespace-nowrap text-lime transition-all duration-200'

/*
  `min-w-0` 과 `overflow-x-auto` 가 짝이다. 없으면 flex 항목의 최소 폭이 **주소 한 줄
  전체**(약 390px)로 고정되어, 375px 에서 카드를 넘어 페이지를 가로로 밀어냈다. 좁은
  자리에서는 패널 안에서만 스크롤한다.
*/
const PANEL_OPEN = 'max-w-full overflow-x-auto opacity-100'

const PANEL_CLOSED =
  'max-w-0 overflow-hidden px-0 opacity-0 group-hover:max-w-full group-hover:px-2 group-hover:opacity-100 group-focus-within:max-w-full group-focus-within:px-2 group-focus-within:opacity-100'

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
  const [open, setOpen] = useState(false)
  /** `idle` · `copied` · `failed`. 눌렀는데 아무 일도 없으면 사용자는 복사된 줄로 안다. */
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // 화면을 떠난 뒤 타이머가 살아 있으면 없는 컴포넌트의 상태를 바꾼다.
  useEffect(() => () => clearTimeout(timer.current), [])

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

  return (
    <div className="group mt-2 flex flex-wrap items-center gap-2">
      <button
        aria-expanded={open}
        className={TRIGGER}
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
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
