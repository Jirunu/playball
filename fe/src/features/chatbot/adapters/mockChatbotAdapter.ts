import { ApiError } from '@/app/api/client'
import type { ChatbotAdapter } from '@/features/chatbot/adapters/chatbotAdapterPort'
import { parseChatbotAnswer, parseFixedQuestions } from '@/features/chatbot/api/chatbotApi'
import type { ChatbotAnswer, FixedQuestion } from '@/features/chatbot/model/types'

const LATENCY_MS = 200

/**
 * 🔴 **재현할 장면을 이 한 줄로 고른다.** 개발 중에 값을 바꿔 쓴다 (S15P21A503-681 완료 기준 ④).
 *
 * | 값 | 무엇이 보이나 |
 * |---|---|
 * | `'success'` | 질문 다섯. 버튼이 1개인 답변과 **6개**인 답변, 0건 문장이 모두 나온다 |
 * | `'empty'` | 목록이 빈 배열 — 패널이 빈 상자가 아니라 안내를 보여주는지 확인한다 |
 * | `'error'` | 목록은 500, 답변은 **재시도 가능한** 502 |
 *
 * **env 키로 만들지 않았다.** `VITE_` 키 하나는 `fe/.env.example` · `fe/Dockerfile` ·
 * `infra/compose/fe.build.args` 세 곳 등록을 끌고 오는데(S15P21A503-508 · -523), 이건 개발
 * 중에만 쓰는 스위치다.
 */
const MOCK_SCENARIO: 'success' | 'empty' | 'error' = 'success'

/**
 * 고정 질문 목업.
 *
 * **같은 파서를 거친다** — 목업이 파서를 우회하면 연동 시점에 검증되지 않은 모양으로 붙는다.
 *
 * 🔴 **문장과 링크를 실서버와 같은 모양으로 맞춰 두었다.** 답변 문장은 `chatbot.service.ts` 의
 * 템플릿, 안내형 둘은 `chatbot.questions.ts` 의 상수와 글자까지 같다. 다르게 두면 목업으로
 * 화면을 짜 놓고 `http` 로 바꾼 뒤에야 말줄임·줄바꿈이 어긋나는 것을 본다.
 */
const QUESTIONS: unknown = {
  questions: [
    { id: 'charge-howto', label: '포인트 어떻게 충전해?' },
    { id: 'mileage-usage', label: '마일리지 어디에 써?' },
    { id: 'my-bets', label: '내가 건 베팅 어떻게 됐어?' },
    { id: 'open-events', label: '지금 열린 경기 뭐 있어?' },
    { id: 'open-raffles', label: '응모할 수 있는 거 있어?' },
  ],
}

const ANSWERS: Record<string, unknown> = {
  'charge-howto': {
    answer: '포인트는 충전 화면에서 채울 수 있어요. 충전한 포인트로 경기 예측에 참여할 수 있어요.',
    links: [{ label: '충전하러 가기', to: '/charge' }],
  },
  'mileage-usage': {
    answer: '마일리지는 응모 이벤트 참여에 쓸 수 있어요. 포인트와 달리 인출은 되지 않아요.',
    links: [{ label: '응모 이벤트 보러 가기', to: '/raffles' }],
  },
  // 두 숫자가 모두 0 이 아닌 쪽. 0건 분기는 실서버에서 `user02` 로 본다.
  'my-bets': {
    answer: '진행 중인 예측이 2건, 수령하지 않은 정산금이 1건 있어요.',
    links: [{ label: '내 참가 내역 보기', to: '/account/bets' }],
  },
  /*
    🔴 **버튼이 6개인 경우다.** 마감 임박순 5개 + `경기 전체 보기` — 화면이 첫 원소만 그리면
    여기서 드러난다. 제목 하나는 30자에서 잘린 모양(`…`)을 일부러 섞었다.
  */
  'open-events': {
    answer: '지금 참여할 수 있는 경기가 7개 있어요.',
    links: [
      { label: '두산 베어스 vs LG 트윈스', to: '/events/58' },
      { label: 'SSG 랜더스 vs 키움 히어로즈', to: '/events/57' },
      { label: '삼성 라이온즈 vs KIA 타이거즈', to: '/events/56' },
      { label: 'NC 다이노스 vs KT 위즈 9월 정규시즌 마지막 맞…', to: '/events/55' },
      { label: '롯데 자이언츠 vs 한화 이글스', to: '/events/54' },
      { label: '경기 전체 보기', to: '/events' },
    ],
  },
  // 0건 문장. 버튼은 목록 화면 하나만 남는다.
  'open-raffles': {
    answer: '지금은 응모할 수 있는 이벤트가 없어요.',
    links: [{ label: '응모 이벤트 보러 가기', to: '/raffles' }],
  },
}

function delay(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LATENCY_MS)
  })
}

export class MockChatbotAdapter implements ChatbotAdapter {
  async listQuestions(): Promise<FixedQuestion[]> {
    await delay()

    // 500 은 재시도 가능이다(`isRetryableError`). 화면에 `다시 시도` 가 뜬다.
    if (MOCK_SCENARIO === 'error') {
      throw new ApiError('INTERNAL_ERROR', 500, '질문 목록을 불러오지 못했습니다.')
    }
    if (MOCK_SCENARIO === 'empty') return parseFixedQuestions({ questions: [] })

    return parseFixedQuestions(QUESTIONS)
  }

  async getAnswer(questionId: string): Promise<ChatbotAnswer> {
    await delay()

    if (MOCK_SCENARIO === 'error') {
      throw new ApiError('AI_UNAVAILABLE', 502, '답변을 받지 못했습니다.')
    }

    const seed = ANSWERS[questionId]
    /*
      실서버가 목록 밖의 id 에 400 을 주는 것과 같은 자리다. 화면은 목록에서 받은 id 만
      넘기므로 정상 경로에서는 나지 않는다 — 목록과 답변 씨앗이 어긋났을 때 조용히 빈
      말풍선이 뜨는 것을 막는다.
    */
    if (seed === undefined) {
      throw new ApiError('VALIDATION_FAILED', 400, '알 수 없는 질문입니다.')
    }

    return parseChatbotAnswer(seed)
  }
}
