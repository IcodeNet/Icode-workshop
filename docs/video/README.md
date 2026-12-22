# How Icode Workshop works: video

Two cuts of the same walkthrough, filmed in the real Workshop running the free [LangChain and LangGraph course](https://github.com/IcodeNet/langchain-langgraph-course).

| File | Length | Size | For |
|---|---|---|---|
| [workshop-how-it-works-90s.mp4](workshop-how-it-works-90s.mp4) | 1:24 | 7.8 MB | A quick look: a lesson beside your code, tests, reset and compare |
| [workshop-how-it-works-3min.mp4](workshop-how-it-works-3min.mp4) | 3:20 | 18.0 MB | The full tour, with every feature below |

Each cut has captions (the `.srt` file of the same name) and a chapter list (`-chapters.txt`). The thumbnail is [workshop-how-it-works-thumbnail.png](workshop-how-it-works-thumbnail.png).

## What the full tour shows

- **Starting it:** one command (`npm start`) on your own computer or in GitHub Codespaces, then picking a language track.
- **Finding your way:** the list of lessons, how far you have got, and "Next incomplete", which opens the first step you have not finished yet. Progress is saved on disk, in the course folder.
- **Reading a lesson:** concept, theory, check questions, the hands-on part and a recap, with diagrams that work offline and a copy button on every code block.
- **Check questions:** pick an answer and the Workshop marks it. A wrong answer goes on a review-again list, and the explanation opens once you are right.
- **The playground:** "Your code", your own copy of the starter (the incomplete code each exercise begins from), which you edit and save in the browser, with a files list and a project tree.
- **Tests:** every hands-on step starts with failing tests. The Workshop shows which checks failed and why, and a step is ticked off when they pass. The tests need no AI model and no network.
- **Resetting and getting work back:** reset your code to the starter. The Workshop asks first and keeps a backup, which "Restore a backup" brings back. The Saved tab keeps copies you can compare, pin or restore.
- **Comparing and copying:** your code, the starter, the solution or another step, side by side or in one view. "Copy link" gives a link that reopens the same comparison; it does not carry your code, so it shows your own work only on your computer.
- **Processes:** what is running, with a cancel button, and a list of everything the Workshop has started, each with a stop button.
- **Finishing:** export your progress as a file, open the finished page, and report a problem in a lesson from the step itself. This opens a GitHub issue form filled in with the step, track and versions; no issue is created until you submit it.

## How it was made

- **Voice:** Kokoro, an open text-to-speech model, using its British English female voice `bf_emma`. The voice is AI-generated.
- **Music:** "Inspired" by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0 (CC BY 4.0).
- **Filming:** Playwright (a browser-automation tool) in Chromium at 1920×1080. The data on screen is the course's fictional shop.
- **Sound:** mixed to −16 LUFS (a standard loudness level for online video).
