from main import Document


def test_approved_property():
    assert Document(1, 'approved').approved is True
    assert Document(2, 'draft').approved is False
