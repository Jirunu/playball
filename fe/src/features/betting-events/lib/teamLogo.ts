/**
 * KBO 10개 구단의 엠블럼 경로 (S15P21A503-655).
 *
 * `public/team-logos/` 에 있다. **번들에 넣지 않고 정적 파일로 둔다** — 헤더 로고
 * (`public/logo/`)·챗봇 이미지(`public/chatbot/`)와 같은 방식이고, 10개 중 화면에 뜨는 것은
 * 한 경기당 둘뿐이라 전부 번들에 싣는 것이 손해다.
 *
 * 🔴 **열쇠는 축약명이다** (`docs/adr/0013-team-name-notation.md`). 기능(저장·조회·매칭·키)은
 * 축약명, 정식명은 표시에만. 색표(`teamColor.ts`)와 같은 `KboTeamCode` 를 쓴다 — 갈라지면
 * 한 팀의 색과 로고가 서로 다른 구단을 가리킨다.
 *
 * ⚠️ **구단 엠블럼은 각 구단의 상표다.** 학습용 프로젝트 화면에 쓰는 것이고, 배포·상업적
 * 사용 전에는 사용 조건을 확인해야 한다.
 */
import type { KboTeamCode } from '@/features/betting-events/lib/teamColor'

const TEAM_LOGOS: Record<KboTeamCode, string> = {
  한화: '/team-logos/hanwha-eagles.svg',
  롯데: '/team-logos/lotte-giants.svg',
  두산: '/team-logos/doosan-bears.svg',
  LG: '/team-logos/lg-twins.png',
  삼성: '/team-logos/samsung-lions.png',
  KIA: '/team-logos/kia-tigers.png',
  SSG: '/team-logos/ssg-landers.svg',
  KT: '/team-logos/kt-wiz.svg',
  NC: '/team-logos/nc-dinos.png',
  키움: '/team-logos/kiwoom-heroes.svg',
}

/**
 * 팀 축약명의 엠블럼 경로. **모르는 이름이면 `undefined`** 다.
 *
 * 없으면 **아무것도 그리지 않는다** — 자리표시 상자를 두면 로고가 있는 팀과 없는 팀의 줄이
 * 어긋나 보이고, 그 자리에 무엇이 와야 하는지도 말해 주지 못한다.
 *
 * ⚠️ 색표와 같은 한계를 갖는다 — **정식명(`두산 베어스`)에는 로고가 없다** (ADR-0013).
 */
export function teamLogoOf(teamName: string): string | undefined {
  return Object.hasOwn(TEAM_LOGOS, teamName)
    ? TEAM_LOGOS[teamName as KboTeamCode]
    : undefined
}
