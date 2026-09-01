# S15P21A503-159 — 로컬 체인 배포 스크립트 작성 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-159](https://ssafy.atlassian.net/browse/S15P21A503-159) [BE] 로컬 체인 배포 스크립트 작성 |
| 브랜치 | `feature/S15P21A503-159-local-deploy-script` |
| 계획서 | [`docs/plan/blockchain/S15P21A503-159-local-deploy-script.md`](../../plan/blockchain/S15P21A503-159-local-deploy-script.md) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |

**한 줄 결과** — `PointToken` · `PredictionMarket` 을 로컬 체인에 배포하는 스크립트를 만들어
백엔드가 `CHAIN_ADAPTER=rpc` 로 전환할 수 있게 했다. **온체인 권한 연결은 하지 않았다** —
현재 컨트랙트에 그럴 수단이 없다(§5-1). 대신 되돌림이 백엔드에 어떻게 도달하는지를
실제 체인에서 측정해 기록했다(§4-3).

> ⚠️ **티켓 체크리스트 4개 중 3개를 채우지 못했다.** 사유와 이관 대상은 §5-1 에 있다.
> 계획서 §7 에서 사용자 결정(**안 A**)을 받고 진행했다.

---

## §0. 개념 정리

이 문서를 읽는 데 필요한 것을 바닥부터 정리한다. 블록체인이 처음이어도
§4(주소 겹침 사고)와 §5-3(남은 위험)을 이해할 수 있게 하는 것이 목표다.

### 0-1. 주소 · 컨트랙트 — "어디"와 "어떻게"

**주소 하나 = 프로그램 하나.** 배포된 프로그램의 고유 위치다.

| 블록체인 | 익숙한 세계 |
|---|---|
| 컨트랙트 코드 | 서버에 배포한 프로그램 |
| **주소** (`0xe7f1…F0512`) | 그 프로그램의 **엔드포인트 URL** |
| ABI (`abi/PointToken.json`) | 그 프로그램의 **API 명세** |
| 배포(deploy) | 서버에 올려서 URL 을 받는 것 |

**주소는 "어디에" 있는지고, ABI 는 "어떻게 부르는지"다. 둘 다 필요하다.**
백엔드 코드가 실제로 둘을 함께 받는다 (`rpc-admin-tx.adapter.ts`).

```ts
this.market = new Contract(
  marketAddress,      // ① 주소  ← CHAIN_MARKET_ADDRESS. 이 티켓이 만들어 준 값
  ADMIN_FUNCTIONS,    // ② ABI
  this.signer,        // ③ 서명자
);
```

ABI 가 완벽해도 주소가 틀리면 아무 일도 일어나지 않는다.
정확한 API 명세로 엉뚱한 서버를 때리는 것과 같다.

주소가 다르면 **코드도 저장소도 완전히 분리된다.**

```text
0xe7f1725E…F0512  (PointToken)          0x9fE46736…7fa6e0  (PredictionMarket)
  코드: mint, burnFrom, balanceOf …       코드: createEvent, settle …
  저장소: _balances, _market, _minter     저장소: _nonceBitmap
          ↑ 서로 아무 관계 없다. 남남이다 ↑
```

그래서 백엔드는 주소를 **두 개** 알아야 하고, `env.schema.ts` 가
`CHAIN_MARKET_ADDRESS` 와 `CHAIN_POINT_TOKEN_ADDRESS` 를 둘 다 요구하며
**서로 달라야 한다**고 검사한다.

### 0-2. 트랜잭션 → 블록 → 체인

블록체인은 두 가지로 나눠 보면 쉽다. DB 로 치면 **상태 = 현재 테이블**,
**블록 = 변경 로그(WAL)** 다. 로그를 처음부터 재생하면 현재 상태가 나온다.

| | 무엇 | 어디 있나 |
|---|---|---|
| **상태(state)** | 지금 이 순간의 값. 잔액, 어느 주소에 어떤 코드가 있는지 | 노드가 별도 DB 에 들고 있다 |
| **기록(블록)** | 그 상태를 **어떻게 바꿔 왔는지**의 이력 | 블록들의 연결 = 체인 |

```text
트랜잭션 = 상태 변경 요청 한 건        ("이 코드를 배포해라", "createEvent 를 불러라")
     ↓ 순서대로 묶으면
블록     = 트랜잭션 묶음 + 이전 블록 해시 + 번호 + 시각
     ↓ 앞 블록을 가리키며 이어지면
체인
```

**왜 "체인"인가** — 각 블록이 이전 블록의 해시를 품는다.

```text
 블록 1              블록 2              블록 3
┌──────────┐       ┌──────────┐       ┌──────────┐
│prev: 0x00│◀──────│prev: h(1)│◀──────│prev: h(2)│
│tx        │       │tx        │       │tx        │
└──────────┘       └──────────┘       └──────────┘
   h(1)               h(2)               h(3)
```

블록 1 을 한 글자라도 고치면 `h(1)` 이 달라져 블록 2 의 `prev` 와 안 맞고,
그 뒤 전부가 깨진다. **과거를 고치려면 그 뒤 전부를 다시 만들어야 한다.**
참여·정산을 온체인에 두는 이유가 이것이다 — 운영자도 지난 베팅을 몰래 못 바꾼다.

### 0-3. 읽기와 쓰기는 다르다

| 행위 | 트랜잭션? | 블록에 들어감? | nonce 오름? | 새 주소? |
|---|---|---|---|---|
| **배포** | ✅ | ✅ | ✅ | ✅ **생긴다** |
| **쓰기** 호출 (`mint`) | ✅ | ✅ | ✅ | ❌ |
| **읽기** 호출 (`decimals`, `market`) | ❌ | ❌ | ❌ | ❌ |

읽기(`view`)는 노드에게 "지금 상태로 계산해서 답만 줘"라고 묻는 것(`eth_call`)이다.
가스도 안 들고 기록도 안 남는다. 이 스크립트의 배포 후 검증(§2-1)이 전부 읽기다.

