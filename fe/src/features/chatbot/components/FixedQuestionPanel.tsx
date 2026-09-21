import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'

import type { FixedQuestionsSession } from '@/features/chatbot/hooks/useFixedQuestions'
import {
  ANSWER_PENDING_TEXT,
  greetingFor,
  MYBALL_NAME,
  NO_QUESTIONS_NOTICE,
  type ChatbotMode,
} from '@/features/chatbot/lib/copy'
import { chatbotLinkKey, chatbotLinkPath } from '@/features/chatbot/lib/linkPath'
import type { ChatbotLink } from '@/features/chatbot/model/types'

/**
 * 경기 상세 **밖**의 마이볼 창 (S15P21A503-681).
 *
 * ## `ChatPanel` 과 갈라 둔 이유
 *
 * **입력창이 없다.** 자유 질문은 경기 상세에서만 되고(근거 문서 §2), 상세 밖에서는 서버가
 * 서빙하는 고정 질문만 받는다. `-683` 이 입력창을 `disabled` 로 잠가 두었던 것은 **중간
 * 단계**였고(그 계획서 §4-1-3), 이 티켓이 예고대로 걷어냈다.
 *
 * 잠금을 유지한 채 한 컴포넌트에 두 모드를 담을 수도 있었지만, 입력창이 사라지면 두 화면이
 * 공유하는 것은 **머리말과 말풍선 모양뿐**이다. 한 파일에 두면 화면 분기가 넷에서 여덟로
 * 늘고, 읽는 사람이 매 줄마다 *"이건 어느 화면 것인가"* 를 판정해야 한다.
 *
 * ## 🔴 질문 목록은 하단 고정이 아니라 **대화 흐름의 끝**에 있다
 *
 * 처음에는 입력창이 있던 자리(하단 고정 블록)에 칩을 깔았는데, 질문 다섯이 **네 줄로 감싸며
 * 패널의 절반**을 먹었다 — 대화창인데 메뉴판이 대화보다 컸다. 지금은 말풍선 아래에 이어
 * 붙고, **첫 답변이 오면 한 번 저절로 접힌다**(`useFixedQuestions`).
 *
 * 답변이 올 때마다 맨 아래로 스크롤하므로 **접힘/펼침 어느 쪽이든 답변 바로 밑에 보인다** —
 * 하단 고정을 포기해도 손에 닿는 거리가 달라지지 않는다.
 *
 * ## 상태는 `ChatbotDock` 이 들고 있다
 *
 * 🔴 **이 컴포넌트는 창을 닫으면 언마운트된다.** 답변을 여기에 담으면 창을 닫았다 여는
 * 것만으로 사라진다 — 그래서 `useFixedQuestions` 를 `Dock` 이 부르고 세션을 내려받는다.
 */
