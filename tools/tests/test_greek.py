from catena_tools.greek import bare, normalize, shard


def test_normalize():
    assert normalize("Βίβλος,") == normalize("βίβλος")
    assert normalize("καὶ") == normalize("καί")
    assert normalize("ἄμμον.¶").endswith("ν")
    assert normalize("πτωχός").endswith("σ")
    assert normalize("λόγος").endswith("σ")
    assert normalize("ΛΟΓΟΣ").endswith("σ")
    assert normalize("ΛΌΓΟΣ").endswith("σ")
    assert bare("ΛΟΓΟΣ") == "λογοσ"
    assert bare("ἀγάπη") == "αγαπη"


def test_shard():
    assert shard("ἀγάπη") == "alpha"
    assert shard("ωδη") == "omega"
    assert shard("abc") == "other"