**주소는 배포할 때만 생긴다.** 함수 호출은 *이미 있는 주소로 보내는 것*이다.
배포가 집을 짓는 것이고 호출은 그 집에 편지를 보내는 것 — 편지로 새 집이 생기지 않는다.

> `stateMutability`(읽기냐 쓰기냐)가 **ABI 의 일부**인 이유가 여기 있다. ethers 는
> 그 표시만 보고 조회로 보낼지 트랜잭션으로 보낼지 정한다. 쓰기 함수가 실수로
> `view` 로 선언되면 트랜잭션이 **조용히 사라진다.**
> `PointToken.sol` 의 `_stub()` 주석이 길게 설명하는 것이 이 함정이다.

### 0-4. 주소는 어떻게 계산되나 — §4-2 를 이해하는 데 필요하다

```text
address = keccak256( RLP([ 보낸이 계정 주소, 그 계정의 nonce ]) ) 의 뒤 20바이트
```

- **keccak256** — 이더리움이 쓰는 해시 함수
- **RLP** — 이더리움의 직렬화 포맷
- 32바이트 해시에서 **뒤 20바이트**만 취한 것이 주소다

실제로 계산해 관측값과 대조했다. 배포자는 하드햇 계정 #0(`0xf39Fd6e5…92266`).

| nonce | RLP | 계산된 주소 | 관측된 컨트랙트 |
|---|---|---|---|
| 0 | `0xd694f39f…226680` | `0x5FbDB231…80aa3` | DemoEmitter |
| 1 | `0xd694f39f…226601` | `0xe7f1725E…F0512` | PointToken |
| 2 | `0xd694f39f…226602` | `0x9fE46736…7fa6e0` | PredictionMarket |

**성질 두 개가 §4-2 의 사고를 설명한다.**

1. **결정적이다** — 같은 (계정, nonce)면 언제나 같은 주소. 배포 전에 미리 계산할 수 있다.
2. **코드와 무관하다** — 해시 입력에 **바이트코드가 없다.**
   그래서 서로 다른 컨트랙트가 같은 주소를 받을 수 있다.

2번이 핵심이다. `DemoEmitter` 와 `PointToken` 이 같은 주소를 갖게 된 것은
버그가 아니라 이 공식의 당연한 결과다.

> `CREATE2` 라는 다른 배포 방식은 해시 입력에 **바이트코드와 salt** 를 넣어
> nonce 와 무관하게 주소를 고정한다. 계획서 §7-1 이 순환 참조 해법으로 언급했다.
> 지금은 쓰지 않는다.

### 0-5. nonce 가 세 종류다 — 이름만 같고 다른 것들이다

| | 무엇 | 누가 관리 | 주소 공식에 쓰이나 |
|---|---|---|---|
| ① **계정 nonce** | 그 계정이 보낸 **트랜잭션 개수** | 체인(노드) | ✅ **이것** |
| ② `NonceManager` | ①을 로컬에서 미리 세는 도구 | ethers | ①과 같은 값 |
| ③ `_nonceBitmap` | **우리 서비스의 서명 논스** | 우리 컨트랙트 | ❌ 무관 |

**① 계정 nonce** — 존재 이유가 두 가지다.

- **재전송 방지**: 서명된 트랜잭션은 누구나 복사해 다시 보낼 수 있다. nonce 5 가
  처리되면 체인은 그 값을 두 번 받지 않는다. "1000포인트 송금" 이 두 번 실행되는 것을 막는다
- **순서 보장**: 0,1,2,3… 순서로만 처리된다. nonce 3 이 안 왔으면 nonce 4 는 대기한다

이 "빈틈이 생기면 뒤가 막힌다" 는 성질이 `rpc-admin-tx.adapter.ts` 의
`this.signer.reset()` 이 있는 이유다.

**중요**: ①은 배포뿐 아니라 **모든 트랜잭션**을 센다. 그래서 중간에 함수 호출을
끼우면 다음 배포 주소가 밀린다.

```text
nonce 0 → 배포 A        → 주소 생성
nonce 1 → 배포 B        → 주소 생성
nonce 2 → A.mint() 호출 → 주소 생성 없음   ← 하지만 nonce 는 오른다
nonce 3 → 배포 C        → nonce 2 자리가 아니라 nonce 3 자리를 받는다
```

**③ `_nonceBitmap`** — 완전히 다른 것이다. 사용자는 가스를 내지 않고 **서명만**
하며 릴레이어가 대신 보낸다. 그 서명을 릴레이어가 두 번 제출하는 것을 막는 장치다.
①과 결정적으로 다른 점은 **순서 조건이 없다**는 것.

| | 계정 nonce ① | 우리 논스 ③ |
|---|---|---|
| 순서 | 0,1,2,3 강제 | **아무 순서나 가능** |
| 저장 | 카운터 하나 | 비트맵 (쓴 것만 표시) |
| 만료로 버려지면 | 뒤가 전부 pending 에 갇힌다 | 그 비트만 안 켜진 채 남고 **영향 없음** |

사용자가 서명해 놓고 마음을 바꿔 만료시켜도 다음 베팅이 막히면 안 되기 때문이다.

> 검색하면 **블록 헤더의 nonce** 도 나온다. 작업증명 시절 채굴용 값이고
> 2022년 머지 이후 쓰이지 않는다. 우리와 무관하다.

### 0-6. `deploymentBlock` 은 왜 기록하나

주소가 "어디" 라면 블록 번호는 "언제" 다.

```jsonc
"PredictionMarket": {
  "address": "0x9fE46736…7fa6e0",   // 어디로 호출을 보낼지
  "deploymentBlock": 3,             // 과거 로그를 어디서부터 훑을지
  "deploymentTxHash": "0x…",
}
```

컨트랙트가 이벤트를 내면 그 로그가 블록에 남는다. 인덱서는 시작할 때 과거 로그를
훑어야 하는데, 컨트랙트가 존재하지 않던 블록까지 훑을 이유가 없다.

