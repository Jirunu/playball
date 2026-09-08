// kbo-cli엔 없던 신규 추가. 네이버 스포츠 CDN의 선수 사진 URL 패턴 — 팀 엠블럼
// (schedule 응답의 homeTeamEmblemUrl 등)과 같은 sports-phinf.pstatic.net 호스트를
// pcode로 접근한다(실측으로 확인함). 모든 선수가 사진을 갖고 있진 않아 404가 날 수
// 있으므로, 쓰는 쪽에서 <img onError>로 폴백 처리해야 한다.
export function playerPhotoUrl(pcode: string): string {
  return `https://sports-phinf.pstatic.net/player/kbo/default/${pcode}.png`;
}
