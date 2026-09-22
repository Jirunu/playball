import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { ApiError } from '@/app/api/client'
import { ROUTE_PATHS } from '@/app/routePaths'
import {
  remainingThrottleSec,
  retryAfterSecOf,
  startThrottleWindow,
} from '@/features/event-comments/lib/throttleDeadline'

/** 본문 상한. 서버의 `@db.VarChar(200)` · `@MaxLength(200)` 과 같아야 한다 */
const MAX_LENGTH = 200

/** 경고를 보여주는 시간(ms). 이 뒤에 입력창이 원래대로 돌아간다 */
const WARNING_MS = 1000

/**
 * 레이트리밋 안내 문구 (S15P21A503-750).
 *
 * 🔴 **두 자리에서 같은 문구를 쓴다** — 걸린 직후 1초 경고와, 막혀 있는 동안의
 * placeholder. 다르게 쓰면 같은 상황인데 다른 일이 난 것처럼 읽힌다.
 *
 * ⚠️ **"당신이 너무 많이 썼습니다" 류를 쓰지 않는다.** 상한은 사용자가 아니라 **IP 로**
 * 세므로, 시연장에서 같은 와이파이를 쓰면 **처음 눌렀는데 걸리는** 사람이 생긴다.
 *
 * 입력칸 폭(약 340px)에 한 줄로 들어가야 해서 짧게 둔다. 남은 초는 오른쪽 숫자가 맡는다.
 */
const THROTTLE_MESSAGE = '요청이 너무 잦아요'

type Props = {
  canWrite: boolean
  onSubmit: (body: string) => Promise<void>
  /** 입력을 만지면 알린다. 무활동 타이머가 되돌아간다 */
  onActivity: () => void
  autoFocus?: boolean
}

