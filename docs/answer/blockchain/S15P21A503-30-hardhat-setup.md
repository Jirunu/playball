# [S15P21A503-30] 퀴즈 정답 및 해설

> 문제: [quiz/blockchain/S15P21A503-30-hardhat-setup.md](../../quiz/blockchain/S15P21A503-30-hardhat-setup.md)
> 상세 설명: [result/blockchain/S15P21A503-30-hardhat-setup.md](../../result/blockchain/S15P21A503-30-hardhat-setup.md)

---

## A. 구조 파악 (각 1점)

### A-1. 추가된 워크스페이스 패키지 이름

**정답: `contracts`**

`pnpm-workspace.yaml`의 `packages`에 `- "contracts"` 한 줄이 추가되면서
`be`·`fe`와 같은 급의 네 번째 패키지가 됐습니다.

### A-2. 로컬 노드를 띄우는 명령

**정답: `pnpm chain:node`**

루트 `package.json`에 등록된 스크립트이고, 실제로는 이렇게 두 단계로 내려갑니다.

```
pnpm chain:node
  → pnpm --filter contracts chain:node        (루트 package.json)
  → hardhat node --hostname 127.0.0.1 --port 8545   (contracts/package.json)
```

### A-3. 호스트:포트와 chainId

**정답: `127.0.0.1:8545`, chainId `31337`**

RPC로 확인하면 `eth_chainId`가 `0x7a69`를 반환합니다. `0x7a69` = 31337입니다.

### A-4. `contracts/contracts/` — 바깥과 안쪽

**정답**

| | 정체 |
|---|---|
| **바깥** `contracts/` | **pnpm 워크스페이스 패키지 폴더.** `be/`, `fe/`와 같은 급 |
| **안쪽** `contracts/` | **`.sol` 소스를 두는 폴더.** Hardhat의 기본 소스 경로 |

`be/src/`에서 `src`가 소스 폴더인 것과 같습니다. Hardhat은 그 이름이 `contracts`일 뿐입니다.

### A-5. git에 커밋되지 않는 것

**정답: ② `artifacts/`, ④ `typechain-types/`, ⑥ `cache/`**

셋 다 **컴파일하면 다시 생기는 산출물**입니다. `be/dist`, `be/generated`를 안 넣는 것과
같은 이유입니다. 반대로 `hardhat.config.ts`(①), `Ping.sol`(③), `Ping.ts`(⑤)는
사람이 쓴 원본이라 커밋합니다.

### A-6. `.gitignore`를 수정하지 않아도 됐던 이유

**정답: 팀이 이미 세 줄을 등록해 뒀기 때문입니다.**

루트 `.gitignore` 53~55행에 이미 이렇게 들어 있었습니다.

```
# ---- Hardhat (contracts/) ----
contracts/artifacts/
contracts/cache/
contracts/typechain-types/
```

> 💡 이건 단순한 편의가 아니라 **Hardhat 2를 고른 결정적 근거**이기도 합니다. (C-3 참고)

---

## B. 설정 파일 읽기 (각 2점)

### B-1. `import`에 변수 대입이 없는 이유

**정답: Hardhat 플러그인은 "불러오는 행위 자체"로 자신을 Hardhat 런타임(HRE)에
등록하기 때문입니다. 꺼내 쓸 값이 없으므로 대입할 것도 없습니다.**

이 한 줄(side-effect import)의 결과로 `hre.ethers`, `chai`의 `.to.emit(...)` 같은
기능이 **생겨납니다.** 그래서 이 줄을 지우면 테스트가 "ethers가 없다"며 깨집니다.

### B-2. `hardhat` vs `localhost`

**정답**

| | `hardhat` | `localhost` |
|---|---|---|
| 정체 | 메모리 안에서 즉석으로 생기는 체인 | **이미 떠 있는** 노드에 붙는 접속 정보 |
| 언제 | `hardhat test` 실행 시 자동 | `--network localhost`를 붙였을 때 |
| 수명 | 명령이 끝나면 **소멸** | `pnpm chain:node` 터미널을 닫을 때까지 |
| `url` | 없음 (프로세스 내부) | 있음 (`http://127.0.0.1:8545`) |

핵심은 **`hardhat`은 매번 새 체인이라 상태가 남지 않고, `localhost`는 상태가 유지된다**는
점입니다. 그래서 테스트는 `hardhat`, 배포·FE/BE 연동은 `localhost`를 씁니다.

