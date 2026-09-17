/**
 * 이용약관 본문 (S15P21A503-726).
 *
 * 🔴 **이 글을 고치면 `@app/shared` 의 `CONSENT_VERSIONS.TERMS_OF_SERVICE` 를 같은 MR 에서
 * 함께 올려야 한다.** 이유는 `PrivacyConsentText` 머리말에 적었다 — 기록이 조용히 거짓이
 * 된다.
 */

const SECTION = 'space-y-2'
const HEADING = 'text-body font-medium'
const BODY = 'text-body-sm break-words text-n-500'
const LIST = `${BODY} list-decimal space-y-1 pl-5`

export default function TermsOfServiceText() {
  return (
    <div className="space-y-5">
      <section className={SECTION}>
        <h4 className={HEADING}>제1조 (목적)</h4>
        <p className={BODY}>
          이 약관은 PlayBall(이하 &quot;서비스&quot;)의 이용 조건과 절차, 이용자와 서비스
          운영자의 권리·의무를 정하는 것을 목적으로 합니다.
        </p>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제2조 (용어)</h4>
        <ol className={LIST}>
          <li>
            <strong>포인트</strong>: 예측 참여에 사용하는 서비스 내 재화입니다. 무상으로
            지급되며 현금으로 환급되지 않습니다.
          </li>
          <li>
            <strong>마일리지</strong>: 참여 실적에 따라 적립되는 재화로, 응모 이벤트 참여에
            사용합니다.
          </li>
          <li>
            <strong>지갑</strong>: 이용자가 소유한 블록체인 지갑입니다. 계정 하나에 지갑 하나가
            연결됩니다.
          </li>
          <li>
            <strong>이벤트</strong>: 경기 결과를 예측해 참여하는 단위입니다.
          </li>
        </ol>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제3조 (약관의 효력과 변경)</h4>
        <ol className={LIST}>
          <li>이 약관은 서비스 화면에 게시함으로써 효력이 발생합니다.</li>
          <li>약관을 변경할 경우 변경 내용과 적용일을 사전에 공지합니다.</li>
          <li>변경된 약관에 동의하지 않는 이용자는 이용을 중단하고 탈퇴할 수 있습니다.</li>
        </ol>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제4조 (회원가입과 계정)</h4>
        <ol className={LIST}>
          <li>
            가입 절차를 마치고 이 약관과 개인정보 수집·이용에 동의한 사람이 회원이 됩니다.
          </li>
          <li>
            <strong>하나의 지갑 주소는 하나의 계정에만 연결됩니다.</strong>
          </li>
          <li>
            계정과 지갑의 관리 책임은 이용자에게 있습니다. 비밀번호와 지갑 개인키를 타인에게
            알려주거나 대여·양도할 수 없습니다.
          </li>
        </ol>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제5조 (서비스의 내용)</h4>
        <ol className={LIST}>
          <li>경기 결과 예측 이벤트 참여와 정산</li>
          <li>포인트 충전·인출</li>
          <li>마일리지 적립과 응모 이벤트</li>
          <li>경기 관련 정보 제공</li>
        </ol>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제6조 (포인트와 마일리지)</h4>
        <ol className={LIST}>
          <li>
            <strong>포인트는 무상으로 지급되는 테스트 재화입니다.</strong> 실제 금전적 가치를
            갖지 않고 현금으로 환급되지 않습니다.
          </li>
          <li>
            예측이 적중하면 정산 결과에 따라 포인트를 받을 수 있습니다. 정산 방식과 수수료는
            서비스 화면에 표시됩니다.
          </li>
          <li>포인트와 마일리지는 타인에게 양도할 수 없습니다.</li>
          <li>서비스 종료 시 남은 포인트와 마일리지는 소멸하며 보상하지 않습니다.</li>
        </ol>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제7조 (이용자의 의무)</h4>
        <p className={BODY}>이용자는 다음 행위를 해서는 안 됩니다.</p>
        <ol className={LIST}>
          <li>타인의 계정·지갑을 무단으로 사용하는 행위</li>
          <li>자동화 수단으로 서비스에 접근하거나 부당한 이익을 얻는 행위</li>
          <li>서비스의 정상적인 운영을 방해하는 행위</li>
          <li>법령이나 공서양속에 어긋나는 행위</li>
        </ol>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제8조 (운영자의 의무와 면책)</h4>
        <ol className={LIST}>
          <li>서비스는 안정적으로 운영하기 위해 노력합니다.</li>
          <li>
            <strong>
              이 서비스는 교육 목적으로 만든 프로젝트이며 무중단 운영을 보장하지 않습니다.
            </strong>{' '}
            점검·장애·기능 변경으로 서비스가 중단될 수 있습니다.
          </li>
          <li>
            <strong>블록체인 네트워크의 지연이나 장애로 처리가 늦어질 수 있습니다.</strong> 그로
            인한 손해에 대해 운영자는 책임을 지지 않습니다.
          </li>
          <li>이용자의 계정·지갑 관리 소홀로 발생한 손해에 대해 책임을 지지 않습니다.</li>
        </ol>
      </section>

      <section className={SECTION}>
        {/*
          🔴 AI 는 사실 정보만 제공한다 (CLAUDE.md §7). 약관에서도 같은 말을 해야
          화면의 안내와 어긋나지 않는다.
        */}
        <h4 className={HEADING}>제9조 (정보 제공의 성격)</h4>
        <ol className={LIST}>
          <li>서비스가 제공하는 경기 정보는 사실 정보를 전달하기 위한 것입니다.</li>
          <li>
            <strong>승패 예측이나 참여 권유가 아닙니다.</strong> 예측 참여의 판단과 결과는
            전적으로 이용자에게 있습니다.
          </li>
        </ol>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제10조 (이용 제한과 해지)</h4>
        <ol className={LIST}>
          <li>제7조를 위반한 이용자에 대해 이용을 제한하거나 계정을 해지할 수 있습니다.</li>
          <li>이용자는 언제든지 탈퇴할 수 있습니다.</li>
          <li>
            탈퇴 시 개인정보는 개인정보 수집·이용 동의서에 따라 처리합니다.{' '}
            <strong>블록체인에 기록된 내용은 삭제할 수 없습니다.</strong>
          </li>
        </ol>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제11조 (개인정보 보호)</h4>
        <p className={BODY}>
          개인정보의 수집·이용에 관한 사항은 별도의 개인정보 수집·이용 동의서를 따릅니다.
        </p>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>제12조 (분쟁 해결)</h4>
        <p className={BODY}>
          이 약관에 명시되지 않은 사항은 관계 법령과 상관례를 따릅니다.
        </p>
      </section>

      <p className={BODY}>본 서비스는 SSAFY 교육 과정에서 만든 프로젝트입니다.</p>
    </div>
  )
}
