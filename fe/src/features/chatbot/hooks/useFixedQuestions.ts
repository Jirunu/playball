import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { isRetryableError, toErrorView, type ErrorView } from '@/app/api/errorView'
import { randomUuid } from '@/app/uuid'
import { chatbotAdapter } from '@/features/chatbot/adapters/chatbotAdapter'
import { ANSWER_FAILED_FALLBACK, QUESTIONS_FAILED_FALLBACK } from '@/features/chatbot/lib/copy'
import type { ChatbotLink, FixedQuestion } from '@/features/chatbot/model/types'

/** 패널에 쌓이는 말풍선 한 개. `key` 는 목록 렌더링용이고 서버 값이 아니다. */
export type FixedQuestionEntry =
  | { kind: 'question'; key: string; label: string }
  | { kind: 'answer'; key: string; text: string; links: ChatbotLink[] }

export type FixedQuestionsSession = {
  /** `null` 이면 아직 받지 못했다. 빈 배열은 **서버가 준 답**이라 다르게 다룬다. */
  questions: FixedQuestion[] | null
  isLoadingQuestions: boolean
  questionsError: ErrorView | null
  canRetryQuestions: boolean
  reloadQuestions: () => void

  entries: FixedQuestionEntry[]
  isAnswering: boolean
  answerError: ErrorView | null
  canRetryAnswer: boolean
  ask: (question: FixedQuestion) => void
  /** 마지막 질문을 다시 보낸다. `answerError` 가 있을 때만 의미가 있다. */
  retryAnswer: () => void
  /**
   * 쌓인 말풍선을 사용자가 직접 비운다.
   *
   * 🔴 **`ChatPanel`(경기 상세)에는 이 버튼이 없고, 없는 것이 맞다.** 거기는 AI 가 세션 키
   * (`userId`+`eventId`)로 최근 6턴을 **서버에 들고 있어서**, 화면을 지워도 AI 는 기억한다
   * (`useChatSession` 머리말 · S15P21A503-616). 지운 척하는 버튼이 된다.
   *
   * 고정 질문은 **서버가 기억하는 것이 없다** — 매번 새로 조회하는 GET 둘뿐이라 화면을
   * 비우면 실제로 아무것도 남지 않는다.
   */
  clearConversation: () => void

  /** 질문 목록을 펼쳐 두었나. 첫 답변이 오면 한 번 저절로 접힌다. */
  isQuestionListOpen: boolean
  toggleQuestionList: () => void
}

/**
 * 경기 상세 **밖** 챗봇의 상태 (S15P21A503-681).
 *
 * ## `useChatSession` 과 무엇이 다른가
 *
 * | | `useChatSession` (상세) | 이 훅 (상세 밖) |
 * |---|---|---|
 * | 부르는 것 | AI 질의응답 (LLM) | 고정 질문 목록·답변 (**LLM 없음**) |
 * | 보내는 것 | 사용자가 쓴 문장 | **서버가 준 질문 id** |
 * | 비우는 기준 | `eventId` 가 바뀔 때 (S15P21A503-731) | **보는 사람이 바뀔 때** ↓ |
 *
 * ## 언제 비우나 — `-731` 이 `-681` 에게 넘긴 결정
 *
 * `-731` 계획서 §3-8 이 표까지 만들어 두 갈래를 남겼다. **답변을 `useChatSession` 의
 * `messages` 에 담으면**(가) 상세를 한 번 들렀다 나오는 것만으로 사라지고, **자기 상태로
 * 두면**(나) `-731` 의 영향을 받지 않는다. 🔴 **나를 골랐다** — *"응모할 수 있는 걸 물어봤는데
 * 경기 하나 들렀다 오니 답이 없어졌다"* 가 생기지 않아야 한다. 고정 질문의 답은 **특정 경기에
 * 묶인 내용이 아니다.**
 *
 * 대신 **비우는 기준을 하나 정한다 — 보는 사람이 바뀔 때다.**
 *
 * | 한 일 | 답변이 남나 |
 * |---|---|
 * | 창을 닫았다 연다 · 화면을 옮긴다 · 경기 상세를 들렀다 온다 | **남는다** |
 * | 새로고침 | 사라진다 (상태가 이 탭에만 있다) |
 * | 🔴 **로그아웃 · 다른 계정 로그인** | **비운다** ↓ |
 *
 * 🔴 **마지막 줄이 이 훅에서 가장 중요한 규칙이다.** `내가 건 베팅 어떻게 됐어?` 의 답에는
 * **그 사람의 진행 중·미수령 건수**가 들어 있다. `ChatbotDock` 은 로그아웃해도 언마운트되지
 * 않으므로, 비우지 않으면 **다음에 로그인한 사람이 남의 숫자를 본다.**
 *
 * 세대 번호로 **늦게 온 답변**까지 막는다 — 답을 기다리는 중에 로그아웃하면 그 응답은 떠난
 * 사람의 것이다. `useChatSession` 이 `-731` 에서 같은 장치를 쓴 이유와 같다.
 *
 * ## 목록은 창을 처음 열 때 한 번만 받는다
 *
 * `ChatbotDock` 은 **모든 화면에 상시로 떠 있다.** 마운트에서 부르면 페이지를 열 때마다
 * 요청이 하나씩 나간다. 질문 목록은 서버 상수라 탭 수명 동안 다시 받을 이유도 없고,
 * **사용자와 무관하므로 계정이 바뀌어도 그대로 둔다** — 개인 데이터는 답변 쪽에만 있다.
 *
 * @param isActive 지금 이 패널이 열려 있고 부를 수 있는 상태인가. `ChatbotDock` 이 판정한다
 *   (창이 열렸고 · 경기 상세가 아니고 · 로그인돼 있다). **비로그인에 켜면 안 된다** — 401 을
 *   받으면 `client.ts` 가 세션 만료로 해석해 로그아웃시킨다(S15P21A503-602).
 * @param viewerId 지금 보고 있는 사람. 비로그인이면 `null`. **이 값이 바뀌면 대화를 비운다.**
 */
