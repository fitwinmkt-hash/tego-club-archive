# TEGO Tennis Club

TEGO 테니스 클럽 공식 홈페이지의 소스 저장소입니다. TEGO 사진 보관함의 격자와 클럽 경기 기록은 누구나 볼 수 있습니다. 사진 보관함에서 개별 사진을 미리 보거나 원본을 열려면 승인된 회원 계정으로 로그인하세요.

[TEGO 홈페이지](https://tego-club-archive.determinedbookmark6.chatgpt.site/) · [사진 보관함](https://tego-club-archive.determinedbookmark6.chatgpt.site/photos) · [명예의 전당](https://tego-club-archive.determinedbookmark6.chatgpt.site/honours) · [경기 영상](https://tego-club-archive.determinedbookmark6.chatgpt.site/videos) · [대회 일정](https://tego-club-archive.determinedbookmark6.chatgpt.site/calendar)

## 로컬에서 실행

Node.js 22.13 이상이 필요합니다. 별도의 npm 패키지 설치 없이 실행할 수 있습니다.

```sh
npm run build
npm test
npm run dev
```

브라우저에서 [로컬 미리보기](http://localhost:5173/)를 여세요. 첫 화면에서 노란 테니스공이 날아오고 TEGO 로고가 완성되면 1.5초 동안 머문 뒤 단체사진으로 넘어갑니다. 로컬 미리보기에서는 비회원에게 보이는 사진 격자와 회원 로그인 안내를 확인할 수 있습니다.

## 구성

- `public/`에 홈페이지, 사진 격자, 경기 기록, 대회 일정과 회원용 화면이 있습니다.
- `server/`에 공개 격자와 경기 기록 제공, 회원 승인, 회원용 사진 열람·등록, 대회 일정 연동 기능이 있습니다.
- `drizzle/`에 데이터베이스 마이그레이션이 있습니다. `tests/`의 자동 검증은 예시 데이터를 사용합니다.
- `dist/server/index.js`는 빌드가 만드는 Worker 진입점입니다.

## 운영 환경

공식 홈페이지는 Sites에서 운영됩니다. 사진과 경기 기록을 등록하려면 운영자가 승인한 회원 계정이 필요합니다. 배포 시 Cloudflare Worker 호환 실행 환경, D1 바인딩 `DB`, 비공개 R2 바인딩 `PHOTOS`가 필요합니다. 데이터베이스에 `drizzle/`의 마이그레이션을 순서대로 적용하세요.

`AUTH_ORIGIN`은 인증 게이트웨이 뒤의 사이트 주소이고, `ADMIN_EMAIL`은 최초 운영자 이메일입니다. 두 값은 호스팅 설정에 지정합니다. 별도 호스팅에 배포할 때는 해당 호스팅의 서버 측 인증으로 사용자 신원을 검증해야 합니다. 일반 인터넷 요청에서 보낸 사용자 식별 헤더를 신뢰하지 마세요. GitHub Pages는 이 프로젝트의 서버 기능을 실행하지 않습니다.

## 과거 사진과 경기 기록

운영 중인 사진 아카이브, 회원 데이터와 수정·삭제 이력은 별도로 관리합니다. 공개 저장소만 복제하면 과거 입상과 영상 목록은 빈 상태로 시작합니다. 공식 홈페이지에서 최신 기록을 확인할 수 있습니다.

운영자가 기존 아카이브를 연결하는 경우 아래 다섯 파일을 프로젝트 루트의 `.private-archive/` 폴더에 함께 두고 다시 빌드합니다. 등록된 미리보기와 비공개 처리된 사진의 목록은 같은 버전이어야 합니다.

- `launch-seed.enc`에는 암호화된 초기 아카이브가 들어 있습니다.
- `mosaic-previews.mjs`, `mosaic-atlas-data.mjs`에는 격자 미리보기가 들어 있습니다.
- `photo-curation.mjs`에는 공개 제외 목록, `records-data.mjs`에는 검토를 마친 과거 대회 자료가 들어 있습니다.

이 폴더와 빌드 결과는 Git에서 제외됩니다. 운영 아카이브의 복호화 키 `TEGO_LAUNCH_KEY`와 선택적인 서버 간 이관 키 `IMPORT_TOKEN`도 호스팅 비밀 설정에 보관합니다.
