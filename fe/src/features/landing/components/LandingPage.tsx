import { useEffect, useState } from 'react'
import { KBO_TEAMS } from '@app/shared'

import { useAuth } from '@/features/auth'
import { teamLogoOf } from '@/features/betting-events'
import HeroPrompt, { HERO_PROMPT_ID } from '@/features/landing/components/HeroPrompt'
import LandingCta from '@/features/landing/components/LandingCta'
import PlayballHero from '@/features/landing/components/PlayballHero'
import { useAutoIntro } from '@/features/landing/hooks/useAutoIntro'

/*
  구단 목록은 **`@app/shared` 것을 쓴다** (S15P21A503-739). 전에는 이 파일이 정식명 문자열
  열 개를 따로 들고 있었는데, 엠블럼을 붙이려면 축약명이 필요해졌다.

  🔴 **두 표기를 모두 쓴다** (ADR-0013) — `code`(`KT`)는 `teamLogoOf()` 의 열쇠이고
  `name`(`KT 위즈`)은 화면에 적는 이름이다. 정식명을 엠블럼 조회에 넣으면 열 개가 전부
  `undefined` 가 되어 **아무것도 안 보인다.** 오류도 나지 않아 알아채기 어렵다.

  순서는 특별한 뜻이 없다 — 한 바퀴 도는 데 20초다.
*/
const TEAM_ROTATE_MS = 2000

/**
 * 2초마다 넘어가는 구단 이름. **조사 `의` 를 품는다.**
 *
 * 🔴 **`의` 가 이 칸 안에 있어야 한다** (S15P21A503-739). 밖에 두면 이름 길이가 5~8자로
 * 갈리는 만큼 `의` 가 좌우로 움직인다. 안에 넣으면 "KT 위즈의" 가 통째로 한 덩어리라
 * 바뀔 때 함께 미끄러져 올라온다.
 *
 * ⚠️ **전에는 유령 `span` 열 개로 폭을 고정했다.** 가장 긴 이름(`KIA 타이거즈`) 기준으로
 * 칸을 잡고 가운데 정렬했는데, 그 결과 짧은 이름에서 `KT 위즈␣␣␣␣의` 처럼 **조사 앞이
 * 벌어졌고 2초마다 그 간격이 출렁였다.** 제목을 두 줄로 나눠 이 칸을 **첫 줄 끝**에 두면
 * 뒤따르는 글자가 없어 흔들릴 것 자체가 없다 — 유령도 폭 고정도 필요 없다.
 *
 * `key` 가 바뀌면 React 가 노드를 갈아 끼워 `pb-teamname` 의 등장 애니메이션이 다시 돈다.
 */
function RotatingTeamName({ name }: { name: string }) {
  return (
    <span className="pb-teamslot text-navy-l1">
      <span className="pb-teamname" key={name}>
        {name}의
      </span>
    </span>
  )
}

/**
 * 회전 중인 구단의 엠블럼 (S15P21A503-739).
 *
 * 🔴 **자리를 항상 차지한다.** 구단마다 이미지 비율이 다르고 경로가 없을 수도 있는데,
 * 없을 때 칸까지 사라지면 2초마다 옆 제목이 좌우로 밀린다. 상자는 고정하고 안의 그림만
 * 갈린다.
 *
 * `alt=""` 인 이유 — 같은 구단 이름을 **옆 제목이 이미 읽어 준다.** 여기서 또 읽으면
 * 스크린리더가 구단명을 두 번 말한다.
 *
 * ⚠️ 구단 엠블럼은 각 구단의 상표다 (`teamLogo.ts` 주석). 학습용 화면 범위를 넘지 않는다.
 */
function TeamEmblem({ code }: { code: string }) {
  const src = teamLogoOf(code)

  return (
    <div className="flex h-56 w-56 shrink-0 items-center justify-center">
      {/*
        페이드를 넣지 않는다. 이름의 `pb-teamin` 과 **같은 순간에 바뀌면** 한 덩어리로
        읽히는데, 둘이 각자 다른 길이로 움직이면 오히려 어긋나 보인다.
      */}
      {src === undefined ? null : (
        <img alt="" className="max-h-full max-w-full object-contain" src={src} />
      )}
    </div>
  )
}

