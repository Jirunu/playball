// 응모 이벤트 등록 폼 검증. **아무것도 import 하지 않는다** — 컴포넌트를 참조하지 않는다.
//
// 검증은 각각 **어떤 필드의 문제인지** 알려준다. 화면은 그 키로 초점을 옮긴다 — 상단
// 요약만 띄우면 긴 폼에서 어디를 고쳐야 하는지 찾아 헤맨다.

/** 폼 필드 키. `RaffleEventForm` 과 같은 키라 화면의 `id` 와 1:1 로 맞춘다. */
export type CreateFormField =
  | 'title'
  | 'opensAtDate'
  | 'opensAtTime'
  | 'closesAtDate'
  | 'closesAtTime'
  | 'entryPrice'
  | 'prizeName'
  | 'prizeQuantity'
  | 'prizeDescription'
  | 'prizeImageUrl'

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
  'prizeDescription',
  'prizeImageUrl',
] as const

/**
 * 검증이 보는 값. `RaffleEventForm` 과 같은 모양이다.
 *
 * 선택 필드(설명·이미지)도 **길이는 본다** — 비어 있으면 매퍼가 키 자체를 빼지만
 * (`api/adminRaffleEventsApi.ts`), 값이 있으면 서버의 `@Length` 에 걸린다.
 */
export type CreateFormInput = {
  title: string
  opensAtDate: string
  opensAtTime: string
  closesAtDate: string
  closesAtTime: string
  entryPrice: string
  prizeName: string
  prizeQuantity: string
  prizeDescription: string
  prizeImageUrl: string
}

const TITLE_MAX = 200

/*
  🔴 **아래 네 상수는 백엔드 DTO 와 같은 값이어야 한다.** 화면이 더 느슨하면 관리자가 다
  채운 뒤 400 을 보고, 어느 칸이 문제인지는 서버가 알려주지 않는다.

  출처: `be/src/modules/raffle-events/dto/create-raffle-event.request.dto.ts`
  (`@Length(1, 200)` · `@Length(1, 1000)` · `@Length(1, 500)` · `MAX_PRIZE_QUANTITY`).

  화면의 `maxLength` 속성도 여기서 가져간다 — 숫자를 입력칸·검증·문구에 각각 적으면
  한 곳만 고쳐지는 날이 온다 (S15P21A503-808).
*/

/** 상품명 최대 길이. */
export const PRIZE_NAME_MAX = 200

/** 상품 설명 최대 길이. 선택 필드다. */
export const PRIZE_DESCRIPTION_MAX = 1000

/** 상품 이미지 URL 최대 길이. 선택 필드다. **형식은 보지 않는다** — 길이만 본다. */
export const PRIZE_IMAGE_URL_MAX = 500

/** 당첨 인원 상한. 서버의 `MAX_PRIZE_QUANTITY` 와 같은 값이다. */
export const PRIZE_QUANTITY_MAX = 10_000

/**
 * 1엔트리당 차감 마일리지의 상한 (S15P21A503-843).
 *
 * 🔴 **장수 상한과 다른 것을 막는다.** `entryAmount.ts` 의 `MAX_ENTRY_QUANTITY`(10,000)는
 * **사용자가 한 번에 넣는 응모권 수**이고, 이것은 **관리자가 정하는 한 장 가격**이다.
 * 값이 우연히 같아 헷갈리기 쉬우니 한쪽을 고칠 때 다른 쪽을 따라 고치지 않는다.
 *
 * 🔴 **총 소모 마일리지(`entryPrice × quantity`)에는 상한이 없다** (사용자 결정 2026-09-21).
 * 막는 것은 한 장 가격 하나다.
 *
 * 🔴 **화면 제한이지 서버 계약이 아니다.** `create-raffle-event.request.dto.ts:122` 는
 * `@Matches(/^[1-9][0-9]*$/)` 뿐이라 API 를 직접 부르면 이 상한 밖도 통과한다.
 *
 * ⚠️ **`maxLength` 로 자릿수를 자르지 않는다** (당첨 인원과 같은 이유: 앞에서부터 잘라내면
 * `10000` 을 치다가 조용히 다른 수가 된다). 대신 입력칸이 `clampNumericInput` 으로 상한값
 * 자체에 세운다 — 그래서 S15P21A503-878 에서 `export` 로 바꿨다. `-843` 은 *"파일 밖에서
 * 쓸 곳이 없다"* 며 비공개로 뒀는데, 입력칸이 같은 상한을 알아야 해서 전제가 바뀌었다.
 * 숫자를 두 곳에 적는 것보다 낫다.
 */
