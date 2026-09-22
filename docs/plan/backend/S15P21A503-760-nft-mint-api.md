# [S15P21A503-760] NFT 민팅 API (관문·마일리지 차감·핀) — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-760](https://ssafy.atlassian.net/browse/S15P21A503-760) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) |
| 브랜치 | `feature/S15P21A503-760-nft-mint-api` (`develop` 기준) |
| 담당 · SP | 이예준 · 5 · **High** |
| 근거 | [`adr/0016`](../../adr/0016-nft-mint-mileage-deduction.md) §결정 1·2 · [`adr/0014`](../../adr/0014-nft-image-pin-on-mint.md) · [`pinata_integration.md`](../../pinata_integration.md) §5 |

**완료 기준(티켓 원문)**

1. 선검사(비차감) → Pinata 업로드 → [마일리지 차감 + `imageCid` 기록] 한 트랜잭션 순서로 돈다
2. 차감은 `updateMany` 의 `where` 에 잔액 조건을 실어 판정과 차감을 한 문장으로 한다
3. 관문에 실패하면 방금 올린 파일을 `unpin` 하고 끝낸다
4. 차감액을 `spentMileage` 에 스냅샷으로 남기고 발행 비용 상수(1,000 MLG)를 정의한다

---

## 1. 재료는 이미 다 있다

| 재료 | 티켓 | 상태 |
|---|---|---|
| `nft_mints` 표 + 관문(부분 유니크 인덱스) | -715 | ✅ develop |
| Pinata 업로드·삭제 클라이언트 | -716 | ✅ develop |
| 비용·차감 시점·환불 결정 (ADR-0016) | -717 | ✅ develop |
| 인덱서 ERC-721 방어 | -714 | ✅ develop |

**이 티켓이 그것들을 처음으로 이어 붙인다.**

## 2. 🔴 착수 전에 풀어야 할 설계 문제 — ADR 두 개가 맞물려 순서를 막는다

**이건 구현 중에 발견되면 늦는 문제라 먼저 적는다.**

[ADR-0015 §결정 4](../../adr/0015-player-card-contract.md) 가 사용자 서명 구조를 이렇게 고정했다.

```
MintCard(address owner, string cid, uint256 nonce, uint64 deadline)
                        ^^^^^^^^^^
```

**서명에 `cid` 가 들어간다.** 그런데 [`pinata_integration.md` §5](../../pinata_integration.md) 가
고정한 순서는 *"② 업로드 → ③ `imageCid` 기록 → ⑤ 체인 전송"* 이라 **CID 는 업로드가 끝나야
존재한다.**

> **사용자는 아직 존재하지 않는 값에 서명할 수 없다.**

가능한 길이 셋이다.

| | 방식 | 대가 |
|---|---|---|
| **A (제안)** | 민팅을 **두 단계**로 나눈다 — ① 발행 API(업로드·관문·차감) 가 `cid` 를 돌려주고, ② 사용자가 그 `cid` 로 서명해 별도 API 로 제출 | 사용자 조작이 두 번이다. **차감 후 서명 전에 이탈**하면 환불 경로가 필요하다(`-762` 가 다룰 범위가 늘어난다) |
| **B** | BE 가 업로드 **전에** CID 를 직접 계산해 사용자에게 주고, 서명을 받은 뒤 업로드한다 | 조작이 한 번이다. 다만 **Pinata 가 매기는 CID 와 정확히 같아야** 하고, 계산 라이브러리가 새 의존성이다. 다르면 서명이 무효가 된다 |
| **C** | 서명에서 `cid` 를 뺀다 | ❌ **컨트랙트 재배포**가 필요하다. `-700`~`-703` 이 이미 끝났고 `-704` 가 배포를 기다린다 |

**A 를 제안한다.** B 는 CID 계산이 Pinata 와 한 글자라도 다르면 **서명이 통째로 무효**가 되는데
그것을 미리 검증할 방법이 지금 없다. C 는 컨트랙트를 다시 여는 일이다.