/**
 * 첫 설명 블록. **구단 이름과 엠블럼이 한 `index` 를 본다.**
 *
 * 🔴 회전 상태를 두 군데서 따로 세지 않는다 (S15P21A503-739). 따로 세면 동작 줄이기에서
 * 한쪽만 멈추거나, 타이머가 어긋나 **이름은 `한화` 인데 엠블럼은 `SSG`** 가 된다.
 *
 * 읽는 글은 `max-w-read`(720)로 좁히고, 그러고 남는 오른쪽 공백을 엠블럼이 쓴다
 * (design-system §4 — 목록·표는 1200, 읽는 글은 720).
 */
function IntroSection() {
  const [index, setIndex] = useState(0)

  useEffect(() => {
    /*
      **동작 줄이기를 켜면 첫 구단에서 멈춘다.** 저절로 바뀌는 글자는 WCAG 2.2.2
      (Pause, Stop, Hide)가 말하는 "자동으로 갱신되는 콘텐츠" 다. 문장은 구단이 하나만
      보여도 성립하므로, 멈춰서 잃는 정보가 없다. 엠블럼도 같은 `index` 를 보므로
      함께 멈춘다.
    */
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const timer = setInterval(() => {
      setIndex((current) => (current + 1) % KBO_TEAMS.length)
    }, TEAM_ROTATE_MS)
    return () => {
      clearInterval(timer)
    }
  }, [])

  // KBO_TEAMS 는 비어 있을 수 없지만 noUncheckedIndexedAccess 가 증명을 요구한다.
  const team = KBO_TEAMS[index] ?? KBO_TEAMS[0]

  return (
    <section className="mt-16 pt-16 pb-16">
      <div className="flex items-center gap-8">
        {/*
          🔴 **`flex-1` 을 주지 않는다.** 엠블럼 칸과 둘 다 `flex-1` 이면 **50:50 으로 갈려
          읽는 글이 568px 가 된다** — `max-w-read`(720)보다 좁아서 그 상한이 아예 작동하지
          않고, 문장이 720px 기준보다 일찍 접힌다 (design-system §4: 읽는 글은 720).

          `w-full` + `max-w-read` 면 기준 폭이 "가능한 만큼" 이 되고 720 에서 잘린다.
          남는 폭은 `flex-1` 인 엠블럼 칸이 가져간다. 좁아지면 기본 `flex-shrink: 1` 로
          함께 줄어든다.
        */}
        <div className="w-full max-w-read min-w-0">
          {/*
            🔴 **두 줄로 나눈다** (S15P21A503-739). 구단 이름을 첫 줄 끝에 두면 이름 길이가
            바뀌어도 뒤따르는 글자가 없어 문장이 흔들리지 않는다. 한 줄로 두면 폭 고정
            장치가 필요하고, 그 장치가 조사 앞을 벌려 놓았다 (`RotatingTeamName` 주석).
          */}
          <h1 className="text-h1">
            <RotatingTeamName name={team.name} />
            <br />
            &lsquo;승리의 요정&rsquo;이 되어보세요!
          </h1>
          {/*
            ⚠️ **`text-h3` 인데 본문이다.** design-system 의 body 계열은 `body-lg`(18px)가
            최대라, 32px 짜리 `h1` 옆에서 설명문이 작아 보이는 것을 그 안에서는 해결할 수
            없다. heading 토큰을 크기 때문에 빌려 쓰되 `font-normal` 로 본문 굵기를 지킨다 —
            20px 짜리 본문 단계가 시스템에 생기면 그걸로 바꾼다.
          */}
          {/*
            `break-keep`(word-break: keep-all) — **한글을 어절 단위로만 끊는다.** 없으면
            폭이 모자랄 때 `믿을 수 있어` / `요.` 처럼 낱말 가운데가 잘린다. 저장소의
            다른 한글 문장(`LiveRelayPanel` 팀명)도 같은 유틸리티를 쓴다.
          */}
          <p className="text-h3 mt-6 font-normal break-keep text-n-500">
            KBO 경기 결과를 예측하고, 베팅에 참여해보세요.
            <br />
            참가부터 정산까지 블록체인에 그대로 남아 믿을 수 있어요.
          </p>
          <div className="mt-8">
            <LandingCta />
          </div>
        </div>

        {/*
          남는 폭의 가운데에 놓는다. 제목 바로 옆에 붙이면 읽는 글 오른쪽 끝과 맞닿아
          문장을 밀어내는 것처럼 보인다.

          ⚠️ 1280px 미만을 위한 분기를 만들지 않는다 (design-system §7-21 · §8). 그 아래는
          가로 스크롤이 **의도된 동작**이고, 랜딩만 예외를 두면 규칙이 무너진다.
        */}
        <div className="flex flex-1 justify-center">
          <TeamEmblem code={team.code} />
        </div>
      </div>
    </section>
  )
}

