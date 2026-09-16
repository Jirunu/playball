/**
 * KBO 10개 구단의 대표색 (S15P21A503-646).
 *
 * 목록 카드의 비율 바가 이 색으로 칸을 채운다. 그 전에는 왼쪽이 연네이비 · 오른쪽이 회색
 * 이라 **카드를 열 장 늘어놓아도 색이 아무것도 알려주지 않았다** — 어느 팀 칸인지는 글자를
 * 읽어야만 알 수 있었다.
 *
 * 디자인 시스템이 이 방향을 이미 허용한다 — 브랜드 라임이 10개 구단 어느 색과도 겹치지
 * 않아(최근접 SSG 골드 ΔE 30.4) 구단 원색을 그대로 써도 브랜드와 충돌하지 않는다
 * (`fe/docs/conventions/design-system.md` §구단 컬러).
 *
 * ## 흰 글씨 대비 (WCAG AA 본문 4.5:1)
 *
 * 칸 안의 글자는 흰색이다. 실측값은 아래와 같다 — **다시 재지 않아도 되도록 적어 둔다.**
 *
 * ⚠️ **이 표만 정식명이다.** 사람이 읽는 표라 열쇠와 무관하다 (S15P21A503-684).
 *
 * | 구단 | 대비 | | 구단 | 대비 |
 * |---|---|---|---|---|
 * | KT 위즈 | 21.00 | | NC 다이노스 | 7.80 |
 * | 두산 베어스 | 16.93 | | LG 트윈스 | 6.17 |
 * | 롯데 자이언츠 | 16.54 | | SSG 랜더스 | 5.64 |
 * | 키움 히어로즈 | 14.61 | | KIA 타이거즈 | 4.64 |
 * | 삼성 라이온즈 | 8.21 | | **한화 이글스** | **3.37** |
 *
 * 🔴 **한화 이글스만 AA 미달이다(3.37).** 그럼에도 원색을 유지한다 (2026-09-16 결정) —
 * 브랜드 정확도를 택했다. 네이비 글씨로 바꿔도 3.64 라 어차피 미달이고, `text-body-sm`
 * (14px)은 AA large text 예외에 해당하지 않아 **글자색으로는 풀 수 없는 문제**다. 색을
 * 어둡게(`#D64100` → 4.55) 하면 통과하지만 그건 구단 색이 아니게 된다.
 *
 * 색이 유일한 전달 수단이 아니라는 점이 근거다 — 칸 안에 팀 이름이 글자로 같이 있다.
 *
 * ⚠️ **KIA 는 4.64 로 여유가 없다.** 색을 한 단계만 밝히면 바로 미달로 떨어진다.
 *
 * ## 값의 출처
 *
 * LG · 두산은 구단 로고 이미지에서 직접 뽑았고, 나머지 8팀은 공개 통용값이다.
 * ⚠️ **공식 가이드라인 대조가 필요하다** (특히 네이비 4구단 — 두산 · 롯데 · NC · 삼성).
 * 디자인 시스템이 달아 둔 경고를 그대로 이어받는다.
 *
 * ## `index.css` 의 `@theme` 에 넣지 않는 이유
 *
 * 구단색은 **브랜드 팔레트가 아니라 데이터**다. 우리가 고르는 색이 아니라 구단이 이미 가진
 * 색이고, 팀이 바뀌면 같이 바뀐다. 10개가 전부 디자인 토큰이 되면 토큰 목록이 데이터로
 * 오염된다.
 */
import { KBO_TEAMS } from '@/features/betting-events/model/types'

