# ADR-0019. 퍼블릭 테스트넷은 Polygon Amoy

- **상태** 승인
- **날짜** 2026-09-21
- **관련** [S15P21A503-366](https://ssafy.atlassian.net/browse/S15P21A503-366)(배포 수행), [S15P21A503-704](https://ssafy.atlassian.net/browse/S15P21A503-704)(dev·prod 분리 배포), [S15P21A503-840](https://ssafy.atlassian.net/browse/S15P21A503-840)(이 ADR 작성), [ADR-0003](./0003-public-testnet.md)(대체 대상)

## 맥락

[ADR-0003](./0003-public-testnet.md) 은 퍼블릭 테스트넷을 **Sepolia** 로 정하면서, 동시에
**이관 트리거를 숫자로 박아 두었다**(`:96-103`) — *"2026-09-20 도달(EOL 10일 전)이면 이관 착수"*.

그 트리거가 실제로 걸렸고, [-366](https://ssafy.atlassian.net/browse/S15P21A503-366) 이
**2026-09-18 에 Polygon Amoy 로 배포를 마쳤다.** 그런데 **ADR 이 갱신되지 않았다.**

그래서 문서가 서로를 반증하는 상태가 됐다.

| | |
|---|---|
| `contracts/README.md:322` | *"공개 테스트넷은 **Polygon Amoy 하나로 확정**"* — 그 근거로 **ADR-0003 을 링크**한다 |
| 링크를 타면 | ADR-0003 이 *"퍼블릭 테스트넷은 **Sepolia**"* 라고 말한다 |

근거로 제시된 문서가 반대 결론을 말한다. 이 ADR은 그 모순을 닫는다.

> ⚠️ **전환 사유는 결정 당시 기록되지 않았다.** -366 본문은 *"Amoy 를 타겟으로 배포하라"*
> 뿐이고 Sepolia 를 버린 이유가 없다. 아래 **근거는 2026-09-21 에 사후 확인·측정한 것**이다.
> 그때의 판단을 그대로 옮긴 기록이 아니라는 점을 분명히 해 둔다.

## 결정

우리는 퍼블릭 테스트넷으로 **Polygon Amoy(chainId `80002`)** 를 쓴다.

ADR-0003 이 정한 나머지는 **그대로 유효하다.** 용도는 통합 검증과 시연으로 한정하고,
일상 개발은 로컬 hardhat(31337)이다. 배포용 지갑은 테스트넷 전용으로 새로 만든다.

## 근거

- **블록 생성이 빠르다 — 이게 주된 이유다** (블록체인 담당자 확인, 2026-09-21).
  Amoy 의 최근 1000블록 평균은 **약 1초**로, Sepolia 의 **약 12초**(ADR-0003 `:169`)와 자릿수가 다르다.
  `CHAIN_CONFIRMATIONS` 기본값이 5(`env.schema.ts:187`)라 **확정까지의 대기가 이렇게 갈린다.**

  | | 블록 타임 | 5 confirmations |
  |---|---|---|
  | Sepolia | 약 12초 | **최소 1분** (ADR-0003 `:116` 이 적어 둔 값) |
  | Amoy | 약 1초 | **약 5초** |

  ADR-0003 `:116` 은 이 1분을 *"시연 리허설 때 감안할 것"* 이라고 남겼다. 시연에서
  베팅 → 확정 → 정산을 보여줘야 하는데, 한 단계마다 1분을 세는 것과 5초를 세는 것은 다른 시연이다.

- **ADR-0003 이 이미 속도를 장점으로 인정했다.** `:83` 이 Base Sepolia 를 *"블록 2초로 빠르고
  파셋도 넉넉하지만"* 이라고 적었다. 거기서 Base Sepolia 를 뺀 이유는 **속도가 아니라
  Ethereum Sepolia 종속**이었다(*"L1 은퇴 리스크를 그대로 상속한다"*). Amoy 는 독립
  PoS 체인이라 그 종속이 없다 — **0003 이 원했지만 못 가진 조합**이다.

- **Sepolia 의 EOL 이 2026-09-30 이다.** ADR-0003 `:91` 이 알고 내린 결정이라고 적었고,
  같은 문서가 EOL 10일 전을 이관 착수 시점으로 정했다. 그 날짜가 지났다.

### 기각한 대안

ADR-0003 `:78-87` 의 검토(Hoodi · Base Sepolia · Arbitrum Sepolia · Holesky · 테스트넷 없이
로컬만 · 자체 노드)는 **여전히 유효하므로 여기에 다시 쓰지 않는다.** 그 표에서 달라진 것은
하나다 — **Sepolia 자신이 이제 기각 대상**이고, 이유는 위 근거 1·3이다.

## 결과

- **`deployments/` 파일명이 ADR-0003 의 가정과 다르다.** 0003 `:106` 은
  `deployments/<chainId>.json` 을 전제했지만, [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가
  **dev·prod 를 같은 Amoy 체인 위에 서로 다른 컨트랙트로 갈라 배포**하면서
  `80002.dev.json` · `80002.prod.json` 두 개가 됐다.

- **그래서 개인키가 넷이다.** `contracts/.env.example` 의
  `AMOY_DEV_PRIVATE_KEY` · `AMOY_DEV_RELAYER_PRIVATE_KEY` ·
  `AMOY_PROD_PRIVATE_KEY` · `AMOY_PROD_RELAYER_PRIVATE_KEY`
  (`contracts/scripts/lib/deploy-env.ts:38-39`).
  🔴 **`PredictionMarket` 은 생성자에서 `admin`·`relayer` 를 고정하고 setter 가 없다.**
  dev 키로 prod 컨트랙트를 부르면 `NotAdmin`·`NotRelayer` 로 되돌아온다. 두 벌을 섞지 않는다.

- **ADR-0003 의 이관 트리거 표는 이 ADR로 소진됐다.** 새 트리거는 정하지 않는다 —
  Amoy 는 EOL 이 공지되지 않았고, 조건 없는 트리거는 지켜지지 않는다.

- **파셋이 Sepolia 것과 다르다.** ADR-0003 `:43-49` 의 파셋 표는 Amoy 에 쓸 수 없다.
  Amoy 용 수령 경로는 [`contracts/README.md`](../../contracts/README.md) 의 Amoy 배포 절을 따른다.

- **ADR-0003 은 `대체됨` 이 됐지만 본문은 남겨 둔다.** Sepolia 를 검토해서 골랐다가
  버린 경위가 이 ADR의 근거를 떠받친다. 이 저장소에서 `대체됨` 이 된 **첫 ADR** 이다.
