import { ApiError } from '@/app/api/client'
import type { EventCommentsAdapter } from '@/features/event-comments/adapters/eventCommentsAdapterPort'
import type {
  CommentsPage,
  EventComment,
  ListCommentsRequest,
} from '@/features/event-comments/model/types'

/**
 * 목업 댓글 어댑터 (S15P21A503-724).
 *
 * 🔴 **이 파일이 이 티켓의 유일한 검증 수단이다.** FE 에 테스트 러너가 없어서
 * (`fe/package.json` 에 test 스크립트도 vitest 도 없다) 스크롤 보정·따라 내려가기·
 * 그라데이션·클린봇 400 을 자동으로 확인할 방법이 없다. **전부 이 목업으로 손으로 본다.**
 *
 * 그래서 가만히 있는 목업이 아니다:
 *
 * | 흉내 내는 것 | 무엇을 확인하려고 |
 * |---|---|
 * | 몇 초에 한 번 **남이 쓴 댓글이 도착** | 맨 아래 따라 내려가기 · "새 댓글 N개 ↓" |
 * | 시드 60개 (한 번에 20개씩) | "이전 댓글 더 보기" 와 **스크롤 보정** |
 * | 특정 단어에 **400 `COMMENT_PROFANITY_DETECTED`** | 클린봇 분기 · 입력칸 경고 · 입력 비우기 |
 * | 가끔 남의 댓글이 지워짐 | `deletedIds` 반영 · 묘비 렌더링 · 안 본 개수 깎기 |
 * | 짧은 시간에 여러 번 쓰면 **429 `TOO_MANY_REQUESTS`** | 카운트다운 · 입력 보존 (S15P21A503-750) |
 */

/** 목업이 쓰는 가짜 로그인 사용자. `mine` 판정을 이 값으로 흉내 낸다. */
const ME = { userId: '1', nickname: '나' }

const OTHERS = [
  { userId: '7', nickname: '타이거즈팬' },
  { userId: '8', nickname: '직관러' },
  { userId: '9', nickname: '사직동주민' },
  { userId: '10', nickname: '9회말투아웃' },
  { userId: '11', nickname: '부산갈매기' },
]

const SEED_BODIES = [
  '지난 맞대결 기록 보고 왔습니다',
  '오늘 날씨 좋네요 직관 가시는 분들 부럽습니다',
  '라인업 올라왔어요',
  '선발 오늘 컨디션 좋아보임',
  '1회부터 주자 나가네요',
  '불펜 개터졌다 진짜',
  '타격 미쳤네요 오늘',
  '심판 판정 이상한데요',
  '이게 야구지',
  '승부처는 7회다',
  '역전 가자!!',
  '아 진짜 아쉽다',
  '개막전부터 이러면 어떡하냐',
  '오늘 경기 취소 시 발표는 언제 나오나요',
  '9회말 투아웃 대박이네',
  '응원가 부르자',
  '졌지만 잘 싸웠다',
  '다음 경기 선발 누구예요',
  '한화 화이팅',
  '중계 화질이 왜 이래',
]

/** 폴링으로 하나씩 도착할 문장들. 다 쓰면 처음으로 돌아간다. */
const INCOMING_BODIES = [
  '지금 들어왔는데 분위기 어때요',
  '방금 그 수비 역대급이다',
  '와 이건 못 참지',
  '교체 타이밍 왜 저래',
  '이번 이닝이 갈림길이다',
  '해설이 더 흥분했네',
]

/** 목업이 400 을 내는 단어. 클린봇 화면 분기를 손으로 보려고 둔다. */
const MOCK_PROFANITY = ['씨발', '시발', 'ㅅㅂ', '병신', '개새끼']

/** 새 댓글이 도착하는 간격(ms). 폴링 주기(1초)보다 길어야 "가끔 온다" 가 된다. */
const INCOMING_EVERY_MS = 7_000
/** 남의 댓글이 지워지는 간격(ms). */
const DELETE_EVERY_MS = 23_000

/**
 * 목업 레이트리밋 (S15P21A503-750).
 *
 * 🔴 **서버 값(20회/분)보다 훨씬 작다.** 실서버와 맞추면 카운트다운 하나를 보려고
 * 스무 번을 타자 쳐야 한다. 목업의 목적은 **분기를 밟아 보는 것**이지 상한을 흉내 내는
 * 것이 아니다.
 *
 * 풀리는 시간도 60초가 아니라 짧게 둔다 — 0 이 되고 다시 보내지는 것까지 확인해야 하는데
 * 1분을 기다리면 그 확인을 안 하게 된다.
 */