### ✅ **A 로 확정됐다** (2026-09-18, 담당자 결정)

그래서 **이 티켓의 범위는 "발행 API"(관문 통과)까지**다. 서명 제출은 `-761`(전송 워커) 쪽이
받는다.

**함께 받은 UX 지침** — *"이미지를 생성한 뒤에 유저에게 알림을 띄워서 서명을 받은 뒤 NFT 로
올린다."* 사용자 흐름이 이렇게 된다.

```
생성 완료(DECIDING)  →  알림  →  사용자가 민팅 선택
                                      ↓
                          이 티켓: 업로드 · 관문 · 차감  →  cid 반환
                                      ↓
                          사용자가 그 cid 로 서명       →  -761 이 받아 전송
```

⚠️ **이 지침은 `-759`(수신 워커)·`-767`(FE 화면)에 걸린다. 이 티켓의 범위는 아니다.**
그리고 🔴 **알림 인프라가 없다** — `NOTI_ADAPTER` 가 `env.schema.ts` 에 값으로만 있고 포트·
어댑터·모듈이 하나도 없다(`be/src` 전체 확인). 폴링으로 갈지 알림을 만들지는 그 티켓들이
정해야 한다.

## 3. 현재 상태

### 3-1. 차감의 선례 — 그대로 빌린다

