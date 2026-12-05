# Desk Pet

Your own pet, cut out of a real photo, living on your Windows desktop. It walks along
the bottom of the screen, talks in speech bubbles, throws out jokes and advice while
you work, catches files you drag onto it, and answers with Claude.

## New in 1.11

- **Moving pictures.** Every pose can now have a moving version next to its photo: a looping
  animated WebP, GIF or PNG (APNG) in which the pet breathes, blinks, flicks its tail, talks,
  dozes… Add one with **+ moving** under a pose in Settings → *How it looks*; **×** takes it off.
  The pet plays the moving one when there is one, and the photo otherwise. *Use the moving
  pictures* turns them all off at once (for a slow PC, or if you prefer the photos). They are
  kept as files in `%APPDATA%\Desk Pet\motion\`, not in the settings, and character packs carry
  them (`"motion"` in `pack.json`; older versions ignore it and use the photos).
- **Smoother, more alive movement.** Poses fade into each other instead of popping. It speeds up
  and slows down instead of starting and stopping dead, slows before an edge, turns round
  instead of flipping, and its stride follows the ground it covers. Landings squash and wobble
  back, hops stretch and squash, and it leans as it sets off. Carried, it hangs from where you
  hold it and swings behind the way you move — and let go while moving, it is **thrown**: it
  flies, bounces off the side of the screen, lands with a little bounce and skids to a stop.
  Falling, it shows its *Surprised* pose.

## New in 1.10

- **Drawing, clips and poses from one photo are gone.** The pet no longer makes pictures or
  videos, and Desk Pet no longer starts ComfyUI. Settings → *Its hands* is gone with them, and
  so is *From one photo…*; filling the poses from a **pose sheet** stays. The old drawing
  settings are cleared from `store.json` on first start, and a ComfyUI that an older version
  started is still stopped when Desk Pet quits. Asked for a picture, the pet now says it cannot.
- **How it moves.** Settings → *How it looks* → *How it moves*: **Walks around** (as before),
  **Stays nearby** (a short stretch either side of where you put it), or **Stays in place** — no
  walking, but it still breathes, looks around, reacts and talks. Drag it anywhere and that
  becomes its spot. Also in the right-click menu (*Stay right here* / *Walk around again*) and
  in the tray (*How it moves*).
- **Chat look.** Five looks for the chat panel, the speech bubble and the menu: **Paper** (the
  warm, ruled-paper default), **Night** (dark), **Pastel**, **Ocean** and **Mono** (plain black
  on white). Pick one in Settings → *How it looks* → *Chat look*, or with the palette button at
  the top of the chat.

## New in 1.9

- **Reminders.** Just say it or type it: *“ingatkan aku jam 3 sore rapat”*, *“ingetin 30 menit lagi
  angkat jemuran”*, *“remind me tomorrow at 9am to call Rina”*, *“setiap hari jam 21.00 minum obat”*,
  or the short form `/ingat 10m minum air`. The pet reads the time itself, so it works offline and on
  a small local model; anything it cannot read goes to the AI, which can set one too. When it is time
  the pet wakes up, says it, and Windows shows a notification. Click the bubble for ten more minutes.
  A reminder missed while the PC was off or asleep goes off as soon as it is back, marked as missed.
  `/ingat` alone lists what is coming up; Settings → *Reminders and focus* lists them too, with ×
  to delete and a form to add one by date and time.
- **A focus timer.** `/fokus 25` (or *“fokus 50 menit nulis laporan”*, or the tray, or right-click →
  *Focus for 25 minutes*) starts a session: a countdown sits over the pet's head and it keeps its
  idle chatter to itself until the time is up, then tells you to take a short break. `/fokus stop`
  ends it early. Both lengths are in Settings.
- **Character packs.** A whole character in one `.pawpack` file — name, personality, voice choice,
  topics it steers away from, and every pose. Settings → *Character packs* → **Save mine as a pack…**
  to share yours, **Install a pack…** to add one someone shared, **Use** to put it on. The character
  you had is kept, so **Switch back** undoes it. A pack carries no code, no keys and no other settings,
  and every picture in it is checked to really be a picture. The format is described at the top of
  `packs.js`.
- **Topics it steers away from**, one per line, under *Character packs*.
- **Fixes.** Settings now says when Windows keeps the push-to-talk shortcut for another app (it always
  claimed it worked). The OpenAI key needed for hearing you through the cloud can be entered under
  *Its ears* when the voice is ElevenLabs or local — before, its field was hidden. The workshop no
  longer reads backup copies of the project (`backup-1.7\`, `.zip` files) or `.github\`. A reply's
  mood word no longer flashes in the bubble while it streams in.
- **Every pose from one photo works again when another ComfyUI is running** (1.9.1). If a ComfyUI that
  another program started (ComfyUI Desktop, say) already holds the port and does not have the models
  picked under *Its hands*, Desk Pet leaves it alone, starts its own ComfyUI on the next free port and
  moves its address there. When ComfyUI does turn a job down, the reason now says which model file it
  did not have, instead of `prompt_outputs_failed_validation`; and the files are checked before the
  nine poses start, so one clear message replaces nine identical failures.
- **Tests and automatic builds.** `npm test` runs the test suite (Node only, nothing to install).
  On GitHub every pull request runs it, and *Actions → Windows build → Run workflow* builds the
  installer and the portable `.exe`; pushing a `v…` tag also makes a release with both attached.

## New in 1.8

- **An error log.** Every crash, uncaught error and window that fails to load is written to
  `logs\errors.log` beside your settings, with the time and the version. If something breaks,
  send that file along with what you were doing.
- **Usage counts you can switch on.** Settings → *Help make it better* → *Count how I use it,
  on this PC only*. Off until you turn it on. Per day it counts the minutes the pet was out while
  you were at the PC, and how many chats, voice turns, voice chats, pets, files, drawings and clips.
  Never what you said, typed or sent, and nothing is sent anywhere: *Copy the summary* puts the
  counts on the clipboard so you can paste them to the developer yourself. *Delete the counts*
  starts over. The counts live in `stats.json`.

## New in 1.7

- **Every pose from one picture.** Settings → *How it looks* → **From one photo…** has ComfyUI
  redraw your pet in all nine poses (Resting, Walking, Thinking, Talking, Sleeping, Excited,
  Happy, Sad, Surprised); **From a pose sheet…** cuts a picture that already holds several poses
  into sprites. Either way you check them in a grid and pick the slot for each before anything
  changes. See *Filling every pose at once* below.
- **Short clips are back.** Settings → *Its hands* → *Let it make short clips* (WAN 2.2 TI2V 5B).
  Ask for one in the chat, or type `/video` and what should happen. A clip takes minutes; it
  plays in the chat panel with a *Save the clip* button. WAN files that had been picked in the
  FLUX slots are moved to the clip settings by themselves.
- Everything from 1.5.2 is still here: the moods, voice chat, the bond, memory, Bahasa
  Indonesia, and the local servers starting with the pet.

## New in 1.5.2

- **Everything is on when the pet is.** Desk Pet now starts Ollama itself (hidden) if nothing
  is answering, loads the model into the GPU straight away, and keeps it loaded — so the first
  message is answered at once instead of after a long cold start, or "is Ollama running?".
  If the server stops mid-chat it is started again and the message is asked once more.
  ComfyUI is started the same way when drawing is on: its `run_nvidia_gpu.bat` is found on
  your drives the first time, or pick it in Settings → *Its hands*. LM Studio (port 1234) is
  started with `lms server start`.
- What Desk Pet started, it stops when you quit it, and it lets go of the model so games get
  the GPU back. Servers you started yourself are left alone. Switch it off in Settings →
  *Windows*. What happens is written to `logs\services.log` in the app folder.
- Fixed: local models that write the mood as `<happy>` instead of `<mood>happy</mood>`
  showed the tag in the chat; the GPU was not always freed for drawing when the address said
  `localhost`.

## New in 1.5.1

- **Bahasa Indonesia.** Settings → *Who it is* → *Language*. Menus, Settings, the tray, every
  message and the pet's own fixed lines switch at once, and the pet always answers in Bahasa
  Indonesia (names, code and technical terms stay as they are). Its notes about you are written in
  Indonesian too, and speech recognition is told to expect Indonesian. On a Windows set to
  Indonesian, the app starts in Indonesian.

## New in 1.5

- **It feels things.** Every reply carries a mood — happy, excited, love, laugh, sad, surprised,
  curious, proud, annoyed, sleepy or calm. It hops, droops, jumps or tilts to match, with
  hearts, sparkles, a sweat drop or a big "!", and switches to the *Happy*, *Sad* or *Surprised*
  photo if you uploaded one.
- **Its mouth moves with its voice.** Upload the same shot with the mouth open as *Talking*, and
  it flips between that and *Resting* in time with how loud it is speaking.
- **It talks while it thinks.** Spoken replies start after the first sentence instead of after
  the whole answer.
- **Voice chat**, interruptions, and one Cloud / Local switch for the voice (see *Voice*).
- Fixed: the push-to-talk shortcut did nothing; *Neural server* went to OpenAI instead of your
  server; hands-free could record the pet's own voice; the second *listen* menu item never ran.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer.

```
cd desk-pet
npm install
npm start
```

If `npm install` complains about versions, run `npm i -D electron@latest electron-builder@latest` and try again.

## Make an installer

```
npm run build
```

The `.exe` installer and a portable build land in `dist/`. The installer is unsigned,
so Windows SmartScreen will warn on first run — choose **More info → Run anyway**.

On GitHub, *Actions → Windows build → Run workflow* does the same in the cloud: the two files
appear under the run's **Artifacts**. Pushing a tag such as `v1.9.0` also publishes them as a release.

## Run the tests

```
npm test
```

Plain Node 22 or newer; nothing else is needed. The tests cover reading reminders out of
sentences, the focus timer, character packs and their zip files, the error log and counts,
the workshop's no-go folders, the Indonesian translation of every string the app shows, and a
start-up of the whole main process against a stand-in Electron.

## First five minutes

1. The settings window opens on first launch. Paste an **Anthropic API key** from
   console.anthropic.com. It is encrypted with your Windows account via DPAPI and never
   leaves your machine except in calls to the API. Usage is billed to your own account.
2. Upload photos for each gesture: **Resting, Walking, Thinking, Talking, Sleeping,
   Excited, Happy, Sad, Surprised.** Walking takes up to four frames and cycles them. Empty slots fall back to
   Resting, so one photo is enough to start.
3. Close settings. Your pet is on the desktop.

## Living with it

- **Drag a file onto the pet** — images, PDFs, spreadsheets, code, notes. It reads what
  is inside and works from that. Drop it *on the pet*; the rest of the screen stays
  click-through so you can keep using your computer normally.
- **Click** to open the chat panel. **Drag** it anywhere and it drops back to the floor.
  **Right-click** for the menu. **Double-click the tray icon** to talk to it.
- **Idle chatter** is on by default: every few minutes it says something — a joke, a bit
  of advice, a nudge to stand up. Quiet hours are respected. Turn it off in settings.
- **Sleep** happens three ways: after a stretch of nothing (default 30 minutes), when the
  API rate-limits you, and when the daily token budget runs out. It naps with the sleeping
  pose and a Zzz until the next day.

## Running offline on a local model

Settings → **Its brain** → **Local model**. It speaks to anything serving an
OpenAI-compatible endpoint, so no key, no bill, and no internet once the model is pulled.

| Server | Address to use |
| --- | --- |
| Ollama | `http://localhost:11434/v1` |
| LM Studio | `http://localhost:1234/v1` |
| llama.cpp server | `http://localhost:8080/v1` |
| Jan | `http://localhost:1337/v1` |

