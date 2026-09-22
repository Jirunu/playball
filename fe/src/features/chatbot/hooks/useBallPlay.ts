import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'

import { HERO_SLOT_ID } from '@/features/chatbot/hooks/useBallPlacement'

/**
 * 비로그인 랜딩에서 공을 장난감으로 만든다 (S15P21A503-741).
 *
 * 스크롤하면 굴러가고, 잡아서 던지면 날아가 벽에서 튄다.
 *
 * ## 위치를 React 상태로 두지 않는다
 *
 * 매 프레임 `setState` 를 하면 초당 60회 리렌더가 돈다. 위치는 **ref 에 두고 도크의
 * `transform` 을 직접 쓴다** — `useBallFlight` 이 FLIP 으로 하는 것과 같은 방식이고,
 * 컴포지터에서 처리돼 레이아웃이 다시 계산되지 않는다.
 *
 * React 상태로 나가는 것은 **렌더에 쓰이는 두 가지뿐**이다 — 잡고 있는지(커서 모양),
 * 몇 번째 던졌는지(반응 문구 고르기).
 *
 * ## 회전은 여기서 하지 않는다
 *
 * `useBallRoll` 이 매 프레임 도크의 실제 좌표를 읽어 **이동거리 ÷ 반지름**으로 각도를
 * 낸다. 무엇이 공을 움직였든 결과만 보므로, 위치만 옮기면 구르는 그림은 공짜로 나온다.
 */

/** 한 프레임에 더해지는 아래 방향 가속. 값이 클수록 무겁게 떨어진다. */
const GRAVITY = 0.6
/** 벽·바닥에 부딪힐 때 남는 속도 비율. */
const RESTITUTION = 0.55
/** 공중 저항. 수평 속도가 서서히 준다. */
const AIR_DRAG = 0.995
/** 바닥에 닿아 구를 때의 마찰. */
const FLOOR_FRICTION = 0.92
/** 이보다 느려지고 바닥에 있으면 멈춘다 — rAF 루프도 함께 선다. */
const SLEEP_SPEED = 0.35

/**
 * 스크롤 1px 이 수평 속도로 바뀌는 비율.
 *
 * 작게 둔 것이 의도다 — 티켓이 요구한 것은 *"천천히 굴러다닌다"* 이고, 이 값이 크면
 * 스크롤할 때마다 공이 튕겨 나가 본문을 읽기 어렵다.
 */
const SCROLL_TO_VX = 0.035
/** 스크롤 한 번으로 얻을 수 있는 속도의 상한. 빠르게 휙 굴렸을 때 공이 날아가지 않게. */
const MAX_SCROLL_VX = 6

/** 던질 때 속도 상한. 세게 휘둘러도 화면을 가로지르는 데 그친다. */
const MAX_THROW_SPEED = 28
/** 이만큼 움직이기 전에는 드래그가 아니라 클릭이다. */
const DRAG_THRESHOLD_PX = 6
/** 벽에서 띄우는 여백. 코너에 앉아 있을 때의 간격과 같다. */
const EDGE_GAP = 24

function stickyHeaderHeight(): number {
  return document.querySelector('header')?.getBoundingClientRect().height ?? 0
}

export type BallPlay = {
  /** 잡고 있는 중인가. 커서 모양에만 쓴다. */
  isGrabbed: boolean
  /** 던진 횟수. 반응 문구를 고르는 데 쓴다. 0 이면 아직 안 던졌다. */
  throwCount: number
  /**
   * 던진 직후인가 (반응 문구를 띄울 구간).
   *
   * 🔴 **부르는 쪽이 effect 로 만들지 않도록 여기서 준다.** `throwCount` 만 넘기면
   * 화면 쪽이 "그 값이 바뀌면 타이머를 건다" 는 effect 를 써야 하는데, 그건 이벤트로
   * 생긴 일을 effect 로 되받는 것이라 렌더가 한 번 더 돈다. 던진 **그 자리**에서 켠다.
   */
  isReacting: boolean
  /** 공에 붙일 `pointerdown` 핸들러. 꺼져 있으면 `undefined` 다. */
  onPointerDown: ((event: PointerEvent<HTMLElement>) => void) | undefined
}

/**
 * @param enabled 비로그인 랜딩에서 공이 자유롭게 놀 수 있는 상태인가
 * @param dockRef 움직일 요소 (공을 감싼 칸)
 * @param size 공의 한 변 (정사각이라 하나면 된다)
 */