```text
블록 0 ─ 1 ─ 2 ─ 3 ─ 4 ─ … ─ 5000 (현재)
                  ↑ 여기 이전엔 이 컨트랙트가 없었다 → 3번부터 시작하면 된다
```

로컬은 블록이 3개라 차이가 없지만 실제 체인은 2천만 개가 넘는다.

### 0-7. 로컬 체인은 휘발성이다

`pnpm chain:node` 가 띄우는 하드햇 노드는 체인을 **메모리에만** 만든다.
디스크에 쓰지 않는다. 컨테이너(`--profile chain`)에도 볼륨이 없다.

```text
기동  → 블록 0(제네시스) 생성, 계정 20개에 테스트 이더 지급
배포  → 블록 1, 2, 3
종료  → 블록·상태·배포된 코드 전부 소멸. 계정 nonce 도 0 으로 리셋

다시 기동 → 블록 0 부터 새로 시작
```

**그래서 커밋된 `31337.json` 의 주소는 살아 있는 값이 아니다.**
0-4 의 "결정적" 성질 덕분에 *같은 순서로 배포하면 같은 주소가 재현되지만*,
그 순서를 강제하는 장치는 없다. §5-3 이 그 문제를 다룬다.

### 0-8. 이 프로젝트 용어

| 용어 | 뜻 |
|---|---|
| **스텁(stub)** | 함수 **표면**(이름·인자·반환형 = ABI)만 확정하고 본문은 `revert` 로 비워 둔 컨트랙트. `-151` 이 만들었다 |
| **ABI** | 컨트랙트를 외부에서 호출하는 방법을 적은 JSON. **주소가 없다.** `contracts/abi/*.json` |
| **배포 산출물** | 배포한 **결과**. 주소·배포블록·txHash 를 담는다. `contracts/deployments/<chainId>.json` |
| **셀렉터** | 함수 시그니처 해시의 앞 4바이트. 체인은 이름이 아니라 이 4바이트로 함수를 찾는다 |
| **커스텀 에러** | `revert NotImplemented()` 처럼 이름 있는 되돌림. 에러도 셀렉터를 갖는다 |
| **고정 operator** | `PointToken` 에서 `approve` 없이 잔액을 옮기고 소각할 수 있는 단일 주소. 이 서비스는 사용자가 가스를 내지 않아 표준 `approve` 흐름을 쓸 수 없다 |
| **릴레이어** | 사용자 서명을 모아 대신 트랜잭션을 보내는 백엔드 계정(가스 대납) |
| **31337** | 로컬 하드햇 체인의 chainId. **노드를 다시 띄우면 초기화된다** (0-7) |

---

## §1. 무엇이 어디에 생겼는가

```
S15P21A503/
├── package.json                                   ~ chain:deploy:local 추가
├── contracts/
│   ├── package.json                               ~ deploy:local 추가
│   ├── README.md                                  ~ "로컬 배포" 절 추가
│   ├── scripts/
│   │   ├── deploy-demo.ts                           (건드리지 않음)
│   │   ├── export-abi.ts                            (건드리지 않음)
│   │   └── deploy-local.ts                        + 신규 — 이 티켓의 본체
│   └── deployments/
│       └── 31337.json                             ~ 키 2개 추가
└── docs/
    ├── plan/blockchain/S15P21A503-159-...md        + 계획서
    └── result/blockchain/S15P21A503-159-...md      + 이 문서
```

`be/` 는 **한 줄도 건드리지 않았다.** 완료 기준의 "B가 rpc 어댑터로 전환해" 는
백엔드 담당자가 전환한다는 뜻이므로, 이 티켓은 그가 넣을 값을 만들어 주기만 한다.

### 1-1. 배포 산출물이 어떻게 바뀌었는가

`deployments/31337.json` 은 **키를 더하는** 파일이다. `deploy-demo.ts` 가 이미
그렇게 짜여 있었고(`readExisting()`), 그 동작을 그대로 이어받았다.

| 키 | 이전 | 이후 | 넣는 스크립트 |
|---|---|---|---|
| `DemoEmitter` | 있음 | 있음 (그대로) | `deploy:demo` |
| `PointToken` | — | **추가** | `deploy:local` |
| `PredictionMarket` | — | **추가** | `deploy:local` |

커밋한 값 (한 노드 세션에서 `deploy:demo` → `deploy:local` 순으로 배포):

```text
DemoEmitter        0x5FbDB2315678afecb367f032d93F642f64180aa3   block 1
PointToken         0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512   block 2
PredictionMarket   0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0   block 3
```

> 이 주소들은 **노드를 다시 띄우면 무효**다. 로컬 체인 주소는 배포 순서로만 정해지므로
> 커밋된 값은 "모양의 문서" 이지 살아 있는 주소가 아니다. 이 성질은 `-31` 이 이 파일을
> 만들 때부터 있던 것이고, 이 티켓이 바꾸지 않았다. §4-2 가 그 때문에 생긴 사고를 다룬다.

### 1-2. 실행 흐름

```text
터미널 A                      터미널 B
─────────                    ─────────
pnpm chain:node
  → 8545 에서 대기
  → 계정 20개 주소·개인키 출력
                              pnpm chain:deploy:local
                                ① --network localhost 인지 확인   ← 아니면 거부
                                ② PointToken 배포
                                ③ PredictionMarket 배포
                                ④ 배포물을 실제로 조회해 검증
                                     decimals() == 0        ← 아니면 실패
                                     isNonceUsed() == false ← 아니면 실패
                                ⑤ deployments/31337.json 에 병합
                                ⑥ 주소 겹침 검사              → 경고
                                ⑦ be/.env 값 출력
                                ⑧ market()·minter() 출력      → 0 임을 알림
```

---

## §2. 코드 — 파일별로 무엇을 왜 그렇게 썼는가

### 2-1. `contracts/scripts/deploy-local.ts` (신규)

