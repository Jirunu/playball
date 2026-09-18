import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { expect } from 'chai';

/**
 * 배포 산출물(`deployments/*.json`)의 ABI 가 커밋된 `abi/*.json` 과 같은지 본다.
 * (S15P21A503-564, 감사 `ART-01`)
 *
 * **왜 필요한가.** `abi/*.json` 은 *"컴파일 산출물과 같다"* 테스트가 지킨다
 * (`test/PointToken.ts` · `test/PredictionMarket.ts`). 그런데 `deployments/*.json` 안에도
 * ABI 사본이 **또** 들어 있고, 그쪽은 **아무도 대조하지 않았다.** 그 결과
 * `deployments/31337.json` 의 `PredictionMarket` ABI 가 12일간 스텁 시대에 멈춰 있었다 —
 * 지워진 `error NotImplemented()` 가 남아 있고 `previewOdds` 등 4개가 없었다.
 *
 * 산출물은 **사람이 읽는 배포 기록**이다. 낡은 사본을 보고 주소나 함수 표면을 옮겨 적으면
 * 없는 함수를 부르게 되는데, 깨진 티가 안 난다.
 *
 * 이 테스트가 붙으면 세 값이 한 줄로 묶인다.
 *
 *   컴파일 산출물  ==  abi/*.json  ==  deployments/*.json 의 abi
 *   └─ 기존 두 테스트가 지킴 ─┘   └──── 이 파일이 지킴 ────┘
 *
 * 체인을 띄우지 않는다 — 파일 대 파일 비교다.
 */
describe('deployments 산출물', () => {
  const DEPLOYMENTS_DIR = join(__dirname, '..', 'deployments');
  const ABI_DIR = join(__dirname, '..', 'abi');

  interface DeploymentFile {
    contracts: Record<string, { abi: unknown }>;
  }

  /**
   * **의도적으로 뒤처진 산출물.**
   *
   * `.sol` 을 고치면 소스가 배포분보다 앞서는 구간이 생긴다. 재배포는 이 프로젝트에서
   * 잔액이 0 으로 돌아가는 큰 사건이라(감사 `PT-04`) 아무 때나 할 수 없고, 그동안
   * 이 대조는 실패한다. 그 실패는 **사실의 정확한 신호**지 버그가 아니다.
   *
   * 그렇다고 검사를 끄면 `ART-01` 이 그대로 돌아온다. 그래서 **끄는 대신 적게 한다** —
   * 어느 네트워크가 왜 얼마나 뒤처졌는지 여기 적어야 통과한다. 적히지 않은 드리프트는
   * 여전히 실패한다.
   *
   * 🔴 **선언은 스스로 만료된다.** 선언해 둔 네트워크가 실제로는 최신이면(= 재배포가
   * 끝났으면) 그때는 **이 표를 지우라고 실패한다.** 영구 묵음이 되지 않게 하는 장치다.
   */
  const ACCEPTED_DRIFT: Record<string, string> = {
    '80002.json':
      'S15P21A503-557 이 sweepRake·무승부 정산을, S15P21A503-707 이 previewOddsMany 를, ' +
      'S15P21A503-713 이 OZ 이관(eip712Domain·에러 셀렉터)을 소스에 넣었다. ' +
      '셋 다 같은 재배포를 기다린다 — ' +
      'Amoy 재배포는 S15P21A503-606 의 방침 결정을 기다린다. ' +
      '결정되어 재배포하면 이 줄을 지운다.',
  };

  const files = readdirSync(DEPLOYMENTS_DIR).filter((name) =>
    name.endsWith('.json'),
  );

  // 산출물이 한 개도 없으면 아래 테스트가 하나도 안 돌면서 초록으로 보인다.
  // "검사할 게 없었다" 와 "검사해서 통과했다" 는 다르다.
  it('대조할 산출물 파일이 존재한다', () => {
    expect(files).to.not.be.empty;
  });

  // 선언된 이름이 실제 산출물과 맞는지 본다. 파일명을 잘못 적으면 선언은 아무것도
  // 면제하지 못하면서 그 사실이 드러나지 않는다.
  it('의도된 드리프트 선언이 실재하는 산출물을 가리킨다', () => {
    expect(Object.keys(ACCEPTED_DRIFT)).to.satisfy((declared: string[]) =>
      declared.every((name) => files.includes(name)),
    );
  });

  for (const fileName of files) {
    describe(fileName, () => {
      const file = JSON.parse(
        readFileSync(join(DEPLOYMENTS_DIR, fileName), 'utf8'),
      ) as DeploymentFile;

      const entries = Object.entries(file.contracts ?? {});

      const isCurrent = (name: string, abi: unknown): boolean => {
        const committed = JSON.parse(
          readFileSync(join(ABI_DIR, `${name}.json`), 'utf8'),
        ) as unknown;

        return isDeepStrictEqual(abi, committed);
      };

      const accepted = ACCEPTED_DRIFT[fileName];

      if (accepted) {
        it(`뒤처진 것이 의도된 상태다 — ${accepted}`, () => {
          const stale = entries.filter(([name, entry]) => !isCurrent(name, entry.abi));

          // 전부 최신이면 재배포가 끝났다는 뜻이다. 선언을 지워야 다시 대조가 켜진다.
          expect(stale.map(([name]) => name)).to.not.be.empty;
        });

        return;
      }

      for (const [name, entry] of entries) {
        it(`${name} 의 ABI 가 abi/${name}.json 과 같다`, () => {
          const committed = JSON.parse(
            readFileSync(join(ABI_DIR, `${name}.json`), 'utf8'),
          ) as unknown;

          expect(entry.abi).to.deep.equal(
            committed,
            `deployments/${fileName} 의 ${name} ABI 가 낡았다. ` +
              '그 네트워크에 재배포해 산출물을 갱신하라 ' +
              '(로컬이면 `pnpm chain:node` 후 `pnpm chain:deploy:local`). ' +
              '재배포를 미루기로 했다면 ACCEPTED_DRIFT 에 이유와 함께 적는다.',
          );
        });
      }
    });
  }
});