/**
 * 3단계 흐름. **지금 화면 구성이 그대로 이 순서다** — 충전(`/charge`) → 참가(`/events`)
 * → 수령(`/account/bets`). 없는 기능을 그리지 않는다.
 *
 * ⚠️ 응모(래플)는 넣지 않는다. 화면이 자리표시뿐이라 지금 소개하면 없는 기능을 약속하는
 * 셈이 된다 (티켓 2026-09-09 갱신 사항).
 */
/*
  🔴 **세 본문의 길이를 맞춘다** (S15P21A503-532). 카드 셋이 `grid-cols-3` 로 나란히 서므로
  한 칸만 길면 그 카드만 키가 커지고 아래가 어긋난다. 전에는 41·44·40자로 갈렸다.
  지금은 **두 문장 · 33~36자**로 고르다.
*/
const STEPS = [
  {
    title: '포인트 충전',
    body: '테스트 토큰으로 포인트를 채워요. 잔액과 내역은 내 정보에 남아요.',
  },
  {
    title: '베팅 참가',
    body: '열려 있는 경기에 포인트를 걸어요. 참가 기록은 마감 전에 체인에 남아요.',
  },
  {
    title: '정산 후 수령',
    body: '경기 결과가 확정되면 정산이 끝나요. 받을 몫은 내 베팅에서 받아가요.',
  },
] as const

/**
 * 최종 CTA 직전에 두는 이의 처리.
 *
 * 랜딩 UX 의 통설은 **"버튼을 누르기 전에 남은 망설임을 없애라"** 다 — 해소되지 않은
 * 의문을 안고 버튼에 도달한 사람은 누르지 않는다. 그래서 값·시간·신뢰·복잡도 네 갈래
 * 가운데 이 서비스에서 실제로 걸리는 것만 골랐다.
 *
 * **아코디언으로 접어 둔다.** 네 질문이 다 펼쳐져 있으면 페이지 끝이 글로 길어져서,
 * 정작 자기 질문을 찾는 사람이 훑기 어렵다. 제목만 늘어놓으면 한눈에 스캔된다.
 */
const FAQS = [
  {
    q: '돈이 드나요?',
    a: '아니요. 포인트와 토큰은 모두 테스트용이라 현금으로 충전하거나 환전할 수 없어요. 참가해도 실제로 얻거나 잃는 돈이 없어요.',
  },
  {
    q: '지갑이 꼭 있어야 하나요?',
    a: '구경은 로그인도 지갑도 없이 할 수 있어요. 직접 베팅에 참가할 때만 지갑을 연결해요.',
  },
  {
    q: '결과를 운영자가 바꿀 수 있나요?',
    a: '없어요. 결과 확정과 정산은 스마트 컨트랙트가 하고, 같은 기록을 누구나 조회할 수 있어요.',
  },
  {
    /*
      🔴 **"베팅 보상으로 쌓이는" 을 고쳤다** (S15P21A503-532). 적립은 **베팅액의 10%** 라
      이기든 지든 쌓이는데(ADR-0008), "보상" 은 맞혀야 받는 것으로 읽힌다. 참가 자체가
      조건이라는 사실을 그대로 적는다.
    */
    q: '마일리지는 뭔가요?',
    a: '베팅에 참가하면 쌓이는 별도 화폐예요. 충전도 인출도 없고, 응모 이벤트에 참여할 때 써요.',
  },
] as const

/*
  ⚠️ 카피 금지어 — "적중률" · "승리 예측" · "AI 추천".

  이 서비스에서 AI 는 **정보 제공만** 하고 예측·확률 단정·추천을 하지 않는 것이 원칙이다
  (루트 `CLAUDE.md` §7). 랜딩이 그 반대로 읽히면 서비스 성격 자체가 어긋나 보인다.
*/