/**
 * 댓글 입력창 (S15P21A503-724).
 *
 * 🔴 **입력칸 하나가 전부다.** `등록` 버튼도 글자 수 카운터도 없다 — Enter 로 보내고
 * 상한은 placeholder 에 적는다. 감싸는 카드도 없어서 **입력칸 자체가 유일한 상자**다.
 *
 * ## 🔴 한 줄 `input` 이 아니라 **자라는 `textarea`** 다 (S15P21A503-851)
 *
 * 처음에는 `<input type="text">` 였다. 그 선택의 대가를 이 머리말이 스스로 적어 뒀었다 —
 * *"줄바꿈이 사라지지만 한 줄짜리 응원 댓글이 대부분이라 받아들였다"*. **그 전제가 틀렸을
 * 때의 비용이 생각보다 컸다:** 한 줄 입력칸은 글이 길어지면 커서를 따라 왼쪽으로 흘러
 * **앞 글자를 화면 밖으로 밀어낸다.** 본문 상한이 200자인데 입력칸에는 20자 남짓만 보이고,
 * 등록 버튼도 미리보기도 없으니 **자기가 뭘 썼는지 확인할 방법 없이** Enter 를 치게 된다.
 *
 * 그래서 `textarea` 로 바꾸고 높이를 내용에 맞춰 매번 다시 잰다(아래 `useLayoutEffect`).
 * 덤으로 `Shift+Enter` 줄바꿈이 생겼다 — 서버는 원래부터 줄바꿈을 보존하고
 * (`whitespace-pre-line`) 말풍선도 그대로 그린다. 못 넣던 것은 입력창뿐이었다.
 *
 * 🔴 **높이 상한을 두지 않는다.** 5줄쯤에서 끊고 스크롤을 주면 **앞 줄이 다시 안 보여서**
 * 애초에 고치려던 것이 그대로 돌아온다. 상한은 `maxLength` 가 대신한다 — 200자면 최대
 * 10줄 남짓이라 판(560px) 안에 들어간다. 그만큼 목록이 줄지만 **쓰는 동안만**이다.
 *
 * ## 🔴 오류는 아래에 붙이지 않고 **입력칸 안에서** 알린다 (2026-09-17 결정)
 *
 * 전에는 입력칸 아래에 빨간 문구를 띄웠는데, **줄이 하나 생기면서 입력창이 위로 밀렸다.**
 * 도크가 화면 아래에 붙어 있어 그 움직임이 크게 보인다.
 *
 * 그래서 자리를 차지하지 않는 방식으로 바꿨다:
 *
 * ```
 * 욕설 입력 → 테두리 빨강 + 살짝 흔들림 + 입력칸 안에 빨간 경고 문구
 *          → 1초 뒤 원래대로, 입력 내용은 비워진다
 * ```
 *
 * ## 🔴 레이트리밋은 **카운트다운**이다 — 1초 경고가 아니다 (S15P21A503-750)
 *
 * 429 는 다른 오류와 성격이 다르다. 잘못 쓴 것이 아니라 **잠시 뒤에는 그대로 성공한다.**
 * 그래서 *"잠시 후 다시"* 가 아니라 **몇 초 뒤인지**를 보여준다.
 *
 * 🔴 **위의 `warn()` 을 재사용할 수 없다.** 경고 문구가 `placeholder` 로 나가는데
 * placeholder 는 **입력칸이 비어 있을 때만 보이므로** `warn()` 이 문구를 띄우면서 입력을
 * 비운다. 60초짜리 카운트다운에 그대로 쓰면 **입력칸이 1분 동안 비어 있다가** 글이
 * 돌아오고, 그 사이 다시 타자를 치면 되살리기가 덮어쓴다.
 *
 * 그래서 카운트다운은 **입력칸 오른쪽 안쪽에 겹쳐** 띄운다. `position: absolute` 라
 * 자리를 차지하지 않으므로 **입력창이 위로 밀리지 않고**(도크가 화면 아래에 붙어 있어
 * 그 움직임이 크게 보인다) 입력 내용도 그대로 남는다.
 *
 * 기다리는 동안 **입력을 막지 않는다.** 글을 다듬을 수 있어야 하고, 어차피 보내는 것은
 * `canSend` 가 막는다.
 *
 * ⚠️ **불러오는 중 표시를 여기에 두지 않는다.** 한 번 입력창 테두리에 링을 둘렀다가
 * 뺐다 — `autoFocus` 로 들어온 **포커스 링과 같은 자리에 같은 굵기**로 겹쳐서 포커스
 * 테두리가 회전하는 것처럼 보였다. 지금은 여닫이 버튼 바깥을 돈다(`EventCommentsDock`).
 *
 * 경고 동안에는 `readOnly` 로 막는다 — 그 1초 사이에 타자를 치면 경고가 지워지고 무슨 일이
 * 있었는지 알 수 없게 된다.
 *
 * ## 🔴 보내는 동안에도 **포커스를 놓지 않는다** (2026-09-17 결정)
 *
 * 전에는 전송 중에 `disabled` 를 걸었는데, **`disabled` 된 요소는 브라우저가 포커스를
 * 강제로 뺏는다.** 그래서 한 줄 쓰고 Enter 를 칠 때마다 커서가 사라져 다음 댓글을 쓰려면
 * 입력칸을 다시 눌러야 했다. 응원 댓글은 연달아 쓰는 물건이라 그 한 번이 매번 걸린다.
 *
 * 대신 **`readOnly`** 로 막는다 — 타자는 안 들어가지만 **포커스는 그대로 있다.** 실제
 * 전송 거부는 `send()` 안의 `canSend` 가 하므로 막는 층이 사라진 것도 아니다.
 * 경고가 끝난 뒤에는 `focus()` 로 한 번 더 되돌린다 — 그 1초 사이에 사용자가 다른 곳을
 * 눌렀을 수 있다.
 *
 * ⚠️ **되돌린 판단 하나**: 앞서 *"오탐일 수 있으니 입력을 살려 둔다"* 로 만들었는데,
 * 요청에 따라 **비우는** 쪽으로 바꿨다. 다만 **재시도하면 될 오류(네트워크·429)는 그대로
 * 둔다** — 같은 글을 다시 보내면 되는 상황에서 지우면 사용자가 다시 타자를 쳐야 한다.
 * 지우는 것은 **다시 보내도 소용없는 경우**(클린봇)뿐이다.
 */