**`deploy-demo.ts` 를 고치지 않고 새 파일을 만들었다.** 두 가지 이유다.

1. `deploy-demo.ts` 는 `DemoEmitter` 전용이고, `-151` 결과 문서 §4-4 가
   "정리 시점은 `-178`" 이라고 그 파일의 **수명을 이미 예약**해 두었다.
   거기에 슬라이스 컨트랙트를 얹으면 `-178` 이 지울 수 없게 된다.
2. `CONTRACT_NAME` 상수 하나로 짜인 구조라 2개 배포로 확장하면 원형이 남지 않는다.

`DeploymentFile` 인터페이스와 `readExisting()` 은 **같은 모양으로 다시 썼다.**
같은 파일에 쓰므로 형식이 어긋나면 안 되고, 공용 모듈로 뽑으면 `deploy-demo.ts` 를
건드려야 해서 1번과 충돌한다.

#### 왜 `--network localhost` 를 강제하는가

```ts
if (network.name !== 'localhost') {
  throw new Error(`[deploy-local] --network localhost 로 실행해야 합니다 (현재: ${network.name}).`);
}
```

`hardhat run` 은 `--network` 를 안 주면 **인메모리 체인**에 배포한다. 그 체인의
chainId 도 31337 이라 **chainId 검사로는 걸러지지 않는다.** 그대로 두면 스크립트가
끝나는 순간 사라지는 체인의 주소를 산출물에 적고, 백엔드는 그 주소를 믿는다.
`deploy-demo.ts` 에는 이 방어가 없다(보고만 하고 고치지 않았다 — §5-3).

#### 왜 배포 후 조회 함수를 부르는가

```ts
const decimals = Number(await tokenView.decimals());
if (decimals !== 0) { throw new Error(...); }
```

**커밋된 ABI 로 배포물을 호출해 보는 것 자체가 검증이다.** 조회 함수가 응답하면
"선언한 ABI 와 배포한 바이트코드가 같다" 는 뜻이다. `decimals() == 0` 은 FE·BE·DB 가
동시에 기대는 값이라(`PointToken.sol` 주석 1번, `schema.prisma` 의 BIGINT) 틀리면
배포를 성공으로 쳐서는 안 된다.

타입은 TypeChain 산출물 대신 **최소 인터페이스를 선언해 캐스팅**했다.
`typechain-types/` 는 gitignore 대상이라 타입이 컴파일 순서에 묶인다.
`be/.../rpc-admin-tx.adapter.ts` 가 같은 판단을 이미 하고 있다.

#### 왜 개인키를 출력하지 않는가

```ts
console.log(`[deploy-local]   CHAIN_ADMIN_PRIVATE_KEY    ← Account #0  ${admin.address}`);
```

주소와 **계정 인덱스**만 찍는다. `pnpm chain:node` 가 시작할 때 20개 계정의 개인키를
순서대로 출력하므로 그쪽에서 복사하면 된다.

배포 스크립트까지 키를 찍으면 그 값을 테스트넷에 붙이는 사고가 쉬워진다.
로컬 하드햇 키는 **전 세계가 아는 고정값**이고, `-160` 이 곧 테스트넷 배포를 한다.

계정 배정은 `env.schema.ts` 의 요구를 따랐다 — admin 과 relayer 가 **서로 달라야** 한다.

| 인덱스 | 역할 | 주소 |
|---|---|---|
| #0 | deployer · admin | `0xf39Fd6e5…92266` |
| #1 | relayer | `0x70997970…c79C8` |
| #2 | minter (예정, 아직 안 쓰임) | `0x3C44CdDd…4293BC` |

#### 주소 겹침 검사 — §4-2 의 사고를 받아 추가했다

```ts
const collisions = Object.entries(file.contracts).filter(
  ([name, entry]) => !justDeployed.has(name) &&
    Object.values(deployed).some((fresh) => fresh.address === entry.address),
);
```

낡은 항목이 방금 배포한 주소와 겹치면 경고한다. **지우지는 않는다** — 다른 스크립트의
기록이라 판단을 사람에게 남긴다. 자세한 배경은 §4-2.

### 2-2. `package.json` 2개

```jsonc
// contracts/package.json
"deploy:local": "hardhat run scripts/deploy-local.ts --network localhost",

// 루트 package.json — CLAUDE.md §5 가 "cd 없이 루트에서" 를 요구한다
"chain:deploy:local": "pnpm --filter contracts deploy:local",
```

`deploy:demo` · `chain:deploy:demo` 는 건드리지 않았다.

### 2-3. `contracts/README.md`

"로컬 배포 (도메인 컨트랙트)" 절을 추가했다. 절차 · `.env` 값 · 개인키를 어디서
가져오는지 · **권한이 연결되지 않았다는 사실**과 그래서 무엇을 검증할 수 있고
무엇을 못 하는지를 표로 넣었다.

기존 서술 하나를 고쳤다. 내 변경이 그 문장을 거짓으로 만들었기 때문이다.

> (이전) `DemoEmitter.sol` · `test/DemoEmitter.ts` · `scripts/deploy-demo.ts` · **`deployments/`** 도
> 백엔드 인덱서 검증용 임시 산출물입니다.

`-159` 부터 `deployments/` 에 도메인 컨트랙트 주소가 들어가므로 더는 임시 산출물이 아니다.
`DemoEmitter` **항목**만 `-178` 이 지운다는 주석으로 바꿨다.

---

## §3. 검증 결과 — 실제로 돌린 명령

Node 22.23.2 에서 실행했다 (§5-4).

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter contracts compile` | ✅ 통과 |
| 2 | `pnpm chain:node` | ✅ 8545 기동 |
| 3 | `pnpm chain:deploy:local` | ✅ 종료코드 0 |
| 4 | 산출물 병합 확인 | ✅ `DemoEmitter` 유지 + 키 2개 추가 |
| 5 | 재실행 (2회차) | ✅ 종료코드 0, 항목 갱신, 파일 정상 |
| 6 | 주소 겹침 감지 | ✅ 실제로 발동 (§4-2) |
| 7 | 되돌림 관측 | ✅ 측정 완료 (§4-3) |
| 8 | `pnpm --filter contracts test` | ✅ **66 passing** |
| 9 | `pnpm typecheck` | ✅ 4개 워크스페이스 전부 통과 |
| 10 | `pnpm lint` | ✅ `be` · `@app/shared` 통과 |

