import { useEffect, useState, type ReactNode } from 'react'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { AuthGate } from '@/features/auth'
import { gameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapter'
import InfoPanel, { PanelLoginNotice, PanelNotice } from '@/features/game-info/components/InfoPanel'
import { toKeyPlayerGroups, type KeyPlayerGroup } from '@/features/game-info/lib/keyPlayerRows'
import {
  isEmptyBrief,
  NO_DATA,
  toPregameRows,
  type PregameRow,
} from '@/features/game-info/lib/pregameRows'
import { teamAccentOf, teamLogoOf } from '@/features/game-info/lib/teamAccent'
import {
  PREGAME_BRIEF_NOT_READY,
  type PregameBrief,
  type PregameLineupEntry,
  type PregameStarterAnalysis,
} from '@/features/game-info/model/types'

type PanelState =
  | { kind: 'loading' }
  | { kind: 'ready'; brief: PregameBrief; rows: PregameRow[] }
  /** 아직 안 채워졌거나 표에 쓸 값이 하나도 없다. 오류가 아니다. */
  | { kind: 'unavailable' }
  | { kind: 'error'; error: ErrorView }

/**
 * 경기 사전 정보 영역 (S15P21A503-323).
 *
 * **스스로 조회하고 자기 영역의 실패만 처리한다.** 상세 화면이 사전 정보 때문에 통째로
 * 죽으면 안 되므로 상위에서 데이터를 내려받지 않는다.
 *
 * 🔴 **승패 예측·확률·추천 문구를 넣지 않는다** (`ai/CLAUDE.md`). 여기 있는 것은 전부 이미
 * 공개된 사실이고, 판단은 사용자 몫이다.
 */
export default function PregameBriefPanel({
  eventId,
  startsCollapsed,
}: {
  eventId: string
  /** 이벤트 상태가 정한다 (S15P21A503-656) */
  startsCollapsed?: boolean
}) {
  return (
    <InfoPanel
      id="pregame-brief-title"
      title="경기 정보"
      startsCollapsed={startsCollapsed}
      note="이미 공개된 기록입니다. 승부 예측이나 추천을 제공하지 않습니다."
    >
      {/*
        🔴 **로그인한 방문자에게만 조회한다** (S15P21A503-602).

        상세 화면 자체는 공개인데 이 영역만 인증이다. 비로그인으로 부르면 401 이 오고,
        그 코드가 PREGAME_BRIEF_NOT_READY 가 아니라서 error 로 떨어져 "로그인이
        필요합니다" 가 오류 상자로 보였다. 더 나쁜 것은 그 401 이 세션 만료 신호가 되어
        **토큰이 만료된 사용자를 로그아웃시킨다**는 것이다 (AuthGate 주석).

        `loading` 자리표시를 넘기지 않는다 — 아래 PregameBriefBody 에 자체 로딩 문구가
        있어서, 둘 다 그리면 판정이 끝나는 찰나에 문구가 두 번 바뀐다.
      */}
      <AuthGate
        anonymous={<PanelLoginNotice subject="경기 정보" linkLabel="로그인하고 경기 정보 보기" />}
      >
        <PregameBriefBody eventId={eventId} />
      </AuthGate>
    </InfoPanel>
  )
}

/** 🔴 조회는 여기서만 한다. AuthGate 가 인증된 방문자에게만 이 컴포넌트를 마운트한다. */
function PregameBriefBody({ eventId }: { eventId: string }) {
  const [state, setState] = useState<PanelState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()

    void gameInfoAdapter.getPregameBrief(eventId, controller.signal).then(
      (brief) => {
        if (controller.signal.aborted) return
        const rows = toPregameRows(brief)
        // 표에 값이 하나도 없으면 빈 표를 그리지 않는다 (완료 기준 3).
        setState(isEmptyBrief(rows) ? { kind: 'unavailable' } : { kind: 'ready', brief, rows })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return

        /*
          404 가 두 이유로 온다 (계약서 §3).
            PREGAME_BRIEF_NOT_READY → 아직 안 채워짐. 이 영역만 접는다
            NOT_FOUND               → 이벤트 자체가 없음. 상세 화면 전체의 문제라
                                      여기서 다루지 않고 오류로 넘긴다
        */
        if (cause instanceof ApiError && cause.code === PREGAME_BRIEF_NOT_READY) {
          setState({ kind: 'unavailable' })
          return
        }

        setState({ kind: 'error', error: toErrorView(cause, '경기 정보를 불러오지 못했습니다.') })
      },
    )

    return () => controller.abort()
  }, [eventId])

  return (
    <div aria-live="polite" aria-busy={state.kind === 'loading'}>
      <PanelBody state={state} />
    </div>
  )
}

