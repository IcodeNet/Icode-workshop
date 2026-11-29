# Course tracks: schema and validation

A course can offer the same lessons in several languages or stacks, called tracks. Concepts, theory and check questions are shared; each track has its own hands-on code and test runner. A course without a `tracks` key works exactly as before.

The engine reads and validates the declaration and the track folders (`workshop validate`). Learners still see the shared step folders only; choosing a track and running a track's code are not part of the workbench.

## Declaring tracks

`course.json#tracks` is a list of 1–20 tracks:

```json
{
  "schemaVersion": 1,
  "title": "Search labs",
  "tracks": [
    { "id": "node", "title": "Node.js", "language": "JavaScript", "runtime": "node" },
    { "id": "python", "title": "Python", "language": "Python", "runtime": "python", "testScript": "test:python" }
  ],
  "modules": [{ "id": "basics", "title": "Basics", "steps": ["01", "02", "08"] }]
}
```

| Field | Required | Rule |
| --- | --- | --- |
| `id` | yes | Lower-case letters, digits and hyphens, at most 32 characters, starting with a letter or digit. Device names such as `con` or `nul` are refused. The id names folders, so it never contains `.`, `/` or `\`. |
| `title` | yes | The label learners see, at most 60 characters, without control characters. |
| `language` | no | Display name of the language, at most 30 characters (for example `C#`, `Python`). |
| `runtime` | yes | The runtime adapter for the track's hands-on (`node`, `python`, or a registered adapter id). |
| `testScript` | no | A `package.json#scripts` name: the test runner of the track's hands-on (letters, digits, `:`, `_`, `-`, starting with a letter or digit). Without it, the runtime adapter runs the tests. |
| `description` | no | At most 300 characters. |
| `setup`, `doctor` | no | `package.json#scripts` names for track setup and checks. |
| `modules`, `steps` | no | Limit the track to these module ids or step ids. Without them, the track has every step. |
| `exclude` | no | Step ids the track leaves out. |
| `entitlement` | no | An opaque label (`[A-Za-z0-9._:-]{1,64}`) for access policies. |

Any other key is refused, so a typo fails validation instead of being ignored.

## Per-step code folders

For each track and step, the first matching rule wins:

1. The track leaves the step out (`modules`, `steps` or `exclude`): the step is not in the track.
2. `tracks/<track>/exercises/NN/` exists: a step of the track's own, with its own lesson, `lab.json`, `problem/` and `solution/`.
3. `exercises/NN/tracks/<track>/problem/` exists: track hands-on. The lesson (`README.md`, lesson fields of `lab.json`) is shared from `exercises/NN/`; the code is in `exercises/NN/tracks/<track>/problem/` and `solution/`.
4. `exercises/NN/problem/` exists: a shared step, the same code in every track.

```text
exercises/
  01/                       shared step
    README.md  lab.json  problem/  solution/
  02/                       one lesson, code per track
    README.md
    lab.json                lesson fields: title, description, media
    tracks/
      node/    lab.json  problem/  solution/
      python/  lab.json  problem/  solution/
tracks/
  python/exercises/08/      a step only the python track has
```

### Lab manifests

- **Shared step:** `exercises/NN/lab.json` applies as it is, in every track.
- **Track hands-on:** lesson fields come from `exercises/NN/lab.json`. Hands-on fields (`runtime`, `entry`, `testScript`, `testArgs`, `preview`, `app`, `browserTests`, `cloudEditor`, `testTab`, `tools`, `hooks`) come only from `exercises/NN/tracks/<track>/lab.json`, never from the shared file.
- **Track-own step:** `tracks/<track>/exercises/NN/lab.json`.

For track hands-on and track-own steps, `runtime` defaults to the track's `runtime` and `testScript` to the track's `testScript`. A step's own `lab.json` overrides both.

## Validation

`workshop validate` checks a course with tracks before anything else:

- the declaration (the rules above);
- folders under `exercises/NN/tracks/` or `tracks/` that name an undeclared track;
- references: a registered runtime adapter, the `setup`, `doctor` and `testScript` scripts in `package.json`, and `modules`, `steps` and `exclude` naming modules and steps that exist;
- gaps: a shared step folder (`exercises/NN`) the track includes but has no code for, or a step the track lists in `steps` or through `modules` that has no code for it, with the folders that fix it. A step that exists only as another track's own step is not a gap for a track that does not list it;
- contradictions: a step the track leaves out but has a folder for, or a step that is both track-own and track hands-on;
- per track and step: `problem/` and `solution/` both exist, both hold the entry file and the same test files, and every file the editor lists is text of at most 100,000 bytes (symlinks are refused);
- tracks with no steps, and steps no track provides.

`workshop validate --track <id>` limits the per-step checks to one track. `workshop validate --json` prints `{ valid, errors?, tracks, ... }` with each track's steps (`shared`, `track` or `own`), excluded steps and gaps. Tracks need the native layout (`exercises/NN`).
