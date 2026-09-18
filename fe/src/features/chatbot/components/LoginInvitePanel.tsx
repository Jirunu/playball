import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { LOGIN_REQUIRED_BODY, LOGIN_REQUIRED_TITLE } from '@/features/chatbot/lib/copy'

/**
 * 비로그인이 캐릭터를 눌렀을 때 대화창 **대신** 뜨는 안내.
 *
 * ## 왜 대화창을 열어 두고 입력만 막지 않나
 *
 * 입력창이 보이면 사람은 쓴다. 쓰고 나서야 못 보낸다는 것을 알면 쓴 것이 버려진다.
 * 물어볼 수 없다는 사실은 **누르자마자** 보여야 한다.
 *
 * 🔴 **API 를 아예 부르지 않는다.** 비로그인으로 AI 경로를 부르면 401 이 오고, 그것이
 * `client.ts` 에서 세션 만료 신호로 해석되어 `dropSession()` 까지 간다
 * (S15P21A503-602 가 정리한 원칙).
 *
 * ## 색 면 상단 바가 없는 것도 의도다 (S15P21A503-778)
 *
 * 대화창 둘(`ChatPanel` 라임 · `FixedQuestionPanel` 네이비)은 상단 바 색으로 서로를
 * 구분하지만, **이 창은 그 짝에 끼지 않는다.** 이유 둘이다.
 *
 * ① **스크롤되는 로그가 없다.** 상단 바가 하는 일은 흘러가는 내용 위에 제목과 닫기를 고정해
 * 두는 것인데, 여기는 한 화면에 다 들어오는 안내 한 덩어리다.
 * ② **헷갈릴 짝이 없다.** `-777` 이후 이 창은 **비로그인이 랜딩에서만** 본다. 그 사람에게는
 * 다른 두 창이 애초에 열리지 않는다.
 *
 * 색 면을 얹으면 아래 라임 버튼과 시선을 나눠 갖는다 — 그래서 흰 카드로 둔다.
 */
export default function LoginInvitePanel({
  onClose,
  titleId,
}: {
  onClose: () => void
  titleId: string
}) {
  return (
    <div className="w-[344px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg bg-n-0 shadow-overlay">
      <div className="flex items-start gap-2 p-5">
        <div>
          <h2 className="text-h5 text-navy" id={titleId}>
            {LOGIN_REQUIRED_TITLE}
          </h2>
          <p className="mt-2 text-body-sm text-n-500">{LOGIN_REQUIRED_BODY}</p>
        </div>
        <button
          aria-label="닫기"
          className="-mt-1 ml-auto shrink-0 rounded-sm px-2 text-n-300 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy"
          onClick={onClose}
          type="button"
        >
          <span aria-hidden="true" className="text-h4 leading-none">
            ×
          </span>
        </button>
      </div>

      {/* 화면에 라임 면은 하나뿐이어야 한다 (design-system §6). 여기서는 이 버튼이다. */}
      <div className="flex items-center justify-between gap-3 px-5 pb-5">
        <Link
          className="rounded-md bg-lime px-4 py-2.5 text-body-sm font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          to={ROUTE_PATHS.login}
        >
          로그인하기
        </Link>
        <Link
          className="rounded-sm text-body-sm font-medium text-n-400 underline outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy"
          to={ROUTE_PATHS.signup}
        >
          회원가입
        </Link>
      </div>
    </div>
  )
}
