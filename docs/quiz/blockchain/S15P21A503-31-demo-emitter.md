# [S15P21A503-31] 이해도 확인 퀴즈

> 대상: `DemoEmitter` 컨트랙트 · 배포 스크립트 · `deployments/31337.json` 작업물
> 정답과 해설은 [answer/blockchain/S15P21A503-31-demo-emitter.md](../../answer/blockchain/S15P21A503-31-demo-emitter.md) 에 있습니다.
> **먼저 풀어 보고** 답을 보세요. 막히면 [result/blockchain/S15P21A503-31-demo-emitter.md](../../result/blockchain/S15P21A503-31-demo-emitter.md) 를 참고해도 됩니다.

- 총 22문항 / 4단계
- 배점: A 1점 × 6 + B 2점 × 6 + C 3점 × 6 + D 4점 × 4 = **52점**

| 점수 | 판정 |
|---|---|
| 46~52 | 설계 의도까지 완전히 이해함. 인덱서 티켓 바로 가능 |
| 35~45 | 실무에 문제 없음. 틀린 부분만 해설 확인 |
| 24~34 | 구조는 알지만 "왜"가 약함. §C 해설 정독 권장 |
| ~23 | 결과 문서를 §0부터 다시 |

---

## A. 구조 파악 (각 1점)

**A-1.** 이번 작업으로 새로 만들어진 솔리디티 컨트랙트 파일의 **전체 경로**를 쓰세요.

**A-2.** 로컬 노드를 띄우고 이 컨트랙트를 배포하려면 저장소 루트에서 어떤 명령 **두 개**를
각각 어느 터미널에서 실행해야 하나요?

**A-3.** 배포가 끝나면 어떤 파일이 생기나요? 그 파일은 git에 **커밋되나요, 무시되나요?**

**A-4.** 이 컨트랙트가 선언한 이벤트는 몇 개이고, 이름은 무엇인가요?
이벤트를 발생시키는 **함수**는 몇 개인가요?

**A-5.** 아래 중 **git에 커밋되는** 것을 모두 고르세요.

```
① contracts/contracts/DemoEmitter.sol
② contracts/artifacts/contracts/DemoEmitter.sol/DemoEmitter.json
③ contracts/deployments/31337.json
④ contracts/scripts/deploy-demo.ts
⑤ contracts/typechain-types/DemoEmitter.ts
⑥ contracts/test/DemoEmitter.ts
```

**A-6.** `deployments/31337.json`의 `contracts.DemoEmitter` 안에 들어 있는 키 4개를 쓰세요.

---

## B. 동작 이해 (각 2점)

**B-1.** 아래 이벤트 선언에서 `indexed`가 하는 일을 한 문장으로 설명하세요.

```solidity
event DemoCommitted(bytes32 indexed itemId, uint256 amount);
```

**B-2.** 위 이벤트가 발생했을 때, `itemId`와 `amount`는 각각 로그의 **어디에** 들어가나요?
둘 중 **값으로 필터링할 수 있는 것**은 어느 쪽인가요?

**B-3.** `commit()` 함수는 상태 변수를 하나도 건드리지 않습니다.
그런데도 `view`를 붙이지 **않은** 이유는 무엇인가요?

**B-4.** `commitMany([itemA, itemB], [1, 2])`를 호출하면 로그가 몇 개 생기고,
그것들은 **몇 개의 블록**에 나뉘어 들어가나요?

**B-5.** `commitMany`에 배열 길이가 다른 값을 넣으면 어떻게 되나요? 정확한 에러 메시지도 쓰세요.

**B-6.** 배포 스크립트가 `deployments/31337.json`에 기록하는 `deploymentBlock`은
백엔드 인덱서가 무엇에 쓰나요?

---

## C. 설계 의도 (각 3점)

**C-1.** ABI는 이미 `contracts/artifacts/` 안에 생성됩니다.
그런데 배포 스크립트가 굳이 ABI를 **또 복사해서** `deployments/31337.json`에 넣습니다. 왜 그럴까요?

**C-2.** 티켓 문구는 `deployments/31337.json`이라는 **고정 파일명**을 지정했습니다.
그런데 실제 스크립트는 접속한 체인의 chainId를 읽어 파일명을 정합니다.
티켓과 다르게 만든 이유는 무엇이고, 로컬에서 돌렸을 때 결과가 티켓 요구와 어긋나지 않는 이유는 무엇인가요?

**C-3.** 티켓은 "이벤트 하나만"이라고 했는데 함수는 `commit`과 `commitMany` 둘입니다.
이게 티켓 위반이 아니라고 판단한 근거는 무엇이고, `commitMany`를 굳이 넣은 실용적 이유는 무엇인가요?

**C-4.** `itemId`의 타입이 `string`이 아니라 `bytes32`인 이유를 두 가지 대세요.
(힌트: 하나는 비용, 하나는 `indexed`와 관련)

**C-5.** 배포 스크립트에서 아래처럼 `Number()`로 감싼 이유는 무엇인가요?
감싸지 않으면 어느 줄에서 무슨 일이 일어나나요?

```ts
const { chainId } = await ethers.provider.getNetwork();
const chainIdNumber = Number(chainId);
```

**C-6.** 티켓 30 문서에는 "실제 컨트랙트 작업이 시작되면 `Ping.sol`을 삭제해도 된다"고 적혀 있습니다.
이번이 바로 그 시점인데도 삭제하지 않았습니다. 왜인가요?

---

## D. 응용 · 함정 (각 4점)

**D-1.** 후배가 배포 스크립트의 `--network localhost`를 실수로 빼고 실행했습니다.

```json
"deploy:demo": "hardhat run scripts/deploy-demo.ts",
```

명령은 에러 없이 끝나고 `deployments/31337.json`도 정상적으로 생겼습니다.
그런데 백엔드가 그 주소로 붙으면 아무 로그도 안 나옵니다. **무슨 일이 벌어진 건가요?**

**D-2.** 동료가 인덱서를 만들면서 로그를 DB에 넣을 때 `txHash`를 기본 키로 썼습니다.
`commit()`으로 테스트할 때는 완벽히 동작했는데, 나중에 실제 컨트랙트에서 데이터가 유실됐습니다.
**어떤 상황에서 깨졌고**, 이 티켓의 어떤 함수로 그 버그를 미리 재현할 수 있었나요?
올바른 키는 무엇이어야 하나요?

**D-3.** 누군가 이벤트를 아래처럼 고쳤습니다. 컴파일도 되고 배포도 성공합니다.

```solidity
event DemoCommitted(bytes32 itemId, uint256 amount);   // indexed 를 뺐다
```

(1) `test/DemoEmitter.ts`의 테스트 6개 중 **어떤 것들이** 실패하나요?
(2) 만약 그 테스트들이 없었다면, 이 변경은 백엔드에서 **언제 어떤 모습으로** 문제를 일으켰을까요?

**D-4.** 팀원이 어제 배포하고 `31337.json`을 커밋했습니다. 오늘 아침 당신이 `git pull` 받고
백엔드를 `CHAIN_ADAPTER=rpc`로 띄웠는데, 주소는 파일과 정확히 일치하는데도
`eth_getLogs`가 계속 빈 배열을 돌려줍니다. 노드는 정상적으로 8545에 떠 있습니다.

(1) 원인은 무엇인가요?
(2) 해결하려면 무엇을 해야 하나요?
(3) 주소가 파일과 똑같았던 이유는 무엇인가요? (이게 이 상황이 헷갈리는 진짜 이유입니다)
