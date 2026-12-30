import json
import subprocess
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
CODE = "import sys; sys.path.insert(0, sys.argv[1]); from catena_tools.run_job import main; main(sys.argv[2])"


def _start(root):
    return subprocess.Popen([sys.executable, "-I", "-c", CODE, str(TOOLS), str(root)],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def _job(tmp_path, commands):
    root = tmp_path / "job"
    (root / "vault").mkdir(parents=True)
    (root / "commands.json").write_text(json.dumps(commands))
    return root


def test_reports_the_result_as_json_lines(tmp_path):
    root = _job(tmp_path, [{"argv": ["set-default", "nope"]}])
    p = _start(root)
    lines = [json.loads(ln) for ln in p.stdout]
    assert p.wait(20) == 0
    assert lines[-1]["type"] == "done"
    assert lines[-1]["result"]["ok"] is False and lines[-1]["result"]["error"]
    p.stdin.close()
    assert root.exists()


def test_closing_stdin_stops_the_job_and_deletes_its_folder(tmp_path):
    root = _job(tmp_path, [])
    keep = tmp_path / "keep.txt"
    keep.write_text("x")
    code = CODE.replace("; main(", "; import time; from catena_tools import job; job.run = lambda *a: time.sleep(60); main(")
    p = subprocess.Popen([sys.executable, "-I", "-c", code, str(TOOLS), str(root)], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    p.stdin.close()
    assert p.wait(20) == 1
    assert not root.exists() and keep.exists()


def test_a_folder_that_is_not_a_job_is_left_alone(tmp_path):
    (tmp_path / "f").write_text("x")
    p = _start(tmp_path)
    p.communicate(timeout=20)
    assert p.returncode == 1 and (tmp_path / "f").exists()
