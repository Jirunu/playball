# 프론트를 실서버에 붙여 확인하는 방법 (로컬 통합 테스트)

> 작성: 임지영 (FE) · 2026-09-10 · 처음 밟은 기록은 S15P21A503-434 결과 문서에 있다
> 목업 어댑터가 아니라 **실제 백엔드·실제 체인**에 붙여 화면을 확인하는 절차다.

---

## 0. 왜 이 문서가 필요한가

프론트는 기본적으로 목업 어댑터로 돈다. 목업은 편하지만 **거짓말을 한다.**

실제로 겪은 예가 둘이다.

* 목업 씨앗이 가용 베팅액과 가용 인출액을 처음부터 다르게 들고 있어서, **서버가 인출 가용액을
  주지도 않는데** 화면은 멀쩡해 보였다 (S15P21A503-434 가 고친 결함)
* 목업 어댑터가 충전 상태를 스스로 `완료` 로 전진시킨다. 실제 서버는 체인이 확정해 줄 때까지
  `처리 중` 이다 — **"확정을 기다리는 화면"이 맞는지 목업으로는 알 수 없다**

그래서 화면을 다 만든 뒤에는 한 번 실서버에 붙여 봐야 한다.

## 1. 구성 — 무엇이 어디에 뜨는가

```text
브라우저 ──> 프론트 (Vite dev, 5173)
                │  VITE_*_ADAPTER=http
                ▼
             백엔드 (NestJS, 3000)
                ├──> Postgres (도커, 5442)
                └──> 체인  ┬ CHAIN_ADAPTER=mock : 가짜. 확정이 오지 않는다
                          └ CHAIN_ADAPTER=rpc  : 실제 노드(로컬 hardhat 또는 Amoy)
```

**체인 모드가 무엇을 볼 수 있는지 결정한다.**

| | `mock` | `rpc` |
|---|---|---|
| 충전 | `처리 중` 에서 **영원히** 멈춘다 | 몇 초 뒤 `완료`, 인출 가능액 증가 |
| 베팅 | 접수까지 | 온체인 확정까지 |
| 인출 | 접수까지 | 소각 확정까지 |
| 응모 | **끝까지** (오프체인이라 체인과 무관) | 같음 |
| 필요한 것 | Postgres 만 | + 컨트랙트 배포 · 관리자/릴레이어 키 · 가스 |

> `mock` 에서 충전이 안 끝나는 것은 버그가 아니다. `MockChainAdapter` 는 테스트가 `emit()` 으로
> 이벤트를 심어 주는 테스트 더블이고, 프로덕션 코드에는 `emit()` 을 부르는 곳이 없다. 로그가
> 0건이므로 인덱서가 연결할 것이 없다.

## 2. 절차

### 2-1. 컨테이너와 DB

```bash
pnpm infra:up
```

```bash
docker exec infra-db-1 psql -U dev -d app -c "CREATE DATABASE prisma_shadow;"
```

```bash
pnpm generate && pnpm --filter be exec prisma migrate deploy && pnpm seed
```

* 섀도 DB 는 `prisma migrate dev` 에만 필요하다. 이미 있는 마이그레이션을 적용할 때는
  `migrate deploy` 로 충분하고 그쪽은 섀도 DB 를 안 쓴다
* `pnpm dev` 자체도 기동 시 `migrate deploy` + `generate` 를 돌린다 (S15P21A503-272)

### 2-2. 백엔드

```bash
pnpm dev
```

`http://localhost:3000/api/v1/health` 가 200 이면 뜬 것이다.

### 2-3. 프론트

`fe/.env` 에서 어댑터를 `http` 로 바꾼다. **feature 단위 all-or-nothing** 이므로 한 feature 안에서
메서드별로 나눌 수는 없다.

```dotenv
VITE_AUTH_ADAPTER=http
VITE_POINT_CHARGE_ADAPTER=http
VITE_POINT_WITHDRAWAL_ADAPTER=http
VITE_BETTING_EVENTS_ADAPTER=http
VITE_BETS_ADAPTER=http
VITE_CLAIMS_ADAPTER=http
VITE_MILEAGE_ADAPTER=http
VITE_RAFFLE_EVENTS_ADAPTER=http
```

🔴 **dev 서버를 재시작해야 한다.** Vite 는 `import.meta.env` 를 **빌드 시점에 인라인**하므로
`.env` 만 고치면 아무 일도 일어나지 않는다.