### B-3. 기본값과 같은 `paths`를 굳이 적은 이유

**정답: `contracts/contracts/`라는 중첩 구조가 실수가 아니라 의도된 것임을,
설정 파일만 보고도 알 수 있게 하기 위해서입니다.**

처음 보는 사람이 `contracts` 두 번을 보면 "잘못 만든 폴더인가?" 하고 지우거나 옮기려 합니다.
`sources: './contracts'`가 적혀 있으면 그 순간 의도가 드러납니다.

### B-4. `typechain` 설정의 역할

**정답: `.sol`을 컴파일할 때 거기에 맞는 TypeScript 타입을 자동 생성합니다.
우리 프로젝트의 `prisma generate`와 같은 역할입니다.**

| | 입력 | 출력 |
|---|---|---|
| `prisma generate` | `schema.prisma` | DB 모델 TS 타입 |
| TypeChain | `.sol` | 컨트랙트 TS 타입 |

덕분에 테스트에서 `ping.count()` 자동완성이 되고, 함수명 오타를 컴파일 단계에서 잡습니다.
`outDir: 'typechain-types'`는 A-6의 `.gitignore` 경로와 맞춘 값입니다.

### B-5. `typecheck`에 `hardhat compile &&`이 붙은 이유

**정답: `tsconfig.json`의 `include`에 `typechain-types`가 있는데, 이 폴더는
컴파일해야 생기기 때문입니다.**

갓 클론한 상태에서 `tsc --noEmit`만 돌리면 타입을 못 찾아 실패합니다.
컴파일을 먼저 강제하면 **루트 `pnpm typecheck`가 어떤 상태에서든 통과**합니다.

> 이미 컴파일돼 있으면 `Nothing to compile`로 즉시 넘어가므로 느려지지 않습니다.
> 실제 루트 `pnpm typecheck` 로그에서 확인할 수 있습니다.

### B-6. `--hostname`을 `0.0.0.0`으로 바꾸면

**정답**

- `127.0.0.1` = **내 PC에서만** 접속 가능 (루프백)
- `0.0.0.0` = **모든 네트워크 인터페이스**에서 접속 가능
  → 같은 와이파이에 있는 다른 사람도 내 체인에 붙을 수 있음

위험한 이유: 로컬 체인에는 **전 세계가 아는 공개 개인키를 가진 계정 20개**가 떠 있고,
RPC는 인증이 없습니다. 남이 붙으면 내 체인 상태를 마음대로 바꾸거나 컨트랙트를
배포할 수 있어, 디버깅 중 원인 모를 혼선이 생깁니다.

기본값이 이미 `127.0.0.1`이지만, 티켓의 **"기본값에 기대지 않는다"** 원칙에 따라 명시했습니다.

---

## C. 의도와 근거 (각 3점)

### C-1. 기본값이 31337인데도 명시해야 하는 이유

**정답: 기본값은 라이브러리 버전이 오르면 예고 없이 바뀔 수 있고,
그러면 원인을 찾기 매우 어려운 연결 실패가 생기기 때문입니다.**

chainId는 **"이 체인이 어느 네트워크인가"를 나타내는 번호표**입니다.
MetaMask·프론트·백엔드가 체인에 붙을 때 이 번호가 자기가 아는 값과 같은지 확인하고,
**다르면 연결을 거부**합니다.

적지 않았을 때 실제로 생길 수 있는 사고:

> Hardhat 버전을 올렸더니 기본 chainId가 바뀝니다. 코드는 한 줄도 안 고쳤고
> `pnpm chain:node`도 멀쩡히 뜹니다. 그런데 갑자기 MetaMask 연결이 안 되고,
> FE는 서명 단계에서 실패합니다. **바꾼 게 없으니 아무도 config를 의심하지 않습니다.**

명시해 두면 이 사고 자체가 일어나지 않습니다. 값이 config에 박혀 있으면
버전이 올라도 그 값이 그대로 쓰이고, 문제가 생겨도 **한 곳만 보면 됩니다.**

이건 chainId만의 이야기가 아니라 `--hostname`·`--port`·`solidity.version`에도
똑같이 적용한 원칙입니다.

### C-2. toolbox 하나만 적으면 안 되는 이유

**정답: toolbox는 자기가 묶는 도구들을 `peerDependencies`(= "이건 네가 직접 설치해")로만
선언하기 때문입니다. pnpm은 `node_modules` 구조가 엄격해서, 명시하지 않으면
플러그인을 못 찾는 사고가 납니다.**