**9·10·8 은 `origin/develop` 위로 rebase 한 뒤 다시 돌린 결과다.** rebase 로 develop 의
새 의존성(`@nestjs/swagger` · `class-validator` · `@app/shared` 의 CJS/ESM 분리)이
들어와 `pnpm install --frozen-lockfile` 과 `pnpm build` 가 먼저 필요했다 (§5-2).

---

## §4. 실제로 알아낸 것

이 절이 이 티켓의 진짜 산출물이다. 스크립트는 그것을 얻기 위한 도구다.

### 4-1. 배포와 조회가 성립한다

```text
[deploy-local] PointToken       0xe7f1725E…0512  (block 2)
[deploy-local] PredictionMarket 0x9fE46736…a6e0  (block 3)
[deploy-local] 조회 함수 응답 확인 — 커밋된 ABI 와 배포 코드가 일치합니다.
```

`decimals()` → `0`, `market()` → `0x0…0`, `minter()` → `0x0…0`,
`isNonceUsed(admin, 0)` → `false`. 커밋된 ABI 로 배포물을 호출한 첫 사례다.

### 4-2. 산출물이 자기모순에 빠지는 경우를 발견했다 ⚠️

첫 배포 직후 파일이 이렇게 됐다.

```text
DemoEmitter        0x5FbDB2315678afecb367f032d93F642f64180aa3  block=1
PointToken         0x5FbDB2315678afecb367f032d93F642f64180aa3  block=1   ← 같은 주소
PredictionMarket   0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512  block=2
```

**한 주소에 두 컨트랙트가 있을 수 없다.** 원인은 이렇다.

```text
이전 노드 세션            이번 노드 세션
──────────────           ──────────────
1번째 배포 DemoEmitter    1번째 배포 PointToken     ← 같은 주소를 받는다
   ↓ 커밋됨                  ↓ 방금 씀
   둘이 같은 파일에 남는다
```

로컬 체인 주소는 **배포 순서로만** 정해지고 노드를 다시 띄우면 초기화된다.
그래서 서로 다른 노드 세션의 기록이 한 파일에 섞이면 주소가 겹친다.

조용히 두면 이 파일을 읽는 쪽이 잘못된 주소를 믿는다 — 인덱서를 `DemoEmitter` 에
붙인다고 생각하면서 `PointToken` 에 붙이게 된다.

**고친 방법**: 스크립트가 병합 후 겹침을 검사해 경고한다. 실제로 발동했다.

```text
[deploy-local] ⚠️  주소가 겹치는 낡은 항목이 있습니다 — 이 노드에서는 거짓입니다.
[deploy-local]   DemoEmitter = 0x5FbDB231…80aa3  (다른 노드 세션의 기록)
[deploy-local]   같은 노드에서 `pnpm chain:deploy:demo` 도 돌리면 정리됩니다.
[deploy-local]   지우지는 않습니다 — 다른 스크립트의 기록이라 판단을 사람에게 남깁니다.
```

안내대로 같은 노드에서 `deploy:demo` 를 돌려 정합한 상태로 만든 뒤 커밋했다(§1-1).

> 이것은 `deployments/*.json` 을 커밋하는 설계 자체의 성질이다. **근본 해결은 아니다.**
> 남은 위험은 §5-3 에 적었다.

### 4-3. 되돌림이 백엔드에 어떻게 도달하는가 — `-151` 의 예측이 맞았다

`-151` 결과 문서 §4-2 가 이렇게 남겼다.

> **ethers 는 ABI 를 모르는 커스텀 에러에 `error.reason` 을 채우지 않는다.**
> `NotAdmin()` 으로 되돌면 `reason` 이 비어서 `REVERTED` + 밋밋한 detail 로 떨어진다.

실제 체인에서 확인했다. 백엔드의 `ADMIN_FUNCTIONS` 조각과 `mapEthersError` 를
**그대로 복사한** 검증 스크립트로 배포된 `PredictionMarket.createEvent` 를 호출했다.
(`be/` 를 건드리지 않기 위해 저장소 밖 임시 스크립트로 돌렸고, 검증 후 삭제했다.)

```text
ethers code        = CALL_EXCEPTION
error.reason       = null                                        ← 예측대로 비어 있다
error.shortMessage = "execution reverted (unknown custom error)"
revert data        = "0xd6234725"
→ AdminTxFailure   = REVERTED
→ detail           = "execution reverted (unknown custom error)"
```

`0xd6234725` 는 `keccak256("NotImplemented()")` 의 앞 4바이트다. 확인했다.

**추정이 정확히 맞았다.** `mapEthersError` 는 `reason` → `shortMessage` → `message`
순으로 읽는데 `reason` 이 `null` 이라 `shortMessage` 로 떨어졌고, 그 문자열에는
어떤 에러였는지가 들어 있지 않다. `-191` 이 `NOT_ADMIN` 을 쪼개려면
`ADMIN_FUNCTIONS` 에 `'error NotAdmin()'` 을 **선언해야 한다는 것이 확정됐다.**

#### 셀렉터가 배포 코드와 맞는지도 이걸로 증명된다

같은 주소에 **없는 함수**를 부르면 revert data 가 비어 있다.

| 호출 | ethers code | revert data | 뜻 |
|---|---|---|---|
| `createEvent(...)` | `CALL_EXCEPTION` | `0xd6234725` | 함수를 **찾아서** 실행했고 그 함수가 되돌렸다 |
| `definitelyNotThere(...)` | `CALL_EXCEPTION` | `0x` | 함수를 못 찾았다 |

