// 알림 종류. `fe` 와 `be` 가 함께 쓴다 (S15P21A503-870).
//
// **왜 공용인가** — 알림 행은 `type` 과 `targetId` 만 갖는다. 완성된 문장을 저장하지 않으므로
// **문구를 만드는 것은 화면 몫**이고, FE 티켓 둘(-880 알림함 · -881 토스트)이 종류별로 다른
// 문구·아이콘을 그린다. `NFT_MINT_STATUSES` 가 *"FE 가 화면에 보여줘야 하면 공용"* 기준으로
// 공유 패키지에 있는 것과 같은 판단이다.
//
// `statuses.ts` 와 같은 방식으로 `as const` 배열 + 인덱스 유니온을 쓴다. TS `enum` 은
// `fe` 의 `erasableSyntaxOnly` 와 함께 쓸 수 없다.

/**
 * 사용자에게 남길 알림의 종류.
 *
 * | 값 | 언제 | `targetId` 가 가리키는 것 | 붙이는 티켓 |
 * |---|---|---|---|
 * | `BET_REJECTED` | 베팅이 `REJECTED` 로 전이 | `bets.id` | [S15P21A503-871] |
 * | `CHARGE_FAILED` | 충전 원장이 `FAILED` 로 전이 | `point_transactions.id` | [S15P21A503-872] |
 * | `WITHDRAWAL_FAILED` | 인출 원장이 `FAILED` 로 전이 | `point_transactions.id` | [S15P21A503-892] |
 * | `EVENT_CANCELLED` | 이벤트가 `CANCELLED` 로 전이 | `betting_events.id` | [S15P21A503-874] |
 * | `NFT_GENERATION_FAILED` | NFT 이미지 생성이 `FAILED` 로 전이 | `nft_mints.id` | [S15P21A503-893] |
 *
 * 🔴 **`targetId` 가 어느 표의 id 인지는 이 값이 결정한다.** 표를 가로지르는 FK 를 걸 수 없어
 * DB 는 그 대응을 지켜 주지 못한다 — 읽는 쪽(-876)이 종류로 분기해 조인할 표를 고른다.
 * 그래서 값을 늘릴 때는 **대상 표를 위 표에 함께 적는다.**
 *
 * ⚠️ **DB 는 이 목록을 강제하지 않는다.** `notifications.type` 이 `VarChar(40)` 이고 FK 도
 * CHECK 도 없다 (`nft_mints.status` · `user_consents.type` 과 같다). 오타를 막는 곳은
 * 이 파일뿐이다.
 *
 * ⚠️ **값을 늘리려면 실제 적재 티켓을 함께 확정하라.** 호출 계획 없이 선언만 늘리면 화면에
 * 영영 나타나지 않는 종류가 목록에 남는다 — `TX_BATCH_STATUSES` 가 겪은 일이다.
 */
export const NOTIFICATION_TYPES = [
  'BET_REJECTED',
  'CHARGE_FAILED',
  'WITHDRAWAL_FAILED',
  'EVENT_CANCELLED',
  'NFT_GENERATION_FAILED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
