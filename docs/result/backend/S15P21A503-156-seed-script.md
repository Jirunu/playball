# [S15P21A503-156] 시드 데이터 스크립트 작성 — 작업 결과

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-156](https://ssafy.atlassian.net/browse/S15P21A503-156) [BE] 시드 데이터 스크립트 작성 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| 브랜치 | `feature/S15P21A503-156-seed-script` |
| 계획서 | [`docs/plan/backend/S15P21A503-156-seed-script.md`](../../plan/backend/S15P21A503-156-seed-script.md) |
| 결과 | `pnpm seed` 하나로 로컬 DB에 **관리자 1 · 유저 5 · 베팅 이벤트 4 · 응모 이벤트 2** 를 넣는다. 몇 번을 돌려도 ID가 같다. |

---

## §0. 개념 정리

이 문서에 계속 나오는 말부터 정리한다.

| 말 | 뜻 |
|---|---|
| **시드(seed)** | 빈 DB에 개발용 데이터를 채워 넣는 스크립트. 앱을 거치지 않고 DB에 직접 쓴다 |
| **결정적(deterministic)** | 몇 번을 실행해도 같은 결과. 여기서는 **행 개수와 ID가 같다**는 뜻이다 |
| **프로젝션(projection)** | 체인에 일어난 일을 인덱서가 읽어 DB에 복사해 둔 것. `betting_events` 가 그렇다 |
| **hardhat 계정** | 로컬 이더리움 노드가 고정된 공개 니모닉으로 만드는 20개 계정. 팀원 누구나 같은 주소를 얻는다 |
| **`TRUNCATE`** | 테이블의 모든 행을 지우는 SQL. `RESTART IDENTITY` 를 붙이면 자동증가 번호도 1로 되돌린다 |

### 왜 시드가 필요했나

152로 테이블 15개가 생겼지만 **DB는 비어 있었고, 데이터를 만들 API가 하나도 없었다**
(`be/src/modules/` 는 README 한 개, `@Controller` 는 `/health` 뿐).

데이터를 만드는 경로 — 이벤트 생성(177) · 베팅 접수(185) · 인덱서 확정(178·189) — 은
전부 컨트랙트에 막혀 있다. 그래서 **조회 API를 만들려면 데이터가 필요한데 데이터를 만들 방법이 없는**
고리가 생겼다. 시드가 그 고리를 끊는다.

그리고 팀원 셋이 각자 손으로 INSERT 하면 DB가 서로 달라진다. FE가 "3번 이벤트가 이상해요"
라고 해도 BE의 3번은 다른 경기다. **ID까지 같아야** 하는 이유가 이것이다.

---

## §1. 무엇이 어디에 생겼나

```
be/
├── prisma/
│   └── seed.ts              ← 신규. 이 티켓의 전부
├── package.json             ← seed 스크립트 + lint 글로브 확장
├── tsconfig.json            ← include 에 prisma 추가
└── tsconfig.build.json      ← exclude 에 prisma 추가
package.json                 ← 루트 seed 스크립트
.gitlab-ci.yml               ← before_script 에 pnpm build (§4 참고)
```

### 실행 방법

```bash
pnpm install && pnpm build && pnpm infra:up && pnpm migrate && pnpm seed
```

| 단계 | 왜 필요한가 |
|---|---|
| `pnpm install` | `@app/shared` 워크스페이스 링크 (154가 새로 추가한 패키지) |
| `pnpm build` | `@app/shared` 의 진입점이 `dist/index.js` 인데 저장소에 `dist` 가 없다 |
| `pnpm infra:up` | postgres 컨테이너 (`localhost:5442`) |
| `pnpm migrate` | 스키마 적용 |
| `pnpm seed` | **이 티켓의 산출물** |

### 넣는 것과 넣지 않는 것

기준은 **"무엇이 존재하는가"(넣는다) vs "누가 무엇을 했는가"(넣지 않는다)** 이다.

| 넣는다 (7테이블) | 넣지 않는다 (8테이블) |
|---|---|
| `users` | `bets` · `tx_batches` · `point_transactions` · `mileage_grants` |
| `betting_events` · `betting_options` | `ai_contents` · `pending_event_metadata` |
| `raffle_events` · `raffle_prizes` · `raffle_entries` · `raffle_winners` | `chain_events` · `indexer_cursors` |

제외 사유:

- `bets` 등 거래 4종 — 티켓 체크리스트와 실행 가이드 `1-4` 어디에도 없다. 그것을 생산하는 티켓(174·185)의 몫이다
- `ai_contents` — AI API(180·182·206)가 첫 조회 때 만드는 캐시다. 미리 채우면 "미생성 시 영역 숨김" 경로를 못 밟는다
- `pending_event_metadata` — 177이 넣고 인덱서(178)가 결합 후 지우는 **대기소**다. 시드가 줄을 남기면 "장기 잔류 = 실패 신호" 를 오탐하게 만든다
- `chain_events` · `indexer_cursors` — 인덱서(157)의 소유다

`raffle_entries` · `raffle_winners` 는 엄밀히 "사건"이지만 넣는다. 실행 가이드가 응모 이벤트를
`DRAWN`(추첨 완료)으로 지정했는데, 추첨이 끝난 상태는 당첨자가 있어야 성립하기 때문이다.

### 들어가는 데이터

**유저 6명** — hardhat 계정에 1:1로 붙는다.

| hardhat # | 계정 | 역할 | 포인트 | 마일리지 |
|---|---|---|---|---|
| 0 | `admin` | ADMIN | 0 | 0 |
| 1 | — | **릴레이어 몫으로 비워 둠** | — | — |
| 2 | `user01` | USER | 50,000 | 500 |
| 3 | `user02` | USER | 12,000 | 300 |
| 4 | `user03` | USER | 0 | **0** |
| 5 | `user04` | USER | 7,500 | 1,200 |
| 6 | `user05` | USER | 23,000 | 800 |

전원 비밀번호는 `password1234!` 다 (로컬 개발 전용).
`user03` 은 잔액이 둘 다 0이라 **"돈이 없어서 못 하는" 케이스**의 표본이다.

관리자를 0번에 둔 것은 내가 정한 게 아니라 `be/.env.example` 이 이미 정해 둔 값이다
("로컬 hardhat 은 0번 계정 키를 그대로 쓰면 된다"). 1번은 릴레이어 몫으로 비워 뒀다 —
관리자와 같은 계정을 쓰면 트랜잭션 nonce 가 경쟁해 한쪽이 실패한다.

**베팅 이벤트 4개** — 상태별로 하나씩. 각각 선택지 2개(홈/원정).

| ID | 상태 | 경기 | 이걸로 열리는 개발 |
|---|---|---|---|
| 1 | `OPEN` | 두산 vs LG | 목록·상세(179·181), 베팅 접수(185) |
| 2 | `CLOSED` | 삼성 vs KIA | 마감 판정(179), 마감 잡(187) |
| 3 | `SETTLED` | 롯데 vs 한화 | 결과 요약(180), 수령 표시(196) |
| 4 | `CANCELLED` | NC vs KT | 환불 경로(191·196) |

**응모 이벤트 2개**

| ID | 상태 | 내용 | 엔트리 | 당첨자 |
|---|---|---|---|---|
| 1 | `OPEN` | 9월 KBO 굿즈 응모 | 4 | 0 |
| 2 | `DRAWN` | 8월 잠실 시즌권 응모 | 4 | 2 |

각 이벤트의 엔트리 4건 중 **2건이 같은 유저**다. 복수 투입 허용(163)이 실제로 저장되는
모습을 보여 주는 표본이다.

---

## §2. 코드

### 2-1. 초기화 — 왜 지우고 시작하는가

```ts
await prisma.$executeRawUnsafe(`
  TRUNCATE TABLE
    users, betting_events, betting_options,
    raffle_events, raffle_prizes, raffle_entries, raffle_winners
  RESTART IDENTITY CASCADE
`);
```

`RESTART IDENTITY` 가 핵심이다. 이게 없으면 두 번째 실행에서 이벤트가 5·6·7·8번이 된다.
DB가 "다음 번호는 5" 라고 계속 세고 있기 때문이다. 목적이 "세 사람이 같은 ID를 본다" 이므로
번호를 되돌리지 않으면 의미가 없다.

⚠️ **`CASCADE` 는 시드가 쓰지 않는 테이블도 지운다.** `bets` 가 `users` 를 참조하므로,
`users` 를 비우면 `bets` · `point_transactions` · `mileage_grants` 도 함께 사라진다.
FK 제약상 피할 수 없다. 지금은 그 데이터를 만드는 API가 없어 지워질 게 없지만,
**185(베팅 접수 API) 이후에는 실제 영향이 생긴다.**

`chain_events` · `indexer_cursors` 는 목록에 없다. 인덱서(157)의 소유라 건드리지 않는다.

### 2-2. 자동 실행 경로를 만들지 않은 이유

Prisma는 시드 명령을 등록해 두면 **DB를 리셋할 때 알아서 실행**해 준다.
Prisma 7에서 그 자리는 `be/prisma.config.ts` 의 `migrations.seed` 다
(`package.json` 의 `prisma` 키가 아니다 — 구현 중 확인했다).

**등록하지 않았다.** 등록하면 `prisma migrate dev`(= `pnpm migrate`)가 스키마 드리프트를
감지해 DB를 리셋할 때 시드가 저절로 돈다. 즉 `pnpm migrate` 만 쳤는데 데이터가 갈아끼워진다.

등록하지 않으면 **초기화 시점이 `pnpm seed` 하나로 고정된다.** 대가는 `migrate reset` 후
`pnpm seed` 를 한 번 더 치는 것뿐이다.

### 2-3. 비밀번호 — scrypt

```ts
const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 64 } as const;
// 저장 포맷: scrypt$N$r$p$salt$hash
```

`node:crypto` 내장이라 의존성이 늘지 않는다. 팀 전원이 Windows라 네이티브 빌드가 필요한
`bcrypt`·`argon2` 는 설치 실패 위험이 있어 피했다.

scrypt는 **메모리를 많이 쓰는** 해시다. 위 파라미터로 한 번에 16MB를 요구한다.
공격자의 무기가 GPU 병렬성인데, 코어마다 16MB가 필요하면 동시에 돌릴 수 있는 개수가
수만 개에서 수백 개로 떨어진다. `N=16384` 는 Node 기본 `maxmem`(32MB) 안에 들어가는 값이라
추가 옵션 없이 동작한다.

파라미터를 포맷에 함께 저장한 이유는 나중에 강도를 올려도 **기존 해시를 검증할 수 있어야**
하기 때문이다. 검증은 `timingSafeEqual` 로 한다 — `===` 로 비교하면 비교가 몇 글자에서
끝났는지가 응답 시간에 드러난다(타이밍 공격).

**169(회원가입)·170(로그인)이 같은 방식을 쓴다.** 시드 계정으로 실제 로그인이 되어야
FE가 목 어댑터를 걷어낼 수 있으므로, 세 곳이 같은 포맷이어야 한다.

### 2-4. 계정 파생 — 주소를 하드코딩하지 않는다

```ts
const HARDHAT_MNEMONIC = 'test test test test test test test test test test test junk';

function hardhatAddress(index: number): string {
  const wallet = HDNodeWallet.fromMnemonic(
    Mnemonic.fromPhrase(HARDHAT_MNEMONIC),
    `m/44'/60'/0'/0/${index}`,
  );
  return wallet.address.toLowerCase();
}
```

주소 20개를 복사해 넣는 대신 니모닉에서 파생한다. 오타가 들어갈 여지를 없앤다.
`toLowerCase()` 는 169의 저장 규칙(지갑 주소 소문자 정규화)과 맞춘 것이다.

### 2-5. 체인 없이 프로젝션을 만드는 규약

`betting_events` 는 원래 인덱서가 체인 로그를 읽어 채우는 테이블이다.
시드는 체인 없이 그 자리를 흉내 내야 하므로, **체인이 만들 수 없는 형태**를 써서
나중에 충돌하지 않게 했다.

| 컬럼 | 값 | 근거 |
|---|---|---|
| `chainEventId` | `seed-1` ~ `seed-4` | 178이 채울 값은 온체인 이벤트 번호(숫자)다. 접두사를 붙이면 `UNIQUE` 충돌이 원천 차단된다 |
| `txHash` | `0x5eed5eed…0001` | `5eed` 를 반복해 채웠다. 실제 해시와 눈으로 구분되고 실행마다 같다 |
| `metadataHash` | **실제 계산값** | 아래 참고 |

`metadataHash` 만은 가짜를 쓰지 않았다. 154가 `computeMetadataHash()` 를 공유 패키지에
넣어 줬기 때문에 실제 값을 계산할 수 있다.

```ts
metadataHash: computeMetadataHash({
  title: event.title,
  description: event.description,
  labels: event.labels,
  startsAt: event.startsAt,
}),
```

178(인덱서)이 대기소의 메타로 해시를 재계산해 온체인 값과 대조하는데,
시드 이벤트도 같은 함수로 만들었으므로 그 검증이 시드 데이터에서도 성립한다.

⚠️ **시드 이벤트는 체인에 존재하지 않는다.** 185 구현 후 시드 이벤트에 실제 베팅을 걸면,
릴레이어가 체인에 없는 이벤트 번호로 트랜잭션을 보내 revert 한다.
실제 베팅 흐름은 177로 만든 이벤트에서 테스트해야 한다.

### 2-6. 시각은 상대값이다

```ts
const now = Date.now();
// OPEN 이벤트
closesAt: new Date(now + 3 * HOUR),
```

절대 시각으로 박으면 며칠 뒤에 `OPEN` 이벤트가 저절로 마감되어
"진행 중 이벤트가 하나 있다" 는 전제가 깨진다. 그래서 실행 시점 기준 상대값으로 둔다.

---

## §3. 검증 결과

전부 실제로 실행했다.

| # | 확인 | 결과 |
|---|---|---|
| 1 | `pnpm install` → `pnpm build` → `pnpm seed` | ✅ 정상 종료 |
| 2 | **결정성** — 연속 실행 후 건수·최대 ID 비교 | ✅ 완전 일치 |
| 3 | FK·UNIQUE 위반 | ✅ 0건 (2번이 통과하면 함께 증명된다) |
| 4 | 체크리스트 충족 | ✅ 아래 출력 |
| 5 | scrypt 해시 왕복 | ✅ 스크립트가 DB를 건드리기 전에 자체 검사 |
| 6 | `pnpm lint` · `pnpm typecheck` | ✅ 통과 |
| 7 | `pnpm --filter be build` | ✅ 통과 (tsconfig 변경 영향 확인용) |

**2번 — 결정성**

```
1회차                          2회차
betting_events  | 4 | 4        betting_events  | 4 | 4
betting_options | 8 | 8        betting_options | 8 | 8
raffle_entries  | 8 | 8        raffle_entries  | 8 | 8
raffle_events   | 2 | 2        raffle_events   | 2 | 2
raffle_prizes   | 2 | 2        raffle_prizes   | 2 | 2
raffle_winners  | 2 | 2        raffle_winners  | 2 | 2
users           | 6 | 6        users           | 6 | 6
                  (건수·최대 ID)
