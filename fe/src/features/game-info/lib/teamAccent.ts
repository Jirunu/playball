// AI 정보 영역에 구단 대표색과 엠블럼을 붙인다 (S15P21A503-655).
//
// 한 화면에서 같은 경기를 세 번 본다 — 목록에서 온 비율 바(`-646`), 선택지 카드(`-653`),
// 그리고 이 영역. 색이 갈리면 색이 알려주던 것("어느 쪽이 어느 팀인지")이 사라진다.
//
// 🔴 **`@/features/betting-events` 배럴을 거치지 않는다.** 그 배럴은 `PublicEventDetail` 을
// 내보내고, 그 컴포넌트가 이 feature 의 패널 세 개를 그린다. 배럴로 부르면
// **`betting-events ↔ game-info` 순환 import** 가 된다 (빌드 경고 + 초기화 순서 함정).
// 색표·로고표는 목록·베팅 카드가 주인이라 옮기지 않고 **순수함수만** 직접 가져온다.
// 깊은 import 를 이 파일 한 곳에 모아 두는 것이 그 대가다.
//
// 🔴 **둘 다 축약명을 받는다** (`docs/adr/0013-team-name-notation.md`). AI 사전 정보와 중계
// 응답이 주는 팀 이름이 이미 축약명(`SSG`·`키움`)이라 그대로 넣으면 된다.
//
// **모르는 이름이면 `undefined`** 다. 부르는 쪽은 지어내지 않는다 — 색은 기본 글자색·
// `bg-n-300` 으로 두고, 로고는 아무것도 그리지 않는다.
export { teamColorOf as teamAccentOf } from '@/features/betting-events/lib/teamColor'
export { teamLogoOf } from '@/features/betting-events/lib/teamLogo'
