import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Interface, type InterfaceAbi } from 'ethers';
import { WATCHED_EVENTS } from './rpc-chain.adapter';

// 어댑터는 전체 ABI 를 들고 오지 않고 필요한 이벤트만 문자열로 선언한다.
// 그 대가로 "컨트랙트가 바뀌었는데 백엔드는 모르는" 상태가 가능해진다.
// 배포 산출물과 topic0 을 대조해 그 틈을 막는다.
describe('RpcChainAdapter 이벤트 시그니처', () => {
  const deploymentPath = join(
    __dirname,
    '../../../../../contracts/deployments/31337.json',
  );

  interface Deployment {
    contracts: Record<string, { abi: InterfaceAbi }>;
  }

  it('선언한 이벤트가 배포된 ABI 와 topic0 까지 일치한다', () => {
    const deployment = JSON.parse(
      readFileSync(deploymentPath, 'utf8'),
    ) as Deployment;

    const deployed = new Interface(deployment.contracts.DemoEmitter.abi);
    const declared = new Interface(WATCHED_EVENTS);

    const declaredEvent = declared.getEvent('DemoCommitted');
    const deployedEvent = deployed.getEvent('DemoCommitted');

    expect(declaredEvent).not.toBeNull();
    expect(deployedEvent).not.toBeNull();
    // topicHash 는 keccak256(시그니처) 다. 인자 타입이 하나만 달라도 값이 바뀐다.
    expect(declaredEvent?.topicHash).toBe(deployedEvent?.topicHash);
  });

  it('indexed 여부까지 같다 — 다르면 디코딩이 조용히 틀어진다', () => {
    const deployment = JSON.parse(
      readFileSync(deploymentPath, 'utf8'),
    ) as Deployment;

    const deployed = new Interface(deployment.contracts.DemoEmitter.abi);
    const declared = new Interface(WATCHED_EVENTS);

    const shape = (i: Interface) =>
      i
        .getEvent('DemoCommitted')
        // 사람이 읽는 ABI 는 비-indexed 를 null 로, JSON ABI 는 false 로 적는다.
        // 같은 뜻이므로 boolean 으로 눌러서 비교한다.
        ?.inputs.map(
          (x) => `${x.name}:${x.type}:${String(Boolean(x.indexed))}`,
        );

    expect(shape(declared)).toEqual(shape(deployed));
  });
});