체인 설정은 **백엔드와 같은 값**이어야 한다.

| `be/.env` | `fe/.env` |
|---|---|
| `CHAIN_ID` | `VITE_CHAIN_ID` |
| `CHAIN_RPC_URL` | `VITE_CHAIN_RPC_URL` |

다르면 지갑 검사가 "네트워크 불일치" 로 막거나, 서명은 되는데 **서버가 EIP-712 도메인의
chainId 로 검증에 실패**한다.

### 2-4. 계정

| | 씨앗 계정 | 직접 가입 |
|---|---|---|
| 아이디 | `admin` · `user01`~`user05` | 원하는 값 |
| 비밀번호 | `password1234!` | 원하는 값 |
| 지갑 | **hardhat 주소** (#0, #2~#6) | **본인 MetaMask 주소** |
| 서명 필요한 화면 | hardhat 니모닉을 지갑에 가져와야 함 | **그냥 된다** |
| 포인트·마일리지 | 씨앗이 넣어 둠 | **0 에서 시작** |

베팅·인출·수령은 서명이 필요하므로, **본인 지갑으로 가입한 계정**이 있으면 가장 편하다.
가입 흐름은 `/signup` 네 단계이고 중간에 새로고침하면 1단계로 돌아간다(의도된 동작).

직접 가입한 계정에 잔액을 넣는 것은 **씨앗이 하는 것과 같은 일**이다 — 씨앗도
`hardBalance`·`mileageBalance` 를 DB 에 직접 쓴다 (`be/prisma/seed.ts`).

```sql
UPDATE users SET "hardBalance" = "hardBalance" + 50000, "mileageBalance" = 5000 WHERE id = <내 id>;
```

* 🔴 **`softBalance` 는 건드리지 않는다.** `softBalance = Σ softGranted` 불변식이 있어, 손으로
  올리면 근거 없는 잔액이 생기고 충전 실패 복구가 이상하게 동작한다
* ⚠️ `rpc` 모드에서는 **DB 에만 있는 포인트는 체인에 토큰이 없다.** 인출·베팅 온체인 전송을
  하면 컨트랙트가 거절한다. 확정까지 보려면 실제 충전으로 채워야 한다
* `pnpm seed` 는 `users` 를 CASCADE 로 비운다 — **다시 돌리면 가입한 계정이 사라진다**

## 3. 여기서 막힌다 — 실제로 다 맞은 것들

| 증상 | 원인 | 조치 |
|---|---|---|
| 🔴 프론트가 **통째로 백지** | `fe/.env` 에 새로 생긴 어댑터 키(`VITE_RAFFLE_EVENTS_ADAPTER`)가 없다. 어댑터가 **모듈 로드 시점에** 던지고 그 모듈을 `routes.tsx` 가 import 한다 | 키 추가 + **재시작** |
| 백엔드 부팅 실패 (`ZodError`) | `be/.env` 에 필수 키가 없다 (예: `CHARGE_REMINT_AFTER_MINUTES`) | `be/.env.example` 과 대조해 채운다 |
| `pnpm migrate` 실패 (`P1003`) | 섀도 DB 없음 | §2-1 |
| `.env` 를 고쳤는데 안 바뀐다 | Vite 인라인 · `nest --watch` 도 env 를 다시 읽지 않는다 | 양쪽 **재시작** |
| 재시작했는데 옛 동작 | `pnpm dev` 를 죽여도 **자식 `nest` 가 포트를 물고 있다** | 포트 3000 점유 프로세스를 직접 종료 |
| 🔴 인덱서가 매 틱 실패 | 공용 RPC 가 오래된 블록을 잘라 냈다 (`-32701 History has been pruned`) | 아래 §4 |
| 로그인이 되던 계정이 안 된다 | `DATABASE_URL` 이 다른 DB 를 가리킨다 (예: `app` → `app_amoy`) | 새 DB 에 `pnpm seed` + **재가입** |

⚠️ **`.env` 는 gitignore 다.** `.env.example` 에 키가 추가돼도 각자 `.env` 는 그대로여서,
최신화한 사람이 먼저 백지 화면을 만난다. **키를 추가한 사람이 팀에 알려야 한다.**

## 4. 퍼블릭 테스트넷(Amoy)에 붙일 때

`be/.env` 가 `CHAIN_ADAPTER=rpc` + Amoy(`CHAIN_ID=80002`)를 가리키는 경우다.

### 인덱서 시작 블록 — 가장 크게 막히는 곳

공용 RPC(`polygon-amoy-bor-rpc.publicnode.com`)는 **최근 약 20,000 블록까지만** 로그를 준다.
그보다 앞을 요청하면 403 `History has been pruned` 이고, 인덱서는 **첫 배치부터 실패해
커서가 한 칸도 못 나간다.**

직접 재 본 값 (tip 47,200,660 기준):

| 되감기 | 결과 |
|---|---|
| −50 · −200 · −1,000 · −5,000 · −20,000 | 조회됨 |
| −92,000 | ❌ pruned |

`INDEXER_START_BLOCK` 이 컨트랙트 배포 블록이면 시간이 지날수록 이 벽에 걸린다. 선택지는 셋이다.

1. **아카이브 노드**로 바꾼다 (Alchemy 등) — 과거 이벤트를 보존한다
2. 시작 블록을 **최근으로 옮긴다** — 과거 이벤트를 포기한다. 새로 생기는 것만 볼 때는 충분하다
3. 배포 직후 인덱서를 붙여 커서를 끊기지 않게 이어간다

커서는 `indexer_cursors` 테이블에 컨트랙트별로 남는다. **비어 있으면** `INDEXER_START_BLOCK`
에서 시작하고, 한 번 전진한 뒤에는 그 값을 무시한다.

```bash
docker exec infra-db-1 psql -U dev -d <DB> -c 'select id,"lastProcessedBlock" from indexer_cursors;'
```

### 확인할 것

| 항목 | 확인 방법 |
|---|---|
| 인덱서가 tip 을 따라가는가 | 로그에 `커서 전진 [market …→…, token …→…] (이벤트 N건, safeHead …)` 가 3초마다 |
| 관리자·릴레이어 지갑에 가스가 있는가 | 없으면 민팅·베팅 전송이 조용히 실패한다 |
| MetaMask 네트워크 | `VITE_CHAIN_ID` 와 같아야 한다 |

### 실측 — 충전이 실제로 완료된 기록

```text
POST /point-transactions/charges  amount=3000
  → PAID  (즉시 응답, 화면은 "처리 중")
  → 관리자 지갑이 PointToken 에 mint 전송, txHash 기록
  → 인덱서가 Transfer 로그를 충전 줄과 연결
  → 확정 판정 통과 → COMPLETED + Soft → Hard 전환
```

| | 값 |
|---|---|
| 걸린 시간 | **약 6초** (Amoy 블록 2초 · `CHAIN_CONFIRMATIONS=5` · 폴링 3초) |
| 원장 줄 | `PAID` → `COMPLETED`, `softGranted` 3000 → 0 |
| 사용자 잔액 | `softBalance` 0 · `hardBalance` 50,000 → **53,000** |
| 화면 | 잔액 `53,000 P` · 내역 `충전 3,000 P 완료` + txHash |

인출 가능액과 가용 베팅액이 같아지면 회색 보조 줄은 **사라진다** — 정상이다.

## 5. 무엇이 확인되고 무엇이 안 되는가

`mock` 체인에서도 다음은 전부 확인된다.

* 로그인·세션·헤더·라우트 가드
* 잔액 두 개의 구분 표시와 각주
* 베팅 접수 · 인출 접수 · 예약으로 잔액이 줄어드는 것
* **응모 투입 전 과정** (오프체인)
* 검증 문구 · 실패 문구 · 한도 초과 경로

`rpc` 로 켜야 보이는 것은 **확정 이후**다 — 충전 완료, 베팅 온체인 확정, 인출 소각, 예상 배당
숫자(컨트랙트 조회).

## 6. 되돌리기

```bash
# 어댑터를 목업으로
sed -i -E 's/^(VITE_[A-Z_]*ADAPTER)=http/\1=mock/' fe/.env   # 그리고 dev 서버 재시작
```

```bash
pnpm infra:down
```

직접 넣은 잔액을 지우려면 `UPDATE users SET "hardBalance"=0, "mileageBalance"=0 WHERE id=<내 id>;`
또는 `pnpm seed` 로 전체 초기화한다(가입 계정도 함께 사라진다).
