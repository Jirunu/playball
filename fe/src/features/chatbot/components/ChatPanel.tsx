import { useEffect, useRef, useState } from 'react'

import { greetingFor, MYBALL_NAME } from '@/features/chatbot/lib/copy'
import type { ChatSession } from '@/features/chatbot/hooks/useChatSession'
import { QUESTION_MAX_LENGTH } from '@/features/game-info'

/**
 * 마이볼 대화창 — **경기 상세 전용** (S15P21A503-681).
 *
 * ## 화면마다 창이 다르다
 *
 * **자유 입력과 고정 질문은 겹치지 않는다.** 근거 문서(`fe/docs/chatbot-screen-modes.md` §2)가
 * 각 화면이 정확히 한 가지만 하도록 갈라 두었다.
 *
 * | | 경기 상세 | 그 밖의 화면 |
 * |---|---|---|
 * | 자유 입력 | O — AI 서버까지 간다 | **X — 입력창 자체가 없다** |
 * | 고정 질문 | **X** | O — `FixedQuestionPanel` |
 * | 상단 바 | **`bg-lime`** | `bg-navy` |
 *
 * 🔴 **`-683` 의 `disabled` 잠금을 걷어냈다.** 그때는 상세 밖에서 쓸 패널이 없어 같은 창을
 * 잠가서 썼고, 그 계획서 §4-1-3 이 *"최종 모습은 입력창 잠금이 아니라 입력창 없음"* 이라고
 * 예고해 두었다. 이제 `ChatbotDock` 이 화면에 따라 **다른 컴포넌트**를 고르므로, 이 창은
 * 자유 입력만 신경 쓰면 된다 — `screen` prop 도 필요 없어졌다.
 *
 * ## 상단 바가 라임인 이유 (S15P21A503-778)
 *
 * **두 창은 절대 나란히 뜨지 않는다** — 한 번에 하나만 열린다. 그래서 어느 창인지는 옆에
 * 놓고 비교해서가 아니라 **기억으로** 판정된다. 같은 네이비 계열 안에서 한 단계 밝히는 안
 * (`navy-l1`)은 면-면 대비가 **1.88** 뿐이라 그 판정을 겨우 해낸다. 라임은 그 실패 모드가
 * 없다 (2026-09-18 담당자 결정, [계획서](../../../../docs/plan/frontend/S15P21A503-778-chatbot-panel-header-color.md) §3).
 *
 * 🔴 **라임 위에서는 글자·호버·포커스가 전부 따라 바뀐다.** 색 한 칸만 바꾸면 조용히 셋이
 * 깨진다 — 특히 `focus-visible:ring-lime` 은 라임 바탕에서 **대비 1.00 으로 사라진다.**
 *
 * | | `navy` 바에서 | `lime` 바에서 |
 * |---|---|---|
 * | 제목·닫기 글자 | `text-n-0` 12.27 | **`text-navy` 10.53** — 흰 글자는 1.17 로 §7-14 금지 |
 * | 호버 배경 | `bg-n-0/12` (면-면 1.43) | **`bg-navy/20`** (1.44) — 흰색을 얹으면 더 밝아져 안 보인다 |
 * | 포커스 링 | `ring-lime` 10.5 | **`ring-navy`** 10.53 — `ring-lime` 은 **1.00** |
 *
 * ⚠️ **아래 `보내기` 버튼도 라임이라 이 창에는 라임 면이 둘이다.** `LoginInvitePanel` 주석의
 * *"화면에 라임 면은 하나뿐"* 과 어긋난다. 디자인 시스템 §6 의 강제 규칙은 **accent
 * *버튼* 1개**여서 위반은 아니고(바는 버튼이 아니다), 티켓 범위가 상단 바라 버튼은 그대로
 * 뒀다. 눈에 거슬리면 보내기를 primary(`bg-navy` + `text-n-0`)로 내리면 된다 — 한 줄이다.
 */
