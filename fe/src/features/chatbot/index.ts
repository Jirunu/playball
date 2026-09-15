// feature 밖에서 쓰는 것만 내보낸다.

/** 앱 셸(`App.tsx`)이 한 번만 그린다. 화면마다 두지 않는다. */
export { default as ChatbotDock } from './components/ChatbotDock'

/**
 * 랜딩이 캐릭터 자리를 표시할 때 쓴다 (`HeroPrompt`).
 *
 * 상수 하나만 나가고 컴포넌트는 나가지 않는다 — 랜딩은 **자리를 비워 두기만** 하고,
 * 거기에 무엇을 놓을지는 챗봇이 정한다.
 */
export { HERO_SLOT_ID } from './hooks/useBallPlacement'