export default function CommentComposer({
  canWrite,
  onSubmit,
  onActivity,
  autoFocus = false,
}: Props) {
  const [draft, setDraft] = useState('')
  const [warning, setWarning] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  /** 레이트리밋이 풀리기까지 남은 초. `0` 이면 안 걸린 상태다 */
  const [remainSec, setRemainSec] = useState(() => remainingThrottleSec())
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // 언마운트될 때 타이머를 정리한다. 안 그러면 사라진 컴포넌트에 상태를 쓴다.
  useEffect(() => () => clearTimeout(timerRef.current), [])

  /*
    🔴 **내용에 맞춰 높이를 다시 잰다** (S15P21A503-851).

    `height: auto` 를 **먼저** 넣어야 한다. `scrollHeight` 는 *"지금 높이 기준으로 넘치는
    양"* 이라, 풀지 않으면 **자라기만 하고 글을 지워도 안 줄어든다.**

    `useLayoutEffect` 인 이유는 `useEffect` 면 **한 프레임 동안 옛 높이가 그려지기**
    때문이다 — 목록의 스크롤 보정(`CommentFeed`)이 같은 이유로 같은 훅을 쓴다.

    `draft` 만 보면 충분하다. 입력도, `warn()` 이 글을 비웠다 되살리는 경로도 전부
    `setDraft` 를 거친다.
  */
  useLayoutEffect(() => {
    const box = inputRef.current
    if (box === null) return
    box.style.height = 'auto'
    box.style.height = `${box.scrollHeight}px`
  }, [draft])

  /*
    🔴 **도는 동안에만** 1초 타이머를 건다. 목록이 이미 1초마다 바뀌는데 입력창까지
    상시로 다시 그리면 입력이 끊기는 느낌이 난다.

    남은 초를 빼는 것이 아니라 **매 틱 마감 시각에서 다시 잰다** — 탭이 백그라운드로
    가면 타이머가 눌려서, 빼는 방식은 실제보다 느리게 줄어든다.
  */
  useEffect(() => {
    if (remainSec === 0) return
    const timer = setInterval(() => setRemainSec(remainingThrottleSec()), 1000)
    return () => clearInterval(timer)
  }, [remainSec])

  if (!canWrite) {
    return (
      <p className="ec-floating-text text-body-sm text-navy">
        댓글을 남기려면{' '}
        <Link
          className="rounded-sm font-medium text-navy-l1 underline outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy"
          to={ROUTE_PATHS.login}
        >
          로그인
        </Link>{' '}
        해주세요.
      </p>
    )
  }

  const trimmed = draft.trim()
  const throttled = remainSec > 0
  const canSend = trimmed.length > 0 && !sending && warning === null && !throttled

  /**
   * 경고를 1초 띄운다.
   *
   * @param message 입력칸 안에 보일 문구
   * @param keepDraft 재시도하면 될 오류면 `true` — 입력을 되살린다
   */
  function warn(message: string, keepDraft: boolean): void {
    const kept = draft
    setWarning(message)
    setDraft('')
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setWarning(null)
      if (keepDraft) setDraft(kept)
      inputRef.current?.focus()
    }, WARNING_MS)
  }

  async function send(): Promise<void> {
    if (!canSend) return
    setSending(true)
    try {
      await onSubmit(trimmed)
      setDraft('')
    } catch (cause) {
      /*
        🔴 레이트리밋을 **먼저** 갈라낸다. 남은 초를 받으면 카운트다운으로 가고,
        값이 없으면(749 이전 서버·다른 429 경로) 아래 기존 1초 경고로 떨어진다.
      */
      if (cause instanceof ApiError && cause.code === 'TOO_MANY_REQUESTS') {
        const sec = retryAfterSecOf(cause.details)
        if (sec !== null) {
          startThrottleWindow(sec)
          setRemainSec(sec)
          /*
            🔴 **클린봇과 같은 방식으로 한 번 알린다.** 숫자만 뜨면 그것이 무엇인지
            모른다 — 맥락은 문구가 준다.

            `warn(…, true)` 가 1초 뒤 **입력을 되살려 준다.** 비어 있는 시간이 1초뿐이라
            60초짜리 카운트다운과 달리 글을 잃지 않는다. 그 뒤로는 남은 초를 오른쪽
            숫자가, 안내를 placeholder 가 이어받는다.
          */
          warn(THROTTLE_MESSAGE, true)
          return
        }
      }

      const profanity = cause instanceof ApiError && cause.code === 'COMMENT_PROFANITY_DETECTED'
      warn(
        profanity
          ? '부적절한 표현이 포함되어 있어요'
          : cause instanceof ApiError
            ? cause.message
            : '잠시 후 다시 시도해 주세요',
        // 클린봇은 같은 글을 다시 보내도 막힌다 — 비운다. 나머지는 되살린다.
        !profanity,
      )
    } finally {
      setSending(false)
    }
  }

  const warned = warning !== null

  return (
    <div className="relative">
      <label className="sr-only" htmlFor="comment-draft">
        댓글 입력
      </label>
      {/*
        🔴 **`rounded-full` 이 아니라 `rounded-lg`** (S15P21A503-851). `rounded-full` 은
        상자가 자라면 반지름도 같이 자라 **알약**이 되므로, 여러 줄이 되면 첫 줄·끝 줄
        글자가 곡선에 파묻힌다. `rounded-lg`(24px)는 고정이다.

        **한 줄일 때는 차이가 0 이다.** CSS 가 한 변의 반지름 합이 변 길이를 넘으면 비례
        축소하므로, 높이 42px(= `10 + 22 + 10`)에서 `24 + 24 = 48 > 42` → `× 42/48` →
        **21px** 로 눌린다. `rounded-full` 이 만들던 값과 같다.

        `resize-none` 은 브라우저 기본 드래그 손잡이를 없앤다 — 높이는 내용이 정한다.
        `overflow-hidden` 은 높이가 늘 내용과 같아서 필요 없는 스크롤바와 측정 중
        깜빡임을 막는다.

        🔴 **`block` 이 있어야 한다.** 폼 요소는 기본이 `inline-block` 이라 감싸는
        `relative` 상자가 **글줄의 내림폭(descender)만큼 더 높아진다.** 그 상자가 아래
        카운트다운(`absolute bottom-3`)의 기준이라, 몇 px 어긋나면 숫자가 입력칸 밖으로
        내려간다. `block` 이면 상자 높이 = 입력창 높이다.
      */}
      <textarea
        autoFocus={autoFocus}
        className={`ec-raised block w-full resize-none overflow-hidden rounded-lg bg-n-0 py-2.5 pl-4 text-body-sm outline-none ${
          /*
            🔴 카운트다운이 도는 동안만 오른쪽을 비운다. 안 그러면 **긴 글이 숫자 밑으로
            흘러 들어간다** — 숫자는 절대 위치라 글자를 밀어내지 못한다.

            `textarea` 의 `padding-right` 는 **모든 줄**에 걸리므로 여러 줄이 되어도
            같은 성질이 유지된다.
          */
          throttled ? 'pr-16' : 'pr-4'
        } ${
          warned || throttled
            ? 'text-failed ring-2 ring-failed placeholder:text-failed'
            : 'text-navy placeholder:text-n-300 focus-visible:ring-3 focus-visible:ring-navy'
        } ${warned ? 'ec-shake' : ''}`}
        id="comment-draft"
        maxLength={MAX_LENGTH}
        onChange={(event) => {
          setDraft(event.target.value)
          onActivity()
        }}
        /*
          🔴 `Enter` 는 등록, **`Shift+Enter` 는 줄바꿈**이다 (S15P21A503-851).
          `Shift` 가 눌려 있으면 아무것도 하지 않고 `textarea` 의 기본 동작에 맡긴다.

          ⚠️ `placeholder` 에 `Shift+Enter` 를 적지 않는다. 지금 문구도 입력칸 폭에
          빠듯해서(위 `THROTTLE_MESSAGE` 주석 참고) 한 항목 더 넣으면 **빈 입력창이 두
          줄로 시작한다** — 안 쓰는 사람에게 상시로 자리를 뺏는 값이다.
        */
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            void send()
          }
        }}
        /*
          막혀 있는 동안에는 placeholder 도 안내 문구다 — 입력을 비우면 "댓글 입력…" 이
          떠서 **바로 쓸 수 있는 것처럼 보이는** 것을 막는다. 풀리면 저절로 원래대로
          돌아간다(`throttled` 가 false 가 된다).
        */
        placeholder={
          warning ??
          (throttled ? THROTTLE_MESSAGE : `댓글 입력 (최대 ${MAX_LENGTH}자) · Enter 로 등록`)
        }
        /*
          🔴 `disabled` 가 아니라 `readOnly` 다. `disabled` 는 포커스를 뺏어서 댓글을
          하나 올릴 때마다 커서가 사라진다 — 위 주석 참고.
        */
        readOnly={warned || sending}
        ref={inputRef}
        /* 위 `useLayoutEffect` 가 곧바로 높이를 덮지만, 첫 그림에서 기본 2줄로 떴다가
           줄어드는 것을 막으려면 한 줄로 시작해야 한다 */
        rows={1}
        value={draft}
      />

      {/*
        🔴 **레이트리밋 카운트다운.** `absolute` 라 자리를 차지하지 않으므로 입력창이
        위로 밀리지 않고, `placeholder` 와 달리 **입력 내용을 비우지 않아도 보인다.**

        `pointer-events-none` 이 있어야 숫자를 눌러도 입력칸에 포커스가 간다.

        🔴 세로 가운데(`top-1/2`)가 아니라 **바닥에 붙인다** (S15P21A503-851). 입력창이
        여러 줄로 자라면 가운데는 글 한복판이라, 커서가 있는 **마지막 줄** 오른쪽에
        앉히는 쪽이 맞다. 한 줄일 때는 오늘 대비 1px 내려가는데 눈에 보이지 않아
        `bottom-[13px]` 같은 임의값을 쓰지 않았다.
      */}
      {throttled && (
        <span
          aria-hidden="true"
          className="ec-meta pointer-events-none absolute right-4 bottom-3 font-semibold text-failed tabular-nums"
        >
          {remainSec}초
        </span>
      )}

      {/* 스크린리더에는 문구가 바로 전해져야 한다. placeholder 는 읽히지 않을 수 있다. */}
      <span aria-live="assertive" className="sr-only">
        {warning ?? ''}
      </span>
      {/*
        카운트다운은 숫자만 바뀌므로 `polite` 다. 매 초 읽어 주면 시끄러우니 **시작할 때
        한 번**만 말하게 남은 초를 문장으로 만들지 않는다.
      */}
      <span aria-live="polite" className="sr-only">
        {throttled ? '요청이 너무 잦아요. 잠시 뒤 다시 시도할 수 있어요.' : ''}
      </span>
    </div>
  )
}
