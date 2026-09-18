import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { raffleEventsAdapter, type RaffleEvent } from '@/features/raffle-events'

/** 가입 보상 금액. BE 에 적립을 요청해 둔 값과 같아야 한다 (`docs/api/signup-mileage-grant.md`). */
const SIGNUP_MILEAGE = '1,000'

/**
 * 진행 중인 응모 이벤트 한 건.
 *
 * **하나만 가져온다** (`size: 1`). 여기서 하는 일은 "마일리지로 이런 걸 할 수 있다" 를
 * 보여주는 것이지 목록을 제공하는 게 아니다. 더 보려면 응모 화면으로 간다.
 *
 * ⚠️ `status: 'OPEN'` 은 **아직 시작 전인 이벤트도 포함한다** — 판정에 `opensAt` 이
 * 들어가지 않기 때문이다(`RaffleEvent.status` 주석). 랜딩은 맛보기라 그 구분까지 하지
 * 않는다. 시작 전 이벤트를 눌러도 응모 화면이 서버 응답으로 막아 준다.
 *
 * **못 불러오면 이 블록만 사라진다.** 팝업의 본체는 축하와 가입 링크다.
 */
function RafflePeek() {
  const [event, setEvent] = useState<RaffleEvent | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    void raffleEventsAdapter
      .getAll({ page: 1, size: 1, status: 'OPEN' }, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return
        setEvent(page.items[0] ?? null)
      })
      .catch(() => {
        // 곁가지다. 위 주석 참고.
      })

    return () => controller.abort()
  }, [])

  if (event === null) return null

  return (
    <div className="mt-5 rounded-lg border border-n-100 bg-n-25 p-4">
      <p className="text-body-sm text-n-400">진행 중인 응모 이벤트</p>
      <p className="text-h5 mt-1 break-words text-navy">{event.title}</p>
      <p className="mt-2 text-body-sm text-n-500">
        1등 {event.prize.name} · {event.prize.quantity}명<span aria-hidden="true"> · </span>
        <span className="tabular-nums">{event.entryPrice}</span>M 부터 참여
      </p>
    </div>
  )
}

/**
 * 타구 결과를 고른 뒤 뜨는 보상 안내.
 *
 * 🔴 **어느 쪽을 골라도 같은 화면이다** (2026-09-11 사용자 결정). 실제 정답을 가리지
 * 않는다 — 가입 유도가 목적인 맛보기다. 그래서 "적중" 이라는 말이 실제 예측 정확도를
 * 뜻하지 않으며, 랜딩 하단에 "실제 돈이 오가지 않습니다" 고지를 따로 둔다.
 *
 * ## 📌 `적중 보상` 이라는 말은 **두 번 제기됐고 두 번 유지됐다**
 *
 * 걸리는 점은 분명하다 — 어느 쪽을 눌러도 같은 화면이 뜨는데 "적중" 이라 쓰고, 상수
 * 이름은 `SIGNUP_MILEAGE` 이며 근거 문서도 `signup-mileage-grant.md`(**가입** 보상)다.
 * 즉 이 마일리지는 맞혀서 받는 것이 아니다.
 *
 * | 시점 | 결과 |
 * |---|---|
 * | S15P21A503-397 | 제기됨 → **원안 유지** |
 * | S15P21A503-532 (2026-09-18) | 다시 제기됨 → **원안 유지** |
 *
 * **세 번째로 발견해서 같은 논의를 다시 열지 않도록 여기 적어 둔다.** 뒤집으려면 위 두
 * 결정을 함께 본다.
 *
 * ⚠️ **`1,000M` 적립은 아직 서버에 없다.** `docs/api/signup-mileage-grant.md` 로 BE 에
 * 요청해 둔 상태이고, 그 기능이 붙기 전까지 이 문구는 **지킬 수 없는 약속**이다.
 *
 * 닫기는 Esc · 바깥 클릭 · 닫기 버튼 셋 다 된다.
 */
export default function RewardDialog({ onClose }: { onClose: () => void }) {
  // Esc 로 닫는다. 모달이 열려 있는 동안만 듣는다.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    addEventListener('keydown', onKeyDown)
    return () => removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div
      aria-labelledby="reward-dialog-title"
      aria-modal="true"
      className="fixed inset-0 z-(--z-modal) flex items-center justify-center bg-navy/40 p-4"
      onClick={onClose}
      role="dialog"
    >
      {/*
        바깥 클릭으로 닫으므로 안쪽 클릭은 막는다. 그러지 않으면 내용을 누를 때마다
        팝업이 닫힌다.
      */}
      <div
        className="w-full max-w-read rounded-xl bg-n-0 p-8 shadow-overlay"
        onClick={(event) => {
          event.stopPropagation()
        }}
      >
        <h2 className="text-h2 text-navy" id="reward-dialog-title">
          축하합니다!
        </h2>
        <p className="mt-3 text-body-lg text-navy">
          적중 보상으로 <span className="text-metric-sm tabular-nums">{SIGNUP_MILEAGE}</span>M 을
          드려요.
        </p>
        <p className="mt-2 text-body text-n-500">마일리지로 응모 이벤트에 참여할 수 있습니다.</p>

        <RafflePeek />

        {/*
          팝업의 목적은 가입이다. 라임 면을 여기 하나 쓴다 — 팝업이 열려 있는 동안은
          이것이 화면의 유일한 accent 다 (design-system §6).
        */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <Link
            className="inline-block rounded-md bg-lime px-6 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            to={ROUTE_PATHS.signup}
          >
            회원가입하고 {SIGNUP_MILEAGE}M 받기 →
          </Link>
          <button
            className="text-body-sm font-medium text-n-400 underline outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            onClick={onClose}
            type="button"
          >
            둘러보기 계속하기
          </button>
        </div>
      </div>
    </div>
  )
}
