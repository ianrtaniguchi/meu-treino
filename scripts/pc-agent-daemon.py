"""Daemon local do Windows para o agente autônomo do meu-treino.

Conecta ao Firestore do projeto ``meu-treino-2007`` usando a Service Account em
``FIREBASE_SERVICE_ACCOUNT_PATH`` (padrão: ``C:\\Users\\Usuario\\.gemini\\secrets\\firebase-pc-agent.json``):
- Atualiza ``device_status/pc_windows`` a cada 20s com presença real e estado do Antigravity (``agyRunning``).
- Consome tarefas ``status == "queued"`` em ``agent_queue/{taskId}``.
- Abre e foca o Antigravity no workspace do projeto quando necessário.
- Executa nos modos ``agy``, ``shell``, ``gui`` e ``auto``, gravando ``done``/``output`` ou ``error``.
"""

from __future__ import annotations

import argparse
import atexit
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import time
from datetime import datetime, timezone
from typing import Any

DEFAULT_SERVICE_ACCOUNT_PATH = r"C:\Users\Usuario\.gemini\secrets\firebase-pc-agent.json"
DEFAULT_PROJECT_ID = "meu-treino-2007"
DEFAULT_WORKSPACE_DIR = r"C:\Users\Usuario\Desktop\Github\O cara do X no calendário"
HEARTBEAT_INTERVAL_SEC = 20
QUEUE_POLL_INTERVAL_SEC = 3
AGY_STARTUP_TIMEOUT_SEC = 45
MAX_OUTPUT_CHARS = 100_000

AGY_PROCESS_NAMES = {"antigravity.exe", "antigravity", "agy.exe", "agy"}
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
DETACHED_PROCESS = getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
CREATE_NEW_PROCESS_GROUP = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)

STOP_REQUESTED = False


def utc_now_iso() -> str:
    """Retorna o timestamp atual em ISO-8601 UTC com sufixo Z."""
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def truncate_output(text: str, limit: int = MAX_OUTPUT_CHARS) -> str:
    """Limita saídas extensas para respeitar o limite de documento do Firestore."""
    if len(text) <= limit:
        return text
    head = limit // 2
    tail = limit - head - 64
    return f"{text[:head]}\n\n...[saída truncada]...\n\n{text[-tail:]}"


def setup_logging() -> logging.Logger:
    """Configura log rotativo em ~/.gemini/logs/pc-agent-daemon.log (seguro sob pythonw.exe)."""
    log_dir = Path.home() / ".gemini" / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    log_path = log_dir / "pc-agent-daemon.log"

    logger = logging.getLogger("meu_treino_pc_agent")
    if logger.handlers:
        return logger
    logger.setLevel(logging.INFO)
    formatter = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s")

    file_handler = RotatingFileHandler(
        log_path,
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)

    if sys.stderr is not None:
        stream_handler = logging.StreamHandler(sys.stderr)
        stream_handler.setFormatter(formatter)
        logger.addHandler(stream_handler)

    return logger


def get_workspace_dir() -> Path:
    """Retorna a pasta do repositório meu-treino no Windows."""
    configured = os.environ.get("MEU_TREINO_WORKSPACE", "").strip()
    if configured:
        return Path(configured)
    default_path = Path(DEFAULT_WORKSPACE_DIR)
    if default_path.exists():
        return default_path
    return Path(__file__).resolve().parent.parent


def get_service_account_path() -> Path:
    """Resolve o caminho do JSON da Service Account local."""
    raw = os.environ.get("FIREBASE_SERVICE_ACCOUNT_PATH", "").strip() or DEFAULT_SERVICE_ACCOUNT_PATH
    return Path(raw)


def find_antigravity_desktop_exe() -> Path | None:
    """Localiza o executável desktop do Antigravity (Antigravity.exe) ou fallback agy.exe."""
    env_path = os.environ.get("ANTIGRAVITY_EXE_PATH", "").strip()
    if env_path and Path(env_path).is_file():
        return Path(env_path)

    local_app_data = os.environ.get("LOCALAPPDATA", "")
    candidates = [
        Path(local_app_data) / "Programs" / "antigravity" / "Antigravity.exe" if local_app_data else None,
        Path.home() / "AppData" / "Local" / "Programs" / "antigravity" / "Antigravity.exe",
        Path(r"C:\Program Files\Antigravity\Antigravity.exe"),
    ]
    for candidate in candidates:
        if candidate and candidate.is_file():
            return candidate

    which_antigravity = shutil.which("antigravity")
    if which_antigravity:
        return Path(which_antigravity)

    return find_agy_cli()