export default function LandingPage() {
  const { status } = useAuth()

  /*
    라우터로 `/` 에 되돌아오면 스크롤 위치가 남아 **히어로 중간부터** 시작된다. 투구가
    이미 끝나 있거나 화이트아웃 상태로 첫 화면이 열리는 것이라, 연출이 통째로 날아간다.

    `<ScrollRestoration/>` 을 쓰지 않는 것은 그것이 앱 전역 동작을 바꾸기 때문이다 —
    다른 화면은 지금 스크롤 복원으로 곤란한 점이 없다.
  */
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  /*
    진입 후 잠시 뒤 말풍선까지 저절로 내려간다 (S15P21A503-739).

    히어로가 680vh 라 **빠르게 굴리면 말풍선을 못 보고 지나간다.** 말풍선은 랜딩의 전환
    지점이라 그것을 놓치면 랜딩이 하는 일이 없다.

    🔴 **재생 모드를 바꾸는 것이 아니라 스크롤만 움직인다.** 히어로가 스크롤에 묶여 있어
    페이지를 내리면 재생은 따라온다 — 자세한 근거는 `useAutoIntro` 머리말에 있다.

    **비로그인 전용이다.** 로그인은 `PlayballHero` 의 `autoPlay`(반복 재생, S15P21A503-738)
    라 굴릴 것이 없고, 말풍선도 그리지 않으므로 목표 자체가 없다.
  */
  useAutoIntro(status === 'anonymous', HERO_PROMPT_ID)

  return (
    <>
      {/*
        **이미 로그인한 사람에게는 스크롤로 굴리지 않는다.** 680vh 를 굴려야 본론이 나오는
        화면은 처음 온 사람에게는 볼거리지만, 매번 들어오는 사람에게는 걸리적거린다.
        `autoPlay` 면 들어오자마자 한 번 재생되고 타격 순간에서 멈춘다.

        `loading` 은 연출 쪽으로 둔다 — 랜딩 방문자는 비로그인이 다수다.
      */}
      <PlayballHero autoPlay={status === 'authenticated'} />

      {/*
        히어로가 임팩트에서 멈추면 그 위로 말풍선이 걸쳐 앉는다. 무대 하단이 `pb-fade` 로
        캔버스 색(`n-25`)에 풀려 있어 경계가 보이지 않는다.

        로그인 상태에서는 `HeroPrompt` 가 스스로 빠진다 (가입 유도가 목적이라).
      */}
      <HeroPrompt />

      {/*
        🔴 **첫 화면에는 글자가 없다** (2026-09-11 결정 D). 스크롤 0 에서는 투구 프레임만
        보이고, 서비스 설명은 히어로를 지나야(680vh) 나온다. "처음 온 사람이 무엇을 하는
        서비스인지 알 수 있다" 는 완료 기준을 이 블록이 전담한다.

        ⚠️ **결정 D 는 유효하다 — 뒤집지 않았다** (S15P21A503-738). 첫 화면에 "스크롤을
        내려보세요!" 표시가 생겼지만, 그것은 **조작 안내**이고 결정 D 가 막은 것은
        *서비스 설명 카피*다. 히어로가 680vh 스크롤 구동인데 굴리라는 신호가 없어서
        그대로 나가는 경로가 열려 있었고, 그 신호 하나만 얹었다. 서비스가 무엇인지는
        여전히 히어로를 지나야 나온다. 표시의 구현은 `PlayballHero.tsx` 와 `hero.css`
        (`pb-scrollcue`)에 있다.
      */}
      {/*
        🔴 **섹션 사이는 192px 로 벌린다.** spacing 8단계의 최대가 `*-16`(64px)이라 한
        값으로는 나오지 않는다. 그래서 **모든 섹션이 같은 규칙**을 쓴다 —
        `pb-16`(앞) + `mt-16` + `pt-16`(뒤) 세 겹이 쌓여 192px 이 된다.

        규칙을 섹션마다 다르게 두면 어디는 붙고 어디는 뜬다. 값이 세 개로 흩어져 있으니
        **하나를 고치면 셋을 함께 고친다.**
      */}
      <IntroSection />

      <section className="pb-reveal mt-16 pt-16 pb-16">
        <h2 className="text-h2">어떻게 참가하나</h2>
        {/*
          카드 셋. `max-w-content` 안이라 1200px 를 다 쓴다 — 읽는 글이 아니라 나란히
          비교하는 블록이다.

          radius 는 바깥이 클수록 크다(§7-8). 카드는 `rounded-lg`(24), 안의 번호 뱃지는
          `rounded-full` 이라 관계가 어긋나지 않는다.
        */}
        <ol className="mt-6 grid grid-cols-3 gap-6">
          {STEPS.map((step, index) => (
            <li
              className="rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised"
              key={step.title}
            >
              {/*
                번호는 `navy` 면 + 흰 글자다. 라임을 쓰지 않는 것은 화면당 라임 면이
                하나(주 버튼)여야 하기 때문이다 (design-system §6).

                `aria-hidden` 인 이유 — `<ol>` 이 이미 순서를 전달한다. 스크린리더가
                "1, 1. 포인트를 충전한다" 로 두 번 읽지 않게 한다.
              */}
              <span
                aria-hidden="true"
                className="text-body-sm inline-flex h-8 w-8 items-center justify-center rounded-full bg-navy font-medium text-n-0 tabular-nums"
              >
                {index + 1}
              </span>
              <h3 className="text-h4 mt-4">{step.title}</h3>
              <p className="mt-2 text-body text-n-500">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="pb-reveal mt-16 pt-16 pb-16">
        {/*
          네이비 면. 캔버스(`n-25`)와 카드(`n-0`) 사이에서 이 블록만 잉크색으로 뒤집어
          "여기가 다른 이야기" 임을 만든다. 모달이 아니므로 `rounded-xl`(32) 이 아니라
          섹션 프레임으로서 같은 32 를 쓴다 — 안의 어떤 요소보다 크다.

          면 위 글자는 `n-0` 하나로 간다. 라임 글자는 쓰지 않는다 (§7-2 "라임은 면으로만").
        */}
        <div className="rounded-xl bg-navy p-12 text-n-0">
          <h2 className="text-h2">왜 블록체인인가</h2>
          <p className="max-w-read mt-4 text-body-lg">
            참가 기록과 결과 확정, 정산이 모두 스마트 컨트랙트에서 처리돼요. 운영자가 결과를
            바꾸거나 정산을 되돌릴 수 없고, 누구나 같은 기록을 조회할 수 있어요.
          </p>
        </div>
      </section>

      {/*
        자주 묻는 질문. 남은 망설임을 터는 자리다 — 값·지갑·신뢰·화폐 네 갈래 가운데 이
        서비스에서 실제로 걸리는 것만 골랐다.

        `<dl>` 인 이유: 질문과 답이 짝을 이루는 목록이라 의미가 맞고, 스크린리더가 "질문 -
        답" 으로 읽는다. `<h3>` 을 쓰면 문서 개요에 네 개가 더 끼어든다.

        간격 규칙은 위와 같다 — `mt-16 pt-16 pb-16`. 마지막 블록이라 `pb-16` 이 페이지
        바닥 여백도 겸한다.
      */}
      <section className="pb-reveal mt-16 pt-16 pb-16">
        <h2 className="text-h2">자주 묻는 질문</h2>
        {/*
          `<details>` 를 쓴다 — 열고 닫기, 키보드 조작, 스크린리더의 "확장/축소" 안내가
          **브라우저에 이미 들어 있다.** `div` + `onClick` 으로 만들면 `aria-expanded`·
          포커스·Enter/Space 처리를 직접 해야 하고 빠뜨리기 쉽다.

          기본 삼각형 마커는 `list-none` 으로 지우고 오른쪽에 직접 만든 표식을 둔다.
          `open:` variant 가 열림 상태를 잡아 준다.
        */}
        <div className="max-w-read mt-6">
          {FAQS.map((faq) => (
            <details className="group border-b border-n-100" key={faq.q} name="landing-faq">
              <summary className="text-h4 flex cursor-pointer list-none items-center justify-between gap-4 py-6 text-navy outline-none focus-visible:ring-3 focus-visible:ring-navy">
                {faq.q}
                {/*
                  `+` 가 열리면 `×` 가 된다 — 45도 돌리기만 하면 되므로 아이콘 두 벌이
                  필요 없다. 장식이라 스크린리더에서 감춘다(상태는 `<details>` 가 알린다).
                */}
                <span
                  aria-hidden="true"
                  className="text-h3 shrink-0 text-n-300 transition-transform group-open:rotate-45"
                >
                  +
                </span>
              </summary>
              <p className="pb-6 text-body-lg text-n-500">{faq.a}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  )
}
