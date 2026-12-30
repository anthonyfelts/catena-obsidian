from catena_tools.dom import block_location, iter_blocks, norm_for_match, parse_xhtml

XHTML = '<html xmlns="http://www.w3.org/1999/xhtml"><body><div><p>One</p><p>Rev.&nbsp;1:1 <span>is</span> here</p></div></body></html>'


def test_blocks_paths_and_text():
    blocks = list(iter_blocks(parse_xhtml(XHTML.encode())))
    assert [b.path for b in blocks] == ["/div/p[1]", "/div/p[2]"]
    assert blocks[1].text == "Rev.\u00a01:1 is here"


def test_location_inside_inline_element():
    b = list(iter_blocks(parse_xhtml(XHTML.encode())))[1]
    loc = block_location(b, 3, "OEBPS/x.xhtml", b.text.index("is"))
    assert (loc.path, loc.text_index, loc.offset) == ("/div/p[2]/span", 1, 0)
    after = block_location(b, 3, "OEBPS/x.xhtml", b.text.index("here"))
    assert (after.path, after.text_index, after.offset) == ("/div/p[2]", 2, 1)


def test_end_of_block_belongs_to_last_segment():
    b = list(iter_blocks(parse_xhtml(XHTML.encode())))[1]
    loc = block_location(b, 0, "x", len(b.text))
    assert (loc.path, loc.text_index, loc.offset) == ("/div/p[2]", 2, 5)


def test_malformed_xhtml_does_not_crash():
    body = parse_xhtml(b"<html><body><p>a &mdash; b<p>c</body></html>")
    assert [b.text for b in iter_blocks(body)] == ["a — b", "c"]


def test_same_tag_siblings_indexed_only_when_repeated():
    body = parse_xhtml(b"<html><body><div><p>a<i>x</i><i>y</i></p></div></body></html>")
    (b,) = list(iter_blocks(body))
    assert b.path == "/div/p"
    assert [s.path for s in b.segments] == ["/div/p", "/div/p/i[1]", "/div/p/i[2]"]


def test_comment_not_counted_as_element():
    body = parse_xhtml(b"<html><body><p><!--c--><b>x</b><b>y</b></p><p>z</p></body></html>")
    assert [b.path for b in iter_blocks(body)] == ["/p[1]", "/p[2]"]


def test_container_block_with_nested_block_is_skipped():
    body = parse_xhtml(b"<html><body><div>loose<p>in</p></div></body></html>")
    assert [b.text for b in iter_blocks(body)] == ["in"]


def test_norm_for_match_maps_back():
    s, m = norm_for_match("Rev. ﻿1:1")
    assert s == "Rev. 1:1" and m[s.index("1:1")] == 6


def test_norm_for_match_nbsp_and_zero_width():
    s, m = norm_for_match("a b​c d")
    assert s == "a bc d" and m == [0, 1, 2, 4, 5, 6][: len(s)]


def test_malformed_non_ascii_utf8_preserved():
    body = parse_xhtml("<html><body><p>café — x<p>y</body></html>".encode())
    assert [b.text for b in iter_blocks(body)] == ["café — x", "y"]


def test_entities_respect_declared_encoding():
    data = '<?xml version="1.0" encoding="iso-8859-1"?><html><body><p>a&nbsp;b é</p></body></html>'.encode("latin-1")
    (b,) = list(iter_blocks(parse_xhtml(data)))
    assert b.text == "a b é"


def test_entities_in_cdata_and_comments_untouched():
    data = b"<html><body><p>x<!-- &nbsp; --></p><script><![CDATA[a &nbsp; b]]></script></body></html>"
    body = parse_xhtml(data)
    (b,) = list(iter_blocks(body))
    assert b.text == "x"
    assert "&nbsp;" in body.xpath("string(.//*[local-name()='script'])")


def test_empty_input_raises_value_error():
    import pytest
    with pytest.raises(ValueError):
        parse_xhtml(b"")


def test_whitespace_tail_counts_as_text_node():
    body = parse_xhtml(b"<html><body><p>a<b>x</b>\n<i>y</i></p></body></html>")
    (b,) = list(iter_blocks(body))
    assert [(s.path, s.text_index) for s in b.segments] == [
        ("/p", 1), ("/p/b", 1), ("/p", 2), ("/p/i", 1)]


def test_block_paths_of_a_large_flat_file_are_quick():
    import time
    from catena_tools.dom import iter_blocks, parse_xhtml
    body = parse_xhtml(("<html><body>" + "<p>a <i>b</i> c</p><div>d</div>" * 6000 + "</body></html>").encode())
    t = time.perf_counter()
    blocks = list(iter_blocks(body))
    assert blocks[-2].path == "/p[6000]" and blocks[-1].path == "/div[6000]"
    assert blocks[-2].segments[1].path == "/p[6000]/i"
    assert time.perf_counter() - t < 3
