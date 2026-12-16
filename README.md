# popup-statusbar

A Claude Code mod with a desktop popup for questions and permissions, and a session side panel.

## Screenshots

![Side panel](docs/panel.png)

![Question popup](docs/popup.png)

The screenshots were taken on a virtual display, so the popup has no window title bar.

## Features

### Question popup

- Opens a desktop window for every question Claude asks, with numbered options and their descriptions.
- Pressing the number answers right away, without Enter.
- Multiple choice: numbers toggle the options and Enter confirms.
- "Other answer…" opens a text field for a free answer.
- Questions with several parts open one after another.

### Permission popup

- Opens when Claude Code is about to ask for permission: `1` Allow, `2` Deny, `3` Back to terminal.
- Shows the tool name, the directory and the tool input.
- Requests longer than 1500 characters, or that do not fit in the window without scrolling, stay in the terminal.
- Invisible and direction-changing characters are shown as `\\u{...}`.

### Safety and fallback

- Keys pressed in the first 0.5 s are ignored, so typing elsewhere does not answer by accident.
- Esc, closing the window, a popup error or 9 minutes without an answer hand the question back to the terminal. Nothing is approved that way.

### Side panel

Docked on the right in wide terminals. Reopen it with `/panel`.

- Model and reasoning effort (effort appears after the first reply).
- Current directory and git branch (inside a repository).
- Context window usage: bar, percentage and tokens.
- Prompt cache countdown with a bar that empties until `Cache cold`.
- CPU and memory of the whole machine.
- 5 hour and 7 day usage limits.
- Estimated session cost.
- Bars are green below 60%, yellow from 60% and red from 85% (the cache bar uses the used share of its lifetime).
- Refreshes every 5 seconds and after each model reply.

## Requirements

Linux with a graphical session, `/usr/bin/python3` with PyGObject and GTK 4, `zenity` (only for typing a free answer) and `git`.

## Install

At the prompt of a terminal session:

```
/plugin install popup-statusbar --marketplace naylsonferreira/popup-statusbar
```

From a shell:

```
claude plugin install popup-statusbar --marketplace naylsonferreira/popup-statusbar
```

## Security

This mod can approve permission requests on your behalf when you press `1`. Read the code before installing it.

## License

MIT, see [LICENSE](LICENSE).
