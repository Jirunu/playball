import { ipfsImageUrl } from './ipfs-image-url';

/**
 * CID → 게이트웨이 열람 URL 조립 (S15P21A503-854).
 *
 * 화면이 하던 일을 서버로 가져온 것이라, **화면이 지키던 성질을 그대로 지키는지**가
 * 이 스펙의 관심사다.
 */
describe('ipfsImageUrl', () => {
  const GATEWAY = 'https://gateway.pinata.cloud';
  const CID = 'bafkreiabc123';

  it('게이트웨이와 CID 를 이어 붙인다', () => {
    expect(ipfsImageUrl(GATEWAY, CID)).toBe(
      'https://gateway.pinata.cloud/ipfs/bafkreiabc123',
    );
  });

  it('cid 가 null 이면 null 이다 — 부르는 쪽이 분기하지 않게', () => {
    expect(ipfsImageUrl(GATEWAY, null)).toBeNull();
  });

  /**
   * 🔴 값이 **사람이 손으로 편집하는 env** 에서 온다. 끝의 `/` 하나로 `//ipfs/…` 가 되고,
   * 게이트웨이에 따라 404 가 난다.
   */
  it.each([
    ['끝에 / 하나', 'https://gateway.pinata.cloud/'],
    ['끝에 / 여러 개', 'https://gateway.pinata.cloud///'],
  ])('%s 이어도 슬래시가 겹치지 않는다', (_label, baseUrl) => {
    expect(ipfsImageUrl(baseUrl, CID)).toBe(
      'https://gateway.pinata.cloud/ipfs/bafkreiabc123',
    );
  });

  /**
   * 우리 DB 는 접두사 없는 CID 원문을 담는다. 그래도 벗기는 것은 온체인 `tokenURI()` 가
   * `ipfs://` 를 쓰기 때문에 **어딘가에서 그 형태가 흘러들어와도 화면이 깨지지 않게** 하려는 것이다.
   */
  it('ipfs:// 접두사가 붙어 있어도 벗긴다', () => {
    expect(ipfsImageUrl(GATEWAY, `ipfs://${CID}`)).toBe(
      'https://gateway.pinata.cloud/ipfs/bafkreiabc123',
    );
  });

  it('쿼리스트링을 붙이지 않는다 — CID 가 해시라 캐시가 완벽하다', () => {
    expect(ipfsImageUrl(GATEWAY, CID)).not.toContain('?');
  });
});
