**English** | [한국어](README.ko.md)

# pixel

Animated pixel mission-control pane for Claude Code. It sits beside the chat and shows, at a glance, **what every agent is doing**, which files are being touched, and how much of your usage limits is left.

<img src="docs/images/pane-en.png" alt="pixel pane with the main loop and four subagents at work" width="400">

<sub>The images in this README are rendered from the mod's own layout with made-up sample data, not captured from a real session.</sub>

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install pixel --marketplace cys020628/pixel
```

From a shell:

```
claude plugin install pixel --marketplace cys020628/pixel
```

You will be asked `Add marketplace?` (answer `y`), then to pick a scope (user scope is the first choice). The mod is active right after install.

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `cys020628/pixel`, then **Add plugin**.

To update an existing install:

```
claude plugin marketplace update pixel
claude plugin update pixel@pixel
```

then run `/reload-plugins` in the session.

## Usage

- `/pixel` opens the pane. It also tries to open on session start; a pane opened unasked needs a terminal of about 144 columns or more, so on a narrower terminal just run `/pixel`.
- Close it with the close mark on the pane's frame.

## Language

The `language` option takes `auto` (default), `ko` or `en`. `auto` looks at Claude Code's `language` setting, then `LC_ALL`, `LANG` and the system locale, and shows Korean for a Korean one, English otherwise.

## What you see

| Area | Shows |
|---|---|
| Stage | The big pixel character is the main conversation. Subagents are the small ones beside it, numbered like the list: purple working, yellow waiting, green done, red failed. |
| Agents | The main loop and each subagent: status, type, **what it is doing now** (such as `Reading · token.ts`), elapsed time, and its task and call count when there is room. Agents spawned by agents are indented. |
| Files | A tree of the files touched. A file being worked on gets `▶` and the number of the agent on it (`M` for main). |
| Recent | Who did what, with result, `+N -M` and duration. |
| Limits | Remaining % of the `5H` and `WEEK` usage windows. If the average pace so far would empty a window before it resets, a red `~` estimates when it runs out. |
| Status | Context window fill, session time, tool calls and failures. |

## Notes and limitations

- Only the agents of **this conversation** are shown, not sessions open in other terminals.
- The three most recently finished agents keep their own row; older ones are counted on one line. In a short pane finished agents fold first, then the rest become `+N more`.
- The pixel picture is drawn in the terminal only; other surfaces show the words.
- The limit bars need a subscription account that reports usage windows; otherwise they show `--`.
- The `~` run-out estimate extrapolates the average pace since the window started, so it is rough early in a window.
- `+N -M` is counted from the tool input (lines in the old and new text), so it is an approximation, not a git diff.
- Files touched through `Bash` or `PowerShell` are not tracked; they appear on the agent's activity line only.
- 0.3.0 was checked with `claude plugin test` and a headless session on Windows 11. How the pane looks on a real terminal screen has not been checked yet.

## Development

```
claude plugin validate .
claude plugin test .
claude --plugin-dir .
```

## License

MIT
