from catena_tools.dictionary_index import IndexEntry
from catena_tools.dictionary_split import reflow, split_articles, article_id

def E(title, cat=None, num=None, parent=None, authors=("Doe, J.",)):
    return IndexEntry(title, cat, num, authors, 1, "1", None, parent)

def test_reflow():
    assert reflow(["one two ", "three.  ", "twenty-", "five here  "]) == ["one two three.", "twenty-five here"]

def test_article_id():
    taken = set()
    assert article_id("Zorbel", "PERSON", None, taken) == "zorbel-person"
    assert article_id("Zorbel", "PERSON", None, taken) == "zorbel-person-2"
    assert article_id("Day, Great", None, "1-2", taken) == "day-great-1-2"

PAGES = [
    "ZORBEL (PERSON) [Heb zrbl]. A man of Quillan (Gen 1:1).  \n———  \nA. Life  \nB. Name  \n———  \nA. Life  \nHe lived \nlong.  \n",
    "Bibliography  \nDoe, J. 1990. A Book.  \nJANE Q. DOE  \nQUILLAN (PLACE). A town.  \nMIDWAY (PERSON) [x]. Not indexed.  \nJ. ROE  \n",
]

def test_split_basic():
    r = split_articles(PAGES, [E("Zorbel", "PERSON"), E("Quillan", "PLACE")])
    z, q = r.articles[0], r.articles[1]
    assert z.id == "zorbel-person" and z.outline == ["A. Life", "B. Name"]
    assert z.blocks[0].text.startswith("ZORBEL (PERSON)")
    assert [(b.type, b.level, b.text) for b in z.blocks[1:]] == [("h", 1, "A. Life"), ("p", None, "He lived long.")]
    assert z.bibliography == ["Doe, J. 1990. A Book."]
    assert q.blocks[0].text == "QUILLAN (PLACE). A town."
    assert r.orphans == 1 and any(a.title == "Midway" for a in r.articles)

def test_signature_not_heading():
    r = split_articles(PAGES, [E("Zorbel", "PERSON"), E("Quillan", "PLACE")])
    assert all("JANE Q. DOE" not in b.text for a in r.articles for b in a.blocks)
    assert not any(a.title.upper().startswith("JANE") for a in r.articles)

def test_unmatched_becomes_stub():
    r = split_articles(PAGES, [E("Zorbel", "PERSON"), E("Nowhere", "PLACE"), E("Quillan", "PLACE")])
    stub = next(a for a in r.articles if a.title == "Nowhere")
    assert stub.stub and stub.blocks == [] and [e.title for e in r.unmatched] == ["Nowhere"]
    assert any(a.title == "Quillan" and not a.stub for a in r.articles)

def test_parts():
    pages = ["ZEPH, BOOK OF. Intro text.  \nFirst Zeph  \nPart one text.  \nA. ROE  \nSecond Zeph  \nPart two.  \nB. POE  \n"]
    idx = [E("Zeph, Book of", authors=()), E("First Zeph", parent="Zeph, Book of", authors=("Roe, A.",)),
           E("Second Zeph", parent="Zeph, Book of", authors=("Poe, B.",))]
    a = split_articles(pages, idx).articles[0]
    assert a.parts == ["First Zeph", "Second Zeph"] and a.authors == ["Roe, A.", "Poe, B."]
    assert ("h", 1, "First Zeph") in [(b.type, b.level, b.text) for b in a.blocks]


def test_long_article_beyond_400_paragraphs():
    filler = "".join(f"Filler paragraph {i}.  \n" for i in range(450))
    pages = ["ZORBEL (PERSON) [x]. Start.  \n" + filler + "QUILLAN (PLACE). A town.  \n"]
    r = split_articles(pages, [E("Zorbel", "PERSON"), E("Quillan", "PLACE")])
    assert [a.stub for a in r.articles] == [False, False] and r.unmatched == []
    assert len(r.articles[0].blocks) == 451