With Ollama the whole setup is `ollama pull llama3.2` — Desk Pet starts the server for you
and loads the model as soon as it opens. Press **Load** in settings to list what you have
installed, then **Test the connection**.

What changes when the brain is local:

- **Text files, code, and chat** work the same.
- **Images** need a vision model — `llama3.2-vision`, `qwen2.5vl`, `moondream`. A text-only
  model will refuse them.
- **PDFs cannot be read at all.** The pet says so rather than guessing.
- The token budget and sleep-on-empty no longer apply. Nothing is being billed.

You do not have to choose one side. Two switches let you mix them:

- **Idle chatter on the local model** — the jokes and nudges run for free on your own
  machine while real work still goes to Anthropic. This is where most of the tokens go, so
  it is the single biggest saving.
- **When the daily budget runs out, carry on locally** — instead of napping until midnight,
  it quietly switches over and keeps working.

## Keeping the cost down

Idle chatter runs on Haiku by default and real work on Sonnet — that split is what keeps
a talkative pet cheap. The token budget slider is a hard stop, not a warning: at 100% it
goes to sleep for the rest of the day.

## Filling every pose at once

Settings → How it looks → **From a pose sheet…**

Nine separate pictures give you nine slightly different animals. One picture holding
every pose gives you one animal nine times. That is the whole trick.

