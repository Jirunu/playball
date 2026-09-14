// 응모 이벤트 등록 폼 검증. **아무것도 import 하지 않는다** — 컴포넌트를 참조하지 않는다.
//
// 검증 항목은 일곱이고, 각각 **어떤 필드의 문제인지** 알려준다. 화면은 그 키로 초점을
// 옮긴다 — 상단 요약만 띄우면 긴 폼에서 어디를 고쳐야 하는지 찾아 헤맨다.

/** 폼 필드 키. `RaffleEventForm` 의 부분집합이라 화면의 `id` 와 1:1 로 맞춘다. */
export type CreateFormField =
  | 'title'
  | 'opensAtDate'
  | 'opensAtTime'
  | 'closesAtDate'
  | 'closesAtTime'
  | 'entryPrice'
  | 'prizeName'
  | 'prizeQuantity'

/** 필드 하나에 문구 하나. 없는 키는 통과한 것이다. */
export type CreateFormErrors = Partial<Record<CreateFormField, string>>

/**
 * 오류를 훑는 순서. **화면 배치 순서와 같다** — 첫 번째 오류 필드로 초점을 옮길 때 쓴다.
 *
 * 배치가 바뀌면 이 배열도 바꾼다. 순서가 어긋나면 사용자가 화면 아래쪽으로 튕겼다가 다시
 * 위로 올라온다.
 */
export const CREATE_FIELD_ORDER: readonly CreateFormField[] = [
  'title',
  'opensAtDate',
  'opensAtTime',
  'closesAtDate',
  'closesAtTime',
  'entryPrice',
  'prizeName',
  'prizeQuantity',
] as const

/** 검증이 보는 값. `RaffleEventForm` 중 선택 필드(설명·이미지)를 뺀 것이다. */
export type CreateFormInput = {
  title: string
  opensAtDate: string
  opensAtTime: string
  closesAtDate: string
  closesAtTime: string
  entryPrice: string
  prizeName: string
  prizeQuantity: string
}

const TITLE_MAX = 200

/** 앞자리 0 이 없는 양의 정수 문자열. 백엔드도 같은 모양을 요구한다. */
function isPositiveInteger(value: string): boolean {
  return /^[1-9]\d*$/.test(value.trim())
}

/**
 * 날짜와 시각을 **문자열 그대로** 비교 가능한 한 줄로 잇는다.
 *
 * 🔴 `Date` 를 만들지 않는다. `"YYYY-MM-DDTHH:MM"` 은 **사전순 비교가 곧 시간순 비교**라
 * 파싱할 이유가 없다. `Date` 를 거치면 브라우저 타임존이 끼어들어, 같은 입력이 기기마다
 * 다르게 판정될 수 있다 — 등록 요청이 오프셋을 직접 붙이는 것과 같은 이유다.
 */
function toComparable(date: string, time: string): string {
  return `${date}T${time}`
}

/** 한국 표준시 오프셋. 1988년 이후 서머타임이 없어 고정이다. */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000

/**
 * 지금을 폼과 **같은 자** 위에 올린다 — `"YYYY-MM-DDTHH:MM"` 꼴의 KST 벽시계다.
 *
 * 🔴 `Date` 의 로컬 필드(`getHours()` 등)를 읽지 않는다. UTC 밀리초에 오프셋을 더한 뒤
 * `toISOString()` 의 UTC 필드를 잘라 쓰면 **브라우저 타임존과 무관하게 같은 값**이 나온다.
 * 폼의 입력값은 KST 벽시계고(화면이 *"한국 시간(KST, +09:00) 기준입니다"* 라고 안내한다),
 * 등록 요청도 같은 오프셋을 문자열로 붙인다(`api/adminRaffleEventsApi.ts` 의 `toOffsetIso`).
 * 여기만 로컬 시각을 쓰면 다른 타임존 기기에서 판정이 어긋난다.
 */
function toKstComparable(now: number): string {
  return new Date(now + KST_OFFSET_MS).toISOString().slice(0, 16)
}

