/**
 * 목업 포인트 잔액의 **유일한 출처** (S15P21A503-384).
 *
 * 전에는 잔액이 두 곳에 따로 있었다 — `mockAuthAdapter` 의 계정별 시드와 `mockBetsAdapter` 의
 * `private balance`. 그래서 **베팅해도 내 정보 잔액이 그대로**였고, 수령해도 늘지 않았다.
 * (`mockBetsAdapter` 주석이 그 사실을 적어 두고 있었다: *"인증 목업의 잔액과 이어져 있지 않다"*.)
 *
 * 이제 값의 정본은 `MOCK_USERS[].pointBalance` 하나다. `GET /users/{userId}` 가 읽는 그 값을 직접
 * 고치므로
 * **계정별 잔액이 따라온다** — 인증 목업이 현재 로그인한 유저를 알기 때문이다.
 *
 * ⚠️ **목업 전용이다.** 실서버에서 잔액을 움직이는 것은 인덱서이고, 프론트는 `GET /users/{userId}` 로
 * 읽기만
 * 한다. 이 파일이 하는 일은 서버가 없을 때 그 움직임을 흉내 내는 것뿐이다.
 */

import { findMockUserByAccessToken } from '@/features/auth/adapters/mockAuthAdapter'

/** 로그인하지 않았으면 `null`. 목업 화면은 인증 가드 뒤에 있어 실제로는 거의 없다. */
export function readPointBalance(): string | null {
  return findMockUserByAccessToken()?.pointBalance ?? null
}

/**
 * 포인트를 쓴다 (베팅 접수·인출 접수).
 *
 * 잔액이 모자라면 `false` 를 준다 — 던지지 않는 것은 **부르는 쪽마다 오류 코드가 다르기**
 * 때문이다(`BET_INSUFFICIENT_BALANCE` vs `WITHDRAW_INSUFFICIENT_BALANCE`).
 */
export function spendPoints(amount: bigint): boolean {
  const user = findMockUserByAccessToken()
  if (user === undefined) return false

  const balance = BigInt(user.pointBalance)
  if (amount > balance) return false

  user.pointBalance = (balance - amount).toString()
  // 인출 가용액도 함께 줄인다. 목업은 soft/hard 를 나누지 않으므로 0 에서 멈추게만 한다
  // (S15P21A503-418). 실서버는 무엇을 썼는지에 따라 두 값이 다르게 움직인다.
  const withdrawable = BigInt(user.withdrawableBalance) - amount
  user.withdrawableBalance = (withdrawable < 0n ? 0n : withdrawable).toString()
  return true
}

/** 포인트를 받는다 (충전 확정·수령 확정). 실서버에서는 인덱서가 하는 일이다. */
export function earnPoints(amount: bigint): void {
  const user = findMockUserByAccessToken()
  if (user === undefined) return

  user.pointBalance = (BigInt(user.pointBalance) + amount).toString()
  user.withdrawableBalance = (BigInt(user.withdrawableBalance) + amount).toString()
}

/* ── 마일리지 (S15P21A503-373) ── */

/**
 * 마일리지도 여기서 움직인다. **파일 이름이 포인트만 말하지만 두 화폐를 다룬다.**
 *
 * 응모 투입 목업이 잔액을 깎아야 하는데, 마일리지 잔액이 `MOCK_USERS[].mileageBalance` 에
 * 시드로만 박혀 있고 움직일 자리가 없었다. `features/raffle-events` 안에 따로 두면 위에
 * 적힌 `-384` 의 실수를 화폐만 바꿔 그대로 반복하게 된다 — **응모에 넣어도 내 정보의
 * 마일리지가 그대로**인 상태.
 *
 * 그래서 포인트와 같은 자리에 둔다. 정본은 `GET /users/:userId` 가 읽는 `MOCK_USERS[].mileageBalance`
 * 하나뿐이다.
 *
 * ⚠️ **목업 전용이다.** 실서버에서 마일리지를 깎는 것은 백엔드의 투입 트랜잭션이고,
 * 프론트는 응답에 실려 오는 잔액을 읽기만 한다.
 */
export function readMileageBalance(): string | null {
  return findMockUserByAccessToken()?.mileageBalance ?? null
}

/**
 * 마일리지를 쓴다 (응모 투입).
 *
 * `spendPoints` 와 같이 모자라면 던지지 않고 `false` 를 준다 — 부르는 쪽이 자기 오류 코드로
 * 바꾼다. 응모 투입은 400 대가 아니라 **422** 다.
 */
export function spendMileage(amount: bigint): boolean {
  const user = findMockUserByAccessToken()
  if (user === undefined) return false

  const balance = BigInt(user.mileageBalance)
  if (amount > balance) return false

  user.mileageBalance = (balance - amount).toString()
  return true
}