function PanelBody({ state }: { state: PanelState }) {
  if (state.kind === 'loading') {
    return <p className="text-body text-n-400">경기 정보를 불러오는 중입니다…</p>
  }

  if (state.kind === 'unavailable') {
    return <PanelNotice>이 경기의 정보가 아직 준비되지 않았습니다.</PanelNotice>
  }

  if (state.kind === 'error') {
    return (
      <PanelNotice>
        {state.error.message}
        {state.error.requestId === undefined ? null : (
          <span className="mt-1 block text-body-sm">요청 번호: {state.error.requestId}</span>
        )}
      </PanelNotice>
    )
  }

  return <BriefTable brief={state.brief} rows={state.rows} />
}

/**
 * 좌우 대칭 비교표 (S15P21A503-655).
 *
 * 범주가 **가운데**에 서고 두 팀 값이 중앙선에서 좌우로 갈린다. 전에는 `항목 | 원정 | 홈` 이라
 * 값 두 개가 화면 왼쪽 절반에 몰려 있어서 **같은 눈높이에서 맞붙지 않았다.**
 *
 * 🔴 **표 구조는 그대로다** — 범주가 행이고 양쪽이 팀이라 한쪽 칸이 비어도 행 자체가
 * 사라지지 않는다. 감추면 값이 있는 팀만 그 범주가 보여서 비교가 기운다 (선별 편향 금지).
 *
 * 🔴 **값에 비례하는 막대를 그리지 않는다.** `lib/pregameRows.ts` 가 문자열을 파싱하지 않기로
 * 정해 뒀다 — `순위 '3'`·`승률 '0.533'` 을 숫자로 뽑는 순간 AI 표기가 바뀌면 조용히 깨진다.
 * **구단색은 "어느 쪽이 어느 팀인지" 만 말한다.**
 */
