import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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
 * 산출물은 **백엔드가 주소와 ABI 를 가져가는 곳**이다. 낡은 사본을 들고 호출하면
 * 없는 에러를 찾고 있는 함수를 못 찾는다. 그런데 깨진 티가 안 난다.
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

  const files = readdirSync(DEPLOYMENTS_DIR).filter((name) =>
    name.endsWith('.json'),
  );

  // 산출물이 한 개도 없으면 아래 테스트가 하나도 안 돌면서 초록으로 보인다.
  // "검사할 게 없었다" 와 "검사해서 통과했다" 는 다르다.
  it('대조할 산출물 파일이 존재한다', () => {
    expect(files).to.not.be.empty;
  });

  for (const fileName of files) {
    describe(fileName, () => {
      const file = JSON.parse(
        readFileSync(join(DEPLOYMENTS_DIR, fileName), 'utf8'),
      ) as DeploymentFile;

      for (const [name, entry] of Object.entries(file.contracts ?? {})) {
        it(`${name} 의 ABI 가 abi/${name}.json 과 같다`, () => {
          const committed = JSON.parse(
            readFileSync(join(ABI_DIR, `${name}.json`), 'utf8'),
          ) as unknown;

          expect(entry.abi).to.deep.equal(
            committed,
            `deployments/${fileName} 의 ${name} ABI 가 낡았다. ` +
              '그 네트워크에 재배포해 산출물을 갱신하라 ' +
              '(로컬이면 `pnpm chain:node` 후 `pnpm chain:deploy:local`).',
          );
        });
      }
    });
  }
});
