import AppHeader from '@/app/components/AppHeader'
import ErrorBoundary from '@/app/components/ErrorBoundary'
import AppRoutes from '@/app/routes'
import { ChatbotDock } from '@/features/chatbot'

export default function App() {
  return (
    // 캔버스는 n-25, 카드 면에만 순백(n-0)을 쓴다 (design-system.md §7-1).
    <div className="min-h-screen bg-n-25 text-navy">
      {/*
        앱이 그리는 것 전부를 하나의 바운더리로 감싼다. 헤더까지 안에 두는 것은 헤더가
        던져도 백지가 되기 때문이다 — 대신 폴백이 헤더 자리까지 대신하므로, 폴백에는
        반드시 스스로 빠져나갈 수단(다시 시도)이 있어야 한다.
      */}
      <ErrorBoundary>
        <AppHeader />
        {/*
          화면 콘텐츠 영역은 1200px 다 (design-system.md §4). max-w-3xl(768) 이 여기서
          모든 화면을 위에서 조이고 있었다 — 안쪽에서 넓혀도 이 값에 막힌다.
          좁아야 하는 화면은 각자 max-w-read(720) 를 쓴다.
        */}
        {/*
          아래 여백이 위보다 훨씬 크다 (S15P21A503-742). 챗봇 공이 오른쪽 아래 모서리에
          `fixed` 로 떠 있어서(`CORNER_SIZE` 96 + `CORNER_GAP` 24 = 120px), 본문 맨 아래
          오른쪽에 있는 것 — 베팅 카드의 `베팅하기` 버튼 — 이 **공에 가려 눌리지 않았다.**
          더 굴릴 내용이 없으니 피할 방법도 없었다. 공 높이보다 조금 더 비워 두면 끝까지
          굴려서 버튼을 공 위로 올릴 수 있다.

          🔴 **카드를 늘린 것이 아니라 굴릴 자리를 만든 것이다** (2026-09-17 지시). `pb-36`(144)
          은 공의 120px 을 24px 넘긴 값 — `pb-32`(128) 면 8px 밖에 안 남아 여전히 아슬아슬하다.
        */}
        <main className="mx-auto max-w-content px-4 pt-6 pb-36">
          <AppRoutes />
        </main>

        {/*
          챗봇은 **`<main>` 밖이다.** 어느 화면에서나 같은 자리에 떠 있는 앱 셸의 일부라,
          안에 두면 `max-w-content`(1200) 안쪽에 갇혀 넓은 화면에서 본문 가장자리를 따라
          들어온다. 라우트가 바뀌어도 다시 마운트되지 않아 대화도 이어진다.

          바운더리 **안**에 두는 것은 다른 이유다 — 챗봇이 던져도 앱 전체가 백지가 되지
          않게 하려면 바깥이 나아 보이지만, 그러면 폴백 화면 위에 공이 그대로 떠 있게 된다.
        */}
        <ChatbotDock />
      </ErrorBoundary>
    </div>
  )
}