```

**4번 — 실행 출력**

```
시드 완료
  관리자        1  (hardhat #0)
  일반 유저     5  (hardhat #2~#6)
  베팅 이벤트   4  (OPEN / CLOSED / SETTLED / CANCELLED)
  베팅 선택지   8
  응모 이벤트   2  (OPEN / DRAWN)
  응모 상품     2
  응모 엔트리   8
  당첨자        2
```

**저장된 데이터 확인**

```
users      admin  ADMIN  0xf39fd6e5…92266   (hardhat #0, 소문자)
           user01 USER   0x3c44cddd…293bc   (hardhat #2, 소문자)
passwordHash  scrypt$16384$8$1$…$…          (파라미터 포함 포맷)
betting_events  seed-1 OPEN  metadataHash ~ ^0x[0-9a-f]{64}$ → true
raffle_events   1 OPEN  entries 4 winners 0 / 2 DRAWN entries 4 winners 2
```

---

## §4. 계획에서 벗어난 변경

`be/prisma/` 가 lint 글로브(`{src,apps,libs,test}`)와 tsconfig `include`(`["src","test"]`)
**양쪽 다 밖**이었다. 즉 `pnpm lint` · `pnpm typecheck` 가 새로 만든 `seed.ts` 를
**아예 검사하지 않았다.** 완료 기준을 형식적으로만 만족하게 되므로 메웠다.

| 파일 | 변경 |
|---|---|
| `be/package.json` | lint 글로브에 `prisma` 추가 (`lint` · `lint:fix`) |
| `be/tsconfig.json` | `include` 에 `"prisma"` 추가 |
| `be/tsconfig.build.json` | `exclude` 에 `"prisma"` 추가 — 빌드의 `rootDir` 이 `./src` 라 포함되면 깨진다 |
| `.gitlab-ci.yml` | `before_script` 에 `pnpm build` 추가 (아래 별도 절) |

**이 확장이 바로 값을 했다** — 검사 대상에 넣자마자 실제 오류 9건이 나왔다.

- 불필요한 non-null 단언(`!`) 8건 — `be` 는 `noUncheckedIndexedAccess` 를 켜지 않아
  배열 인덱스 접근이 이미 non-nullable이다. FE 습관으로 붙였던 것이다
- prettier 포맷 1건

전부 고쳤고, 확장 전에는 이 9건이 CI를 그대로 통과했을 것이다.

### CI에 `pnpm build` 추가

MR 직전 확인 중 **이대로 올리면 CI가 깨진다**는 것을 발견했다.

```
be typecheck: prisma/seed.ts(24,8): error TS2307:
  Cannot find module '@app/shared' or its corresponding type declarations.
```

원인 연쇄:

1. `@app/shared` 의 진입점은 `dist/index.d.ts` 인데 `dist` 는 `.gitignore` 대상이라 저장소에 없다
2. `.gitlab-ci.yml` 은 `pnpm generate`(Prisma Client 생성)는 하지만 **`pnpm build` 는 하지 않는다**
3. `seed.ts` 가 `be` 안에서 `@app/shared` 의 **첫 소비자**다 (`be/src` 에는 import가 0건)

그래서 지금까지 아무도 밟지 않았고 이 커밋이 처음 밟는다.
**이것은 이 티켓만의 문제가 아니다** — 177·178·185가 모두 `@app/shared` 를 쓸 예정이라
`be/src` 가 이 패키지를 import 하는 순간 똑같이 깨진다.

```diff
 before_script:
   - corepack enable && pnpm i --frozen-lockfile
   - pnpm generate
+  # @app/shared 는 dist/ 를 진입점으로 삼는데 dist 는 생성물이라 저장소에 없다.
+  # 빌드하지 않으면 이 패키지를 import 하는 코드에서 typecheck 가 깨진다.
+  - pnpm build
```

`pnpm generate`(생성물 `be/src/generated`) 바로 옆에 두었다. 성격이 같기 때문이다 —
둘 다 `.gitignore` 대상이고, 명령 하나로 만들고, 없으면 코드가 해석되지 않는다.
검사가 아니라 검사를 위한 준비이므로 `script` 가 아니라 `before_script` 다.

⚠️ `.gitlab-ci.yml` 은 팀 공용 파일이다. 담당 파트 밖이지만 이 브랜치가 CI를 통과할 수 없어
사용자 승인을 받고 넣었다.

**검증** — dist 를 지운 상태(CI 초기 조건)에서 순서대로 재현했다.

| 단계 | 결과 |
|---|---|
| `dist` 제거 | CI 초기 상태 재현 |
| `pnpm build` | ✅ `dist` 생성 |
| `pnpm typecheck` | ✅ 통과 (추가 전에는 TS2307) |
| `pnpm lint` | ✅ 통과 |
| `pnpm depcruise` | ✅ no violations (72 modules) |

---

## §5. 문서와 코드가 어긋나는 곳

`CLAUDE.md` 3번("문서와 실제 설정이 다르면 코드를 먼저 믿고 차이를 보고한다")에 따라 기록만 한다.
**이 티켓에서 고치지 않았다.**

| 문서 | 실제 코드 | 영향 |
|---|---|---|
| 실행 가이드 `1-2` "bets **3상**" | `@app/shared` 는 **4상** — `EXPIRED` 추가 | 185·189 담당이 알아야 한다 |
| 합의 가이드 D7 `keccak256(utf8(JSON.stringify(…)))` | 실제는 **ABI 인코딩** | `metadata-hash.ts` 가 "키 순서·공백·유니코드 이스케이프에 따라 바이트가 달라진다"는 이유를 주석으로 남겼다. 코드가 옳다 |
| 실행 가이드 `1-5` `pnpm db:migrate` | 루트 스크립트는 `pnpm migrate` | 문서 오타 |
| 실행 가이드 `1-3` `ADMIN_PRIVATE_KEY` | 실제는 `CHAIN_ADMIN_PRIVATE_KEY` | 153이 확정한 이름 |

---

## §6. 아직 안 끝난 것 / 남은 위험

### 티켓 완료 기준 중 못 채운 것

없다. 체크리스트 6항목을 전부 채웠다.

### 알고 넘어가야 할 것

**① `CLOSED` 응모 이벤트가 없다**

실행 가이드가 응모 2종을 `OPEN` / `DRAWN` 으로 지정했다. 그런데 응모의 상태 전이는
`OPEN → CLOSED → DRAWN` 이라, **203(추첨 실행)이 입력으로 쓸 `CLOSED` 이벤트가 시드에 없다.**
203 개발 시 `OPEN` 이벤트를 먼저 마감시킨 뒤 돌려야 한다.
필요해지면 이벤트를 3종으로 늘리는 것이 맞다고 본다.

**② 마일리지 잔액과 응모 엔트리가 회계적으로 연동되지 않는다**

`users.mileageBalance` 는 상수로 직접 넣었고, `raffle_entries` 도 따로 넣었다.
"엔트리 8건을 투입했으니 잔액이 그만큼 줄어 있어야 한다" 는 관계가 성립하지 않는다.
`mileage_grants`(적립 내역)를 넣지 않았으므로 잔액의 출처 자체가 없다 — 이건 205의 몫이다.
숫자의 앞뒤를 맞추는 화면(마이페이지)을 만들 때 다시 볼 지점이다.

**③ `CASCADE` 의 파괴 범위가 185 이후 넓어진다**

지금은 `bets` 를 만드는 API가 없어 무해하다. 185가 머지되면 팀원이 손으로 만든
테스트 베팅이 `pnpm seed` 한 번에 사라진다. 그때 다시 알릴 필요가 있다.

**④ 시드 이벤트에는 실제 베팅을 걸 수 없다**

§2-5 참고. 체인에 대응물이 없어 릴레이어 제출이 revert 한다.

**⑤ `passwordHash` 는 실행마다 값이 다르다**

salt가 매번 랜덤이기 때문이다. "결정적" 은 ID·건수 기준이고 해시 문자열은 포함하지 않는다.
정상 동작이다.

### 실행하지 못한 검증

**시드 계정으로 실제 로그인해 보지 못했다.** 로그인 API(170)가 아직 없기 때문이다.
대신 스크립트 안에서 `hashPassword` → `verifyPassword` 왕복을 검사해,
170이 같은 방식으로 검증하면 통과한다는 것까지 확인했다.

### 팀에 알릴 것

> `pnpm seed` 는 로컬 DB의 유저·이벤트·응모 테이블을 **비우고 다시 채웁니다.**
> 손으로 만들어 둔 데이터가 있으면 사라집니다. 실행 순서는
> `pnpm install && pnpm build && pnpm infra:up && pnpm migrate && pnpm seed` 입니다.
> 계정은 `admin` / `user01`~`user05`, 비밀번호는 전부 `password1234!` 입니다.

### 환경 참고

작업 중 확인한 것 — 이 저장소는 Node **22 고정**(`.nvmrc`, `engines`)인데
시스템 기본 `node` 가 **24**인 환경이 있다. `fnm use 22` 로 맞추고 작업했다.
24로 돌리면 `pnpm` 이 engines 경고를 낼 수 있다.
