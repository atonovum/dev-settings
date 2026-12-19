# Herdr 파일 뷰어 & 마크다운 프리뷰 사용 가이드

Herdr 앱 안에서 **로컬/원격(`ubuntu-2504` 등) 파일**을 새 탭으로 열고, 마크다운 프리뷰까지 함께 사용하는 방법입니다.

---

## 1. `Files` 패널에서 새 탭으로 파일 열기 (로컬 & 원격 공통)

- 우측 상단 **`Files`** 버튼을 눌러 파일 트리를 엽니다.
- **로컬 스페이스(`Mac Mini`)**에서는 Cockpit `project-files`([code.js](file:///Users/user/Workspace/cockpit/app/mods/cockpit/code.js))가, **원격 스페이스(`ubuntu-2504`)**에서는 커스텀 `files` 모드([herdr-app/mods/files/main.js](../herdr-app/mods/files/main.js))가 동작합니다.
- 파일을 클릭하면 좁은 `Files` 패널 내부가 아니라 **터미널 옆 새 탭**으로 파일이 열립니다.
- **마크다운(`.md`, `.markdown`, `.mdx`) 프리뷰**:
  - 기본으로 **좌우 분할(`Split`: 왼쪽 소스 / 오른쪽 렌더링 프리뷰)** 로 열립니다.
  - 우측 상단 **`Split` / `Preview` / `Source`** 버튼(또는 `code.js`에서는 `Cmd+Shift+V`)으로 보기 모드를 전환할 수 있습니다.

---

## 2. Neovim에서 실시간 마크다운 프리뷰 (LaTeX · Mermaid 포함)

`nvim/init.vim`에 `markdown-preview.nvim`과 Herdr 내장 브라우저(`terminal-browser`)가 연동되어 있습니다.

### 로컬(Mac Mini)에서 사용할 때
1. Herdr 터미널에서 `nvim 파일.md` 실행
2. `:MarkdownPreview` 입력
3. 오른쪽 분할 패인에 **Herdr 내장 `terminal-browser`**가 열리며 스크롤·LaTeX 수식·Mermaid 다이어그램이 실시간 동기화됩니다.

### 원격 서버(`ubuntu-2504`)에서 `terminal-browser` 연동할 때
`terminal-browser`는 로컬 macOS에서 실행되므로, 원격 서버의 `localhost` 포트나 웹 서비스를 Herdr 안에서 보려면 `--ssh` 프록시 옵션을 사용합니다:

```bash
terminal-browser open --ssh ubuntu-2504 http://localhost:8080/...
```

- 별도의 포트포워딩 없이도 원격 서버의 `localhost` 요청을 SSH로 프록시해 로컬 Herdr 탭에 띄워줍니다.

---

## 3. 설정 동기화 (다른 맥/환경에 적용)

`~/.config/herdr-app/mods/files`는 `dev-settings/herdr-app/mods/files`를 가리키는 심볼릭 링크로 관리됩니다.

```bash
ln -sfn ~/Workspace/dev-settings/herdr-app/mods/files ~/.config/herdr-app/mods/files
ln -sfn ~/Workspace/dev-settings/herdr-app/mods/tabs-ports ~/.config/herdr-app/mods/tabs-ports
```

*(Herdr 앱 업데이트로 기본 `mods/files`가 덮어씌워진 경우 위 심볼릭 링크를 다시 연결하면 바로 복구됩니다.)*
