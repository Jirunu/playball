/**
 * 지난 경기 씨앗 — **목업들이 공유하는 유일한 출처** (S15P21A503-384).
 *
 * 경기 제목을 참가 내역 목업과 수령 목업이 각자 적어 두면, 한쪽만 고쳐지는 날 같은 경기가
 * 화면마다 다른 이름으로 나온다. 실제로 그 일이 있었다 — 참가 내역은 `지난 경기 #38`,
 * 수령 화면도 `지난 경기 #38`, 그런데 이벤트 상세에는 그 경기가 아예 없었다.
 *
 * **번호 하나가 확인할 경우 하나**다. 어느 번호가 무엇을 재현하는지는 쓰는 쪽 표에 있다 —
 * `mockBetsAdapter`(참가 상태·정산 종류)와 `mockClaimsAdapter`(수령 분기).
 */
export type MockPastEvent = { id: string; home: string; away: string }

/** 52 부터 42 까지. 앞이 홈, 뒤가 원정이다. */
export const MOCK_PAST_EVENTS: MockPastEvent[] = [
  { id: '52', home: '한화 이글스', away: '두산 베어스' },
  { id: '51', home: 'LG 트윈스', away: '삼성 라이온즈' },
  { id: '50', home: 'KT 위즈', away: '롯데 자이언츠' },
  { id: '49', home: 'SSG 랜더스', away: 'NC 다이노스' },
  { id: '48', home: 'KIA 타이거즈', away: '키움 히어로즈' },
  { id: '47', home: '두산 베어스', away: 'KT 위즈' },
  { id: '46', home: '삼성 라이온즈', away: 'SSG 랜더스' },
  { id: '45', home: '롯데 자이언츠', away: 'LG 트윈스' },
  { id: '44', home: 'NC 다이노스', away: '한화 이글스' },
  { id: '43', home: '키움 히어로즈', away: 'KIA 타이거즈' },
  { id: '42', home: 'LG 트윈스', away: 'NC 다이노스' },
]

/** 취소된 경기. 참가 내역이 이 경기를 취소 환불로 말한다. */
export const MOCK_CANCELLED_EVENT_ID = '52'

const BY_ID = new Map(MOCK_PAST_EVENTS.map((event) => [event.id, event]))

/** 목록·상세와 같은 제목. 모르는 번호면 `null` 이다 — 부르는 쪽이 자기 씨앗을 쓴다. */
export function mockEventTitle(eventId: string): string | null {
  const event = BY_ID.get(eventId)
  return event === undefined ? null : `${event.home} vs ${event.away}`
}

/** 그 경기의 선택지 라벨. `optionIndex` 는 0 이 홈이다. */
export function mockOptionLabel(eventId: string, optionIndex: number): string | null {
  const event = BY_ID.get(eventId)
  if (event === undefined) return null
  return `${optionIndex === 0 ? event.home : event.away} 승`
}
