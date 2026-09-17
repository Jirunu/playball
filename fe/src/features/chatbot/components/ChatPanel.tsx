import { useEffect, useRef, useState } from 'react'

import {
  EXAMPLE_QUESTIONS,
  greetingFor,
  INPUT_LOCKED_PLACEHOLDER,
  MYBALL_NAME,
} from '@/features/chatbot/lib/copy'
import type { ChatSession } from '@/features/chatbot/hooks/useChatSession'
import { QUESTION_MAX_LENGTH } from '@/features/game-info'

/**
 * 마이볼 대화창.
 *
 * ## 🔴 한 창이 두 가지로 산다 (S15P21A503-683)
 *
 * **자유 입력과 고정 질문은 겹치지 않는다.** 근거 문서(`fe/docs/chatbot-screen-modes.md` §2)가
 * 각 화면이 정확히 한 가지만 하도록 갈라 두었다.
 *
 * | | 경기 상세 | 그 밖의 화면 |
 * |---|---|---|
 * | 자유 입력 | O — AI 서버까지 간다 | **X** (잠근다) |
 * | 고정 질문 | **X** | O — BE 가 서빙할 것(`-681`) |
 *
 * 가르는 값은 `screen.onEventDetail` 하나다. `ChatbotDock` 이 `useMatch` 로 이미 알고 있다.
 *
 * ⚠️ **상세 밖 고정 질문은 지금 눌리지 않는다.** 서빙할 BE API(`-675`)가 아직 없다. 자리만
 * 잡아 두고 `-681` 이 서버 목록으로 갈아 끼운다.
 *
 * ## 고정 질문은 상세 밖에서 **항상** 뜬다
 *
 * 예전에는 `messages.length === 0` 조건이 하나 더 있었다 — **첫 질문을 보내면 칩이 사라진다.**
 * 대화가 쌓일수록 입력창이 밀려 내려가고, 무엇을 물어볼 수 있는지 이미 안 사람에게는 자리만
 * 차지해서였다.
 *
 * 🔴 **S15P21A503-731 이 그 조건을 죽였다.** 상세를 벗어나면 `messages` 를 비우므로 상세
 * 밖에서 대화가 쌓일 경로가 없다 — 입력창이 잠겨 있고 `useChatSession.send` 도 되돌아간다.
 * 항상 참인 항이라 지웠다. **`-681` 이 고정 질문 답변을 같은 `messages` 에 담기로 하면
 * 되살린다.**
 */
export default function ChatPanel({
  session,
  onClose,
  screen,
  titleId,
}: {
  session: ChatSession
  onClose: () => void
  /**
   * 지금 화면이 경기 상세인가. 첫 인사(S15P21A503-680)와 **자유 입력 가능 여부**
   * (S15P21A503-683)를 가른다.
   */
  screen: { onEventDetail: boolean }
  titleId: string
}) {
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const logEndRef = useRef<HTMLDivElement>(null)

  const { messages, isAsking, error, canRetry, ask, retry } = session

  /** 자유 질문을 보낼 수 있는 화면인가. 경기 상세뿐이다. */
  const canAsk = screen.onEventDetail

  // 열리면 바로 쓸 수 있게 한다. 창을 연 사람은 물어보려고 연 것이다.
  useEffect(() => {
    // 잠긴 입력창에 커서를 꽂으면 쓸 수 있는 줄 알고 타이핑하게 된다.
    if (!canAsk) return
    inputRef.current?.focus()
  }, [canAsk])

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

  return (
    <div className="flex max-h-[70vh] w-[344px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg bg-n-0 shadow-overlay">
      <header className="flex items-center gap-2 bg-navy px-4 py-3 text-n-0">
        <h2 className="text-h5" id={titleId}>
          {MYBALL_NAME}
        </h2>
        <button
          aria-label="대화창 닫기"
          className="ml-auto rounded-sm px-2 text-n-200 outline-none hover:bg-n-0/12 hover:text-n-0 focus-visible:ring-3 focus-visible:ring-lime"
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
            {greetingFor(screen)}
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
              {/* 문의할 때 쓸 번호. 서버가 준 경우에만 있다. */}
              {error.requestId === undefined ? null : (
                <p className="mt-1 text-n-400">오류 번호 {error.requestId}</p>
              )}
            </li>
          ) : null}
        </ul>
        <div ref={logEndRef} />
      </div>

      {/*
        🔴 **고정 질문은 경기 상세에 뜨지 않는다.** 거기는 자유 입력이 하는 자리다.
        `disabled` 가 항상 참인 것은 **서빙할 BE API 가 아직 없어서**다 (`-675` → `-681`).
      */}
      {!canAsk ? (
        <div className="flex flex-wrap gap-2 px-4 pb-3">
          {EXAMPLE_QUESTIONS.map((question) => (
            <button
              className="rounded-full border border-n-100 px-3.5 py-1.5 text-body-sm text-navy-l1 outline-none hover:bg-n-25 focus-visible:ring-3 focus-visible:ring-navy disabled:opacity-50"
              disabled
              key={question}
              type="button"
            >
              {question}
            </button>
          ))}
        </div>
      ) : null}

      <form
        className="flex gap-2 border-t border-n-100 p-3"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <label className="sr-only" htmlFor="myball-input">
          {MYBALL_NAME}에게 질문하기
        </label>
        <input
          autoComplete="off"
          className="min-w-0 flex-1 rounded-md border border-n-100 bg-n-25 px-3.5 py-2.5 text-body-sm text-navy outline-none focus-visible:ring-3 focus-visible:ring-navy disabled:opacity-50"
          /*
            경기 상세가 아니면 잠근다 (S15P21A503-683). 부를 경로가 없는 채로 열어 두면
            보내는 순간 실패한다 — 쓰게 해 놓고 거절하는 것보다 처음부터 막는 편이 낫다.
          */
          disabled={!canAsk}
          id="myball-input"
          /* BE `@Length(1, 1000)` 과 같은 값. 넘겨 보내면 400 이라 여기서 막는다. */
          maxLength={QUESTION_MAX_LENGTH}
          onChange={(event) => {
            setDraft(event.target.value)
          }}
          placeholder={canAsk ? '무엇이 궁금하세요?' : INPUT_LOCKED_PLACEHOLDER}
          ref={inputRef}
          value={draft}
        />
        {/*
          비어 있거나 요청 중이면 잠근다. 잠그지 않으면 연타 한 번이 LLM 호출 두 번이고
          요금도 두 번이다 (`useChatSession` 이 ref 로 한 번 더 막는다).
        */}
        <button
          className="rounded-md bg-lime px-4 py-2.5 text-body-sm font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:opacity-50"
          disabled={!canAsk || isAsking || draft.trim() === ''}
          type="submit"
        >
          보내기
        </button>
      </form>
    </div>
  )
}