`npm`은 의존성을 최상위로 끌어올려(hoisting) 우연히 동작하는 경우가 있지만,
`pnpm`은 **선언하지 않은 패키지에는 접근할 수 없게** 막습니다. 원래 이게 올바른 동작이고,
`package.json`에 안 적힌 걸 쓰는 게 잘못입니다.

그래서 toolbox의 peer 목록 19개를 **그대로 옮겨 적었습니다.**
"자동 해결에 기대지 않고 명시한다"는, C-1과 같은 원칙입니다.

### C-3. Hardhat 3이 아니라 2를 선택한 근거

**정답 (2가지 이상, 그중 하나는 저장소 내부 증거)**

**① 저장소 안에 있던 증거 — `.gitignore`** ← 이게 필수 항목입니다

루트 `.gitignore`에 이미 `contracts/typechain-types/`가 등록돼 있었습니다.
TypeChain 타입 생성은 **Hardhat 2 + `hardhat-toolbox`**의 산출물이고,
**Hardhat 3은 이 폴더를 만들지 않습니다.**
즉 팀은 이미 Hardhat 2 레이아웃을 전제하고 준비해 둔 상태였습니다.

**② 티켓 문구가 Hardhat 2 스키마**

티켓이 `networks.hardhat.chainId = 31337`을 요구합니다.
Hardhat 3은 같은 자리에 `type: "edr-simulated"`를 **필수로** 요구하는 다른 스키마라,
티켓 문구를 그대로 만족시킬 수 없습니다.

**③ Hardhat 2는 유지보수 중**

`hh2` dist-tag로 계속 릴리스되고 있습니다(2.29.1). 방치된 버전이 아닙니다.

**④ 학습 비용**

참고 자료의 절대다수가 Hardhat 2 기준입니다. 프로젝트 기간을 고려하면 실질적 요소입니다.

> **채점 포인트**: "최신이 항상 정답"이 아니라 **팀이 이미 내려둔 결정과 티켓 요구를
> 근거로 삼았다**는 점이 핵심입니다. ①을 못 짚었다면 결과 문서 §4를 다시 보세요.

### C-4. 루트 `tsconfig.json`에 `contracts`를 넣지 않은 이유

**정답: `contracts/tsconfig.json`이 컴파일해야 생기는 `typechain-types/`에
의존하기 때문입니다.**

갓 클론한 상태에는 그 폴더가 없습니다. 루트 `references`에 넣었다면:

- 팀원이 클론하자마자 **IDE에 빨간 줄**이 뜹니다 ("모듈을 찾을 수 없음")
- 루트에서 `tsc -b`가 **깨집니다**
- 원인이 "컴파일을 아직 안 해서"라는 걸 알기 어려워, 세팅이 잘못된 줄 압니다

대신 B-5의 `"typecheck": "hardhat compile && tsc --noEmit"`로 해결했습니다.
루트 `pnpm typecheck`는 `pnpm -r typecheck`, 즉 **각 패키지의 `typecheck` 스크립트를
호출하는 방식**이라 `references` 없이도 `contracts`가 정상 포함됩니다.

> "일관성" 때문에 넣고 싶어지는 자리인데, **일관성보다 클론 직후 동작이 우선**이라고
> 판단한 사례입니다.

### C-5. chainId를 두 번 확인하는 이유

**정답: 한 번만 보면 "설정에 적기는 했는데 실제로는 안 먹은" 경우를 놓치기 때문입니다.**

두 줄이 확인하는 대상이 다릅니다.

| 코드 | 확인 대상 |
|---|---|
| `network.config.chainId` | **설정 파일에 적힌 값** — 내가 뭘 적었나 |
| `(await ethers.provider.getNetwork()).chainId` | **체인이 실제로 응답한 값** — 그게 먹었나 |

앞의 것만 보면 config를 그대로 읽어 온 것이라 **항상 통과합니다.**
오타로 `network` 이름을 잘못 적었거나 플러그인이 설정을 무시해도 못 잡습니다.
뒤의 것까지 봐야 **체인에 직접 물어본 결과**가 됩니다.

> `31337n`의 `n`은 BigInt 표기입니다. 블록체인 숫자는 JS `number` 한계를 넘기 때문에
> ethers v6는 전부 BigInt로 다룹니다.

---

## D. 응용 (각 4점)

