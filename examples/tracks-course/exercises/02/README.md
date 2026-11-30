# Newest first

Sort the approved documents by `updated`, newest first. The input must not be changed.

```question
id: stable-input
prompt: Why does the function return a new list instead of sorting its argument?
answer: The caller's data stays as it was, so the function has no side effects.
explanation: |
  Sorting in place changes data the caller still uses. A copy keeps the function pure.
```
