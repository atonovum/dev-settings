# Cockpit Runbooks 사용 가이드

Cockpit의 **Runbooks**는 배포, 마이그레이션, 장애 대응, 릴리즈 후속 작업 등을 **사람과 에이전트가 단계별로 함께 처리하는 반자동 체크리스트**입니다.  
GitHub Actions나 외부 CI 워크플로 연동 없이 **로컬 마크다운 파일(`.md`)**만으로 동작합니다.

---

## 1. 파일 저장 위치

- 기본 경로: `~/.config/cockpit/runbooks/*.md`
- 환경변수로 변경 가능: `COCKPIT_RUNBOOKS_DIR`
- 이 폴더에 `.md` 파일이 1개 이상 생기면 Runbooks 탭과 `+ Add step` 등 모든 액션이 활성화됩니다.

---

## 2. UI에서 새로 만들기

1. 좌측 사이드바에서 **Runbooks** 탭으로 이동
2. **`+ New runbook`** 버튼 클릭
3. 입력 폼 작성:
   - **Title**: Runbook 제목 (예: `market-bot#114 · 캘린더 피드 배포`)
   - **Slug (optional)**: 파일명 슬러그 (비워두면 Title 기반으로 자동 생성)
4. **`+ Create runbook`** (`Enter`) 클릭 → 파일 생성 및 즉시 선택됨
5. **`+ Add step`** (`a`)으로 할 일 단계를 하나씩 추가

---

## 3. 단계(Step) 입력 필드

| 필드 | 설명 | 입력 예시 |
|---|---|---|
| **Step** | 수행할 작업 내용 (필수) | `단위 테스트 실행`, `서버 재시작`, `응답 확인` |
| **Where** | 대상 저장소, PR/이슈, 서버, 환경 (선택) | `market-bot`, `market-bot#114`, `ubuntu-2504`, `prod`, `slack` |
| **Command** | 실행할 명령어 또는 참고 커맨드 (선택) | `pytest`, `systemctl restart market-bot`, `curl -I ...` |

> **팁**: `Where`와 `Command`를 구체적으로 적어두면, 아래 `Run` 버튼으로 에이전트에게 넘길 때 어느 서버/저장소에서 무엇을 실행할지 정확하게 전달됩니다.

---

## 4. 주요 동작 및 단축키

- **`Run`**: 쉘에서 직접 실행하는 것이 아니라, **연결된 에이전트 세션**에 해당 단계(`Step`, `Where`, `Command`)를 프롬프트로 전달해 실행하도록 지시합니다. (안전 확인을 위해 한 번 더 클릭)
- **`Done` (`x`)**: 해당 단계를 완료(`✅ done`)로 표시합니다.
- **`Copy` (`c`)**: `Command` 칸의 명령어를 클립보드에 복사합니다. 민감한 운영 명령은 복사해서 터미널에 직접 실행한 뒤 `Done` 처리할 수 있습니다.
- **`Edit` (`e`)**: 단계 내용, 대상, 상태, 명령어를 수정합니다.
- **`Undo` (`u`)**: 방금 수정/완료 처리한 내역을 되돌립니다.
- **`Refresh` (`R`)**: 백그라운드 에이전트가 Runbook 진행 상황을 다시 점검하고 갱신합니다.
- **`Talk` (`t`)**: 이 Runbook과 연결된 에이전트 세션으로 이동해 대화를 이어갑니다.
- **`/`** / **`ctrl+/`**: 현재 Runbook 또는 전체 Runbook에서 단계 검색

---

## 5. 마크다운 파일 원본 형식 (직접 편집·에이전트 생성용)

에이전트에게 *"이 작업용 runbook을 `~/.config/cockpit/runbooks/`에 만들어줘"*라고 요청하거나 직접 편집할 때는 아래 형식을 따릅니다.

```markdown
# market-bot#114 · 캘린더 피드 배포
updated: 2026-12-20 07:50

| # | Step | Where | Status | Command |
|---|---|---|---|---|
| 1 | 단위 테스트 실행 | market-bot | ✅ done | `pytest` |
| 2 | 서버 재시작 | ubuntu-2504 | ⬜ to do | `systemctl restart market-bot` |
| 3 | 피드 응답 확인 | prod | ⏳ waiting | `curl -I http://localhost:8000/calendar/market.ics` |

## Notes
- 배포 전 환경변수 확인 필요
```

- 지원 상태 이모지: `⬜` (to do), `⏳` (waiting), `🟡` (in progress), `❌` (blocked/failed), `✅` (done)