const MOCK_THROTTLE_LIMIT = 3
const MOCK_THROTTLE_WINDOW_MS = 15_000

type Row = {
  id: bigint
  author: { userId: string; nickname: string }
  body: string
  createdAt: string
  deletedAt: string | null
}

/** 이벤트별 목업 저장소. 모달을 닫았다 열어도 유지된다 */
const stores = new Map<string, Store>()

class Store {
  private rows: Row[] = []
  private nextId = 1n
  private lastIncomingAt = Date.now()
  private lastDeleteAt = Date.now()
  private incomingCursor = 0

  constructor() {
    // 시드 60개. "이전 댓글 더 보기" 를 세 번 눌러야 끝까지 간다.
    for (let i = 0; i < 60; i += 1) {
      const body = SEED_BODIES[i % SEED_BODIES.length] ?? '응원합니다'
      const author = OTHERS[i % OTHERS.length] ?? OTHERS[0]!
      this.push(author, body, Date.now() - (60 - i) * 60_000)
    }
  }

  private push(author: { userId: string; nickname: string }, body: string, at = Date.now()): Row {
    const row: Row = {
      id: this.nextId,
      author,
      body,
      createdAt: new Date(at).toISOString(),
      deletedAt: null,
    }
    this.nextId += 1n
    this.rows.push(row)
    return row
  }

  /**
   * 시간이 흐른 만큼 세상을 움직인다.
   *
   * 폴링이 부를 때마다 돈다 — 타이머를 따로 두지 않는 이유는 모달이 닫혀 있을 때까지
   * 목업이 자라면 "닫으면 폴링이 멈춘다" 를 확인할 수 없기 때문이다.
   */
  private tick(): void {
    const now = Date.now()

    if (now - this.lastIncomingAt >= INCOMING_EVERY_MS) {
      this.lastIncomingAt = now
      const body = INCOMING_BODIES[this.incomingCursor % INCOMING_BODIES.length]!
      this.incomingCursor += 1
      const author = OTHERS[this.incomingCursor % OTHERS.length] ?? OTHERS[0]!
      this.push(author, body)
    }

    if (now - this.lastDeleteAt >= DELETE_EVERY_MS) {
      this.lastDeleteAt = now
      // 남의 댓글 중 살아 있는 것 하나를 지운다. 내 댓글은 건드리지 않는다.
      const victim = [...this.rows]
        .reverse()
        .find((row) => row.deletedAt === null && row.author.userId !== ME.userId)
      if (victim !== undefined) victim.deletedAt = new Date().toISOString()
    }
  }

  /** 내가 글을 보낸 시각들. 목업 레이트리밋 판정에 쓴다 */
  private writeTimes: number[] = []

  private alive(): Row[] {
    return this.rows.filter((row) => row.deletedAt === null)
  }

  /**
   * 🔴 **지워진 줄도 목록에 실어야 한다** (S15P21A503-743). 서버가 그렇게 바뀌었고,
   * 목업이 살아 있는 것만 주면 화면에서 묘비를 한 번도 못 보고 지나간다.
   *
   * 지워진 본문·작성자를 **여기서 끊는 것**도 서버와 같다. 목업이 더 많이 주면 화면이
   * 목업에서만 되는 코드를 갖게 된다.
   */
  private toItem(row: Row): EventComment {
    if (row.deletedAt !== null) {
      // 서버와 같이 묘비의 `mine` 은 항상 false 다 — 작성자를 싣지 않으므로 알 수 없다.
      return { id: row.id.toString(), deleted: true, createdAt: row.createdAt, mine: false }
    }
    return {
      id: row.id.toString(),
      deleted: false,
      author: row.author,
      body: row.body,
      createdAt: row.createdAt,
      mine: row.author.userId === ME.userId,
    }
  }