`createEvent` 가 자기 커스텀 에러를 돌려줬다는 것은 **백엔드가 선언한 셀렉터가
배포된 바이트코드에 실제로 존재한다**는 증거다. `-151` 이 리터럴로 못 박은
셀렉터가 실체 위에서 처음 확인됐다.

---

## §5. 아직 안 끝난 것 · 남은 위험

### 5-1. 체크리스트 3개를 채우지 못했다 ⚠️

| # | 체크리스트 | 결과 | 이관 |
|---|---|---|---|
| 1 | Market 에 소각 권한 부여 | ❌ **미충족** | `-173` |
| 2 | 고정 operator 지정 | ❌ **미충족** | `-173` |
| 3 | 릴레이어와 관리자 계정 설정 | ◐ **절반** — 계정 배정·안내는 했고 **온체인 저장은 못 했다** | `-173` |
| 4 | 배포 주소 산출물 파일 | ✅ 충족 | — |

**사유**: 두 컨트랙트에 **constructor 도 setter 도 없다.**

```text
$ grep -n 'constructor' contracts/contracts/*.sol
(결과 없음)
```

```solidity
// PointToken.sol
address private _market;    // ← private. 값을 넣을 경로가 존재하지 않는다
address private _minter;
function market() external view returns (address) { return _market; }
```

`PredictionMarket` 은 더하다 — 상태가 `_nonceBitmap` 하나뿐이고
`admin` · `relayer` · `token` 을 담을 **변수 자체가 없다.**

이것은 `-151` 의 의도적 선택이다. 결과 문서 §4-3 이 "모든 쓰기 함수의 본문 로직 → `-173`"
으로 경계를 그었고, 권한 저장 공간이 그 안에 들어 있다.

**계획서 §7-1 에서 두 안을 제시하고 사용자 결정을 받았다 → 안 A(배포만).**
안 B(constructor 추가)를 고르지 않은 결정적 이유는 **순환 참조**였다.
`PointToken` 은 Market 주소를 알아야 하고 `PredictionMarket` 은 토큰 주소를 알아야 한다.
"constructor 만 추가" 로 끝나지 않고 배포 순서·설정 경로를 함께 설계해야 하는데,
그것은 `-173` 이 본문 로직과 함께 정할 문제다. 지금 임시로 정하면 `-173` 이 뒤집고,
그 사이에 백엔드가 커밋된 ABI 를 신뢰하게 된다.

**`-173` 이 해야 할 일** (권한 설정 경로를 만들 때):

- `deploy-local.ts` 의 권한 연결 단계를 채운다. 스크립트가 이미 `market()`·`minter()` 를
  읽고 있어서, 0 이 아닌 값이 나오면 "스크립트를 갱신하세요" 를 출력한다
- `export-abi` 재실행 → `abi/*.json` 재커밋 (constructor 가 ABI 에 들어간다)
- `contracts/README.md` 의 "권한은 아직 연결되지 않습니다" 절 갱신

### 5-2. 검증 중 만난 낡은 설치 — 해소됐다

작업 도중 `pnpm lint` 가 실패했다.

```text
packages/shared lint$ eslint "src/**/*.ts"
packages/shared lint: 'eslint' is not recognized as an internal or external command
```

`packages/shared/package.json` 은 `eslint ^9.18.0` 을 devDependencies 에 선언하는데
`packages/shared/node_modules/.bin/eslint` 가 없었다. **저장소 문제가 아니라
로컬 설치가 낡은 것이었다.**

당시에는 워크스페이스 전체를 건드리는 `pnpm install` 을 요청 없이 하지 않고
(CLAUDE.md §3) 보고만 했다. 그 뒤 `origin/develop` 위로 rebase 하니 develop 이
추가한 의존성 때문에 `pnpm typecheck` 까지 깨졌다.

```text
be typecheck: Cannot find module '@nestjs/swagger'      ← -221 이 추가
be typecheck: Cannot find module 'class-validator'      ← -167 이 추가
be typecheck: Cannot find module '@app/shared'          ← -231 이 CJS/ESM 분리
```

rebase 로 새 의존성이 들어온 상태에서는 설치 없이 아무것도 검증할 수 없으므로
락파일을 보호한 채 설치했다.

```powershell
pnpm install --frozen-lockfile   # 락파일 변경 없음 확인
pnpm build                       # @app/shared 의 dist/cjs · dist/esm 생성
```

이후 `pnpm lint` · `pnpm typecheck` · `contracts test` 가 모두 통과한다 (§3).
**저장소에 고칠 것은 없었다.**

> `-231` 이 `fe:dev` · `fe:build` 에 `pnpm build` 를 앞세웠지만 `typecheck` 에는
> 붙이지 않았다. 그래서 새로 클론하거나 rebase 한 사람은 `pnpm typecheck` 이
> `@app/shared` 를 못 찾는 상태를 만난다. **이 티켓에서 고치지 않았다** — 루트
> 스크립트와 `packages/shared` 는 이 티켓 범위 밖이고, 보고만 한다 (CLAUDE.md §2-3).

### 5-3. `deployments/*.json` 을 커밋하는 설계의 근본 문제 (보고만 한다)

§4-2 의 겹침 경고는 **증상을 알려 줄 뿐 원인을 없애지 못한다.**

로컬 체인 주소는 배포 순서로만 정해지고 노드 재기동으로 초기화되므로,
**커밋된 31337.json 의 주소는 언제나 낡았다.** 파일을 읽는 쪽이
"이 값은 지금 살아 있는 주소" 라고 믿을 근거가 없다.

선택지는 대략 이렇다. **이 티켓에서 정하지 않았다** — `-160`(테스트넷 배포)이
`deployments/11155111.json` 을 만들 때 함께 봐야 할 문제다.

