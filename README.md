**English** | [한국어](README.ko.md)

# pixel

Animated pixel mission-control pane for Claude Code. It sits beside the chat and shows, at a glance, **what every agent is doing**, which files are being touched, and how much of your usage limits is left.

<img src="docs/images/pane.png" alt="pixel pane with the main loop and four subagents at work" width="400">

<img src="docs/images/stage.gif" alt="helpers walking onto the stage, working and finishing" width="520">

<sub>Both images are drawn from the mod's own layout and pixel code with made-up sample data, not captured from a real session.</sub>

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

## What you see

| Area | Shows |
|---|---|
| Stage | The big pixel character is the main conversation. It gets a monitor when editing, a book when reading, a terminal when running, a magnifier when searching, a globe on the web. Subagents walk in beside it, each with its own color, name and a small tool over its head; they cheer and walk off when done. |
| Agents | The main loop and each subagent: status, name, **what it is doing now** (verb and target), time, and its task when there is room. Agents spawned by agents are marked with an arrow. |
| Files | Files touched, grouped by folder. A file being worked on gets a marker, with the agent on it at the right. |
| Recent | Finished actions: who, what, how long. |
| Limits | Remaining % of the 5h and weekly usage windows. If the average pace so far would empty a window before it resets, a red time marked with ~ estimates when it runs out. |
| Status | Context window fill, session time, tool calls and failures. |

## Notes and limitations

- Only the agents of **this conversation** are shown, not sessions open in other terminals.
- The three most recently finished agents keep their own row; older ones are counted on one line. In a short pane finished agents fold first, then the rest become `+N more`.
- The pixel picture is drawn in the terminal only; other surfaces show the words. A narrow pane hides the desk and tools of the main character to make room for subagents.
- The limit bars need a subscription account that reports usage windows; otherwise they show `--`.
- The `~` run-out estimate extrapolates the average pace since the window started, so it is rough early in a window.
- `+N -M` is counted from the tool input (lines in the old and new text), so it is an approximation, not a git diff.
- Files touched through `Bash` or `PowerShell` are not tracked; they appear on the agent's activity line only.
- 0.4.0 was checked with `claude plugin test` on Windows 11. How the pane looks on a real terminal screen has not been checked.

## Development

```
claude plugin validate .
claude plugin test .
claude --plugin-dir .
```

## License

MIT