/**
 * 등록 폼을 검증한다.
 *
 * **일곱 항목**: 제목 필수·200자 이하 / 시작·마감 필수 / 마감이 시작보다 뒤 /
 * **마감이 현재보다 뒤** / 기준 마일리지 1 이상 정수 / 상품명 필수 / 당첨 인원 1 이상 정수.
 *
 * ⚠️ **여기서 통과했다고 등록이 되는 것은 아니다.** 서버가 다시 본다. 이 함수는 *"보낼 만한
 * 값인가"* 까지만 답한다 — 왕복 없이 고칠 수 있는 것을 미리 잡는 것이 목적이다.
 *
 * ⚠️ **마감만 과거를 막는다. 시작은 막지 않는다.** 서버의 `assertConsistent`
 * (`be/src/modules/raffle-events/raffle-events.service.ts:463`)가 보는 것이 정확히 둘이다 —
 * `closesAt` 이 현재 이하면 400, `opensAt` 이 `closesAt` 이상이면 400. **`opensAt` 이
 * 과거인지는 서버가 보지 않는다.** 이미 열려 있는 것으로 만들어야 하는 운영 사정이 있을 수
 * 있고, 화면이 서버보다 엄격하면 **서버가 받는 값을 화면만 거부하는 상태**가 된다.
 *
 * ⚠️ 전에 이 자리에 *"백엔드가 막지 않는다(등록 시점 기준 검사가 없다)"* 고 적혀 있었는데
 * **`closesAt` 에 대해서는 틀린 말이었다.** 서버가 400 `VALIDATION_FAILED` 로 막는데 화면이
 * 통과시켜, 관리자는 어느 칸이 틀렸는지 화면에서 안내받지 못했다 (S15P21A503-438).
 *
 * @param now 기준 시각(ms). 인자로 받는다 — 이 모듈은 순수함수만 두고, 렌더 중 `Date.now()`
 *   를 부르면 같은 입력이 매번 다르게 판정된다 (`lib/raffleStage.ts` 와 같은 규칙)
 */
export function validateCreateForm(form: CreateFormInput, now: number): CreateFormErrors {
  const errors: CreateFormErrors = {}

  const title = form.title.trim()
  if (title === '') {
    errors.title = '제목을 입력해 주세요.'
  } else if (title.length > TITLE_MAX) {
    errors.title = `제목은 ${TITLE_MAX}자까지 쓸 수 있습니다. 지금 ${title.length}자입니다.`
  }

  if (form.opensAtDate === '') errors.opensAtDate = '응모 시작 날짜를 정해 주세요.'
  if (form.opensAtTime === '') errors.opensAtTime = '응모 시작 시각을 정해 주세요.'
  if (form.closesAtDate === '') errors.closesAtDate = '응모 마감 날짜를 정해 주세요.'
  if (form.closesAtTime === '') errors.closesAtTime = '응모 마감 시각을 정해 주세요.'

  /*
    네 칸이 다 채워졌을 때만 순서를 본다. 비어 있는 칸에 "마감이 시작보다 빠릅니다" 를
    얹으면 사용자는 무엇을 고쳐야 하는지 알 수 없다 — 빈 칸을 먼저 채우게 한다.
  */
  const hasAllTimes =
    form.opensAtDate !== '' &&
    form.opensAtTime !== '' &&
    form.closesAtDate !== '' &&
    form.closesAtTime !== ''

  if (hasAllTimes) {
    const opens = toComparable(form.opensAtDate, form.opensAtTime)
    const closes = toComparable(form.closesAtDate, form.closesAtTime)

    if (closes <= opens) {
      // 마감 칸에 붙인다 — 고칠 가능성이 높은 쪽이고, 초점도 그리로 간다.
      errors.closesAtDate = '응모 마감은 시작보다 뒤여야 합니다.'
    } else if (closes <= toKstComparable(now)) {
      /*
        둘 다 어긋나면 순서 오류를 먼저 보여준다. 한 필드에 문구는 하나뿐이고, 마감을
        시작 뒤로 미루는 것이 대개 과거도 함께 벗어나는 방향이다.
      */
      errors.closesAtDate = '응모 마감은 현재 시각보다 뒤여야 합니다.'
    }
  }

  if (form.entryPrice.trim() === '') {
    errors.entryPrice = '1엔트리당 마일리지를 입력해 주세요.'
  } else if (!isPositiveInteger(form.entryPrice)) {
    errors.entryPrice = '1 이상의 정수만 입력해 주세요.'
  }

  if (form.prizeName.trim() === '') {
    errors.prizeName = '상품명을 입력해 주세요.'
  }

  if (form.prizeQuantity.trim() === '') {
    errors.prizeQuantity = '당첨 인원을 입력해 주세요.'
  } else if (!isPositiveInteger(form.prizeQuantity)) {
    errors.prizeQuantity = '1 이상의 정수만 입력해 주세요.'
  }

  return errors
}

/** 첫 번째 오류 필드. 없으면 `null` — 초점을 옮길 곳이 없다는 뜻이다. */
export function firstInvalidField(errors: CreateFormErrors): CreateFormField | null {
  return CREATE_FIELD_ORDER.find((field) => errors[field] !== undefined) ?? null
}
