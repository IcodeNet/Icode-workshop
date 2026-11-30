from main import newest_first


def test_newest_first():
    documents = [{'id': 1, 'updated': '2026-01-01'}, {'id': 2, 'updated': '2026-03-01'}]
    assert [document['id'] for document in newest_first(documents)] == [2, 1]
    assert [document['id'] for document in documents] == [1, 2]