function BriefTable({ brief, rows }: { brief: PregameBrief; rows: PregameRow[] }) {
  const groups = toKeyPlayerGroups(brief)

  /*
    🔴 **접기 상태를 여기서 들고 있다.** 블록마다 `useState` 를 두면 "전체 펼치기" 가 그것들을
    한꺼번에 뒤집을 방법이 없다.

    ⚠️ **없는 블록은 목록에 넣지 않는다.** 넣으면 영원히 열리지 않는 칸 때문에 `allOpen` 이
    참이 되지 못해서, 다 펼쳐 놓고도 버튼이 계속 "전체 펼치기" 라고 말한다.
  */
  const present = presentSections(brief, groups)
  const [openKeys, setOpenKeys] = useState<readonly BriefSectionKey[]>([])

  const isOpen = (key: BriefSectionKey): boolean => openKeys.includes(key)
  const toggle = (key: BriefSectionKey): void =>
    setOpenKeys((previous) =>
      previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key],
    )

  const allOpen = present.length > 0 && present.every(isOpen)

  return (
    <>
      {/*
        전체 펼치기 — 카드 우상단 (S15P21A503-773).

        🔴 **`InfoPanel` 머리글이 아니라 본문 맨 위에 둔다.** 그 자리에는 이미 패널 자체의
        `접기`/`펼치기` 가 있고(이벤트 상태에 따라 붙는다 — `lib/aiPanelVisibility.ts`),
        거기에 얹으면 **버튼 안에 버튼**이 된다. 본문 첫 줄 오른쪽이면 패널이 접혀 있을 때
        아예 그려지지 않아 충돌할 일이 없다.

        **접을 블록이 하나도 없으면 버튼도 없다** — 눌러도 아무 일이 안 일어나는 버튼을
        두지 않는다.
      */}
      {present.length === 0 ? null : (
        <div className="mb-4 flex justify-end">
          <button
            type="button"
            // 셋 다 열려 있으면 전체 접기로 뒤집힌다. 상태를 글자로 말한다 (아이콘 세트 미합의)
            onClick={() => setOpenKeys(allOpen ? [] : present)}
            className="rounded-md text-body-sm text-navy-l1 underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-navy"
          >
            {allOpen ? '전체 접기' : '전체 펼치기'}
          </button>
        </div>
      )}

      {/*
        🔴 **엠블럼을 표 뒤에 깐다** (S15P21A503-655). 값이 중앙선 쪽으로 붙는 좌우 대칭
        표라 바깥쪽 절반이 늘 비어 있다 — 거기에 큰 엠블럼을 **연하게** 둔다.

        표가 `relative` 라 워터마크 위에 그려진다 (둘 다 위치 지정 요소일 때 나중 것이
        위로 온다). 겹치는 자리는 거의 없지만, 겹쳐도 10% 면 글자를 가리지 않는다.
      */}
      <div className="relative">
        <TeamWatermark team={brief.away.team} side="left" />
        <TeamWatermark team={brief.home.team} side="right" />

        <table className="relative w-full table-fixed border-collapse text-body">
          <caption className="sr-only">
            {brief.away.team}와 {brief.home.team}의 경기 전 기록 비교
          </caption>
          <thead>
            <tr>
              <TeamHeader team={brief.away.team} side="원정" align="left" />
              {/* 가운데 열에는 머리글을 두지 않는다. 행마다 범주 이름이 `th` 로 들어간다 */}
              <th scope="col" className="w-24 pb-3">
                <span className="sr-only">항목</span>
              </th>
              <TeamHeader team={brief.home.team} side="홈" align="right" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-t border-n-100">
                {/* 양쪽 다 없는 행은 흐리게. 감추지는 않는다 — 감추면 비교 범주가 달라진다 */}
                <td className={`py-2.5 text-right ${row.bothMissing ? 'text-n-400' : ''}`}>
                  {row.away}
                </td>
                <th
                  scope="row"
                  className="py-2.5 text-center text-body-sm font-medium whitespace-nowrap text-n-400"
                >
                  {row.label}
                </th>
                <td className={`py-2.5 text-left ${row.bothMissing ? 'text-n-400' : ''}`}>
                  {row.home}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/*
        아래 세 블록이 S15P21A503-773 이다. 순서는 **경기 직전에 궁금한 순서** —
        오늘 누가 나오는가(주요 선수·선발) → 타순 → 맥락(뉴스).

        주요 선수를 맨 앞에 둔 것은 그것만 위 표와 같은 3열 대칭이라 **표 바로 아래 붙어야
        시선이 안 끊기기** 때문이다.
      */}
      <KeyPlayersBlock
        brief={brief}
        groups={groups}
        isOpen={isOpen('keyPlayers')}
        onToggle={() => toggle('keyPlayers')}
      />
      <StarterBlock brief={brief} isOpen={isOpen('starter')} onToggle={() => toggle('starter')} />
      <LineupBlock brief={brief} isOpen={isOpen('lineup')} onToggle={() => toggle('lineup')} />

      {/* 뉴스 요약은 문단이라 표에 넣지 않는다. 두 팀을 같은 모양으로 나란히 둔다 */}
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <TeamNews team={brief.away.team} side="원정" summary={brief.away.newsSummary} />
        <TeamNews team={brief.home.team} side="홈" summary={brief.home.newsSummary} />
      </div>

      <p className="mt-4 text-body-sm text-n-400">{formatGeneratedAt(brief.generatedAt)}</p>
    </>
  )
}

