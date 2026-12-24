# Still Stands

**When a medical study is withdrawn, Still Stands finds every AI answer that used it, works the answer out again, and shows what changed and why.**

[Try it now](https://gacaca6.github.io/still-stands/) (nothing to install) · [Watch the demo](https://youtu.be/ED7fuf8OtzI) (under 3 minutes) · [Run it yourself in Codespaces](https://codespaces.new/Gacaca6/still-stands) · Challenge 7, Show Your Work

![The answer about twin pregnancies, before and after the withdrawal](docs/changed.png)

## The problem

Medical studies get withdrawn, sometimes years after they are published. Answers built on them don't get the news. A [BMJ study from 2025](https://doi.org/10.1136/bmj-2024-082068) found 847 published reviews that had used withdrawn trials in their calculations. An AI agent that remembers its answers has the same problem: its memory stays confident after the evidence is gone.

## A real case

A 2017 review of six trials found that vaginal progesterone prevents early birth in twin pregnancies with a short cervix. One trial, El-Refaie, carried 70% of the weight. It was [withdrawn on 27 July 2021](https://doi.org/10.1007/s00404-021-06152-1). A second trial was withdrawn in 2024.

| | Risk ratio (95% interval) | What it says |
|---|---|---|
| First answer, 6 trials | 0.69 (0.51 to 0.93) | 31% fewer early births |
| After July 2021, 5 trials | 0.77 (0.48 to 1.24) | No clear difference |
| After July 2024, 4 trials | 0.80 (0.49 to 1.30) | No clear difference |

The first row matches the figure printed in the review. The last matches what the BMJ researchers worked out independently. The second case, ivermectin for COVID-19, moves from 0.49 to 0.62 after its withdrawal and also matches the published figures. That table was published after the withdrawal, so for that case we replay the order of events.

## Five agents, one memory

The agents never talk to each other. They only share a Meko datapack.

| Agent | What it does |
|---|---|
| Reader | A small AI (qwen2.5:1.5b) reads each trial's numbers. Code checks every number against the source row and refuses a misreading. |
| Analyst | Looks up the findings, checks that none is missing, and combines them into an answer. |
| Watcher | Checks every paper against its official Crossref and Retraction Watch record. |
| Corrector | Traces a withdrawn paper to every answer that used it, and works each one out again. |
| Checker | Checks the papers behind an answer that someone pastes in, by link or by title. It also reports papers it can't find and links that lead to a different paper. |

The AI never does the arithmetic and never writes a conclusion. In the run you see on the page it misread one trial of 18 (Fonseca, 9/13 instead of 3/11). The check caught it, the second reading was right, and the audit trail shows both.

## How it uses Meko

| Meko feature | What we use it for |
|---|---|
| Memory with metadata | Findings, answers, corrections and withdrawals, each linked to the ones it depends on |
| Collective memory (promoted) | House rules and lessons. When the Watcher finds a withdrawal, it teaches every agent not to use that paper. The Checker looks there first. |
| Conversations and decision traces | Every decision, with its reason and steps. The page's audit trail is read straight from them. |
| Call log | Proof. An answer says which findings it used, and the log shows which ones it really looked up. If the two disagree, we warn a person. |
| Artifacts | The audit report, saved after each step |
| Datapacks | A private workspace for each visitor |

Two things we learned while building:

- **Memory search can leave things out.** In our test it returned 0 of 70 matching memories when the wording was too different. That suits answering a question, but a missed memory here is a missed correction. So the Corrector reads the complete list and checks the count.
- **A correction can be interrupted.** The reason is saved before the new answer, so a rerun finishes the job without repeating it. A test cuts the power halfway to prove it.

## Run it

You need Linux, a Mac with Apple Silicon, or Windows with WSL, and [Node 24](https://nodejs.org) or newer.

```bash
git clone https://github.com/Gacaca6/still-stands
cd still-stands
npm start
```

The first start downloads Meko (about 150 MB) and checks it against its published checksum. Then open http://localhost:8080. No account, key or AI model is needed: the Reader's checked readings are saved in the project.

| Command | What it does |
|---|---|
| `bash start.sh test` | Runs every test against a real Meko |
| `bash start.sh read --pack mine` | Reads both papers again with the AI. Needs [Ollama](https://ollama.com) and `ollama pull qwen2.5:1.5b` |
| `bash start.sh next --pack mine`, then `correct` | Moves to the next withdrawal and corrects the answers |
| `bash start.sh report --pack mine` | Saves the audit report as `report.html` |

## What it can't do yet

- It recalculates the two cases in this project. For an answer you paste in, it checks the papers but doesn't redo the calculation.
- Figure 3 of the twins review is a picture, so we typed its rows out. The AI reads the typed rows.
- A paper named without a link is matched by its title and author. A title that was reworded or translated is reported as not found, so check it by hand. In our last check, 47 of 48 papers drawn at random (half of them withdrawn) were found by title, and none was matched to the wrong paper (`node tools/title-check.ts`).
- "Not withdrawn" doesn't mean a study is right.
- The hosted page replays a recorded run. Its paste box is live. To see the agents work live, run the project.
- **This is not medical advice.**

## What existed before

The code that combines trials (`app/src/stats`) comes from an earlier project of mine. Everything else, including the agents, the use of Meko, the page and the tests, was made for this hackathon. It was built with the help of Claude, an AI assistant.

## Sources

- Twins: Romero and others, 2017, [10.1002/uog.17397](https://doi.org/10.1002/uog.17397)
- Ivermectin: Hill and others, 2022, [10.1093/ofid/ofab645](https://doi.org/10.1093/ofid/ofab645)
- Withdrawals: [Crossref](https://www.crossref.org) with Retraction Watch data. Paper identifiers: [Europe PMC](https://europepmc.org).
- Fonts: Newsreader and IBM Plex Sans, under the [SIL Open Font License](app/web/FONTS.txt)

Code: [MIT licence](LICENSE).