def test_lookahead_rejects_far_false_match():
    # "Quillan" is indexed before "Zorbel" but its only heading-like paragraph sits after Zorbel's real heading
    pages = ["ZORBEL (PERSON) [x]. Real.  \nMore.  \nQUILLAN (PLACE). Late.  \n"]
    r = split_articles(pages, [E("Quillan", "PLACE"), E("Zorbel", "PERSON")])
    # the look-ahead refuses it as a start, but the in-span heading is then attached to the stub
    by = {a.title: a for a in r.articles}
    assert r.unmatched == [] and not by["Quillan"].stub and r.orphans == 0
    assert [b.text for b in by["Zorbel"].blocks] == ["ZORBEL (PERSON) [x]. Real.", "More."]


def test_shared_heading_merges():
    pages = ["ZORBEL (PERSON) [x]. Both.  \nText.  \n"]
    idx = [E("Zorbel", "PERSON", "1-2", authors=("Doe, J.",)), E("Zorbel", "PERSON", "3", authors=("Roe, A.",))]
    r = split_articles(pages, idx)
    assert len(r.articles) == 1 and r.unmatched == []
    assert [(e.number, i) for e, i in r.merged] == [("3", r.articles[0].id)]
    assert r.articles[0].authors == ["Doe, J.", "Roe, A."]


def test_same_title_different_category_not_merged():
    pages = ["ZORBEL (PERSON) [x]. A man.  \nZORBEL (PLACE). A town.  \nQUILLAN (PLACE). Other.  \n"]
    r = split_articles(pages, [E("Zorbel", "PERSON"), E("Zorbel", "PLACE"), E("Quillan", "PLACE")])
    assert r.merged == [] and r.orphans == 0 and r.unmatched == []
    assert [a.id for a in r.articles] == ["zorbel-person", "zorbel-place", "quillan-place"]


def test_orphan_not_created_for_indexed_entry():
    # Zorbel/PLACE is indexed but out of order (a stub); its heading must not become an orphan
    pages = ["ZORBEL (PERSON) [x]. A man.  \nQUILLAN (PLACE). Other.  \nZORBEL (PLACE). A town.  \n"]
    r = split_articles(pages, [E("Zorbel", "PERSON"), E("Zorbel", "PLACE"), E("Quillan", "PLACE")])
    assert r.orphans == 0 and [a.id for a in r.articles] == ["zorbel-person", "zorbel-place", "quillan-place"]


def test_stub_heading_in_span_is_attached_to_the_stub():
    pages = ["ZORBEL (PERSON) [x]. A man.  \nQUILLAN (PLACE). Other.  \nZORBEL (PLACE). A town.  \nMore town.  \n"]
    r = split_articles(pages, [E("Zorbel", "PERSON"), E("Zorbel", "PLACE"), E("Quillan", "PLACE")])
    by = {a.id: a for a in r.articles}
    assert not by["zorbel-place"].stub and r.unmatched == []
    assert [b.text for b in by["zorbel-place"].blocks] == ["ZORBEL (PLACE). A town.", "More town."]
    assert [b.text for b in by["quillan-place"].blocks] == ["QUILLAN (PLACE). Other."]
    assert r.orphans == 0 and len(r.articles) == 3


def test_stub_defined_earlier_than_host_span_is_filled():
    # the stub entry precedes the entry whose span holds its heading
    pages = ["AARON (PERSON) [x]. A.  \nBETA (PLACE). B.  \nCEDAR (PLACE). C.  \nBETA (PERSON). Other beta.  \n"]
    r = split_articles(pages, [E("Aaron", "PERSON"), E("Beta", "PERSON"), E("Beta", "PLACE"), E("Cedar", "PLACE")])
    by = {a.id: a for a in r.articles}
    assert not by["beta-person"].stub and by["beta-person"].blocks[0].text.startswith("BETA (PERSON)")
    assert r.orphans == 0 and not any(a.stub for a in r.articles)


