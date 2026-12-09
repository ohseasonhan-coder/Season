// 개인정보 안내 창 (앱 첫 화면·데이터 탭에서 함께 사용)
import React from "react";

export function PrivacyModal({ onClose }) {
  return (
    <>
      <div className="qa-overlay" onClick={onClose}/>
      <div className="qa-sheet" onClick={e=>e.stopPropagation()} style={{maxHeight:"85vh"}}>
        <div className="qa-handle"/>
        <div className="qa-header">
          <span className="qa-title">개인정보처리방침</span>
          <button className="qa-close" onClick={onClose}>✕</button>
        </div>
        <div className="qa-body" style={{fontSize:13,lineHeight:1.8,color:"var(--text2)"}}>
          <p><strong style={{color:"var(--text)"}}>1. 수집하는 개인정보</strong><br/>
          이 앱은 이메일 주소(클라우드 동기화 선택 시), 사용자가 직접 입력한 재무 데이터(거래내역·자산·포트폴리오)를 수집합니다.</p>
          <p><strong style={{color:"var(--text)"}}>2. 이용 목적</strong><br/>
          수집된 정보는 개인 재무 현황 계산 및 클라우드 동기화 목적으로만 사용되며, 제3자에게 제공하지 않습니다.</p>
          <p><strong style={{color:"var(--text)"}}>3. 보관 기간</strong><br/>
          클라우드 데이터는 회원 탈퇴 또는 삭제 요청 시 즉시 파기합니다. 로컬 데이터는 사용자가 직접 관리합니다.</p>
          <p><strong style={{color:"var(--text)"}}>4. 제3자 제공</strong><br/>
          재무 데이터는 어떠한 제3자(광고주, 금융기관 등)에게도 제공하지 않습니다.</p>
          <p><strong style={{color:"var(--text)"}}>5. 권리 행사</strong><br/>
          개인정보 열람·수정·삭제는 '데이터 관리' 탭에서 직접 처리하거나, 앱 내 데이터 초기화로 삭제할 수 있습니다.</p>
          <p><strong style={{color:"var(--text)"}}>6. 면책 사항</strong><br/>
          이 앱은 투자자문업 등록을 하지 않은 개인 재무 계산기입니다. 제공되는 모든 수치와 분석은 참고용이며, 실제 투자·세무 결정에 활용하지 마세요.</p>
          <p style={{fontSize:11,color:"var(--text3)",marginTop:16}}>시행일: 2025년 1월 1일</p>
        </div>
      </div>
    </>
  );
}