### D-1. 실패하는 코드 고치기

**정답: 마지막 줄에서 BigInt와 number를 비교하고 있습니다.**

```ts
expect(await ping.count()).to.equal(1);   // ❌ count()는 1n(BigInt)을 반환
```

`ping.count()`는 `uint256`이므로 ethers v6에서 **BigInt `1n`**으로 돌아옵니다.
`1n`과 `1`은 타입이 달라 `equal` 단언이 실패합니다.

**고친 코드**

```ts
const ping = await ethers.deployContract('Ping');
await ping.ping();

expect(await ping.count()).to.equal(1n);   // ✅ BigInt 리터럴
```

> `Number(await ping.count()) === 1` 로 변환해서 비교해도 통과하지만,
> 큰 값에서 정밀도가 깨질 수 있어 **BigInt끼리 비교하는 쪽이 정석**입니다.

### D-2. 클론 직후 테스트 실패

**정답**

**(1) 빠뜨린 것 / 실행할 명령**

컴파일을 안 했습니다. `typechain-types/`는 **컴파일할 때 생성**되는 폴더인데,
갓 클론한 상태에는 없습니다(git에 커밋되지 않으므로 — A-5).

```powershell
pnpm --filter contracts compile     # 먼저 이걸 실행
pnpm --filter contracts test
```

**(2) `pnpm typecheck`에서는 왜 안 생기는가**

`contracts`의 `typecheck` 스크립트가 **컴파일을 먼저 강제**하도록 만들어 뒀기 때문입니다.

```json
"typecheck": "hardhat compile && tsc --noEmit"
```

즉 `typecheck`는 스스로 전제 조건을 갖추지만, `test`는 그렇지 않아 이 차이가 생깁니다.

> 참고: 실무에서는 `hardhat test`가 내부적으로 컴파일을 먼저 돌리기 때문에 이 오류를
> 만날 일이 드뭅니다. 하지만 **`typechain-types/`가 생성물이고 커밋되지 않는다**는
> 구조를 이해했는지가 이 문제의 핵심입니다.

### D-3. 다음 티켓에서 배포하기

**정답**

**(1) 배포 스크립트를 둘 폴더 — `contracts/scripts/`**

근거: `contracts/tsconfig.json`의 `include`에 **이미 `scripts`가 들어 있습니다.**

```json
"include": ["hardhat.config.ts", "test", "scripts", "typechain-types"]
```

아직 없는 폴더지만 다음 티켓에서 배포 스크립트가 들어올 자리로 미리 잡아 둔 것입니다.
여기에 두면 타입체크 대상에 자동으로 포함됩니다.

**(2) `--network localhost`**

```powershell
pnpm --filter contracts exec hardhat run scripts/deploy.ts --network localhost
```

`hardhat`이 아닌 이유: `--network hardhat`은 **그 명령 안에서만 살았다 사라지는
새 인메모리 체인**에 배포합니다. 명령이 끝나는 순간 배포한 컨트랙트도 같이 사라져서,
`pnpm chain:node`로 띄워 둔 노드에는 아무것도 남지 않습니다. (B-2)

**(3) `Ping.sol` / `Ping.ts` 처리 — 삭제해도 됩니다**

툴체인이 도는지 확인하는 **스모크 테스트**일 뿐 비즈니스 로직이 아닙니다.
`contracts/README.md`와 결과 문서에도 그렇게 적어 뒀습니다.
실제 컨트랙트와 테스트가 들어오면 그 역할이 대체되므로 **둘을 함께** 지우면 됩니다.

---

## 보너스 (배점 외)

### E-1. 개인키가 터미널에 찍히는 게 정상인 이유

**정답: 로컬 개발용으로 전 세계가 공유하는 고정된 공개 키이기 때문입니다.**