export const ENTRY_PRICE_MAX = 10_000

/**
 * 네 자리 연도의 `YYYY-MM-DD`.
 *
 * `<input type="date">` 는 연도를 네 자리로 제한하지 않는다 — HTML 명세가 275760년까지
 * 허용해서 `"202699-09-09"` 가 정상 입력으로 들어오고, `max` 속성을 붙여도 브라우저는 막지
 * 않는다. 아래 시각 비교가 **사전순 = 시간순**에 기대므로 자릿수가 어긋나면 판정이
 * 뒤집힌다 (`betting-events/components/AdminEventCreate.tsx` 의 `DATE_PATTERN` 과 같다).
 */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** 문구에 넣는 한계값의 천 단위 구분. `1000자` 보다 `1,000자` 가 한눈에 읽힌다. */
function format(limit: number): string {
  return limit.toLocaleString('ko-KR')
}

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
 * 오늘(KST)의 `"YYYY-MM-DD"`. 날짜 칸의 `min` 속성에 쓴다.
 *
 * ⚠️ **안내일 뿐 판정이 아니다.** 브라우저는 `min` 밖의 값도 받는다(폼이 `noValidate` 다).
 * 실제 차단은 아래 `validateCreateForm` 이 한다 — 달력에서 지난 날짜를 흐리게 만들어
 * 고르기 전에 알려주는 것이 목적이다.
 */
export function kstToday(now: number): string {
  return toKstComparable(now).slice(0, 10)
}

