import pytest

from catena_tools.__main__ import main
from catena_tools.manifest import write_json_atomic


def _vault(tmp_path, name):
    v = tmp_path / name / "my vault"
    write_json_atomic(v / "_system" / "settings.json", {})
    return v


def test_no_vault_is_an_error(capsys):
    with pytest.raises(SystemExit, match="which vault"):
        main(["verify"])


def test_missing_vault_folder_is_an_error(tmp_path):
    with pytest.raises(SystemExit, match="not found"):
        main(["verify", "--vault", str(tmp_path / "typo")])


def test_option_beats_environment_beats_saved_file(tmp_path, monkeypatch):
    from types import SimpleNamespace

    from catena_tools import __main__ as cli
    a, b, c = (_vault(tmp_path, n) for n in "abc")
    saved = tmp_path / "saved"
    saved.write_text(f"{c}\n", encoding="utf-8")
    monkeypatch.setattr(cli, "VAULT_FILE", saved)
    assert cli._roots(SimpleNamespace(vault=None)) == (c, c.parent)
    monkeypatch.setenv("CATENA_VAULT", str(b))
    assert cli._roots(SimpleNamespace(vault=None)) == (b, b.parent)
    assert cli._roots(SimpleNamespace(vault=str(a))) == (a, a.parent)