| 안 | 내용 | 걸리는 점 |
|---|---|---|
| 31337 만 gitignore | 로컬은 런타임 산출물로 강등 | 백엔드 테스트가 `deployments/31337.json` 을 읽는다면 깨진다 |
| 파일에 노드 세션 식별자 기록 | 겹침을 구조적으로 막는다 | 형식 변경 → 읽는 쪽 전부 영향 |
| 그대로 두고 경고만 | 지금 상태 | 사람이 경고를 읽어야 한다 |

관련해 `deploy-demo.ts` 에는 **`--network localhost` 방어가 없다.**
인메모리 체인에 배포하고 산출물을 쓸 수 있다. 같은 결함이지만
**고치지 않았다** — 요청 범위 밖이고 `-178` 이 그 파일을 지울 예정이다 (CLAUDE.md §2-3).

### 5-4. 체인은 휘발이고 DB 는 영속이다 — 이 티켓이 열어 놓은 위험 ⚠️

**지금까지 터지지 않았던 이유는 아무도 rpc 어댑터를 써 본 적이 없어서다.**
`CHAIN_ADAPTER` 기본값이 `mock` 이었다. **이 티켓이 그 전환을 가능하게 만들었으므로
지금부터 터질 수 있다.**

#### 좋은 소식 먼저 — 주소는 매번 바뀌지 않는다

§0-4 의 결정성 때문이다. 노드를 리셋하면 nonce 가 0 으로 돌아가므로,
**같은 순서로 다시 배포하면 지난번과 똑같은 주소가 나온다.**

txHash 까지 같다. 실측했다 — 커밋되어 있던 `DemoEmitter` 의 배포 txHash 와
수 주 뒤 완전히 다른 체인 생애에서 다시 배포한 txHash 가 **바이트 단위로 동일하다.**

```text
커밋된 값 (몇 주 전, 사라진 체인) 0x64811657ac3f…499c
이 티켓에서 재배포한 값 (새 체인) 0x64811657ac3f…499c   ← 동일
```

그래서 커밋된 `31337.json` 이 실무에서 "그냥 되는" 것이고 `.env` 를 매번
고치지 않아도 됐던 것이다. **설계된 방어가 아니라 공식의 성질에 얹혀 있는 상태다.**

깨지는 경우가 셋 있고, 내 겹침 경고는 첫째만 잡는다.

| 깨지는 경우 | 결과 |
|---|---|
| `deploy:demo` 를 건너뛰고 `deploy:local` 만 돌린다 | `PointToken` 이 nonce 0 → `DemoEmitter` 자리 (**§4-2 의 그 사고**) |
| 같은 노드에서 배포를 두 번 한다 | nonce 가 밀려 다른 주소 (실측: `0xCf7Ed3Ac…`) |
| 배포 전에 계정 #0 으로 다른 트랜잭션을 보낸다 | nonce 가 밀림 |

#### 나쁜 소식 — 컨테이너 구성이 비대칭이다

```yaml
# infra/docker-compose.yml
db:
  volumes: [ dbdata:/var/lib/postgresql/data ]   # ← 영속
chain:
  # 볼륨 없음                                     # ← 휘발
  profiles: [ "chain" ]   # pnpm infra:up 에는 아예 뜨지 않는다
```

하드햇 노드 자체가 상태를 파일로 저장·복원하는 옵션이 없어 볼륨을 붙여도 소용없다.

그런데 인덱서의 진행 위치는 **Postgres 에 영속된다.**

```prisma
model IndexerCursor { lastProcessedBlock BigInt }           // 볼륨에 남는다
model ChainEvent  { @@unique([chainId, txHash, logIndex]) }
```

`cursorKey` 도 생애마다 재현된다 — `chainId` 는 항상 31337 이고 주소도 재현되므로.

```ts
private cursorKey(address: string): string {
  return `${this.chainId}:${address.toLowerCase()}`;   // "31337:0xe7f1…"
}
```

#### 어떻게 실패하는가 — 에러가 아니라 **조용한 건너뜀**이다

```text
Docker Desktop 재시작 전       재시작 후
  체인: 블록 500                 체인: 블록 0 으로 리셋   ← 볼륨 없음
  DB:   커서 500                 DB:   커서 500 그대로    ← 볼륨 있음
```

`planAddresses` 가 이렇게 판단한다 (`indexer.service.ts:151`).

```ts
to: cursor >= safeHead ? null : ...   // null 이면 그 주소는 이번 틱 건너뜀
```

`500 >= 3` 이므로 **매 틱 조용히 건너뛴다.** "커서 전진" 로그는 진행했을 때만
찍히므로 로그도 안 남는다. 인덱서가 죽은 것인지 따라잡은 것인지 구분할 수 없다.

지금 코드는 **정상 상황과 이상 상황을 한 조건으로 뭉뚱그린다.**

| 상황 | 지금 반응 | 있어야 할 반응 |
|---|---|---|
| 따라잡음 (`cursor == safeHead`) | 건너뜀 ✅ | 건너뜀 (정상) |
| 체인이 리셋됨 (`cursor > latest`) | **똑같이 건너뜀** ❌ | 시끄럽게 실패 |

두 번째 줄이 핵심이다. **건강한 체인에서 `cursor > latestBlockNumber` 는
물리적으로 불가능하다** — 체인은 뒤로 가지 않는다.

> **주의 — 유일 제약이 에러를 내리라고 기대하면 안 된다.**
> `insertIfAbsent` 가 그 제약을 의도적으로 **쓰고** 있다.
>
> ```ts
> // indexer.service.ts:159  "unique 제약을 피하는 게 아니라 쓴다.
> //   count 0 이면 이미 있던 이벤트이므로 핸들러를 다시 부르지 않는다."
> const inserted = await this.insertIfAbsent(tx, event);
> if (!inserted) continue;   // ← 핸들러를 건너뛴다
> ```
>
> 즉 에러가 나는 것이 아니라, txHash 가 재현되면 새 체인의 이벤트가
> **"이미 처리했다" 로 취급되어 핸들러가 안 돈다.** 에러보다 나쁘다.

#### 제네시스 블록 해시가 체인 생애 지문이 된다 — 실측했다