/**
 * 등록 폼을 검증한다.
 *
 * 제목 필수·200자 이하 / 시작·마감 필수·연도 네 자리 / **시작이 현재보다 뒤** /
 * 마감이 시작보다 뒤 / **마감이 현재보다 뒤** / 기준 마일리지 1 이상 정수 /
 * 상품명 필수·200자 이하 / 당첨 인원 1 이상 정수·10,000 이하 /
 * 상품 설명·이미지 URL 은 **있을 때만** 길이.
 *
 * ⚠️ **여기서 통과했다고 등록이 되는 것은 아니다.** 서버가 다시 본다. 이 함수는 *"보낼 만한
 * 값인가"* 까지만 답한다 — 왕복 없이 고칠 수 있는 것을 미리 잡는 것이 목적이다.
 *
 * ## 시작 시각 — 방침이 한 번 뒤집혔다
 *
 * ⚠️ 여기에 오래 **"마감만 과거를 막는다. 시작은 막지 않는다"** 고 적혀 있었다. 근거는
 * 지금도 사실이다 — 서버의 `assertConsistent`
 * (`be/src/modules/raffle-events/raffle-events.service.ts:463`)가 보는 것은 정확히 둘이고
 * (`closesAt` 이 현재 이하면 400, `opensAt` 이 `closesAt` 이상이면 400), **`opensAt` 이
 * 과거인지는 서버가 보지 않는다.** 화면이 서버보다 엄격하면 서버가 받는 값을 화면만
 * 거부하는 상태가 된다는 것이 그때의 판단이었다.
 *
 * 🔴 **2026-09-18, 사용자가 그 방침을 뒤집었다 (S15P21A503-808).** 베팅 이벤트 등록 폼
 * (`betting-events/components/AdminEventCreate.tsx`)이 이미 시작·마감 둘 다 과거를 막고
 * 날짜 칸에 `min` 과 연도 방어까지 갖고 있어서, **같은 관리자가 쓰는 두 폼이 서로 다르게
 * 굴었다.** 지난 시각으로 여는 운영 사정보다 두 폼이 같게 구는 쪽을 골랐다. 즉 이것은
 * 서버 계약이 바뀐 것이 아니라 **화면 정책**이다 — API 를 직접 부르면 여전히 통과한다.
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
  else if (!DATE_PATTERN.test(form.opensAtDate)) errors.opensAtDate = '연도를 네 자리로 써 주세요.'
  if (form.opensAtTime === '') errors.opensAtTime = '응모 시작 시각을 정해 주세요.'
  if (form.closesAtDate === '') errors.closesAtDate = '응모 마감 날짜를 정해 주세요.'
  else if (!DATE_PATTERN.test(form.closesAtDate))
    errors.closesAtDate = '연도를 네 자리로 써 주세요.'
  if (form.closesAtTime === '') errors.closesAtTime = '응모 마감 시각을 정해 주세요.'

  /*
    칸이 다 채워지고 **형식까지 맞았을 때만** 시각을 비교한다. 비어 있는 칸에 "마감이
    시작보다 빠릅니다" 를 얹으면 사용자는 무엇을 고쳐야 하는지 알 수 없고, 연도 자릿수가
    어긋난 값은 사전순 비교 자체가 성립하지 않는다.
  */
  const hasOpensAt = errors.opensAtDate === undefined && errors.opensAtTime === undefined
  const hasClosesAt = errors.closesAtDate === undefined && errors.closesAtTime === undefined
  const nowKst = toKstComparable(now)

  /*
    🔴 시작도 과거를 막는다 — 서버는 보지 않는 **화면 정책**이다 (위 주석 참고).
    시작 두 칸만 있으면 판정할 수 있으므로 마감을 기다리지 않는다.
  */
  if (hasOpensAt && toComparable(form.opensAtDate, form.opensAtTime) <= nowKst) {
    errors.opensAtDate = '응모 시작은 현재 시각보다 뒤여야 해요.'
  }

  if (hasOpensAt && hasClosesAt) {
    const opens = toComparable(form.opensAtDate, form.opensAtTime)
    const closes = toComparable(form.closesAtDate, form.closesAtTime)

    if (closes <= opens) {
      // 마감 칸에 붙인다 — 고칠 가능성이 높은 쪽이고, 초점도 그리로 간다.
      errors.closesAtDate = '응모 마감은 시작보다 뒤여야 합니다.'
    } else if (closes <= nowKst) {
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
  } else if (Number(form.entryPrice.trim()) > ENTRY_PRICE_MAX) {
    // `PRIZE_QUANTITY_MAX` 와 같은 이유로 `Number` 다 — 위에서 숫자만 남았고 비교뿐이라
    // 안전 정수를 넘어도 "1만보다 크다" 는 뒤집히지 않는다.
    errors.entryPrice = `1엔트리당 마일리지는 ${format(ENTRY_PRICE_MAX)} M 이내여야 해요.`
  }

  const prizeName = form.prizeName.trim()
  if (prizeName === '') {
    errors.prizeName = '상품명을 입력해 주세요.'
  } else if (prizeName.length > PRIZE_NAME_MAX) {
    errors.prizeName = `상품명은 ${PRIZE_NAME_MAX}자 이내여야 해요.`
  }

  if (form.prizeQuantity.trim() === '') {
    errors.prizeQuantity = '당첨 인원을 입력해 주세요.'
  } else if (!isPositiveInteger(form.prizeQuantity)) {
    errors.prizeQuantity = '1 이상의 정수만 입력해 주세요.'
  } else if (Number(form.prizeQuantity.trim()) > PRIZE_QUANTITY_MAX) {
    /*
      `Number` 로 바꿔 비교한다. 위에서 숫자만 남은 것을 확인했고, 자릿수가 아무리 길어도
      상한(1만)과의 대소는 뒤집히지 않는다 — 안전 정수를 넘으면 값은 흐려져도 "크다" 는
      그대로다. (마일리지는 곱셈을 하므로 `BigInt` 를 쓰지만 여기는 비교뿐이다.)
    */
    errors.prizeQuantity = `당첨 인원은 ${format(PRIZE_QUANTITY_MAX)}명 이내여야 해요.`
  }

  /*
    ⚠️ 설명과 이미지 URL 은 **선택 필드다.** 비어 있으면 매퍼가 키 자체를 빼므로
    (`api/adminRaffleEventsApi.ts`) 서버의 `@Length(1, …)` 에 걸릴 일이 없다.
    **빈 값을 오류로 만들지 않는다.** 길이만 본다.

    이미지 URL 의 **형식은 보지 않는다.** 서버도 `@IsString()` 이고, 화면이 혼자 엄격해지면
    서버가 받는 값을 화면만 거부하게 된다 (S15P21A503-808 범위 밖).
  */
  const prizeDescription = form.prizeDescription.trim()
  if (prizeDescription.length > PRIZE_DESCRIPTION_MAX) {
    errors.prizeDescription = `상품 설명은 ${format(PRIZE_DESCRIPTION_MAX)}자 이내여야 해요.`
  }

  const prizeImageUrl = form.prizeImageUrl.trim()
  if (prizeImageUrl.length > PRIZE_IMAGE_URL_MAX) {
    errors.prizeImageUrl = `상품 이미지 URL 은 ${format(PRIZE_IMAGE_URL_MAX)}자 이내여야 해요.`
  }

  return errors
}

/** 첫 번째 오류 필드. 없으면 `null` — 초점을 옮길 곳이 없다는 뜻이다. */
export function firstInvalidField(errors: CreateFormErrors): CreateFormField | null {
  return CREATE_FIELD_ORDER.find((field) => errors[field] !== undefined) ?? null
}