export function useFixedQuestions(
  isActive: boolean,
  viewerId: string | null,
): FixedQuestionsSession {
  const [questions, setQuestions] = useState<FixedQuestion[] | null>(null)
  const [questionsError, setQuestionsError] = useState<ErrorView | null>(null)
  const [canRetryQuestions, setCanRetryQuestions] = useState(false)

  const [entries, setEntries] = useState<FixedQuestionEntry[]>([])
  const [isAnswering, setIsAnswering] = useState(false)
  const [answerError, setAnswerError] = useState<ErrorView | null>(null)
  const [canRetryAnswer, setCanRetryAnswer] = useState(false)
  const [isQuestionListOpen, setIsQuestionListOpen] = useState(true)

  /** 목록을 한 번이라도 요청했는가. 창을 닫았다 열어도 다시 부르지 않는다. */
  const requestedRef = useRef(false)
  /** 답변 요청이 나가 있는가. `isAnswering` 은 즉시 반영되지 않아 연타를 못 막는다. */
  const inFlightRef = useRef(false)
  /** 실패했을 때 다시 보낼 질문. 성공하면 비운다. */
  const lastQuestionRef = useRef<FixedQuestion | null>(null)
  /** 대화를 비운 횟수. 크기는 쓰지 않고 **보낼 때와 받을 때가 같은지**만 본다. */
  const generationRef = useRef(0)
  /** 첫 답변에서 한 번만 접는다. 그 뒤로는 사용자가 고른 상태를 존중한다. */
  const hasAutoCollapsedRef = useRef(false)

  /**
   * 대화를 처음 상태로 되돌린다. **질문 목록은 건드리지 않는다** — 사용자와 무관한 값이라
   * 다시 받을 이유가 없다.
   *
   * 세대를 올리는 것이 핵심이다. 답을 기다리는 중에 비우면 **그 응답은 지워진 대화의
   * 것**이라 도착해도 버려야 한다.
   */
  const resetConversation = useCallback(() => {
    generationRef.current += 1
    inFlightRef.current = false
    lastQuestionRef.current = null
    hasAutoCollapsedRef.current = false
    setEntries([])
    setIsAnswering(false)
    setAnswerError(null)
    setCanRetryAnswer(false)
    // 읽을 것이 없어졌으니 질문을 다시 펼친다 — 빈 창에 `질문 고르기` 한 줄만 남지 않게.
    setIsQuestionListOpen(true)
  }, [])

  /*
    🔴 **보는 사람이 바뀌면 대화를 비운다.** `useEffect` 가 아니라 `useLayoutEffect` 인 것은
    `-731` 과 같은 이유다 — passive effect 는 페인트 뒤에 돌고, **promise 콜백은 마이크로
    태스크라 그 틈에 끼어든다.** 세대를 늦게 올리면 떠난 사람의 답변이 방금 비운 대화창에
    혼자 붙는다.

    ⚠️ 마운트 때도 한 번 돈다. 이미 빈 상태라 아무 일도 하지 않는다.
  */
  useLayoutEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- 위 주석 참고 (`useChatSession` 과 같은 사정)
    resetConversation()
  }, [viewerId, resetConversation])

  const loadQuestions = useCallback(() => {
    chatbotAdapter
      .listQuestions()
      .then((received) => {
        setQuestions(received)
        setQuestionsError(null)
      })
      .catch((cause: unknown) => {
        setQuestionsError(toErrorView(cause, QUESTIONS_FAILED_FALLBACK))
        setCanRetryQuestions(isRetryableError(cause))
      })
  }, [])

  /*
    상태를 effect 안에서 **동기로** 건드리지 않는다. 로딩 여부는 아래에서 값으로 파생시키고
    여기서는 요청만 띄운다.
  */
  useEffect(() => {
    if (!isActive || requestedRef.current) return
    requestedRef.current = true
    loadQuestions()
  }, [isActive, loadQuestions])

  const reloadQuestions = useCallback(() => {
    setQuestionsError(null)
    setCanRetryQuestions(false)
    loadQuestions()
  }, [loadQuestions])

  const send = useCallback((question: FixedQuestion) => {
    // 보낸 시점의 세대를 잡아 둔다. 늦게 온 답은 세 갈래 모두에서 거른다.
    const generation = generationRef.current

    setIsAnswering(true)
    setAnswerError(null)
    setCanRetryAnswer(false)

    chatbotAdapter
      .getAnswer(question.id)
      .then((answer) => {
        if (generation !== generationRef.current) return
        setEntries((current) => [
          ...current,
          { kind: 'answer', key: randomUuid(), text: answer.answer, links: answer.links },
        ])
        /*
          🔴 **첫 답변에서 질문 목록을 한 번 접는다.** 질문이 다섯이면 목록이 네 줄을 차지해
          말풍선보다 커진다 — 답이 왔는데 답을 읽을 자리가 좁다. `-683` 이전의 `ChatPanel` 도
          같은 이유로 `messages.length === 0` 일 때만 칩을 그렸다.

          한 번만 접는 것은, 사용자가 다시 펼쳐 둔 것을 답변마다 도로 접으면 **내 조작이
          되돌려지기** 때문이다.
        */
        if (!hasAutoCollapsedRef.current) {
          hasAutoCollapsedRef.current = true
          setIsQuestionListOpen(false)
        }
        // 성공했으니 재시도 대상이 아니다.
        lastQuestionRef.current = null
      })
      .catch((cause: unknown) => {
        if (generation !== generationRef.current) return
        setAnswerError(toErrorView(cause, ANSWER_FAILED_FALLBACK))
        setCanRetryAnswer(isRetryableError(cause))
      })
      .finally(() => {
        if (generation !== generationRef.current) return
        inFlightRef.current = false
        setIsAnswering(false)
      })
  }, [])

  const ask = useCallback(
    (question: FixedQuestion) => {
      // 답을 기다리는 중에 다른 질문을 누르면 두 답이 순서 없이 섞여 붙는다.
      if (inFlightRef.current) return
      inFlightRef.current = true

      lastQuestionRef.current = question
      setEntries((current) => [
        ...current,
        { kind: 'question', key: randomUuid(), label: question.label },
      ])
      send(question)
    },
    [send],
  )

  /*
    재시도는 **질문 말풍선을 새로 만들지 않는다.** 이미 목록에 있으므로 다시 넣으면 같은
    질문을 두 번 누른 것처럼 보인다.
  */
  const retryAnswer = useCallback(() => {
    const question = lastQuestionRef.current
    if (question === null || inFlightRef.current) return
    inFlightRef.current = true
    send(question)
  }, [send])

  const toggleQuestionList = useCallback(() => {
    // 사용자가 직접 폈으면 그 뒤로는 자동으로 접지 않는다.
    hasAutoCollapsedRef.current = true
    setIsQuestionListOpen((open) => !open)
  }, [])

  return {
    questions,
    // 받은 것도 실패한 것도 없으면 기다리는 중이다. 별도 state 를 두지 않는다.
    isLoadingQuestions: questions === null && questionsError === null,
    questionsError,
    canRetryQuestions,
    reloadQuestions,
    entries,
    isAnswering,
    answerError,
    canRetryAnswer,
    ask,
    retryAnswer,
    clearConversation: resetConversation,
    isQuestionListOpen,
    toggleQuestionList,
  }
}