export function useBallPlay(
  enabled: boolean,
  dockRef: RefObject<HTMLElement | null>,
  size: number,
  /** 던진 뒤 반응 문구가 머무는 시간. 문구와 함께 `copy.ts` 가 정한다. */
  reactionMs: number,
): BallPlay {
  const [isGrabbed, setIsGrabbed] = useState(false)
  const [throwCount, setThrowCount] = useState(0)
  const [isReacting, setIsReacting] = useState(false)
  const reactionTimer = useRef(0)

  /*
    물리 상태. 렌더에 쓰이지 않으므로 ref 다.

    `started` 는 **좌표를 아직 한 번도 잡지 않았다**는 표시다. 켜지는 순간 코너 자리에서
    시작해야 지금까지의 그림이 그대로 이어진다.
  */
  const body = useRef({ x: 0, y: 0, vx: 0, vy: 0, started: false, grabbed: false })
  const frame = useRef(0)
  /** 잡은 지점과 공 좌상단의 차이. 없으면 잡는 순간 공이 커서로 순간이동한다. */
  const grabOffset = useRef({ dx: 0, dy: 0 })
  /** 드래그 판정을 위한 눌린 지점과, 놓을 때 쓸 최근 이동량. */
  const drag = useRef({ downX: 0, downY: 0, moved: 0, lastX: 0, lastY: 0, vx: 0, vy: 0 })

  const bounds = useCallback(() => {
    const top = stickyHeaderHeight() + EDGE_GAP
    return {
      minX: EDGE_GAP,
      maxX: Math.max(EDGE_GAP, innerWidth - size - EDGE_GAP),
      minY: top,
      maxY: Math.max(top, innerHeight - size - EDGE_GAP),
    }
  }, [size])

  /** 현재 좌표를 화면에 쓴다. 레이아웃을 건드리지 않는 `transform` 이다. */
  const paint = useCallback(() => {
    const dock = dockRef.current
    if (dock === null) return
    const { x, y } = body.current
    dock.style.transform = `translate3d(${String(Math.round(x))}px, ${String(Math.round(y))}px, 0)`
  }, [dockRef])

  /**
   * 물리 루프를 시작한다.
   *
   * 🔴 **`tick` 을 안에 둔 것은 자기 참조 때문이다.** 바깥에 `useCallback` 으로 두고
   * 그 안에서 자기를 `requestAnimationFrame` 에 넘기면 **초기화가 끝나기 전에 자기를
   * 읽는다** — 린터가 잡는 실수이고, 의존성이 바뀔 때 옛 함수가 남아 루프가 둘이 될 수도
   * 있다. 이름 있는 내부 함수는 그 문제가 없다.
   */
  const runLoop = useCallback(() => {
    const tick = () => {
      const b = body.current
      const { minX, maxX, minY, maxY } = bounds()

      if (!b.grabbed) {
        b.vy += GRAVITY
        b.x += b.vx
        b.y += b.vy
        b.vx *= AIR_DRAG

        // 좌우 벽 — 되튄다.
        if (b.x < minX) {
          b.x = minX
          b.vx = Math.abs(b.vx) * RESTITUTION
        } else if (b.x > maxX) {
          b.x = maxX
          b.vx = -Math.abs(b.vx) * RESTITUTION
        }

        // 천장은 헤더 아래다. 공이 네비게이션을 덮지 않는 것이 이 한 줄이다.
        if (b.y < minY) {
          b.y = minY
          b.vy = Math.abs(b.vy) * RESTITUTION
        }

        // 바닥 — 튀고, 구르면서 마찰로 준다.
        if (b.y >= maxY) {
          b.y = maxY
          b.vy = -Math.abs(b.vy) * RESTITUTION
          b.vx *= FLOOR_FRICTION
          /*
            바닥에서 느려졌으면 **완전히 세운다.** 남은 속도를 계속 굴리면 공이 0.1px 씩
            떨리면서 rAF 가 영영 돌아, 가만히 있는데도 배터리를 먹는다.
          */
          if (Math.abs(b.vy) < SLEEP_SPEED && Math.abs(b.vx) < SLEEP_SPEED) {
            b.vx = 0
            b.vy = 0
            paint()
            frame.current = 0
            return
          }
        }
      }

      paint()
      frame.current = requestAnimationFrame(tick)
    }

    frame.current = requestAnimationFrame(tick)
  }, [bounds, paint])

  /** 잠들어 있으면 깨운다. 이미 돌고 있으면 아무것도 하지 않는다. */
  const wake = useCallback(() => {
    if (frame.current !== 0) return
    runLoop()
  }, [runLoop])

  /* ── 켜고 끄기 ── */
  useEffect(() => {
    const dock = dockRef.current
    if (!enabled || dock === null) return

    const b = body.current
    if (!b.started) {
      /*
        🔴 **위에서 떨어뜨린다** (S15P21A503-741, 2026-09-18 결정).

        큰 공은 히어로 자리에 박혀 있고, 그 자리를 지나는 순간 **작은 공이 나타나 떨어져**
        내려온다. 그래서 시작점은 놀이터의 **천장**(헤더 바로 아래)이고 속도는 0 이다 —
        중력이 나머지를 한다.

        가로는 히어로 자리가 있던 **자리의 가운데**를 물려받는다. 큰 공이 사라진 바로 그
        가로 위치에서 작은 공이 떨어져야 "저게 내려왔다" 로 읽힌다. 자리를 못 찾으면
        화면 가운데로 둔다.
      */
      const { minX, maxX, minY } = bounds()
      const slot = document.getElementById(HERO_SLOT_ID)
      const slotCenterX =
        slot === null ? innerWidth / 2 : slot.getBoundingClientRect().left + slot.offsetWidth / 2

      b.x = Math.min(Math.max(slotCenterX - size / 2, minX), maxX)
      b.y = minY
      b.vx = 0
      b.vy = 0
      b.started = true
      paint()
      // 떨어지기 시작한다. 이것이 없으면 천장에 붙어 있는다.
      wake()
    } else {
      paint()
    }

    /*
      창 크기가 바뀌면 공이 화면 밖에 남을 수 있다. 경계 안으로 데려온다.
      속도는 건드리지 않는다 — 날아가는 중이었다면 그대로 이어져야 한다.
    */
    const onResize = () => {
      const { minX, maxX, minY, maxY } = bounds()
      b.x = Math.min(Math.max(b.x, minX), maxX)
      b.y = Math.min(Math.max(b.y, minY), maxY)
      paint()
    }
    addEventListener('resize', onResize)

    return () => {
      removeEventListener('resize', onResize)
      cancelAnimationFrame(frame.current)
      frame.current = 0
      dock.style.transform = ''
    }
  }, [enabled, dockRef, bounds, paint, size, wake])

  /* ── 스크롤이 굴린다 ── */
  useEffect(() => {
    if (!enabled) return
    /*
      동작 줄이기: 저절로 굴러다니지 않는다. **던지기는 막지 않는다** — 사용자가 직접
      시작한 동작이라 "저절로 움직이는 콘텐츠" 가 아니다.
    */
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let last = window.scrollY
    const onScroll = () => {
      const delta = window.scrollY - last
      last = window.scrollY
      if (body.current.grabbed) return

      const push = Math.max(-MAX_SCROLL_VX, Math.min(MAX_SCROLL_VX, delta * SCROLL_TO_VX))
      body.current.vx += push
      wake()
    }

    addEventListener('scroll', onScroll, { passive: true })
    return () => {
      removeEventListener('scroll', onScroll)
    }
  }, [enabled, wake])

  /* ── 잡고 던지기 ── */
  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const dock = dockRef.current
      if (dock === null) return

      const b = body.current
      b.grabbed = true
      b.vx = 0
      b.vy = 0
      grabOffset.current = { dx: event.clientX - b.x, dy: event.clientY - b.y }
      drag.current = {
        downX: event.clientX,
        downY: event.clientY,
        moved: 0,
        lastX: event.clientX,
        lastY: event.clientY,
        vx: 0,
        vy: 0,
      }

      // 커서가 공 밖으로 나가도 놓치지 않는다.
      event.currentTarget.setPointerCapture(event.pointerId)

      const onMove = (move: globalThis.PointerEvent) => {
        const d = drag.current
        d.vx = move.clientX - d.lastX
        d.vy = move.clientY - d.lastY
        d.lastX = move.clientX
        d.lastY = move.clientY
        d.moved = Math.max(d.moved, Math.hypot(move.clientX - d.downX, move.clientY - d.downY))

        // 임계값을 넘기 전에는 잡은 것으로 치지 않는다 — 클릭을 먹지 않기 위해서다.
        if (d.moved < DRAG_THRESHOLD_PX) return
        setIsGrabbed(true)

        const { minX, maxX, minY, maxY } = bounds()
        body.current.x = Math.min(Math.max(move.clientX - grabOffset.current.dx, minX), maxX)
        body.current.y = Math.min(Math.max(move.clientY - grabOffset.current.dy, minY), maxY)
        paint()
      }

      const onUp = () => {
        removeEventListener('pointermove', onMove)
        removeEventListener('pointerup', onUp)
        removeEventListener('pointercancel', onUp)

        const d = drag.current
        body.current.grabbed = false
        setIsGrabbed(false)

        // 움직이지 않았으면 클릭이다. 던진 것으로 세지 않는다.
        if (d.moved < DRAG_THRESHOLD_PX) return

        const speed = Math.hypot(d.vx, d.vy)
        const scale = speed > MAX_THROW_SPEED ? MAX_THROW_SPEED / speed : 1
        body.current.vx = d.vx * scale
        body.current.vy = d.vy * scale
        setThrowCount((count) => count + 1)

        // 반응 문구 구간을 여기서 연다. 겹쳐 던지면 타이머를 다시 잡는다.
        clearTimeout(reactionTimer.current)
        setIsReacting(true)
        reactionTimer.current = window.setTimeout(() => {
          setIsReacting(false)
        }, reactionMs)

        wake()
      }

      addEventListener('pointermove', onMove)
      addEventListener('pointerup', onUp)
      addEventListener('pointercancel', onUp)
    },
    [dockRef, bounds, paint, wake, reactionMs],
  )

  // 꺼질 때 타이머가 남아 있으면 사라진 화면에 대고 상태를 바꾼다.
  useEffect(
    () => () => {
      clearTimeout(reactionTimer.current)
    },
    [],
  )

  return {
    isGrabbed,
    throwCount,
    isReacting,
    onPointerDown: enabled ? onPointerDown : undefined,
  }
}
