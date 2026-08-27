# [S15P21A503-30] 이해도 확인 퀴즈

> 대상: `contracts/` 세팅 작업물
> 정답과 해설은 [answer/blockchain/S15P21A503-30-hardhat-setup.md](../../answer/blockchain/S15P21A503-30-hardhat-setup.md) 에 있습니다.
> **먼저 풀어 보고** 답을 보세요. 막히면 [result/blockchain/S15P21A503-30-hardhat-setup.md](../../result/blockchain/S15P21A503-30-hardhat-setup.md) 를 참고해도 됩니다.

- 총 20문항 / 4단계
- 배점: A 1점 × 6 + B 2점 × 6 + C 3점 × 5 + D 4점 × 3 = **45점**

| 점수 | 판정 |
|---|---|
| 40~45 | 세팅 의도까지 완전히 이해함. 다음 티켓 바로 가능 |
| 30~39 | 실무에 문제 없음. 틀린 부분만 해설 확인 |
| 20~29 | 구조는 알지만 "왜"가 약함. §C 해설 정독 권장 |
| ~19 | 결과 문서를 §0부터 다시 |

---

## A. 구조 파악 (각 1점)

**A-1.** 이번 작업으로 저장소 최상위에 추가된 워크스페이스 패키지 이름은?

**A-2.** 저장소 루트에서 로컬 블록체인 노드를 띄우는 명령 한 줄을 쓰세요.

**A-3.** 그 노드가 뜨는 **호스트:포트**와 **chainId**는?

**A-4.** `contracts/` 안에 `contracts/`가 또 있습니다. 바깥과 안쪽은 각각 무엇인가요?

**A-5.** 아래 중 **git에 커밋되지 않는** 것을 모두 고르세요.

```
① contracts/hardhat.config.ts
② contracts/artifacts/
③ contracts/contracts/Ping.sol
④ contracts/typechain-types/
⑤ contracts/test/Ping.ts
⑥ contracts/cache/
```

**A-6.** 이번 작업에서 루트 `.gitignore`는 **수정하지 않았습니다.** 왜 그래도 됐나요?

---

## B. 설정 파일 읽기 (각 2점)

**B-1.** `hardhat.config.ts`의 이 줄은 왜 변수에 대입하지 않나요?

```ts
import '@nomicfoundation/hardhat-toolbox';
```

**B-2.** `networks`에 `hardhat`과 `localhost` 두 개가 있습니다. 무엇이 다른가요?
"언제 쓰이는지"와 "수명"을 기준으로 설명하세요.

**B-3.** `paths` 블록의 네 값은 **전부 Hardhat 기본값과 동일**합니다. 그런데도 적은 이유는?

**B-4.** `typechain` 설정이 하는 일은 무엇이고, 우리 프로젝트의 어떤 도구와 역할이 같나요?

**B-5.** `contracts/package.json`의 `typecheck` 스크립트입니다. `hardhat compile &&`가
**앞에 붙어 있는** 이유는?

```json
"typecheck": "hardhat compile && tsc --noEmit"
```

**B-6.** `chain:node` 스크립트에 `--hostname 127.0.0.1`이 명시돼 있습니다.
이것을 `0.0.0.0`으로 바꾸면 무엇이 달라지고, 왜 개발용으로는 위험한가요?

```json
"chain:node": "hardhat node --hostname 127.0.0.1 --port 8545"
```

---

## C. 의도와 근거 (각 3점)

**C-1.** 티켓은 `networks.hardhat.chainId = 31337`을 **"기본값에 기대지 말고 명시하라"**
고 요구했습니다. Hardhat의 기본값도 마침 31337인데, 왜 굳이 적어야 하나요?
**적지 않았을 때 실제로 생길 수 있는 사고**를 들어 설명하세요.

**C-2.** `contracts/package.json`의 `devDependencies`에 `hardhat-toolbox` 말고도
`ethers`, `chai`, `typechain` 등 18개가 더 적혀 있습니다.
toolbox 하나만 적으면 안 되는 이유는?

**C-3.** 작업 시점 `hardhat`의 최신 버전은 **3.14.0**인데 **2.29.1**을 선택했습니다.
근거를 **2가지 이상** 드세요. (그중 하나는 저장소 안에 이미 있던 증거여야 합니다)

**C-4.** 루트 `tsconfig.json`은 `be`·`fe`를 `references`로 묶고 있습니다.
`contracts`는 **일부러 넣지 않았습니다.** 왜인가요?
넣었다면 팀원이 저장소를 갓 클론했을 때 무슨 일이 생기나요?

**C-5.** `test/Ping.ts`의 첫 테스트는 chainId를 **두 번** 확인합니다.
한 번만 확인하면 놓치는 경우는 무엇인가요?

```ts
expect(network.config.chainId).to.equal(31337);

const { chainId } = await ethers.provider.getNetwork();
expect(chainId).to.equal(31337n);
```

---

## D. 응용 (각 4점)

**D-1.** 아래 코드는 테스트에서 **실패**합니다. 이유와 고친 코드를 쓰세요.

```ts
const ping = await ethers.deployContract('Ping');
await ping.ping();

expect(await ping.count()).to.equal(1);
```

**D-2.** 팀원이 저장소를 갓 클론한 뒤 이렇게 했더니 실패했습니다.

```powershell
pnpm i
pnpm --filter contracts test
# → error TS2307: Cannot find module '../typechain-types'
```

무엇을 빠뜨렸고, 어떤 명령을 먼저 실행해야 하나요?
그리고 이 상황이 `pnpm typecheck`에서는 **왜 안 생기는지**도 설명하세요.

**D-3.** 다음 티켓에서 실제 컨트랙트를 만들어 **`pnpm chain:node`로 띄워 둔 노드에**
배포하려 합니다.

1. 배포 스크립트는 어느 폴더에 두는 게 이 세팅의 의도에 맞나요? (근거도)
2. 실행 명령에 `--network`로 무엇을 지정해야 하나요? `hardhat`이 아닌 이유는?
3. `contracts/Ping.sol`과 `test/Ping.ts`는 어떻게 처리해야 하나요?

---

## 보너스 (배점 외)

**E-1.** `pnpm chain:node`를 실행하면 개인키 20개가 터미널에 그대로 찍힙니다.
이게 왜 정상이며, 그럼에도 **절대 하면 안 되는 일**은 무엇인가요?

**E-2.** `docs/git_convention.md`은 `main` ← `develop` ← `feature/*` 구조를 정의하고
"일반 작업은 `develop`으로 병합한다"고 규정합니다.
그런데 이 티켓 작업은 **`master`에서 분기**했습니다. 왜 그랬고, 무엇을 팀에 확인해야 하나요?

**E-3.** `docs/git_convention.md`의 PR 규칙에는 이런 항목이 있습니다.

> 최종 PR 작성 직전에 `pnpm lint`와 `pnpm typecheck`를 각각 한 번 실행한다.
> **작업 중에는 반복 실행하지 않는다.**

"작업 중에는 반복 실행하지 않는다"는 단서가 왜 붙어 있을까요?
또, 이번 작업에서 루트 `pnpm lint`를 돌렸을 때 **`contracts` 코드는 검사되지 않았습니다.**
그 이유는 무엇인가요?