**From a pose sheet** takes a picture that already holds several poses — drawn, generated
elsewhere, or photographed — and cuts it up. It drops the background, finds the islands of
pixels left behind, attaches small marks (Zzz, motion lines, sparkles) to the nearest pose,
and hands back one transparent sprite each. No model needed, nothing to install.

The result lands in a review grid. Every sprite has a dropdown for which slot it belongs in,
and nothing touches the pet until you press **Use these**. If a sprite comes out with patches
of background still attached, nudge *How much to erase* and import the sheet again.

## Voice

**Its voice** has one main switch: **Cloud** or **Local**.

- *Cloud* sounds the most natural. Pick **OpenAI** (`gpt-4o-mini-tts`, 13 voices, and you can
  describe how it should speak) or **ElevenLabs** (your own voices; *Flash v2.5* is the fastest
  for voice chat). Keys are saved encrypted, like the Anthropic one. With *Tone of voice follows
  its mood* on, a happy reply sounds happy and a sorry one sounds sorry.
- *Local* is free and offline: **Windows voices**, a **Neural server** on this PC
  (Kokoro-FastAPI on port 8880, or Speaches on 8000), or **Piper**.

If a cloud voice fails — no key, no internet — it says why once and carries on with a Windows voice.

**Its ears.** *Push to talk* (the shortcut, or the ● button in the chat) or *Always listening*,
which answers when the sentence starts with its name. Speech becomes text either in the cloud
(OpenAI `gpt-4o-mini-transcribe`, using the same OpenAI key) or on a Whisper server on this PC:

```
pip install speaches
speaches serve
```

and point it at `http://localhost:8000/v1` with `Systran/faster-whisper-small`.

**Voice chat.** Right-click the pet (or the tray icon) → *Voice chat*. No button, no name: just
talk. Replies are spoken sentence by sentence while the rest is still being written, and if you
keep talking while it is still thinking, it stops and listens. Say *"stop"* or *"udahan dulu"* to
end it; it also ends after a minute and a half of silence. To cut in while it is *speaking*, turn
on *Let me interrupt it by talking over it* — with headphones, because on speakers it can mistake
its own voice for yours.

## The workshop — changing its own code

Right-click the pet → **Workshop**, or the button at the bottom of Settings.

Describe what you want different. It reads its own source, asks the model for whole replacement
files, and shows you a line-by-line diff of every change. Nothing is written until you press
**Apply**, and applying copies the old files into a timestamped backup first. The Backups list
puts any of them straight back.

What it may touch: `.js`, `.css`, `.html`, `.json` and `.md` files inside the project folder.
Never `node_modules`, `.git`, `dist`, or anything outside. It writes files and nothing else —
no commands are run, no dependencies added.

An installed build keeps its source sealed inside the installer, so the workshop asks you to
point at the folder you run `npm start` from. Edit there, then `npm run build` when you are happy.

Read the diff before applying. The model is working from your description alone, and a change
that looks small can still break startup — that is what the backups are for.

## Updates

In the workshop, set a release feed: either a GitHub repo written as `you/desk-pet`, or a full
URL to JSON carrying `tag_name` and `html_url`. It compares against the running version and the
pet mentions it in a bubble when something newer appears; clicking opens the download page.

It notifies rather than installing silently. Unsigned Windows builds cannot update themselves
without tripping SmartScreen, and a pet that rewrites itself while you work is not a pet you can
trust.

## Photo tips

Background removal floods inward from the edges of the photo and erases whatever matches
the border colours, so it works on a plain wall, floor, sky, or bedsheet. A busy background
leaves patches — crop tighter first, or nudge the *how much to erase* slider and re-upload.
Turn the switch off entirely if you already have transparent PNGs.

## Where things live

```
main.js               overlay window, tray, storage, all API calls
diag.js               logs\errors.log, and the usage counts when they are switched on
daily.js              reminders and the focus timer
packs.js, zip.js      character packs (.pawpack files)
motion.js             the moving pictures, one looping animation per pose
renderer/when.js      reads “ingatkan aku jam 3 sore …” and “/fokus 25”
services.js           starts Ollama / LM Studio with the pet, keeps the model loaded
renderer/posegen.js   cuts a pose sheet into sprites
preload.js            the bridge between them
renderer/pet.*        the pet: movement, poses, bubbles, chat panel
renderer/settings.*   the settings window
renderer/cutout.js    background removal
```

Settings and poses are saved in `%APPDATA%/Desk Pet/store.json`. The API key is in
`key.bin` beside it. `logs\` beside it holds what the local servers did (`services.log`),
what they printed (`ollama.log`), and every error (`errors.log`). The usage
counts, if you switched them on, are in `stats.json`. Reminders are in `reminders.json`, and
installed character packs in `packs\` (the one you had before the last pack in
`packs\_sebelumnya`). The moving pictures are in `motion\`, one file per pose
(`idle.webp`, `walk.webp`, …).

## Known edges

- Files must be dropped on the pet, not anywhere on screen — a fully drop-enabled overlay
  would block every click on your desktop.
- The pet lives on one screen at a time. Move it from the tray menu.
- The chat keeps its last 40 messages across restarts. *Start a fresh chat* clears them; what
  it remembers about you stays until you remove it in Settings.
