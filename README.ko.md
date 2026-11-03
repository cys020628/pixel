[English](README.md) | **한국어**

# pixel

Claude Code용 애니메이션 픽셀 미션 컨트롤 pane입니다. 채팅 옆에 붙어서 Claude가 **무엇을**, **어떤 파일에서** 하고 있는지, 그리고 사용 한도가 얼마나 남았는지를 한눈에 보여줍니다.

<img src="docs/images/overview.png" alt="파일을 수정하는 중의 pixel pane" width="360">

<sub>이 README의 이미지는 실제 세션을 캡처한 것이 아니라, 이 mod의 그리기 코드로 가상의 `demo` 프로젝트 샘플 데이터를 렌더링한 것입니다.</sub>

## 설치

Claude Code 터미널 세션의 프롬프트에서:

```
/plugin install pixel --marketplace cys020628/pixel
```

쉘에서:

```
claude plugin install pixel --marketplace cys020628/pixel
```

`Add marketplace?`라고 물으면 `y`로 답하고, 범위를 고릅니다(user 범위가 첫 번째 선택지입니다). 설치 직후부터 바로 동작합니다.

`/plugin`이 실행되지 않는 데스크톱 앱에서는 프롬프트 옆 **+** → **Plugins** → **Add marketplace**에 `cys020628/pixel`을 입력한 뒤 **Add plugin**을 누르세요.

## 사용법

- `/pixel`로 pane을 엽니다. 세션을 시작할 때도 자동으로 열리려고 시도하지만, 요청 없이 여는 pane은 터미널 폭이 약 144열 이상이어야 뜹니다. 더 좁으면 `/pixel`을 직접 입력하세요.
- 닫을 때는 pane 프레임의 닫기 표시를 누릅니다.

## 화면 구성

| 영역 | 내용 |
|---|---|
| 무대 | 윤곽선이 있는 작은 픽셀 캐릭터. idle, sleep, thinking, reading, editing, running, error, done 상태마다 대표 동작이 하나씩 있습니다. 서브에이전트는 캐릭터에서 튀어나온 작은 분신으로 나타납니다. |
| 활동 카드 | 색깔 동사 배지(`READ` `EDIT` `WRITE` `SEARCH` `RUN` `AGENT` `FAIL`), 큰 파일명, 흐린 경로, 경과 시간, 수정 시 `+N -M`, 진행 바. |
| 파일 | 건드린 파일의 트리. 지금 작업 중인 파일에는 `▶` 마커, 하이라이트, 동사 태그가 붙습니다. |
| 최근 | 최근 3개 작업과 결과. |
| 에이전트 | 활성 서브에이전트 수. |
| 한도 | `5H`, `WEEK` 사용 한도의 남은 %와 리셋까지 남은 시간. |

<img src="docs/images/running.png" alt="명령 실행 중, 주간 한도 부족" width="300"> <img src="docs/images/agents.png" alt="무대 위의 서브에이전트" width="300">

## 참고 및 한계

- 한도 바는 사용량 창을 알려주는 구독 계정에서만 값이 나오고, 그렇지 않으면 `--`로 표시됩니다. Claude Code가 변화를 알려줄 때 갱신되며 실시간은 아닙니다.
- `+N -M`은 도구 입력(수정 전후 텍스트의 줄 수)으로 센 근사치이고 git diff가 아닙니다.
- `Bash`로 건드린 파일은 추적하지 않습니다. 활동 카드에만 나타납니다.
- 서브에이전트가 끝났는지는 spawn이 반환되는 시점으로 추정하며, 이후에 해당 에이전트의 도구 호출이 오면 다시 활성으로 바뀝니다.
- Windows 11의 터미널 세션에서만 확인했습니다. 다른 터미널이나 데스크톱 화면은 확인하지 못했습니다.

## 라이선스

MIT
