**English** | [한국어](README.ko.md)

# pixel

Animated pixel mission-control pane for Claude Code. It sits beside the chat and shows, at a glance, **what** Claude is doing, **in which file**, and how much of your usage limits is left.

<img src="docs/images/overview.png" alt="pixel pane while editing a file" width="360">

<sub>The images in this README are rendered from the mod's own drawing code with sample data (a made-up `demo` project), not captured from a real session.</sub>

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

## Usage

- `/pixel` opens the pane. It also tries to open on session start; a pane opened unasked needs a terminal of about 144 columns or more, so on a narrower terminal just run `/pixel`.
- Close it with the close mark on the pane's frame.

## What you see

| Area | Shows |
|---|---|
| Stage | A small outlined pixel character with one signature move per state: idle, sleep, thinking, reading, editing, running, error, done. Subagents appear as little companions that hop out of the character. |
| Activity card | A colored verb badge (`READ` `EDIT` `WRITE` `SEARCH` `RUN` `AGENT` `FAIL`), the file name big, the directory dim, elapsed time, `+N -M` for edits, and a progress bar. |
| Files | A tree of the files touched. The one being worked on gets a `▶` marker, a highlight and a verb tag. |
| Recent | The last three actions with their result. |
| Agents | How many subagents are active. |
| Limits | Remaining % of the `5H` and `WEEK` usage windows, with time to reset. |

<img src="docs/images/running.png" alt="running a command, low weekly limit" width="300"> <img src="docs/images/agents.png" alt="subagents on stage" width="300">

## Notes and limitations

- The limit bars need a subscription account that reports usage windows; otherwise they show `--`. They update when Claude Code reports a change, not continuously.
- `+N -M` is counted from the tool input (lines in the old and new text), so it is an approximation, not a git diff.
- Files touched through `Bash` are not tracked; they appear on the activity card only.
- When a subagent is considered finished is inferred from its spawn returning; a later tool call from it marks it active again.
- Tested only on Windows 11 in a terminal session. Other terminals and the desktop surface are untested.

## License

MIT