export default function FixedQuestionPanel({
  session,
  mode,
  onClose,
  titleId,
}: {
  session: FixedQuestionsSession
  /**
   * 인사말을 가른다 (S15P21A503-799).
   *
   * 🔴 **박아 두지 않는다.** 전에는 `greetingFor({ onEventDetail: false })` 였는데, 이 창이
   * **경기 상세에서도 열리게 되면서**(붙은 경기가 없는 이벤트) 그대로 두면 상세를 보고 있는
   * 사람에게 *"경기 기록은 경기 상세에서 물어볼 수 있어요"* 라고 말한다 — 이미 거기 있다.
   *
   * 판정은 `ChatbotDock` 이 이미 했다. 패널이 다시 하지 않는다.
   */
  mode: Extract<ChatbotMode, 'noGame' | 'fixed'>
  onClose: () => void
  titleId: string
}) {
  const navigate = useNavigate()
  const logEndRef = useRef<HTMLDivElement>(null)

  const {
    questions,
    isLoadingQuestions,
    questionsError,
    canRetryQuestions,
    reloadQuestions,
    entries,
    isAnswering,
    answerError,
    canRetryAnswer,
    ask,
    retryAnswer,
    clearConversation,
    isQuestionListOpen,
    toggleQuestionList,
  } = session

  /** 지울 것이 있을 때만 버튼을 낸다. 눌러도 아무 일이 없는 버튼을 두지 않는다. */
  const hasConversation = entries.length > 0 || answerError !== null

  /*
    새 말풍선이 생기면 아래로 따라간다. `scrollIntoView` 가 아니라 컨테이너만 굴리는 것은,
    전자가 **페이지 전체를 함께 스크롤**해 버려 랜딩에서 캐릭터가 화면 밖으로 밀려나기
    때문이다 (`ChatPanel` 과 같은 이유).

    🔴 **`isQuestionListOpen` 도 본다.** 질문 목록이 대화 끝에 붙어 있어서, 펼치면 늘어난
    만큼 아래로 밀려 **방금 편 목록이 화면 밖에 남는다.**
  */
  useEffect(() => {
    const end = logEndRef.current
    const log = end?.parentElement
    if (log) log.scrollTop = log.scrollHeight
  }, [entries, isAnswering, answerError, isQuestionListOpen])

  /*
    버튼을 누르면 이동하고 **창을 닫는다.** 열어 둔 채 이동하면 도착한 화면 위에 방금 읽은
    답변이 그대로 떠 있어, 눌린 것인지 아닌지가 화면에서 드러나지 않는다. 답변은 세션에
    남아 있어 다시 열면 그대로다.
  */
  const goTo = (link: ChatbotLink) => {
    navigate(chatbotLinkPath(link))
    onClose()
  }

  return (
    <div className="flex max-h-[70vh] w-[344px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg bg-n-0 shadow-overlay">
      {/*
        🔴 **네이비인 것은 안 고친 것이 아니라 고른 것이다** (S15P21A503-778). 경기 상세의
        `ChatPanel` 이 `bg-lime` 이고 이 창이 기본색을 지킨다 — 두 창은 한 번에 하나만 열려서
        **기억으로** 구분되어야 하는데, 더 자주 열리는 쪽(경기 상세를 뺀 모든 화면)이 기본색을
        갖는 편이 맞다. **두 헤더를 "통일" 하지 않는다** — 다른 것이 이 티켓의 목적이다.
      */}
      <header className="flex items-center gap-2 bg-navy px-4 py-3 text-n-0">
        <h2 className="text-h5" id={titleId}>
          {MYBALL_NAME}
        </h2>

        {/*
          🔴 **이 버튼은 고정 질문 패널에만 있다.** 경기 상세의 `ChatPanel` 에 같은 버튼을
          달면 **지운 척하는 버튼**이 된다 — AI 는 세션 키로 최근 6턴을 서버에 들고 있어서
          화면을 비워도 기억한다(`useChatSession` 머리말 · S15P21A503-616). 고정 질문은
          서버가 기억하는 것이 없어 화면을 비우면 실제로 아무것도 남지 않는다.
        */}
        {hasConversation ? (
          <button
            className="ml-auto rounded-sm px-2 py-1 text-body-sm text-n-200 outline-none hover:bg-n-0/12 hover:text-n-0 focus-visible:ring-3 focus-visible:ring-lime"
            onClick={clearConversation}
            type="button"
          >
            대화 지우기
          </button>
        ) : null}

        <button
          aria-label="대화창 닫기"
          className={`rounded-sm px-2 text-n-200 outline-none hover:bg-n-0/12 hover:text-n-0 focus-visible:ring-3 focus-visible:ring-lime ${hasConversation ? '' : 'ml-auto'}`}
          onClick={onClose}
          type="button"
        >
          {/* 장식이라 감춘다. 이름은 aria-label 이 준다. */}
          <span aria-hidden="true" className="text-h4 leading-none">
            ×
          </span>
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {/*
          `aria-live` 는 **말풍선에만** 건다. 질문 목록까지 묶으면 접었다 펼 때마다 낭독기가
          다섯 줄을 다시 읽는다 — 사용자가 직접 누른 조작이라 알려 줄 이유가 없다.
        */}
        <ul aria-live="polite" className="flex flex-col gap-3">
          {/* 인사는 목록의 첫 줄이다. 별도 블록으로 두면 스크린리더가 대화 밖으로 읽는다. */}
          <li className="max-w-[86%] self-start rounded-md rounded-bl-sm bg-n-50 px-3.5 py-2.5 text-body-sm whitespace-pre-line text-navy">
            {greetingFor(mode)}
          </li>

          {entries.map((entry) =>
            entry.kind === 'question' ? (
              <li
                className="max-w-[86%] self-end rounded-md rounded-br-sm bg-navy px-3.5 py-2.5 text-body-sm text-n-0"
                key={entry.key}
              >
                {entry.label}
              </li>
            ) : (
              <li className="max-w-[86%] self-start" key={entry.key}>
                <p className="rounded-md rounded-bl-sm bg-n-50 px-3.5 py-2.5 text-body-sm text-navy">
                  {entry.text}
                </p>
                {/*
                  🔴 **받은 순서대로 전부 그린다.** 최대 6개다 — 마감 임박순 5개에 목록 화면
                  버튼이 하나 더 붙는다(S15P21A503-676). 첫 원소만 그리면 나머지를 조용히
                  버린다. `label` 은 서버가 30자에서 잘라서 주므로 여기서 다시 자르지 않는다.

                  **테두리를 남겨 질문 칩과 구분한다** — 이쪽은 "가는 버튼", 아래 질문 칩은
                  "묻는 버튼" 이다. 둘이 같은 무게로 보이면 무엇이 이동인지 알 수 없다.
                */}
                {entry.links.length === 0 ? null : (
                  <div className="mt-1.5 flex flex-col items-start gap-1.5">
                    {entry.links.map((link) => (
                      <button
                        className="max-w-full truncate rounded-full border border-navy px-3 py-1 text-body-sm font-medium text-navy outline-none hover:bg-n-25 focus-visible:ring-3 focus-visible:ring-navy"
                        key={chatbotLinkKey(link)}
                        onClick={() => {
                          goTo(link)
                        }}
                        type="button"
                      >
                        {link.label}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            ),
          )}

          {isAnswering ? (
            <li className="self-start rounded-md rounded-bl-sm bg-n-50 px-3.5 py-2.5 text-body-sm text-n-400">
              <span className="sr-only">답변을 기다리는 중</span>
              <span aria-hidden="true">{ANSWER_PENDING_TEXT}</span>
            </li>
          ) : null}

          {answerError !== null ? (
            <li className="self-start rounded-md bg-failed-bg px-3.5 py-2.5 text-body-sm text-failed">
              <p>{answerError.message}</p>
              {canRetryAnswer ? (
                <button
                  className="mt-2 rounded-sm font-medium underline outline-none focus-visible:ring-3 focus-visible:ring-navy"
                  onClick={retryAnswer}
                  type="button"
                >
                  다시 시도
                </button>
              ) : null}
              {/* 문의할 때 쓸 번호. 서버가 준 경우에만 있다. */}
              {answerError.requestId === undefined ? null : (
                <p className="mt-1 text-n-400">오류 번호 {answerError.requestId}</p>
              )}
            </li>
          ) : null}
        </ul>

        {/* 질문 고르기 — 대화가 끝나는 자리에 이어 붙는다(머리말 참고). */}
        <div className="mt-3">
          {questionsError !== null ? (
            <div className="text-body-sm text-failed">
              <p>{questionsError.message}</p>
              {canRetryQuestions ? (
                <button
                  className="mt-1 rounded-sm font-medium underline outline-none focus-visible:ring-3 focus-visible:ring-navy"
                  onClick={reloadQuestions}
                  type="button"
                >
                  다시 시도
                </button>
              ) : null}
            </div>
          ) : isLoadingQuestions ? (
            <p className="text-body-sm text-n-400">질문을 불러오는 중이에요…</p>
          ) : questions !== null && questions.length === 0 ? (
            /*
              🔴 빈 목록은 **정상 응답**이다. 오류로 그리면 고장으로 읽히고, 아무것도 안 그리면
              빈 상자가 된다.
            */
            <p className="text-body-sm text-n-400">{NO_QUESTIONS_NOTICE}</p>
          ) : (
            <>
              <button
                aria-expanded={isQuestionListOpen}
                className="flex items-center gap-1 rounded-sm text-body-sm font-medium text-navy-l1 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy"
                onClick={toggleQuestionList}
                type="button"
              >
                {isQuestionListOpen ? '질문 접기' : '질문 고르기'}
                {/* 장식. 상태는 aria-expanded 가 전한다. */}
                <span aria-hidden="true" className="text-[0.625rem] leading-none">
                  {isQuestionListOpen ? '▲' : '▼'}
                </span>
              </button>

              {isQuestionListOpen ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {(questions ?? []).map((question) => (
                    <button
                      className="rounded-full bg-n-25 px-3 py-1.5 text-body-sm text-navy-l1 outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy disabled:opacity-50"
                      /*
                        답을 기다리는 동안 전부 잠근다. 두 질문이 겹쳐 나가면 답이 순서 없이
                        붙어 어느 질문의 답인지 알 수 없게 된다.
                      */
                      disabled={isAnswering}
                      key={question.id}
                      onClick={() => {
                        ask(question)
                      }}
                      type="button"
                    >
                      {question.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </div>
        <div ref={logEndRef} />
      </div>
    </div>
  )
}