/**
 * 색표의 열쇠. `KBO_TEAMS` 의 `value`(축약명) 유니온이다.
 *
 * 🔴 **축약명이 열쇠인 것은 저장소 전체의 규칙이다** — 기능(저장·조회·매칭·키)은 축약명,
 * 정식명은 표시에만 (`docs/adr/0013-team-name-notation.md`). 구단 색 조회는 조회 층이다.
 *
 * 처음에는 정식명(`'한화 이글스'`)으로 짰다가 **실서버에서 색이 한 칸도 안 칠해졌다**
 * (S15P21A503-684). BE 생성 워커가 만드는 라벨은 `game.awayTeam`·`homeTeam` 을 그대로 쓴
 * 축약명(`'두산'`)이라 열쇠가 안 맞았다. 목업 라벨만 정식명이어서 로컬에서는 멀쩡해 보였다.
 *
 * 🔴 이 타입으로 묶는 이유는 **빠뜨림을 타입 검사가 잡게** 하기 위해서다. 팀이 늘거나
 * 이름이 바뀌면 `TEAM_COLORS` 에서 먼저 에러가 난다 — 안 그러면 새 팀 칸만 조용히
 * 회색으로 나오고 아무도 모른다.
 */
type KboTeamCode = (typeof KBO_TEAMS)[number]['value']

const TEAM_COLORS: Record<KboTeamCode, string> = {
  한화: '#FC4E00',
  롯데: '#041E42',
  두산: '#1A1B2E',
  LG: '#C40037',
  삼성: '#074CA1',
  KIA: '#EA0029',
  SSG: '#CE0E2D',
  KT: '#000000',
  NC: '#315288',
  키움: '#570514',
}

/**
 * 팀 이름으로 대표색을 찾는다.
 *
 * **모르는 이름에는 `undefined` 를 준다.** 선택지 라벨은 관리자가 자유 입력할 수 있는 값이라
 * (`teamNameOf` 주석 참고) 표에 없는 이름이 올 수 있다. 그때 **색을 지어내지 않는다** —
 * 폴백은 부르는 쪽이 고른다. 여기는 화면을 모른다.
 *
 * ⚠️ **정식명 라벨(`두산 베어스`)은 색이 없다.** 관리자 수동 생성분이 그렇게 될 수 있고,
 * ADR-0013 이 감수한 한계다 — 제목이 온체인 메타데이터 해시의 입력이라 만들어진 이벤트의
 * 표기를 나중에 고칠 수 없다. 두 표기를 다 받아 주면 "어느 쪽이 정답인지" 가 흐려진다.
 *
 * @param teamName `teamNameOf(option.label)` 의 결과 (`두산 승` → `두산`)
 */
export function teamColorOf(teamName: string): string | undefined {
  return Object.hasOwn(TEAM_COLORS, teamName) ? TEAM_COLORS[teamName as KboTeamCode] : undefined
}

/**
 * 짧은 이름으로도 대표색을 찾는다 (S15P21A503-655).
 *
 * AI 사전 정보와 중계 응답은 구단명 **앞부분만** 준다 — `SSG`·`키움`·`LG`. 반면
 * `teamColorOf` 가 받는 것은 선택지 라벨에서 뽑은 풀네임(`SSG 랜더스`)이다. 같은 경기를 한
 * 화면에서 세 번 보는데 베팅 카드만 구단색이고 AI 영역이 회색이면 색이 알려주던 것이 사라진다.
 *
 * **정확히 일치하는 이름을 먼저 본다** — BE·AI 가 풀네임으로 바꿔 보내도 그대로 동작한다.
 *
 * 🔴 **접두사가 두 팀 이상에 맞으면 `undefined` 다.** `K` 는 KT·KIA 양쪽에 맞는다. 하나를
 * 골라 주면 절반은 다른 팀 색이 되고, 색이 틀렸다는 것을 아무도 알려주지 않는다.
 */
export function teamColorOfShortName(name: string): string | undefined {
  const exact = teamColorOf(name)
  if (exact !== undefined) return exact

  const trimmed = name.trim()
  if (trimmed === '') return undefined

  const matched = (Object.keys(TEAM_COLORS) as KboTeamLabel[]).filter((label) =>
    label.startsWith(trimmed),
  )
  const [only] = matched
  if (matched.length !== 1 || only === undefined) return undefined

  return TEAM_COLORS[only]
}
