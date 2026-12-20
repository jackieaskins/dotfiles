import json
import os
import shutil
import subprocess
import sys

HOME_DIR = os.environ["HOME"]
SESSION_DIR = f"{HOME_DIR}/.config/kitty/sessions/"
SESSION_EXT = ".kitty-session"
ICONS = {
    "zoxide": {"text": "", "color": "36"},
    "active": {"text": "", "color": "32"},
    "saved": {"text": "", "color": "33"},
}


def get_sessions(active_session_names):
    session_keys = []
    active_sessions = []
    inactive_sessions = []

    directories = (
        subprocess.run(
            ["zoxide", "query", "--list"],
            text=True,
            capture_output=True,
        )
        .stdout.strip()
        .splitlines()
    )

    for file in os.listdir(SESSION_DIR):
        workspace = file.replace(SESSION_EXT, "")
        session_keys.append(workspace)

        is_active = workspace in active_session_names
        session = {
            "type": "saved",
            "workspace": workspace,
            "display": workspace,
            "session_file": f"{SESSION_DIR}{file}",
            "icon": ICONS["active"] if is_active else ICONS["saved"],
        }

        if is_active:
            active_sessions.append(session)
        else:
            inactive_sessions.append(session)

    for directory in directories:
        replaced_directory = directory.replace(HOME_DIR, "~")
        workspace = os.path.basename(directory)
        if workspace not in session_keys:
            inactive_sessions.append(
                {
                    "type": "zoxide",
                    "workspace": workspace,
                    "display": replaced_directory,
                    "directory": replaced_directory,
                    "icon": ICONS["zoxide"],
                }
            )

    return active_sessions + inactive_sessions


def render_icon(icon):
    return f"\x1b[{icon["color"]}m{icon["text"]}\x1b[0m"


def get_fzf_input(sessions):
    choices = []

    for session in sessions:
        choices.append(f"{render_icon(session["icon"])}  {session["display"]}")

    return "\n".join(choices)


def get_fzf_choice(sessions):
    result = subprocess.run(
        [
            "fzf",
            "--no-multi",
            "--ansi",
            "--no-preview",
            "--no-sort",
            "--list-border=none",
            "--margin=0,1",
        ],
        input=get_fzf_input(sessions),
        text=True,
        capture_output=True,
    )
    # 1 = no match, 130 = cancelled; anything else is a real error.
    if result.returncode not in (0, 1, 130):
        raise RuntimeError(f"fzf exited {result.returncode}: {result.stderr.strip()}")

    choice = result.stdout
    if not choice.strip():
        return None

    path = choice.split(" ", 1)[1].strip()
    return os.path.basename(path)


def create_session_file(session, session_file):
    if session["type"] == "zoxide":
        with open(session_file, "x") as f:
            f.write(
                "\n".join(
                    [
                        "new_tab editor",
                        f"cd {session["directory"]}",
                        "launch",
                        "",
                        "focus_tab 0",
                        "focus_os_window",
                    ]
                )
            )


def get_active_session_names(ls_output):
    active_session_names = set()

    for os_window in ls_output:
        for tab in os_window["tabs"]:
            for window in tab["windows"]:
                active_session_names.add(window["session_name"])

    return active_session_names


# Run with kitty's bundled python (`kitty +launch`), so `kitten` lives next to it.
KITTEN = os.path.join(os.path.dirname(sys.executable), "kitten")


def remote_control(*args: str) -> str:
    return subprocess.run(
        [KITTEN, "@", *args], text=True, capture_output=True, check=True
    ).stdout


SHELL_ENV_VARS = ("PATH", "FZF_DEFAULT_OPTS", "FZF_DEFAULT_OPTS_FILE")


def load_shell_env() -> None:
    """Kitty drops `env read_from_shell=...` vars after a config reload.
    Restore them from zsh so every subprocess call works without `env=`."""
    if shutil.which("zoxide") and shutil.which("fzf"):
        return

    output = subprocess.run(
        ["zsh", "-l", "-i", "-c", "env -0"],
        capture_output=True,
        stdin=subprocess.DEVNULL,
        # Detach from the tty: an interactive shell would otherwise take over
        # the terminal's foreground process group, breaking fzf afterwards.
        start_new_session=True,
    ).stdout.decode(errors="replace")

    for entry in output.split("\0"):
        key, sep, value = entry.partition("=")
        if sep and key in SHELL_ENV_VARS:
            os.environ[key] = value


def main() -> None:
    try:
        load_shell_env()
        output = json.loads(remote_control("ls"))

        active_session_names = get_active_session_names(output)
        sessions = get_sessions(active_session_names)
        choice = get_fzf_choice(sessions)
        if choice is None:
            return

        session = next(filter(lambda session: session["workspace"] == choice, sessions))
        session_file = (
            session["session_file"]
            if session["type"] == "saved"
            else f"{SESSION_DIR}{session["workspace"]}{SESSION_EXT}"
        )

        create_session_file(session, session_file)
        remote_control("action", "goto_session", session_file)
    except Exception as e:
        print(f"Something went wrong: {e!r}")
        input("Press Enter to close...")


if __name__ == "__main__":
    main()
