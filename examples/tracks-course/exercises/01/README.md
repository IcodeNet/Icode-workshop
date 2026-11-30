# Approved documents only

A retrieval pipeline returns only documents whose status is `approved`.

Open `index.mjs`, implement `approvedOnly` and run the tests.

```question
id: why-filter-first
prompt: Why does the filter run before ranking?
options:
  - Ranking is faster on fewer documents
  - An unapproved document must never reach the ranked results
answer: An unapproved document must never reach the ranked results
explanation: |
  Trust is a property of the candidate set. Ranking only orders what the filter lets through.
```