def find_agy_cli() -> Path | None:
    """Localiza o binário CLI agy.exe."""
    env_path = os.environ.get("AGY_CLI_PATH", "").strip()
    if env_path and Path(env_path).is_file():
        return Path(env_path)

    which_agy = shutil.which("agy")
    if which_agy:
        return Path(which_agy)

    gemini_bin = Path.home() / ".gemini" / "bin" / "agy.exe"
    if gemini_bin.is_file():
        return gemini_bin

    return None


def is_agy_running() -> bool:
    """Verifica se Antigravity.exe ou agy.exe está em execução no Windows."""
    try:
        import psutil  # type: ignore

        for proc in psutil.process_iter(["name", "exe"]):
            try:
                name = (proc.info.get("name") or "").strip().lower()
                exe_name = Path(proc.info.get("exe") or "").name.strip().lower()
                if name in AGY_PROCESS_NAMES or exe_name in AGY_PROCESS_NAMES:
                    return True
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue
        return False
    except ImportError:
        pass

    try:
        res = subprocess.run(
            ["tasklist", "/FO", "CSV", "/NH"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
            stdin=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW,
            check=False,
        )
        lowered = (res.stdout or "").lower()
        return '"antigravity.exe"' in lowered or '"agy.exe"' in lowered
    except Exception:
        return False


def focus_window_by_title(title_query: str) -> str | None:
    """Tenta restaurar e focar uma janela pelo título (substring case-insensitive)."""
    query = title_query.strip().lower()
    if not query:
        return None
    try:
        import pygetwindow as gw  # type: ignore

        matches = [w for w in gw.getAllWindows() if w.title and query in w.title.lower()]
        if not matches:
            return None
        win = matches[0]
        if getattr(win, "isMinimized", False):
            win.restore()
            time.sleep(0.25)
        win.activate()
        return str(win.title)
    except Exception:
        return None


def focus_antigravity_window(workspace_dir: Path) -> str | None:
    """Foca a janela do Antigravity (ou do workspace aberto)."""
    for candidate in ("Antigravity", workspace_dir.name):
        focused = focus_window_by_title(candidate)
        if focused:
            return focused
    return None


def ensure_antigravity_open(
    workspace_dir: Path,
    logger: logging.Logger,
    timeout_sec: int = AGY_STARTUP_TIMEOUT_SEC,
) -> bool:
    """Abre o Antigravity na pasta do projeto se ainda não estiver aberto e aguarda ficar ativo."""
    if is_agy_running():
        focus_antigravity_window(workspace_dir)
        return True

    exe = find_antigravity_desktop_exe()
    if not exe:
        raise RuntimeError(
            "Executável do Antigravity (Antigravity.exe / agy.exe) não encontrado no sistema."
        )

    logger.info("Abrindo Antigravity (%s) em %s", exe, workspace_dir)
    subprocess.Popen(
        [str(exe), str(workspace_dir)],
        cwd=str(workspace_dir),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
    )

    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        if is_agy_running():
            time.sleep(2.0)
            focus_antigravity_window(workspace_dir)
            logger.info("Antigravity ativo e pronto.")
            return True
        time.sleep(1.0)

    raise RuntimeError(
        f"Timeout ({timeout_sec}s) aguardando o Antigravity iniciar em {workspace_dir}."
    )


def create_firestore_client(sa_path: Path, project_id: str) -> tuple[Any, Any]:
    """Cria cliente Firestore usando firebase-admin ou google-cloud-firestore."""
    if not sa_path.is_file():
        raise FileNotFoundError(
            f"Arquivo da Service Account não encontrado em: {sa_path}. "
            "Configure FIREBASE_SERVICE_ACCOUNT_PATH ou salve o JSON no caminho padrão."
        )

    try:
        import firebase_admin  # type: ignore
        from firebase_admin import credentials, firestore as fb_firestore  # type: ignore

        try:
            app = firebase_admin.get_app("meu-treino-pc-agent")
        except ValueError:
            cred = credentials.Certificate(str(sa_path))
            app = firebase_admin.initialize_app(
                cred,
                {"projectId": project_id},
                name="meu-treino-pc-agent",
            )
        return fb_firestore.client(app=app), fb_firestore
    except ImportError:
        from google.cloud import firestore as gcp_firestore  # type: ignore

        client = gcp_firestore.Client.from_service_account_json(str(sa_path), project=project_id)
        return client, gcp_firestore


def update_device_status(db: Any, online: bool, logger: logging.Logger) -> None:
    """Atualiza device_status/pc_windows no Firestore."""
    payload = {
        "online": online,
        "lastSeen": utc_now_iso(),
        "agyRunning": is_agy_running() if online else False,
        "hostname": socket.gethostname(),
    }
    try:
        db.collection("device_status").document("pc_windows").set(payload, merge=True)
    except Exception as exc:
        logger.warning("Falha ao atualizar device_status/pc_windows: %s", exc)


def claim_next_queued_task(db: Any, firestore_mod: Any, logger: logging.Logger) -> tuple[str, dict[str, Any]] | None:
    """Busca a tarefa mais antiga com status == 'queued' e a marca atomicamente como 'running'."""
    docs = list(db.collection("agent_queue").where("status", "==", "queued").stream())
    if not docs:
        return None

    docs.sort(key=lambda d: str((d.to_dict() or {}).get("createdAt") or d.id))
    candidate = docs[0]
    doc_ref = candidate.reference

    @firestore_mod.transactional
    def _claim_in_tx(transaction: Any) -> dict[str, Any] | None:
        snapshot = doc_ref.get(transaction=transaction)
        if not snapshot.exists:
            return None
        data = snapshot.to_dict() or {}
        if data.get("status") != "queued":
            return None
        now_iso = utc_now_iso()
        transaction.update(
            doc_ref,
            {
                "status": "running",
                "updatedAt": now_iso,
            },
        )
        data["status"] = "running"
        data["updatedAt"] = now_iso
        return data

    try:
        claimed_data = _claim_in_tx(db.transaction())
        if claimed_data is None:
            return None
        return candidate.id, claimed_data
    except Exception as exc:
        logger.warning("Erro na transação ao capturar tarefa %s: %s", candidate.id, exc)
        return None


def resolve_effective_mode(mode: str, prompt: str) -> str:
    """Determina o executor quando mode == 'auto'."""
    clean_mode = (mode or "auto").strip().lower()
    if clean_mode in {"agy", "shell", "gui"}:
        return clean_mode

    stripped = prompt.strip()
    lower = stripped.lower()
    if lower.startswith("gui:"):
        return "gui"
    if lower.startswith(("shell:", "powershell:", "ps:")):
        return "shell"
    if stripped.startswith(("{", "[")):
        try:
            parsed = json.loads(stripped)
            if isinstance(parsed, list) or (
                isinstance(parsed, dict) and ("actions" in parsed or "action" in parsed)
            ):
                return "gui"
            if isinstance(parsed, dict) and "command" in parsed:
                return "shell"
        except Exception:
            pass

    if any(
        kw in lower
        for kw in (
            "screenshot",
            "captura de tela",
            "print da tela",
            "focar janela",
            "listar janelas",
            "clicar em",
            "mover mouse",
            "atalho ",
        )
    ):
        return "gui"

    return "agy"


def run_agy_task(prompt: str, workspace_dir: Path, logger: logging.Logger) -> str:
    """Executa tarefa via Antigravity CLI (agy.exe --print) no workspace do projeto."""
    clean_prompt = re.sub(r"^agy:\s*", "", prompt.strip(), flags=re.IGNORECASE)
    agy_cli = find_agy_cli()
    if not agy_cli:
        ensure_antigravity_open(workspace_dir, logger)
        return (
            f"Antigravity aberto e focado em {workspace_dir}. "
            "CLI agy.exe não encontrado para execução headless."
        )

    cmd = [
        str(agy_cli),
        "--print",
        "--mode",
        "auto",
        "--dangerously-skip-permissions",
        "--output-format",
        "text",
        "--add-dir",
        str(workspace_dir),
        clean_prompt,
    ]
    logger.info("Executando modo agy via %s", agy_cli)
    proc = subprocess.run(
        cmd,
        cwd=str(workspace_dir),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=900,
        stdin=subprocess.DEVNULL,
        creationflags=CREATE_NO_WINDOW,
        check=False,
    )
    combined = "\n".join(part for part in [proc.stdout.strip(), proc.stderr.strip()] if part).strip()
    if proc.returncode != 0:
        raise RuntimeError(
            f"agy.exe retornou código {proc.returncode}: {truncate_output(combined or '(sem saída)')}"
        )
    return truncate_output(combined or "Tarefa agy concluída sem saída textual.")


def run_shell_task(prompt: str, workspace_dir: Path, logger: logging.Logger) -> str:
    """Executa comandos PowerShell no diretório solicitado e captura stdout/stderr."""
    target_cwd = workspace_dir
    command_text = re.sub(r"^(?:shell|powershell|ps):\s*", "", prompt.strip(), flags=re.IGNORECASE)
    timeout_sec = 300

    if prompt.strip().startswith("{"):
        try:
            parsed = json.loads(prompt)
            if isinstance(parsed, dict) and isinstance(parsed.get("command"), str):
                command_text = parsed["command"].strip()
                if isinstance(parsed.get("cwd"), str) and parsed["cwd"].strip():
                    target_cwd = Path(parsed["cwd"].strip())
                if isinstance(parsed.get("timeout"), (int, float)):
                    timeout_sec = max(5, min(1800, int(parsed["timeout"])))
        except json.JSONDecodeError:
            pass

    if not command_text:
        raise ValueError("Comando PowerShell vazio na tarefa shell.")
    if not target_cwd.is_dir():
        raise FileNotFoundError(f"Diretório de trabalho inexistente: {target_cwd}")

    ps_script = (
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
        "$OutputEncoding = [System.Text.Encoding]::UTF8; "
        f"{command_text}"
    )
    logger.info("Executando modo shell em %s", target_cwd)
    proc = subprocess.run(
        [
            "powershell.exe",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            ps_script,
        ],
        cwd=str(target_cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout_sec,
        stdin=subprocess.DEVNULL,
        creationflags=CREATE_NO_WINDOW,
        check=False,
    )

    sections = [f"cwd: {target_cwd}", f"exitCode: {proc.returncode}"]
    if proc.stdout.strip():
        sections.append(f"stdout:\n{proc.stdout.strip()}")
    if proc.stderr.strip():
        sections.append(f"stderr:\n{proc.stderr.strip()}")
    summary = truncate_output("\n\n".join(sections))

    if proc.returncode != 0:
        raise RuntimeError(summary)
    return summary


def _paste_unicode_text(text: str) -> None:
    """Cola texto com acentuação via clipboard do Windows + Ctrl+V."""
    import pyautogui  # type: ignore

    subprocess.run(
        ["powershell.exe", "-NoProfile", "-Command", "Set-Clipboard -Value $input"],
        input=text,
        text=True,
        encoding="utf-8",
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=10,
        creationflags=CREATE_NO_WINDOW,
        check=True,
    )
    time.sleep(0.08)
    pyautogui.hotkey("ctrl", "v")


def _parse_gui_actions(prompt: str) -> list[dict[str, Any]]:
    """Converte prompt JSON, DSL de linhas ou texto simples em ações GUI estruturadas."""
    stripped = re.sub(r"^gui:\s*", "", prompt.strip(), flags=re.IGNORECASE)
    if stripped.startswith(("{", "[")):
        parsed = json.loads(stripped)
        if isinstance(parsed, dict) and isinstance(parsed.get("actions"), list):
            return [a for a in parsed["actions"] if isinstance(a, dict)]
        if isinstance(parsed, dict) and "action" in parsed:
            return [parsed]
        if isinstance(parsed, list):
            return [a for a in parsed if isinstance(a, dict)]

    actions: list[dict[str, Any]] = []
    for raw_line in stripped.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        lower = line.lower()
        if lower in {"screenshot", "capturar tela", "tirar screenshot", "print da tela"}:
            actions.append({"action": "screenshot"})
        elif lower in {"list_windows", "listar janelas"}:
            actions.append({"action": "list_windows"})
        elif lower.startswith("focus "):
            actions.append({"action": "focus_window", "title": line[6:].strip()})
        elif lower.startswith("focar "):
            actions.append({"action": "focus_window", "title": line[6:].strip()})
        elif lower.startswith("open "):
            actions.append({"action": "open_app", "target": line[5:].strip()})
        elif lower.startswith("abrir "):
            actions.append({"action": "open_app", "target": line[6:].strip()})
        elif lower.startswith("hotkey "):
            keys = [k.strip() for k in re.split(r"[+\s,]+", line[7:].strip()) if k.strip()]
            actions.append({"action": "hotkey", "keys": keys})
        elif lower.startswith("press "):
            actions.append({"action": "press", "key": line[6:].strip()})
        elif lower.startswith("type "):
            actions.append({"action": "type", "text": line[5:]})
        elif lower.startswith("move "):
            parts = shlex.split(line[5:])
            actions.append({"action": "move", "x": int(parts[0]), "y": int(parts[1])})
        elif lower.startswith("click "):
            parts = shlex.split(line[6:])
            if len(parts) >= 2:
                actions.append({"action": "click", "x": int(parts[0]), "y": int(parts[1])})
            else:
                actions.append({"action": "click"})
        elif lower.startswith("wait "):
            actions.append({"action": "wait", "seconds": float(line[5:].strip())})
        elif "screenshot" in lower or "captura" in lower:
            actions.append({"action": "screenshot"})
        elif "antigravity" in lower and ("focar" in lower or "abrir" in lower):
            actions.append({"action": "focus_window", "title": "Antigravity"})
        elif "janela" in lower:
            actions.append({"action": "list_windows"})
        else:
            raise ValueError(
                f"Ação GUI não reconhecida: '{line}'. Use JSON {{'actions': [...]}} ou comandos (focus, open, hotkey, press, type, move, click, screenshot, list_windows)."
            )

    if not actions:
        raise ValueError("Nenhuma ação GUI fornecida.")
    return actions


def run_gui_task(prompt: str, workspace_dir: Path, logger: logging.Logger) -> str:
    """Executa ações estruturadas de desktop Windows e retorna resumo com screenshots."""
    import pyautogui  # type: ignore
    import pygetwindow as gw  # type: ignore
    from PIL import ImageGrab  # type: ignore

    pyautogui.FAILSAFE = False
    pyautogui.PAUSE = 0.15

    actions = _parse_gui_actions(prompt)
    screenshot_dir = Path.home() / ".gemini" / "agent-screenshots"
    screenshot_dir.mkdir(parents=True, exist_ok=True)

    executed: list[dict[str, Any]] = []
    screenshots: list[str] = []

    for step in actions:
        act = str(step.get("action") or "").strip().lower()

        if act == "list_windows":
            titles = [w.title for w in gw.getAllWindows() if w.title and w.title.strip()]
            executed.append({"action": "list_windows", "count": len(titles), "windows": titles[:40]})

        elif act in {"open_app", "open"}:
            target = str(step.get("target") or step.get("path") or "").strip()
            if not target:
                raise ValueError("Ação open_app requer 'target'.")
            args = [str(a) for a in step.get("args", [])] if isinstance(step.get("args"), list) else []
            if args:
                subprocess.Popen(
                    [target, *args],
                    cwd=str(workspace_dir),
                    creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
                )
            elif re.match(r"^https?://", target, re.IGNORECASE):
                os.startfile(target)  # type: ignore[attr-defined]
            else:
                resolved = shutil.which(target) or target
                subprocess.Popen(
                    [resolved],
                    cwd=str(workspace_dir),
                    creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
                )
            wait_after = float(step.get("wait", 1.0))
            if wait_after > 0:
                time.sleep(min(wait_after, 15.0))
            executed.append({"action": "open_app", "target": target, "ok": True})

        elif act in {"focus_window", "focus"}:
            title = str(step.get("title") or "").strip()
            if not title:
                raise ValueError("Ação focus_window requer 'title'.")
            matched = focus_window_by_title(title)
            if not matched:
                raise RuntimeError(f"Nenhuma janela encontrada contendo '{title}'.")
            executed.append({"action": "focus_window", "matchedTitle": matched})

        elif act in {"hotkey", "shortcut"}:
            raw_keys = step.get("keys")
            if isinstance(raw_keys, str):
                keys = [k.strip().lower() for k in re.split(r"[+\s,]+", raw_keys) if k.strip()]
            elif isinstance(raw_keys, list):
                keys = [str(k).strip().lower() for k in raw_keys if str(k).strip()]
            else:
                keys = []
            if not keys:
                raise ValueError("Ação hotkey requer 'keys'.")
            pyautogui.hotkey(*keys)
            executed.append({"action": "hotkey", "keys": keys})

        elif act in {"press", "key"}:
            key = str(step.get("key") or "").strip().lower()
            if not key:
                raise ValueError("Ação press requer 'key'.")
            presses = max(1, min(20, int(step.get("presses", 1))))
            pyautogui.press(key, presses=presses)
            executed.append({"action": "press", "key": key, "presses": presses})

        elif act in {"type", "write"}:
            text = str(step.get("text") or "")
            if text.isascii() and len(text) <= 200:
                pyautogui.write(text, interval=float(step.get("interval", 0.02)))
            else:
                _paste_unicode_text(text)
            executed.append({"action": "type", "length": len(text)})

        elif act in {"move", "move_mouse"}:
            x = int(step["x"])
            y = int(step["y"])
            duration = max(0.0, min(5.0, float(step.get("duration", 0.2))))
            pyautogui.moveTo(x, y, duration=duration)
            executed.append({"action": "move", "x": x, "y": y})

        elif act == "click":
            x = int(step["x"]) if "x" in step and step["x"] is not None else None
            y = int(step["y"]) if "y" in step and step["y"] is not None else None
            button = str(step.get("button") or "left").lower()
            clicks = max(1, min(3, int(step.get("clicks", 1))))
            pyautogui.click(x=x, y=y, clicks=clicks, button=button)
            executed.append({"action": "click", "x": x, "y": y, "button": button, "clicks": clicks})

        elif act == "scroll":
            clicks = int(step.get("clicks", -300))
            x = int(step["x"]) if "x" in step and step["x"] is not None else None
            y = int(step["y"]) if "y" in step and step["y"] is not None else None
            pyautogui.scroll(clicks, x=x, y=y)
            executed.append({"action": "scroll", "clicks": clicks, "x": x, "y": y})

        elif act in {"wait", "sleep"}:
            secs = max(0.05, min(30.0, float(step.get("seconds", 1.0))))
            time.sleep(secs)
            executed.append({"action": "wait", "seconds": secs})

        elif act == "screenshot":
            ts = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
            name = str(step.get("filename") or f"screenshot_{ts}.png")
            safe_name = Path(name).name
            out_path = screenshot_dir / safe_name
            region = step.get("region")
            bbox = (
                tuple(int(v) for v in region)
                if isinstance(region, list) and len(region) == 4
                else None
            )
            img = ImageGrab.grab(bbox=bbox, all_screens=True)
            img.save(out_path, format="PNG")
            screenshots.append(str(out_path))
            executed.append(
                {
                    "action": "screenshot",
                    "path": str(out_path),
                    "width": img.width,
                    "height": img.height,
                }
            )
        else:
            raise ValueError(f"Ação GUI desconhecida: '{act}'.")

    active = gw.getActiveWindow()
    summary = {
        "mode": "gui",
        "executedCount": len(executed),
        "activeWindow": active.title if active else None,
        "screenshots": screenshots,
        "executed": executed,
    }
    logger.info("Modo gui concluído (%d ações)", len(executed))
    return truncate_output(json.dumps(summary, ensure_ascii=False, indent=2))


def execute_task(
    db: Any,
    task_id: str,
    task: dict[str, Any],
    workspace_dir: Path,
    logger: logging.Logger,
) -> None:
    """Executa uma tarefa capturada da fila e persiste done/error no Firestore."""
    doc_ref = db.collection("agent_queue").document(task_id)
    prompt = str(task.get("prompt") or "")
    raw_mode = str(task.get("mode") or "auto").strip().lower()
    source = str(task.get("source") or "mobile").strip().lower()
    require_agy = bool(task.get("requireAgy"))
    effective_mode = resolve_effective_mode(raw_mode, prompt)

    logger.info(
        "Processando tarefa %s (mode=%s->%s, source=%s, requireAgy=%s)",
        task_id,
        raw_mode,
        effective_mode,
        source,
        require_agy,
    )

    try:
        if source == "pc" or require_agy or raw_mode == "agy" or effective_mode == "agy":
            ensure_antigravity_open(workspace_dir, logger)
            update_device_status(db, online=True, logger=logger)

        if effective_mode == "agy":
            output = run_agy_task(prompt, workspace_dir, logger)
        elif effective_mode == "shell":
            output = run_shell_task(prompt, workspace_dir, logger)
        elif effective_mode == "gui":
            output = run_gui_task(prompt, workspace_dir, logger)
        else:
            raise ValueError(f"Modo inválido: {effective_mode}")

        doc_ref.update(
            {
                "status": "done",
                "output": output,
                "updatedAt": utc_now_iso(),
            }
        )
        logger.info("Tarefa %s concluída com sucesso.", task_id)
    except Exception as exc:
        err_msg = truncate_output(str(exc) or repr(exc), limit=20_000)
        logger.error("Erro na tarefa %s: %s", task_id, err_msg)
        doc_ref.update(
            {
                "status": "error",
                "error": err_msg,
                "updatedAt": utc_now_iso(),
            }
        )


def _handle_stop_signal(_signum: int, _frame: Any) -> None:
    global STOP_REQUESTED
    STOP_REQUESTED = True


def main() -> int:
    parser = argparse.ArgumentParser(description="Daemon local Windows do agente meu-treino")
    parser.add_argument("--check", action="store_true", help="Valida ambiente e sai sem iniciar o loop")
    parser.add_argument("--once", action="store_true", help="Envia um heartbeat, processa até 1 tarefa e sai")
    args = parser.parse_args()

    logger = setup_logging()
    sa_path = get_service_account_path()
    project_id = os.environ.get("FIREBASE_PROJECT_ID", "").strip() or DEFAULT_PROJECT_ID
    workspace_dir = get_workspace_dir()

    if args.check:
        info = {
            "projectId": project_id,
            "serviceAccountPath": str(sa_path),
            "serviceAccountExists": sa_path.is_file(),
            "workspaceDir": str(workspace_dir),
            "workspaceExists": workspace_dir.is_dir(),
            "antigravityDesktopExe": str(find_antigravity_desktop_exe() or ""),
            "agyCli": str(find_agy_cli() or ""),
            "agyRunning": is_agy_running(),
            "hostname": socket.gethostname(),
        }
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0

    db, firestore_mod = create_firestore_client(sa_path, project_id)

    signal.signal(signal.SIGINT, _handle_stop_signal)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_stop_signal)
    atexit.register(lambda: update_device_status(db, online=False, logger=logger))

    logger.info(
        "Daemon iniciado (projeto=%s, host=%s, workspace=%s)",
        project_id,
        socket.gethostname(),
        workspace_dir,
    )

    last_heartbeat = 0.0
    while not STOP_REQUESTED:
        now = time.monotonic()
        if now - last_heartbeat >= HEARTBEAT_INTERVAL_SEC:
            update_device_status(db, online=True, logger=logger)
            last_heartbeat = now

        claimed = claim_next_queued_task(db, firestore_mod, logger)
        if claimed:
            task_id, task_data = claimed
            execute_task(db, task_id, task_data, workspace_dir, logger)
            update_device_status(db, online=True, logger=logger)
            last_heartbeat = time.monotonic()

        if args.once:
            break
        time.sleep(QUEUE_POLL_INTERVAL_SEC)

    update_device_status(db, online=False, logger=logger)
    logger.info("Daemon encerrado.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