  list(request: ListCommentsRequest): CommentsPage {
    this.tick()

    const size = request.size ?? 20
    const totalCount = this.alive().length

    if (request.after !== undefined) {
      const after = BigInt(request.after)
      // 서버와 같이 id 내림차순으로 준다.
      const items = this.rows
        .filter((row) => row.id > after)
        .sort((a, b) => (a.id < b.id ? 1 : -1))
        .slice(0, 50)
        .map((row) => this.toItem(row))

      // 최신 50행 중 지워진 것 — 서버의 조회 방식과 같다.
      const deletedIds = [...this.rows]
        .sort((a, b) => (a.id < b.id ? 1 : -1))
        .slice(0, 50)
        .filter((row) => row.deletedAt !== null)
        .map((row) => row.id.toString())

      return { items, deletedIds, totalCount }
    }

    // 🔴 `alive()` 가 아니다 — 묘비도 한 줄을 차지한다 (743). `totalCount` 만 살아 있는 수다.
    const pool = this.rows
      .filter((row) => (request.before === undefined ? true : row.id < BigInt(request.before)))
      .sort((a, b) => (a.id < b.id ? 1 : -1))

    return {
      items: pool.slice(0, size).map((row) => this.toItem(row)),
      totalCount,
      hasMore: pool.length > size,
    }
  }

  create(body: string): EventComment {
    if (MOCK_PROFANITY.some((word) => body.includes(word))) {
      throw new ApiError('COMMENT_PROFANITY_DETECTED', 400, '부적절한 표현이 포함되어 있습니다.')
    }

    /*
      🔴 레이트리밋을 흉내 낸다. 봉투 모양이 **서버와 같아야 한다** — 화면이
      `details.retryAfterSec` 를 읽으므로 목업이 다르게 주면 **목업에서만 되는 코드**가
      된다 (`be/src/common/guards/app-throttler.guard.ts`).
    */
    const now = Date.now()
    this.writeTimes = this.writeTimes.filter((at) => now - at < MOCK_THROTTLE_WINDOW_MS)
    if (this.writeTimes.length >= MOCK_THROTTLE_LIMIT) {
      const oldest = this.writeTimes[0] ?? now
      const leftMs = MOCK_THROTTLE_WINDOW_MS - (now - oldest)
      throw new ApiError(
        'TOO_MANY_REQUESTS',
        429,
        '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.',
        { details: { retryAfterSec: Math.max(1, Math.ceil(leftMs / 1000)) } },
      )
    }
    this.writeTimes.push(now)

    return this.toItem(this.push(ME, body))
  }

  remove(commentId: string): void {
    const row = this.rows.find((candidate) => candidate.id === BigInt(commentId))
    if (row === undefined || row.deletedAt !== null) {
      throw new ApiError('COMMENT_NOT_FOUND', 404, '댓글을 찾을 수 없습니다.')
    }
    if (row.author.userId !== ME.userId) {
      throw new ApiError('FORBIDDEN', 403, '본인이 작성한 댓글만 삭제할 수 있습니다.')
    }
    row.deletedAt = new Date().toISOString()
  }
}

function storeFor(eventId: string): Store {
  const found = stores.get(eventId)
  if (found !== undefined) return found
  const created = new Store()
  stores.set(eventId, created)
  return created
}

/** 목업도 네트워크처럼 한 박자 쉰다. 로딩 상태가 한 프레임이라도 보여야 확인할 수 있다. */
function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), 120))
}

export class MockEventCommentsAdapter implements EventCommentsAdapter {
  list(request: ListCommentsRequest): Promise<CommentsPage> {
    return delay(storeFor(request.eventId).list(request))
  }

  create(eventId: string, body: string): Promise<EventComment> {
    return delay(null).then(() => storeFor(eventId).create(body))
  }

  remove(commentId: string): Promise<void> {
    /*
      목업은 이벤트별로 저장소를 나눠 두는데 삭제 경로에는 eventId 가 없다 — 서버와 같은
      모양이다(댓글 id 가 전역 유일해서 경로에 끼우지 않는다). 그래서 전부 뒤져 찾는다.
    */
    return delay(null).then(() => {
      for (const store of stores.values()) {
        try {
          store.remove(commentId)
          return
        } catch (cause) {
          if (cause instanceof ApiError && cause.code === 'COMMENT_NOT_FOUND') continue
          throw cause
        }
      }
      throw new ApiError('COMMENT_NOT_FOUND', 404, '댓글을 찾을 수 없습니다.')
    })
  }
}