[`raffle-entries.service.ts:209-226`](../../../be/src/modules/raffle-events/raffle-entries.service.ts#L209-L226)

```ts
const deducted = await tx.user.updateMany({
  where: { id: userId, mileageBalance: { gte: cost } },
  data: { mileageBalance: { decrement: cost } },
});
if (deducted.count === 0) throw /* 422 */;
```

판정과 차감이 **한 문장**이라 DB 가 직렬화한다. 읽고 비교한 뒤 쓰면 동시 요청 둘이 같은 잔액을
읽어 **둘 다 통과한다.**

### 3-2. 관문

`nft_mints_user_pinned_unique` — `ON nft_mints ("userId") WHERE "imageCid" IS NOT NULL`.
`imageCid` 를 쓰는 순간 유니크 위반(P2002)이 나면 그 사용자는 이미 발행한 것이다.

### 3-3. 없는 것

`be/src/modules/nft/` 폴더가 없다. 상태 상수도 비용 상수도 아직 없다.

## 4. 무엇을 할 것인가

| 파일 | 내용 |
|---|---|
| `be/src/modules/nft/nft.module.ts` | 모듈. `PinataModule` 을 import 한다 |
| `be/src/modules/nft/nft-mint.constants.ts` | 상태 5값 + 비용 상수 |
| `be/src/modules/nft/nft-mints.service.ts` | 선검사 → 업로드 → 관문 트랜잭션 |
| `be/src/modules/nft/nft-mints.controller.ts` | 발행 엔드포인트 |
| `be/src/modules/nft/dto/` | 요청·응답 DTO |
| `…spec.ts` | 서비스 스펙 |
| `be/test/nft-mint.integration-spec.ts` | 관문·차감을 실 DB 로 보는 e2e |

### 흐름

```
① 선검사 (비차감, read-only)
     이미 imageCid 가 있는 사용자 → 409
     DECIDING 상태의 행이 없음 → 404/409
     잔액 부족 → 422        ← 편의 장치다. 보증은 ③ 이 한다
       ↓
② Pinata 업로드 (트랜잭션 밖 — 외부 HTTP 다)
       ↓
③ [ 마일리지 차감 + imageCid·pinataFileId·spentMileage 기록 ] 한 트랜잭션
       ↓
④ 실패하면 unpin 하고 끝낸다 (유니크 위반이든 잔액 부족이든)
```

**체인 전송은 하지 않는다** — `-761` 몫이다. 이 API 는 관문 통과까지만 책임진다.

## 5. 검증

| 단계 | 방법 |
|---|---|
| 1. 정상 경로 | 업로드 목 + 실 DB → `imageCid`·`pinataFileId`·`spentMileage` 가 채워지고 잔액이 줄어든다 |
| 2. 🔴 잔액 부족이면 **차감도 핀도 남지 않는다** | 트랜잭션이 되감기고 `unpin` 이 불린다 |
| 3. 🔴 이미 발행한 사용자는 관문에서 막힌다 | 두 번째 요청이 P2002 → `unpin` 후 409 |
| 4. 🔴 동시 요청 둘 중 하나만 통과한다 | 같은 사용자로 병렬 호출 → 하나만 성공, 잔액은 1회만 차감 |
| 5. 외부 호출 0건 | 단위 스펙은 `PinataPort` 를 목으로 |
| 6. 회귀 | `npx jest` (be 전체) · `pnpm depcruise` |
| 7. MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

**테스트를 먼저 쓴다.** ③④가 이 티켓의 핵심이라 거기부터.

## 6. 함정과 대응

| 함정 | 왜 위험한가 | 대응 |
|---|---|---|
| **트랜잭션 안에서 Pinata 를 부른다** | 외부 HTTP 가 DB 트랜잭션을 수십 초 잡는다. 커넥션 풀이 마른다 | 업로드는 ② 에서 끝내고 ③ 트랜잭션에는 **DB 만** 넣는다 |
| **`unpin` 을 빠뜨린다** | 관문에 진 파일이 그대로 남아 **무료 한도(500개)를 먹는다** | ④ 를 `catch` 가 아니라 **모든 실패 경로**에서 탄다 |
| **`unpin` 실패가 요청을 죽인다** | 정리 실패 때문에 사용자에게 500 이 간다 | `unpin` 은 best-effort. 로그만 남기고 원래 오류를 던진다 |
| **`Bytes` 를 `select` 없이 읽는다** | `generatedImage` 수 MB 가 매 요청 딸려 온다 | 선검사·조회에 `select` 명시 (스키마 주석의 🔴) |
| **선검사를 보증으로 착각한다** | 선검사와 관문 사이에 잔액이 줄 수 있다 | 진짜 판정은 ③ 한 문장. 선검사는 업로드를 헛되게 하지 않으려는 것뿐 |
| **P2002 를 500 으로 흘린다** | 이미 발행한 사용자가 서버 오류를 본다 | `P2002` 를 잡아 409 로 바꾼다 (`raffle-entries.service.ts` 선례) |
| **상태 전이를 여기서 다 만든다** | 이 티켓 범위를 넘는다 | 상수는 정의하되 전이는 이 API 가 쓰는 것(`DECIDING → MINTING`)만 |

## 7. 열린 질문

### 7-1. 🔴 §2 의 서명 순서 문제 — A 로 가도 되는가

**이것이 이 티켓에서 가장 중요한 결정이다.** A 를 고르면 이 티켓은 "발행 API(관문까지)" 로
끝나고, 서명 제출은 `-761` 이 받는다. FE(`-767`)도 **조작이 두 단계**가 된다.

B 를 고르면 CID 계산 라이브러리가 새 의존성으로 들어오고, Pinata 와 CID 가 일치하는지
**실제로 올려서 확인**해야 한다(`-716` 때처럼 한 번 돌려보면 된다).

### 7-2. 상태·비용 상수를 `packages/shared` 에 둘까 🟡

[ADR-0016](../../adr/0016-nft-mint-mileage-deduction.md) 이 *"FE 가 화면에 비용을 보여줘야 하면
공용"* 이라고 이 티켓에 넘겼다. FE 티켓 `-766`·`-767` 둘 다 **비용과 상태를 화면에 보여준다.**
**`packages/shared` 에 두기를 제안한다.**

### 7-3. 엔드포인트 경로 🟢

기존 관례가 `/users/:userId/...` 다(`claims`·`entries`). **`POST /users/:userId/nft-mints/:id/mint`**
를 제안한다.

---

> ⛔ **§7-1 에 답을 받은 뒤 테스트부터 쓴다.**