Hardhat·Anvil 등은 항상 같은 니모닉에서 같은 계정 20개를 만듭니다.
`0xf39Fd6e5...2266`(Account #0)은 이 바닥에서 누구나 아는 주소입니다.
내 PC 메모리 안에만 존재하는 가짜 체인의 계정이라 **실제 가치가 없습니다.**

**절대 하면 안 되는 일:**

- 이 개인키를 **실제 네트워크(메인넷·테스트넷)에서 쓰기**
  → 전 세계가 키를 알고 있으므로, 보낸 돈은 즉시 털립니다.
  실제 봇이 이 주소들을 24시간 감시하며 입금 즉시 쓸어갑니다.
- 이 키를 배포 스크립트나 `.env`에 **실제 배포용으로 하드코딩**하기

### E-2. 왜 `develop`이 아니라 `master`에서 분기했는가

**정답: 컨벤션 문서에는 `develop`이 정의돼 있지만, 저장소에 실제로 그 브랜치가 없기
때문입니다.**

```
$ git branch -a
* master
  remotes/origin/master
  remotes/origin/chore/S15P21A503-19-frontend-setup
  remotes/origin/chore/S15P21A503-21-repo-skeleton
```

기존 작업(`-19`, `-21`, `-24`, `-26`~`-29`)도 전부 `master`로 직접 병합돼 있습니다.
즉 **문서상의 전략과 저장소의 실제 상태가 아직 어긋나 있습니다.**

없는 브랜치에서 분기할 수는 없고, `develop`을 새로 만드는 것은 팀 전체의 워크플로를
바꾸는 일이라 **이 티켓(컨트랙트 세팅)의 범위를 넘습니다.** 그래서 기존 작업들과 같은
방식으로 `master`에서 분기했습니다.

**팀에 확인할 것: 이 MR을 `master`로 보낼지, `develop`을 신설하고 그쪽으로 보낼지.**

> 브랜치 **이름**(`chore/S15P21A503-30-hardhat-setup`)과 커밋 메시지 형식은
> 컨벤션을 그대로 따랐습니다. 어긋나는 건 "어디에 병합하는가" 한 가지뿐입니다.

### E-3. PR 전 lint·typecheck 규칙

**(1) "작업 중에는 반복 실행하지 않는다"가 붙은 이유**

**정답: 느리고, 얻는 게 없기 때문입니다.**

`pnpm lint`·`pnpm typecheck`는 **워크스페이스 전체**를 훑습니다. 코드 몇 줄 고칠 때마다
돌리면 대기 시간만 쌓입니다. 작업 중 타입 오류는 **IDE가 실시간으로 이미 잡아 주므로**
전체 실행으로 다시 확인할 실익이 없습니다.

전체 실행이 진짜 필요한 시점은 **"내 변경 전체가 합쳐졌을 때도 깨지지 않는가"를
증명해야 하는 순간**, 즉 PR 직전 한 번입니다.

**(2) `contracts` 코드가 검사되지 않은 이유**

**정답: 루트 `lint` 스크립트가 `be`만 대상으로 하기 때문입니다.**

```json
"lint": "pnpm --filter be lint"
```

`typecheck`가 `pnpm -r typecheck`(전체 재귀)인 것과 대조적입니다.
`-r`이 아니라 `--filter be`로 고정돼 있어서, `contracts`에 lint 설정을 넣더라도
루트 `pnpm lint`는 여전히 부르지 않습니다.

이 티켓 범위가 아니라 **손대지 않았고**, 결과 문서에 후속 과제로 남겼습니다.
고친다면 `contracts`에 `lint` 스크립트를 추가하고 루트를 `pnpm -r lint`로 바꾸는
방향이 되는데, `fe`(oxlint)·`be`(eslint) 설정이 서로 달라 별도 논의가 필요합니다.

### (참고) 그 밖에 팀에 공유한 사항

`pnpm-workspace.yaml`의 기존 `allowBuilds:` 항목은 현재 pnpm 버전(10.34.5)에서
build script 경고를 없애지 못합니다. 이미 등록된 `prisma`·`unrs-resolver`도
경고에 계속 나옵니다.

작업 중 `keccak`·`secp256k1`을 여기에 추가해 봤지만 효과가 없어 **되돌렸습니다.**
동작하지 않는 설정을 남기는 것보다 없는 편이 낫다고 판단했고, 대신 결과 문서에
사실만 기록했습니다. 두 패키지는 prebuild 바이너리가 동봉돼 있어 **기능상 문제는 없습니다**
(테스트 3개 통과가 그 증거).

---

## 채점 후

- **C 섹션에서 많이 틀렸다면** — 구조는 알지만 "왜 그렇게 했는지"가 비어 있습니다.
  이 부분이 다음 티켓에서 판단을 내릴 때 필요한 근육입니다. 결과 문서 §2·§4를 정독하세요.
- **D-3을 맞혔다면** — 다음 컨트랙트 티켓을 바로 시작해도 됩니다.
- **A 섹션에서 틀렸다면** — 결과 문서 §0~§1(구조)부터 다시 보세요.