export default function ChatPanel({
  session,
  onClose,
  titleId,
}: {
  session: ChatSession
  onClose: () => void
  titleId: string
}) {
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const logEndRef = useRef<HTMLDivElement>(null)

  const { messages, isAsking, error, canRetry, ask, retry } = session

  // 열리면 바로 쓸 수 있게 한다. 창을 연 사람은 물어보려고 연 것이다.
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  /*
    새 말풍선이 생기면 아래로 따라간다. `scrollIntoView` 가 아니라 컨테이너만 굴리는 것은,
    전자가 **페이지 전체를 함께 스크롤**해 버려 랜딩에서 캐릭터가 화면 밖으로 밀려나기
    때문이다.
  */
  useEffect(() => {
    const end = logEndRef.current
    const log = end?.parentElement
    if (log) log.scrollTop = log.scrollHeight
  }, [messages, isAsking, error])

  const submit = () => {
    ask(draft)
    setDraft('')
  }

  const isAtLimit = draft.length >= QUESTION_MAX_LENGTH

  return (
    <div className="flex max-h-[70vh] w-[344px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg bg-n-0 shadow-overlay">
      <header className="flex items-center gap-2 bg-lime px-4 py-3 text-navy">
        <h2 className="text-h5" id={titleId}>
          {MYBALL_NAME}
        </h2>
        <button
          aria-label="대화창 닫기"
          className="ml-auto rounded-sm px-2 outline-none hover:bg-navy/20 focus-visible:ring-3 focus-visible:ring-navy"
          onClick={onClose}
          type="button"
        >
          {/* 장식이라 감춘다. 이름은 aria-label 이 준다. */}
          <span aria-hidden="true" className="text-h4 leading-none">
            ×
          </span>
        </button>
      </header>

      {/*
        `aria-live="polite"` 로 새 답변을 읽어 준다. `assertive` 가 아닌 이유는 사용자가
        직접 물어서 온 답이라 하던 일을 끊을 이유가 없어서다.
      */}
      <div aria-live="polite" className="flex-1 overflow-y-auto px-4 py-4">
        <ul className="flex flex-col gap-3">
          {/* 인사는 목록의 첫 줄이다. 별도 블록으로 두면 스크린리더가 대화 밖으로 읽는다. */}
          <li className="max-w-[86%] self-start rounded-md rounded-bl-sm bg-n-50 px-3.5 py-2.5 text-body-sm whitespace-pre-line text-navy">
            {greetingFor('free')}
          </li>

          {messages.map((message) =>
            message.author === 'user' ? (
              <li
                className="max-w-[86%] self-end rounded-md rounded-br-sm bg-navy px-3.5 py-2.5 text-body-sm text-n-0"
                key={message.id}
              >
                {message.text}
              </li>
            ) : (
              <li className="max-w-[86%] self-start" key={message.id}>
                <p className="rounded-md rounded-bl-sm bg-n-50 px-3.5 py-2.5 text-body-sm text-navy">
                  {message.text}
                </p>
                {/*
                  🔴 **가드레일 응답을 오류처럼 보이게 하지 않는다.** 이건 고장이 아니라
                  "답하지 않기로 한 것" 이다. 표시가 없으면 사용자는 AI 가 모른다고 읽고
                  같은 질문을 말만 바꿔 계속 시도한다.
                */}
                {message.isGuardrailTriggered === true ? (
                  <p className="mt-1.5 text-body-sm text-n-400">
                    예측과 추천은 답하지 않아요. 기록과 일정은 얼마든지 물어보세요.
                  </p>
                ) : null}
              </li>
            ),
          )}

          {isAsking ? (
            /*
              로딩을 반드시 보여준다 — 실서버 응답이 **5초 안팎**이라 없으면 눌리지 않은
              줄 알고 다시 누른다.
            */
            <li className="self-start rounded-md rounded-bl-sm bg-n-50 px-3.5 py-2.5 text-body-sm text-n-400">
              <span className="sr-only">답변을 기다리는 중</span>
              <span aria-hidden="true">답변을 쓰는 중이에요…</span>
            </li>
          ) : null}

          {error !== null ? (
            <li className="self-start rounded-md bg-failed-bg px-3.5 py-2.5 text-body-sm text-failed">
              <p>{error.message}</p>
              {canRetry ? (
                <button
                  className="mt-2 rounded-sm font-medium underline outline-none focus-visible:ring-3 focus-visible:ring-navy"
                  onClick={retry}
                  type="button"
                >
                  다시 시도
                </button>
              ) : null}
            </li>
          ) : null}
        </ul>
        <div ref={logEndRef} />
      </div>

      <form
        className="border-t border-n-100 p-3"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="flex gap-2">
          <label className="sr-only" htmlFor="myball-input">
            {MYBALL_NAME}에게 질문하기
          </label>
          <input
            autoComplete="off"
            className="min-w-0 flex-1 rounded-md border border-n-100 bg-n-25 px-3.5 py-2.5 text-body-sm text-navy outline-none focus-visible:ring-3 focus-visible:ring-navy disabled:opacity-50"
            id="myball-input"
            /*
              BE `@Length(1, 50)` · AI 가드레일과 같은 값 (S15P21A503-859).

              🔴 **`maxLength` 만으로는 새는 경로가 있다.** 이 속성은 사용자의 키 입력과
              붙여넣기만 막고 **값을 직접 써 넣는 경로는 막지 않는데, 한글 IME 의 조합 중인
              글자가 바로 그 경로로 들어온다.** 그러면 `onChange` 가 51자를 들고 오고,
              `value={draft}` 가 그 51자를 도로 써 넣어 화면에 남는다 (실측 확인).

              그래서 **상태에서 한 번 더 자른다.** `maxLength` 도 함께 남긴다 — 평범한
              타이핑·붙여넣기는 브라우저가 막는 편이 커서가 덜 튄다.
            */
            maxLength={QUESTION_MAX_LENGTH}
            onChange={(event) => {
              setDraft(event.target.value.slice(0, QUESTION_MAX_LENGTH))
            }}
            placeholder="무엇이 궁금하세요?"
            ref={inputRef}
            value={draft}
          />
          {/*
            비어 있거나 요청 중이면 잠근다. 잠그지 않으면 연타 한 번이 LLM 호출 두 번이고
            요금도 두 번이다 (`useChatSession` 이 ref 로 한 번 더 막는다).
          */}
          <button
            className="rounded-md bg-lime px-4 py-2.5 text-body-sm font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:opacity-50"
            disabled={isAsking || draft.trim() === ''}
            type="submit"
          >
            보내기
          </button>
        </div>

        {/*
          🔴 **상한을 알려 줄 수 있는 자리가 여기뿐이다.** 넘겨 보내면 BE 가 400 을 주지만
          그 봉투의 `message` 는 `입력값이 올바르지 않습니다.` 이고, 길이를 말해 주는 문구는
          `details` 안에 있어 화면까지 오지 않는다 (`errorView.ts` 는 `message` 만 읽는다).

          상한에 닿으면 **색이 아니라 문구**로 알린다 — 색만으로 상태를 전달하지 않는다
          (`AGENTS.md`).
        */}
        <p className="mt-2 text-right text-body-sm text-n-400">
          {draft.length} / {QUESTION_MAX_LENGTH}
          {isAtLimit ? ' · 더 입력할 수 없어요' : null}
        </p>

        {/*
          카운터 자체는 조용한 글이다. 매 타자마다 읽히면 시끄러워서 live 로 두지 않고,
          **상한에 닿는 순간만** 한 번 알린다.
        */}
        <span aria-live="polite" className="sr-only">
          {isAtLimit
            ? `질문은 ${QUESTION_MAX_LENGTH}자까지 쓸 수 있어요. 더 입력할 수 없어요.`
            : ''}
        </span>
      </form>
    </div>
  )
}