def test_dash_block_with_body_text_is_not_an_outline():
    long = "The site sits on a mound near the spring and was dug many times over many years. " * 3
    pages = ["ZORBEL (PERSON) [x]. Start.  \n———  \nA. Names  \n" + long + "  \nB. Place  \n" + long + "  \n———  \nMore text here.  \n"]
    a = split_articles(pages, [E("Zorbel", "PERSON")]).articles[0]
    assert a.outline == []
    texts = [b.text for b in a.blocks]
    assert "A. Names" in texts and "B. Place" in texts and texts.count(long.strip()) == 2


def test_unmarked_outline_at_top_moves_to_outline():
    pages = ["ZORBEL (PERSON) [x]. Start.  \nA. Names  \nB. Place  \nC. Digs  \n"
             "A. Names  \nBody one.  \nB. Place  \nBody two.  \nC. Digs  \nBody three.  \n"]
    a = split_articles(pages, [E("Zorbel", "PERSON")]).articles[0]
    assert a.outline == ["A. Names", "B. Place", "C. Digs"]
    assert [(b.type, b.text) for b in a.blocks[1:3]] == [("h", "A. Names"), ("p", "Body one.")]


def test_numbered_list_at_top_stays_in_body():
    pages = ["ZORBEL (PERSON) [x]. Several men.  \n1. A priest of Quillan.  \n2. A son of Midway.  \n3. A scribe at Roe.  \nMore.  \n"]
    a = split_articles(pages, [E("Zorbel", "PERSON")]).articles[0]
    assert a.outline == [] and len(a.blocks) == 5


def test_table_rows_become_one_table_block():
    long = "After the table the article goes on at length about the reigns and their sources in detail. " * 2
    pages = ["ZORBEL (PERSON) [x]. Start.  \nTable 1.  \nThe Kings  \nName  Years  \nSaul  40  \nDavid  40  \n" + long + "  \n"]
    a = split_articles(pages, [E("Zorbel", "PERSON")]).articles[0]
    t = a.blocks[1]
    assert (t.type, t.text) == ("table", "Table 1. The Kings")
    assert t.rows == [["Name", "Years"], ["Saul", "40"], ["David", "40"]]
    assert a.blocks[2].type == "p" and a.blocks[2].text == long.strip()


def test_fenced_outline_listing_a_part_title_is_still_the_outline():
    pages = ["ZEPH, BOOK OF. Intro.  \n———  \nA. Early  \nLater Zeph  \n———  \nA. Early  \nEarly text.  \nLater Zeph  \nPart text.  \n"
             "Bibliography  \nDoe, J. 1990. A Book.  \n"]
    idx = [E("Zeph, Book of", authors=()), E("Later Zeph", parent="Zeph, Book of"), E("Bibliography", parent="Zeph, Book of")]
    a = split_articles(pages, idx).articles[0]
    assert a.outline == ["A. Early", "Later Zeph"]
    assert a.parts == ["Later Zeph"]
    assert [(b.type, b.text) for b in a.blocks[1:]] == [("h", "A. Early"), ("p", "Early text."), ("h", "Later Zeph"), ("p", "Part text.")]
    assert a.bibliography == ["Doe, J. 1990. A Book."]


def test_dash_rule_inside_a_table_is_not_an_outline_fence():
    long = "After the table the article goes on at length about the strata and the digs in detail. " * 2
    pages = ["ZORBEL (PERSON) [x]. Start.  \nTable 1. Strata  \nA  B  \n———  \nC  D  \n" + long + "  \n———  \nTail.  \n"]
    a = split_articles(pages, [E("Zorbel", "PERSON")]).articles[0]
    assert a.outline == []
    assert a.blocks[1].rows == [["A", "B"], ["———"], ["C", "D"]]
    assert [b.text for b in a.blocks[2:]] == [long.strip(), "Tail."]