/**
 * 표 뒤에 깔리는 큰 엠블럼 (S15P21A503-655).
 *
 * 🔴 **순수한 장식이다.** `alt=""` + `aria-hidden` 으로 보조기술에서 지운다 — 팀 이름은
 * 머리글과 `caption` 에 글자로 있고, 이 그림은 같은 말을 흐리게 반복할 뿐이다. 클릭도
 * 가로채지 않는다(`pointer-events-none`).
 *
 * **10% 로 둔다.** 더 진하면 값 읽기를 방해하고, 더 옅으면 보이지 않는다. 구단색이 검정에
 * 가까운 팀(KT·두산)과 밝은 팀(한화)이 같은 값에서 비슷하게 읽히는 지점이다.
 *
 * 좁은 화면에서는 **그리지 않는다** — 값이 화면 끝까지 차서 깔 자리가 없다.
 */
function TeamWatermark({ team, side }: { team: string; side: 'left' | 'right' }) {
  const logo = teamLogoOf(team)
  if (logo === undefined) return null

  return (
    <img
      aria-hidden="true"
      alt=""
      src={logo}
      className={`pointer-events-none absolute top-1/2 hidden w-40 -translate-y-1/2 opacity-10 select-none sm:block lg:w-52 ${
        side === 'left' ? 'left-0' : 'right-0'
      }`}
    />
  )
}

/**
 * 팀 머리글 — 이름 · 원정/홈 · 구단색 띠.
 *
 * 띠는 **장식이 아니라 좌우를 구분하는 표시**다. 그래서 색을 모르면 회색으로 두고 지어내지
 * 않는다 — 팀 이름이 글자로 함께 있어 색이 유일한 전달 수단은 아니다.
 *
 * 🔴 **여기에는 작은 엠블럼을 두지 않는다.** 같은 팀 로고가 머리글과 워터마크로 두 번 나오면
 * 어지럽다. 이 영역에서 로고는 `TeamWatermark` 하나다 (중계 스코어보드는 워터마크가 없어서
 * 거기서는 로고를 또렷하게 쓴다).
 */
function TeamHeader({
  team,
  side,
  align,
}: {
  team: string
  side: string
  align: 'left' | 'right'
}) {
  const color = teamAccentOf(team)

  return (
    <th scope="col" className={`pb-3 ${align === 'left' ? 'text-left' : 'text-right'}`}>
      <span
        aria-hidden="true"
        className="mb-2 block h-1 rounded-full bg-n-300"
        style={color === undefined ? undefined : { backgroundColor: color }}
      />
      <span className="break-keep text-h5">{team}</span>{' '}
      <span className="text-body-sm font-normal text-n-400">({side})</span>
    </th>
  )
}

/**
 * 팀 뉴스 상자 — 왼쪽 굵은 구단색 띠 + 옅은 구단색 면 (S15P21A503-655).
 *
 * 전에는 두 상자가 똑같은 회색이라 **어느 쪽이 어느 팀 글인지 제목을 읽어야만 알았다.**
 * 위 비교표와 같은 색표를 써서 눈으로 먼저 갈리게 한다.
 *
 * 🔴 **색은 면과 띠로만 쓰고 글자에는 안 쓴다.** 본문 대비 기준은 4.5:1 인데 한화
 * (`#FC4E00`)가 3.37 이라 구단색 글씨는 읽기 어려워진다 (`lib/teamColor.ts` 대비표).
 * 면은 `14`(8% 알파)라 어느 구단색이든 거의 흰 바탕이 되어 본문 대비가 그대로 남는다 —
 * `-653` 이 선택된 선택지 카드에 쓰는 것과 같은 값이다.
 *
 * 제목은 표 머리글과 같은 모양(`text-h5` + 회색 원정/홈)으로 맞췄다. 전에는 14px 회색이라
 * 본문보다도 흐렸다.
 */
