def newest_first(documents):
    return sorted(documents, key=lambda document: document['updated'], reverse=True)