해결의 열쇠가 이미 체인 안에 있다. 하드햇 제네시스 블록은 타임스탬프를 담으므로
**노드를 다시 띄울 때마다 해시가 달라진다.** 두 번 띄워 확인했다.

```text
1회차  genesis = 0x06d680d1…ec1a93   (timestamp 2026-09-01 03:36:54Z)
2회차  genesis = 0x5574bdf8…5ae5e2   (timestamp 2026-09-01 03:37:07Z)
```

주소·txHash·cursorKey 는 전부 재현되는데 **제네시스 해시만 재현되지 않는다.**

#### 현재 회피법 — 체인을 리셋했으면 DB 도 리셋한다

```powershell
docker compose -f infra/docker-compose.yml down -v   # -v 가 볼륨까지 지운다
pnpm infra:up
pnpm migrate
```

#### 해결 후보 — `be/src/indexer/` 영역이므로 이 티켓에서 구현하지 않았다

CLAUDE.md §3(다른 파트 영역)과 이 티켓의 범위(배포 스크립트) 때문이다.
인덱서 담당자가 티켓을 열 때 쓸 수 있게 근거만 남긴다.

| 안 | 내용 | 비용 | 한계 |
|---|---|---|---|
| **B. `cursor > latest` 를 에러로** | 몇 줄. 스키마 변경 없음 | 가장 저렴 | 자동 복구 아님. 새 체인이 옛 높이를 **넘어선 뒤**에는 못 잡는다 |
| **A. 커서에 `genesisHash` 컬럼** | 기동 시 비교, 다르면 로컬은 자동 리셋 / 그 외는 중단 | 스키마 변경 + 마이그레이션 | 자동 리셋 범위가 설계 판단 |
| `db` 볼륨을 로컬에서 빼기 | 비대칭 자체를 없앤다 | 매번 migrate·seed | 개발 편의 손해 |

**권고: B 를 먼저(조용한 실패를 시끄럽게), A 를 제대로.**
B 는 스키마를 안 건드리고 지금 당장 "인덱서가 살아 있나" 를 알 수 있게 한다.
A 는 B 가 못 잡는 경우까지 덮고 txHash 재현으로 인한 오탐도 없앤다.

> `-229` 가 `cursorKey` 에 남긴 주석은 **다른 위험**이다 — *돌고 있는 인덱서에
> 감시 주소를 추가하면* 순서 보존이 깨진다는 것. 이 절이 다루는 것은 *체인 자체가
> 리셋되는* 경우다. 둘 다 커서가 원인이지만 원인과 대책이 다르다.

### 5-5. 자동화 셸이 Node 24 로 떨어지는 문제 (저장소 설정은 정상)

`-151` 결과 문서 §4-6 이 이미 진단해 둔 것과 **같은 현상을 다시 만났다.**
자동화 셸은 `-NoProfile` 로 뜨므로 fnm 심이 PATH 에 꽂히지 않고
시스템 Node(v24)로 떨어진다. 이번에도 fnm 의 v22 설치 경로를 PATH 앞에 붙여
**전 검증을 Node 22.23.2 에서 실행했다.**

저장소를 고칠 것은 없어서 손대지 않았다. `-151` 이 이미 같은 결론을 남겼다.

### 5-6. 검증하지 못한 것

- **백엔드를 실제로 기동해 `CHAIN_ADAPTER=rpc` 로 전환해 보지 않았다.**
  `be/.env` 를 만들어야 하고, 그것은 백엔드 담당자 영역이다.
  대신 `env.schema.ts` 가 요구하는 값을 전부 출력하는지 확인하고, 백엔드와 동일한
  ABI 조각·에러 매핑으로 되돌림 경로를 측정했다(§4-3).
  완료 기준의 "전환해 실체 검증을 **시작할** 수 있다" 까지가 이 티켓의 범위다.
- **성공 경로는 검증할 수 없다.** 모든 쓰기 함수가 되돌린다.
  이벤트 방출 · 권한 검사 · 정산 산식은 본문이 채워진 뒤에야 확인된다.
- **테스트넷에서 돌려 보지 않았다.** `-160` 의 몫이고,
  `hardhat.config.ts` 에 sepolia 네트워크가 아직 없다.
- **`deploy-local.ts` 에 자동화 테스트가 없다.** 배포 스크립트는 노드가 필요해
  `hardhat test` 로 돌리기 어렵다. 스크립트 자신이 배포 후 조회로 자기 검증을 하고
  실패 시 종료코드 1 을 내는 것으로 대신했다.

---

## §6. Jira 처리 — 사람이 해야 한다

**현재 Jira MCP 토큰의 스코프가 `read:jira-work` 하나뿐이다.**
티켓 읽기는 되지만 **본문 수정 · 코멘트 · 상태 변경을 Claude 가 할 수 없다.**

MR 머지 후 사람이 처리할 것:

1. `-159` 체크리스트 1·2·3 이 미충족임을 코멘트로 남긴다 (계획서 §7-2 의 안 (b))
2. 권한 연결을 `-173` 본문에 추가한다
3. `-159` 상태를 `완료` 로 바꾼다

---

## §7. 참고

- [`docs/plan/blockchain/S15P21A503-159-local-deploy-script.md`](../../plan/blockchain/S15P21A503-159-local-deploy-script.md) — 계획서 (§3 체크리스트 대조, §7 결정 기록)
- [`docs/result/blockchain/S15P21A503-151-contract-stubs-abi.md`](S15P21A503-151-contract-stubs-abi.md) — 경계(§4-3) · 인계 예측(§4-2) · 사고 기록(§5)
- [`docs/result/blockchain/S15P21A503-31-demo-emitter.md`](S15P21A503-31-demo-emitter.md) — 산출물 형식의 유래
- [`docs/adr/0003-public-testnet.md`](../../adr/0003-public-testnet.md) — `-160` 이 쓸 테스트넷 결정
- [`contracts/README.md`](../../../contracts/README.md) — 배포 절차
