# ai-office-web

AI 비서실 대시보드 (정적 페이지, GitHub Pages용). 서버는 `ai-office-relay`만 호출합니다.
비밀값은 이 저장소에 없습니다. `config.js`에는 공개 값 두 개만 둡니다.

## 설정

`config.js`의 두 줄만 바꿉니다.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "....apps.googleusercontent.com",
  RELAY_BASE: "https://ai-office-relay.onrender.com",
};
```

## GitHub Pages

Settings → Pages → Source: `Deploy from a branch` → Branch `main`, 폴더 `/ (root)`.
배포 주소(예: `https://<아이디>.github.io/ai-office-web/`)를 릴레이의 `ALLOWED_ORIGINS`에 넣고,
Google Cloud Console OAuth 클라이언트의 **승인된 JavaScript 원본**에도 같은 주소를 등록합니다.

## 동작

- **로그인 게이트**: Google Identity Services ID 토큰 → 릴레이 `/api/auth/google`.
  세션 토큰은 `sessionStorage`에만 저장하고, API가 401을 주면 즉시 로그아웃 화면으로 돌아갑니다.
- **비서실 지시**: 대상(피클 AI / 메타 뮤즈) 선택 → 1회 질문 → 25초 폴링.
  답변 카드를 화면에 띄우는 즉시 `/api/muse-chat/ack`로 확인 처리합니다.
- **에이전트 채팅방**: 28초마다 `/api/agent-chat/feed` 동기화.
  - 나는 오른쪽 노랑(#FEE500), 피클 AI는 왼쪽 민트, 메타 뮤즈는 왼쪽 연보라.
  - 1턴 머리말(`[자동 회의 n/m]`)은 떼고 주제 원문만 보여 줍니다.
  - 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지(`🤝 회의 2/4 · 피클 AI에게 전달 중`)로 접습니다.
  - 입력창 위 `💬 1회 질문 / 🤝 자동 회의` 토글, 회의를 켜면 4·6·8턴 알약(기본 4턴).
    선택은 `sessionStorage`에 저장되고 안내 문구·placeholder도 턴 수에 맞춰 바뀝니다.
  - 메시지마다 `회의 n/N` 배지, 대기 중이면 `다음 답변을 기다려요` 상태줄.
  - `정리`는 화면에서만 완료된 메시지를 숨기고 `되돌리기`로 복구합니다(서버 변경 없음).
- 모바일 390px까지 확인했습니다.

## 로컬 확인

```bash
python -m http.server 8000
# http://localhost:8000
```