function TeamNews({ team, side, summary }: { team: string; side: string; summary: string }) {
  const color = teamAccentOf(team)

  return (
    <div
      className="rounded-md border-l-4 border-n-300 bg-n-50 p-4"
      style={
        color === undefined ? undefined : { borderLeftColor: color, backgroundColor: `${color}14` }
      }
    >
      <h3 className="break-words text-h5">
        {team} <span className="text-body-sm font-normal text-n-400">({side})</span>
      </h3>
      {/*
        문자열을 그대로 보여준다. 값이 없으면 "관련 뉴스 없음" 이 오고, LLM 생성이 실패하면
        기사 제목이 그대로 온다 — 받는 쪽에서 구분할 방법이 없다고 계약서가 적었다.
        구분하려 시도하지 않는다.
      */}
      <p className="mt-2 text-body break-keep whitespace-pre-line text-n-500">{summary}</p>
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   S15P21A503-773 — 주요 선수 · 선발 분석 · 최근 라인업
   ───────────────────────────────────────────────────────────────────────────── */

/** 접었다 펼 수 있는 블록. 순서가 화면 순서다. */
type BriefSectionKey = 'keyPlayers' | 'starter' | 'lineup'

/**
 * 지금 화면에 **실제로 그려지는** 블록만 고른다.
 *
 * 양쪽 다 값이 없는 블록은 애초에 렌더되지 않으므로 "전체 펼치기" 의 대상도 아니다.
 * 판정 기준은 각 블록의 렌더 조건과 **같아야 한다** — 어긋나면 버튼이 없는 블록을 세거나
 * 있는 블록을 빠뜨린다.
 */
function presentSections(brief: PregameBrief, groups: KeyPlayerGroup[]): BriefSectionKey[] {
  const keys: BriefSectionKey[] = []

  if (groups.length > 0) keys.push('keyPlayers')
  if (brief.away.starterAnalysis !== null || brief.home.starterAnalysis !== null) {
    keys.push('starter')
  }
  if (brief.away.recentLineup !== null || brief.home.recentLineup !== null) keys.push('lineup')

  return keys
}

/**
 * 새 블록 셋의 공통 껍데기 — 제목이 여닫는 버튼이다 (S15P21A503-773).
 *
 * 제목 + 여닫기뿐이다. **안쪽 모양이 셋 다 달라서** 그 이상은 묶지 않는다 — 묶으면 설정
 * 인자만 늘고 각 블록이 무엇을 그리는지 흐려진다.
 *
 * 🔴 **여닫기 상태를 스스로 갖지 않는다.** 위에서 받는다 — 안에 두면 "전체 펼치기" 가 셋을
 * 한꺼번에 뒤집을 방법이 없다.
 *
 * `InfoPanel` 의 `CollapsedPanel` 과 **같은 모양**으로 맞췄다 (제목이 버튼을 감싸고, 오른쪽에
 * `접기`/`펼치기` 를 **글자로**). 한 화면 안에서 여닫는 것이 두 종류인데 생김새가 다르면
 * 같은 동작이라는 것이 안 읽힌다.
 *
 * ⚠️ 닫혀 있으면 자식을 렌더하지 않는다. `CollapsedPanel` 과 달리 **여기서는 성능 문제가
 * 아니다** — 이 블록들은 스스로 조회하지 않는다. 모양을 맞춘 것뿐이다.
 */
function Section({
  id,
  title,
  isOpen,
  onToggle,
  children,
}: {
  id: string
  title: string
  isOpen: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const bodyId = `${id}-body`

  return (
    <section aria-labelledby={id} className="mt-6 border-t border-n-100 pt-4">
      <h3 className="text-h5">
        <button
          id={id}
          type="button"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex w-full items-center gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-navy"
        >
          {title}
          {/*
            여닫기 표시는 **`>` 하나**이고 제목 **바로 옆**에 붙는다 — 열리면 90° 돌아
            아래를 가리킨다.

            버튼은 `w-full` 로 남겨 **줄 전체가 눌리게** 둔다. 기호만 오른쪽 끝으로 밀지
            않으면서도 손가락으로 맞히기 쉬운 크기를 유지하려는 것이다.

            🔴 **보조기술에서는 지운다**(`aria-hidden`). 상태는 위 `aria-expanded` 가 이미
            말하고 있어서, 글자든 기호든 여기서 또 읽어 주면 같은 말이 두 번 들린다.

            ⚠️ `InfoPanel` 의 패널 단위 여닫기는 **글자**(`접기`/`펼치기`)로 남아 있다 —
            거기는 영역 전체를 여는 큰 동작이라 이름이 붙어 있는 편이 낫다고 보았다.
            생김새가 갈리는 것은 알고 한 선택이다.
          */}
          <span
            aria-hidden="true"
            className={`shrink-0 text-body font-normal text-navy-l1 transition-transform ${
              isOpen ? 'rotate-90' : ''
            }`}
          >
            &gt;
          </span>
        </button>
      </h3>

      {isOpen && (
        <div className="mt-3" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  )
}

/**
 * 2단 블록의 한 쪽.
 *
 * 위 비교표의 `TeamHeader` 와 **같은 모양**(구단색 띠 + 이름 + 원정/홈)으로 맞춘다. 한 화면에서
 * 같은 팀을 여러 번 보는데 표기가 갈리면 어느 쪽이 어느 팀인지 매번 다시 읽어야 한다.
 *
 * 🔴 **색은 띠로만 쓴다.** 구단색 글씨는 본문 대비 4.5:1 을 못 넘는 팀이 있다
 * (`lib/teamColor.ts` 대비표 — 한화 3.37).
 */
function TeamColumn({ team, side, children }: { team: string; side: string; children: ReactNode }) {
  const color = teamAccentOf(team)

  return (
    <div>
      <span
        aria-hidden="true"
        className="mb-2 block h-1 rounded-full bg-n-300"
        style={color === undefined ? undefined : { backgroundColor: color }}
      />
      <h4 className="mb-2 break-keep text-body font-medium">
        {team} <span className="text-body-sm font-normal text-n-400">({side})</span>
      </h4>
      {children}
    </div>
  )
}

/** 값이 없는 쪽. **블록을 감추는 대신 이것을 적는다** (선별 편향 금지). */
function NoData() {
  return <p className="text-body-sm text-n-400">{NO_DATA}</p>
}

/**
 * 주요 선수 (타자 승리기여 · 타율 · OPS).
 *
 * 🔴 **범주마다 3열 대칭 표다.** 위 비교표와 같은 구조라 한쪽 칸이 비어도 줄이 사라지지
 * 않는다. `lib/keyPlayerRows.ts` 가 범주·순위 목록을 먼저 세운다.
 *
 * 🔴 **`value` 를 파싱하지 않는다.** `win_contribution` 은 `"+41.0% (07월19일)"`, `avg`·`ops`
 * 는 `"0.308"` 이라 모양이 다르다 — 한 규칙으로 읽으려 들면 표기 변경에 조용히 깨진다.
 */
function KeyPlayersBlock({
  brief,
  groups,
  isOpen,
  onToggle,
}: {
  brief: PregameBrief
  groups: KeyPlayerGroup[]
  isOpen: boolean
  onToggle: () => void
}) {
  // 양쪽 다 없으면 블록째 접는다. BE 가 한쪽만 주는 일이 없어서 이 판정으로 충분하다.
  // 🔴 이 조건은 `presentSections` 의 판정과 같아야 한다.
  if (groups.length === 0) return null

  return (
    <Section id="pregame-key-players" title="주요 선수" isOpen={isOpen} onToggle={onToggle}>
      <div className="space-y-5">
        {groups.map((group) => (
          <div key={group.category}>
            <p className="mb-1 text-body-sm font-medium text-n-400">{group.label}</p>
            <table className="w-full table-fixed border-collapse text-body-sm">
              <caption className="sr-only">
                {group.label} 부문 {brief.away.team}와 {brief.home.team} 상위 선수
              </caption>
              <tbody>
                {group.rows.map((row) => (
                  <tr key={row.rank} className="border-t border-n-100 align-top">
                    <td className="py-2 text-right">
                      <KeyPlayerCellView cell={row.away} align="right" />
                    </td>
                    <th
                      scope="row"
                      className="w-16 py-2 text-center text-body-sm font-medium whitespace-nowrap text-n-400"
                    >
                      {row.rank}
                    </th>
                    <td className="py-2 text-left">
                      <KeyPlayerCellView cell={row.home} align="left" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </Section>
  )
}

/** 선수 한 칸 — 이름 · 수치 · (1위에만) 그날 기록. */
function KeyPlayerCellView({
  cell,
  align,
}: {
  cell: KeyPlayerGroup['rows'][number]['away']
  align: 'left' | 'right'
}) {
  if (cell === null) return <span className="text-n-400">{NO_DATA}</span>

  return (
    <span className={`block ${align === 'right' ? 'text-right' : 'text-left'}`}>
      <span className="block break-keep text-body">{cell.player}</span>
      {cell.value === null ? null : (
        // `win_contribution` 값은 `"+41.0% (07월19일)"` 처럼 길다. 좁은 화면에서 날짜가
        // `(07월` / `19일)` 로 갈리지 않게 `break-keep` 을 준다.
        <span className="block break-keep tabular-nums text-n-500">{cell.value}</span>
      )}
      {/* `win_contribution` 1위에만 붙는다. 없는 쪽에 자리를 만들지 않는다 */}
      {cell.detail === null ? null : (
        <span className="block break-keep text-n-400">{cell.detail}</span>
      )}
    </span>
  )
}

/**
 * 오늘 선발투수 전력분석.
 *
 * 🔴 **`pitches: []` 와 바깥 `null` 을 구분한다.** `[]` 는 *구종 정보만* 없다는 뜻이라 투수
 * 기록은 그대로 보여야 한다. 같이 처리하면 그 경우에 투수 기록까지 사라진다.
 *
 * ⚠️ **뉴스 요약 문장 속 선발투수와 출처가 다르다.** 둘이 어긋날 수 있고 BE 가 맞추지 않는다
 * — 화면도 맞추거나 한쪽을 지우지 않는다.
 */
function StarterBlock({
  brief,
  isOpen,
  onToggle,
}: {
  brief: PregameBrief
  isOpen: boolean
  onToggle: () => void
}) {
  const { away, home } = brief
  if (away.starterAnalysis === null && home.starterAnalysis === null) return null

  return (
    <Section id="pregame-starter" title="선발 분석" isOpen={isOpen} onToggle={onToggle}>
      <div className="grid gap-4 sm:grid-cols-2">
        <TeamColumn team={away.team} side="원정">
          <StarterDetail analysis={away.starterAnalysis} />
        </TeamColumn>
        <TeamColumn team={home.team} side="홈">
          <StarterDetail analysis={home.starterAnalysis} />
        </TeamColumn>
      </div>
    </Section>
  )
}

/** 투수 기록 칸. `null` 인 칸은 줄째 빠진다 — 빈 칸을 남기지 않는다. */
const PITCHER_STATS: {
  label: string
  pick: (record: PregameStarterAnalysis['pitcher']) => unknown
}[] = [
  { label: '평균자책점', pick: (p) => p.era },
  { label: 'WAR', pick: (p) => p.war },
  { label: '등판', pick: (p) => p.games },
  { label: '평균 이닝', pick: (p) => p.avgInnings },
  { label: 'QS', pick: (p) => p.qs },
  { label: 'WHIP', pick: (p) => p.whip },
]

function StarterDetail({ analysis }: { analysis: PregameStarterAnalysis | null }) {
  if (analysis === null) return <NoData />

  const { pitcher, pitches } = analysis
  const stats = PITCHER_STATS.map((stat) => ({
    label: stat.label,
    value: stat.pick(pitcher),
  })).filter((stat) => stat.value !== null)

  return (
    <div className="space-y-2 text-body-sm">
      <p className="break-keep text-body">
        {pitcher.player ?? NO_DATA}
        {pitcher.style === null ? null : (
          <span className="ml-2 text-body-sm text-n-400">{pitcher.style}</span>
        )}
      </p>
      {/* 시즌 성적과 상대전적이 한 문자열이다. 쪼개지 않는다 */}
      {pitcher.record === null ? null : <p className="break-keep text-n-500">{pitcher.record}</p>}

      {stats.length === 0 ? null : (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
          {stats.map((stat) => (
            <div key={stat.label} className="flex justify-between gap-2">
              <dt className="text-n-400">{stat.label}</dt>
              <dd className="tabular-nums">{String(stat.value)}</dd>
            </div>
          ))}
        </dl>
      )}

      {/* 빈 배열이면 이 줄만 빠진다. 위 투수 기록은 남는다 */}
      {pitches.length === 0 ? null : (
        <ul className="flex flex-wrap gap-1.5 pt-1">
          {pitches.map((pitch) => (
            <li key={pitch.type} className="rounded-md bg-n-50 px-2 py-1 text-n-500">
              {/* 단위가 붙은 문자열이다. 숫자를 뜯어내지 않는다 */}
              <span className="font-medium text-n-600">{pitch.type}</span> {pitch.usageRate} ·{' '}
              {pitch.avgSpeed}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * 최근 라인업.
 *
 * 🔴 **3열 대칭으로 못 그린다.** 9개 고정이 아니고 **양 팀 개수가 달라도 정상**이라, 타순을
 * 행으로 세우면 한쪽이 빈 줄이 생긴다. 뉴스 요약처럼 좌/우 2단으로 둔다.
 */
function LineupBlock({
  brief,
  isOpen,
  onToggle,
}: {
  brief: PregameBrief
  isOpen: boolean
  onToggle: () => void
}) {
  const { away, home } = brief
  if (away.recentLineup === null && home.recentLineup === null) return null

  return (
    <Section id="pregame-lineup" title="최근 라인업" isOpen={isOpen} onToggle={onToggle}>
      <div className="grid gap-4 sm:grid-cols-2">
        <TeamColumn team={away.team} side="원정">
          <LineupList entries={away.recentLineup} />
        </TeamColumn>
        <TeamColumn team={home.team} side="홈">
          <LineupList entries={home.recentLineup} />
        </TeamColumn>
      </div>
    </Section>
  )
}

function LineupList({ entries }: { entries: PregameLineupEntry[] | null }) {
  if (entries === null) return <NoData />

  return (
    <ol className="text-body-sm">
      {entries.map((entry) => (
        <li
          key={entry.order}
          className="flex items-baseline gap-2 border-t border-n-100 py-1.5 first:border-t-0"
        >
          <span className="w-5 shrink-0 tabular-nums text-n-400">{entry.order}</span>
          <span className="w-14 shrink-0 break-keep text-n-400">{entry.position}</span>
          <span className="grow break-keep">{entry.player}</span>
          {/* WAR 은 숫자다. 없으면 자리를 만들지 않는다 */}
          {entry.war === null ? null : (
            <span className="shrink-0 tabular-nums text-n-400">WAR {entry.war}</span>
          )}
        </li>
      ))}
    </ol>
  )
}

/**
 * "N시간 전 기준" 으로 적는다. 사전 정보는 미리 만들어 둔 값이라 **언제 만든 것인지**가
 * 함께 보여야 사용자가 신선도를 판단할 수 있다 (계약서 §2-1).
 */
function formatGeneratedAt(iso: string): string {
  const generated = new Date(iso)
  if (Number.isNaN(generated.getTime())) return '기준 시각을 알 수 없습니다.'

  const hours = Math.floor((Date.now() - generated.getTime()) / (1000 * 60 * 60))
  if (hours < 1) return '방금 기준'
  if (hours < 24) return `${hours}시간 전 기준`

  return `${Math.floor(hours / 24)}일 전 기준`
}
