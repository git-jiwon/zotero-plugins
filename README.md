# Zotelier for Zotero, and ZotPoP

> Based on [JAEYOONSUNG/zotero-plugins](https://github.com/JAEYOONSUNG/zotero-plugins) by **Jae Yoon Sung**, under the MIT licence. The original commits are kept here under their author's name; the changes after them are maintained by [git-jiwon](https://github.com/git-jiwon).

Two plugins for Zotero on Windows and macOS, kept in one repository and used independently. 한국어 안내는 [WINDOWS.md](WINDOWS.md)에 있습니다.

| Plugin | What it does | Latest |
|---|---|---|
| **Zotelier** (Zotero 9 to 11) | A research workbench inside Zotero: impact factor, institution, citation and reading-time columns in the item list; your library, related papers, author tracking, journal metrics, annotations and a citation graph in one panel; and an assistant beside the PDF for figures, translation, words and questions. | [zotelier-0.62.4.xpi](https://github.com/git-jiwon/zotero-plugins/releases/download/zotelier-v0.62.4/zotelier-0.62.4.xpi) |
| **ZotPoP** (Zotero 7 to 11), a modified build | Search and import. Find papers by author, journal, title, keywords and years across several indexes, read citation counts and h-index-style metrics while you choose, and add the papers to your library. | [zotpop-0.58.7.xpi](https://github.com/git-jiwon/zotero-plugins/releases/download/zotpop-v0.58.7/zotpop-0.58.7.xpi) |

## Where they come from

**Zotelier is made from [Style Custom](https://github.com/JAEYOONSUNG/zotero-plugins) by Jae Yoon Sung, under the MIT licence.** The columns that put a journal's impact factor and the authors' institutions into Zotero's own list, the research panel and most of the code are Style Custom's. Style Custom in turn measured its features against the fifty of MuiseDestiny's [Ethereal Style](https://github.com/MuiseDestiny/zotero-style), an impact factor column among them ([the comparison](zotero-style-custom/docs/feature-parity.md)).

**ZotPoP is Jae Yoon Sung's plugin as well.** It keeps its name here; this is a modified build.

**Zotero Link**, the phone web app described further down, is also Jae Yoon Sung's. Its source is here unchanged, and the app is served from the original repository: [open it](https://jaeyoonsung.github.io/zotero-plugins/phone/).

What this repository adds:

- **Windows.** The build, the AI bridge and its installer, the shortcuts' names and the folders work on Windows as they do on macOS, and the AI bridge, Claude Code and Codex are installed from the settings with one press on both.
- **The PDF reader.** The assistant panel's eight tabs, answers beside the words you select, a figure's card under the pointer, a translation column with the figure captions set out by panel, layout translation, a dictionary, a citation's own card, infographics that are kept as highlights and notes, a conversation that can leave the paper aside, the same tools for the words of an answer, and reader tabs torn off into windows and put back.
- **The item list.** Columns that keep the width you give them and fit their content, a column for the corresponding author, citation counts in thousands, and ratings kept apart from other plugins' ★ tags.
- **Several computers.** Reading time and the AI's summaries, chats and translations can be kept the same on all your computers, through the WebDAV server Zotero syncs your attachments with or through a folder in Google Drive ([how it works](zotero-style-custom/README.md#the-same-records-on-your-other-computers)). Your PDFs can be kept in that folder too, with Zotero linking to them ([how it works](zotero-style-custom/README.md#pdfs-in-google-drive)). Both are off until you turn them on.
- **ZotPoP.** A university library's sign-in window and proxy, PDFs fetched for the selected papers without a search, and ZotPoP opened on the paper you selected.

Zotelier is an independent plugin. It is not made or endorsed by the Zotero project or by the authors named above.

## Coming from Style Custom

Install Zotelier while Style Custom is still there. It asks whether to turn Style Custom off, and starts when Style Custom has written its last records. Settings, reading records, conversations, summaries, saved views and the width, order and visibility of the columns carry on as they were, and the AI bridge needs no new installation.

Only one of the two can be on at a time, for both keep their settings and records in the same place. To go back, turn Zotelier off and Style Custom on under **Tools → Plugins**. Inside, the settings (`extensions.style-custom.*`), the files (`style-custom.json`, `style-custom-journals/`), the AI bridge's folder and the source folder keep the names Style Custom gave them. That is what lets everything carry over.

![The Zotero item list with Zotelier's columns: impact factor, citation count with a bar, reading status, the journal in its own colour, rating, reading time, file kinds, and the corresponding institution with its tier and flag](docs/images/library-columns.png)

The item list above is Zotero's own, with Zotelier's columns switched on. Some of its IFs, *Science* and *PNAS* among them, are a reader's own figures and do not ship with the plugin. Every picture on this page is of a demonstration library of well-known public papers; most were taken in Style Custom, and some show that name. Both plugins are available in English and Korean, and **English is the default**. Anyone who has already chosen a language keeps it. The language is set in each plugin (see **Language** below): English, 한국어, or Follow Zotero, which uses Korean only when Zotero itself is in Korean.

![The two buttons in the items toolbar: the ZotPoP magnifier and the Zotelier easel](docs/images/toolbar-icons.png)

## Install

1. Download the `.xpi` from the table above.
2. In Zotero, open **Tools → Plugins**.
3. Click the gear at the top right → **Install Plugin From File…** and choose the downloaded file.
4. Restart Zotero. The two buttons shown above appear in the items toolbar.

New versions install themselves. While Zotero is open, each plugin checks this repository's list of releases once a day, downloads a newer release, verifies it against the hash in that list and applies it without a restart; Zotero's own plugin updater reads the same list. The check can be turned off, and run by hand, in each plugin's preferences pane (ZotPoP → **Updates**; Zotelier → **Updates**). ZotPoP runs on Zotero 7 to 11; Zotelier loads on Zotero 9 to 11 (9.0–11.*). The two plugins never read the original repository's list, so a release there cannot replace what is installed from here.

### Worth entering at the start (all optional)

Everything works without these. They live in Settings → the plugin's page.

| Item | Effect | Where from |
|---|---|---|
| OpenAlex API key | Raises the daily allowance for citation counts, journal facts and author tracking about a hundredfold. With a key, Zotelier also looks up the citations of the rows you see in the item list on its own; without one it does not | [openalex.org](https://openalex.org), free |
| Contact email | Puts Crossref requests in its faster "polite pool". The address is also sent to OpenAlex (which no longer gives a speed benefit for it) and, from ZotPoP, to NCBI PubMed and to Unpaywall when a PDF is looked up on import. Each service records it. Zotelier has its own field and falls back to ZotPoP's address; with neither, nothing is sent | your own address |
| AI endpoint and model | Translation, summaries and paper comparison in Zotelier (its settings page). ZotPoP's abstract translation can use an endpoint too, but that has no settings page: enter it in Zotero's config editor (`extensions.zotpop.aiEndpoint`, `aiModel`, `aiKey`) | any OpenAI-compatible Chat Completions endpoint |
| Altmetric API key | Altmetric attention counts beside a paper's Bluesky, Hacker News and Wikipedia reception | [altmetric.com](https://www.altmetric.com) |
| easyScholar key, USPTO key | Further journal grades such as CAS; patents filed by followed authors | free keys from each service |

---

## ZotPoP

Open it from the **magnifier** button in the items toolbar or **Tools → ZotPoP — Find papers…**. Right-click a paper and choose **Zotelier → Search this paper in ZotPoP** to open it with the paper's title, authors and year already filled in.

![The ZotPoP search window: the result table with the citation metrics on the left](docs/images/zotpop-results.png)

### Searching

- **Sources**: a combined index (OpenAlex + Crossref + Europe PMC + arXiv), OpenAlex, Crossref, PubMed, Europe PMC, Semantic Scholar, arXiv, preprint servers (OSF Preprints, plus bioRxiv, medRxiv and other servers through Crossref and Europe PMC records), and Google Scholar (Scholar may ask for a CAPTCHA).
- **Criteria**: authors, journals (type a name, an ISO abbreviation such as *Nat Methods* or an acronym such as *PNAS* and pick from the list; several journals can be chosen at once), title words, keywords in any field, a year range, a maximum number of results (up to 2,000) and a sort order. Boolean expressions (`AND`, `OR`, `NOT`, parentheses, quoted phrases) are understood by OpenAlex, PubMed, Europe PMC, arXiv and the combined index. Crossref and OSF cannot evaluate them, so ZotPoP fetches a wider set and applies your expression to titles and abstracts afterwards (missing metadata limits coverage). Semantic Scholar refuses them and says so; Google Scholar reads the text as Google does.
- **The result table**: citations (with ▲/▼ against the previous year), citations per year (citations ÷ the current year minus the publication year, at least one, as Publish or Perish counts it: a paper from this year or last year divides by one), rank, authors, title, year, journal (in the journal's own colour), impact factor, a **소속** column with the institution's tier (T1 at an OpenAlex h-index of 2000 or more, T2 1400, T3 400, T4 below; the same cut-points as Zotelier), flag and name, DOI, whether a PDF is available and whether the paper is already in your library. Under each title the first and corresponding authors are named. The title column takes whatever width the other columns leave. Column widths and order are remembered.
- **Hover cards**: resting the pointer on a title, an institution, a journal or the authors opens a card with the full details — the whole title, journal, year and citations, every author, and each institution with its country, h-index band and the author it belongs to.
- **Filters**: a **필터** button sets rules that include or exclude by words (in any field or a chosen one), authors, journals, institutions, countries, document type, source, year range, citations, citations per year, impact factor, PDF availability and whether you already hold the paper — each with live counts. The filter box also takes a short syntax: `-word`, `"exact phrase"`, `journal:Cell`, `-author:Kim`, `inst:Harvard`, `country:KR`, `year:2018-2022`.
- **Citation metrics** (left): a histogram of publication years (long spans are grouped), the year-by-year citations of the whole result set, the paper count, total citations, h-index, g-index, hI,norm, hI,annual and hA-index, recomputed for whatever the filter leaves visible.
- **A paper's citations over time**: the detail card shows the citation count large with a ten-year sparkline. Clicking it opens the citations per year, this year against the last two, the change from the year before, the peak year, and how many citations arrived since you last looked at the paper (one OpenAlex request, cached for six hours). With Zotelier installed, selecting a paper also loads its reference list (one OpenAlex request, cached) for the 내 문헌 signals: whether it cites, or is cited by, papers in your library.
- **Abstract translation**: **번역** in the detail card translates the abstract (and, if ticked, the title) into the language you choose, through the installed *Translate for Zotero* plugin and the service already set up there; an OpenAI-compatible endpoint can be used instead.
- **Recent searches**: the last 30 searches that returned results are kept on disk with those results, so reopening one asks no API again; the same query run again replaces its earlier entry. A search that was stopped part-way is marked incomplete. **Pinned searches** stay at the top, are not removed by clearing the history, keep the results already seen, and show how many are new (**새 결과 n**) when you run them again; nothing runs in the background.

- **Rank by my library**: a button that, only when you press it, scores each result by how it is linked to the papers you hold (score = 3 × (papers of yours it cites + papers of yours that cite it) + shared references weighted by how specific each is, so a reference cited by nearly all your papers counts about 0). The list is sorted by that score, each row shows a breakdown chip (cites yours, cited by yours, shared references) and the held papers involved; results you already hold, or the other version of one, are flagged and left out of the ranking. It needs one OpenAlex lookup per 50 papers whose reference list is not yet known, held papers and results alike (Zotelier's stored lists count as known; lookups are cached for 30 days, so a second run asks almost nothing), can be cancelled, and sorts back when you press it again. Nothing runs unasked.

### Importing

Tick rows with the checkbox or the space bar and press **Add selected**. Metadata comes through Zotero's own translators and the PDF is attached when one can be fetched. Papers already in the library are skipped, and citation counts are written to the Extra field by default (untick the option to stop). **Preview** (P) shows the PDF inside the detail card, with page turning; no window opens. The table can be copied or saved as CSV.

### The author tab

The default author registry is **Combined (OpenAlex + ORCID)**: type a name, an ORCID iD or an OpenAlex ID, and people found in both are merged into one card; picking a card loads all their papers. Registries for ORCID alone and for Google Scholar are also offered. A name search that cannot tell namesakes apart asks you to pick the person (grouped by name form, co-authors and ids) before any metric is computed, and each paper can be put in or out afterwards. Each card has a **LinkedIn** button (the profile on the person's ORCID record, otherwise a LinkedIn search by name and institution; nothing is fetched from LinkedIn), and a profile summary read from ORCID. For a Scholar profile, its own *Cited by* table (All and Since) is shown on top, Scholar's counts are the default, and a note says how many of the profile's papers the figures are computed from and why they differ from other indexes. Google requires a signed-in account for Scholar *profile* search, so a profile lookup without one runs a Scholar *paper* search by the same name instead and says so in a banner.

### Keyboard

↑/↓ move, Space select, Enter open, ⌘F filter the results, ⌘A select all, Esc stop or close.

---

## Zotelier

Open it from the **panel** button in the items toolbar, **Tools → Zotelier → Research panel**, or a paper's right-click menu. The panel works as a floating window or docked into a Zotero tab (the button at its top right). ⌘/Ctrl K finds any feature by name.

### Columns in the item list

Installing adds columns to the item list, as in the picture at the top of this page: **IF** (a Journal Impact Factor for journals in your own JCR export or among the 100 publisher-page figures that ship, else one you typed in Extra or looked up with your own easyScholar key; every other journal has OpenAlex's 2-year mean citedness here, grey and marked **~**: a different figure, usually near the JIF, and far below it for journals that also print much news, comment or meeting abstracts, such as *Nature*, *Science* and *The Lancet*. It needs no account, and the **OA 2-yr mean citedness** column has it for every journal), **Cited count** with a bar against the library's most-cited paper, **Status** (unread, reading, read) with a half-filled circle while a paper is being read, **Journal** as a mark in the journal's own colour, **Rating** as stars you can click, **Read time** recorded from the PDF reader, **Files** (PDF, supplementary, duplicates), and **Corresponding institution** with its tier and country flag. Patents and theses are labelled as such. Right-click → **Switch to custom columns** turns them on together; the column header's own menu shows or hides each one. **Double-click a column's right edge** to fit that column to its content, as in a spreadsheet.

Beyond the columns themselves:

- **⋯ column** — a narrow column at the right whose button opens the same menu as a right-click on that row (it opens a menu, never a window).
- **Hover tint and outline** — the column under the pointer is tinted and the cell itself outlined, in both the body and the header; it can be switched off under Settings → Columns (*hoverColumn*).
- **Status menu** — click the status cell of a row that is already selected to choose **Unread / Reading / Done**; the choice is written as the Zotero tags `/unread`, `/reading` or `/done`, to every selected paper. An automatic `/unread` tag (type 1, e.g. from an import) no longer hides recorded reading time: with 30 seconds or more recorded the paper shows as reading, and the cell's tooltip says why. A `/unread` you chose yourself still wins.
- **Column-specific right-click actions** — right-click a cell and the actions for *that* column come first, above Zotero's own menu: journal metrics, filter the list by this journal, copy the journal name; refresh the IF or the citations; the status and rating choices; add or remove a tag; open or find the PDF; follow an author or copy an institution; edit or copy the field's value.
- **Marked figures** — an IF shown grey with **~** is OpenAlex's 2-year mean citedness, for a journal whose impact factor is not known (the tooltip names the figure and the day it was checked). In the ordinary ink, **~** means that the IF belongs to the *successor* journal of one that was renamed (the tooltip names it; for a paper older than the rename the cell is left blank, unless you typed an IF in Extra). A citation count shown grey with **~** is a *legacy* value from an old cache with no date or source: it is left out of sorting and of the panel's totals until a refresh (right-click → Refresh citations, which also finds papers without a DOI when title, year and first author match exactly) replaces it. When you start a citation refresh yourself and *Citations in Extra* is on, an existing `Citations:` line in Extra is corrected in the same refresh (one transaction, no Date Modified change).

### The right-click menu (item → Zotelier)

Reading status and rating; search this paper in ZotPoP; related papers; follow the senior author; copy in a citation style; open the citation graph; refresh citations and journal metrics; check retractions and open access; fill the gaps (subject, h-index and open-access facts from OpenAlex); look up citations for the whole library.

### Tabs

**Library** — the whole library or the selection or a collection, one card per paper: the title, then the journal in its own colour, the year and the authors. Search by title, author or tag. **상세 필터** builds rules that include or exclude by words, type, tags, reading status, rating, year, collections, journals (found by full name, abbreviation or acronym), impact factor, citations, and whether a paper has a PDF, annotations or notes; the search box understands `-word`, `"phrase"`, `저자:…`, `저널:…` and `연도:2018-2022`. Chips for each kind (papers, preprints, theses, books, patents, datasets). Pick papers to link as related or send to the comparison table.

![The Library tab](docs/images/style-custom-explore.png)

**Related papers** — for one paper, the papers that cite it, the works it cites, and papers close to it in subject, from OpenAlex, in three groups. A paper you do not hold can be found or imported through ZotPoP from its row. **주변 보기** on any row (and a one-line summary for the paper itself) shows what happened around a paper: corrections, retractions and expressions of concern with their dates (Crossref, including Retraction Watch, and Europe PMC), comment counts, a PubPeer link, and its reception on Bluesky, Hacker News and Wikipedia (Altmetric counts too if you enter your own Altmetric key).

**Authors** — the authors of a paper with their recent work, affiliation, h-index and topics. The list of followed authors shows each person's photo (from Wikidata, where there is one), and their institution with its tier and country flag. **Follow** someone and the check you start (**Check all at once**, or **Fill the gaps** in the right-click menu; nothing runs unasked) reports their new papers, moves between institutions, first-time coauthors and, with a USPTO key, patent filings. The right-click entry **Follow the senior author** opens the last-listed author directly. Each followed person's page also has a **relationship graph** (who they publish with, drawn from the papers already held, no request) and the full **Papers** list: every work OpenAlex has for them, 50 per page with *More*, asked for when you open the person or press *Refresh* and kept for 30 days. News is shown 50 unseen papers per author and stored up to 200, so papers you have not marked seen are not lost when the display is capped. A paper can appear once only: the same OpenAlex record, an *Angewandte Chemie* / *International Edition* twin, or a preprint beside its journal version are merged (the journal version stays and notes the preprint). Stored news is **re-classified every time Zotero starts**, with no request: a paper whose recorded institutions match none of the person's places (a likely namesake) moves to *Needs checking*, and one swept before this check existed, with nothing to judge by, is marked *unclassified* until the next check judges it.

**Journal metrics** — journals browsed as **groups → categories → journals**. With the build as published this is OpenAlex's own classification (26 fields, 252 subfields, 88,733 journals), each journal with OpenAlex's 2-year mean citedness, marked as an estimate and never as a JIF. The **Official JCR** view (Clarivate's groups, categories, JIF, rank, quartile and percentile) appears only when you put your own JCR export in `style-custom-journals/` in the Zotero data folder. **Browse by OpenAlex subject** switches to the stored registry of 89,510 journals filtered by domain › field › subfield, for the journals in your library or all of them; ranks and quartiles there compare OpenAlex's 2-year mean citedness and are not JCR ranks, and the IF beside it is given only for journals with an official figure or one of your own.

![The Journal metrics tab: the journals of one JCR category](docs/images/style-custom-journals.png)

**Annotations** — the highlights and notes of the selected PDFs on one screen. Filter by colour; select several to recolour them, merge them, or turn them into a note with links back to the source. A memo can be written on any annotation in place.

![The Annotations tab](docs/images/style-custom-annotations.png)

**Citation graph** — the papers in your library as a graph: citation links, related-item links, shared tags or shared authors. Nodes take their journal's colour; hovering brings a paper's neighbourhood forward.

![The Citation graph tab](docs/images/style-custom-graph.png)

**Collections** — the collection tree with a bar for what each one holds; hide empty collections, search by name.

![The Collections tab](docs/images/style-custom-collections.png)

**Reading progress** — time and pages read in the PDF reader are recorded automatically. A page map shows which pages were read and for how long; unread papers can be picked out.

**Notes, backlinks, attachment preview, nested tags, canvas, comparison, tabs, view groups, translation · AI, appearance** — write notes and send them to the trash, see the notes that point at a paper, preview attachments, browse tags as a hierarchy, arrange papers on a free canvas, compare several papers in a table (the AI reads their claims and points of contention), tidy open tabs, keep saved sets of views, translate and summarise, and set the panel's and the list's colours and fonts.

### Language

English is the default in both plugins; a preference that was never set, or holds an unknown value, is English. Each choice is named in its own language so it can be found whichever one is showing: **English**, **한국어**, and **Follow Zotero / Zotero 언어 따르기**.

| Plugin | Where | When it applies |
|---|---|---|
| ZotPoP | Search window → **View** menu → *Language / 언어*; also Settings → ZotPoP → *Language / 언어* | The View menu reopens the search window in the new language at once (the last search comes back from history); if a search or import is running it applies the next time the window opens. The Tools menu entry and toolbar tooltip change when Zotero restarts. |
| Zotelier | **Style editor** tab (the sidebar's last entry) → *Language / 언어*, a three-way switch at the top; also Settings → Zotelier → Menus and design | The panel is re-said at once. Item-list column names and the right-click menu change when Zotero restarts. |

Numbers, dates, times and plurals follow the chosen language ("1 paper", "2 papers"), not the operating system's. Titles, journal names, tags, memos and author names are your data and are never translated.

### Settings

Settings → Zotelier, in twelve categories (Columns, Views and panels, Reader and annotations, Sidebar and tabs, Tags, Collections, Menus and design, Reading record, Sync, Citations and IF, Translate·AI, Updates). A **Start here** block at the top lists what is still blank. **Turn off suggestions** takes it away, and **Suggest blank settings** under Menus and design brings it back. Column display, when citations are looked up, reading records, journal colours, AI prompts and the language are all here, each with an explanation.

### Self-check

Runs only when `extensions.style-custom.selfCheck` is set (it then clears itself): up to 67 checks, 60 by default, against the real library; the report is written to `<Zotero data folder>/style-custom-selfcheck.json`. No window is opened. One of them lays out every tab of the panel in Zotero itself, at the panel's real size and in both densities, and lists anything that overflows its box, wraps where it should not or overlaps other text in `style-custom-layout.json`.

---

## Zotero Link (Mobile Web App)

Jae Yoon Sung's installable web app (**<https://jaeyoonsung.github.io/zotero-plugins/phone/>**, served from the original repository) for reading, highlighting, translating, and listening to your Zotero library on iPhone, iPad, Android, or desktop — **with no app store and no backend server**. Full documentation is in **[docs/phone/README.md](docs/phone/README.md)**.

**Anyone can use the same link independently.** GitHub Pages serves only the empty static app; API keys, OAuth tokens, paper records, PDFs, and cached translations stay in each user's own browser storage (`localStorage` / `IndexedDB`, scoped to `jaeyoonsung.github.io`) and talk directly to `api.zotero.org` (and, for linked files, your own Dropbox or Google Drive; live machine translation sends translated paragraphs directly to Google Translate / MyMemory or your optional Gemini/OpenAI key).

| Library | Article reader & highlights | Split-view translation |
| :---: | :---: | :---: |
| <img src="docs/images/zoterolink-library.png" alt="Zotero Link library screen" width="240"> | <img src="docs/images/zoterolink-read-marks.png" alt="Mobile article reader with highlight and 8-colour Zotero annotation bar" width="240"> | <img src="docs/images/zoterolink-translate-stack.png" alt="Top/Bottom split-view translation on a phone" width="240"> |

![Side-by-side split-view translation on an iPad](docs/images/zoterolink-translate-ipad.png)

### Key features

- **One-step Zotero setup**: create a private key at [zotero.org/settings/keys/new](https://www.zotero.org/settings/keys/new) with **Allow library access**, **Allow notes access**, and **Allow write access** enabled (leave Group permissions as `None`). Paste the key alone — your numeric User ID is detected automatically. Live **Read & write** status and inline key editing live in **Settings → Zotero**.
- **Zotero Cloud, Dropbox & Google Drive**: PDFs stored in Zotero Cloud open immediately with no extra setup. Linked-file libraries (ZotMoov / Attanger / ZotFile) connect directly from the phone to **Dropbox** (PKCE) and/or **Google Drive** (zero-secret token flow or optional Client Secret for automatic offline refresh), with automatic fallback if both are connected.
- **Mobile article reader & original PDF**: toggle between reflowed single-column reading (`Read`) and full `pdf.js` pages (`PDF`), complete with figure/table/reference/outline navigation, Light/Dark/Night/Sepia themes, and offline PDF caching.
- **Native Zotero highlights & underlines**: draw highlights, underlines, and memos in all 8 Zotero colours in **both** `Read` and `PDF` modes. Annotations sync back to desktop Zotero automatically in standard PDF coordinates and queue safely when offline.
- **Split-view bilingual translation**: switch between **Top / Bottom** (draggable divider with snap detents, default on phones), **Side by side** (default on iPads), and **By paragraph** interleaved cards. Automatically reuses saved Zotero desktop translation notes offline, includes zero-setup free auto-translation with scientific term protection (`Fig. 2A`, `Table S1`, `[1–5]`), and supports optional **Gemini** (`AIza…`) or **OpenAI** (`sk-…`) API keys.
- **Read aloud, driving mode & Mac-baked audiobooks**: strips boilerplate, running heads, captions, references, and inline citation numbers before speaking; includes Driving Mode (`mediaSession` car/lock-screen controls) and plays pre-rendered Supertonic `.m4b` audiobooks (+ `library.json` journal metrics) — streamed from Dropbox or downloaded/cached from Google Drive.
- **English & Korean UI**: matches your device language automatically or switches in **Settings → App → Language**.
- **Add to iOS Home Screen**: in Safari open **Settings → Home Screen app → Carry the key too**, then **Share → Add to Home Screen** (installs as **Zotero Link**). *Never share a URL with `#k=...` appended — always share the clean base address `https://jaeyoonsung.github.io/zotero-plugins/phone/`.*

---

## Data sources

| Source | Used for |
|---|---|
| Publishers' own metrics pages (100 journals, each record naming page and date) | Journal Impact Factor for those journals |
| Your own Clarivate JCR export, if you supply one | Journal Impact Factor, quartile, category, rank; not shipped |
| OpenAlex | Citation counts, authors and institutions, journal profiles, 2-year mean citedness (not a JIF) and subject classification, related papers |
| Crossref, Europe PMC, PubMed, Semantic Scholar, arXiv, OSF Preprints (bioRxiv and medRxiv through Crossref and Europe PMC) | ZotPoP search, citation cross-checks |
| Unpaywall | Open-access PDF lookup when ZotPoP imports a paper (your contact email is sent) |
| ORCID public API | ZotPoP's author registry, the LinkedIn button and the profile summary; Zotelier's LinkedIn button |
| Wikidata | Author photos, found by ORCID iD |
| Google Scholar | Scholar search and author profiles |
| USPTO Open Data Portal | Patents of followed authors (key required) |
| Crossref updates (with Retraction Watch), Europe PMC comments and corrections | Corrections, retractions and expressions of concern around a paper |
| Bluesky, Hacker News, Wikipedia (public search) | A paper's reception, asked only when you open it |
| Altmetric | Attention counts (your own key, optional) |
| Translate for Zotero (if installed) | Abstract translation in ZotPoP, through the service you set up there |
| Zotero Web API v3 (`api.zotero.org`) | Zotero Link mobile library sync, PDF downloads (Zotero Cloud), annotations, notes, and key-permission check |
| Dropbox API / Google Drive API v3 | Optional direct-from-phone access to linked-file PDFs, Mac-baked `.m4b` audiobooks, and `library.json` in Zotero Link |
| Google Translate / MyMemory / optional Gemini or OpenAI API | Split-view paper translation in Zotero Link (all called directly from the browser; saved Zotero translation notes are reused offline first) |

API keys are sent only to the service they belong to. The contact email goes only to the services named in the table at the top (Crossref, OpenAlex, PubMed, Unpaywall). Both are sent only if you entered them yourself.

## Development

```
# tests, in each directory
node --test --test-force-exit test/*.test.mjs
cd zotero-style-custom && node --test --test-force-exit test/*.test.mjs
node --test docs/phone/test/*.test.mjs

# build
npm run build                                         # build/zotpop-<version>.xpi
cd zotero-style-custom && npm run build               # build/zotelier-<version>.xpi
```

A release is one command, on Windows and on macOS: `node scripts/release.mjs zotelier` or `node scripts/release.mjs zotpop`. It checks that the tree is clean and continues the main branch, builds, publishes the `.xpi` on GitHub, downloads it again to compare its hash, and only then points the update list and this page at it. With `--dry-run` it publishes nothing and says what it would do.

On Windows (build, the local Claude / Codex bridge, the Gyeongsang National University library proxy), see [WINDOWS.md](WINDOWS.md).

Zotelier's reference is [zotero-style-custom/README.md](zotero-style-custom/README.md), and Zotero Link's full mobile guide is [docs/phone/README.md](docs/phone/README.md).

## Licence

The code is under the [MIT licence](LICENSE): Style Custom, ZotPoP and Zotero Link are copyright Jae Yoon Sung, and the changes made in this repository are copyright git-jiwon. Both notices stay with every copy.

The journal figures the plugins carry are not the author's to license, so they
are stated separately. What ships is built from OpenAlex, which releases its
data into the public domain under CC0 1.0, plus a hundred impact factors read
from publishers' own metrics pages, each record naming the page and the date.
The two-year mean citedness that OpenAlex publishes follows the same formula as
the Journal Impact Factor over an open citation graph; it is a different figure.
The plugins name it as OpenAlex's, and where Zotelier's IF column has it, for a
journal whose impact factor is not known, it is grey and marked "~".

Journal Citation Reports figures are licensed to their subscriber, so they are
not distributed here at all. A reader who holds an entitlement puts their own
export in `style-custom-journals/` (Zotelier) or `zotpop/journals/`
(ZotPoP) in the Zotero data directory; the plugin reads it from there and
prefers it over the figures above. Both preference panes show which of the two
is in use and open the folder.

Third-party notices are in each directory's `LICENSES.md`.
