# Gym Hub: UI spec

Issue 11, arena session. Branch `arena/11-gym-hub` (cut from `arena/22-ground-merge`). Phase 1: spec only. There is no feature code in this phase. The only code change is additive typedefs and error codes in `src/services/contract.js` (section 8).

Every statement about existing code in this document was checked against the source of this branch. Line numbers are from the commit this spec was written on, so they will drift; the names next to them will not.

| Section | What it holds |
|---|---|
| 1 | Summary, what is reused and replaced, decisions, deviations, findings |
| 2 | ASCII wireframes at 1920x1080, 1366x768 and 844x390 (a 390x844 phone held in landscape), the fit check (2.4, corrected in Lobby v2) and Lobby v2, the look the operator asked for after step 5 (2.5) |
| 3 | Tab map, landing names, Escape and back, deep links, where the old home went |
| 4 | State table for every interactive element |
| 5 | Flows with numbered steps and click counts |
| 6 | The 3D gym: one renderer, scene, fighter module, budgets, shadows, disposal, fallback |
| 7 | UX rules mapped to concrete mechanisms |
| 8 | Contract additions (typedefs are already in `contract.js`) |
| 9 | Build order 1 to 8, then open questions, then what each step built (9.5 to 9.9, and 9.10 for Lobby v2 step V1) |

## 1. Summary and decisions

### 1.1 What this builds

The landing page stops being a column of buttons over an orbiting arena and becomes the Gym: the player's own fighter stands in a small 3D gym, a large FIGHT button is always in reach, and Customize, Shop, Career and Social are tabs along the top. Everything works offline today. Online features (friends, party, wallet, inventory) are new optional parts of the service contract, so the fake service supports them now and a real backend can later.

Naming: "lobby" already means the private room in this code base, so the new screen is called the gym. Its landing names are `gym`, `customize`, `shop`, `career` and `social`.

### 1.2 Reused and replaced

| Existing piece | What happens to it |
|---|---|
| `src/ui/kit.js` (`el`, `button`, `channel`, `STATUS_WORDS`, `setText`, `setHidden`, `setAttr`, `setData`) | Reused by every new UI module. Nothing new may copy these helpers. |
| `src/ui/overlay.js` (`createDialog`, `confirmDialog`, `topDialog`) | Reused for the buy confirm, block confirm, report and menus. Escape is already routed through `topDialog()` in `main.js`. |
| `createNameDialog` (in `src/ui/home.js`) | Kept as it is, moved to `src/ui/name-dialog.js` in step 1 so `home.js` can go. Its `.cr-name-*` rules move from `home.css` into `gym.css`. |
| `src/ui/settings.js`, `preferences.js` | Reused. One new segment (text size) is added, and the "Sound settings will appear" note goes when real sound settings arrive (step 8). |
| `src/ui/body-sliders.js` (`createBodySection`, `SHAPE_PRESETS`) | Reused inside Customize, Body category. |
| `src/ui/online.js` (create/join hub), `lobby.js` (private room) | Kept. Reached from the Private Room mode. Their Quick match and Ranked "Coming later" boxes (`online.js` `LATER`) are removed. |
| `src/ui/menu.js` SETUP view | Kept for the CPU corner and the Rounds picker, reached from "Match options" under Practice mode. Its red corner is replaced by a pointer to Customize in step 3. The HOME view inside `menu.js` is not used by the page today (`main.js` only calls `menu.showSetup()` and `menu.hide()`) and stays untouched. |
| `src/ui/result.js` | Kept. One button label changes ("Main menu" becomes "Back to Gym") in step 7. |
| `src/ui/fighter-store.js` | Migrated: slot `online` becomes `main` (rules in 5.4). |
| `src/shell/screen-flow.js` | Kept. The `menu` screen is still the landing screen; the gym is a landing panel inside it, exactly like home, setup, online and lobby are today. |
| `src/services/records.js`, fake `history.list` | Reused by Career. |
| `src/quality.js` | One additive field per tier (`gymFps`). |
| `src/arena/post-fx.js` | One new method, `setScene`. |
| `src/ui/home.js`, `home.css`, `tools/tests/ui-home.test.mjs`, `tools/tests/snapshots/ui-home.txt`, `tools/preview/scenes/home.js` | Replaced by the gym equivalents in step 1. The home snapshot tests are rewritten on purpose, not worked around, as the phase 0 notes asked. |
| The five "Coming later" tiles (Customize, Gym, Career, Profile, Rewards) and the Coming later dialog in `main.js` | Removed. Customize and Career become real tabs, Gym is the screen, Profile is the profile chip menu, Rewards is the count-up plus Career history. |

### 1.3 Decisions

The brief asked for the conservative option wherever it was ambiguous. Each decision below says what was chosen and why. Anything the operator may want to overturn is repeated in section 9, Open questions.

| # | Decision | Why |
|---|---|---|
| D1 | The gym is a second `THREE.Scene` drawn by the same renderer, canvas, composer and governor as the arena. | Putting it in the arena scene would light it with the twelve arena lights, change the light count (every arena material would recompile), and make `hasMovingParts()` true so the big arena shadow map redraws every frame. Details in 6.1. |
| D2 | The standalone fighter lives in `src/arena/gym/gym-fighter.js` (arena folder). Until gameplay exports the private rig helpers from `fight.js`, a small copy lives in `src/arena/gym/rig-kit.js`. | CLAUDE.md says stay in your own folders. `fight.js` keeps `bulkUp`, `fitClip`, `buildGloves` and the asset loader private. Asking gameplay to export them is open question Q3. |
| D3 | One gym panel, five tabs. Landing names `gym`, `customize`, `shop`, `career`, `social`. The old name `home` is accepted as an alias of `gym` for one step, then removed. | A single DOM and top bar avoids rebuilding chrome per tab. |
| D4 | The big button always says FIGHT. The line above it says what it will do in the selected mode. | The brief names the button FIGHT and says it is always visible. A label that changes per mode would shift the layout. Amended by Lobby v2 (D68): the label stays FIGHT, but the button becomes a big block inside a mode card. |
| D5 | Quick Match is absent (not shown, not disabled) unless `capabilities.quickMatch` is true and the service has `matchmaking`. The fake set it false until V4 and sets it true now (D105). | "Absent beats coming later." |
| D6 | The profile chip is a menu button with Edit name, Controls and Arena tour. The gear opens Settings directly. | No extra top bar buttons, and every old piece stays within two clicks. |
| D7 | Customize categories on day one: Body, Skin, Shorts, Gloves. Hair appears only when the roster offers hair. | Hair is not in `FighterChoice`; the fight takes it from the default fighter of each corner (`fight-shell.js` `toConfig`). Showing a Hair category that does not change the fighter in the fight would break "one product". Needs a fight contract change (Q2). |
| D8 | Body picks (model, height, weight, sliders) stay on this device in `fighter-store.js` and a new `cage-rivals.look.v1`. Cosmetics (skin, shorts, gloves, hair) are owned and equipped through `service.inventory`. | The service is the place a backend will later keep ownership. |
| D9 | The wallet, inventory and equipped look are per device (local storage, no player id in the key). Records stay as they are today (keyed by the per-tab player id). | The fake identity id lives in session storage, one per tab, so anything keyed by it is lost when the tab closes. See finding F1 and Q1. |
| D10 | Rewards: win 100, draw 60, loss 40 Cage Cash, the same in every mode. The service computes the amount from the outcome; the screen never sends an amount. | Simple, explainable, and a screen cannot mint cash. |
| D11 | The fake social service is real only between tabs of the same browser (BroadcastChannel, like the fake rooms). There are no invented "friends". The panel says "On this device". | A made-up friend list would be a lie the player cannot tell from a real one. |
| D12 | Reports carry a reason from a fixed list and nothing else. No free text anywhere except names and room codes. | The brief: no free-text chat, emote presets only. |
| D13 | The URL does not change when the player moves between tabs. Deep links are entry points only. | Reload from a clean address always lands on the Gym tab; no back-button trap. |
| D14 | Escape on the Gym tab does nothing. On any other tab it returns to the Gym tab. | The Gym is the root; there is nowhere further back. |
| D15 | Online hub, lobby and setup keep the orbiting arena behind them. Moving between the gym scene and the arena scene dips through black for 160 ms (instant when motion is reduced). | Moving the lobby into the gym scene is a bigger change than this task and is listed as Q9. |
| D16 | The gym's GPU resources (geometry, textures, materials, render targets) are disposed when the player leaves the gym family of landings. Parsed animation clips (small keyframe sets) are kept. | The brief: dispose everything on leave. Clips have no GPU cost and are the slow part to load again. |
| D17 | `src/shell/landing.js` is extracted from `main.js` in step 2 (landing state, `showLanding`, `landingPanels`, the Escape rule for landings, deep links). All other gym wiring lives in one new module, `src/shell/gym-shell.js` (created in step 1), which `main.js` only constructs and calls. | `main.js` is 1245 lines; the brief allows about 60 new lines. The landing extraction removes about 55 (state, `showLanding`, `landingPanels`, the Escape branch), not more; the rest of the budget is kept by putting wiring in `gym-shell.js` (9.3). |
| D18 | A tab appears only when its content exists. Step 2 has the tab machinery with one tab (the Gym), and the tab strip is not drawn until there are two. | No placeholder tabs. |
| D19 | The text size setting is a new preference `textSize`: normal 1, large 1.2, larger 1.4. | Browser zoom covers 200 percent for some players; this gives a setting that also scales the 3D-overlay UI without zooming the canvas. |
| D20 | With no WebGL the page shows a plain message with a Reload button and stops. | `main.js` today builds the renderer without a guard (line 98) and the page stays blank. Keeping the rest of the game alive without WebGL is not worth the lines. |
| D21 | Priced items are listed only when `capabilities.wallet` is true. Before step 5 only free items exist in Customize. | No locked item without a way to unlock it. |
| D22 | The mode selector is on every tab (a radio list from 1366 wide, a segmented control at 844) and the selected mode is not remembered between visits: a cold start is always the first mode offered, which is Quick Match since V4 (D112; it was Practice). `cage-rivals.gym.v1` keeps only `friendsOpen`. | A menu on the other tabs, or a remembered Private Room, made a Practice match 3 clicks away from every tab but the Gym, and made the cold-start Enter open a hub instead of a fight. |
| D23 | The left rail is one bottom-anchored stack: mode selector, one reserved row (the Room chip, else Match options, else empty), the line that says what FIGHT does, FIGHT. The stack is the same on every tab, so FIGHT never moves. | No layout shift when the tab or the mode changes (7.2). Replaced by Lobby v2 (D68): the fixed bottom-left rail becomes a card layout, built in step V3; the rail stays until then. |
| D24 | On a touch screen (no hover) the first tap on an item card previews it and shows the card's action ("Equip" or "Buy, 300 Cage Cash"); the action is the second tap. | The brief asks for hover preview, which touch does not have; without this a player could never see a Locked item on the fighter before paying for it. |
| D25 | A party guest is moved into the host's room by itself only while the guest's page is on a landing with no dialog open. In a fight, the tour, a purchase or any dialog the guest's slot shows "Kai started a room" with a Join button instead. | A screen that changes by itself can hit a player in the middle of a purchase, a name edit or a fight. |
| D26 | The gym remembers which of its buttons took the player to another panel (Match options, the room chip, FIGHT in Private Room) and puts focus back on it when the gym shows again; a Practice fight forgets it, so a new visit starts on FIGHT. A fight that failed to load comes back with focus on Try again. | The old `returnTo` pair in `main.js` did this for two buttons and cost lines there; a keyboard player returns to the control they left. Found while building step 1. |
| D27 | FIGHT reads "Loading..." while a fight loads, whatever longer words the page hands to `setBusy` (those are for the HUD). Its box has a fixed height and does not wrap. | "Loading fighters..." wrapped to two lines in the 280 px button and made the whole rail grow. Found by shooting the busy state. |
| D28 | Between the gym and the arena the picture always dips for 160 ms, also when FIGHT starts a walkout. | One rule for every way out, and no hard cut from the gym to the walkout. |
| D29 | The Escape table of 3.4 is code, not a comment: `escapeStep` (a pure function) and `landing.escape()` in `src/shell/landing.js`. The page's key router keeps only the dialog step and hands every landing step to `landing.escape()`. The `home` alias of D3 is not kept at all: nothing used it, so only `menu` stays as the old name in `?screen=` links. | The table is tested row by row without a page, and `main.js` loses its branch of `if` lines. |
| D30 | `TEXT_SCALES` and `applyTextSize` live in `src/ui/kit.js`, and `main.js` calls them in three lines (import, start, `applyPreferences`) instead of the 7 lines budgeted for its own `applyTextSize`. | The step 1 report said the budget of 60 was already used. The helper touches only `<html>`, like `reducedMotion()`. |
| D31 | The words the top bar can do without give way before the tabs do, and each has a threshold per text size: the Settings label from 1366, 1640 and 1912 px (Normal, Large, Larger), the long status line from 1500, 1800 and 2100, and the wordmark is hidden under 1000, 1200 and 1400. The profile chip's name box is 12 letters wide; 8 at 900 px and under while the tab strip is drawn, and on a phone held upright 8 (5 at Larger text). The numbers of this row were moved by D55 when the wallet came. | 7.7 asks that Larger text never push the cluster off the screen; this also keeps five tabs on one row at 844 wide at the normal size (measured, 9.6, before there was a wallet) and gives Larger text as much of the strip as the screen can spare. |
| D32 | At 844 wide in landscape with Larger text the mode control is a list of rows with the short names (Practice, Private), not the segmented control; at Large and Larger the line above FIGHT always keeps two lines. A phone held upright keeps its full-width segmented control, and moves the name under the fighter up a little (240 px at Larger). | 4.3 and 7.7 asked for this, and the stack must not change height with the mode (D23). |
| D33 | A selected tab is marked by brackets that are in every tab's box all the time and only hidden when it is not selected; they are not read aloud. On a phone held upright, the tab strip takes its own row (the bar is 96 px tall, set on `.cr-gym.has-tabs`) once there are two tabs. | Choosing a tab moves nothing; and a one-row bar cannot hold five tabs and the cluster at 390 px. |
| D34 | The top bar no longer has `overflow: hidden`; the tab strip clips and scrolls on its own. | The profile menu hangs under the bar and the bar's clip would have cut it off (step 1's More menu had the same fault, found by shooting it open). |
| D35 | Step 3's catalog is the free set only: five skin tones and four colours of shorts and gloves, all price 0 and owned from the start. The three priced colours (Gold, Green, Purple) and `REWARDS` arrive with the Shop in step 5. | D21: a Locked card without a wallet to unlock it would be a dead end. The model and the cards already know the Locked state, so step 5 only adds data. |
| D36 | A skin or shorts hover preview rebuilds the body behind the one on show (one build at a time, a build that is no longer wanted is thrown away), instead of repainting the skin canvas in place. A gloves preview is a material swap. `skinTexture` is not copied into `rig-kit.js`. | The repaint needs `skinTexture` copied and spliced into `skinMaterial`, which gameplay owns; a rebuild goes through `loadBody`, which already does it, and the old body stays on screen meanwhile, so nothing flickers. The cost is a few hundred ms per preview on a real machine. Q3 (a shared `rig-kit.js`) would let a later step do the in-place repaint. |
| D37 | There is one look. `src/ui/look.js` puts the body picks (kept in `cage-rivals.look.v1`), the body sliders (fighter-store slot `main`) and the equipped items (the inventory) into one `FighterChoice`. The gym, an offline fight (the setup menu's red corner, `?screen=fight`) and a private room all wear it. The red corner of Match options now says "Your fighter is set in Customize" with a button to the tab. A guest in the blue corner of a room also wears it, not the roster's blue default. | One product, not three loadouts (5.4 step 6). Two players who both kept the default look can now both wear red shorts; the lobby's own pickers still change that. |
| D38 | A link that names a tab (`?screen=gym&tab=customize`) shows that tab the first time the landing panels show. After that a fight comes back to the Gym tab as 3.8 says. | `landing.panels.show()` is also how the page opens the menu screen at boot, and its "a fight always comes back to the gym" rule was throwing the link away. Found by loading the link. |
| D39 | While the catalog is loading, or after it failed, the three cosmetic categories are listed anyway: the grid shows skeleton cards, or the message with Try again. Once the catalog has answered, a category with no item is not listed. A failed equip puts the card back and says why under the grid; with the browser refusing storage that is `STORAGE_UNAVAILABLE`, as 4.5 says, so Customize cannot change skin, shorts or gloves in a browser that blocks saving (Body picks and sliders still apply for the session). An inventory file of another version is left as it is and the session runs in memory. | The error has to be reachable and say what failed (7.6), and no choice is shown as kept when it was not. |
| D40 | In Customize the row under the fighter is drawn only while something is previewed, and then says "Previewing: Gold shorts" in place of his name; the Taunt button is not drawn (the name is in the top bar, and the fighter is framed for a close-up). On a phone held upright the sheet is the floor of the fighter's room, so that row may overlap his feet while it speaks. Notices that wait for the fighter (the one-time line of M10, and "Your Gold shorts are not available. Using Red shorts.") share the fighter's note row for 10 seconds once he is on screen. | There is one caption box and it keeps its size. A notice shown before the fighter is up would run out unseen. |
| D41 | The picture's free area (the view minus the bars and a side panel) slides to its new place over the 650 ms a pose move takes. | Without it the fighter jumped sideways at once while the camera was still travelling. |
| D42 | In the local fake a name nobody on this device has used, a person who blocked you and a person you blocked all answer `add` with `USER_UNAVAILABLE`, word for word the same. `USER_NOT_FOUND` stays in the contract and the screen has a rule for it, but the fake never returns it. | `contract.js` says `USER_UNAVAILABLE` is one message for "unknown", "blocked you" and "blocked by you", so a block cannot be detected. An unknown name that answered differently from a blocked one would give the block away to anyone who tried a made-up name next to it. The cost is a typo getting "cannot be added right now" and not "check the spelling", so the hint under the field names the rules and the second tab. |
| D43 | A person is the lower-case display name, as 8.7 says, and a new tab starts with the name the last tab saved. A tab that sets a different name therefore makes a new person and does not take the friends of the old name with it; only a rename with no other live tab on the old name moves the file. A new name also steps out of the party first. | Found by the first two-tab test: the default name of a new tab is the saved one, so "open a second tab and call yourself Mara" renamed the first tab's person and carried its friends to Mara. The rename must wait until the tab has heard who else is here, which it has long before a player can type. |
| D44 | `Party.emote` (`{ seq, from, emote }`) and `PartyState.selfId` are added to the typedefs in `contract.js`, both optional. | The contract had `party.emote(id)` and no way for the other side to learn of one, and a screen could not tell which member of a party is the player (the fake's person id is the lower-case name, not the tab id). Additive, in the Gym Hub block at the end of the file. |
| D45 | A party of one is kept (an invite starts it, and a host's partner leaving leaves it), one invite waits at a time (asking someone else takes the first back), and an invite nobody answered is told by the screen ("Rook did not answer. Invite again.") by comparing the party before and after, since the party carries no notice. Joining another party from a party of one lets the empty one go. | The contract says the other member becomes host when the host leaves. A party of one that blocks every other invite would be a trap. |
| D46 | On the Gym tab the party's emotes, Kick and Leave are one "..." menu beside the slots; the Social tab, which has the room, shows Leave and Kick as buttons under the slots (the first row of the panel at 844 wide). The invite picker is a small list above "[+ Invite]". The slots that need an action (Invited, and the host's room) are the whole chip as one button. | 4.4 puts Leave under the slots, but there is no vertical room for a second row at 844x390 without shrinking the fighter by a fifth. Every target is 44 px, as 7.7 asks. |
| D47 | An invite that comes in is shown at the top right beside the closed handle (not over the fighter or his name), is listed at the top of the friends panel and of the Social tab, and is counted on the Social tab's badge together with friend requests. | One place for each state of the screen: the toast only while the panel is shut, the panel's own list while it is open. |
| D48 | The party's Ready becomes the room's Ready once both seats have a fighter, for the host and the guest alike, and once per pair of fighters. A guest is moved into the host's room by herself only while the gym panel is on screen with nothing in the way (no dialog, no fight loading, not already in a room), once per party and room. | The room clears every Ready flag whenever a fighter changes, so the flag 8.3 asks for cannot be set at the moment the guest joins. D25 said "on a landing"; the gym panel is the landing where the Join button lives, and a guest on the Online hub or in Match options is not pulled out of it. |
| D49 | `src/main.js` is not touched in step 4: no line added, none removed. Everything is in `gym-shell.js` and the new `gym-social-shell.js`. The Gym-tab deep link `?friends=open` is read there from the page's address. | The step 1 to 3 total is already 7 over the brief's 60. |
| D50 | A friend request that is declined leaves the sender's "Sent" row as "waiting" until they cancel it (the sender is told nothing, 5.6); a request that arrives while its recipient's tab is closed waits in their file. A name can be found only while a tab with it is open or while it has a friends file, so a person who closed their tab before anyone asked cannot be asked. | The fake has no accounts, so there is nobody to find who is not here. |
| D51 | The Shop sells what costs Cage Cash and nothing else: six cards (Gold, Green and Purple shorts and gloves) under the filters All, Shorts and Gloves. The thirteen free items stay in Customize, and there is no Skin filter because nothing for sale is a skin. "You own everything in the shop." shows when all six are owned. | A Shop that listed the free items would be thirteen cards that all say Owned, and its empty state in 4.5 could never be reached. Absent beats empty. |
| D52 | A new player has 0 Cage Cash. The first priced item (300) takes three won fights (100 each), or more with draws and losses (60, 40). | The spec names no starting balance; a gift would be a made-up number the player did not earn. The Shop says "You need 300 more." so the way to unlock is on the card (7.5). Product sign-off is Q10. |
| D53 | A purchase writes the item first, then takes the cash, and puts the item back out if the cash cannot be taken. Nothing awaits in between, nobody is told until both are done, and a request id that was used before answers `repeated: true` with the first balance. A write the browser refuses is never read back as kept (`store.writeOrKeep`), and every call first reads what another tab of the browser wrote (a `storage` event and `sync()`). | 8.4 asks for one write of both, but the wallet and the inventory are two files (8.7) and a browser has no transaction across them. This order has no state that loses the cash without the item; the other way round needs the tab to die between two synchronous writes. |
| D54 | `gymShell.fightEnded` takes `{ matchId, mode, result, corner }`, not an outcome, and the pure `payFight` in `src/shell/fight-pay.js` works out the outcome with the same `outcomeFor` the record uses. | The page then needs one line per call (two in all, 9.3 allowed four) and the record and the wallet cannot disagree about who won. |
| D55 | The top bar thresholds move to make room for the wallet. The words Cage Cash (CC below), the Settings label: from 1600, 1920 and 2240 px at Normal, Large and Larger text. The long status line: from 2000, 2400 and 2800. The wordmark is hidden under 1280, 1536 and 1792. The profile chip trims to 10 letters and 7 figures under 1500. Up to 1099 the tabs are set at 13 px with 4 px of padding, and at 900 and under the bar gap, the chip's padding and its name box (6 letters) are tighter as well. A phone held upright at Large and Larger text gets a bar of 124 px with the connection word on its own row. | Measured, 9.9. Four tabs (this build) fit one row from 844 up and five (Career brings the fifth) from 1366 up, at the normal text size. Below that the strip scrolls inside itself, which 2.2 allows. The long status line is the cost: it shows from 2000 px, where it showed from 1500. |
| D56 | There is no count-up: after a purchase or a fight the wallet figure and the Shop header change at once. | The count-up is step 7. |
| D57 | A purchase wears nothing. The Shop's line "Bought Gold shorts. Equip them in Customize." has an Equip button that equips in one click; in Customize the fighter's note row says "Bought Gold shorts. Pick its card to wear it." | 5.5 step 4. Customize has no room for a second line, and the note row is already its status line. |
| D58 | `createDialog` in `overlay.js` takes an optional `canClose`, asked before every close, Escape included. The buy confirm answers false while the purchase is in flight. | Escape reaches `topDialog().close()` directly, so a dialog could not otherwise refuse it. Additive: nothing else passes it. |
| D59 | Pressing an Owned or Equipped card in the Shop says "You own this. Equip it in Customize." in a status line, not an error. | 4.5. |
| D60 | The wallet answers a request it cannot read (no id, a reason or mode it does not know) with `WRONG_STATE`. The fake's history entry id is the request id. | The contract has no code for a bad request. A request id is the match id or the dialog's id, both of which are unique. |
| D61 | The Shop panel is built from Customize's classes (`cr-cust-panel`, `cr-cust-grid`, `cr-cust-card`) and overrides the few that differ in `gym-shop.css`. | The two tabs share a size, a place and a card, so the fighter stands in the same free middle and the cards read alike. The cost is that `gym-shop.css` needs `gym-customize.css`. |
| D62 | Lobby v2, the hero scale: the player's fighter fills 72 to 80 percent of the view height in his guard (the bounce idle), as a viewer sees him, head to lowest toe, at 1920x1080, 1366x768 and 844x390 landscape. The Gym and Social poses move from 5.0 m to 4.1 m (`POSES.gym`, `POSES.social`); the lens stays at 30 degrees. Measured: 75.7 to 77.3, 73.4 to 74.4 and 76.4 to 77.1 percent (9.10). | The operator said the fighter is not big enough and nothing is proportional. At 5.0 m he filled 61 to 62 percent in guard at 1920x1080 and 1366x768 and 47 percent at 844x390 (the old spec said 67 percent, which was his standing height with nothing around him). The reference lobby shows the hero as the largest thing on the screen. |
| D63 | The top bar lies over the picture and so does the name and party stack under the hero. The bar is a scrim of the surface colour at 0.88 (`--cr-gym-bar-backing`), not a solid fill. The stage is given `top`, `bottom`, `left` and `right` for what is taken for certain (a panel's side, the sheet across a phone held upright), and `bar` and `stack` for what is kept clear only while he fits: he is centred between the bar and the stack, pulled back to fit between them (with 8 px of air) when the window is short, and given up to the bar first, then the stack, only when he cannot fit at all. | Counting the bar and a 140 to 148 px stack as taken made the free rectangle 580 px tall at 1366x768 and 226 at 844x390, so the hero could not grow. A hero that fits needs no overlap; a short window gets a smaller hero, not a name plate over his shins. Rule 3 of 7.7 (a backing of at least 0.88) is kept: the bar's text passes over a white scene (`gym-contrast.test.mjs`). |
| D64 | Two numbers are measured on the shipped bounce idle and pinned in `gym-camera.js`. `GUARD_FACTOR` 0.87: the top of his head is 1.553 to 1.578 m for a 1.8 m fighter in guard, 13 percent lower than standing. `NEAR`: the face and the toes are nearer the lens than his axis, so the picture shows him 1.4 percent higher and 6.7 percent lower than his axis points at 4 m (0.056 and 0.268 over the distance). The tests compute the hero from them, and the stage test measures every vertex of the posed body through the real camera (`gymLook().hero`, `stage.debug().hero`, read only). | The old 5 m picture was measured by hand on a screenshot at 61.9 percent. On his axis alone the model says 58; with `NEAR` it says 62.2, which is how the two numbers were checked against each other. A taunt or the warm-up stands him up to 1.79 m, so his head goes behind the bar for those few seconds on every size (open issue 1 of 9.10). |
| D65 | On a screen 1100 px wide or more the hero stands 4 percent of the width right of the middle (77 px at 1920, 55 at 1366). `heroShift` in `gym-camera.js` and `--cr-hero-shift` (4vw from 1100 px, `gym.css`) are one number, and the caption and the party row stand under him, not under the middle. With a panel open, the picture is centred in what is left, as before. | The reference puts the hero a little off centre and the rail is the heaviest thing on the left. |
| D66 | Where the name and the party stand is one of three words in `--cr-gym-strip` (`gym-social.css`), read by `gym.js` `insets()`: `below` (under him, the default; the stack is soft), `side` (a screen 500 px tall or less in landscape, the Gym tab, friends panel shut: a column at the right edge beside his legs, no room kept under him) and `sheet` (a phone held upright: the sheet across the foot is the floor of his room and the bar is above it, both for certain). | At 844x390 the bar, a 296 px hero and a 100 px stack are 440 px in a 390 px screen. A column beside the legs keeps the party and the name on the Gym tab without taking height. A phone held upright keeps the hero at about 43 percent (open issue 2 of 9.10): its sheet takes the room, and the card layout of V3 is what frees it. With a party the column is not used on a phone held sideways (D74). |
| D67 | Lobby v2, the backdrop (built in step V2, 9.11): a fight-night rooftop. A vertex-colour dome from dusk blue to a warm horizon, a skyline silhouette with lit windows drawn on a 1024x512 canvas (512x256 on lite; a second, hazier 512x256 skyline behind it on medium and high), a moon with a halo, fog, spotlight beams as additive unlit cones, dust motes (not on lite), a lit round platform with an emissive rim under the hero, the ring corner and the heavy bag at the sides as dressing. Fixed light counts stay (high 5, medium 4, lite 2); no new assets, no new dependencies. | The room is a closed box in near-black (`0x0f1013`) with only red trim warm. The reference has a scenic night backdrop and a lit platform. A sky dome, a skyline texture, fog and a glowing platform cost 1 to 3 draw calls and no extra lights, and there is headroom (about 60, 55 and 25 spare draw calls on high, medium and lite). |
| D68 | Lobby v2, the card layout (planned, step V3): a mode card at the bottom left with the mode name, a line about it, the mode list and the FIGHT button as a big block under it (about 20 to 24 percent of the width at 1920, label FIGHT kept); a static Spotlight card at the top left; a translucent, larger top bar; one scaling unit `--u: min(1vh, 0.5625vw)` in place of fixed pixel sizes and the two breakpoints, with clamps that keep 844x390 and a text size of 1.4 usable. This replaces D23 and amends D4. | The rail is 296 px wide at every size, 4 percent of a 1920 screen. 1366 to 1920 grows the chrome only about 1.1 times. |
| D69 | Lobby v2, the party (planned, step V3): two pedestals beside the hero in 3D with name tags and an Invite plus slot as labels projected from the stage; the party stays two slots (`PARTY_SIZE` is 2, rooms are 1v1); the fighter's name and Taunt move into a small name plate under him. | The slots become part of the scene, not a bottom row that shrinks the hero. |
| D70 | Lobby v2, friends and the Spotlight card (planned, step V3): from 1366 px up a persistent friends column at the right (about 20 percent of the width), the drawer below. The Spotlight card is static: no timers, no rotating offers, no loot boxes; it shows a real catalog item or the player's record and links to Shop or Career, and is absent when there is nothing to show. | The reference has presence beside the hero; 7.4 (absent beats coming later) and the brief's "no rotating timers" still hold. |
| D71 | Lobby v2, Quick Match (built in V4, D105 to D114): the default mode. It pairs real tabs first; if nobody is found in 8 seconds it starts the existing offline fight against a clearly labelled "Sparring partner (CPU)". Practice vs CPU and Private Room stay one click away. Honesty: two tabs that pair each still fight a CPU and only the host's result counts, until the relay of issue 21 lands, and the panels say so. The contract additions go through issue 23 first. | The brief asked for a Quick Match that finds someone; always a fight in about 8 seconds means no dead end. D5 (absent unless `capabilities.quickMatch`) stays. |
| D72 | Lobby v2 does not change the fight, the contract or the gameplay folders. Every V1 change is in `src/arena/gym`, `src/shell`, `src/ui`, `tools/tests` and this file, and `src/main.js` is not touched (D49 still holds). | CLAUDE.md. |
| D73 | The hero as seen is centred, not his axis. In his guard the lead hand reaches left, so the box round him (head to toes, hands to the back foot) sits about 4 percent of his height left of his own axis. Below 1100 px, where the 4 percent right shift of D65 is not applied, `fitOffset` slides the picture right by `HERO_LEAN` (0.04) of his height (`heroLean` in `gym-camera.js`); from 1100 px the shift and the lean cancel to within 2 percent. The rule is: the box round him, averaged over the bounce idle, is within 2 percent of the width of the middle at 1920x1080, 1366x768 and 844x390 (measured on the page, the extremes of 8 to 10 samples: 1.4 to 1.6 percent at 1920x1080, 1.2 to 1.8 at 1366x768, minus 0.9 to 1.1 at 844x390; 390x844 averages 0.0 with a 4 percent swing either way, the arms moving a 130 px box in a 390 px screen; `gym-stage.test.mjs` pins the mean at the three landscape sizes). | The repair review measured him at x 403 of 422 at 844x390 and 986 of 960 at 1920. 844 was 2.25 percent left. The lean is 0.03 to 0.05 depending on the size and the sample; 0.04 is the middle, and the idle moves the box 11 px either way at 844, so a single frame is not centred, the mean is. The deliberate 4 percent shift of D65 stays. |
| D74 | A party of two on a phone held sideways. The page marks `has-partner` on the gym element when the stage will draw a partner (`gym-social-shell.js`) and asks the stage to lay out again. With it, `--cr-gym-strip` is `below` and not `side` (the V1 column covered his shins and feet and left the player's arm under the rail), `insets()` gives the stage `left` (the rail's right edge plus 8 px) and `right` (the friends card's left edge plus 8 px) so the pair is pulled back to fit the room between them, and from 840 px wide the name plate and the slots stand in one 44 px row under the pair, from the rail's right edge (two rows, plate over slots, below 840). The pair is 65 percent of the view height at 844x390, not 72 to 80: two fighters 2.6 m across in 432 px need the camera back. The stage reports each fighter's screen box (`debug().partner.box`, `gymLook().party.box`), and `gym-stage-party.test.mjs` checks both boxes at 844x390 against the rail card, the row, the friends card and the bar, and that the V1 layout fails the same check. | The skeptic ran the real two-tab flow and found the partner's feet behind the side column and the player's arm behind the rail card; V1 had said it did not measure the party on the page. A row under the pair costs 52 px of the 390; a column costs width the pair has not got. The friends card sits where the partner's head is, so the right edge is a fact of the layout, not decoration. |
| D75 | A party slot label is one line at every size, and a phone shows the short form: `You` for `Kai (you)`, `+ Invite` for `[+ Invite]`, `+ Friend` for `[+ Add a friend]` (both forms are in the box, one is `display: none`, so a screen reader hears one). At 900 px and narrower the name plate is as tall as the slots (`--cr-soc-slot-h`, 44 px). | At 844 and 390 wide the labels wrapped onto two and three lines and were cut (`Fighter 9106 (...`, `[+ ADD A / FRIEND]`) in a tile 28 px tall by the reviewer's measure. The name is on the plate above or beside the slots, so the slot does not need to say it. |
| D76 | The top bar is solid (`--cr-gym-bar-backing: rgb(var(--cr-surface-rgb))`) at 900 px and narrower; wider screens keep the 0.88 scrim of D63. Amends D63 and rule 3 of 7.7 (a backing of at least 0.88 is still true: 1.0). | The back wall's `CAGE RIVALS` banner is 3D, lying right behind the bar at 844x390 and 390x844, and showed through the 12 percent as a ghost word ("CA" between SOCIAL and the wallet, "CAGE RIVAL" cut at the edge at 390). On a phone the head behind the bar for a taunt is 12 percent less visible, which nobody sees. V2 replaces the room; the banner goes with it. |
| D77 | The friends handle is a presence card sized to its content, not a fixed 120 x 72 box: a title row with a gold chevron (it opens the list), the status line, the requests line only while there are requests; rounded corners; 128, 144 and 176 px wide (phone, laptop, 1700 px and up); 8 px under the top bar at every size. The skeleton is one row, so the card is the same size before and after the data. It grows by one line downward when a request comes and nothing stands under it. Amends 2.2 and 7.4's 120 x 72 handle. | At 1920 the handle was 118 x 70 px with two words in the top half and an empty dark band under them, floating over the ring ropes and belonging to no group. V3's friends column (D70) replaces it from 1366 up. |
| D78 | The rooftop is a floor at y = -0.08 m (-0.14 in the first build, D86), a platform whose top is y = 0 (the floor the fighter stands on: his feet, the blob and the camera's numbers are unchanged), a parapet along the back at z = -9 m (top 0.7 m, a lit strip on its edge, the gym's red stripe at its foot, a neon "FIGHT NIGHT" on its face), and nothing in front of the hero's plane. The walls, the ceiling, the three mirrors, the lockers, the banner and the lamp boxes of step 1 are gone. The ring corner (scale 0.62, right, 3.4 m out and 3.1 m back) and the heavy bag on a stand (scale 0.7, left, 2.5 m out and 2.7 m back) are side dressing, smaller than before; the bag still sways while its clip plays, never on lite or with motion reduced. | The reference's backdrop is scenery, not a room, and a closed 6.4 m box could not hold a skyline. The 3D banner was also the ghost word behind the top bar (D76); it is gone with the wall. |
| D79 | `room.addPlatform(x, z, radius)` returns a group (a plinth, a top with a lit rim and a cage octagon, a glow on the roof) that shares one geometry set and one material set with every other platform, so a pedestal costs three draw calls and no memory. The stage moves and sizes it with `position.x` and `scale` (x and z): the hero's platform (radius 0.66 since D86, 1.0 in the first build) follows him and eases to a pedestal (0.54, then 0.8) when a partner stands beside him, and the fit makes it smaller where the room is narrow (D85); the partner's is made with him, hidden until the pair stand apart, and taken away with him (`removePlatform`). The blobs stay on top as contact shadows. | V3's party pedestals are these. Two pedestals leave a gap between them at the 1.8 m the pair stand apart. |
| D80 | The backdrop is layers on spheres and cylinders round the middle of the roof, seen from the camera 4.1 m in front of it, drawn first and in this order: the dome (radius 46 m, vertex colours by elevation), the moon (38 m), a far skyline (30 m, 130 degrees wide) and a near skyline (22 m, 84 degrees wide). They write no depth and ignore the fog (they are their own haze). The skylines' buildings are set by elevation above the camera's horizon (the tallest tower 7.4 degrees, the valley under the moon 1.8), so the picture reads the same on every tier. The moon stands 5.3 degrees up (6.2 in the first build, D89) and 46 percent of the way from the middle to the edge of the picture whatever the window's shape, and is smaller on a phone held upright (`moonDirection`, `moonScale`). The camera's far plane is the dome's radius plus 20 m (66 m, was 40). | One rule for the layout of the sky; the hero is in front of all of it. The moon in the corner clears the friends card at 1920 and 844 wide. |
| D81 | The spotlight beams are three cones merged into one mesh and drawn with a small `ShaderMaterial` (additive, unlit): the colour is bright where a cone faces the camera and gone where it turns edge-on, and it fades toward the floor. The plan said additive unlit cones; the first build used a plain material and read as panes of glass. The dust is 120 points on high and 70 on medium, none on lite, moving on the CPU in one buffer that is written, never allocated; with motion reduced the dust and the beams stand still. | No fixed-function material gives a soft edge. Ten lines of shader are cheaper than a texture and read as light in dusty air. |
| D82 | The light count is as before (high 5, medium 4, lite 2) and each light has a role on the roof: the hemisphere is moonlit sky over a dark roof, the key is the warm spot from the front left, the rim is the moon from behind right, the fill is warm from the front right, and on high the fifth is a cool point light low in front of him that lights his legs from the platform (2.4 candela, not the first build's 9, which burnt his shins white). Glow settings: strength 0.6, radius 0.55, threshold 1.1; the environment 0.3. The rim of the platform is past the threshold on high, so it blooms; on the tiers without the glow it is brighter by itself and the glow on the roof is stronger. | `lightCount` tests keep the number. The lamp's strength was found by looking at his legs. |
| D83 | One night, three places. `--cr-gym-backdrop` is `#0d1335` and `GYM_SKY.backdrop` in `gym-backdrop.js` is the same colour (a test reads the CSS and compares). `--cr-gym-backdrop-image` is a vertical gradient (sky, the glow of the city, the roof) that ends in it; the veil, the boot skeleton and the preview scene paint it, and the no-WebGL panel paints the flat colour. The old near-black `#0f1013` is nowhere. | The dip between the gym and the arena and the first paint now match the picture they come from. |
| D84 | Fog is set on the scene before it compiles (`THREE.Fog`, colour `#1b2253`, from 8 m to 36 m) and the stage's first compile is checked to have it, the sky and the platform in the scene (a fog change rebuilds every program). Dispose frees the backdrop, the room and every platform: the backdrop counts its own geometries, materials and canvas textures, the room does the same and also walks its group for the geometry a merge made, and tests check that each of them received a dispose event. | The compile in `gym-stage.js` is the only place a shader is built; a fog added later would stall the first frame. |
| D85 | The hero's platform is part of what the camera fits (Lobby v2 repair of V2). `fitHero` in `gym-camera.js` works out, for the Gym and Social poses (`pose.platform` is 1), the biggest platform the free width takes, then the pose that holds him and the front of that platform (rim and skirt, `footingFront`) between the bar and the stack, with 24 px clear of whatever lies under or beside the platform (a panel, the rail, the sheet) and 12 px of the window's own edge (`FOOTING`, and `FOOT_AIR` in `gym.js`; a test pins the two together). The free rectangle gains `air` and `reachLeft`; `insets()` returns them (`air` is 24, or 12 where nothing stands under him; `reachLeft` is the rail's right edge, which a screen narrower than 1100 px, where he is centred on the screen, needs because the room he is centred in does not stop at the rail). The platform is smaller where the width is short, never below 0.4 m for one fighter or 0.35 m under each of two. The stage sizes both platforms by the result every frame, and `debug().platform` (and `gymLook().platform` on the page) reports their boxes. The `share` rule (92 percent of the sure room) is for a hero alone; with a platform the room between the bar and the stack is the rule. | The platform was drawn but not fitted: the name plate and the slots covered its front third at 1920x1080 and 1366x768, and at 844x390 the disc ran off the bottom edge. A podium is only a podium if all of it shows. |
| D86 | The platform is a low pedestal: radius 0.66 m (0.54 for a pair's), the roof 8 cm under its top (`ROOF.floorY` -0.08, was -0.14), so the skirt is 8 cm tall. With the whole platform in the fit, the first build's 1.0 m and 14 cm would have taken the hero down to 68.2, 66.5 and 71.3 percent at 1920x1080, 1366x768 and 844x390 (170, 115 and 46 px below his toes; computed with the camera module, same layouts); 0.66 m and 8 cm give 75.2, 73.2 and 74.6 (93, 64 and 33 px) and keep him above 72 percent at the three wide sizes. `FOOTING.drop` is the skirt and `FOOTING.skirt` the 1.05 of its foot (a test reads both from the room). | A lower disc is a podium; a taller one is a barrel. Found by measuring the hero fraction with the platform in the fit. |
| D87 | Where the name plate and the party stand, by size (amends D66, D74 and D75). From 1280 px wide, the Gym tab with the drawer shut: one row under the platform (the plate, 320 px, then the two slots), as tall as each other (52 px from 1280 to 1699 px wide, 72 above), centred on the hero, 8 to 12 px from the foot of the window; the stack is one row high. Below 1280 the plate stands above the slots as before. On a phone held sideways (`side`) the column is as wide as the two slots (248 px) and `insets()` gives the stage `left` (the rail's right edge) and `right` (the column's left edge): he and his platform stand in the room between them. On a phone held upright, alone (no partner in the picture), the plate and the one slot that is not `You` share one row 220 px above the foot (228 and 236 with bigger type) and the static `You` slot is not drawn, because the plate has his name; the ready button of a party stays. `insets()` starts the stack at the higher of the plate and the slots. | One row is 44 to 72 px where two were 96 to 148, and that is what lets the hero and the whole platform fit. |
| D88 | The fit keeps more between his head and the bar when a platform is in it (10 px, and 18 for two), because the model of his head (GUARD_FACTOR and NEAR, measured on one fighter facing the camera) is within about 5 px of the real one alone and about 8 px when he is turned toward a partner. Measured on the page with two fighters at 844x390: hair 2 px under the bar with the first margin. | The tests measure every vertex of the posed body; the camera model is an approximation. |
| D89 | The moon stands 5.3 degrees above the horizon (6.2 before): the picture is raised now that the platform is in the fit, and the moon's top was behind the bar at 1920x1080. Amends D80. | Read on the screenshot. |
| D90 | One scaling unit: `--u: min(1vh, 0.5625vw)` (Lobby v2 step V3, amends D68 from planned to built). The bar, the cards, FIGHT and the type are clamps of it in `gym.css`: bar `clamp(44, 6u, 80)`, mode and Spotlight card width `clamp(220, 36u, 520)`, friends column `clamp(300, 34u, 480)`, FIGHT height `clamp(52, 8.6u, 108)` (60 on a phone held upright), mode row `clamp(44, 6.2u, 84)`, gap `clamp(8, 1.1u, 20)`, gutter `clamp(12, 1.7u, 32)`, and four type sizes (13 to 22, 15 to 26, 18 to 34, 24 to 60 px, each times `--cr-text-scale`). Every 16:9 screen gets the same shares: the card is 20.2 percent of the width and FIGHT 8.6 percent of the height at 1920x1080, 1366x768 and 1280x720; a phone sits on the floors (44 px bar and rows, 220 px card, 52 px FIGHT, 13 px small type). The two pixel steps of the old file (1700 px and 900 px) are gone from the sizes; 900 px and 500 px remain only as the line where a different layout begins (the compact card, D93; docked tags, D95). | The old rail was 296 px at every size, 4 percent of a 1920 screen. The reference's action block is about a fifth of the width. One unit makes the chrome grow with the hero (which is a share of the height) instead of beside it. Computed from the real tokens by `gym-layout.test.mjs`. |
| D91 | The top bar is larger and softer (amends D63's size, not its scrim): 65 px at 1920x1080, 46 at 1366x768, 44 on a phone; tabs, wallet, profile chip and status in the first two type sizes (18.9 px at 1920, 15 px at 1366); the buttons in it grow with it, to 56 px; a 35 percent soft edge under it; the wordmark a size up. It stays a scrim of the surface colour of 0.88, the least rule 3 allows (a test reads the token), so it is as translucent as the rules let it be, and solid on a phone (D76). The type is bigger, so the optional words wait for more room at Large and Larger text: the Settings label and the wallet's words from 2240 and 2800 px (were 1920 and 2240), the status line from 2800 and 3200, the wordmark from 1792 and 2048 (measured at 1920x1080 at Large before the change: the tabs had 350 px and Social was cut). | The reference's bar is bigger than the old 56 px at 1920 and sits on the picture. Rule 3 (4.5:1 over any scene) is why it is not clearer. |
| D92 | The offsets the old layout coupled by hand are one token each. `--cr-gym-left` (the gutter and the card width) is where the left cards end: the docked party, Customize's and Shop's phone caption and the free middle read it, and `--cr-gym-fight-w + 16px` is gone from `gym-social.css`, `gym-customize.css` and `gym-shop.css`. `--cr-gym-sheet` (232 px, 240 and 248 at Large and Larger text) is the height of the sheet of a phone held upright, and every `224px`, `220px`, `228px` and `236px` that stood on it (the party row, the caption, Customize's and Shop's sheets) is `var(--cr-gym-sheet)` or the sheet less 4 px. The sheet is 8 px taller than the rail it replaced because FIGHT is 60 px on a phone held upright (was 52). The boot skeleton is made of the same tokens as the real card (`.cr-boot-rail`, `--cr-gym-rows`, `--cr-gym-row-h`), so it does not move when the page takes over. | One number per fact: a change of the card is one edit, and a test (`gym-layout.test.mjs`) fails on a literal. |
| D93 | The mode card (amends D23, keeps D4: the button is still FIGHT). A card at the bottom left, `--cr-gym-card-w` wide, with each mode as a row of its name and one dim line ("Practice vs CPU / Spar against the CPU", "Private Room / Fight a friend with a code", "Quick Match / Find an opponent now"), the reserved row (Match options or the Room chip, 44 to 64 px, as before so the card never changes height), and FIGHT as a gold block under them (93 px high and 363 wide at 1920, 45 px type; a ledge under it). The chosen row has a gold edge and a filled marker (a shape, not only a colour). The line that said what FIGHT does is now said to a screen reader (`aria-describedby`) and drawn only by the compact card: a window 900 px wide or less, or 500 px tall or less, has the segmented control with the short names, the line above FIGHT and the 44 px floors, as in D32. | The reference's PLAY block sits in a mode card with the mode name. The lines let a player see what a mode is before choosing it. |
| D94 | Spotlight: a static card at the top of the left column, a real catalog item or the player's record. The rule (`spotlightFor` in `gym-spotlight.js`, pure): the cheapest thing in the shop the player does not own yet, first in the catalog's order among equals ("In the Shop / Gold gloves / 250 Cage Cash", a swatch of its real colour, a button to the Shop tab; the kicker reads "You can afford this" once a known balance covers it); with the Shop tab missing or everything owned, the player's record once there is a fight in it ("Your record / 4-1-0 / 4 wins, 1 loss, 0 draws", a button to Career where that tab exists, plain text where it does not); otherwise nothing, and the card is not in the page. The same inputs give the same card: no timer, no rotation, no discount, no loot box. It is drawn from 900 x 620 up and on the Gym tab only. | D70. A card that is a button leads somewhere real; one that cannot is text; one with nothing true to say is absent (7.4). |
| D95 | The party is two pedestals and the name stands on a plate under the hero that follows him (amends D69, D66, D74, D75 and D87 for a tablet's size and up). A screen at least 700 x 501 is "float" (`--cr-gym-tags`, read by `gym.js` `tagMode()`, the exact complement of the "dock" query 699 px or less wide, or 500 px or less tall). The stage shows an empty dim pedestal (`room.addPlatform(x, z, r, { dim: true })`: plinth and top, no glow, the lit one's materials at a third of the glow, no new program, two draw calls) 0.8 m to the hero's right and 1.1 m behind him (`GHOST`) while the party has a free slot (`slots()`), the pose shows the whole fighter, no partner is drawn, and the pedestal fits whole in the free width with 12 px of margin and 30 px for the camera's sway. After every frame it reports (`onTags`) the pixels from the middle of the window of the hero's pedestal, his partner's and the empty one's tag. `gym-tags.js` writes them as `--cr-tag-hero-dx`, `--cr-tag-partner-dx`, `--cr-tag-ghost-dx` and `--cr-tag-ghost-y`, and the style sheets move the plate (his name and Taunt, `--cr-plate-w`, as tall as a slot), the Ready button, the partner's tag and the "[+ Invite]" tag by `transform` only, whole pixels (slot 2 was not: its `top` and `bottom` changed with the camera, and D102 anchors it once). The plate and the slots stand in one row at the foot, 12 px from it, so the stack under him is one plate high. With no room for the empty pedestal the invite tag stands beside the plate on the side the free width holds it, or is hidden (`no-ghost`, `no-room`); the friends list has an Invite on every row. A phone keeps the docked rows of D74, D75 and D87 (the column, the pair row, the sheet row), with the sheet read from `--cr-gym-sheet`. | The reference's party is beside the hero, not in a bar under him. The name on the plate, the slots as tags and the camera's fit as the only thing that decides the room is what lets the hero be centred without a margin for the row. |
| D96 | Quick Match is a row of the mode card only where the service has the flag and the namespace: `createGym(parent, { quickMatch })`, which the shell sets from `gymFeatures(service).quickMatch` and `Boolean(service.matchmaking)`. The row was built in V3 and not drawn, because neither existed. V4 gave the fake both (D105), so the card now lists Quick Match first, it is the cold-start mode (D112) and FIGHT sends `quick` to `gym-quick-shell.js`. The boot skeleton counts three rows (`--cr-gym-rows: 3`), as the fake lists three; a service without Quick Match would show a skeleton one row too tall for the moment before the page takes over. | D5 and D71. The step builds the place for it and does not draw a button that does nothing. |
| D97 | The friends column. From 1366 x 600 in landscape the Gym tab keeps the friends panel open at the right (`--cr-gym-col-w`, 367 px at 1920, 300 at 1366), the handle and the Close button are not drawn, and the party's invites are listed in it (the party layer's own list is hidden); the picture is centred in what is left, between the card and the column. The query is one string in `gym-social.js` (`PERSISTENT_QUERY`) and in the style sheet, pinned equal. Below it the panel is the drawer of D18 behind the handle, as before. The column is as tall as what it holds (D102), not a slab to the foot. What the player chose is kept apart from what is drawn: `onOpenChange` (remembered in `cage-rivals.gym.v1`) says the choice, `onShownChange` says what is drawn, and a window that grows into the column's size changes the second only. | D70. The reference shows presence beside the hero; a drawer hides it. |
| D98 | The name plate is smaller and rounder (a rounded block with a gold edge at the left, `clamp(264, 34u, 520)` wide, `clamp(44, 5.4u, 88)` tall; the card, the column, the plate and a tag are also 12 percent wider at Large text and 24 at Larger, from 1100 px up, `--cr-gym-grow`, so a name stays whole), holds his name and Taunt, and does not move with the tab: on Customize and Shop it is the "Previewing" caption as before, and a phone docks it. The note line about the fighter (loading, slow, failed) hangs above it as before. | D69. |
| D99 | The neon sign hangs 1.8 m right of the middle on a wide window (was 2.5) and 3.6 m on a tall one (`room.setView`, from the stage's layout). | At 2.5 m the friends column covered the second half of "FIGHT NIGHT" at 1366 and up; at 1.8 m on a phone held upright half of it showed at the edge. |
| D100 | What V3 does not do, on purpose. The party's tags are docked rows on a phone (there is no room beside the hero in 390 px, and the pair there is 26 percent of the view already); Spotlight is absent below 900 x 620; the hero is centred in the room between the card and the column, not on the screen, so he is a few px off the middle (heroDx 11 at 1920, -12 at 1366); the friends column cannot be closed from 1366 up; a pair at 1366 and up is smaller with the column open (57 to 61 percent of the view, from the span of two fighters in 750 to 1130 px). `src/main.js` is not touched (D49). | Each is a choice the step records and V5 or the operator may change. |
| D101 | Sky over the hero (repair of V3, amends D63's "his head is kept clear of the bar by BAND_AIR"). The free rectangle has a `head` share: sky kept between the bar's lower edge and the top of his hair while he fits, given up with the bar. `gym.js` asks for 3.2 percent of the window's height (35 px at 1080, 25 at 768, 12 at 390; 2.2 percent, 19 px at 844, on a phone held upright, where the sheet's room is his limit). To pay for it without taking him under 72 percent of the view, the platform's air over the name stack is 12 px (was 24; 8 at a window's edge, was 12; 24 over a sheet as before; the 24 and 12 px beside a panel stay `FOOTING`) and a lone hero's margin is `SOLO_AIR` 5 px (was 10); two fighters keep theirs. Measured on the real page: hero 73.4, 72.3 and 73.5 percent at 1920x1080, 1366x768 and 844x390, the hair 41, 32 and 16 px under the bar (3.8, 4.1 and 4.1 percent of the height). | The hero stood 0 to 5 px under the bar at every landscape size and read as cropped by the UI. The reference has clear sky over the head. The model of the camera reads 0.4 to 1.1 point over the real page (the bounce of his guard), so the test asks the model for 73 percent. |
| D102 | One anchor for the invite tag, and a friends column as tall as what it holds (repair of V3, amends D95's "by transform only, so nothing shifts", which was true of the plate and the partner's tag and false of slot 2). Slot 2 had `top: 0` over the pedestal and `bottom: var(--cr-row-bottom)` in `no-ghost`, and the class toggles with the camera between poses, so the box moved: a layout shift of 0.003 on 5 of 18 tab changes at 1366x768 and twice at 1920x1080 (the shift pass named `.cr-party-slot.cr-party-empty`; the V3 measurement covered the first paint to rest only). Now `.cr-party-gym .cr-party-slot2` is `top: 0; left: 50%` in every state and `--cr-tag-ghost-y`, `--cr-tag-row-y` (`100cqh - row bottom - tag height`, the layer being a size container, `100vh` where there are no container units) and the dx numbers move it by `transform` only; a test pins that no state sets a top, bottom, left, right, margin or size. `tools/preview/shift-loop.cjs` runs the real page through a loop of tabs under a layout-shift observer and samples the tag's layout position on every frame. The persistent column (D97) has `bottom: auto` and `max-height: calc(100% - top - bottom)`: with no friends it is a card of about 290 px at 1920 and 300 at 1366 and the night shows under it; a long list stops at the gutter and scrolls inside. It hangs from the same top, so a row that arrives grows it downward and moves nothing in it. The Social tab's panel and the narrow drawer keep their full height. | The column was a slab to the foot, 60 to 70 percent of it empty black, a fifth of the screen that hid the moon, the skyline and the ring; the reference has a small quiet list at the edge. A shift of 0.003 is far under the 0.1 line, but "nothing shifts" is a rule of the spec (9.1, 7.2), so the claim and the CSS are made to agree. |
| D103 | Match options is a closed disclosure and the invite tag is bound to its pedestal (repair of V3). The reserved row is as tall as a mode row (`--cr-gym-row-h`, in the skeleton too) and Match options is a bordered row with a chevron at its end, the same button to the setup screen, so it no longer reads as a heading with nothing under it. The invite tag's foot stands `TAG_GAP` 10 px over the top rim of the empty pedestal, centred over it, from the pedestal's own screen box (`GHOST.tagHeight` is gone). | The label sat alone between the rows and FIGHT, and the tag floated about 20 to 40 px over the pedestal, so tag and pedestal did not read as one slot. |
| D104 | A phone shows who you are (repair of V3). At 900 px wide or less the profile chip does not draw the record (its box goes with it in every state; the chip's name for a screen reader carries it, and Career shows it) and the name has 12 letters at 844 wide, 9 upright and 8 at Larger text (it was 6, 5 and 4 beside the record). Party slot 1, where it is drawn as a slot (a phone, the Social tab's row), is an avatar glyph (head and shoulders in CSS) and the word YOU in display type with the plate's gold edge, as tall as the plate beside it. | The chip cut the name to "Fight..." and the "You" box beside "+ FRIEND" read as an empty text field. |
| D105 | Quick Match is a service concept, not a screen's. The contract gets `service.matchmaking` (`current`, `subscribe`, `find`, `cancel`), `MatchmakingState` (`idle`, `searching`, `found`, `failed`, with `startedAt`, `fallbackAt`, `giveUpAt`, `opponent`, `searchers`, `error`, `notice`), `Room.mode` (`'private'` or `'casual'`), `ERRORS.NO_OPPONENT` and the constants `QUICK_MATCH_FALLBACK_SECONDS` (8) and `QUICK_MATCH_GIVE_UP_SECONDS` (120). A screen never calls `rooms.join` for a quick match: the room arrives through `rooms.subscribe`, so a relay can assign the room itself. `error` and `notice` are two fields beyond the proposal on issue 23 and need a follow-up comment there. See 8.9. | Comment on issue 23 before the code. `error` says why a search failed so a screen can name it; `notice` says how a search the player did not end ended ("Search ended: you joined a party."). |
| D106 | How the fake pairs. A searching tab says `queue: { since, gameVersion }` in its presence heartbeat, so a tab that goes away leaves the queue within `STALE_AFTER_MS` and a pair is never made with a tab that is not there. Each tab sorts the searchers it can see, itself included, by `(since, tab id)`, which is the same order on every tab, and pairs them in twos from the front. The tab at an even place is the elder and acts: it makes a room of mode `casual` and sends the next tab a `qm-offer` over the bus. The younger tab accepts atomically (searching, not already pairing, same version, not blocked, not in a party of two) and joins; anything else is refused, the elder takes its room down and leaves that tab alone for 4 seconds. A third searcher is at an even place with nobody after it, so it waits for a fourth and never joins a full pair. Two tabs of one person are never paired, and a blocked person is skipped. | The plan: "elder initiates", "tie-break by (since, tabId)", "same gameVersion only, blocked pairs skipped, parties and tabs already in a room refused". Pairing by place in one shared order means two tabs that start in the same millisecond still agree on who is the elder, and a younger tab that is offered two rooms joins one. |
| D107 | A casual room starts by itself. When the second fighter has joined, the authority waits `CASUAL_START_DELAY_MS` (2 seconds, the "Match found" moment), sets both ready and starts the match (`casualStart`, `room-authority.js`), then tries every 500 ms until both fighters are set (the page sets its look when the room appears, as for any room), and a room that has still not started after `CASUAL_GIVE_UP_MS` (8 seconds) is left by the authority, which is a failed search for both. A quick match has no readiness to confirm, so the ready flags are set by the rules, not by a button. Its rules are the defaults (3 rounds, open weight) with walkouts off: it goes straight to the cage. A casual room that went back to its lobby after a match that failed does not start again by itself. | The plan: "casual rooms auto-ready and auto-start". Walkouts off keep a quick match quick; the rounds are the room default (the setup menu's Rounds picker belongs to Practice). |
| D108 | The fallback belongs to the screen. The service reports `fallbackAt` (`startedAt` plus 8 seconds) and never starts a fight against the CPU itself. At that time the quick shell leaves the queue (`cancel`) and starts the existing offline fight against a CPU named "Sparring partner (CPU)": the fight is recorded as `offline` and pays as `offline`, no room is made, and the scorebug, the HUD bar and the result panel use the name. It fires once per search. A `failed` state (the opponent left in the "Match found" moment, the pairing did not start in 10 seconds, no opponent for 120 seconds) goes to the same fallback at once, so the player is never left with nothing. The 120 second give-up is the service's own, for a screen that missed the 8 seconds. | The operator's decision: pair real tabs first, then a labelled CPU in 8 seconds, always a fight, no dead end. A search the service gives up on still has to end in a fight. |
| D109 | What the card shows while it runs. The reserved row of the mode card (D103) reads "Searching 0:05" with Cancel at its end, or "Match found", or "Sparring partner (CPU)" (no Cancel: the fight is loading). Above the card, in the free middle of the left column where the failed-fight message stands, a panel with a gold edge on a solid surface says where it stands, one line on what happens next, one hint (for a player alone: "Nobody else is searching. Open a second tab and search there to test Quick Match.", shown only when the fake has no other searcher; at Match found: "Your opponent is another tab of this browser.", which the fake says and a relay would not) and the honesty line of the lobby (`HONESTY_LINE`: no netcode yet, the opponent is the CPU on your screen, the host's result counts). FIGHT reads Searching or Starting, keeps its colour and has no spinner (the label changes width between the two, and a spinner after it moved with it, a layout shift read on the real page), and the mode rows are `aria-disabled`; Cancel is the only live control, takes focus when the search starts from the gym and gives it back to FIGHT when it ends, and Escape does the same. The state is a polite `role="status"` line said once; the clock is `aria-hidden`. Each line of the panel has two layers on one grid cell, its words and an invisible copy of the longest words it held in this search, so the panel is the height of its tallest state and its top edge never moves (a first build moved it by 0.003). On a phone held sideways the panel is the title and the honesty line only. | Spec 7.1 and 7.2 (no layout shift), 7.4 (absent beats coming later), 7.7 (focus, status, contrast) and the plan's "Searching and Match found panels with the honesty line and a Cancel". |
| D110 | What ends a search. The player (Cancel, Escape). The Gym being taken over: when it is hidden for Practice from Match options, the online hub or any fight, a plain search is cancelled; a pairing that is made is not, because its match starts by itself. The service: when this tab joins any other room (a link, a party's room) or makes one, the search ends with a line; a party that grows a partner ends it too ("Search ended: you joined a party."); a pairing on its way refuses `rooms.create` and `rooms.join` with `WRONG_STATE` and the words "Finding an opponent. Cancel the search first." A tab that is closed says goodbye on the bus and leaves the queue at once, and one that goes quiet leaves within 3.5 seconds. FIGHT in Quick Match with a partner in the party is refused (`ALREADY_IN_PARTY`, "Leave your party to find an opponent, or fight your partner in a private room.") and the words are shown where FIGHT is. | The plan: "Search ends on starting Practice, accepting a party invite, a room link and tab close", and "party refused". |
| D111 | A quick room is invisible to everything else. It is never `joinable` for a friend, never becomes a party's room, shows its members as "In match" (it has no lobby), shows no room chip, and never opens the lobby (`main.js`: the room subscription and the badge skip `mode === 'casual'`). A reload in the "Match found" moment loses the search and leaves the casual lobby, and the other tab is told. After the match the result panel offers Rematch (the room's vote), Find another opponent (leave the room, land in the Gym, search again) and Back to Gym (no lobby, no question once the match is over), and the record and the wallet take mode `casual`. A casual room called off while it loads, or one whose opponent left, is left and the Gym says so with the room's words (never "Back to the lobby"). | The plan: "quick rooms hidden from joinable and never opening the lobby", "records and wallet with mode casual". |
| D112 | The default mode is Quick Match (amends D22 and Q16). A cold start still lands in the Gym with FIGHT focused, and Enter now starts a search that ends in a fight within about 8 seconds (in a second when another tab is searching). Practice is one click from the row and Private Room too, so the worst case to a Practice match is still 2 clicks. The mode is still not remembered. | The operator: "Default mode becomes Quick Match (always a fight within 8 s)". |
| D113 | A bug the casual tests found and V4 fixes for private rooms too. A host who left a finished match from the result panel (Main menu) saw the room's last snapshots on the way out taken for a match found after a reload: the controller showed a result again, then was told the room was gone and sent the player to the online hub with "You are no longer in that room" before the Gym. Leaving now ignores the room's snapshots until the room is gone (`leaving` in `online-match.js`), and a test pins it for a private room. | Found by running `findAnother` on the host of a quick match; reproduced on the base build with the host of a private one. |
| D114 | What V4 does not do, on purpose. There is no netcode: two tabs that pair each fight a CPU and only the host's result counts, and every panel says so (D109, the result note). There is no "Searching" presence word for friends (a searching tab shows "Online", a quick room "In match"), no queue for a party of two, no Ranked, no relay (issue 21 decides polling and the room code), and the 120 second give-up is the service's and is not reached in the Gym, because the screen falls back at 8. | Scope: the plan's V4 and the operator's honesty limit. Each is an open issue in 9.14. |
| D115 | A Quick Match search where there is the least room (repair of V4, amends D109's "on a phone held sideways the panel is the title and the honesty line only"). Measured at 844 x 390 and 1.4: the card is a list of rows and fills the column (y 69 to 378 of 390), so the panel was 10 px with 181 px of content, SEARCHING was 219 px in a 200 px block, and "Searching 0:05" was cut to "SEARC..."; at 1.2 the panel was cut in the middle of the honesty line (136 px in 102) and SEARCHING was 202 in 200; at 390 x 844 the panel was 171 px tall at y 450 to 620, over the shins, the feet and the platform; at 1366 x 768 and 1.4 it had 244 px for 301. The panel is now pulled down over the mode strip or the rows, which a search locks and hides while it lasts, by a negative bottom margin that counts them (the strip: the card's padding, 44 px, the 4 px gap and 5 px; the rows: the same with 3 x 44 px and 2 x 2 px), so the layout gives it the column's free height plus theirs and its bottom edge stops 3 px above the card's row; the card does not change. On a phone held sideways it is 330 px or 39 vw wide (the honesty line is four lines); upright it drops the hint for a second tab, and at Large and Larger the line under the title too, so the platform and both feet stay in view. FIGHT's label and the row's words are a size smaller while it searches (0.06 em spacing at 1.2, 0.84 of the size at 1.4; the row's word and clock take a line each, 0.9 and 0.8 of the size). At a laptop's height with bigger text Spotlight, which a search locks anyway, is not drawn while it lasts. The line under the title is "If nobody answers in 8 s, the CPU steps in." (one line where it can be). | The reviewers measured the defects on the real page; the first repair screenshots did not show two of them (1.2 at 844 x 390, 1.4 at 1366 x 768), so the checks compare `scrollWidth` and `scrollHeight` with the client size of FIGHT, the row's words, Cancel and the panel at each size. |
| D116 | The reserved row is never a blank band (repair of V4, amends D103 and the "the row is absent when idle" of the states table). In Quick Match, idle, it is a quiet line on a dim outline, the height of a mode row: "IF NOBODY ANSWERS" and "CPU steps in after 8 s" (the number is `QUICK_MATCH_FALLBACK_SECONDS`), one line, "CPU steps in after 8 s", on the compact card; in Private Room with no room: "A ROOM OF YOUR OWN" and "Make one or join with a code". Practice has Match options, a room has its chip, a search has the search row. It is not a control (no hover, no focus, no gold), a screen reader hears one sentence ("If nobody answers, the CPU steps in after 8 seconds."), and the card keeps its height from idle to searching. | Open issue 2 of 9.14: at 1920 the empty row was a 95 px band above FIGHT and the card read as unfinished. |
| D117 | The friends column is a small tile (repair of V4, amends D102). With no friends, requests or party invites it was a flat 365 x 290 box at 1920 (300 x 300 at 1366) with a field and two help paragraphs, heavier than FIGHT and over the moon. Now: the title and where it is on one row, the add field, and one line ("No friends yet.", said in the field's message line and given up to a message of the field's own): 120 px at 1920, 112 at 1366, 128 at 1366 and 1.4. The explanation of the field ("3 to 16 letters...") stays in the DOM, clipped, as the field's description for a screen reader. The head, the padding, the field and one line of room for messages are the same in every state, so a friend that arrives from another tab only grows the column downward: a first build changed the head with the state and moved it 24 px, read on the real page with two tabs, and the final build has no shift from it. The backing stays at 0.88 (rule 3, `gym-contrast.test.mjs`), so what makes it lighter is that there is less of it. The drawer a player opens below 1366 and the Social tab are unchanged. | The operator's reference has friends as a small presence strip; the visual reviewer measured the column as the second heaviest object on the screen, ahead of FIGHT. |

### 1.4 Deviations forced by the environment

| Deviation | Effect |
|---|---|
| This machine has no GPU. The browser renders in software at about one frame per second. | The 60 fps and 30 fps budgets in 6.5 and the under-100-ms response claim cannot be measured here. They are verified by structure (pure logic in Node tests, handlers that set state synchronously) and recorded as to-do checks on real hardware in the final report. Screenshots are still taken at three sizes and three quality tiers. |
| Network access is restricted, so no CC0 audio can be downloaded. | Step 8 synthesizes UI sounds, gym ambience and a menu loop with WebAudio, in original code, behind a small pack interface. CC0 files can be dropped in later. Nothing is added to `docs/CREDITS.md` for synthesized sound except one line saying so. |
| No new assets can be fetched for the gym props. | The room, bag, lockers, mirrors and ring corner (since Lobby v2 step V2: the rooftop, the sky, the platform, the bag and the ring corner) are procedural geometry with small canvas-drawn textures. No new files under `assets/`. |
| Wireframes are ASCII. | Pixel sizes are given in tables next to them. |

### 1.5 Findings from reading the code

These are facts about the code as it is. Each one shaped a decision above.

| # | Finding | Consequence |
|---|---|---|
| F1 | The fake identity id is kept in session storage (`src/services/fake/identity.js`: "so it belongs to one tab"). Records are keyed by that id (`main.js` `myRecord()`), so a player's record starts empty in every new browser session. | The profile chip and Career would show a record that resets. D9 keeps wallet and inventory per device; the record fix is Q1. |
| F2 | `main.js` line 98 creates the WebGL renderer with no try/catch. Without WebGL the page throws and stays blank. | D20 and section 6.8. |
| F3 | There is no gamepad code anywhere under `src`. | Gamepad navigation is new work (step 8). The fight itself is not gamepad playable either, which is gameplay's area (Q6). |
| F4 | `post-fx.js` closes over the scene it was made with. There is no way to draw another scene through the same composer. | One small additive method, `setScene`. |
| F5 | `fight.js` holds a single fight in module state and throws "dispose the current fight first" (`createFight`, `if (scene) throw`). `buildFighter` is not exported. | The gym fighter cannot reuse the fight. D2. |
| F6 | Measured with the Node harness environment (`tools/strike-harness/node-env.mjs`) and the real FBX files: the Male body is 14,318 triangles in 3 meshes, the Female 15,060; hair is 830 to 2,906 triangles (Buzzed 830, Long 2,906); the hidden driver rig mesh is 1,306 and is never drawn. Clips: Warming_Up 6.30 s, Bouncing_Fight_Idle 2.97 s, Punching_Bag 3.23 s, Taunt 2.83 s, Standing_Taunt_Chest_Thump 2.83 s, Standing_Taunt_Battlecry 2.83 s, Standing_Fist_Pump 3.50 s. | The budgets in 6.5 are built from these numbers. Shorts and gloves meshes were not measured. |
| F7 | `--cr-red` (#d63a44) and `--cr-blue` (#3b6fe0) are 4.02:1 and 4.01:1 on `--cr-surface`. `--cr-dim` is 3.66:1 on a 72 percent scrim over a white backdrop. | Red and blue are never used as text colour; panels over the 3D view use an 88 percent scrim or a solid surface. Numbers in 7.5. |
| F8 | `settings.js` shows `SOUND_NOTE` ("Sound settings will appear when the fight has sound.") as a permanent line. | It is a coming-later note, so it goes in step 8. |
| F9 | `fighter-store.js` keeps three shape slots (`red`, `blue`, `online`) in `cage-rivals.fighters.v1`; the model, skin, shorts and gloves pickers are not kept and reset to roster defaults. | The look store (5.4) is new, not a migration. |
| F10 | Offline fights go into `records.js` only; `history.list()` returns private matches the fake service saw (up to 50). | Career builds its list from both (section 3, Career row). |
| F11 | `src/services/`, `src/shell/` and `src/quality.js` are not in the CLAUDE.md folder table. | Treated as arena-owned, as they are today. Q4 asks to list them, and `src/arena/gym/`. |
| F12 | `src/vendor/three/addons` holds only the files listed in `docs/CREDITS.md`; `Reflector` is not one of them. | The gym's mirrors were baked images, not live reflections (6.2); step V2 took the mirrors away with the room. |

## 2. Wireframes

### 2.1 How to read them

Each frame is the whole viewport on a grid of 96 columns. The frames are schematic, not to scale: a drawn button is far wider than a real one, the fighter is drawn at about a third of its real height so the labels fit, and `CC` and `[x] 300 CC` stand for the full words ("Cage Cash 1,250" at 1366 px and up, "Costs 300 Cage Cash." on a Locked card, 7.5). The numbers in 2.2 and the fit check in 2.4 are what count. The sizes are:

- 1920x1080 (desktop)
- 1366x768 (small laptop)
- 844 wide by 390 tall: a 390x844 phone held in landscape. This is the width and height the page sees, so `max-height: 560px` rules (the existing short-screen rule in `home.css`) apply.

Legend: `[ ]` is a button or chip, `[Gym]` is the active tab, `(2)` is a count badge, `##` is a colour swatch, `*` and `o` are presence dots (always next to a word), `CC` is Cage Cash, `[x]` is a locked item, `v` is a menu arrow, `[...]` is a menu button, `[Taunt]` is the keyboard and touch way to taunt. The fighter silhouette is the 3D fighter drawn on the shared canvas; everything else is DOM over it. The top bar, the rail and the panels never change size when data arrives (see 7.2).

Three things hold on every frame:

1. FIGHT is bottom left on every tab, at the foot of one fixed stack: the mode selector (a radio list, or a segmented control at 844 wide), a reserved row for Match options or the Room chip, the line that says what FIGHT does, then FIGHT. The stack is the same on every tab, so FIGHT never moves.
2. The friends panel is a right-hand panel on the Gym tab. On the Social tab the same data fills the main area instead, so the panel is not drawn twice.
3. The party slots sit under the fighter on the Gym tab, and on the Social tab too, except at 844 wide where they are the first row of the Social panel.

### 2.2 Layout metrics

| | 1920x1080 | 1366x768 | 844x390 |
|---|---|---|---|
| Top bar height (a 0.88 scrim over the picture since Lobby v2, D63; 6u since V3, D90 and D91) | 65 px | 46 px | 44 px |
| Wordmark | shown | shown | hidden |
| Tabs | text, 18.9 px | text, 15 px | text, 13 px; the strip scrolls sideways inside itself if it must, the active tab is scrolled into view, and a half-visible tab at the edge shows there is more |
| Wallet label | "Cage Cash 1,250" | "Cage Cash 1,250" | "CC 1,250" (the Shop header and the buy dialog spell out Cage Cash) |
| Right cluster | wallet, profile chip, gear, status word and dot | same | same; the long status text ("Local test mode: ...") is dropped, the word and dot stay |
| FIGHT button (the block of the mode card since V3, D93; 45, 32 and 24 px type) | 363 x 93 px | 258 x 66 px | 202 x 52 px (a phone held upright: the card's full width, 60 px) |
| Mode selector (every tab) | radio list, a name and one line in each 67 px row | the same, 48 px rows | segmented control with the short names, 44 px high, 202 px wide, and no line under each; a radio list instead when the labels do not fit at the chosen text size |
| Mode card, bottom to top (V3, D93) | FIGHT 93, reserved row 54, two mode rows of 67 (the card 389 x 332 px with its padding and gaps; the line above FIGHT is only said to a screen reader) | 66, 44, two rows of 48 (277 x 247 px) | 52, line 40, reserved row 44, selector 44 (220 x 210 px; the selector is 132 for three rows at larger text) |
| Spotlight card (V3, D94) | 389 x 125 px, at the top of the left column | 277 x 90 px | absent (under 900 x 620) |
| Friends panel | a column, 367 px wide, open at the right from under the bar to the foot (V3, D97) | a column, 300 px | drawer, 300 px, slides over the 3D view; closed by default (a drawer too from 900 to 1365 px wide, and under 600 px tall) |
| Collapsed friends | not drawn: the column is open (D97). Below 1366 px, a presence card 144 px wide (the floor of 16u, D77 and V3; 128 on a phone) under the top bar at the right edge, as tall as its words: "Friends" with a chevron, "3 online" and, only with requests, "2 requests" | the column | 128 px wide |
| Party slots | tags on the pedestals, 281 x 58 px (the plate under the hero is 367 x 58 and one row with them, D95) | 200 x 44 px tags (the plate 264) | two chips, 120 x 44 px, docked by the plate (on the Social tab they are the first row of the panel) |
| Customize grid | 3 columns of 140 px cards | 3 columns of 120 px | 3 columns of 104 px |
| Customize and Shop panel width | 476 px | 416 px | 352 px |
| Career and Social panel width | 640 px | 560 px | 400 px |
| Customize categories | vertical list at the left, above the rail | same | a strip of four buttons on top of the grid: a left list (204 px) plus the rail (212 px) is taller than the 346 px under the bar |
| Page scroll | none | none | none (regions scroll inside themselves) |
| 3D camera | the hero (the fighter in guard, as seen) fills 72 to 80 percent of the view height on Gym and Social (76.9 at the pose, 74.3 at 1366x768 where the bar and the stack leave less room, 2.5), 80 percent standing on Shop and Customize Body (6.2) | same | same, with the view offset so the fighter sits in the free middle (2.4, 2.5) |

Portrait phones (390x844 as held normally) are not wireframed, as the brief asked for landscape. Rule for them: one column, the fighter on top (45 percent of the height), the active tab's content below as a scrolling sheet, FIGHT pinned to the bottom edge at full width, the friends panel a full-height sheet. The horizontal-scroll check in step 1 runs at 390x844 as well as at 844x390.

### 2.3 The frames

These wireframes are the step 1 gym: a room with mirrors, lockers, a heavy bag and a ring corner. Lobby v2 step V2 replaced that room with a rooftop (2.5, D67, D78 to D84); the 2D layout drawn here is what V1 and V3 change.

#### 1920x1080

```text
Gym tab, friends panel collapsed
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS [Gym] Customize Shop Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                          [ mirror ] [ mirror ] [ mirror ]                      +------------+  |
|                                                                                | Friends    |  |
|                                                                                | 3 online   |  |
|  lockers                                .-.                                    | 2 requests |  |
|  |=|=|=|                               ( o )                 +=ring corner=+   +------------+  |
|                                       __|#|__                                                  |
|              |                        / |#| \                                                  |
|             (#)                         |#|                                                    |
|             (#)                        /| |\                                                   |
|          heavy bag                    / | | \                                                  |
|                                         / \                                                    |
|                                        _/ \_                                                   |
|                                                                                                |
|                                  Kai  [Taunt]  (click the fighter: taunt)                      |
|                                                                                                |
|                                                                                                |
|                                                                                                |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |   +------------------+ +------------------+                           |
| |        FIGHT         |   | Kai (you)  ready | | [+ Invite]       |                           |
| |                      |   +------------------+ +------------------+                           |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Gym tab, friends panel open (a party of two)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS [Gym] Customize Shop Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                        [ mirror ] [ mirror ]               +- Friends: on this device ---[>]-+ |
|                                                            | [Add by name.......] [Add]      | |
|                                  +=ring corner=+           | Requests (2)  [v]               | |
|  lockers                 .-.               .-.             |                                 | |
|  |=|=|=|                ( o )             ( o )            | * Mara  Online                  | |
|                        __|#|__           __|#|__           |   [Invite] [...]                | |
|                        / |#| \           / |#| \           |                                 | |
|                          |#|               |#|             | * Rook  Online                  | |
|                         /| |\             /| |\            |   In your party   [...]         | |
|                        / | | \           / | | \           |                                 | |
|                          / \               / \             | * Sam   In lobby                | |
|                         _/ \_             _/ \_            |   [Join] [...]                  | |
|                                                            |                                 | |
|                      Kai  [Taunt]       Rook (party)       | o Dex   Away                    | |
|                                                            |   [Invite] [...]                | |
|                                                            |                                 | |
|                                                            |   Juno  Offline                 | |
| +- Mode ---------------+                                   |   [...]                         | |
| | (*) Practice vs CPU  |                                   |                                 | |
| | ( ) Private Room     |                                   |                                 | |
| +----------------------+                                   |                                 | |
|  [Match options]                                           |                                 | |
|  Practice: you vs CPU                                      |                                 | |
| +----------------------+                                   |                                 | |
| |                      |   +------------+ +------------+   |                                 | |
| |        FIGHT         |   | Kai  ready | | Rook ready |   |                                 | |
| |                      |   +------------+ +------------+   |                                 | |
| +----------------------+                                   +---------------------------------+ |
+------------------------------------------------------------------------------------------------+
```

```text
Customize (the camera pushes in; hover or focus previews, click or Enter equips; on touch the first tap previews)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym [Customize] Shop Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
| +- Category -----------+                           +- Shorts --------------------------------+ |
| |  Body                |                           | +-----------+ +-----------+ +-----------+ |
| | [> Shorts]           |                           | |## Red     | |## Blue    | |## Black   | |
| |  Skin                |          .-.              | |Equipped * | |Owned      | |Owned      | |
| |  Gloves              |         ( o )             | +-----------+ +-----------+ +-----------+ |
| +----------------------+        __|#|__            | +-----------+ +-----------+ +-----------+ |
|                                 / |#| \            | |## White   | |## Gold    | |## Green   | |
|                                   |#|              | |Owned      | |[x] 300 CC | |[x] 300 CC | |
|                                  /| |\             | +-----------+ +-----------+ +-----------+ |
|                                 / | | \            | +-----------+                           | |
|                                   / \              | |## Purple  |                           | |
|                                  _/ \_             | |[x] 300 CC |                           | |
|                                                    | +-----------+                           | |
|                            Previewing: Gold shorts |                                         | |
|                                                    |                                         | |
|                                                    |                                         | |
|                                                    +-----------------------------------------+ |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |                                                                       |
| |        FIGHT         |                                                                       |
| |                      |                                                                       |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Shop (fixed catalog; Owned, Equipped and priced cards)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym Customize [Shop] Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                        +- Shop ----------------------------------------------+ |
|                                        | [All]  Skin  Shorts  Gloves                         | |
|                                        |                                                     | |
|                     .-.                | +--------------+ +--------------+ +--------------+  | |
|                    ( o )               | |## Gold       | |## Green      | |## Gold       |  | |
|                   __|#|__              | |shorts        | |shorts        | |gloves        |  | |
|                   / |#| \              | |[x] 300 CC    | |[x] 300 CC    | |[x] 250 CC    |  | |
|                     |#|                | +--------------+ +--------------+ +--------------+  | |
|                    /| |\               | +--------------+ +--------------+ +--------------+  | |
|                   / | | \              | |## Blue       | |## Purple     | |## Red        |  | |
|                     / \                | |gloves        | |gloves        | |shorts        |  | |
|                    _/ \_               | |Owned         | |[x] 250 CC    | |Equipped *    |  | |
|                                        | +--------------+ +--------------+ +--------------+  | |
|                                        |                                                     | |
|                                        |                                                     | |
|                                        |                                                     | |
|                                        +-----------------------------------------------------+ |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |                                                                       |
| |        FIGHT         |                                                                       |
| |                      |                                                                       |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Shop, purchase confirm open (focus starts on Cancel; Escape closes)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym Customize [Shop] Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                        +- Shop ----------------------------------------------+ |
|                                        | [All]  Skin  Shorts  Gloves                         | |
|                                        |                                                     | |
|                     .-.                | (catalog dimmed behind the dialog)                  | |
|                    ( o )               |                                                     | |
|                   __|#|__              |     +- Buy Gold shorts? -------------------------+  | |
|                   / |#| \              |     |                                            |  | |
|                     |#|                |     |  Price             300 CC                  |  | |
|                    /| |\               |     |  Balance now     1,250 CC                  |  | |
|                   / | | \              |     |  Balance after     950 CC                  |  | |
|                     / \                |     |                                            |  | |
|                    _/ \_               |     |  [ Cancel ]               [ Buy ]          |  | |
|                                        |     |                                            |  | |
|                                        |     +--------------------------------------------+  | |
|                                        |                                                     | |
|                                        |                                                     | |
|                                        +-----------------------------------------------------+ |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |                                                                       |
| |        FIGHT         |                                                                       |
| |                      |                                                                       |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Career (record by mode and match history; no rank row until a rank exists)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym Customize Shop [Career] Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                    +- Career ------------------------------------------------+ |
|                                    | Record 5-1-0   Practice 4-1-0   Private 1-0-0           | |
|                                    | Cage Cash earned 650                                    | |
|                 .-.                |                                                         | |
|                (o o)               | Recent fights                                           | |
|                /|#|\               | Win   vs CPU   KO, round 2, 0:41                        | |
|                 |#|                | Win   vs Rook  Decision                                 | |
|                _/ \_               | Loss  vs CPU   TKO, round 1, 0:55                       | |
|                                    | Win   vs CPU   Decision                                 | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    +---------------------------------------------------------+ |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |                                                                       |
| |        FIGHT         |                                                                       |
| |                      |                                                                       |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Social (full friends manager, every action visible; party slots under the fighter)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym Customize Shop Career Social(2)      CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|             .-.              +- Friends: on this device -------------------------------------+ |
|            ( o )             | [Add by name..............] [Add]                             | |
|           __|#|__            |                                                               | |
|           / |#| \            | Requests (2)                                                  | |
|             |#|              |  Nova  [Accept] [Decline] [Block]                             | |
|            /| |\             |  Pike  [Accept] [Decline] [Block]                             | |
|           / | | \            |                                                               | |
|             / \              | Sent                                                          | |
|            _/ \_             |  Tess  waiting  [Cancel]                                      | |
|         Kai  [Taunt]         |                                                               | |
|   +----------------------+   | Friends                                                       | |
|   | 1 Kai (you)  ready   |   |  * Sam   In lobby  [Join]   [Remove] [Block] [Report]         | |
|   +----------------------+   |  * Rook  Online    In your party [Remove] [Block] [Report]    | |
|   +----------------------+   |  * Mara  Online    [Invite] [Remove] [Block] [Report]         | |
|   | 2 Rook  ready [Kick] |   |  o Dex   Away      [Invite] [Remove] [Block] [Report]         | |
|   +----------------------+   |    Juno  Offline    [Remove] [Block] [Report]                 | |
|    [Leave party]             |                                                               | |
| +- Mode ---------------+     | Blocked                                                       | |
| | (*) Practice vs CPU  |     |  Vex  [Unblock]                                               | |
| | ( ) Private Room     |     |                                                               | |
| +----------------------+     |                                                               | |
|  [Match options]             |                                                               | |
|  Practice: you vs CPU        |                                                               | |
| +----------------------+     |                                                               | |
| |                      |     |                                                               | |
| |        FIGHT         |     |                                                               | |
| |                      |     +---------------------------------------------------------------+ |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```


#### 1366x768

The same frames as 1920x1080: only the pixel values in 2.2 and the fit check in 2.4 differ.

```text
Gym tab, friends panel collapsed
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS [Gym] Customize Shop Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                          [ mirror ] [ mirror ] [ mirror ]                      +------------+  |
|                                                                                | Friends    |  |
|                                                                                | 3 online   |  |
|  lockers                                .-.                                    | 2 requests |  |
|  |=|=|=|                               ( o )                 +=ring corner=+   +------------+  |
|                                       __|#|__                                                  |
|              |                        / |#| \                                                  |
|             (#)                         |#|                                                    |
|             (#)                        /| |\                                                   |
|          heavy bag                    / | | \                                                  |
|                                         / \                                                    |
|                                        _/ \_                                                   |
|                                                                                                |
|                                  Kai  [Taunt]  (click the fighter: taunt)                      |
|                                                                                                |
|                                                                                                |
|                                                                                                |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |   +------------------+ +------------------+                           |
| |        FIGHT         |   | Kai (you)  ready | | [+ Invite]       |                           |
| |                      |   +------------------+ +------------------+                           |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Gym tab, friends panel open (a party of two)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS [Gym] Customize Shop Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                        [ mirror ] [ mirror ]               +- Friends: on this device ---[>]-+ |
|                                                            | [Add by name.......] [Add]      | |
|                                  +=ring corner=+           | Requests (2)  [v]               | |
|  lockers                 .-.               .-.             |                                 | |
|  |=|=|=|                ( o )             ( o )            | * Mara  Online                  | |
|                        __|#|__           __|#|__           |   [Invite] [...]                | |
|                        / |#| \           / |#| \           |                                 | |
|                          |#|               |#|             | * Rook  Online                  | |
|                         /| |\             /| |\            |   In your party   [...]         | |
|                        / | | \           / | | \           |                                 | |
|                          / \               / \             | * Sam   In lobby                | |
|                         _/ \_             _/ \_            |   [Join] [...]                  | |
|                                                            |                                 | |
|                      Kai  [Taunt]       Rook (party)       | o Dex   Away                    | |
|                                                            |   [Invite] [...]                | |
|                                                            |                                 | |
|                                                            |   Juno  Offline                 | |
| +- Mode ---------------+                                   |   [...]                         | |
| | (*) Practice vs CPU  |                                   |                                 | |
| | ( ) Private Room     |                                   |                                 | |
| +----------------------+                                   |                                 | |
|  [Match options]                                           |                                 | |
|  Practice: you vs CPU                                      |                                 | |
| +----------------------+                                   |                                 | |
| |                      |   +------------+ +------------+   |                                 | |
| |        FIGHT         |   | Kai  ready | | Rook ready |   |                                 | |
| |                      |   +------------+ +------------+   |                                 | |
| +----------------------+                                   +---------------------------------+ |
+------------------------------------------------------------------------------------------------+
```

```text
Customize (the camera pushes in; hover or focus previews, click or Enter equips; on touch the first tap previews)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym [Customize] Shop Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
| +- Category -----------+                           +- Shorts --------------------------------+ |
| |  Body                |                           | +-----------+ +-----------+ +-----------+ |
| | [> Shorts]           |                           | |## Red     | |## Blue    | |## Black   | |
| |  Skin                |          .-.              | |Equipped * | |Owned      | |Owned      | |
| |  Gloves              |         ( o )             | +-----------+ +-----------+ +-----------+ |
| +----------------------+        __|#|__            | +-----------+ +-----------+ +-----------+ |
|                                 / |#| \            | |## White   | |## Gold    | |## Green   | |
|                                   |#|              | |Owned      | |[x] 300 CC | |[x] 300 CC | |
|                                  /| |\             | +-----------+ +-----------+ +-----------+ |
|                                 / | | \            | +-----------+                           | |
|                                   / \              | |## Purple  |                           | |
|                                  _/ \_             | |[x] 300 CC |                           | |
|                                                    | +-----------+                           | |
|                            Previewing: Gold shorts |                                         | |
|                                                    |                                         | |
|                                                    |                                         | |
|                                                    +-----------------------------------------+ |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |                                                                       |
| |        FIGHT         |                                                                       |
| |                      |                                                                       |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Shop (fixed catalog; Owned, Equipped and priced cards)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym Customize [Shop] Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                        +- Shop ----------------------------------------------+ |
|                                        | [All]  Skin  Shorts  Gloves                         | |
|                                        |                                                     | |
|                     .-.                | +--------------+ +--------------+ +--------------+  | |
|                    ( o )               | |## Gold       | |## Green      | |## Gold       |  | |
|                   __|#|__              | |shorts        | |shorts        | |gloves        |  | |
|                   / |#| \              | |[x] 300 CC    | |[x] 300 CC    | |[x] 250 CC    |  | |
|                     |#|                | +--------------+ +--------------+ +--------------+  | |
|                    /| |\               | +--------------+ +--------------+ +--------------+  | |
|                   / | | \              | |## Blue       | |## Purple     | |## Red        |  | |
|                     / \                | |gloves        | |gloves        | |shorts        |  | |
|                    _/ \_               | |Owned         | |[x] 250 CC    | |Equipped *    |  | |
|                                        | +--------------+ +--------------+ +--------------+  | |
|                                        |                                                     | |
|                                        |                                                     | |
|                                        |                                                     | |
|                                        +-----------------------------------------------------+ |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |                                                                       |
| |        FIGHT         |                                                                       |
| |                      |                                                                       |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Shop, purchase confirm open (focus starts on Cancel; Escape closes)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym Customize [Shop] Career Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                        +- Shop ----------------------------------------------+ |
|                                        | [All]  Skin  Shorts  Gloves                         | |
|                                        |                                                     | |
|                     .-.                | (catalog dimmed behind the dialog)                  | |
|                    ( o )               |                                                     | |
|                   __|#|__              |     +- Buy Gold shorts? -------------------------+  | |
|                   / |#| \              |     |                                            |  | |
|                     |#|                |     |  Price             300 CC                  |  | |
|                    /| |\               |     |  Balance now     1,250 CC                  |  | |
|                   / | | \              |     |  Balance after     950 CC                  |  | |
|                     / \                |     |                                            |  | |
|                    _/ \_               |     |  [ Cancel ]               [ Buy ]          |  | |
|                                        |     |                                            |  | |
|                                        |     +--------------------------------------------+  | |
|                                        |                                                     | |
|                                        |                                                     | |
|                                        +-----------------------------------------------------+ |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |                                                                       |
| |        FIGHT         |                                                                       |
| |                      |                                                                       |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Career (record by mode and match history; no rank row until a rank exists)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym Customize Shop [Career] Social(2)    CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                    +- Career ------------------------------------------------+ |
|                                    | Record 5-1-0   Practice 4-1-0   Private 1-0-0           | |
|                                    | Cage Cash earned 650                                    | |
|                 .-.                |                                                         | |
|                (o o)               | Recent fights                                           | |
|                /|#|\               | Win   vs CPU   KO, round 2, 0:41                        | |
|                 |#|                | Win   vs Rook  Decision                                 | |
|                _/ \_               | Loss  vs CPU   TKO, round 1, 0:55                       | |
|                                    | Win   vs CPU   Decision                                 | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    |                                                         | |
|                                    +---------------------------------------------------------+ |
| +- Mode ---------------+                                                                       |
| | (*) Practice vs CPU  |                                                                       |
| | ( ) Private Room     |                                                                       |
| +----------------------+                                                                       |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+                                                                       |
| |                      |                                                                       |
| |        FIGHT         |                                                                       |
| |                      |                                                                       |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```

```text
Social (full friends manager, every action visible; party slots under the fighter)
+------------------------------------------------------------------------------------------------+
| CAGE RIVALS Gym Customize Shop Career Social(2)      CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|             .-.              +- Friends: on this device -------------------------------------+ |
|            ( o )             | [Add by name..............] [Add]                             | |
|           __|#|__            |                                                               | |
|           / |#| \            | Requests (2)                                                  | |
|             |#|              |  Nova  [Accept] [Decline] [Block]                             | |
|            /| |\             |  Pike  [Accept] [Decline] [Block]                             | |
|           / | | \            |                                                               | |
|             / \              | Sent                                                          | |
|            _/ \_             |  Tess  waiting  [Cancel]                                      | |
|         Kai  [Taunt]         |                                                               | |
|   +----------------------+   | Friends                                                       | |
|   | 1 Kai (you)  ready   |   |  * Sam   In lobby  [Join]   [Remove] [Block] [Report]         | |
|   +----------------------+   |  * Rook  Online    In your party [Remove] [Block] [Report]    | |
|   +----------------------+   |  * Mara  Online    [Invite] [Remove] [Block] [Report]         | |
|   | 2 Rook  ready [Kick] |   |  o Dex   Away      [Invite] [Remove] [Block] [Report]         | |
|   +----------------------+   |    Juno  Offline    [Remove] [Block] [Report]                 | |
|    [Leave party]             |                                                               | |
| +- Mode ---------------+     | Blocked                                                       | |
| | (*) Practice vs CPU  |     |  Vex  [Unblock]                                               | |
| | ( ) Private Room     |     |                                                               | |
| +----------------------+     |                                                               | |
|  [Match options]             |                                                               | |
|  Practice: you vs CPU        |                                                               | |
| +----------------------+     |                                                               | |
| |                      |     |                                                               | |
| |        FIGHT         |     |                                                               | |
| |                      |     +---------------------------------------------------------------+ |
| +----------------------+                                                                       |
+------------------------------------------------------------------------------------------------+
```


#### 844 wide by 390 tall (a 390x844 phone held in landscape)

The radio list becomes a segmented control, the Customize categories become a strip, and the party moves into the Social panel (2.2). The frames omit the Settings label and the long status line because the bar has no room for them at this width.

```text
Gym tab, friends panel collapsed (the handle sits under the top bar)
+------------------------------------------------------------------------------------------------+
| [Gym] Customize Shop Career Social(2)                CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                        [ mirror ] [ mirror ] [ mirror ]                        +------------+  |
|                                          .-.                                   | Friends    |  |
|  lockers                                ( o )              +=ring corner=+     | 3 online   |  |
|  |=|=|=|                               __|#|__                                 | 2 requests |  |
|                                        / |#| \                                 +------------+  |
|            |                             |#|                                                   |
|           (#)                           /| |\                                                  |
|        heavy bag                       / | | \                                                 |
|                                          / \                                                   |
|                                         _/ \_                                                  |
|                                  Kai  [Taunt]                                                  |
|  (*) Practice | ( ) Private                                                                    |
|                                                                                                |
|  [Match options]                                                                               |
|  Practice: you vs CPU                                                                          |
| +----------------------+   +------------------+ +------------------+                           |
| |        FIGHT         |   | Kai (you)  ready | | [+ Invite]       |                           |
| +----------------------+   +------------------+ +------------------+                           |
|                                                                                                |
|                                                                                                |
+------------------------------------------------------------------------------------------------+
```

```text
Gym tab, friends drawer open (300 px, over the 3D view; Escape closes it)
+------------------------------------------------------------------------------------------------+
| [Gym] Customize Shop Career Social(2)                CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                                              +- Friends: on this device [>]--+ |
|                        .-.               .-.                 | [Add by name...] [Add]        | |
|                       ( o )             ( o )                | Requests (2)  [v]             | |
|                      __|#|__           __|#|__               | * Mara  Online                | |
|                      / |#| \           / |#| \               |   [Invite] [...]              | |
|                        |#|               |#|                 | * Rook  Online                | |
|                       /| |\             /| |\                |   In your party [...]         | |
|                      / | | \           / | | \               | * Sam   In lobby              | |
|                        / \               / \                 |   [Join] [...]                | |
|                       _/ \_             _/ \_                | o Dex   Away                  | |
|                     Kai  [Taunt]       Rook (party)          |   [Invite] [...]              | |
|  (*) Practice | ( ) Private                                  |                               | |
|                                                              |                               | |
|  [Match options]                                             |                               | |
|  Practice: you vs CPU                                        |                               | |
| +----------------------+   +------------+ +------------+     |                               | |
| |        FIGHT         |   | Kai  ready | | Rook ready |     |                               | |
| +----------------------+   +------------+ +------------+     |                               | |
|                                                              |                               | |
|                                                              +-------------------------------+ |
+------------------------------------------------------------------------------------------------+
```

```text
Customize (the category list is a strip on top of the grid at this size; on touch the first tap previews)
+------------------------------------------------------------------------------------------------+
| Gym [Customize] Shop Career Social(2)                CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                                    +- Customize -----------------------------+ |
|                                   .-.              | [Body] [Skin] [> Shorts] [Gloves]       | |
|                                  ( o )             |                                         | |
|                                 __|#|__            | +-----------+ +-----------+ +-----------+ |
|                                 / |#| \            | |## Red     | |## Blue    | |## Black   | |
|                                   |#|              | |Equipped * | |Owned      | |Owned      | |
|                                  /| |\             | +-----------+ +-----------+ +-----------+ |
|                                 / | | \            | +-----------+ +-----------+ +-----------+ |
|                                   / \              | |## White   | |## Gold    | |## Green   | |
|                                  _/ \_             | |Owned      | |[x] 300 CC | |[x] 300 CC | |
|                           Previewing: Gold shorts  | +-----------+ +-----------+ +-----------+ |
|  (*) Practice | ( ) Private                        | +-----------+                           | |
|                                                    | |## Purple  |                           | |
|  [Match options]                                   | |[x] 300 CC |                           | |
|  Practice: you vs CPU                              | +-----------+                           | |
| +----------------------+                           |                                         | |
| |        FIGHT         |                           |                                         | |
| +----------------------+                           |                                         | |
|                                                    +-----------------------------------------+ |
|                                                                                                |
+------------------------------------------------------------------------------------------------+
```

```text
Shop (fixed catalog; Owned, Equipped and priced cards)
+------------------------------------------------------------------------------------------------+
| Gym Customize [Shop] Career Social(2)                CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                                    +- Shop ----------------------------------+ |
|                                   .-.              | [All]  Skin  Shorts  Gloves             | |
|                                  ( o )             |                                         | |
|                                 __|#|__            | +-----------+ +-----------+ +-----------+ |
|                                 / |#| \            | |## Gold    | |## Green   | |## Gold    | |
|                                   |#|              | |shorts     | |shorts     | |gloves     | |
|                                  /| |\             | |[x] 300 CC | |[x] 300 CC | |[x] 250 CC | |
|                                 / | | \            | +-----------+ +-----------+ +-----------+ |
|                                   / \              | +-----------+ +-----------+ +-----------+ |
|                                  _/ \_             | |## Blue    | |## Purple  | |## Red     | |
|                                                    | |gloves     | |gloves     | |shorts     | |
|  (*) Practice | ( ) Private                        | |Owned      | |[x] 250 CC | |Equipped * | |
|                                                    | +-----------+ +-----------+ +-----------+ |
|  [Match options]                                   |                                         | |
|  Practice: you vs CPU                              |                                         | |
| +----------------------+                           |                                         | |
| |        FIGHT         |                           |                                         | |
| +----------------------+                           |                                         | |
|                                                    +-----------------------------------------+ |
|                                                                                                |
+------------------------------------------------------------------------------------------------+
```

```text
Shop, purchase confirm open (focus starts on Cancel; Escape closes)
+------------------------------------------------------------------------------------------------+
| Gym Customize [Shop] Career Social(2)                CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                                    +- Shop ----------------------------------+ |
|                                   .-.              | [All]  Skin  Shorts  Gloves             | |
|                                  ( o )             |                                         | |
|                                 __|#|__            | (catalog dimmed behind the dialog)      | |
|                                 / |#| \            | +- Buy Gold shorts? -----------------+  | |
|                                   |#|              | |                                    |  | |
|                                  /| |\             | | Price             300 CC           |  | |
|                                 / | | \            | | Balance now     1,250 CC           |  | |
|                                   / \              | | Balance after     950 CC           |  | |
|                                  _/ \_             | |                                    |  | |
|                                                    | | [ Cancel ]          [ Buy ]        |  | |
|  (*) Practice | ( ) Private                        | |                                    |  | |
|                                                    | +------------------------------------+  | |
|  [Match options]                                   |                                         | |
|  Practice: you vs CPU                              |                                         | |
| +----------------------+                           |                                         | |
| |        FIGHT         |                           |                                         | |
| +----------------------+                           |                                         | |
|                                                    +-----------------------------------------+ |
|                                                                                                |
+------------------------------------------------------------------------------------------------+
```

```text
Career (record by mode and match history; no rank row until a rank exists)
+------------------------------------------------------------------------------------------------+
| Gym Customize Shop [Career] Social(2)                CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                              +- Career --------------------------------------+ |
|                               .-.            | Record 5-1-0   Practice 4-1-0                 | |
|                              (o o)           | Private 1-0-0   Cage Cash earned 650          | |
|                              /|#|\           |                                               | |
|                               |#|            | Recent fights                                 | |
|                              _/ \_           | Win   vs CPU   KO, round 2                    | |
|                                              | Win   vs Rook  Decision                       | |
|                                              | Loss  vs CPU   TKO, round 1                   | |
|                                              | Win   vs CPU   Decision                       | |
|                                              |                                               | |
|                                              |                                               | |
|  (*) Practice | ( ) Private                  |                                               | |
|                                              |                                               | |
|  [Match options]                             |                                               | |
|  Practice: you vs CPU                        |                                               | |
| +----------------------+                     |                                               | |
| |        FIGHT         |                     |                                               | |
| +----------------------+                     |                                               | |
|                                              +-----------------------------------------------+ |
|                                                                                                |
+------------------------------------------------------------------------------------------------+
```

```text
Social (full friends manager; the party is the first row of the panel and friend rows are two lines at this size)
+------------------------------------------------------------------------------------------------+
| Gym Customize Shop Career Social(2)                  CC 1,250 [Kai 5-1-0 v] [gear] * No server |
|------------------------------------------------------------------------------------------------|
|                                        +- Friends: on this device ---------------------------+ |
|                        .-.             | Party: Kai (you) ready, Rook ready  [Leave]         | |
|                       ( o )            | [Add by name..........] [Add]                       | |
|                      __|#|__           | Requests (2)  [v]                                   | |
|                      / |#| \           | * Sam  In lobby                                     | |
|                        |#|             |   [Join] [Remove] [Block] [Report]                  | |
|                       /| |\            | o Dex  Away                                         | |
|                      / | | \           |   [Invite] [Remove] [Block] [Report]                | |
|                        / \             |                                                     | |
|                       _/ \_            |                                                     | |
|                     Kai  [Taunt]       |                                                     | |
|  (*) Practice | ( ) Private            |                                                     | |
|                                        |                                                     | |
|  [Match options]                       |                                                     | |
|  Practice: you vs CPU                  |                                                     | |
| +----------------------+               |                                                     | |
| |        FIGHT         |               |                                                     | |
| +----------------------+               |                                                     | |
|                                        +-----------------------------------------------------+ |
|                                                                                                |
+------------------------------------------------------------------------------------------------+
```


### 2.4 Fit check

The frames cannot show that everything fits, so these numbers do. They use the measurements in 2.2 and the camera in 6.2 (vertical field of view 30 degrees). All sizes are CSS pixels. Lobby v2 (2.5) corrected this check; what it got wrong first is written under the table.

| | 1920x1080 | 1366x768 | 844x390 |
|---|---|---|---|
| Top bar (lies over the picture, D63) | 56 | 48 | 44 |
| Name and party stack under the hero, with its margin | 148 | 140 | 0 (beside him, D66) |
| Room between the bar and the stack | 876 | 580 | 346 |
| Hero in guard, as seen (the share of 72 to 80 percent, D62) | 831 (76.9 percent) | 571 (74.3 percent) | 300 (76.9 percent) |
| His head and toes, measured on the page (px from the top) | 73 to 86 and 904 to 911 | 50 to 57 and 620 to 624 | 66 to 69 and 366 to 367 |
| Hero width in guard, measured (the test keeps 0.45 of his height, which is wider) | 333 | 213 | 112 |
| Rail width with its margin | 304 | 304 | 236 |
| The hero stands right of the middle by (D65) | 77 | 55 | 0 |
| Free middle on Customize and Shop (width minus rail, panel and 8) | 1132 | 638 | 248 |
| Free middle on Career and Social | 968 | 494 | 200 |

Every hero width is smaller than its free middle, his head is under the bar and his toes above the stack on every size (`gym-camera.test.mjs` computes it from the camera, `gym-stage.test.mjs` measures it on the posed body), and every rail stack is shorter than the height under the bar. Two fighters side by side (a party) go back as far as the span rule of `fitPose` needs; they were not measured again in V1 beyond the party stage test, which passes with the new poses. Top bar at 844 wide: five tabs take about 360 px and the right cluster about 290 px (up to 350 with a 12 character name) of the 844, so nothing scrolls at normal text size. At Larger text (1.4) the right cluster grows to about 420 px and the tab strip scrolls inside itself; it never pushes the cluster off the screen, because the cluster does not shrink or scroll and the strip takes what is left.

What the first version of this table got wrong, found when the operator looked at the built Gym and said the fighter was too small:

1. It sized the fighter standing (a 1.8 m fighter at 5.0 m, 67 percent). The picture shows him in guard, where his head is 13 percent lower (`GUARD_FACTOR`, D64), so he filled 61 to 62 percent at 1920x1080 and 1366x768.
2. It subtracted a name strip of 56 px for the stack, and then the party row came in step 4 and the stack became 140 to 148 px. At 844x390 only 226 px were left between the bar and the stack, so `fitPose` pulled him back to 47 percent of the screen.
3. It counted the top bar and the stack as space no fighter may use. The bar is a scrim over the picture and the stack is a name and two slots, so D63 keeps them clear only while he fits.
4. It checked that the fighter fitted, not how big he should be. 2.5 now says how big.

### 2.5 Lobby v2

The operator looked at the Gym after step 5 and said it feels plain, the fighter is not big enough, nothing is proportional, and it should feel like the Fortnite lobby. The reference is a lobby with the hero large in the middle, a night scenic backdrop, a lit platform under him, a big PLAY block with a mode card at the bottom left, a feature card at the top left, party slots beside the hero, a tab bar along the top and friends with presence. The build matched this spec; the spec was the problem. It had no hero, no backdrop and no platform, and a fit check (2.4) that only asked whether he fitted. Lobby v2 adds that, in five steps on the same branch:

| Step | What | Status |
|---|---|---|
| V1 | This section and decisions D62 to D72; the camera, the free rectangle and the hero offset (9.10) | built |
| V2 | The rooftop backdrop and the platforms (D67, D78 to D84; 9.11) | built |
| V2 repair | The platform whole and clear of the name and the party, one row of name and party, the hero's size on a phone held upright (D85 to D89; 9.11) | built |
| V3 | The 2D layout rebuilt to scale: the mode card, the top bar, the Spotlight card, the party pedestals, the friends column (D68 to D70, built as D90 to D100; 9.12) | built |
| V4 | Quick Match (D71, built as D105 to D114; 8.9, 9.14) | built |
| V5 | Career, post-fight rewards, audio and polish (the old steps 6 to 8) on the new layout | planned |

V1 to V4 are built. The row for V5 is the contract that step builds to and records its deviations against; it is not a claim about the code. The wireframes in 2.3 and the measures in 2.2 are the layout before V3 (a 296 px rail, two rows of name and party, a 56 px bar); 9.12 says what replaced each and 2.2's rows that changed carry the new numbers.

**Hero scale (built in V1).** The hero is the fighter in his guard, as a viewer sees him: the top of his highest point to his lowest toe. He fills 72 to 80 percent of the view height on the Gym and Social tabs at 1920x1080, 1366x768 and 844x390 landscape, whatever else is on the screen. The poses are 4.1 m (6.2), `fitPose` pulls the camera back only when the bar and the stack leave less room than he needs, and the numbers are pinned by `gym-camera.test.mjs` (computed from the camera at the three sizes, with the bar and the stack of each) and `gym-stage.test.mjs` (measured on the posed body, 30 frames of the bounce idle at each size). His head is behind the bar for the few seconds of a taunt or the warm-up (D64). Close-ups (Customize Skin, Shorts, Gloves) keep the bar and the stack as taken, as before. Career (5.6 m) and the phone held upright are not part of this step.

**Proportion (built in V3, D90).** One unit, `--u: min(1vh, 0.5625vw)`, replaces the fixed pixel sizes and the two width breakpoints in `gym.css`: the FIGHT block, the cards, the bar and the type grow with the screen the way the hero does. The reference puts the big action block at about a fifth of the screen width; the current FIGHT is 280 px, 15 percent at 1920 and 20 percent at 1366. Clamps keep 844x390 and a text size of 1.4 usable, and every target stays 44 px. Built: the FIGHT block is 363 x 93 px at 1920x1080 (the card 389 px, 20.2 percent of the width), 258 x 66 at 1366x768 and 202 x 52 on a phone held sideways.

**Backdrop (built in V2).** D67, D78 to D84. The 3D room is replaced by a rooftop at night: a lit round platform under the hero, a smaller one under each party member, a low parapet, a night sky with a moon and a halo, two skylines with lit windows, spotlight beams and dust. The dome and the skylines are drawn at load with no file, the fog is set before the scene's shaders compile (`buildScene` in `gym-stage.js`), and the boot veil, `--cr-gym-backdrop` and the skeleton paint the same night (`--cr-gym-backdrop-image`, a test pins the colour to the scene's). Lite has one 512x256 skyline, no dust and no beams. Draw calls and triangles stay under 6.5 (9.11).

**Card layout (built in V3, D93 to D98).** D68 to D70. The mode card, the Spotlight card and the party stand in the frame the hero leaves, and the hero stays 72 to 80 percent. The party moves into the scene as two pedestals and the name moves to a plate under the hero, so the stack of 2.4 goes away and the hero can be centred without a margin for it.

**Quick Match (built in V4, D105 to D114).** D71. The default mode. Two tabs of one browser that both search are paired into one `casual` room that starts by itself; if nobody is found in 8 seconds the screen starts the existing offline fight against a labelled "Sparring partner (CPU)", so the main button always starts a fight. The card shows a Searching row with Cancel and a panel with the honesty line (D109), the result of a quick match offers Rematch, Find another opponent and Back to Gym (D111), and the service rules are in 8.9.

## 3. Tab map, landing names, back behaviour, deep links

### 3.1 The five tabs

| Tab | Landing name | Shows | 3D view | Frame rate | Data | Empty and loading |
|---|---|---|---|---|---|---|
| Gym | `gym` | The fighter in the gym, idle loop, taunt on click, party slots, mode selector, FIGHT, friends panel (collapsed or open). | Wide shot, slow drift (yaw about 6 degrees either way over 24 s). | 60 medium/high, 30 lite | Identity, record, wallet, social, party. | Party slot 2 reads "[+ Invite]", or "[+ Add a friend]" when the friends list is empty. Friends panel shows skeleton rows, then the list or "No friends yet. Add a friend by name above." |
| Customize | `customize` | Categories (Body, Skin, Shorts, Gloves; Hair when offered) on the left, item grid on the right, body sliders under Body. | Camera pushes in over 650 ms to a pose per category (6.2). Hover or focus on a Skin, Shorts or Gloves item previews it. | same as Gym | Roster pickers, `service.inventory`, `fighter-store`. | Item grid shows skeleton cards while the catalog loads. A category with no items is not listed. |
| Shop | `shop` | The fixed catalog from `src/services/catalog.js`, grouped by slot, with Owned, Equipped and priced cards, and a buy confirm. | Medium shot; the fighter stays on the left. Hover or focus on an item previews it, as in Customize. | 30 on every tier (the page is mostly UI) | `service.inventory.catalog()`, `service.wallet`. | Skeleton cards. If everything is owned: "You own everything in the shop." |
| Career | `career` | Record overall and per mode (from `records.js`), Cage Cash earned, and recent fights. Rank is not shown until a rank exists. While F1 stands (records are keyed by the per-tab player id), a quiet line under the record says "Records belong to this browser tab and start again in a new one.", so the tab does not look broken when the record is empty after a restart while the wallet kept its balance. The line goes when Q1 is done. | Small fighter at the left, idle. | 30 on every tier | `records.get(id)`, `service.history.list()`, `service.wallet.history()`. | "No fights yet. Press FIGHT to start your record." |
| Social | `social` | Add by name, request inbox, the full friends list with presence and actions, blocked list, party slots. | Wide shot, as Gym. | same as Gym | `service.social`, `service.party`. | "No friends yet. Add a friend by name above. Friends on this device appear when you open a second tab." |

Tabs that depend on optional parts of the service appear only when the part exists:

| Tab | Appears when |
|---|---|
| Gym | always |
| Customize | always (Body works with no inventory; cosmetics need `capabilities.inventory`) |
| Shop | `capabilities.wallet` and `capabilities.inventory` are both true |
| Career | always (records are local) |
| Social | `capabilities.social` is `'local'` or `'online'` |

The Social tab badge counts incoming friend requests plus incoming party invites. It is a number in text, never only a coloured dot.

### 3.2 Persistent chrome on every tab

| Element | Where | Notes |
|---|---|---|
| Wordmark | top left (hidden below 1000 px width) | Not a button. |
| Tab strip | top bar | Roving focus, 5 tabs at most. |
| Wallet | top bar, right | A button that opens the Shop tab (plain text when the Shop tab is absent). Hidden when `capabilities.wallet` is false. |
| Profile chip | top bar, right | Name and record. Opens a menu: Edit name, Career, Controls, Arena tour. |
| Gear | top bar, right | Opens the existing Settings dialog. |
| Connection status | top bar, right | Dot plus word from `STATUS_WORDS` ("No server", "Online", "Connecting", "Offline", "Not connected"). The long line ("Local test mode: online rooms work between tabs on this device") shows beside it when there is room. |
| Mode selector and FIGHT | bottom left | The fixed stack of 2.1: mode selector (radio list, or segmented control at 844 wide), a reserved row, the line that says what FIGHT does, FIGHT. The Room chip ("Room ABC234 (return)") takes the reserved row while the player is in a private room. |
| Match options | the reserved row, in Practice mode, on every tab | A quiet button that opens the SETUP view (CPU opponent and Rounds). While the Room chip holds the row it is out of reach until the player leaves the room; the choices are kept. In other modes the row stays, empty, so nothing moves. |
| Friends panel | right, Gym tab only | 3.5. Closed, it is the presence card of D77 (2.2). |

### 3.3 Mode selector

| Mode id | Label | FIGHT does | Present when |
|---|---|---|---|
| `practice` | Practice vs CPU | Starts the offline fight at once (the existing `startOfflineFight`). | always |
| `private` | Private Room | Opens the Online hub; with a room already open, returns to its lobby; in a party of two, creates a room for both (5.7). | always today (the fake supports rooms between tabs) |
| `quick` | Quick Match | Looks for an opponent (the search, the 8 second fallback and what ends it are 5.2a and D105 to D110). | `capabilities.quickMatch` is true and the service has `matchmaking` (D96). The fake has both since V4, so the row is drawn and is the first. |

Only the friends drawer state is remembered, in `cage-rivals.gym.v1` (`{ version: 1, friendsOpen }`). The mode is not (D22): every visit starts in the first mode offered, so the cold-start Enter is always a fight (Quick Match since V4: within 8 seconds, D112), and the mode stays as chosen while the page is open. A mode that is no longer offered falls back to `practice`. Since V3 each mode is a row of its name and one line, and the first mode offered is the cold-start mode (Quick Match when the service has it, else Practice, D93 and D96). While a Quick Match search or pairing is under way the rows are `aria-disabled` (D109). Changing mode is one click on every tab and FIGHT is one more, so the worst case to a Practice match is 2 clicks. If only one mode exists the selector is not drawn.

### 3.4 Escape and back

The page's key router in `main.js` already closes the newest dialog first (`topDialog()`), then handles landing panels. The gym adds two layers inside the landing step. In order, Escape does the first thing that applies:

| Order | Applies when | Escape does | Focus goes to |
|---|---|---|---|
| 1 | A dialog is open (buy confirm, block, report, settings, name) | Closes it (existing router; the buy confirm cannot be closed while its purchase is in flight) | The button that opened it |
| 2 | A menu is open (profile menu, a friend's "..." menu, the party invite picker) | Closes it | Its button |
| 3 | The friends drawer is open as an overlay (narrower than 1100 px) | Closes it | The friends tab button |
| 4 | Landing is `customize`, `shop`, `career` or `social` | Goes to the `gym` tab | The Gym tab button |
| 5 | Landing is `gym` | Nothing | unchanged |
| - | Landing is `setup` | Back to `gym` (as setup goes back to home today) | "Match options" |
| - | Landing is `online` | `onlineHub.back()`, then `gym` | The mode selector |
| - | Landing is `lobby` | `lobby.back()` (asks before leaving the room, as today) | unchanged |

Gamepad: B sends Escape, so it follows the same table.

There is no unsaved state anywhere in the gym: an equip, a buy and a name change each commit when they are confirmed, so no Escape ever discards work.

### 3.5 Friends panel and the Social tab

The friends panel on the Gym tab and the Social tab are two views of one module (`createFriendsList`, step 4). The panel is a compact list in a 300 to 320 px column (name, presence word, the one most useful action, a "..." menu with Remove, Block and Report). The Social tab shows every action as a visible button (two lines per row at 844 wide: the name, then the buttons). Block and Report are on every friend entry in both views; in the panel and the drawer they sit in the "..." menu, which is a real button (one click more, never hover only).

### 3.6 Deep links

All links are test and preview entry points. The page never writes them back to the address bar (D13).

| Link | Lands on |
|---|---|
| `/` or `/?screen=gym` | Gym tab (cold start) |
| `/?screen=menu` | Gym tab (the old name for the landing, kept as an alias) |
| `/?screen=gym&tab=customize` (or `shop`, `career`, `social`, `gym`) | That tab. An unknown tab falls back to `gym`. A tab that does not exist on this service (Shop without a wallet) falls back to `gym` with a console warning. |
| `/?screen=gym&friends=open` | Gym tab with the friends panel open |
| `/?screen=tour`, `/?screen=fight` | Unchanged |
| `/?room=CODE` | Unchanged: opens the Online hub with the code filled in and joins |
| `/?quality=high|medium|lite` | Unchanged; applies to the gym too |
| `/tools/preview/?scene=gym&show=<state>` | The gym UI over a plain backdrop with made-up data (9.1) |

### 3.7 How the Gym replaces the home, and where each old piece went

| Old piece on the home hub | Where it is now | Clicks from the gym |
|---|---|---|
| QUICK FIGHT | FIGHT in Practice mode | 1 |
| Choose fighters (SETUP) | "Match options" under Practice mode opens the same SETUP view (CPU opponent, Rounds). The red corner section is replaced in step 3 by "Your fighter is set in Customize" with a button to the Customize tab. | 1 |
| Matchup line (RED name vs BLUE name) | The line above FIGHT in Practice mode: "Practice: you vs CPU" | 0 |
| Online | Private Room mode, then FIGHT (Online hub). Quick match and Ranked boxes in the hub are gone. | 2 |
| Return to room badge | The room chip above the mode selector: "Room ABC234 (return)" | 1 |
| Edit name | Profile chip menu, Edit name (the existing name dialog) | 2 |
| Arena tour | Profile chip menu, Arena tour | 2 |
| Controls | Profile chip menu, Controls | 2 |
| Settings | Gear | 1 |
| Status strip and version | Status dot and word in the top bar. The version ("Version 0.2.0") moves into the Settings dialog footer. | 0 |
| Fighting as, record | Profile chip | 0 |
| Customize tile | Customize tab | 1 |
| Career tile | Career tab | 1 |
| Gym tile | The screen itself | 0 |
| Profile tile | Profile chip menu | 1 |
| Rewards tile | Wallet count-up after a fight; Career lists Cage Cash earned | 0 |
| Fight error box with Try again | Under FIGHT, same words, same Try again (`setError` keeps its signature) | 0 |

Nothing existing becomes unreachable at any build step: step 1 includes a temporary "More" button (Controls, Arena tour, Edit name) that the profile chip menu replaces in step 2.

### 3.8 How `landing` works in code

`main.js` keeps a string `landing` (line 408) with `home`, `setup`, `online`, `lobby`. After this work it holds `gym`, `customize`, `shop`, `career`, `social`, `setup`, `online`, `lobby`. The first five show one panel (`gym.show()`) and call `gym.setTab(name)`. `showLanding('home')` maps to `gym` until step 2 removes the alias. `landingPanels` (line 438) keeps its shape (`show`, `hide`, `setBusy`, `setError`), so `screen-flow.js` needs no change. In step 2 this state and the Escape routing (lines 1069 to 1077) move to `src/shell/landing.js`.

Every place that tests or sets the landing by name has to follow the rename, not only `showLanding`. They are:

| Where | Today | After |
|---|---|---|
| `landingPanels.show()` | After a fight, back on `setup` only when a fight started from there failed; otherwise `home`. | A fight always comes back to the `gym` tab, whichever tab FIGHT was pressed on (the wallet and record chips are on every tab, so the count-up shows there too). `setup`, `online` and `lobby` are unchanged. |
| `service.rooms.subscribe` handler ("back in a room after a reload: straight to its lobby") | `landing === 'home' \|\| landing === 'online'` | Any of the five gym names or `online`, through `landing.isGym()`. Without this, a player who reloads while in a room lands on the Gym tab with a room chip instead of the lobby, and a party guest who joins a room (5.7) is never taken to it. |
| `openRequestedRoom()` | Opens the lobby only when `landing === 'online'`, otherwise leaves the room again. | Also opens it when the landing is a gym name, so a party host who pressed FIGHT in Private Room mode (5.7) is not thrown out of the room that was just created. |
| `src/shell/online-match.js` lines 73 and 636 (`ui.exit('home', ...)` after a match, `leaveMatch(... 'home')`) | The name `home`. | `gym`. The `home` alias in `landing.js` only covers `?screen=` links and old tests, so these two are renamed in step 1. |
| `ui.exit(name, message)` and `window.cageRivalsShell.landing` and `screens()` | `home`. | `gym` (and the tab name when a tab is open). Tools that read them (`tools/preview`, the Playwright checks in 9.1) use the new names. |

## 4. State table

### 4.1 The standard states

Every control uses these unless its row says otherwise. They are what `.cr-btn` in `src/ui/dialogs.css` already does, so a new control built with `button()` from `kit.js` gets them for free. A cell that says "std" means exactly this.

| State | Standard behaviour | Notes |
|---|---|---|
| default | `.cr-btn`: `--cr-surface-2` fill, `--cr-line-strong` border, `--cr-text` label, 44 px minimum height. Primary actions use `.cr-btn-primary` (gold fill, `#111` text, 9.77:1). | |
| hover | Border becomes `--cr-text` (140 ms). | Never the only way to reveal something: touch has no hover. |
| focus | `:focus-visible` gives a 2 px `--cr-gold` outline, 2 px offset (gold is 9.61:1 on `--cr-surface`). | The outline is never removed. It shows for keyboard and gamepad focus, not for mouse clicks. |
| pressed | `translateY(1px)` while `:active`. A toggle also sets `aria-pressed`. | |
| disabled | `aria-disabled="true"` (not the `disabled` attribute, so a focused control keeps focus), opacity 0.45, not-allowed cursor. A visible line of text next to it says why. | The reason is text, never a tooltip. |
| loading | `aria-busy="true"`: a 12 px spinner after the label; with reduced motion the spinner becomes "...". The label may change ("Loading..."). The control keeps its width. | The handler sets this in the same task as the click (7.1). |
| error | A message under the control in `--cr-danger` (4.94:1 on `--cr-surface`) with a 3 px left border and a leading word, `role="alert"`. The message is the contract's plain-word text, which names the next action. | The existing `cr-home-error` pattern: message plus an optional Try again button. |
| empty | A sentence that names the next action. Never a blank area. | |

### 4.2 Top bar

| Element | default | hover / focus / pressed | disabled | loading | error | empty |
|---|---|---|---|---|---|---|
| Tab | Label; active tab shows a bracketed marker and `aria-selected="true"`. At 844 wide the strip scrolls inside itself and a selected or focused tab is scrolled into view. | std. Roving focus: Left and Right move, Home and End jump; Enter or Space activates. | none (an unavailable tab is absent, 3.1). | n/a (the tab never spins; its content shows the skeleton) | n/a (the content area shows the error) | n/a |
| Social tab badge | Count of incoming requests and party invites, in text. | not separate | n/a | hidden until the first snapshot | n/a | hidden at 0 |
| Wallet | "Cage Cash 1,250" ("CC 1,250" at 844 wide), tabular figures in a box sized for 9 characters, `aria-label` "Cage Cash 1,250. Open the shop." | std. Click opens Shop. | n/a (absent when `capabilities.wallet` is false) | skeleton "CC ----", never "0" | "CC ?" and `aria-label` "Cage Cash could not be loaded. Open the shop for details."; the Shop tab shows the plain-word message | "CC 0" is a real value, not empty |
| Profile chip | Name and record: "Kai 5-1-0" and a menu arrow. The name is cut with an ellipsis at 12 characters (the full name is in the `aria-label`) and the record has a fixed box, so a new name or record never moves the bar. | std. Opens a menu (Edit name, Career, Controls, Arena tour); arrows move, Escape closes, focus returns to the chip. | `aria-disabled` while a fight is loading | record shows "--" until `records.get` answers | record could not be read: name only, and Career says "Your record could not be read from this browser." (from `records.reason`) | no name yet: "Set name" (the existing home wording) |
| Gear (Settings) | Gear icon with the text label "Settings" at 1366 px and up; icon only below, with `aria-label`. | std | `aria-disabled` while a fight is loading | n/a | The dialog reports a save problem itself ("Applied for now. This browser does not allow saving settings.") | n/a |
| Connection status | Dot plus word. `role="status"`. Dot colour follows the kind, and the word is always shown (never colour alone). | Not interactive. No hover or focus state. | n/a | "Connecting" | "Not connected" (kind `error`) or "Offline" | n/a (the service always has a kind) |

### 4.3 Left rail: mode selector and FIGHT

| Element | default | hover / focus / pressed | disabled | loading | error | empty |
|---|---|---|---|---|---|---|
| FIGHT | Gold primary, label FIGHT, the block of the mode card: as wide as the card (363 px at 1920, 258 at 1366, D93). Focused on cold start. A line states the consequence: "Practice: you vs CPU", "Private Room: make or join a room", "In room ABC234"; it is `aria-describedby` of FIGHT, and drawn only by the compact card of a phone (the other cards have a line under each mode). | std. Enter or Space activates; the gamepad Start button activates it from anywhere in the gym. | Only while a fight is loading: `aria-disabled`, label "Loading...". It is never disabled by data. | `aria-busy`, label "Loading..." (the existing busy text from `setBusy`), width fixed with `min-width` | The existing error box under it: the failed-load message and a Try again button; focus moves to Try again | n/a |
| Mode selector (every tab) | Radio group, two or three rows from 1366 wide; at 844 wide a segmented control with the same radio semantics (labels Practice, Private, Quick; the full names are the `aria-label`s), or the radio list when the labels do not fit at the chosen text size. The selected row has a filled marker and `aria-checked="true"`. | std per row. Roving focus; Up and Down (Left and Right in the segmented control) move, Space or Enter selects. | A mode whose capability is off is absent, not disabled. While a fight loads, every row is `aria-disabled`. | The Private Room row shows a spinner while a create or join request is in flight | Room errors appear in the Online hub as today | n/a (Practice is always present) |
| Match options | Quiet button in the reserved row under the mode selector, Practice mode only, on every tab. Opens SETUP. | std | `aria-disabled` while loading | n/a | n/a | In Private Room and Quick Match the row says what FIGHT does (D116), so it is never blank (no shift) |
| Room chip | "Room ABC234 (return)" in the reserved row, in place of Match options, while in a room. | std. Opens the lobby. | n/a | n/a | n/a | absent when not in a room |
| Searching row (Quick Match under way, D109) | In the same reserved row, in place of the room chip and Match options: "SEARCHING 0:05" (gold, the clock is `aria-hidden`), or "MATCH FOUND", or "SPARRING PARTNER (CPU)", with Cancel at its end. FIGHT reads Searching or Starting, `aria-disabled`, and the mode rows are `aria-disabled`. | Cancel: std. It takes focus when the search starts from the gym and FIGHT gets it back when it ends. Escape does the same. | Cancel is never locked, except that the fallback's row has none (the fight is loading). FIGHT, the rows and Match options are locked. | FIGHT shows no spinner (the clock on the row says it is alive). | A refusal (a party with a partner, a room that is held) is said in the error box above the card with its next action; nothing starts. | The row is absent when idle: the reserved row is Match options, the room chip, or the quiet line of D116. |
| Quick Match panel (D109) | Above the card, in the free middle of the left column: the state as a title ("LOOKING FOR AN OPPONENT", "MATCH FOUND: KAI", "SPARRING PARTNER (CPU)"), one line on what happens next, the one-tab hint, the honesty line. A solid surface with a gold edge, as wide as the card (a phone held upright: the width of the screen, a phone held sideways: the title and the honesty line only, pulled over the mode strip or rows: D115; a phone held upright: pulled over the strip, off the fighter). | none: it takes pointer events to scroll only | n/a | n/a | n/a | absent when idle; its height is that of the tallest state in a search, so it never moves |

### 4.4 Friends and party

| Element | default | hover / focus / pressed | disabled | loading | error | empty |
|---|---|---|---|---|---|---|
| Friend row | Name (set as text, never markup), dot plus presence word (Online, In lobby, In match, Away, Offline), then actions. | Row background `--cr-surface-2` on hover; every action is always visible (never hover only). Tab goes through the actions of a row; Up and Down move between rows. | n/a for the row | After an action the row's actions are locked, the pressed one is `aria-busy`. | An inline message under the row (`role="alert"`), cleared by the next action: "That friend is offline. Invite them when they are online." | n/a per row |
| Invite | Present when presence is Online, In lobby or Away. | std | `aria-disabled` with a reason beside it: "Party is full." (both slots taken) or "Already in your party." Offline and In match friends show the reason "Offline" or "In a match" instead of the button. | `aria-busy`, label "Inviting..." until the invite is sent | `FRIEND_OFFLINE`, `PARTY_FULL`, `ALREADY_IN_PARTY`, `TIMEOUT` messages | n/a |
| Join | Present only when the friend has `joinable` (an open party or a room with a free seat). Absent otherwise. | std | none: it is absent, not disabled | `aria-busy`, "Joining..." | `PARTY_FULL`, `ROOM_FULL`, `ROOM_EXPIRED`, `VERSION_MISMATCH` messages | n/a |
| Block | Always present, on every friend, request and party member. Opens a confirm dialog: "Block Rook? They cannot invite you, and you will not see each other online." | std | none | confirm button `aria-busy` | `TIMEOUT`, `STORAGE_UNAVAILABLE` messages in the dialog | n/a |
| Report | Always present beside Block. Opens a dialog with the report reasons as radio buttons and nothing else. The Send button stays disabled with the reason "Choose a reason." until one is selected. | std | Send: `aria-disabled` until a reason is chosen | Send `aria-busy` | `INVALID_REASON`, `TIMEOUT` messages. On success the dialog says "Report sent." (local mode: "Report saved on this device. Local test mode has nobody to send it to.") | n/a |
| Add friend field | Labelled "Friend's name". Hint: "3 to 16 letters, numbers, spaces, - or _." | std on the input (gold focus ring) and on the Add button. Enter submits. | Add is `aria-disabled` only while sending | Input read-only, Add `aria-busy` "Sending..." | `aria-invalid` and a message under the field: `INVALID_NAME`, `USER_NOT_FOUND`, `SELF_TARGET`, `ALREADY_FRIENDS`, `REQUEST_PENDING`, `USER_UNAVAILABLE`, `FRIEND_LIMIT`, `TIMEOUT`. The name checks run on the screen first with `checkDisplayName`, so a typo never reaches the service. | Placeholder "Add by name" |
| Request inbox | Disclosure button "Requests (2)". Open: one row per request with Accept and Decline (and Block). | std | none | Skeleton rows until the first snapshot | `REQUEST_NOT_FOUND`: inline "That request is gone. Refresh the list." | Gym panel: the whole section is absent at 0. Social tab: "No requests right now." |
| Party slot 1 (you) | Floating tags (D95, a tablet and up): only the Ready toggle, beside the name plate, and only once there is a partner (the plate has his name). Docked: your name, "Ready" or "Not ready" as words, a Ready toggle. | std; the toggle uses `aria-pressed` | Ready toggle `aria-disabled` while a room request is in flight | `aria-busy` on the toggle | `TIMEOUT` message | n/a |
| Party slot 2 | Floating tags (D95): a tag over the empty pedestal beside the hero, or under the partner's pedestal with the party menu on it; with no room for the pedestal, beside the plate or not shown. Empty: "[+ Invite]" opens a menu of friends who can be invited. Filled: friend's name, presence, Ready word, and (host only) Kick. | std | None: the button is never dead. With nobody to invite it opens the menu, which says "Nobody is online. Friends appear here when they come online." With no friends at all it reads "[+ Add a friend]" and opens the friends panel (the Social tab at 844 wide) with the Add field focused | An invited friend: "Invited Rook, waiting..." with a Cancel button, up to 60 seconds | An expired invite: "Rook did not answer. Invite again." | "[+ Invite]" or "[+ Add a friend]" |
| Emote button (party only) | A menu of four presets (Taunt, Fist pump, Chest thump, Battle cry). | std | `aria-disabled` when there is no partner | n/a | n/a | n/a |
| Friends handle (panel closed) | The words "Friends" (with a chevron), "3 online" (or "None online", or "Add a friend" with an empty list) and "2 requests" (absent at 0), in a card as tall as its lines and 128, 144 or 176 px wide (D77). Opens the panel and moves focus into it. | std | n/a | One skeleton line | n/a | "Add a friend" |
| Panel close button | The text "Close" beside the arrow at 844 wide, the arrow with an `aria-label` elsewhere. Closes the panel and returns focus to the handle. Escape does the same (3.4). | std | n/a | n/a | n/a | n/a |
| Friend row "..." menu | A button labelled "More actions for Rook" that opens Remove, Block and Report. | std; arrows move, Escape closes | none | `aria-busy` after Remove | The row's inline error | n/a |
| Leave party | Under your slot while the party has two members. Leaves at once, with no confirm: nothing is lost by leaving. | std | n/a | `aria-busy` | `NOT_IN_PARTY` shows the empty slot | Absent without a party |
| Sent request (Social tab) | "Tess, waiting" with Cancel. | std | none | `aria-busy` | `REQUEST_NOT_FOUND` removes the row | The section is absent at 0 |
| Blocked list (Social tab) | "Vex" with Unblock, under the friends list. | std | none | `aria-busy` | `TIMEOUT` message under the row | The section is absent at 0 |

### 4.5 Customize, Shop, rewards and the fighter

| Element | default | hover / focus / pressed | disabled | loading | error | empty |
|---|---|---|---|---|---|---|
| Category list | Vertical list: Body, Skin, Shorts, Gloves. The active one has a marker and `aria-selected="true"`. | std. Roving focus, Up and Down. Selecting a category moves the camera (6.2). | n/a (a category with no items is not listed) | Skeleton rows | n/a | n/a |
| Item card, Equipped | Swatch, name, the word "Equipped" with a check mark, `aria-pressed="true"`. | std. Focus or hover previews the item on the fighter, 80 ms after the pointer settles. | n/a | n/a | n/a | n/a |
| Item card, Owned | Swatch, name, the word "Owned". | std. Hover or focus previews, then Click, Enter or Space equips. A tag "Previewing" (text) shows while previewing. On touch the first tap previews and the card shows its action ("Equip"); that button is the second tap (D24). | n/a | `aria-busy` while the equip request is in flight; the card already shows Equipped (optimistic) | The card goes back to its old state and a line under the grid says the plain-word message (`ITEM_NOT_OWNED`, `STORAGE_UNAVAILABLE`, `TIMEOUT`) | n/a |
| Item card, Locked | Swatch, name, a lock mark and the price in words: "Costs 300 Cage Cash." If the player cannot afford it: "Costs 300 Cage Cash. You need 120 more." | std. Hover or focus previews it. Click or Enter opens the buy confirm (it does not buy). On touch the first tap previews and the card shows "Buy, 300 Cage Cash"; that button opens the confirm. | n/a: a locked item is not disabled, it is a purchase | n/a | n/a | n/a |
| Item grid | Cards in a grid; Arrow keys move in two dimensions. | std | n/a | Skeleton cards | A line above the grid with the message and Try again if the catalog failed to load | "Nothing here yet." only when a category is empty, which the category list prevents |
| Buy confirm dialog | Title "Buy Gold shorts?". Three rows: Price, Balance now, Balance after. Cancel (focus starts here) and Buy. | std. Escape closes. | Buy is `aria-disabled` with the visible reason "Not enough Cage Cash. You need 120 more." when the balance is too low. Cancel and Escape are ignored while the purchase is in flight. | Buy `aria-busy` "Buying..." | The message under the rows (`INSUFFICIENT_FUNDS`, `STORAGE_UNAVAILABLE`, `TIMEOUT`, `ITEM_NOT_FOUND`) and Buy becomes "Try again" using the same request id (5.5). `ALREADY_OWNED` is treated as success. | n/a |
| Shop card | Same three states as the Customize cards, plus the price on Locked cards; clicking Owned or Equipped does nothing but preview, and says "You own this. Equip it in Customize." | std | n/a | Skeleton | as the item grid | "You own everything in the shop." |
| Rewards count-up | After returning from a fight: the wallet figure counts from the old to the new balance over 900 ms, a "+100" chip shows next to it for 3 seconds, and the record chip updates. A polite live region says "Earned 100 Cage Cash. Record 5-1-0." With reduced motion there is no counting: the new figure and the chip appear at once. | Not interactive: no hover, focus or pressed state. | n/a | While the earn request is still in flight the chip shows "+..." | The earn failed: a status line (not an alert) "Cage Cash could not be saved. This fight did not earn any." for 6 seconds, dismissible | No change: nothing is shown |
| Taunt (click the fighter, or the Taunt button) | The cursor is a pointer over the fighter. A quiet "Taunt" button sits under the fighter's name for keyboard and touch players. | Cursor pointer on hover. The button is std. A click or press plays one taunt clip (rotating through four) then returns to the idle loop. | The button is `aria-disabled` with "Your fighter is still loading." until the fighter is ready, and while a taunt is playing a second press is ignored | same as disabled | If the 3D view is unavailable the button is absent | n/a |

## 5. Flows

Click counts count pointer clicks or key presses that start an action. "Clicks to a match" is the number to reach the walkout of a fight.

Summary:

| Flow | Clicks to a match |
|---|---|
| Cold start, Practice | 1 (FIGHT is focused, so one Enter works) |
| Fight now from any tab | 1 |
| Post-fight, fight again | 1 (Rematch on the result screen) |
| Post-fight, back to the gym, fight | 2 (Back to Gym, FIGHT), or Escape then Enter |
| Private room with a party already formed | Host 2 (FIGHT, then Start in the lobby); guest 0 when on a landing (moved into the lobby), 1 (Join) when busy. The guest pressed Ready in the party slot beforehand. |
| Private room with no party | 2 to make the room and see its code (FIGHT, then Enter on Create room, which the hub already focuses); the match then waits for a person, so Ready and Start follow when they arrive |
| Practice after choosing Private Room | 2 from any tab (the mode, then FIGHT) |

The two-click rule is met by Practice from every tab (1, or 2 after a mode change) and by a formed party. A private room with nobody in it is limited by the other person arriving, not by the interface.

### 5.1 Boot (cold start)

1. The browser loads `index.html`. The page body contains a static skeleton, `<div id="boot">`, with the same grid as the real gym: top bar placeholders, a silhouette block, a bottom-left rail placeholder. `gym.css` is a normal `<link>` in the head, so it blocks rendering and the skeleton paints with the first frame, before any JavaScript runs. The skeleton has `role="status"` and the text "Getting the gym ready" for screen readers, and no buttons: a placeholder that looks like a button would be a dead button.
2. `main.js` runs: it reads the preferences, picks the quality tier, creates the renderer inside a try/catch (6.8), builds the arena, the lights and the screens. This is the same long synchronous start as today.
3. `createGym(ui, ...)` builds the real DOM into the same grid and the skeleton is removed in the same task. Because the grid is the same, nothing moves (7.2). FIGHT is enabled and takes focus.
4. Data fills in from local snapshots (all synchronous today): identity, record, wallet, inventory, social, party. With a real backend a missing snapshot keeps its skeleton ("CC ----", skeleton friend rows); no placeholder shows a false zero.
5. `gymStage.enter()` creates the gym scene and starts loading the fighter. Over the canvas there is a veil, a `div` the colour of the gym backdrop with a soft silhouette. When the fighter is ready and the gym shaders are compiled (`renderer.compileAsync`), the veil fades out over 300 ms (instant with reduced motion). Loading order: the fighter body and `stance/Bouncing_Fight_Idle` first, so the fighter appears quickly; the other clips load afterwards.
6. If WebGL is slow: the page is already usable at step 3. The governor lowers the drawing resolution as it does today (`createGovernor`, 12 slow frames to step down). If the fighter is not ready after 6 seconds the silhouette stays and a status line says "Your fighter is still loading." FIGHT works regardless, because the fight loads its own fighters.
7. If the fighter fails to load (network, a missing file, an exception): the silhouette stays, the line says "Your fighter could not be shown. You can still fight." with a Retry button, and the console gets the error.
8. If the graphics context is lost later (`webglcontextlost`): the veil returns with "Graphics paused. Waiting to restore." and the page restores itself on `webglcontextrestored`.
9. If `main.js` never gets as far as step 3 (a script fails to load, an import throws): a small inline script in `index.html` (about 6 lines, cleared when `main.js` sets `dataset.ready`) waits 10 seconds, then replaces the skeleton text with "The game did not start. Check your connection and reload the page." and a Reload button. Without it the skeleton, which has no buttons, would sit there forever.

Clicks: 0 to see the gym, 1 to start a fight (Enter on the focused FIGHT).
Failure of each step: 2 shows the static message (D20), a script that never loads shows the message from step 9, 4 shows skeletons then the contract's plain-word error in the affected area, 5 to 8 are above.

### 5.2 Fight now

1. The player presses FIGHT (Practice mode). Within the same task `gym.setBusy(true, 'Loading...')` runs: `aria-busy`, label change, every other control `aria-disabled`. That is under 100 ms by construction (7.1).
2. `main.js` calls the existing `startOfflineFight(choices)`. The choices are `[player, CPU]`. In step 1 they still come from `menu.getChoices()` (so the gym fighter and the fight agree, both reading the SETUP pickers and the saved red shape). From step 3 the player's choice is `lookToChoice(main look, equipped items)` and the CPU's stays `menu.getChoices()[1]`.
3. `flow.startFight` runs unchanged: `menu.hide()` (which is `landingPanels.hide()`, which hides the gym), `go('walkout')`, the fight loads while the walkout camera plays.
4. The gym stage leaves: the loop switches to the arena scene on the next frame and the gym's GPU resources are released one frame later (6.7).
5. The fight, the result panel and the record work as they do today.

Clicks: 1. Keyboard only: Enter (FIGHT has focus). The walkout can be skipped with Enter, as today.
Failure: the load fails, `flow.fail` calls `toMenu(error, { retry })`, the gym is shown again with the error under FIGHT and a Try again button, and the stage re-enters. The same words as today.

### 5.2a Fight now in Quick Match (V4)

1. The player presses FIGHT in Quick Match (the cold-start mode). `gym-quick-shell.js` asks `service.matchmaking.find()`; the card shows the Searching row, the panel and the honesty line, and Cancel takes focus. The service puts this tab in the queue (D106).
2. Another tab that searches is paired within about a second: the elder makes a `casual` room, the younger joins, both cards read "Match found: Name" for 2 seconds (D107), the page sets each look (the same `ensureFighter` the lobby uses), the authority starts the match, and `online-match.js` starts the fight on both screens with no walkout and no lobby.
3. If nobody is found in 8 seconds (`fallbackAt`), the shell leaves the queue and `main.js` starts the offline fight against "Sparring partner (CPU)" (D108). The same goes for a pairing that falls through. The Gym is hidden by the fight exactly as in 5.2, and comes back with a clean card.
4. After a quick match the result panel offers Rematch, Find another opponent and Back to Gym (D111). Find another opponent leaves the room, lands in the Gym and searches again; Back to Gym leaves and lands there. After the CPU fallback the offline result panel is unchanged, with the CPU's name.

Clicks: 1 to start (FIGHT, with Enter on a cold start), and the match or the CPU follows by itself. Keyboard only: Enter, then Escape or Enter on Cancel to stop. Failure: a refusal is said above the card (D110); a search that fails starts the CPU.

### 5.3 Post-fight return and the rewards count-up

1. The fight ends. `decorateResult` (in `main.js`) records the fight in `records.js`, once per match id, as today. From step 5 it also calls `gymShell.fightEnded({ matchId, mode, outcome })`, which calls `service.wallet.earn({ requestId: matchId, reason, matchId, mode })`. The request id is the match id, so a retry or a second tab can never grant twice. It does not wait for the answer. The call comes in step 5, with the wallet, because a wallet that can be spent on but never earned into would leave the Shop of step 5 unplayable; step 7 adds only the count-up and the label.
2. The result panel shows as today. Its "Main menu" button reads "Back to Gym" (step 7). Enter is still Rematch.
3. The player presses Back to Gym or Escape. `flow.toMenu()` runs, `landingPanels.show()` shows the gym.
4. On show the gym compares the figures it last displayed with the current ones. It keeps the last displayed values in session storage (`cage-rivals.gym.shown`: balance, wins, losses, draws, newest wallet entry id). If the wallet is higher or the record changed, it plays the count-up:
   1. the wallet figure counts from the old balance to the new one over 900 ms (a requestAnimationFrame loop, no layout change because the figure has a fixed width in `ch` and tabular figures);
   2. a "+100" chip shows beside it for 3 seconds with the reason ("Win");
   3. the record chip changes to the new record and flashes its border once;
   4. a live region says "Earned 100 Cage Cash. Record 5-1-0."
   5. the shown values are saved.
5. With reduced motion, 4.1 and 4.3 are instant and nothing flashes.
6. After several rematches, the player sees one count-up for the total, with the reason line "3 fights".
7. A page reload does not replay the count-up: the shown values are read on boot, so nothing is newer.

Clicks: result screen to gym 1; to the next fight 2.
Failure: if `earn` fails (`STORAGE_UNAVAILABLE`), the wallet does not change and the gym says "Cage Cash could not be saved. This fight did not earn any." If the result is a no-contest nothing is earned and nothing is shown. In an online match the same code runs from the online result path; the room's result decides the outcome.

### 5.4 Customize

1. The player presses the Customize tab. Landing becomes `customize`; the camera pushes in over 650 ms (a cut with reduced motion). Categories are on the left, the item grid on the right.
2. The player moves over or focuses an item. After 80 ms of the pointer settling, `gymFighter.preview(patch)` shows it (Skin, Shorts and Gloves only; 6.3). The card shows a "Previewing" tag and the fighter's caption says "Previewing: Gold shorts". Leaving the card restores the committed look after 150 ms, so moving across cards does not flicker.
3. The player clicks (or presses Enter or Space). The card shows Equipped at once. `service.inventory.equip(slot, itemId)` runs; the committed look changes when it succeeds. On failure the card goes back and the grid shows the message.
4. Body category: the Fighter, Height and Weight pickers reuse the roster tables (`PICKERS` in `menu.js`) and the body section is the existing `createBodySection`. Body changes apply on click, with no hover preview, because they rebuild the whole body (6.3). The sliders keep their existing behaviour: `input` only updates text, `change` commits.
5. Persistence:
   1. Body shape sliders go to `fighter-store.js` slot `main`.
   2. Body picks (model, height, weight) go to the look store.
   3. Equipped cosmetics are `service.inventory`'s equipped map.
   4. All three are read at boot, so a reload keeps the look.
6. The same look is used in a fight (`lookToChoice`) and in a private room (`ensureFighter` in `main.js` builds the room fighter from it instead of `roster.defaults`).

Clicks: tab 1, item 1, back to a fight 1 (FIGHT is on screen).
Failure: equip fails, a catalog that does not load, a stored item that is no longer owned (the look falls back to the free default for that slot and says so once: "Your Gold shorts are not available. Using Red shorts."), a body rebuild that fails (the fighter keeps its previous look and the line says "That look could not be shown. Your choice is saved.").

#### Fighter store migration: the exact rules

Key: `cage-rivals.fighters.v1`, unchanged. Before: `{ "red": shape, "blue": shape, "online": shape }`, each optional, each a clean shape (`cleanShape`, keys in `SHAPE_KEYS` order, whole numbers -10 to 10, zeros left out).

| Rule | Text |
|---|---|
| M1 | Live slots are `main` and `blue`. Legacy slots are `red` and `online`. A legacy slot is read, never written, and is carried through every write untouched. |
| M2 | Reading never trusts: not an object gives nothing; a slot that fails `checkShape` is treated as absent; a valid slot is cleaned with `cleanShape`. |
| M3 | The effective `main` shape is the first of: `main` if present, else `online` if present, else `red` if present, else the stock body. `online` wins over `red` because the brief renames `online` to `main`; `red` only fills in when the player never used a private room. |
| M4 | A stock body in `main` is stored as an empty object `{}` (a tombstone), not by deleting the key. Without it, resetting to stock would let M3 fall back to an old legacy shape. `{}` is a valid `main` and means stock. Deleting the key is only done for `blue`, as `saveShape` does today. This changes two things in today's `fighter-store.js`: `readAll` skips a slot whose clean shape is empty (`if (clean) out[slot] = clean`), so it must keep `{}` for `main`; and `saveShape` deletes a slot (and the whole key when nothing is left) for a stock shape, so for `main` it writes `{}` instead. |
| M5 | `migrateFighters(storage)` runs once at boot before the first gym render. If `main` is absent and a legacy source exists, it writes `main` with that source's clean shape and returns `{ from: 'online' }` or `{ from: 'red' }`. If `main` exists it does nothing and returns `{ from: null }`. It is idempotent and never deletes anything. With storage missing or throwing it does nothing, and M3 still gives the right value in memory. |
| M6 | After step 3, `savedFighters(roster)` reads `main` for fighter index 0 and `blue` for index 1. `menu.js` SETUP stops showing a Body section for the red corner. `lobby.js` and `ensureFighter` use `main` where they used `online` (three call sites: `lobby.js` lines 469 and 501, `main.js` line 965). Steps 1 and 2 still read `red`, so the gym fighter matches the offline red corner until Customize takes over. |
| M7 | Downgrade: an older build ignores `main` and keeps using `red` and `online`. Changes made in Customize are not seen by it. If the older build rewrites the file it drops `main` (it only keeps the slots it knows), and the next boot of the new build migrates again from `online` or `red`. Only a downgrade then upgrade round trip can lose a Customize shape change. |
| M8 | The look store is a separate key, `cage-rivals.look.v1`: `{ "version": 1, "main": { "model": "...", "height": "...", "weight": "..." } }`. Each value is checked against the roster tables on load; a value not on the roster is replaced by `roster.defaults[0]`'s value for that field. A wrong version or broken JSON gives the roster defaults. |
| M9 | Tests (`tools/tests/fighter-store.test.mjs`; the existing `shape.test.mjs` cases that save to `online`, expect the exact stored string `{red, online}` or expect a stock save to leave nothing stored are rewritten for `main` and M4, not left to fail): only red; only online; both (online wins); main present (wins over both); main `{}` (beats legacy); invalid main (falls through to legacy); legacy preserved after `saveShape('main', ...)`; `migrateFighters` twice; storage that throws on read and on write; non-object JSON; unknown keys dropped; `blue` unchanged; look store with a value off the roster. |
| M10 | One visible effect, said once. A player who saved different shapes for `red` (offline) and `online` sees the `online` shape on the offline fighter after the first boot of step 3, because M3 puts `online` first. `migrateFighters` returns `{ from: 'online', hadRed: true }` in that case and the gym shows one status line, "Your fighter now uses the body you set for online rooms. Your offline body is kept." It writes `main` only once, so the line cannot repeat. Nothing is deleted, so `red` can still be restored by editing the stored file. |

### 5.5 Buy

1. The player presses the Shop tab (or a Locked card in Customize, or the wallet). The catalog loads (skeleton cards first).
2. The player clicks a Locked card. A dialog opens with the item, the price, "Balance now", and "Balance after". Focus starts on Cancel. A fresh request id is made when the dialog opens and is kept until it closes.
3. The player clicks Buy. The button shows Buying... and Cancel and Escape are ignored. `service.inventory.purchase({ requestId, itemId })` runs.
4. On success the dialog closes and focus returns to the card. The card now says Owned. The wallet figure changes to the balance after, with the same count-down as the count-up. A line says "Bought Gold shorts. Equip them in Customize." with an Equip button that does it in one click. The line stays until the next action or Escape, and nothing is equipped automatically.
5. If the player cannot afford it, Buy is `aria-disabled` with "Not enough Cage Cash. You need 120 more." and the dialog's other button is Close.

Clicks: tab 1, card 2, Buy 3.
Balance after: `balanceAfter` comes from the service's answer, not from the screen's arithmetic. The "Balance after" row before the click is `balance - price`, shown from the current snapshot.
Errors: `INSUFFICIENT_FUNDS` (balance changed meanwhile, shown in the dialog), `ALREADY_OWNED` (treated as success, the card refreshes), `ITEM_NOT_FOUND`, `STORAGE_UNAVAILABLE` ("This browser does not allow saving, so this purchase could not be kept. Nothing was charged."), `TIMEOUT`. A retry uses the same request id, so a purchase that did go through is never charged twice: the service answers `repeated: true` with the original balance after.

### 5.6 Add a friend

1. In the friends panel or the Social tab the player types a name and presses Enter or Add. The screen checks it with `checkDisplayName` first and shows `INVALID_NAME` under the field if it fails. No request is sent.
2. `service.social.add(name)` runs; the field is read-only and Add is `aria-busy`.
3. Result, by case:
   1. Sent: the field clears and an outgoing request appears under "Sent" on the Social tab with a Cancel button. The panel says "Request sent to Rook."
   2. They had already sent you a request: the service accepts it and the friend appears directly.
   3. Errors: `USER_NOT_FOUND`, `SELF_TARGET`, `ALREADY_FRIENDS`, `REQUEST_PENDING`, `USER_UNAVAILABLE`, `FRIEND_LIMIT`, `TIMEOUT`.
4. On the other side (another tab in local mode) the inbox badge goes to 1 and a row shows Accept, Decline and Block.
5. Accept: both lists update through `social.subscribe`. Decline: the request is removed and the sender sees nothing.

Clicks: type, then 1 (Enter or Add). In local mode only another tab of this browser can be found, and the panel says so ("On this device").
`USER_UNAVAILABLE` is deliberately one message for "does not exist for you", "has blocked you" and "is blocked by you", so a block cannot be detected.

### 5.7 Invite to a party and fight

1. In the friends panel a friend shows Invite (Online, In lobby or Away) or the reason they cannot be invited. The player clicks Invite on Mara. Party slot 2 reads "Invited Mara, waiting..." with Cancel. The invite lasts 60 seconds.
2. Mara's tab shows an invite row ("Kai invited you") with Join and Decline, and the Social badge counts it. She clicks Join. `service.party.accept(inviteId)` joins her to Kai's party.
3. Slot 2 fills with Mara's name and presence. In the scene, `gymStage` loads a second fighter from `party.members[1].fighter` and stands it beside the player's. Each player's `party.setFighter` publishes their own look; a missing look shows the slot but no second fighter ("Mara (look not loaded)").
4. Both press Ready (slot toggle). The host chooses Private Room mode and presses FIGHT. The host's page calls `service.rooms.create()` (not the Online hub's `createRoom`, which shows hub busy states) and `openRequestedRoom` opens the lobby (3.8). The party carries the room code, and Mara's page joins that room by itself with `service.rooms.join(code)` called directly, never through `joinRoom`: `joinRoom` ends in `openRequestedRoom`, and a guest is not on the Online hub. The room subscription rule in 3.8 takes her to the lobby. Her party Ready flag is applied as the room's ready flag. She joins by itself only while her page is on a landing (`flow.screen === 'menu'`) with no dialog open (D25); a guest who is in a fight, a walkout, the tour or a dialog is not pulled out of it. The host is told "Mara is busy" through the party state, and her slot shows "Kai started a room" with a Join button that works as soon as she is free.
5. The host presses Start in the lobby (existing). The match begins with the existing room flow, loading, `reportLoaded` and the shared start time.

Clicks to a match after the party exists: host 2 (FIGHT, Start), guest 0 when she is on a landing (she is moved into the lobby), 1 (Join) otherwise. Forming the party: Invite 1, Join 1.
Failures: `FRIEND_OFFLINE` (the friend went away), `PARTY_FULL`, `ALREADY_IN_PARTY`, `INVITE_EXPIRED`, `NOT_PARTY_HOST` (a guest pressing FIGHT in Private Room mode sees "Only the host can do that." and FIGHT stays), `ROOM_FULL`, `ALREADY_IN_ROOM` (the guest is already in another room: the party shows "Mara is in another room."), `VERSION_MISMATCH`, `TIMEOUT`. A failed join (`ROOM_FULL`, `ROOM_EXPIRED`, `VERSION_MISMATCH`, `TIMEOUT`) shows its message in the guest's slot, and the Join button stays so she can try again; the host sees nothing. A guest who is in a fight, a purchase or a dialog sees nothing change: the Join button waits in her slot for as long as the room lives. If the guest leaves the party while the host is creating the room, the room is created and the host is told "Mara left the party."; the existing lobby then waits for an opponent. If the host leaves the party, the guest becomes host of an empty party.

### 5.8 Failure summary

| Flow | Failure | What the player sees | Next action named |
|---|---|---|---|
| Boot | No WebGL | A plain message | Reload; turn on hardware acceleration |
| Boot | The script never loads | After 10 seconds the skeleton text becomes a message and a Reload button | Reload |
| Boot | Fighter does not load | Silhouette plus "Your fighter could not be shown. You can still fight." | Retry; or just FIGHT |
| Fight now | Fight load fails | Message under FIGHT | Try again |
| Quick Match | Nobody in 8 seconds, or the pairing falls through | "Sparring partner (CPU)" on the card, then the offline fight | None needed: a fight starts |
| Quick Match | The service refuses (`ALREADY_IN_PARTY`, `ALREADY_IN_ROOM`) | The words above the card, nothing started | Leave the party or the room, or choose Private Room |
| Quick Match | The search ended by the service (a party formed, a room joined) | A notice line: "Search ended: you joined a party." | None needed |
| Post-fight | Earn fails | Status line, wallet unchanged | None needed |
| Customize | Equip fails | Card reverts, line under grid | Try again |
| Buy | Any `Result` error | Message in the dialog | Try again, or Cancel |
| Add friend | Any `Result` error | Message under the field | Fix the name, or wait |
| Invite | Any `Result` error | Message under the row or slot | Invite again |
| Join the host's room | `ROOM_FULL`, `ROOM_EXPIRED`, `VERSION_MISMATCH`, `TIMEOUT` | Message in the guest's slot, Join stays | Try again, or ask for a new room |

## 6. The 3D gym

### 6.1 One renderer, two scenes

What the page does today (all in `src/main.js` unless noted):

| Fact | Where |
|---|---|
| One `THREE.WebGLRenderer`, its canvas appended to `#stage`. | lines 98 to 108 |
| One `scene` holding `arena.group`; one 45 degree `camera` for the menu, tour and walkout. | lines 110 to 116 |
| `postFx = createPostFx(renderer, scene, camera)`: a composer (half-float target, 4 samples, bloom pass, output pass) that closes over that scene. | line 118; `src/arena/post-fx.js` |
| `createLighting(scene, ...)` puts a PMREM room environment on the scene (`lighting.js` line 77) and makes twelve lights. The count never changes so that no arena material recompiles when a preset changes. | `lighting.js` header and line 147 |
| `renderer.shadowMap.autoUpdate = false`. The shadow map is redrawn when `shadowsStale || hasMovingParts()`; `hasMovingParts()` is true when any visible child of `scene` was not in the set taken at line 131. | lines 129 to 132, 1219 |
| On the `menu` screen `screen-flow.js` `update()` calls `placeMenuOrbit(camera, seconds)` on the page camera: radius 17 m, height 7 m, one lap in 60 s. | `screen-flow.js` lines 625 to 627; `walkout-camera.js` lines 8 to 14 |
| `createGovernor({ tier, applyScale })` limits frames (30 for `walkout`, 60 for `fight`, `TARGET_FPS`, `quality.js` line 28) and lowers the drawing resolution after 12 slow frames, down to `tier.minScale`. | `quality.js` lines 28 and 80 |
| The tier is fixed before the arena is built (`chooseTier`); changing quality needs a reload. | `main.js` lines 94 to 96 |

Decision D1: the gym is a second `THREE.Scene` with its own camera, drawn by the same renderer through the same composer. Reasons, from the table above:

1. Lights. The arena's directional and hemisphere lights light every object in `scene`, and the light count must stay fixed to avoid recompiling the arena. A gym in the arena scene would be lit by arena presets it cannot control, and giving it its own lights would change the count.
2. Shadows. Anything visible and not in `fixedParts` makes `hasMovingParts()` true, which redraws the large arena shadow map every frame. A moving fighter in the arena scene would do exactly that.
3. Draw cost. With its own scene, the gym frame never walks the arena's thousands of seats and people.
4. Isolation. Gym disposal on leave touches only the gym scene.

What is shared: the renderer (one WebGL context, no second canvas), the composer and its bloom setting, the governor (its resolution scale applies to whatever is drawn), `resize()`, the tone mapping, and the PMREM environment texture (`gymScene.environment = scene.environment`, with a lower `environmentIntensity`).

What changes in existing files (additive; the `main.js` part is about 6 lines because the work is in `gym-shell.js`, 9.3):

| File | Change |
|---|---|
| `src/arena/post-fx.js` | New `setScene(next)`: `scene = next; scenePass.scene = next;`. Three lines. |
| `src/quality.js` | `gymFps` on each tier: `high` 60, `medium` 60, `lite` 30. |
| `src/main.js` loop (lines 1208 to 1245) | If `gymShell.active`: `flow.update` still runs (it only moves the orbit camera, which is not drawn) but `stepReferee`, `stepLights` and `arena.update` are skipped, and `gymShell.frame(dt, now)` does the rest: `gymStage.update(dt, now)`; `postFx.setScene(gymStage.scene); postFx.setCamera(gymStage.camera)`; `renderer.shadowMap.needsUpdate = gymStage.wantsShadow`. Otherwise `gymShell` has already put the arena scene and camera back and the existing code runs as it is. The `shadowsStale` flag is left alone while the gym draws, so an arena shadow map made stale during the gym (the first boot, a lights change) is redrawn on the first arena frame. |
| `src/main.js` | `governor.setTarget(...)`: when the gym is active the target is `tier.gymFps` (or 30 on the Shop and Career tabs); the existing `setMode` is not touched. |

`gymStage.active` is true when `flow.screen === 'menu'`, the landing is one of the five gym names, and the stage is ready to draw: the gym's shaders are compiled and its first fighter is in the scene. Until then the loop keeps drawing the arena orbit behind the veil exactly as it does today, so no frame ever compiles a gym shader synchronously. The stage compiles the gym scene for both ways of drawing (through the glow's offscreen target and straight to the screen), the way `lighting.prepare` does for the arena, with `compileAsync` where `KHR_parallel_shader_compile` exists, and counts itself in the same `compiling` guard the loop already honours; without both, the `G` key (glow) would stall the first frame after the toggle. It is false for `setup`, `online` and `lobby`, which keep the orbiting arena (D15). The switch between scenes dips to black for 160 ms with a CSS overlay (instant with reduced motion) so the two backdrops never pop.

Lighting, exposure and glow: `renderer.toneMappingExposure` is set by the arena lighting presets (1.0 and 1.05), and the same presets set `postFx.bloom.strength` and `postFx.bloom.threshold` (`lighting.js`, lines 205 and 249; the walkout stage uses a threshold of 1.4). The stage saves all three on enter, sets its own values (the neon sign and lamp emissive levels are authored against the stage's threshold, not the arena's), and restores them on leave. `lighting.step` is not called while the gym draws, so the saved values stay what the arena had.

### 6.2 What is in the scene

(Since Lobby v2 step V2 the table is the rooftop; the step 1 room with its walls, mirrors, lockers and banner is gone, D78.) All geometry is procedural and all textures are drawn on small canvases at load, so there are no new asset files and nothing to add to `docs/CREDITS.md`. Units are metres; the fighter stands at the origin facing +z toward the camera.

| Object | Detail | Lite |
|---|---|---|
| The roof | A 44 m square floor at y = -0.08 (concrete: speckle, panel seams, stains; one 1024 px canvas on high, 512 px medium, 256 px lite, tiled), a 44 m parapet along the back at z = -9 m, 0.84 m tall, with a lit strip on its edge, the gym's red stripe at the foot and a seam every metre. Fog from 8 to 36 m. D78. | 256 px floor, 128 px parapet |
| The platform | Under the hero: a plinth (an open cylinder, radius 1 scaled by the platform's radius, 1.05 at the roof, from the roof 8 cm under to y = 0), a top (a 64 segment disc with a dark face, a bright rim ring, an inner cage octagon and a faint ring, one canvas used as the colour and the emissive map) and a glow on the roof round it (an additive soft disc, 3.6 m across). The hero's is 0.66 m radius at most and one for each party member 0.54 m at most; the fit makes either smaller where the room is narrow, down to 0.4 and 0.35 (D79, D85, D86). Octagon painted on the roof round him, 3.2 m out. | 32 segment discs |
| Sky | A dome of radius 46 m with vertex colours by elevation (a warm horizon, violet, royal blue, near black), a moon with a halo (a 256 px canvas, 128 on lite) and two skylines drawn on canvases (the near one 1024x512, the far one a 512x256 haze), with lit windows, red beacons, stars above the towers and a valley under the moon. D80. | 16 x 12 dome, the near skyline only at 512x256, a 128 px moon |
| Beams and dust | Three soft cones from high behind the hero down to the roof round him, one merged mesh, additive and unlit (D81); 120 specks of dust on high, 70 on medium, in the air behind him. | none |
| Heavy bag | Left, on a stand at a scale of 0.7: a cylinder (0.17 m radius, 1.15 m tall) on a chain from an arm. It sways gently while the Punching_Bag clip plays (a sine on rotation, no physics). | static |
| Ring corner | Right, at a scale of 0.62: a corner post, three ropes and turnbuckle pads on a 0.9 m high apron, merged into a few meshes before it is moved and made smaller. | same |
| Lights | A warm key spot (about 3000 K) from the upper left front, a moonlit blue rim from behind right for separation, a hemisphere fill and a warm fill; on high a cool low point light in front of him. The light count is fixed per tier (6.5). D82. | 2 lights |
| Floor spot | A soft round blob (a 128 px radial canvas texture on a plane) under each fighter when real shadows are off, now on the platform's top. | same |
| Neon sign | "FIGHT NIGHT" on the face of the parapet, right of the middle: a 2.2 x 0.55 m plane with an emissive canvas, which glows with the bloom on high. | same, dimmer |

Camera poses (a pure function `placeGymCamera(camera, pose, seconds)` in `src/arena/gym/gym-camera.js`, like `placeMenuOrbit`, so it can be tested in Node). Vertical field of view 30 degrees. Distance and target height are for a 1.8 m fighter.

| Tab or category | Distance | Target height | Notes |
|---|---|---|---|
| Gym, Social | 4.1 m (5.0 m before Lobby v2, D62) | 1.0 m | full body; the hero fills 76.9 percent of the view height in guard, as seen (2.4); drift: yaw plus or minus 6 degrees, one cycle in 24 s |
| Career | 5.6 m | 1.0 m | fighter small at the left via the view offset |
| Shop | 4.2 m | 1.0 m | fighter at the left third (80 percent of the view height) |
| Customize, Body | 4.2 m | 1.0 m | full body. At 3.6 m the half height of the view is 0.96 m and the feet sit 1.0 m below the target, so they would be cut off; at 4.2 m it is 1.13 m. |
| Customize, Skin | 2.2 m | 1.45 m | head and shoulders |
| Customize, Shorts | 2.6 m | 0.95 m | hips and legs |
| Customize, Gloves | 2.2 m | 1.25 m | chest and hands |

Fit rule, tested in `gym-camera.test.mjs` (rewritten for Lobby v2, D62 to D66): the hero's head and toes (the fighter in guard, `GUARD_FACTOR` high, widened by `NEAR` for what is nearer the lens) project inside the free rectangle at 1920x1080, 1366x768 and 844x390. The free rectangle has two kinds of edge. `top`, `bottom`, `left` and `right` are taken for certain (a panel, the sheet across a phone held upright). `bar` and `stack` are kept clear while he fits: `heroBand` centres him between them, and `fitPose` pulls the camera back (never into either, with 8 px of air) when the room between them is smaller than the hero. Close-ups treat both as taken. On the Gym and Social poses the hero is 72 to 80 percent of the view height; at 844x390 the stack stands beside him (D66), so he keeps 346 px under the bar and fills 76.9 percent.

The view offset (`camera.setViewOffset`) moves the fighter into the free middle of the screen when the friends panel or the item grid takes a side, so the fighter is not hidden behind a panel and no DOM layout depends on the canvas. Moves between poses tween over 650 ms with the existing `easeInOut` from `walkout-camera.js`. With reduced motion the drift is off and the moves are cuts.

### 6.3 The standalone fighter

Nothing outside a fight can show a fighter today. `createFight` (`fight.js`) holds one fight in module state, throws "dispose the current fight first", attaches window key listeners, and `buildFighter` is not exported (F5).

New module: `src/arena/gym/gym-fighter.js`.

```js
// gym-fighter.js (API sketch; JSDoc in the real file)
createGymFighter({ scene, roster, tier, renderer }) -> GymFighter

GymFighter = {
  group,                          // THREE.Group, already in `scene`
  ready,                          // Promise: the first look is built and its shaders are compiled (compileAsync), so the first drawn frame does not stall; resolves once
  setLook(look),                  // look = FighterChoice; last call wins; rebuilds what changed
  preview(patch),                 // patch = Partial<{ skin, shorts, gloves }> or null to restore
  play(name),                     // 'loop' | 'taunt' | an EmoteId from contract.js
  update(dt),                     // mixer step plus the idle plan; one call per drawn frame
  hit(raycaster),                 // true when the ray meets the fighter's bounding capsule
  bounds(),                       // { top, hipsY, handsY } in metres, for camera framing
  dispose(),                      // frees geometry, textures, materials, mixer; safe twice
}
```

What it reuses from `src/characters` (all are exports today): `loadBody`, `bindRetarget` and `retarget` (`base-character.js`), `shapeBody` (`body-shape.js`), `buildShorts` and `hidePaintedShorts` (`fight-shorts.js`), `gloveGeometry`, `handFrame` and `curlFist` (`glove.js`), `leatherNormalMap` (`leather.js`), and `KIT_TO_MIXAMO`, `OUTFITS`, `HAIRSTYLES`, `HAIR_COLORS` (`base-character.js`).

What it needs that is private to `fight.js`:

| Private piece (`fight.js`) | What it does |
|---|---|
| The `LoadingManager` with its URL modifier and the `FBXLoader` (lines 277 to 287) | Points texture paths inside the FBX files at `assets/textures/characters/`. |
| `loadClips` (line 288) and the `CLIPS` table (line 45) | Loads clips from `assets/animations/<path>.fbx`. The gym needs a different, shorter table. |
| `bulkUp` (line 298), `fitClip` (line 327) | Weight-class muscle and fitting a clip to a body. |
| `handOf`, `buildGloves`, `gloveMaterials` (lines 350 to 390) | Builds the glove mesh and materials. |
| The hip-scale solve in `buildFighter` (lines 460 to 473) | Scales clip hip height so the soles rest on the floor. |
| The hidden driver rig `Character_Male_34`, and `WEIGHTS` | The Mixamo skeleton that all clips drive. |
| `skinTexture` and the `image` loader (`base-character.js`, not exported; `loadBody` calls them) | Repaints the kit's skin canvas (1024 px) for a skin tone and paints the shorts colour into it. Skin and shorts hover previews need it. |

Plan A (preferred): gameplay moves these into `src/characters/rig-kit.js` (and exports `skinTexture`) and `fight.js` imports them, so one copy exists. This needs an issue to gameplay (Q3).
Plan B (the default until gameplay answers): copy about 150 lines (not 110: `bulkUp` 30, `fitClip` 24, the glove builders 48, the hip-scale solve 14, the loader and URL modifier 12, `skinTexture` 35) into `src/arena/gym/rig-kit.js` with a header saying where each piece came from and that it must be replaced by the imports in Plan A. The copy must stay in step with a file that gameplay is changing now, so two tests guard it: a Node test builds a fighter with the fight's code and with the copy and compares the hip scale of every clip, and a source test extracts the copied functions from `fight.js` and `base-character.js` by name and compares them with the copies after whitespace normalisation, so a drift in `skinTexture` (whose pixels the Node harness does not draw) fails the build too.
The hip-scale solve plays the fight's own idle (`stance/Fighting_Idle`, the `idle` entry of `CLIPS`) to put the soles on the floor, so the gym loads that clip as well as the seven in the table below and solves with it. Solving with `Bouncing_Fight_Idle` instead would put the gym fighter's feet at a different height from the fight's.

What a change of look costs, which decides what can be previewed:

| Change | Work | Hover preview |
|---|---|---|
| Gloves colour | Material swap (`gloveMaterials` is cached per colour) | yes |
| Skin tone or shorts colour | Repaint the skin canvas (`skinTexture` in `loadBody`: one pass over the texture) and rebuild the shorts cloth; a few tens of milliseconds, done in a separate task slice | yes |
| Fighter model, height, weight, body sliders | Reload and rebuild the body, rig fit and shorts: a few hundred milliseconds | no (applies on click) |

Hair: the fight builds hair from the default fighter of the corner (`fight-shell.js` `toConfig`; Female forces Long hair, no beard). Until `FighterChoice` carries hair (Q2), the gym wears the same default hair as the red corner: `{ hair: 'Buzzed', hairColor: '#2a2522', beard: false }`, Female `Long`. A Node test reads `DEFAULT_FIGHTERS[0]` through the strike harness environment and asserts the gym constants equal it, so the two cannot drift apart.

Idle plan (a pure function in `src/arena/gym/idle-plan.js`, deterministic so a test can step it):

| Step | Clip | Length | Repeats |
|---|---|---|---|
| 1 | `stance/Bouncing_Fight_Idle` | 2.97 s | 3 |
| 2 | `stance/Warming_Up` | 6.30 s | 1 |
| 3 | `stance/Bouncing_Fight_Idle` | 2.97 s | 2 |
| 4 | `punch/Punching_Bag` | 3.23 s | 2 |
| back to 1 | | | |

Clips crossfade over 0.25 s. The loop is about 27.6 s (the four rows add up to 8.91 + 6.30 + 5.94 + 6.46). Loading order: the bounce idle first, the rest after the fighter is on screen. With reduced motion the plan is the bounce idle alone, there are no automatic taunts, and the bag does not sway.

Taunt: a click on the fighter (a raycast against the bounding capsule, not the skinned triangles) or the Taunt button plays one of `stance/Taunt` (2.83 s), `stance/Standing_Taunt_Chest_Thump` (2.83 s), `stance/Standing_Taunt_Battlecry` (2.83 s), `stance/Standing_Fist_Pump` (3.50 s), in rotation, then returns to the idle plan. A second click during a taunt is ignored. The click listener is on `renderer.domElement`, which sits under `#ui`, so the gym's root element has `pointer-events: none` and only its bars, panels and controls take pointer events (the old `.cr-home` was a full-screen scrim and would have swallowed the click). The page's `pointerdown` handler in `main.js` also calls `flow.tap()` for a press on the canvas; that does something only during a walkout, so a taunt click in the gym is harmless. The four match the four `EmoteId` values in the contract, so the party emote uses the same clips.

Party fighters: a second `createGymFighter` for each party member, placed at x = plus or minus 0.9 m and turned 15 degrees toward the other, with the idle plan started 1.1 s later so they never move in sync. The look comes from `party.members[i].fighter`, which another player's page sent, so it is untrusted: before `setLook` the stage runs it through `checkFighter(choice, null, roster)` and the shape check (a `height` of `NaN` or a foreign `model` would otherwise scale or fail the body), and a look that fails shows the slot but no second fighter ("Mara (look not loaded)"). On lite the second fighter plays only the bounce idle.

Loader cache: parsed `AnimationClip`s are kept for the page's lifetime (they are small, a set of keyframe tracks); the model files are parsed again each time the gym is entered. The browser's HTTP cache normally means the bytes are not downloaded twice. Download size of the gym's files: 4.68 MB of clips (the seven clips above add up to 4,153,408 bytes, and `Fighting_Idle` for the hip-scale solve adds 528,432), 0.83 MB for the Male body, 0.16 to 0.26 MB for a hair file and 0.40 MB for the driver rig. The first picture needs only the body, hair, driver rig, `Fighting_Idle` and `Bouncing_Fight_Idle`, about 2.5 MB; the other six clips load afterwards.

### 6.4 Where the code lives

| File | Folder owner | Role |
|---|---|---|
| `src/shell/gym-shell.js` | arena (integration) | The one module `main.js` talks to (9.3): builds the gym panel and the stage, holds the service subscriptions, the look and migration, the party room join, the shown-values store and the rewards calls. |
| `src/shell/gym-stage.js` | arena (integration) | Owns the gym scene, camera, veil, tab and category poses, the fighters, the loop hooks (`active`, `update`, `scene`, `camera`, `wantsShadow`), `enter` and `leave`. |
| `src/arena/gym/gym-room.js` | arena | Builds and disposes the rooftop, the platforms, the props and the lights for a tier. |
| `src/arena/gym/gym-backdrop.js` | arena | The sky, the skylines, the moon, the beams, the dust, the fog and the scene colour; builds and disposes them for a tier (D80 to D84). |
| `src/arena/gym/gym-camera.js` | arena | Pure camera poses and tween. |
| `src/arena/gym/idle-plan.js` | arena | Pure clip plan. |
| `src/arena/gym/gym-fighter.js` | arena | The standalone fighter. |
| `src/arena/gym/rig-kit.js` | arena | Plan B copies, removed under Plan A. |

### 6.5 Performance budget per tier

The medium and high tiers hold 60 fps and the lite tier 30 fps, using the governor as it is: `gymFps` is the target, and the resolution scale steps down by 0.1 after 12 slow frames, down to the tier's `minScale` (0.7, 0.6, 0.4). If a machine still cannot keep up at the lowest scale for a full second, the governor already falls back to 30 (`halved`), so a slow medium machine degrades to the lite rate and not to a stutter.

The triangle figures below come from F6 (measured body and hair) plus estimates for what was not measured (shorts, gloves, props). They are targets for step 1 to check with `renderer.info`, not measurements of the finished gym.

| | high | medium | lite |
|---|---|---|---|
| Target frame rate | 60 | 60 | 30 |
| Resolution cap (`maxPixelRatio`) and `minScale` | 2 and 0.7 | 1.25 and 0.6 | 1 and 0.4 |
| Edge smoothing (tier) | on | on | off |
| Bloom (tier) | on (the platform's rim, the neon sign and the moon glow) | off | off |
| Real lights (fixed per tier) | 5: hemisphere, key spot, rim, fill, one low lamp | 4: hemisphere, key spot, rim, fill | 2: hemisphere, key spot |
| Shadows | A 1024 px map from the key spot, when the Shadows setting resolves to on | Blob shadow; a real map only if the player forces Shadows on | Blob shadow |
| Sky draw calls | 6: dome, moon, two skylines, beams, dust | 6 | 3: dome, moon, one skyline |
| Canvas textures of the sky | 4 (two skylines 1024x512 and 512x256, moon 256, dust 32) | 4 | 2 (skyline 512x256, moon 128) |
| Platform | 3 draw calls each, rim glows | 3, brighter rim | 3, 32 segments |
| Empty pedestal (V3, D95) | 2 draw calls (a plinth and a top, no glow), the lit platform's shaders; only on a tablet's size and up, while a party has a free slot and it fits | 2 | 2 |
| Ring ropes | merged | merged | merged |
| Heavy bag sway | yes | yes | no |
| Camera drift | yes (off with reduced motion) | yes | yes |
| Fighter, triangles | 15,000 to 18,000 (body 14,318 or 15,060 plus hair 830 to 2,906; shorts and gloves not measured) | same | same |
| Second fighter | full | full | bounce idle only |
| Draw call target, one fighter | at most 110 | at most 90 | at most 60 |
| Draw call target, two fighters | at most 140 | at most 115 | at most 80 |
| Triangle target, two fighters plus room | at most 90,000 | at most 90,000 | at most 70,000 |
| Canvas textures | at most 1024 px each | at most 1024 px | at most 512 px (the roof 256) |
| Frame rate on the Shop and Career tabs | 30 | 30 | 30 |

Step 1 checks these with `renderer.info.render.calls` and `.triangles` at each tier (the page already logs `[arena] ... drawCalls=... triangles=...` once, and the gym adds a `[gym]` line in the same format) and records them in the step report. On this machine the check can only confirm the counts, not the frame rate (1.4).

### 6.6 Shadow handling and `hasMovingParts`

The arena scene is not touched, so `hasMovingParts()` stays false while the gym is up and the arena shadow map is not redrawn (it is not drawn at all). The gym has its own shadow rule:

- `renderer.shadowMap.autoUpdate` stays false. The stage sets `renderer.shadowMap.needsUpdate = true` every drawn frame only when a real shadow is on (`renderer.shadowMap.enabled` and the key light's `castShadow`), because the fighter animates. `gymStage.wantsShadow` reports this to the loop.
- With real shadows off (the usual case on medium and lite) there is no shadow pass at all; the blob under each fighter does the job and costs one textured quad.
- The Shadows setting (`preferences.shadows`: auto, on, off) is applied by `applyPreferences` by flipping `renderer.shadowMap.enabled` and setting `material.needsUpdate` on every material of the arena scene (`scene.traverse`). The gear sits in the gym's top bar, so the player can change Shadows while the gym is on screen. The gym's materials are in another scene and would keep programs compiled for the old flag, so `applyPreferences` also calls `gymShell.preferencesChanged(prefs, before)` (one line in `main.js`), which flips the key light's `castShadow`, sets `needsUpdate` on every gym material and compiles again before the next draw. A hook that only reads the flag when the gym is built is not enough.

### 6.7 Disposal on leave

`gymStage.leave()` runs when the landing changes to `setup`, `online` or `lobby`, when a fight starts, and when the tour opens. In order:

1. Stop updating; set `active` false; the loop draws the arena scene from the next frame.
2. One frame later (`setTimeout(0)`, so nothing is freed in the middle of a draw): `fighter.dispose()` for each fighter (geometry, the skin material's `map`, `normalMap` and `roughnessMap` canvas textures, materials, glove and shorts meshes, `mixer.uncacheRoot`), `room.dispose()` (geometry, materials, canvas textures, and the platforms and blobs made later), `backdrop.dispose()` (the sky, the skylines, the moon, the beams and the dust), remove the lights and the veil, remove the pointer listener on `renderer.domElement` used for the taunt click and the `resize` listener. The gym disposes only what it made. The scene's `environment` is the arena's shared PMREM texture and is never disposed, and the kit's cached textures (`texture(name)` in `base-character.js`: the hair and eye maps) are shared with the fight, so they are left alone; the `gymMemory()` baseline counts them.
3. Keep the parsed clips (D16).

Check: after entering and leaving the gym ten times, `renderer.info.memory.geometries` and `.textures` equal the values after the first leave. Step 1 adds `window.cageRivalsShell.gymMemory()` for the test, read only, like the other hooks at the bottom of `main.js`.

### 6.8 When WebGL is not available

Today `main.js` line 98 creates the renderer with no guard, so without WebGL the module throws and the page stays blank (F2). The change (about 6 lines in `main.js`; the message panel itself is built by a small function in `gym-shell.js`):

- Wrap the renderer creation in try/catch. On failure set `document.documentElement.dataset.gl = 'none'`, turn the static `#boot` skeleton into a message panel, and stop the module. A module cannot `return` at top level, so the stop is a `throw` after the message is shown; that one console error is expected on this path and is the only one allowed in it (the clean-console rule is for pages where WebGL works). The message says: "Your browser could not start 3D graphics. Turn on hardware acceleration in your browser settings, or try another browser, then reload." and has a Reload button. FIGHT, Customize, Shop, Career and Social are not offered: every one of them needs the renderer or a fight, so a half-working shell would be worse than a clear message.
- While the page runs, `webglcontextlost` is handled by the stage (5.1 step 8).
- A failure only in the gym (a fighter that does not load) never blocks FIGHT (5.1 step 7).

## 7. UX rules and the mechanism behind each

| Rule | Mechanism | Checked by |
|---|---|---|
| Two clicks or fewer from anywhere to a match | FIGHT is on every tab (bottom left). In Practice mode it starts the fight. Section 5 has the counts. | `ui-gym.test.mjs`: with the gym in each tab state, a click on FIGHT fires `onFight` once. A Playwright run per step counts the clicks from `?screen=gym&tab=...` to `screen === 'walkout'`. |
| Visual response in under 100 ms | 7.1 | Node tests for synchronous state; real hardware check (1.4) |
| No layout shift | 7.2 | A layout-shift observer in the screenshot run |
| Paint the UI first, fade the 3D in | 5.1: a static skeleton in `index.html`, the gym DOM next, the 3D behind a veil | Screenshot of the skeleton state; the veil element exists until the first fighter frame |
| Skeletons for async data | 7.3 | `ui-gym.test.mjs` loading states |
| Absent beats "Coming later" | 7.4 | `ui-gym.test.mjs` asserts no element contains the text "Coming later" |
| Locked says why | 7.5 | Item card and disabled-control tests |
| Plain-word errors with the next action | 7.6 | `services.test.mjs`: every new code has a message |
| Accessibility | 7.7 | Per step: keyboard walkthrough, contrast table, reduced-motion pass |
| Performance: 60 on medium, 30 on lite, dispose on leave, three tiers | 6.5 to 6.7 | `gymMemory()` after 10 enter and leave loops; screenshots at `?quality=high|medium|lite` |
| Safety | 7.8 | Source scan test, friend-name tests |

### 7.1 Under 100 ms

- Every click handler changes visible state first (the busy attribute, the pressed marker, the optimistic Equipped state) in the same task, before any `await`. Nothing a click does waits for the network, the fake service or the 3D view.
- The 3D view never blocks the page. Loading and parsing run in `async` functions; skin repaint and shorts rebuild are split into task slices; compile uses `renderer.compileAsync`. The render loop does no allocation per frame in the gym (reused vectors and quaternions, like `walkout-camera.js`).
- The governor keeps the frame rate on target, so a slow GPU lowers the resolution, not the response of the buttons.
- On this machine (software rendering, about one frame a second) a click-to-paint time cannot be measured meaningfully. What is tested in Node is that the handler leaves the element in its busy state before the returned promise resolves. A real-hardware pass is on the final report's to-do list.

### 7.2 No layout shift

- The skeleton and the real gym use one CSS grid, so replacing one with the other moves nothing.
- Figures that change (wallet, record, count badges, presence words) sit in boxes with a fixed width in `ch` and tabular figures; the Social badge reserves its space when it is zero (hidden with `visibility`, not `display`).
- Cards and swatches have fixed aspect boxes. Images are not used; swatches are coloured boxes.
- The friends drawer and the dialogs overlay the canvas; they never push the top bar or the rail.
- The count-up changes digits inside a fixed-width box, and the "+100" chip lives in space reserved next to the wallet.
- The left rail is a fixed bottom-anchored stack with a reserved row (D23), so FIGHT does not move between tabs or modes, and neither does the mode selector when Match options or the Room chip comes and goes. The friends handle, the party chips and the caption under the fighter are overlays at fixed positions.
- Text size changes (7.7) happen from the settings dialog, never while the player is looking at the gym.
- The frame counter (`#hint.is-counter`, `base.css`) sits top right at 124 px with z-index 30, which is the friends panel and the wallet area. `gym.css` moves it to the bottom centre while the gym shows, the way `base.css` already hides it behind the lobby.

### 7.3 Skeletons

Anything that arrives after the first paint has a skeleton of the same size as the final content: wallet figure, friend rows (three rows), request inbox, item cards, Career rows. The skeleton is a flat tinted block; the shimmer is a gradient that moves and is switched off by reduced motion (base.css already zeroes animations under both the system setting and the `data-reduce-motion` switch). Local data is synchronous today, so skeletons show only on the first paint and with a real backend. They are never replaced by a false zero.

### 7.4 Absent beats "Coming later"

| Where | Removed or absent |
|---|---|
| `home.js` `TILES` (lines 36 to 45) | Customize, Gym, Career, Profile, Rewards tiles with "Coming later". |
| `main.js` lines 836 to 853 | The Coming later dialog and `home.onUnavailable`. |
| `online.js` `LATER` (lines 33 to 36) and the `is-later` boxes it draws | Quick match and Ranked. Quick Match is in the gym's mode selector (V4) because the fake has `capabilities.quickMatch` and `service.matchmaking`. Ranked is not shown anywhere until a rank exists. |
| `settings.js` `SOUND_NOTE` (line 19) and the note it adds (line 217) | Removed in step 8, when the sound settings exist. |
| Shop tab | Absent without wallet and inventory capabilities. |
| Social tab, friends panel, party slots | Absent without `capabilities.social` and `capabilities.party`. |
| Hair category | Absent until the roster offers hair. |
| Career rank | No row until a rank exists. |
| Priced items | Not listed before the wallet exists. |

### 7.5 Locked says why

| Thing | Reason shown (always as text) |
|---|---|
| Locked item | "Costs 300 Cage Cash." and, if short, "You need 120 more." |
| Buy button, balance too low | "Not enough Cage Cash. You need 120 more." |
| Invite, not possible | "Offline", "In a match", "Party is full." |
| Report Send, no reason picked | "Choose a reason." |
| Taunt, fighter not loaded | "Your fighter is still loading." |
| Private Room as guest in a party | "Only the host can do that." |
| FIGHT while loading | The label itself changes to "Loading..." |

### 7.6 Errors

The screen shows `result.error.message` as it is. The contract's rule is that `message` is plain words a player can read; the new codes in section 8 each include the next action in the message itself ("That friend is offline. Invite them when they are online."). A service may give a more specific message; the screen falls back to `ERRORS[code]`, as `fail()` already does. Errors are rendered with the pattern in 4.1 (`role="alert"`, left border, leading word) and never as only a colour. When a call throws instead of returning a Result (a bug), the wrapper in `main.js` that exists for the lobby (`lobbyCommand`) is the model: log it, show "Something went wrong. Try again."

### 7.7 Accessibility

#### Contrast, with the real tokens from `src/ui/base.css`

Computed with the WCAG relative luminance formula. Text needs 4.5:1, large text and interface parts 3:1.

| Text token | on `--cr-bg` #07080b | on `--cr-surface` #111318 | on `--cr-surface-2` #181b22 | Use |
|---|---|---|---|---|
| `--cr-text` #eceef3 | 17.25 | 16.01 | 14.84 | all body text |
| `--cr-dim` #a3a9b8 | 8.51 | 7.90 | 7.32 | hints, secondary text |
| `--cr-gold` #e8b23a | 10.36 | 9.61 | 8.91 | focus ring, active marker, primary fill |
| `--cr-good` #4fb47a | 7.76 | 7.20 | 6.68 | the Online dot and word |
| `--cr-danger` #e0554f | 5.32 | 4.94 | 4.58 | error text |
| `--cr-red` #d63a44 | 4.34 | 4.02 | 3.73 | not for text |
| `--cr-blue` #3b6fe0 | 4.33 | 4.01 | 3.72 | not for text |

Pairs the table does not cover, measured the same way:

| Pair | Ratio | What follows |
|---|---|---|
| `#111` on `--cr-gold` | 9.77 | Primary buttons, and the count badges (gold fill, `#111` number). |
| `--cr-text` on `--cr-red` | 3.98 | Fails 4.5:1: no badge, chip or button has a red fill with text on it. |
| `--cr-line-strong` (the button border) on `--cr-surface-2` | 2.62 | Below 3:1, so no state rests on a border alone: Equipped, selected and active are words, a check mark or a gold marker. |
| `--cr-text` at 0.45 opacity (disabled) on `--cr-surface-2` | 4.01 | Disabled controls are exempt, and the reason beside one is full-contrast text. A loading button is not dimmed (`aria-busy` is not `aria-disabled`). |
| `--cr-gold` focus ring on a mid-tone warm backdrop (200, 160, 100) | 1.25 | A ring drawn straight on the gym would be invisible; see rule 7. |

Rules that follow:

1. `--cr-red` and `--cr-blue` are never used as text (they fail 4.5:1). They are corner accents only, always with the word Red or Blue beside them, and they pass 3:1 as interface parts on the bg and surface.
2. The primary button is `#111` on `--cr-gold`: 9.77:1.
3. Panels that sit over the 3D view use a solid `--cr-surface`, or a scrim of at least 0.88 (`rgba(var(--cr-shade-rgb), 0.88)`). Worst case for a scrim over a pure white backdrop: at 0.72 `--cr-dim` is 3.66:1 and fails; at 0.88 it is 6.60:1, `--cr-text` 13.38:1, `--cr-gold` 8.03:1, `--cr-good` 6.02:1. The existing 0.72 `--cr-scrim` is therefore not used behind any text in the gym. The top bar is a 0.88 scrim of `--cr-surface` since Lobby v2 (D63): over pure white `--cr-text` is 11.49:1, `--cr-dim` 5.67:1 and `--cr-gold` 6.90:1; it carries no error text.
4. Error text (`--cr-danger`) sits on `--cr-surface` or `--cr-surface-2` only (4.94 and 4.58). On a scrim over a bright backdrop it would be 4.13:1, which fails, so it never sits directly on the scene.
5. Disabled controls are exempt from contrast rules, but the reason beside them is normal text.
6. A contrast test (`tools/tests/gym-contrast.test.mjs`) parses the tokens from `base.css` and asserts these ratios, so a token change that breaks them fails the build.
7. Everything that sits over the 3D view has a backing: the rail (mode selector, reserved row, line and FIGHT), the party chips, the friends handle, the caption under the fighter ("Kai", "Previewing: Gold shorts"), and the status lines. The backing is the solid `--cr-surface` or the 0.88 scrim and extends at least 6 px beyond each control, so the 2 px gold ring and its 2 px offset lie on it and the text has the ratios above. The top bar is a 0.88 scrim of `--cr-surface` (D63; it was solid before Lobby v2).
8. Presence is a word plus a dot, and the dot differs in shape as well as colour:

| Word | Dot | Colour token (on `--cr-surface`) |
|---|---|---|
| Online | filled circle | `--cr-good` (7.20) |
| In lobby | filled square | `--cr-gold` (9.61) |
| In match | filled diamond | `--cr-gold` (9.61) |
| Away | ring | `--cr-dim` (7.90) |
| Offline | short dash | `--cr-dim` (7.90) |

In the wireframes `*` is a filled dot and `o` a ring.

#### Focus and navigation

- The focus ring is the existing 2 px gold outline (`.cr-btn:focus-visible`); new controls use the same rule. It is never removed.
- DOM order is reading order: top bar (tabs, wallet, profile chip, gear), then the tab's content (Gym: Taunt, party slots, friends panel), then the left rail last, top to bottom as it is drawn (mode selector, Match options or the room chip, FIGHT). FIGHT is focused at cold start, so Enter is enough; Shift+Tab walks back up.
- Roving focus (one Tab stop, arrows inside): the tab strip, the mode radio list, the category list, the item grid (Left, Right, Up, Down; Home and End), the friend list (Up and Down between rows, Left and Right between a row's actions).
- Menus and dialogs trap focus through the existing `overlay.js`; the profile menu and a friend's "..." menu use the same stack so Escape closes the newest.
- Keys the page owns do not clash: letters are not used as gym shortcuts, because `G`, `P` and the tour keys already exist in `screen-flow.js`; inside a text field the keydown stops at the field as the name dialog already does.
- Gamepad (step 8, new module `src/ui/gamepad-nav.js`): the standard mapping. D-pad or left stick moves focus to the nearest control in that direction (a pure function over element rectangles); A (button 0) clicks; B (1) sends Escape; Start (9) presses FIGHT; LB and RB (4 and 5) switch tabs; Y (3) taunts. The mapper is a pure function over gamepad snapshots, tested in Node. Real devices cannot be tried here (1.4).
- Focus moved by script after a mouse click does not match `:focus-visible`, so the ring would not show for a gamepad. The mapper sets `data-input="pad"` on `<html>` at the first gamepad press and `data-input="pointer"` at the next mouse move, and the stylesheet draws the gold ring on `:focus` under `[data-input="pad"]`.
- Start presses FIGHT only when no dialog or menu is open and focus is not in a text field, so it can never press FIGHT behind the buy confirm.
- A on a text field focuses it, so the system on-screen keyboard opens where the device has one; B leaves it. Where none exists the friend-name and room-code fields cannot be typed into with a pad: adding a friend by name needs a keyboard or touch, while accepting a request, inviting and joining need neither. The fight itself is not gamepad playable (F3, Q6).

#### Touch

Minimum target 44 px (`.cr-btn` already sets `min-height: 44px`), including the party chips, the tab strip, the segmented mode control and every "..." button, with at least 8 px between neighbouring targets. On touch the first tap on an item card previews it and shows its action (D24). Hover-only reveals do not exist (4.1). The friends panel is a drawer on narrow screens. FIGHT is at least 52 px tall at 844x390. Safe-area insets are used as in `home.css` (`env(safe-area-inset-*)`). The page never scrolls horizontally: `html` and `body` already have `overflow: hidden` (`base.css`); regions that need to scroll do it inside themselves.

#### Reduced motion

`base.css` already cuts all animation and transition durations when the system asks for reduced motion or the setting is on (`data-reduce-motion`). The gym adds, through the same switch: no camera drift, camera moves as cuts, the veil and dip-to-black are instant, the count-up is instant, no skeleton shimmer, the idle plan is the bounce idle only, no bag sway, no automatic taunts. A click on the fighter still taunts, because the player asked for it.

Script-driven motion (camera tweens, the count-up, the veil) cannot rely on CSS alone, so one small helper, `reducedMotion()` in `src/ui/kit.js` (added in step 1), answers from `document.documentElement.dataset.reduceMotion` when it is set (`'true'` or `'false'`, written by `applyMotionPreference` in `main.js`) and otherwise from `matchMedia('(prefers-reduced-motion: reduce)')`. The stage and the count-up ask it each time they start a motion, so a change in Settings applies at once.

#### Text size

A new preference `textSize` with the values `normal` (1), `large` (1.2) and `larger` (1.4):

| Where | Change |
|---|---|
| `src/ui/preferences.js` | Add `textSize: 'normal'` to `DEFAULT_PREFERENCES` (line 15) and `textSize: [['normal','Normal'],['large','Large'],['larger','Larger']]` to `PREFERENCE_CHOICES` (line 31). The version stays 1: `validatePreferences` already fills a missing key from the default, so existing saves load. An older build that reads a save containing `textSize` drops the key and logs a console note; that is harmless. |
| `src/ui/settings.js` | A `textSize` segment in `SEGMENTS` (next to `hudSize`, line 49) and a row in the interface section (line 210). |
| `src/main.js` | An `applyTextSize(prefs)` beside `applyHudSize` (line 267): sets `--cr-text-scale` on the root, called from `applyPreferences` (line 277) and at startup. About 6 lines. |
| `src/ui/base.css` | The `--cr-step--1`, `--cr-step-0`, `--cr-step-1` and `--cr-step-2` tokens become `calc(Npx * var(--cr-text-scale, 1))`. The `clamp()` tokens for display sizes are untouched. |
| Top bar and rail | The top bar's right cluster (wallet, profile chip, Settings, status) never shrinks or scrolls; the tab strip takes the rest and scrolls inside itself (2.4). The reserved row and the line above FIGHT use `min-height` for two lines, and at 844 wide the segmented mode control becomes a radio list when its labels would not fit. |
| Layout | Components use `min-height`, never a fixed height, so text can grow; regions scroll inside themselves. Step 8 takes screenshots at 1.4 at 1366x768 and 844x390 to check that nothing overlaps. |

### 7.8 Safety

- Friend names are user content. They are set with `textContent` only. `kit.js` `el()` does this by construction, and the source scan test (`tools/tests/gym-safety.test.mjs`) fails if any file named `gym*.js` or `name-dialog.js` under `src/ui` contains `innerHTML`, `insertAdjacentHTML` or `outerHTML`. (Today no file under `src` outside the vendored three.js uses them.)
- A party member's look (`party.members[i].fighter`) comes from another player's page and is validated with `checkFighter` and the shape check before the gym builds a body from it (6.3).
- Names are checked by the service with `checkDisplayName` (3 to 16 characters, letters, numbers, spaces, `-` and `_`; `contract.js`), so a name cannot carry markup, line breaks, combining marks or direction-control characters (those are not letters or digits). `\p{L}` does still allow letters from any script, including right-to-left ones, which can reorder the text next to a name, and look-alike letters from another script (a Cyrillic "o" in "Rook"). A name is therefore always drawn as its own isolated run (`unicode-bidi: isolate` with `dir="auto"`), never joined into a sentence with other text on one line, and look-alike names are handled by Block and by the "Offensive name" report reason; a confusables check is Q18. The screen also checks before sending. CSS uses `overflow-wrap: anywhere` and an ellipsis so a long unbroken name cannot widen a row, and the full name is in the `aria-label`.
- The only messages one player can send another are the four emote presets. The only text fields in the gym are the friend-name field and the room code field. There is no chat, no free-text report note, no free-text status.
- Every friend entry, request row and party member has Block, and every friend entry and party member has Report. A blocked person cannot send requests or invites, does not appear in the friends list, and cannot detect the block (`USER_UNAVAILABLE` is one message for every cause).
- Report reasons are a fixed list (section 8). In local mode a report is stored on this device and the dialog says so, so no one is told a moderator received it.

## 8. Contract additions

The additions are already in `src/services/contract.js` (this phase's only code change). `git diff` shows added lines only: 21 error codes at the end of `ERRORS` and one typedef block at the end of the file, headed "Gym Hub additions (issue 11)". Nothing existing was edited, and no runtime code was added except those error codes (data). The block is last in the file so a merge with the netplay work in issue 21 is two additions to keep.

### 8.1 Shape

```text
GymGameService = GameService & {
  capabilities : GameCapabilities
  social?      : SocialApi      friends, requests in and out, presence, block, report
  party?       : PartyApi       two slots, invite, join, leave, kick, ready, emote
  wallet?      : WalletApi      Cage Cash balance, earn (idempotent), history
  inventory?   : InventoryApi   owned, equipped, catalog, equip, purchase (idempotent)
  matchmaking? : MatchmakingApi find, cancel, current, subscribe (Quick Match, 8.9)
}
```

Rules that hold for every call, taken from the existing contract:

1. Every call returns a `Result` (`{ ok: true, value }` or `{ ok: false, error: { code, message } }`) and never rejects.
2. `current()` is synchronous and `subscribe(cb)` calls `cb` once at once with the current state, then on each change, and returns the unsubscribe function. This is how `rooms.subscribe` already works, and it is what lets the screens paint from a snapshot with no wait.
3. State objects carry a `revision` that only goes up. A snapshot with a lower revision than one already shown is stale and is ignored. Revisions are comparable only within one subscription: the first snapshot after `subscribe` (including a resubscribe after a reconnect or a server restart) always replaces what is shown, so a service whose counter restarts cannot freeze a screen.
4. A screen never edits a state it was given; it calls an operation and renders the next snapshot.
5. `earn` and `purchase` are idempotent on `requestId`: the same id sent again returns the first answer with `repeated: true` and changes nothing. A retry can therefore never grant or charge twice.
6. Amounts and prices never come from the screen. `earn` takes a reason and the service looks up the amount; `purchase` takes an item id and the service looks up the price. The screen shows what the service answered (`entry.amount`, `balanceAfter`), never the table it expects, so a relay may grant less. A relay with an authoritative room result grants from that result and treats `earn` as a refresh of it; an unverifiable claim (a practice fight against the CPU, `mode: 'offline'`) it may cap or answer with 0 without an error. The local fake pays every mode (D10, Q7).
7. Every call a relay-backed service has to answer over a connection is async and can fail with `TIMEOUT`. `inventory.catalog()` is therefore a `Promise<Result>` like the rest; only `current()` is synchronous, answered from the last snapshot.

### 8.2 Social

| Call | value on success | Errors |
|---|---|---|
| `current()` | `SocialState`: `friends`, `incoming`, `outgoing`, `blocked`, `revision` | none |
| `subscribe(cb)` | unsubscribe function | none |
| `add(name)` | `{ request }`, or `{ friend }` if they had already asked you | `INVALID_NAME`, `USER_NOT_FOUND`, `SELF_TARGET`, `ALREADY_FRIENDS`, `REQUEST_PENDING`, `USER_UNAVAILABLE`, `FRIEND_LIMIT`, `RATE_LIMITED`, `TIMEOUT` |
| `accept(requestId)` | `{ friend }` | `REQUEST_NOT_FOUND`, `FRIEND_LIMIT` |
| `decline(requestId)` | none | `REQUEST_NOT_FOUND` |
| `cancel(requestId)` | none | `REQUEST_NOT_FOUND` |
| `remove(friendId)` | none | `FRIEND_NOT_FOUND` |
| `block(personId)` | none. Also removes the friendship, drops requests both ways, ends any shared party. | `TIMEOUT` |
| `unblock(personId)` | none | `TIMEOUT` |
| `report(personId, reason)` | none | `INVALID_REASON`, `RATE_LIMITED`, `TIMEOUT` |

Presence words, in this order: `online` shows "Online", `lobby` "In lobby", `match` "In match", `away` "Away", `offline` "Offline". Report reasons: `abusive-name`, `harassment`, `cheating`, `spam`, `other`, shown as "Offensive name", "Harassment", "Cheating", "Spam", "Something else".

`Friend.joinable` is `{ kind: 'party', code }` or `{ kind: 'room', code }` or `null`. The Join button exists only when it is not null. For kind `party` the `code` is the party id and Join calls `party.join(code)`; for kind `room` it is the room code and Join calls `rooms.join(code)`. A service fills `joinable` only when the friend allows it (an open party, or a room with a free seat), so presence never hands a private room's code to every friend.

### 8.3 Party

| Call | value | Errors |
|---|---|---|
| `current()` | `PartyState`: `party` (or null) and `incoming` invites | none |
| `subscribe(cb)` | unsubscribe | none |
| `invite(friendId)` | `{ invite }`; starts a party if there is none | `FRIEND_OFFLINE`, `PARTY_FULL`, `ALREADY_IN_PARTY`, `NOT_PARTY_HOST`, `FRIEND_NOT_FOUND`, `TIMEOUT` |
| `cancelInvite(inviteId)` | none | `INVITE_NOT_FOUND` |
| `accept(inviteId)` | `{ party }` | `INVITE_NOT_FOUND`, `INVITE_EXPIRED`, `PARTY_FULL`, `ALREADY_IN_PARTY` |
| `decline(inviteId)` | none | `INVITE_NOT_FOUND` |
| `join(partyId)` | `{ party }` | `PARTY_FULL`, `ALREADY_IN_PARTY`, `INVITE_NOT_FOUND` (the party no longer exists) |
| `leave()` | none. If the host leaves, the other member becomes host. | `NOT_IN_PARTY` |
| `kick(personId)` | none | `NOT_PARTY_HOST`, `NOT_IN_PARTY` |
| `setReady(ready)` | none | `NOT_IN_PARTY` |
| `setFighter(choice)` | none | `NOT_IN_PARTY`, `INVALID_FIGHTER` |
| `emote(emoteId)` | none | `NOT_IN_PARTY`, `RATE_LIMITED` |

A party has two slots (`PARTY_SIZE` 2): the host in slot 0 and one friend in slot 1. An invite lasts `PARTY_INVITE_TTL_SECONDS` (60). `Party.roomCode` is set when the host makes a private room; the other member's page joins it with the existing `rooms.join` (by itself on a landing, with a Join button otherwise, D25), and the party Ready flag becomes the room Ready flag. That keeps `rooms` as the one place a match is arranged and the party only the way to get two people into the same room.

### 8.4 Wallet and inventory

| Call | value | Errors |
|---|---|---|
| `wallet.current()` and `subscribe` | `WalletState`: `balance` (whole, never negative), `currency: 'Cage Cash'`, `revision` | none |
| `wallet.earn(RewardRequest)` | `{ balance, entry, repeated }` | `STORAGE_UNAVAILABLE`, `TIMEOUT` |
| `wallet.history(limit?)` | `WalletEntry[]`, newest first (the fake keeps 100) | `TIMEOUT` |
| `inventory.current()` and `subscribe` | `InventoryState`: `owned` item ids (free items included), `equipped` item id per slot | none |
| `inventory.catalog()` | `CatalogItem[]` (the fake answers from `src/services/catalog.js` on the next microtask; a relay may take time) | `TIMEOUT` |
| `inventory.equip(slot, itemId)` | none | `ITEM_NOT_FOUND`, `ITEM_NOT_OWNED`, `WRONG_STATE` (the item is for another slot), `STORAGE_UNAVAILABLE` |
| `inventory.purchase({ requestId, itemId })` | `{ item, balanceAfter, repeated }` | `INSUFFICIENT_FUNDS`, `ALREADY_OWNED`, `ITEM_NOT_FOUND`, `STORAGE_UNAVAILABLE`, `TIMEOUT` |

A purchase takes the price from the wallet and adds the item to `owned` as one step; there is no state in which the cash is gone and the item is not owned, or the other way round. The fake does this with a single storage write of both. Equipping an item you own does not cost anything.

Rewards (D10): `fight-win` 100, `fight-draw` 60, `fight-loss` 40 Cage Cash, in every mode. These numbers live in `src/services/catalog.js` as `REWARDS`, next to the prices, so the fake and the Shop agree; a real backend owns its own.

### 8.5 The catalog shape (`src/services/catalog.js`, step 3 for the data, step 5 for prices in use)

```text
CatalogItem { id, slot: 'skin'|'hair'|'shorts'|'gloves', label, price, value }
```

- `id` is `<slot>-<name>` in kebab-case: `shorts-gold`, `gloves-purple`, `skin-tan`.
- `value` is exactly what the roster takes: a colour from `roster.colors` for shorts and gloves, from `roster.skins` for skin. A Node test builds the roster through the strike harness environment and asserts every item value is on it, so `checkFighter` accepts every equipped item.
- Free items (price 0) are owned from the start. They are the roster's own choices: the five skin tones, and Red, Blue, Black and White for shorts and gloves. Gold, Green and Purple (shorts, gloves) are priced, at 300 Cage Cash for shorts, 250 for gloves in this first version. These are placeholder numbers for a product decision (Q10).
- The catalog is fixed: no rotation, no timers, no real money, no random drops.
- Exports: `CATALOG` (frozen list), `REWARDS`, `itemById(id)`, `itemsBySlot(slot)`, `isFree(item)`, `defaultEquipped(roster)` (the free item matching each roster default). All pure.

### 8.6 Capabilities: what the UI shows for what

| Flag | The UI shows | The fake sets |
|---|---|---|
| `practiceGuest` (existing) | "Add practice guest" in the lobby (as today) | true |
| `quickMatch` | The Quick Match row in the mode selector (with `service.matchmaking`) | true since V4 |
| `social` | `'none'` or missing: no Social tab, no friends panel, no party slots. `'local'`: they appear with the label "On this device". `'online'`: they appear with no label. | `'local'` |
| `party` | Party slots under the fighter, Invite and Join buttons | true |
| `wallet` | The wallet in the top bar and the Shop tab (with `inventory`); priced items in Customize | true |
| `inventory` | Cosmetic categories in Customize, equip, the Shop tab (with `wallet`) | true |

A namespace that is missing counts as the flag being false, so a screen checks `service.wallet` and the flag together through one helper (`gymFeatures(service)` in `src/ui/gym.js`) and never one without the other.

### 8.7 The local fake, in brief

The fake keeps working offline in one browser. Its design choices follow from F1 (the player id is per tab):

| Part | Storage | Notes |
|---|---|---|
| Wallet | `cage-rivals.wallet.v1` (local storage, per device) | `{ version: 1, balance, entries[100], seen[200] }`; `seen` holds the request ids. A wrong version or broken JSON is left as it is and the wallet runs in memory, as `records.js` does. |
| Inventory | `cage-rivals.inventory.v1` (per device) | `{ version: 1, owned[], equipped{}, seen[200] }`. An item id not in the catalog is dropped on load. |
| Social | `cage-rivals.social.<name>` (per display name) | Friends, requests and blocks belong to a name, not to the tab id, so they survive the id changing with each tab. Renaming carries the data over. |
| Presence | One `BroadcastChannel` shared by the tabs, heartbeat `HEARTBEAT_MS` (1000), offline after `STALE_AFTER_MS` (3500) with no word (both in `config.js` today) | A tab with the page hidden reports Away; one in a room lobby reports In lobby; one in an active match, In match. |
| Party | Same channel | Invites live 60 seconds in memory and are lost on reload, which the panel treats as "expired". |
| Quick Match | Same channel: `queue: { since, gameVersion }` in the heartbeat, and `qm-offer` requests | A searching tab is in the queue while it says so and for 3.5 seconds after it stops; the pairing and the room are D106, D107 and 8.9. A quick room shows its members as In match. |

There are no invented friends. With one tab open the friends list is empty, and its empty text says how to try it: open a second tab.

Two limits of the fake that a relay does not share, so the screens must not depend on them:

- In the fake, a `Person.id` for social and party purposes is the display name in lower case, not the tab's identity id (that id changes with every tab). Two tabs that set the same display name are therefore one person to the social service and share one friends list, and a rename makes the old name look like a friend who went offline on the other side. A relay needs its own account or handle ids, and `social.add(name)` needs names that are unique in it (or a discriminator or friend code); that is Q16.
- Ownership of a cosmetic is enforced by `inventory.equip`, not by `rooms.setFighter`: a `FighterChoice` carries only colours, and `checkFighter` accepts any colour on the roster. In the fake nothing stops a modified client from sending Gold shorts it does not own. A relay that wants ownership to hold online has `rooms.setFighter` check the sender's `inventory.equipped`; that is Q17.

The new keys are added to `KEYS` in `src/services/fake/store.js` with the existing `createStore` wrapper, so a blocked or full storage falls back to memory and `write` reports it, which is what produces `STORAGE_UNAVAILABLE`.

### 8.8 New error codes, with the words and the next action

The words are exactly the strings added to `ERRORS`. They name the next action themselves, so a screen that shows `error.message` is already doing what rule 7.6 asks. The third column says what the screen does in addition.

| Code | Message | What the screen does |
|---|---|---|
| `USER_NOT_FOUND` | No fighter has that name. Check the spelling and try again. | Keeps the name in the field, selected. |
| `SELF_TARGET` | That is your own name. Type the name of a friend instead. | Keeps focus in the field. |
| `ALREADY_FRIENDS` | You are already friends. Find them in your friends list. | Clears the field. |
| `REQUEST_PENDING` | A request is already waiting for that fighter. Give them time to answer. | Clears the field. |
| `REQUEST_NOT_FOUND` | That request is gone. Refresh the list. | Removes the row. |
| `FRIEND_NOT_FOUND` | That fighter is not on your friends list. Refresh the list. | Removes the row. |
| `FRIEND_LIMIT` | Your friends list is full. Remove a friend to add someone new. | Focuses the first Remove action. |
| `USER_UNAVAILABLE` | That fighter cannot be added right now. Try someone else. | Keeps focus in the field. One message for every cause, so blocks cannot be detected. |
| `FRIEND_OFFLINE` | That friend is offline. Invite them when they are online. | Updates the row's presence. |
| `INVALID_REASON` | Choose one of the listed reasons. | Focuses the reason list. |
| `RATE_LIMITED` | Too many requests. Wait a few seconds and try again. | Disables the control for 3 seconds with the reason shown. |
| `PARTY_FULL` | That party already has two fighters. Ask for a new invite or start your own party. | Updates the row. |
| `NOT_IN_PARTY` | You are not in a party. Invite a friend to start one. | Shows the empty slot. |
| `ALREADY_IN_PARTY` | Leave your current party first. | Focuses Leave. |
| `NOT_PARTY_HOST` | Only the party host can do that. | Shows under FIGHT; FIGHT stays. |
| `INVITE_NOT_FOUND` | That invite is gone. Ask your friend to invite you again. | Removes the invite row. |
| `INVITE_EXPIRED` | That invite has expired. Ask your friend to invite you again. | Removes the invite row. |
| `INSUFFICIENT_FUNDS` | Not enough Cage Cash. Win a fight to earn more. | Updates the balance; Buy stays disabled with the shortfall. |
| `ITEM_NOT_FOUND` | That item is not in the shop. Reload the page and try again. | Closes the dialog. |
| `ITEM_NOT_OWNED` | You do not own that item yet. Buy it in the shop first. | Reverts the equip; the card shows its price. |
| `ALREADY_OWNED` | You already own that item. Equip it in Customize. | Treated as success: the card refreshes to Owned. |

| `NO_OPPONENT` | Nobody else is looking for a match right now. Practice against the CPU, or try again in a moment. | Shown nowhere in the gym: the screen starts the CPU at 8 seconds, and a search that fails with this code starts it at once (D108). |

Codes already in `ERRORS` that the gym also uses, unchanged: `INVALID_NAME`, `INVALID_FIGHTER`, `ROOM_FULL`, `OPPONENT_LEFT`, `MATCH_UNAVAILABLE`, `INVALID_RULES`, `BAD_CODE`, `USER_UNAVAILABLE`, `ROOM_EXPIRED`, `VERSION_MISMATCH`, `WRONG_STATE`, `ALREADY_IN_ROOM`, `TIMEOUT` (it says "The room did not answer", which reads wrongly for a wallet call, so the wallet and social code passes its own message: "The service did not answer. Check your connection and try again."), `STORAGE_UNAVAILABLE`, `UNSUPPORTED`.

### 8.9 Quick Match

Issue 23 has the proposal (a comment by arena before the code); this section is what the fake does and what a relay has to keep. Everything is optional: a service without `matchmaking` has no Quick Match row (D5).

```text
MatchmakingApi = {
  current()           : MatchmakingState
  subscribe(cb)       : () => void                      as SocialApi.subscribe
  find(options?)      : Promise<Result>                 value: MatchmakingState; ALREADY_IN_ROOM, ALREADY_IN_PARTY, INVALID_RULES
  cancel()            : Promise<Result>                 safe to repeat; ends a search, a pairing that has not started, a failure
}
MatchmakingState = { revision, status: 'idle'|'searching'|'found'|'failed',
                     startedAt, fallbackAt, giveUpAt,   epoch ms or null
                     opponent: Person|null, searchers: number|null,
                     error: { code, message }|null, notice: string|null }
Room.mode        = 'private' | 'casual'                 absent means private
```

- `find` is idempotent while a search runs and answers with the same state. `fallbackAt` is `startedAt` plus `QUICK_MATCH_FALLBACK_SECONDS` (8) and `giveUpAt` plus `QUICK_MATCH_GIVE_UP_SECONDS` (120), both in `config.js`. The service never starts a fight against the CPU: the screen does at `fallbackAt` (D108).
- `found` carries the opponent; the room (mode `casual`) arrives through `rooms.subscribe` and starts by itself (D107). After the match starts the state is `idle` again. `failed` says why in `error` (`NO_OPPONENT`, `OPPONENT_LEFT`, `MATCH_UNAVAILABLE`) and stays until `cancel` or a new `find`.
- `notice` is a line for a search the player did not end ("Search ended: you joined a room.", "Search ended: you made a room.", "Search ended: you joined a party."). `searchers` counts the queue, this player included; a relay that cannot say gives null.
- The fake pairs by the rules of D106. A relay should pick the pair and the room code itself, key its queue by `GAME_VERSION`, and may implement `subscribe` as a local view over a poll.
- A casual room is `Room.mode: 'casual'`: no lobby, never `joinable`, never a party's room, "In match" for its members, records and wallet entries with mode `casual` (both already accept it), and a rematch is the room's own vote (`requestRematch`).
- Honesty limit: until issue 21 carries real fights, each tab of a paired room fights a CPU on its own screen and only the host's result counts. The Searching and Match found panels and the result note say so.

## 9. Build order

Each step is playable, committed in small commits, tested, screenshotted at the three sizes and left with a clean console. The steps follow the brief's order. Because a screen may not show a part that does not exist (7.4), a few things move earlier than the brief lists them: the catalog and free inventory arrive with Customize (step 3), and priced items arrive with the Shop (step 5).

### 9.1 What every step must pass

1. `node --test tools/tests/*.test.mjs` is green (399 tests today; each step adds its own). Run in the background, about 270 seconds on this machine.
2. Screenshots at 1920x1080, 1366x768 and 844x390 with `tools/preview/shoot.cjs`, of the step's preview scene and of the real page. In the real page the console must have no errors or warnings (the script prints `problems`).
3. The real page at `?quality=high`, `?quality=medium` and `?quality=lite`.
4. No horizontal scroll at 844x390 and at 390x844 (`document.documentElement.scrollWidth <= clientWidth`).
5. A layout-shift check (a `layout-shift` observer reading zero for the gym's first paint and tab changes): `node tools/preview/shift-loop.cjs <port> <w> <h> <quality> 2` runs the real page through a loop of tabs and also samples the layout position of the party's invite tag, which must stay one position (D102).
6. `git status` shows no stray files; files are in their matching folders in kebab-case; no new dependency; `docs/CREDITS.md` checked.
7. The lines `src/main.js` gains in the step stay within the step's rows of 9.3 (57 in all, under the brief's 60), counted with `git diff --numstat`.
8. The report names every deviation from this spec.

Verification on this machine runs a static server (`python3 -m http.server 9211 --bind 127.0.0.1` from the repo root) and Playwright in the background; both are stopped at the end. Software rendering makes each frame take about a second, so scripted checks wait for `document.documentElement.dataset.ready` and for hooks on `window.cageRivalsShell`, and no check depends on a frame rate.

### 9.2 The steps

| Step | Files created | Files changed | Tests | Preview scene and links | Acceptance check |
|---|---|---|---|---|---|
| **1. Gym stage and FIGHT** | `src/ui/gym.js`, `gym.css`, `name-dialog.js`; `src/shell/gym-shell.js`, `gym-stage.js`; `src/arena/gym/gym-room.js`, `gym-camera.js`, `idle-plan.js`, `gym-fighter.js`, `rig-kit.js`; `tools/preview/scenes/gym.js` | `index.html` (skeleton, `gym.css` link); `src/main.js` (construct `gymShell` instead of home, renderer guard, loop hook, preferences hook, deep link; budget 9.3); `src/shell/online-match.js` (the two `'home'` names become `'gym'`, 3.8); `src/arena/post-fx.js` (`setScene`); `src/quality.js` (`gymFps`); `src/ui/kit.js` (`reducedMotion`, with a case in `kit.test.mjs`); `src/ui/online.js` (remove `LATER`). Removed: `home.js`, `home.css`, `ui-home.test.mjs`, `snapshots/ui-home.txt`, `scenes/home.js`. A temporary "More" button holds Controls, Arena tour and Edit name; the mode selector has Practice and Private Room. | `ui-gym.test.mjs` with `snapshots/ui-gym.txt` (default, busy, error with retry, no name, room chip, status kinds, focus on FIGHT, Escape does nothing); `gym-camera.test.mjs` (poses, and from step 3 the fit rule of 6.2); `idle-plan.test.mjs`; `gym-hair-parity.test.mjs` (gym hair equals `DEFAULT_FIGHTERS[0]`); `gym-rig-parity.test.mjs` (Plan B copy against `fight.js`, 6.3); a test that no text says "Coming later" | Preview: `/tools/preview/?scene=gym` with `&show=default\|busy\|error\|loading\|nowebgl`. Real: `/` and `/?screen=gym`. | Cold start lands in the gym. FIGHT, fight, result, Escape, gym works with the keyboard only. The fighter shows, idles and taunts on click (or the Taunt button). `gymMemory()` returns to the first-leave counts after 10 enter and leave loops. Draw calls and triangles logged per tier against 6.5. No WebGL shows the message. |
| **2. Top bar and tabs** | `src/ui/gym-topbar.js`, `focus-nav.js`; `src/shell/landing.js` | `src/main.js` (landing state and Escape routing move out: net negative); `src/ui/preferences.js`, `settings.js`, `base.css` (text size, version in Settings); `gym.js` (More menu replaced by the profile chip menu) | `landing.test.mjs` (names, alias, deep links, the Escape table in 3.4); `focus-nav.test.mjs`; `ui-gym-topbar.test.mjs`; `preferences.test.mjs` additions for `textSize`; `gym-contrast.test.mjs` | Preview: `&show=topbar\|profile-menu\|status-kinds\|text-large`. Real: `/?screen=gym` | Edit name, Controls and Arena tour are two clicks. Settings is one. The tab strip is not drawn while there is one tab. Text size 1.4 shows no overlap at 1366x768 and 844x390. Contrast test green. |
| **3. Customize** | `src/services/catalog.js`; `src/services/fake/inventory.js`; `src/ui/gym-customize.js`, `gym-customize.css`, `customize-model.js`, `look.js` | `src/ui/fighter-store.js` (slots and `migrateFighters`, 5.4); `index.html` (`gym-customize.css` link); `menu.js` (red corner points to Customize); `lobby.js` (`online` to `main`, two lines); `src/main.js` (`ensureFighter`, `savedFighters`, offline choices from the look; budget); `fake-service.js` (inventory namespace and capability); `gym-fighter.js` (`setLook`, `preview`); `gym-stage.js` (category poses) | `fighter-store.test.mjs` (the M9 cases); `shape.test.mjs` (its `online` cases and the "nothing left, nothing stored" case are rewritten for `main`, M4 and M10); `look.test.mjs`; `catalog.test.mjs` (ids unique, values on the roster, free set present); `inventory.test.mjs`; `customize-model.test.mjs`; `ui-customize.test.mjs` | Preview: `&show=customize\|customize-skin\|customize-gloves\|customize-error`. Real: `/?screen=gym&tab=customize` | An equip survives a reload. The fight shows the same look (skin, shorts, gloves, shape). A hover preview does not survive a reload. A saved `online` or `red` shape appears as `main` after the first boot. Customize to FIGHT is one click. |
| **4. Social and party** | `src/services/fake/social.js`, `party.js`, `presence.js`; `src/ui/gym-social.js`, `gym-social.css` | `fake-service.js`, `fake/store.js` (keys), `config.js` (`FRIENDS_MAX`, `PARTY_SIZE`, `PARTY_INVITE_TTL_SECONDS`); `gym.js` (panel, party slots); `index.html` (`gym-social.css` link); `gym-stage.js` (party fighters); `src/main.js` (wiring, party room join; budget) | `social.test.mjs`; `party.test.mjs`; `presence.test.mjs`; `ui-social.test.mjs`; `gym-safety.test.mjs` (source scan, name cases) | Preview: `&show=friends\|friends-open\|requests\|friends-empty\|friends-error\|party-invited\|party-full\|report`. Real: `/?screen=gym&friends=open`, `&tab=social` | With two tabs in one browser context: add by name, accept, invite, join, the partner fighter is added to the gym scene (read through a hook, since frames are slow here), block hides them, report shows the local-mode line. Escape closes the drawer first. |
| **5. Wallet, inventory, Shop** | `src/services/fake/wallet.js`; `src/ui/gym-shop.js`, `gym-shop.css`, `buy-dialog.js` | `catalog.js` (`REWARDS`, prices in use); `fake-service.js` (wallet, `purchase`); `gym-topbar.js` (wallet); `gym-customize.js` (Locked cards); `index.html` (`gym-shop.css` link); `src/main.js` (`decorateResult` and the online `recordResult` call `gymShell.fightEnded`, which calls `wallet.earn`; budget) | `wallet.test.mjs` (earn idempotent, history, wrong version in storage); purchase cases in `inventory.test.mjs` (balance after, double click, insufficient, already owned, storage refused); `ui-shop.test.mjs` | Preview: `&show=shop\|shop-confirm\|shop-poor\|shop-error\|shop-empty\|wallet-loading`. Real: `/?screen=gym&tab=shop` | A won fight raises the wallet by 100 (no count-up yet), and a repeated result grants once. Buying takes three clicks and charges once even on a double click. "Balance after" matches the wallet afterwards. Customize lists priced items as Locked with the reason. |
| **6. Career** | `src/ui/gym-career.js`, `gym-career.css`, `career-model.js` | `index.html` (`gym-career.css` link) | `career-model.test.mjs` (merge of records, private history and wallet entries; newest first; capped at 50; unreadable record); `ui-career.test.mjs` | Preview: `&show=career\|career-empty\|career-unreadable`. Real: `/?screen=gym&tab=career` | Record per mode matches `records.get`. An empty career says how to start. No rank row. The per-tab note shows until Q1 is decided. |
| **7. Post-fight rewards** | `src/ui/rewards.js` | `src/ui/result.js` (label); `gym.js` (shown values, count-up) | `rewards.test.mjs` (delta, grouping several fights, reduced motion, nothing new, earn failed) | Preview: `&show=rewards-win\|rewards-loss\|rewards-failed\|rewards-several`. Real: a fight with `?roundSeconds=5&breakSeconds=1` then Back to Gym | A won fight shows the count-up on the wallet and the record, and a reload does not replay it. Keyboard only from FIGHT to the count-up. |
| **8. Audio and polish** | `src/ui/sound-pack.js`, `gamepad-nav.js` | `settings.js` (Sound switch replaces the note); `preferences.js` (`soundMuted`); `docs/CREDITS.md` (one line); the gym's UI modules for sound hooks | `sound-pack.test.mjs` (pack interface, mute respected); `gamepad-nav.test.mjs` (pure mapper) | Preview: `&show=sound-settings`. Real: all tabs | Full keyboard pass on every tab. Reduced-motion pass. Text size 1.4 pass. Three tiers at three sizes. Ten enter and leave loops. The final report lists changes, deviations and open questions. |

### 9.3 Budget for `src/main.js`

`main.js` is 1,245 lines today. The brief allows about 60 new lines, and this spec reads that as lines added (what `git diff --numstat` counts as added), not net growth. To stay under it, `main.js` never holds gym logic: it constructs two modules and calls them. `src/shell/gym-shell.js` (arena-owned, created in step 1) owns the gym panel, the stage, the service subscriptions, the look and fighter-store migration, the party room join, the shown-values store and the rewards calls, and exposes a handful of methods (`panels`, `active`, `frame`, `preferencesChanged`, `fightEnded`, `lookChoice`). `src/shell/landing.js` owns landing state and the Escape rule. Lines added to `main.js`, by item:

| Item | Step | Lines added | Lines removed |
|---|---|---|---|
| Imports: `createGymShell`, `createLanding` | 1, 2 | 2 | 2 (`createHome`, `createNameDialog`) |
| Renderer guard (6.8): try/catch, message, stop | 1 | 6 | 0 |
| Construct `gymShell`: service, records, flow, menu, roster, renderer, postFx, tier, governor and the six callbacks (fight, tour, settings, controls, retry, room return) | 1 | 12 | 42 (home construction, `refreshMatchup`, the `home.on...` handlers, the Coming later dialog) |
| Loop: skip the arena steps while `gymShell.active`, call `gymShell.frame(dt, now)` | 1 | 6 | 0 |
| `applyPreferences` calls `gymShell.preferencesChanged(prefs, before)` (shadows, see 6.6) | 1 | 2 | 0 |
| Deep links: `tab` and `friends` parameters passed to `gymShell`; `gym` accepted as a screen name | 1 | 3 | 0 |
| `gymMemory()` read-only hook | 1 | 1 | 0 |
| Construct `landing` and route Escape to it | 2 | 8 | about 55 (`landing`, `landingError`, `returnTo`, `showLanding`, `landingPanels`, the landing branch of the key router) |
| Text size: `applyTextSize` beside `applyHudSize` | 2 | 7 | 0 |
| `ensureFighter` and `savedFighters` read the look and the `main` slot | 3 | 6 | 3 |
| `decorateResult` and the online `recordResult` call `gymShell.fightEnded(...)` | 5 | 4 | 0 |
| Total | | 57 | about 102 |

Rules that keep it true:

V4 adds 13 lines to `main.js` (against the step 1 base the total is now 82 added, 157 removed): the `sparring` callback and the CPU's name, `onFindAnother`, `recordResult` and `findAnother`, the Gym notice on exit, and two guards so a casual room has no chip and never opens the lobby. The sum is over the 60 of this table, as it has been since step 5, and net `main.js` is 75 lines shorter than the step 1 base.

1. Each step reports `git diff --numstat src/main.js`. The sum of added lines over all steps stays at or under 60; if a step would pass its row, the code goes into `gym-shell.js` instead.
2. Net, `main.js` ends about 45 lines shorter than today, and it is never longer than today by more than the step 1 figure (about 10 lines).
3. If a reviewer wants more headroom, the Controls dialog bindings (`controlsBindings`, `PROMPT_KEYS`, `promptLine`, about 55 lines) can move to `src/shell/controls-bindings.js` unchanged. That is not planned.

### 9.4 Open questions

These are the decisions the operator may want to overturn or that need the other contributor.

| # | Question | Recommendation | Needs |
|---|---|---|---|
| Q1 | Records are keyed by the per-tab player id (F1), so a record starts empty in each new browser session. Should offline records use a per-device profile id instead? | Yes: a stable `profileId` in local storage, used only as the key for offline records, with a one-time copy of the current tab's record into it. One line in `main.js` (`myRecord()` and the two `recordMatch` calls). It changes existing behaviour, so this spec does not do it. | Operator |
| Q2 | Hair customization needs `FighterChoice` to carry `hair`, `hairColor`, `beard` (optional, additive) and the roster to offer them, and `fight-shell.js` `toConfig` to pass them on. | Agree it in an issue with gameplay, then add the Hair category. Until then the category is absent. | Gameplay (fight contract) |
| Q3 | Gameplay to export the private rig helpers (`bulkUp`, `fitClip`, `buildGloves`, the asset loader, the hip-scale solve) from a new `src/characters/rig-kit.js`. | Yes. Otherwise Plan B duplicates about 110 lines with a parity test. | Gameplay |
| Q4 | `src/services/`, `src/shell/` and `src/quality.js` are not in the CLAUDE.md folder table, and neither is the new `src/arena/gym/`. | Add them to the table as arena-owned. | Both |
| Q5 | The mute state is private to `src/audio/audio.js` (the `M` key flips it and nothing saves it). Gym sounds must respect mute. | Gameplay exports `isMuted()` and `setMuted()` and reads the same saved preference; until then the sound pack reads `preferences.soundMuted` itself and the fight's `M` key stays separate. | Gameplay |
| Q6 | The fight is not gamepad playable (F3). Gamepad navigation in this work covers the gym and the menus only. | Leave the fight for gameplay. | Gameplay |
| Q7 | Reward amounts (100, 60, 40) pay in private rooms too. Two tabs on one machine can farm them. | Fine for a local fake that nobody else sees; a backend must own the amounts and add its own limits. | Operator, later backend |
| Q8 | The arena is built before the first screen, which is most of the cold start. | A later task: build the arena lazily on the first fight or tour, so the gym is interactive almost at once. This spec does not need it because of the static skeleton. | Operator |
| Q9 | Online hub, lobby and setup keep the arena backdrop (D15). The lobby could instead stand in the gym with the two fighters, which would feel more like one product. | Later, once the gym is stable. | Operator |
| Q10 | The catalog contents and prices (3 priced shorts, 3 priced gloves, 250 to 300 Cage Cash, rewards 100, 60, 40, a new player starts at 0) are placeholders. They are in use since step 5, all in `src/services/catalog.js`. | Product sign-off. Changing a number is one line there. | Operator |
| Q11 | A local social service with no invented friends means a one-tab player sees an empty friends list. | Accept; the empty text says to open a second tab. A CPU "sparring partner" friend could be added later if it is labelled honestly. | Operator |
| Q12 | The offline result panel's "Change fighters" button opens SETUP (CPU opponent and rounds). | Rename it "Match options" in step 7 to agree with the gym. | Operator |
| Q13 | `GameService.capabilities` is typed `{ practiceGuest: boolean }` and the typedef line cannot change in this phase (only additions are allowed). `GameCapabilities` documents the full shape. | After issue 21 merges, update that one line. | Both |
| Q14 | Frame rates, response times and gamepad behaviour cannot be measured on this machine. | A short real-hardware pass by the operator at the end, using `?fps=1` at each tier. | Operator |
| Q16 | The mode is not remembered (D22), so a player who always plays Private Room selects it every visit. | Accept: the cold-start Enter is always a fight, and Private Room is then 2 clicks. | Operator |
| Q17 | A party guest is moved into the host's room by itself only when idle on a landing (D25). | Accept; the Join button covers every other case. | Operator |
| Q18 | `checkDisplayName` allows letters of any script, so look-alike names exist (7.8). | Accept for the local fake. A real backend should add a confusables check and unique names, which is a contract change for the netplay owner. | Both, later backend |
| Q15 | Match options keeps the SETUP view for the CPU opponent and rounds. Should the CPU opponent and rounds move into the Practice mode row itself? | Not now: it is a second picker set and is out of scope. | Operator |
| Q19 | `social.add(name)` needs unique display names. The local fake has no name registry (two tabs may pick the same name) and uses the lower-cased name as the person id. | Accept for the fake. A relay needs account ids and unique handles or friend codes before Add by name can be trusted. | Operator, later backend (issue 21) |
| Q20 | Cosmetic ownership is not enforced online: `rooms.setFighter` accepts any roster colour. | Accept for the fake. A relay checks `inventory.equipped` in `setFighter`. | Operator, later backend (issue 21) |

### 9.5 Step 1 as built

What step 1 made, and where it differs from the text above. Every difference is a small decision made while building, and none changes a decision of 1.3.

| Where | Spec said | Built | Why |
|---|---|---|---|
| 6.2 room | 10 m wide, three 2.4 x 2.0 m mirrors | 6.4 m wide, three 1.8 x 1.9 m mirrors, lockers on the left wall at the back, ring corner at the back right | At 5 m the camera sees no side wall of a 10 m room (the left edge of a 16:9 view meets the wall behind the back wall), so the lockers and the ring would never be in the picture. |
| 6.2 lockers | six boxes, merged on lite only | six boxes with one material, merged into one mesh on every tier (`mergeStatic`) | One material per box is what lets them merge; a six-face material array would cost 36 draw calls. |
| 6.3 idle plan | "about 37 s" | 27.6 s | Arithmetic in the spec: the four rows add up to 27.6. |
| 6.3 `ready` | the fighter's shaders are compiled | the stage compiles the whole scene (room and fighter) for both ways of drawing once the fighter is built; `ready` means the first look is built | One compile pass covers the room and the fighter, and the stage already holds the camera the compile needs. |
| 6.3 `preview(patch)`, `skinTexture` copy | in `gym-fighter.js` and `rig-kit.js` | not yet: both come with Customize (step 3), with the `skinTexture` case in the parity test | Nothing in step 1 repaints a skin; an unused copy would be dead code. |
| 4.3 error box | "under FIGHT" | a panel above the rail, over the scene, on a solid surface | FIGHT sits on the bottom edge of the screen (D23), so there is no room under it; an overlay above the stack moves nothing. |
| 4.3 Taunt reason | disabled, with a visible line | the note line under the fighter says why from the first moment ("Getting your fighter ready."), and "Your fighter is still loading." after 6 s | The reason is always text; 5.1 step 6 only names the slow case. |
| 6.1 loop | `flow.update` runs, the arena steps are skipped | as written; the arena's own `[arena] full` statistics line, which draws once more, shows the gym's numbers when the people finish loading while the gym is up | It is a console line only. |
| Switching to a fight | the scene dips to black on the way to the arena | the dip also runs when FIGHT is pressed: the panel hides at once, the picture fades out over 160 ms into the walkout | One rule for every way out of the gym. |
| Console during load | clean | the shipped FBX files make three.js write three harmless notes per file, and Chrome adds a `willReadFrequently` note for two canvases in `base-character.js` and `fight-shorts.js` (gameplay folders); while a gym load is in flight `quietly()` in `rig-kit.js` drops those messages and asks 2d canvases to be read-friendly | The gym loads in the background of a page whose console is meant to stay clean. The fight shows the same notes today. The proper fix is in the gameplay files (and goes away with Plan A). |
| `src/main.js` | 32 lines added in step 1 | 53 added, 93 removed (`git diff --numstat`) | The budget table counted the construction and the loop; the renames of `home` to `gym` in the landing code (14 lines) and four comment lines were not in it. |

Added beyond the spec: `window.cageRivalsShell.gymMemory()` (read only), the `[gym]` statistics line, `tools/preview/shoot.cjs` waiting for the veil to lift and passing `[gym]` lines through, and `tools/tests/gym-no-coming-later.test.mjs`, `gym-stage.test.mjs` and `gym-quiet-load.test.mjs`.

### 9.6 Step 2 as built

What step 2 made, and where it differs from the text above. None of it changes a decision of 1.3 (D29 to D34 are new).

| Where | Spec said | Built | Why |
|---|---|---|---|
| 3.2, 4.2 wallet | the wallet sits in the right cluster | not drawn | It belongs to step 5 (9.2) and a screen may not show a part that does not exist (7.4). The cluster is the profile chip, Settings and the connection status. |
| 3.1 Social badge | a count on the Social tab | not drawn | Step 4 owns the requests it counts; `setTabs` takes `{ id, label }` and the badge arrives with the data. |
| 4.2 profile chip | record "--" until `records.get` answers, name only when the record cannot be read | the record box is empty until a record is set | Records are read synchronously from local storage today, so nothing waits; an unreadable record shows no record. |
| 4.2 Settings | "icon with the text label at 1366 px and up" | a gear drawn by a CSS mask in `gym.css` (an original drawing, nothing downloaded), the label in the page at every size and hidden below the thresholds of D31 | No icon file to credit, and a screen reader hears "Settings" at every size. |
| 3.8 `home` alias | accepted by `landing.js` for `?screen=` links | not accepted | Nothing ever used it (D29). A link with `?screen=home` lands on the gym like any word nobody knows. |
| 3.6 unknown tab | falls back to the gym; a tab that does not exist on this service warns | as written: `tab=rankings` is quietly the gym, `tab=shop` warns `[gym] there is no "shop" tab on this build; showing the gym` | Step 1 warned for both. |
| 9.2 version | "version in Settings" | the last line of the Settings dialog's body, "Version 0.2.0", through a new `gameVersion` option | The dialog has no footer apart from its buttons. |
| 9.2 `preferences.test.mjs` "additions" | additions to an existing file | the file did not exist, so it is new (12 tests, the other settings included) | |
| 9.2 preview | `&show=topbar\|profile-menu\|status-kinds\|text-large` | those four, plus `settings` (the dialog with its Text size row and version), `&tabs=1\|5`, `&tab=` and `&size=` | Step 1 had no way to see the dialog or a strip with five tabs; the real page has one tab until step 3, so those previews show what a later step draws. |
| 4.2 tab | "Left and Right move, Home and End jump; Enter or Space activates" | as written, by `attachRoving` in `src/ui/focus-nav.js`; arrows move focus and do not choose | The mode radio list now uses the same module (one Tab stop on the chosen row, arrows move focus, Space or Enter choose). |
| 3.4 Escape focus | leaving the online hub puts focus on the mode selector | focus goes to the button that opened the hub (FIGHT in Private Room mode), as D26 says; leaving Setup goes to Match options as the table says | D26 was built in step 1 and is the one rule for every panel the gym opens. |
| 3.4 Escape, the tab step | Escape from a tab goes to the Gym tab and focus goes to the Gym tab button | as written, through `gym.focusTab()`; with one tab there is no strip and no tab step to take | Nothing to focus on a strip that is not drawn. |
| `main.js` | landing state and Escape routing move out: net negative | step 2 alone: 22 lines added, 61 removed (net minus 39); 11 of the 22 added lines are old lines that only follow the rename (`landing === 'x'` became `landing.is('x')`, `landing` became `landing.name`). The whole gym work against the base commit: 62 added, 141 removed (`git diff c9f234c --numstat src/main.js`), which is the brief's "about 60" | See D30. |

Added beyond the spec: `moveIndex` also knows a grid (Left and Right by one, Up and Down by a row) for the item grid of step 3, with its tests; `landing.start(params, invited)` returns `friendsOpen` for step 4; `window.cageRivalsShell.landing` still names the landing and now also names a tab.


### 9.7 Step 3 as built

What step 3 made, and where it differs from the text above (D35 to D41 are new).

| Where | Spec said | Built | Why |
|---|---|---|---|
| 8.5 catalog | free set and three priced colours | the free set only (13 items); `REWARDS` and the priced items come in step 5 | D35. |
| 6.3 `skinTexture` copy, in-place repaint | a skin or shorts preview repaints the skin canvas, a few tens of ms | the body is rebuilt behind the one on show; `skinTexture` is not copied; gloves are a material swap | D36. The parity test has no `skinTexture` case because there is no copy. |
| 5.4 step 3 | `inventory.equip` fails with `STORAGE_UNAVAILABLE` when the write is refused | as written, so in a browser that blocks storage the three cosmetic categories cannot change a look; Body picks and sliders still apply for the session (the stores report the refusal and keep nothing) | D39. |
| 4.5 category list | skeleton rows while the catalog loads | the three cosmetic categories are listed at once; the grid shows six skeleton cards, or the message with Try again | D39: the failure has to be reachable. |
| 4.5 item grid error | a line above the grid | one line under the grid, for a failed catalog and a failed equip alike | The grid does not move when the line appears (7.2). |
| 5.4 step 2 | the fighter's caption says "Previewing: Gold shorts" | the row under the fighter is drawn only while something is previewed; Taunt is not drawn on this tab | D40. |
| 5.4 step 5 | body picks to the look store, sliders to `main`, equipped items to the inventory | as written, put together by `look.js` (D37) and read again on every use, so a slider moved in a private room is already in the gym | One look, no copy that can go stale. |
| 5.4 M10 | one status line "Your fighter now uses the body you set for online rooms. Your offline body is kept." | as written, shown through `gym.setNotice` in the fighter's note row for 10 seconds, once the fighter is on screen | D40. The notice about a stored item that is no longer available uses the same row. |
| 6.2 camera | the picture centres the fighter, head to feet | head to feet when he fits; otherwise the part of him that is in the picture (`fitOffset`), so a close-up of the hands or hips lands in the middle of the free area; and the free area itself slides over 650 ms | D41. The first version centred head and feet for close-ups too, and the gloves pose showed the waist. |
| 9.2 `menu.js` | red corner points to Customize | as written; the red corner's pickers and Body section are gone from Match options, and `menu.setYours(fn)` gives `getChoices()[0]` the look | M6. |
| 9.2 `lobby.js` | `online` to `main`, two lines | two lines | |
| 9.3 `src/main.js` | 6 lines added for `ensureFighter`, `savedFighters` and the offline choices | 5 added, 10 removed (`git diff --numstat src/main.js` for this step): the import, one comment line, `ensureFighter` (one call to `gymShell.lookChoice()`), `?screen=fight`, and the read-only `gymLook` hook for tests. Offline choices need no line: `menu.getChoices()[0]` is the look | The look lives in `gym-shell.js` and the menu. The whole gym work against the base is now 67 added. |
| 3.6 deep links | `?tab=customize` is an entry point | it also works on a cold start (D38); before the fix the page's first `panels.show()` sent every link to the Gym tab | Found by loading the link. |
| 9.2 tests | `fighter-store.test.mjs`, `shape.test.mjs` rewritten, `look.test.mjs`, `catalog.test.mjs`, `inventory.test.mjs`, `customize-model.test.mjs`, `ui-customize.test.mjs` | all of them, plus cases in `landing.test.mjs` (a link names a tab), `gym-camera.test.mjs` (close-ups, a continuous slide), `gym-stage.test.mjs` (poses, previews, the sliding free area) and `ui-gym.test.mjs` (mount, caption, notice, panel insets); `tools/tests/snapshots/ui-gym.txt` gained `data-tab="gym"` and `ui-customize.txt` is new | |

Added beyond the spec: `window.cageRivalsShell.gymLook()` (the choice, what an offline fight starts with, what the gym shows, where the camera is; read only), the preview states `customize-shorts`, `customize-loading`, `customize-nocatalog` and `&touch=1`, and `inventory.notices()` on the fake.

Measured on the real page (`?screen=gym&tab=customize`, software rendering): the camera settles on the spec's distances (Body 4.2 m, Shorts 2.6, Gloves 2.2, Skin 2.2; 5.0 at 844x390 and 10.1 on a phone held upright, where `fitPose` pulls the full-body pose back to fit between the bar and the sheet); no horizontal scroll at 1920x1080, 1366x768, 844x390 and 390x844; zero layout-shift entries while the tab opens and the categories change; console clean on high, medium and lite; the full suite is 833 tests (648 before this step).

### 9.8 Step 4 as built

What step 4 made, and where it differs from the text above (D42 to D50 are new). The 9.2 row for step 4 still lists the planned files; this section holds what was built.

| Where | Spec said | Built | Why |
|---|---|---|---|
| 9.2 files | `social.js`, `party.js`, `presence.js`, `gym-social.js`, `gym-social.css` | those, plus `src/ui/social-model.js` (the rules with no page in them), `src/ui/gym-party.js` (the slots), `src/shell/gym-social-shell.js` (the page's side), and two walks in `kit.js` (`buttonsIn`, `closestWithClass`) | The tests' bare page has no selectors; the rules want a Node test of their own. |
| 3.5 `createFriendsList` | one module, two views | `createFriendsView` inside `gym-social.js`, not exported; `createGymSocial` builds both views and the handle | Nothing else needs it. |
| 8.2 `add` errors | `USER_NOT_FOUND` for an unknown name | the fake answers an unknown name, a block either way and a name nobody has used with `USER_UNAVAILABLE` | D42. |
| 8.3 `emote` | no way for the other side to learn of one | `Party.emote` and `PartyState.selfId`, optional, in `contract.js` | D44. |
| 8.7 rename | "Renaming carries the data over" | only when no other live tab uses the old name; a new name leaves the party first | D43. |
| 4.4 Leave, Emote | Leave under your slot, an Emote button | one "..." menu beside the slots (the four emotes, Kick, Report, Block, Leave); the Social tab has Leave and Kick as buttons | D46. |
| 4.4 slot 2 invited | "Invited Rook, waiting..." and a Cancel button | the whole chip is the button: "Invited Rook" over the word Cancel; the host's room Join is a whole chip too | D46, 44 px targets. |
| 4.4 panel close | the text Close at 844 wide, an arrow elsewhere | an arrow and the word Close at every size | One rule. |
| 5.7 step 4 | a guest is moved in only on a landing with no dialog | only while the gym panel is on screen with nothing in the way, once per room | D48. |
| 8.3 Ready | the party Ready becomes the room Ready | put on once both seats have a fighter, for both players | D48: the room clears Ready when a fighter changes. |
| 4.4 invites | an invite row in the panel and on the Social tab | those, and a toast at the top right beside the closed handle | D47. |
| 9.2 `gym-stage.js` | party fighters | a second fighter; `fitPose` takes a `span` so two fighters fit the free width (found on the Social tab at 1366) | The height rule alone cut the partner off behind the panel. |
| 9.3 `src/main.js` | step 4 budget not listed | 0 lines added, 0 removed (`git diff --numstat cb432db -- src/main.js` is empty) | D49. The whole gym work against the base stays 67 added, 151 removed. |
| 9.2 tests | `social`, `party`, `presence`, `ui-social`, `gym-safety` | all of them, plus `social-model.test.mjs`, `social-shell.test.mjs`, `gym-stage-party.test.mjs`, and cases in `ui-gym`, `ui-gym-topbar`, `landing`, `kit` and `gym-camera` | |

Added beyond the spec: `gymLook().party` (the partner's state on the stage) and `gymLook().social` (the social shell's state), both read only, in the hook that already exists; a `[gym] (two fighters) drawCalls=...` console line, written once per partner; the preview states `friends-loading`, `party-picker` and `block`; `gymFeatures(service)` as 8.6 describes.

Measured on the real page, two tabs of one browser context (Kai Storm and Mara Vale), software rendering: the whole flow of 5.6 and 5.7 through the page's own controls (add by name, a short name refused on the screen, an unknown name, the request arriving with a count on the Social tab, accept, report with the reason saved, invite, the invite on the other tab, join, the partner fighter in the scene on both tabs, Ready, an emote played on the other side, the Social tab, Escape, Private Room with a party made and joined by itself, block, a block that looks like an unknown name, unblock) passes at 1366x768 on medium and, in a shorter form, at 1920x1080 on high, 844x390 on lite and 390x844 on medium. No horizontal or vertical scroll of the page at any of them; console clean in both tabs. Layout shifts without input: none at medium 1366x768, lite 844x390 and medium 390x844, in both tabs. At high 1920x1080 the observer reports one shift in tab A (the party row and the caption re-centre by 160 px when the friends panel appears or goes), and the instrumented re-run puts it 907 ms after a click: it is that click's own change, outside the observer's 500 ms input window because a software-rendered high frame takes about 1 s; it is not a shift that happens by itself.

Cost of a frame, from the `[gym]` lines (one fighter, then two): high 49 draw calls and 30,188 triangles and 57 and 59,622, medium 35 draw calls and 30,174 triangles and 44 and 59,610, lite 35 and 30,142 and 44 and 59,578. 6.5 allows 140, 115 and 80 draw calls and 90,000, 90,000 and 70,000 triangles for two fighters. Leave and rejoin a party eight times (lite, two tabs): textures stay at 33 after a leave and 56 after a rejoin; geometries read 84 and 123 for the first two loops, rise by 2 at the third (86 and 125) and are then the same through the eighth. A step of 2 once and then flat is a cache filling, not growth with each party, but it is not exactly equal to the first count and is listed as open.

Mutation checks (each fails the named file): a blocked name answering differently from an unknown one (`social.test`), a party invite accepted from a person who is not your friend (`party.test`), a name set with `innerHTML` (`gym-safety.test`, `ui-social.test`), the once-per-room rule removed (`social-shell.test`), the full-party reason removed (`social-model.test`, `ui-social.test`), a presence that never goes stale (`presence.test`), Block removed from a request row (`ui-social.test`, `gym-safety.test`), the check of a partner's look removed (`gym-stage-party.test`).

### 9.9 Step 5 as built

What step 5 made, and where it differs from the text above (D51 to D61 are new). The 9.2 row for step 5 still lists the planned files; this section holds what was built.

| Where | Spec said | Built | Why |
|---|---|---|---|
| 9.2 files | `wallet.js`, `gym-shop.js`, `gym-shop.css`, `buy-dialog.js` | those, plus `src/ui/shop-model.js` (the rules with no page in them), `src/shell/fight-pay.js` (what a finished fight pays), `formatCash` and `cashWords` in `kit.js`, `writeOrKeep` in `fake/store.js`, an optional `canClose` in `overlay.js`, and the Shop preview states | The tests' bare page has no selectors; the rules want a Node test of their own (D58). |
| 8.4 purchase | one write of both | the item first, then the cash, the item back out when the cash fails, one answer per request id | D53. |
| 8.4 `wallet.earn` | `STORAGE_UNAVAILABLE`, `TIMEOUT` | and `WRONG_STATE` for a request it cannot read | D60. |
| 8.5 prices | 300 for shorts, 250 for gloves | as written, in `PRICES` beside `REWARDS` in `catalog.js` | Q10 still asks for sign-off. |
| 4.5 Shop | the same cards as Customize, grouped by slot, an `All` filter | only what costs Cage Cash, `All`, `Shorts`, `Gloves` | D51. |
| 4.2 wallet | "Cage Cash 1,250" at 1366 and up, a box for 9 figures | Cage Cash from 1600 (CC below), a box of 9 figures from 1600, 7 below, 6 at 844 and on a phone | D55. |
| 3.2 right cluster | wallet, profile chip, gear, status | as written, in that order | |
| 5.5 step 4 | the figure counts down | it changes at once | D56. |
| 5.3 `fightEnded` | `({ matchId, mode, outcome })` | `({ matchId, mode, result, corner })` | D54. |
| 9.3 `src/main.js` | 4 lines added | 2 added, 0 removed (`git diff --numstat fd7703d -- src/main.js`). The whole gym work against the base is 69 added, 151 removed | D54. |
| 9.2 tests | `wallet.test.mjs`, purchase cases in `inventory.test.mjs`, `ui-shop.test.mjs` | all of them, plus `shop-model.test.mjs` (also `payFight`), and cases in `catalog`, `customize-model`, `ui-customize`, `ui-gym-topbar`, `kit`; `ui-shop.txt` is new, `ui-gym.txt` and `ui-customize.txt` gained the wallet and the Locked cards | |
| 9.2 preview | `shop`, `shop-confirm`, `shop-poor`, `shop-error`, `shop-empty`, `wallet-loading` | those, plus `shop-confirm-poor`, `shop-loading`, `shop-bought`, `shop-failed`, `customize-locked`, and the wallet in the `default`, `topbar`, `profile-menu` and `text-large` bars | The confirm that cannot be paid, the line with Equip and a failed purchase are states a player reaches. |
| 9.2 acceptance | "a won fight raises the wallet by 100" | a win pays 100, a draw 60 and a loss 40 (D10); the practice fight of the real run was lost and paid 40 | The CPU won. |
| 4.5 Buy confirm, Cancel and Escape | ignored while the purchase is in flight | as written; the dialog asks `canClose` before every close | D58. Checked in a real browser with a purchase held in flight: Escape and Cancel left it open, and it closed on the answer. |
| 4.5 touch | the first tap previews, the card shows "Buy, 300 Cage Cash" | as written, in the Shop and in Customize | D24. |

Added beyond the spec: `gymLook().wallet` (the balance and the service's last answer to a fight, read only, in the hook that already exists); the `storage` event listener in `fake-service.js`, so a tab that is open while another one buys or is paid reads it; `inventory.sync()`; `shop.say()` and `customize.say()` for the one error the page has to put under a grid (a purchase that found the item gone).

Measured on the real page, one tab, software rendering. Four configurations ran through the page's own controls, each in two phases. Phase A is a new player with 0 Cage Cash: the wallet in the bar reads `0` with the name "Cage Cash 0. Open the shop.", the wallet button opens the Shop tab, all six cards are Locked with "You need 300 more." (250 for gloves), the confirm for Gold shorts has Buy off and says "Not enough Cage Cash. You need 300 more." with Close as its other button, Escape closes it and focus goes back to the card, hovering a Locked card shows its colour on the fighter and leaving puts the look back, Customize lists the priced colours as Locked with the same words and opens the same confirm. Phase B is a player with 1,250: the confirm reads Price 300, Balance now 1,250, Balance after 950, focus starts on Cancel, two presses of Buy in one task charge once (the balance is 950, the wallet file has one entry of -300, Gold shorts are owned and the shorts worn are still Red), the line offers Equip, the first Escape takes the line away and stays on the Shop, an Owned card says "You own this. Equip it in Customize.", pressing the Gold card in Customize wears it, the fight's red corner wears Gold, and a reload keeps 950 and Gold. The configurations are high 1920x1080, medium 1366x768 and medium 390x844 (phases A and B) and lite 844x390 (also a whole fight with the keyboard: Enter on FIGHT, Enter to skip the walkout, the result, Escape, the Gym; the fight was lost and paid 40, once, under its match id with mode `offline`, the wallet in the gym said 40 and a reload still said 40). No page scroll at any of them. The console is clean in every phase; the fight load writes the same FBX and Canvas2D notes as it did in step 2 (gameplay's files, 9.5). The layout-shift observer found one real shift, in phase A: a Locked card centred its three-line price, and the hover that turns it into the word Previewing moved the swatch and name by 8 px (a score of 0.0003). The Shop's cards now keep their content at the top, and a script that hovers a card and leaves reads no shift at 1920, 1366, 844 and 390 wide. With that fix the four real runs read no shift outside an input, in either phase.

The top bar, measured with the preview (`&show=shop` for the four tabs of this build, `&show=topbar` for the five of the finished product), by whether the tab strip scrolls: at the normal text size four tabs fit one row at every width from 844 up and five from 1366 up (below, the strip scrolls inside itself, which 2.2 allows); at Large text four tabs fit from 1280 and at Larger from 1366. The cluster never leaves the screen and its boxes never overlap, at 844x390, 1100x768 and 390x844 at all three text sizes. On a phone held upright the cluster is one row of 374 px at the normal size; at Large and Larger the bar is 124 px tall and the connection word has a row of its own (D55).

Cost of a frame, from the `[gym]` lines (one fighter; step 5 does not change the stage): high 49 draw calls and 30,188 triangles, medium 35 and 30,174 (32 and 30,006, or 37 and 30,198, at other moments of the same page), lite 35 and 30,142. 6.5 allows 140, 115 and 80 draw calls and 90,000, 90,000 and 70,000 triangles for two fighters.

The full suite is 1,196 tests in 133 suites, all passing, in 305 seconds (1,044 before this step; 152 added).

Mutation checks (each fails the named file, and the unmutated tree is green): the wallet paying one request id twice (`wallet.test`), a screen naming the amount (`wallet.test`), a refused write read back as kept (`wallet.test`, `inventory.test`), a double press charging twice (`inventory.test`), the item staying when the cash could not be taken (`inventory.test`), a purchase the balance cannot pay for going through (`inventory.test`), a stale tab not reading the other tab (`wallet.test`, `inventory.test`), Cancel and Escape working while a purchase is in flight (`ui-shop.test`), a retry making a new request id (`ui-shop.test`), the Shop listing the free items (`shop-model.test`, `ui-shop.test`), Buy pressable with too little cash (`ui-shop.test`), a fight paid under a made-up id (`shop-model.test`), a no-contest paying (`shop-model.test`, `wallet.test`), a Locked card equipping instead of asking to buy (`ui-customize.test`), the wallet showing 0 while it loads (`shop-model.test`, `ui-gym-topbar.test`), and a purchase equipping the item by itself (`ui-shop.test`).

### 9.10 Lobby v2 step V1 as built

What step V1 of Lobby v2 made (2.5): this file's Lobby v2 section and D62 to D72, the correction of 2.4, and the hero scale in the code. It is the first step after step 5 and it changes no gameplay, contract or main.js line (D72). Where the plan and the build differ:

| Where | Plan said | Built | Why |
|---|---|---|---|
| Pose distance | about 3.8 to 4.0 m | 4.1 m for the Gym and Social poses | At 4.0 m the page measured the hero at 77.6 to 79.3 percent as seen, too near the 80 percent limit for a fighter whose pose moves. 4.1 m measures 75.7 to 77.3 percent at 1920x1080 and leaves the middle of the 72 to 80 band (D62). |
| `fitPose` share | raised from 0.92 | the sure part of the rectangle keeps the 0.92 share; the room between the bar and the stack has no share, and 8 px of air (`BAND_AIR`) | The hero is only kept clear of the bar and the stack while he fits (D63), so a share on top would have taken 8 percent twice. |
| `bounds()` aware of the guard | `gym-fighter.js` `bounds()` | `bounds()` is unchanged (his standing height, which scales the pose). The guard is `GUARD_FACTOR` and `NEAR` in `gym-camera.js`, and `screenBox` on the fighter measures them | One home for the number the tests and the camera share; a second one on the fighter would have been read by nothing. |
| `insets()` | the bar overlays and the party row stops shrinking the rectangle | `bar` and `stack` are soft (D63), and `--cr-gym-strip` says `below`, `side` or `sheet` (D66) | At 844x390 there is no height for the stack under a 76.9 percent hero, so it stands beside him on the Gym tab. |
| `gym-stage.js` party constants | change | unchanged; the party's span rule works with the new poses | The party stage test passed. Two fighters were not measured on the real page in V1, and the repair found them covered at 844x390 (D74). |
| Top bar | translucent | `--cr-gym-bar-backing`, a 0.88 scrim of the surface colour, over the picture; its text is tested over white | D63. The first measurement of the bar over a bright scene shows `--cr-text` 11.49:1, `--cr-dim` 5.67:1 and `--cr-gold` 6.90:1. |
| Hero offset | a little right of the true centre on wide screens | 4 percent of the width from 1100 px up (D65), and the caption and the party row stand under him | The caption was centred on the screen and the party row on the free middle, so three things disagreed about where he stood. |

Files: `src/arena/gym/gym-camera.js` (poses, `GUARD_FACTOR`, `NEAR`, `HERO_SHARE`, `HERO_SHIFT`, `BAND_AIR`, `heroSpan`, `heroBand`, `heroFraction`, `heroShift`, the new `freeRect`, `fitOffset`, `fitPose`), `src/arena/gym/gym-fighter.js` (`screenBox`), `src/shell/gym-stage.js` (the layout's soft edges, the shift, `heroBox` in `debug()`), `src/shell/gym-shell.js` (`gymLook().hero`), `src/ui/gym.js` (`insets()`, `stripMode()`), `src/ui/gym.css` and `gym-social.css` (the bar scrim, `--cr-hero-shift`, `--cr-gym-strip`, the side and sheet rules), and this file. `src/main.js` is untouched: `git diff --numstat c9f234c -- src/main.js` still reads 69 added and 151 removed, as after step 5.

Measured on the real page, software rendering, one tab, eight samples each (`gymLook().hero`, every vertex of the posed body through the camera; the page measurement of D64):

| | 1920x1080 high | 1366x768 medium | 844x390 lite | 390x844 medium |
|---|---|---|---|---|
| Hero as seen, share of the view height | 75.7 to 77.3 percent | 73.4 to 74.4 | 76.4 to 77.1 | 43.1 to 43.6 |
| Head top and lowest toe, px from the top | 73 to 86 and 904 to 911 | 50 to 57 and 620 to 624 | 66 to 69 and 366 to 367 | 116 to 120 and 483 to 485 |
| Bar and top of the stack | 56 and 932 | 48 and 628 | 44 and beside | 96 and the sheet |
| Camera distance (pose 4.1) | 4.09 | 4.22 (pulled back to fit) | 4.08 | 6.99 (the sheet's room) |
| Before (5.0 m) | about 62 percent | about 61 | 47 | about 40 |

The same page at 844 wide with the friends drawer open shows the hero at 54 percent (the drawer and the party row take the room, as before), with the Customize and Shop tabs at 70 percent and the Social tab at 69. At 1366 the Customize, Shop, Social and drawer-open states read 73 to 75 percent. Text size Larger at 1366x768 and 844x390 changes nothing: 73.6 to 74.6 and 76.4 to 77.0. Cost of a frame is the step 5 figure: high 49 draw calls and 30,188 triangles, medium 35 and 30,174, lite 35 and 30,142 (the `[gym]` lines; this step adds no scene object). No page scroll at 1920x1080, 1366x768, 844x390 or 390x844 on the Gym, Customize, Shop and Social tabs or with the drawer open; no layout shift outside an input on load or on any tab change; the console is empty (a scratch script that loads the page and clicks its own tabs; it is not in the repository).

Tests: `gym-camera.test.mjs` is rewritten around the hero (the fraction at the three sizes with their bar and stack, the short window, `heroBand`'s order, the hard bar and sheet, the shift and its CSS twin, the numbers of D64 and the 62 percent of the old pose); `gym-stage.test.mjs` measures the posed body at the three sizes through 30 frames of the bounce idle and the short and tall window; `ui-gym.test.mjs` pins `insets()` for `below`, `side`, `sheet` and a page that cannot say; `gym-contrast.test.mjs` replaces "the top bar is solid" with the scrim and its ratios. Mutation checks, each failing the named files and the unmutated tree green: the pose back at 5.0 m (`gym-camera`), no `NEAR` in `heroSpan` (`gym-camera`), `heroBand` ignoring the stack (`gym-camera`), no hero shift (`gym-camera`), the side mode keeping the stack (`ui-gym`), `fitPose` ignoring the room between the bar and the stack (`gym-camera`), the bar made hard for the hero (`gym-camera`), and the stage not carrying `bar` and `stack` into the animated rectangle (`gym-stage`: the 1920 and 1366 hero tests and the short window test). That last one was a real bug of the first build, found by measuring: the 1366 picture was not pulled back and the name plate covered his toes. The full suite is 1,210 tests in 135 suites, all passing, in 249 seconds (1,196 before this step; 14 added).

#### Repair of step V1 (the skeptic's and the visual review's blocking items)

Six items from the review of V1, each fixed or stated plainly, in small commits on the same branch:

| # | Finding | What was done | Decision |
|---|---|---|---|
| 1 | Party of two at 844x390: the partner's shins and feet behind the side column, the player's arm and leg behind the rail card (a regression from d28b16c, measured with the real two-tab flow) | `has-partner` on the gym element; `below` instead of `side`; the stage's free width is the room between the rail and the friends card; one 44 px row under the pair from 840 px (two rows below); `debug().partner.box`; a party test at 844x390 against the rail card, the row, the friends card and the bar, with the V1 layout as its negative control. Real flow at 844x390 lite: both fighters whole, player 280 to 390 px (rail ends 252), partner 558 to 657 (card starts 700), feet at 318 (row starts 338), pair 65 percent of the view height | D74 |
| 2 | A giant `CAGE RIVALS` showing through the bar at 844x390 and 390x844 | It was the 3D banner on the back wall, not DOM. The bar is solid at 900 px and narrower; a test pins it. Checked with the bar hidden (`behind-844.png`, `behind-390.png` in the report's folder) and with it on | D76 |
| 3 | The party row wrapped and was cut ('Fighter 9106 (...', '[+ ADD A / FRIEND]') | One line per label, short forms (`You`, `+ Invite`, `+ Friend`) on a phone, the name plate and the slots 44 px tall. A `ui-social` test pins both forms | D75 |
| 4 | The friends card was a box with an empty band | A presence card sized to its content, a chevron, rounded, 128 to 176 px wide, 8 px clear of the bar; one skeleton row | D77 |
| 5 | The hero 19 px (844) and 26 px (1920) off the middle | At 1920 the 26 px is the deliberate 4 percent shift of D65 less the lean of his guard (1.4 to 1.6 percent of the width right of the middle, inside 2 percent). At 844 the lean was the whole 2.25 percent. `HERO_LEAN` slides the picture on narrow screens; the stage test pins the mean at the three landscape sizes | D73 |
| 6 | 390x844 at 43 percent (target 72 to 80) | Not fixed and not fixable by a camera change: see open issue 2. The target fails at that size, V3 must fix it | none |

What the repair could not do: the phone held upright (6); the pair at 844x390 is 65 percent, not 72 (D74); a party on a phone held upright was not changed or measured; at widths between 840 and 1099 px in landscape with a party the layout is the 844x390 one but was measured only at 844x390; below 840 px the two-row fallback of D74 was not measured on a page.

Open issues for the steps after V1:

1. His head goes behind the bar for the warm-up and the taunts: a standing fighter is 13 percent taller than in guard (1.79 m was measured), so at 1366x768 his head is about 30 px above the picture for those 3 to 6 seconds. The bar is a 0.88 scrim, so the top of the head is dim, not cut off. V3's top bar is a chance to fade it.
2. A phone held upright (390x844) FAILS the 72 to 80 percent target: the hero is 43 percent of the view height (40 before). The top bar is 96 px, the sheet (the rail 224 px, then the party and the name above it) is 336 px, and a hero that fills 72 percent would need 608 of the 412 px between them; no tuning of the camera can do it. It is accepted for V1 only because the card layout of V3 (the party in the scene, the name on a plate, the mode card as a block instead of a 224 px sheet) is what frees the room, and V3 MUST bring this size to 72 to 80 percent or say why it cannot. The repair did not change it.
3. With the friends drawer open at 844x390 the hero is 54 percent; the drawer is 300 of 844 px.
4. Career (5.6 m) is not part of this step.
5. Two fighters (a party) at 844x390 are 65 percent of the view height, not 72 to 80 (D74): two fighters 2.6 m across need the camera back to fit the 432 px between the rail and the friends card. On a phone held upright a party is smaller still (the pair must fit 390 px across). V3's pedestals and friends column are the fix; the pair is fully visible and covered by nothing at 844x390, which is what the repair asked.
6. The framing depends on the idle clip. The numbers of D64 come from the bounce idle; another clip or a taller body model needs them measured again with `gymLook().hero`.

### 9.11 Lobby v2 step V2 as built

What step V2 of Lobby v2 made (2.5): the rooftop backdrop and the platforms. The room of step 1 is replaced by a night rooftop with a sky, a skyline, a moon, beams and dust, and the hero stands on a lit round platform. It is procedural only (no asset file, no dependency), keeps the light counts, and changes no gameplay, contract or `src/main.js` line (still 69 added and 151 removed against the step 1 base). Decisions D78 to D84. Where the plan and the build differ:

| Where | Plan said | Built | Why |
|---|---|---|---|
| Beams | additive unlit cones | the same three cones, merged, with a short `ShaderMaterial` for soft sides and a fade at the floor (D81) | A plain additive material read as panes of glass crossing the hero. The shader is cheaper than a texture. |
| Skylines | one canvas-drawn skyline, 1024x512 (512x256 on lite) | two on medium and high (the near 1024x512, a hazier far one 512x256), one on lite | A single layer was flat. The far layer is one more draw call and a 512x256 canvas. |
| Dome | vertex-colour gradient | the same, with the colours chosen by elevation above the camera's horizon, which is about 40 percent down the picture | The camera is level at 1.0 m; only the band 15 degrees either side of the horizon is ever seen. |
| Moon | a moon with a halo | the same, and it keeps its place on the screen (46 percent of the way to the edge) on every window shape and is smaller on a phone held upright (D80) | At 390x844 a fixed moon is outside the picture. |
| Fog in `buildScene` | set before compile | the same, and a stage test checks that the first compile already had the fog, the sky and the platform | A fog added after the compile stalls the first frame. |
| Lights | keep 5, 4 and 2 | kept; the roles changed (D82). The lamp of the first build burnt his shins white and was made a fraction as strong and moved in front of him | Found by looking at the first picture. |
| `addPlatform(x)` | modelled on `addBlob` | `addPlatform(x, z, radius)` plus `removePlatform`, a group the stage moves and sizes (D79) | The hero's platform has to follow him and shrink when a partner stands beside him. |
| Closed room | "no front-facing wall clipping" | no walls at all, no ceiling, nothing in front of the hero's plane | The skyline needs an open view. |
| Neon sign | not mentioned | "FIGHT NIGHT" on the parapet, on every tier (high glows with the bloom) | A piece of the old gym's sign, in a place the hero does not cover. |
| Boot skeleton | match the colour | `--cr-gym-backdrop` and `--cr-gym-backdrop-image` (D83); `index.html` needed no change, the skeleton and the veil read the variables | One place to change the night. |

Files: `src/arena/gym/gym-backdrop.js` (new), `src/arena/gym/gym-room.js` (rewritten), `src/shell/gym-stage.js` (the backdrop, fog, platforms, camera far plane), `src/ui/gym.css` (the two variables, the veil, the skeleton), `tools/preview/scenes/gym.js` (the preview's backdrop), `tools/tests/gym-backdrop.test.mjs` and `gym-room.test.mjs` (new), `gym-stage.test.mjs` and `gym-stage-party.test.mjs` (extended).

Frame cost on the real page, software rendering, the `[gym]` line on the second drawn frame (one fighter), with step 5 and V1 (which were the same) in brackets:

| | draw calls | triangles | geometries | textures | lights | budget in 6.5 (one fighter) |
|---|---|---|---|---|---|---|
| high, 1920x1080 | 49 (49) | 31,980 (30,188) | 88 (88) | 66 (64) | 5 | 110 and 90,000 |
| medium, 1366x768 | 36 (35) | 31,968 (30,174) | 88 (87) | 50 (47) | 4 | 90 and 90,000 |
| lite, 844x390 | 33 (35) | 30,568 (30,142) | 83 (85) | 48 (47) | 2 | 60 and 70,000 |
| medium, 390x844 | 23 | 31,368 | 75 | 50 | 4 | 90 and 90,000 |

Two fighters (a party; the stage alone on a real renderer, shadow map not redrawn, as the page draws it): high 60 draw calls and 61,576 triangles (step 4: 57 and 59,622), medium 48 and 61,566 (44 and 59,610), lite 45 and 60,102 (44 and 59,578); the budgets are 140, 115, 80 and 90,000, 90,000, 70,000. The sky is 6 draw calls on high and medium and 3 on lite; each party member's platform is 3.

Leak check, lite, 844x390, six loops of Match options (leaves the gym) and Escape (back), `gymMemory()` after each leave: 84, 84, 86, 86, 86, 86 geometries and 33 textures every time. The two geometries between the second and third leave are the two the arena makes in the seconds after the gym ends (step 1's check read 84, then 86 flat); nothing grows. The backdrop's and the room's own resources are tested to be freed by dispose events (`gym-backdrop.test.mjs`, `gym-room.test.mjs`, `gym-stage.test.mjs`).

No page scroll (`scrollWidth` equals `clientWidth`) at 844x390 and 390x844 on the Gym, Customize, Shop and Social tabs and with the friends drawer open; no layout shift outside input on load or on the tab changes; console clean in every run (the problems list is empty at the four sizes and three tiers).

Tests: `node --test tools/tests/*.test.mjs` is 1268 tests, 1268 pass, 0 fail (gym-backdrop 26, gym-room 16, gym-stage 6 and gym-stage-party 1 added). Mutation checks, 22 of 22 caught: the skyline laid the wrong way round, no valley under the moon, the moon ignoring the window's shape, dust that never wraps, dust that moves with motion reduced, a backdrop that leaks its textures, beams on lite, a lite skyline at full size, layers that write depth, a platform top above the floor, a lamp on medium, a platform that makes its own geometry, a ring corner not moved to the side, a room whose dispose throws, a stage with no fog, a stage that does not free the backdrop, a camera far plane of 40, a stage that never updates the backdrop, a partner platform kept after he leaves, a hero platform that does not follow him, a drifted CSS colour and a veil that ignores the picture.

What I Read (screenshots in the report's `gym-v2-2-shots` folder, final set `c1-*`): `c1-high-1920x1080.png`, `c1-medium-1366x768.png`, `c1-lite-844x390.png`, `c1-medium-390x844.png`, and the party on the stage alone, `h6-party-high-1366.png`. Compared with the reference, the backdrop now has what the plain room had not: a night sky with a large moon and a halo in the upper right, a city of lit windows with a warm horizon, a lit round platform under the hero with a glowing rim, the hero centred and the largest thing on screen, and a party of two on two pedestals. Where it is not like the reference: it is stylised (flat-shaded towers, a plain disc for a moon), the sky is violet and blue where the reference is teal, and the hierarchy of the 2D layer (a big PLAY block and a mode card, a Spotlight card, a friends column) is V3's, so the name plate and the party row still lie over the front of the platform.

Open issues for the steps after V2:

1. (Repaired, see "Repair of step V2" below.) The name plate and the party row covered the front third of the hero's platform; they now stand under it. The party slots are still DOM labels, not name tags on the pedestals (V3, D69).
2. On a phone held upright the moon is mostly behind the friends card and the top of the picture is sky only; V3's layout decides where the card stands.
3. The platform's rim blooms only on high. Medium and lite have a brighter rim and a stronger glow on the roof instead (D82); on a real display the tiers may look further apart than they do in software rendering.
4. Not measurable here: frame rate on the real tiers (the sky costs 6 and 3 draw calls and no extra light, so the budget has room), how it looks on a real display, and the time to draw the 1024x512 skyline on a slow machine (it is drawn once in the gym's load, behind the veil).
5. The skyline's windows are tuned for the three window shapes of the spec; a very wide window magnifies the 1024 px skyline more and the windows go soft.
6. The neon sign is measured and shrunk to fit its canvas, but a font that is not loaded falls back to another width.

#### Repair of step V2: the platform whole, the name and party clear of it, the hero on a phone held upright

The first V2 build drew the platform but did not fit it. At 844x390 the hero's feet stood at 92 percent of the height, so the disc was cut by the bottom edge and the plate and the slots covered what was left; at 1920x1080, 1366x768 and 390x844 the plate and the slots covered the front third of the disc; and on a phone held upright the hero was 44 percent of the view, 69 percent of the room between the bar and the sheet. Decisions D85 to D89 (platform in the fit, a low pedestal, one row of name and party, a margin for the model of his head, the moon). What changed:

| Where | Was | Is |
|---|---|---|
| Camera fit (`gym-camera.js`) | head to toes between the bar and the stack | head to the front of the platform (rim and skirt), with `rect.air` clear under it; `fitHero` also picks the platform's radius from the free width |
| Platform (`gym-room.js`) | radius 1.0, roof 14 cm under the top | radius 0.66 (0.54 each for two), roof 8 cm under; smaller where the room is narrow, down to 0.4 (0.35 each for two) |
| Name and party, 1280 px and wider | the plate above two slots, two rows (148 px at 1920) | one row under the platform (84 px at 1920, 60 px at 1366) |
| Name and party, 844x390 | a 320 px column at the right edge, the hero centred on the screen | a 248 px column, the hero centred in the room between the rail and it |
| Name and party, 390x844 | two rows, 96 px, over the sheet | one row of 44 px (plate and Add a friend; the static You slot is not drawn alone) |
| `insets()` | `bar`, `stack` | also `air`, and for the column `left` and `right`; the stack starts at the higher of the plate and the slots |
| Moon | 6.2 degrees up | 5.3 (its top was behind the bar once the picture was raised) |

Measured on the real page (software rendering, `window.cageRivalsShell.gymLook()` for the hero and platform boxes, the DOM rectangles for everything over the picture; one fighter, rest state after the camera stopped):

| | hero as seen | head | platform (left to right, top to bottom) | clear of the stack | clear of the rail | clear of the column | gap to the window's foot |
|---|---|---|---|---|---|---|---|
| high 1920x1080 | 75.3 % (was 77) | 57.3 (bar 56) | 699 to 1375, 760 to 967 | 29 px | 387 px | | 113 px |
| medium 1366x768 | 72.6 % (was 72) | 54.6 (bar 48) | 504 to 972, 538 to 679 | 29 px | 192 px | | 89 px |
| lite 1024x768 (new row) | 64.5 % | 54.7 (bar 48) | 338 to 725, 492 to 599 | 29 px | 26 px | | 169 px |
| lite 844x390 | 74.7 % (was 77) | 47.8 (bar 44) | 307 to 549, 299 to 373 | | 55 px | 31 px | 17 px |
| medium 390x844 | 48.6 % of the view, 75.9 % of the stage band (was 44 and 69) | 103.2 (bar 96) | 48 to 375, 477 to 551 | 29 px | | | 14.7 px at the right edge |

The other tiers measure the same within 1.5 points: high and medium at 844x390 are 73.7 and 73.9 percent, lite at 1366x768 is 72.7, high and lite at 390x844 are 49.0 and 48.7 percent of the view. The Social tab has the platform whole and clear: at 1366x768 the hero is 64.4 percent of the view with the 560 px panel open and the platform is 32 px from the rail and 29 from the name; at 844x390 the hero is 61.5 percent and the platform 0.4 m, 36 px from the rail and 29 from the name. Customize and Shop do not ask for the platform in the fit (their poses are `platform: 0`): the platform is whole on the screen at 1366x768 and 844x390, but the name plate lies over its front there (item 8 below). No page scroll at 844x390 and 390x844 on the Gym, Customize, Shop and Social tabs and with the friends drawer open, no layout shift outside input, and the console is clean in every run.

Two fighters (the real two-tab flow: friends, invite, join): at 844x390 the pair is 61.2 percent of the view (64.7 before the repair, D74), both heads under the bar (50.8 and 53.1, bar 44), the platforms 0.35 m (305 to 411 and 563 to 673, tops 270 and 274, the row at 338 and the rail's edge at 252); at 390x844 the pair is 26 percent of the view, as small as it was (two fighters 2.6 m across in 390 px), with platforms 31 to 132 and 277 to 380, 10 px from the window's edge.

Honest costs and what is not fixed:

1. The hero is a little smaller than the first V2 build at 1920x1080 and 844x390 (75.3 against 77, 74.7 against 77): his platform now takes the height under his feet. All three wide sizes stay in the 72 to 80 percent of D62.
2. On a phone held upright the hero is 48.6 percent of the view. The brief's 72 to 80 percent cannot hold there: bar 96, sheet 209, plate row 44, the platform and 24 px of air leave about 450 px of 844; he is 75.9 percent of the room the bar and the sheet leave (the repair's target was 75). A hero that big would need a smaller sheet or the plate row inside it (V3).
3. The pair on a phone held upright is 26 percent of the view and its pedestals are 0.35 m; the pair on a phone held sideways lost 3.5 points. Both come from fitting two platforms and two fighters in the width.
4. The name and party are still DOM boxes under the platform, not name tags on pedestals (V3, D69). Between 901 and 1279 px wide the plate still stands above the slots (two rows), so the hero is smaller there: 64.5 percent at 1024x768, measured on the page, under the brief's 72.
5. On a phone held upright, a party whose partner is not drawn (his look did not load) shows the ready button as well as the slot; the row is then wider than the space left of the plate and they overlap. Not measured.
6. The moon is mostly behind the friends card at 390x844 (open issue 2 of V2).
7. The head margin is a model (D88): one fighter in a different pose than the bounce idle could still touch the bar by a few pixels.
8. On the Customize and Shop tabs the name plate (or the "Previewing" caption) still covers the front of the platform at 1366x768 and 844x390; those poses were not part of the repair.

Tests: `node --test tools/tests/*.test.mjs` is 1288 tests, 1288 pass, 0 fail, 226 s (1268 before the repair; added to `gym-camera.test.mjs` the footing block, to `gym-stage.test.mjs` the four-size platform checks, to `gym-stage-party.test.mjs` the pair's platforms at two sizes, to `ui-gym.test.mjs` the style sheet's rows, the stack and the column). Mutation checks, 15 of 15 caught: the air kept at 0 or 8 px, the camera ignoring the skirt, the radius ignoring the free width, the stage fitting him without the platform, the stage not sizing the platform, the pair's smallest platform at 0.5 m, the stack taken from the name only, the column ignoring the room beside him, the portrait row at 224 px, the wide row's name above the slots, the roof 14 cm under the top again, the head margin back to 8 px, the rail's edge ignored in the platform's radius and `reachLeft` dropped from `insets()`.

What I Read (screenshots of the repair, `gym-v2-2r-shots` in the report's folder, the final set `f1-*`): `f1-high-1920x1080.png`, `f1-medium-1366x768.png`, `f1-lite-844x390.png`, `f1-medium-390x844.png`, `f1-lite-1024x768.png`, and the pairs `p3-lite-844x390.png` and `p3-medium-390x844.png`. Against the reference: the hero is centred and the largest thing on the screen, stands on a lit podium that is whole at every size, with the rooftop, the moon and the skyline behind him; the name, Taunt and the party stand under the podium in one row (or beside it on a phone held sideways) and do not touch it. Not like the reference: the platform is not in the bottom edge's company (the reference lets the podium run off the bottom and puts party slots beside it), the big PLAY block and the cards are V3.

### 9.12 Lobby v2 step V3 as built

Branch `arena/11-gym-hub`, on top of the V2 repair. The 2D layout is rebuilt to scale (D90 to D100): one unit, a mode card with FIGHT as a block in it, a larger bar, the Spotlight card, the party as pedestals with projected tags and a plate that follows the hero, and a friends column that stays open from 1366 px. No gameplay-owned folder is touched, no new dependency, no new asset; `src/main.js` is not touched (`git diff --numstat c9f234c -- src/main.js` is still 69 added, 151 removed).

What was built, by file:

| File | Change |
|---|---|
| `src/ui/gym.css` | `--u` and the tokens of D90; the bar of D91; the plate (D98); the left column with Spotlight and the mode card (D93, D94); the compact card; the boot skeleton from the same tokens, with Spotlight and the column (D92) |
| `src/ui/gym.js` | the mode rows with a line each and the `quickMatch` option (D96); `setSpotlight`, `onSpotlight`, `record` and `onRecord`; `tagMode()` and `partyShown`; `insets()` leaves the floating tags out of the stack |
| `src/ui/gym-spotlight.js` (new) | the Spotlight rule, pure (D94) |
| `src/ui/gym-social.css`, `gym-social.js` | the party's floating tags and the docked rows (D95); the friends column, `PERSISTENT_QUERY`, `isColumn`, `onShownChange` (D97); the handle, the panel and the title in the gym's type |
| `src/ui/gym-customize.css`, `gym-shop.css` | the hand-made offsets are `--cr-gym-left` and `--cr-gym-sheet` (D92) |
| `src/arena/gym/gym-room.js` | the empty pedestal (`GHOST`, `addPlatform(..., { dim })`), the sign (`SIGN_X`, `setView`) |
| `src/shell/gym-stage.js`, `gym-tags.js` (new), `gym-shell.js`, `gym-social-shell.js` | the stage shows the empty pedestal and reports the pedestals; the painter turns that into custom properties; the shell wires Spotlight, `quickMatch` and the column's layout class |
| `index.html`, `tools/preview/scenes/gym.js` | the skeleton's Spotlight and column; `show=spotlight`, `spotlight-record` and `quickmatch` |

Measured on the real page (software rendering; the hero from `window.cageRivalsShell.gymLook()`, the DOM boxes from `getBoundingClientRect`, the layout shift from a `layout-shift` observer from the first paint to the rest state, 3 to 4 minutes per size; one fighter, camera at rest):

| | hero as seen | bar | card (w x h) | FIGHT (w x h, type) | Spotlight | column | plate | layout shift | page scroll |
|---|---|---|---|---|---|---|---|---|---|
| high 1920x1080 | 75.2 % | 64.8 | 388.8 x 332.3 | 363 x 92.9, 45.4 px | 388.8 x 124.9 | 367 | 367 x 58, centred 11 px right of the middle | 0 | none |
| medium 1366x768 | 73.4 % | 46.1 | 276.5 x 247.4 | 257.6 x 66, 32.3 px | 276.5 x 90 | 300 | 264 x 44, 12 px left | 0 | none |
| lite 844x390 | 74.6 % | 44 | 220 x 210 | 202 x 52, 24 px | absent | drawer | docked column, 248 wide | 0 | none |
| medium 390x844 | 47.9 % of the view | 96 | 390 x 217 (the sheet) | 374 x 60, 24 px | absent | sheet | docked row | 0 | none |

Correction (repair, 9.13): the "layout shift 0" column above is the first paint to rest only. A pass over a loop of tabs (Gym, Customize, Shop, Social, Gym) found a shift of 0.003 on 5 of 18 tab changes at 1366x768 and twice at 1920x1080, all in `.cr-party-slot.cr-party-empty`: the invite tag's `top` and `bottom` changed with the `no-ghost` class, which toggles while the camera moves. The words "by transform only" in D95, in `gym-tags.js` and in the test of the same name were true of the plate and the partner's tag and not of slot 2; D102 fixes the CSS and the claim.

The hero was 75.3, 72.6, 74.7 and 48.6 percent before the step (9.11): the card and the column take the width and the tags take no height, so he is as large or larger, and the portrait phone lost 0.7 point to the 8 px that FIGHT gained. The card is 20.3 and 20.2 percent of the width at 1920 and 1366 and FIGHT 8.6 percent of the height at both (a test computes it from the tokens). `[gym]` lines on the page: high 51 draw calls and 32,140 triangles (49 and 31,980 before), medium 38 and 32,128 (36 and 31,968), lite at 844x390 33 and 30,568 (unchanged: no pedestal on a phone), medium at 390x844 22 (23). The empty pedestal is the two draw calls; every tier is far under the budgets of 6.5. Console: no error, no warning, no failed request, no external request at any of the four sizes.

The pair, with the column open (the real two-tab flow): 60.6 percent of the view at 1920x1080 and 57.1 at 1366x768 (the two fighters need 2.6 m of the 750 to 1130 px between the card and the column). The plate and the Ready button stand under the hero's pedestal, the partner's tag under his, the party menu on it; none touches the column.

Deviations from the plan's step V3:

1. The Quick Match row is built but not drawn (D96): the contract has neither the flag nor `service.matchmaking`. (V4 gave the contract both and drew the row, D105.)
2. The party is docked on a phone (D95, D100): there is no room beside the hero in 390 px, and a pedestal with a tag there would make the pair smaller than it is.
3. Spotlight needs 900 x 620 (D94). The plan did not say; a phone has no room for a card above the hero.
4. The bar stays at 0.88 (D91), not clearer: rule 3 and the contrast test.
5. The friends column cannot be closed from 1366 px (D97): a column the player can close would be a drawer again.
6. The "dropdown or segmented list" of the plan is a list of rows on a tablet and up and a segmented control on a phone: rows show the line under each mode, which a dropdown would hide.

Open issues:

1. A pair is smaller with the column open (57 to 61 percent, D100). A narrower column, or a pair that stands closer than 1.8 m, would help; the second is a gameplay-adjacent number (`PARTNER_X`) that tests pin.
2. The "FIGHT NIGHT" sign is behind the partner's shoulder when a pair stands apart.
3. The Social tab at 1366x768 has no room for an empty pedestal beside the hero (the panel is 560 px wide), so the invite tag stands beside the plate or is hidden (`no-ghost`, `no-room`); the friends rows have Invite buttons.
4. Larger text: read on screenshots at 1920x1080 (Large and Larger), 1366x768, 844x390 and 390x844. Names are cut with an ellipsis on the plate and the tags at Larger text on a phone (a docked plate is 248 px), as before the step; a phone held upright at Larger text keeps its two-row bar and cuts the last tab (SOCIAL) in the strip, which scrolls.
5. The step found one bug by looking at it, not by a test: the page measured the invite tag's width with the first `.cr-party-slot2` it found, the Social tab's hidden copy (fixed, `gym-shell.js`; the painter's side is tested, the page's selector is read on the Larger-text screenshot).
6. Not measurable here: frame rate, the feel of the press on FIGHT, how the card and the tags read on a real display. Those need the operator's Mac pass.

Tests: `node --test tools/tests/*.test.mjs` is 1353 tests, 1353 pass, 0 fail, 223 s (1288 before the step; added `gym-layout.test.mjs` 22 tests that evaluate the real tokens at five window sizes and pin the media queries, the transform-only moves and the removed literals, `gym-spotlight.test.mjs` 7, `gym-tags.test.mjs` 11, to `ui-gym.test.mjs` the mode card, Spotlight and the float and dock words, to `ui-social.test.mjs` the column, to `gym-stage-party.test.mjs` the empty pedestal and the report of the pedestals, to `gym-room.test.mjs` the dim materials and the sign; the `ui-gym` snapshot is rewritten for the new DOM). Mutation checks, 25 of 25 caught: the unit's formula, FIGHT half as tall, the card a tenth of the width, the sheet's literal back, the plate moved by margin and not transform, the two media queries overlapping, the column's query different in script, a closable column, the handle drawn beside the column, a column that takes no room, a resize saved as the player's choice, Spotlight choosing the dearest or an owned item or an empty record, Quick Match drawn without the option, a button for a card with no target, floating tags counted in the stack, the painter writing every frame or not rounding or never choosing the left, the empty pedestal ignoring the free width, staying with a partner, shown on a phone or as bright as his, and the sign never moved for a tall window.

What I Read (screenshots, `gym-v2-3-shots` in the report's folder): `g1-high-1920x1080.png`, `g1-medium-1366x768.png`, `g1-lite-844x390.png`, `g1-medium-390x844.png` (the final four), `f1-gym-lite-1024x768.png`, `c1-gym-medium-1280x720.png`, the tabs `c1-customize-medium-1366x768.png`, `c1-shop-medium-1366x768.png`, `h1-customize-lite-844x390.png`, `h1-shop-lite-844x390.png`, `h1-customize-medium-390x844.png`, `h1-social-lite-844x390.png`, `j1-social-medium-1366x768.png`, Large and Larger text `j1-large-high-1920x1080.png`, `j1-larger-high-1920x1080.png`, `j1-larger-medium-1366x768.png`, `f2-larger-lite-844x390.png`, `f2-larger-medium-390x844.png`, and the pairs `d1-party-high-1920x1080.png` and `i1-party-medium-1366x768.png`, against `da4f4326-image.png`. Like the reference: the hero is centred, the largest thing on the screen (75 percent of the height at 1920) and stands on a lit platform in front of a night skyline and a moon; a big yellow action block sits in a mode card at the bottom left and a feature card at the top left; a pedestal with a "+" tag stands beside him where the reference puts its party pods; a tab bar runs along the top and a friends list stands at the right. Not like the reference: the skyline, the moon and the platform are drawn from primitives and read as stylised; the reference's emotes, level and Back, Chat and Emote buttons are not in this step; the reference has three empty pods and the party here has two slots.


### 9.13 Lobby v2 step V3 repair

Branch `arena/11-gym-hub`, on top of the V3 build (9.12). Five findings from the skeptic and the visual reviewer, each fixed in a small commit with a test where the defect can be tested: the invite tag's layout shift (D102), no sky over the hero (D101), the empty friends column (D102), the orphan Match options label and the floating invite tag (D103), the clipped name and the "You" box on a phone (D104). No gameplay-owned folder is touched, no new dependency, no new asset; `src/main.js` is not touched.

| File | Change |
|---|---|
| `src/arena/gym/gym-camera.js` | `freeRect(..., head)`, `heroBand` and `fitPose` keep `rect.head` under the bar; `SOLO_AIR` 5 px for a lone hero |
| `src/ui/gym.js` | `HEAD_AIR` (3.2 percent, 2.2 on a sheet) in `insets()`; `FOOT_AIR` 12, 8 and 24 px, heights only |
| `src/shell/gym-stage.js`, `gym-tags.js`, `src/arena/gym/gym-room.js` | the stage interpolates `head`; the ghost tag's foot is `TAG_GAP` over the pedestal's rim (`GHOST.tagHeight` removed); the painter's header says what is anchored |
| `src/ui/gym-social.css` | slot 2 anchored once, `--cr-tag-row-y`, the party layer a size container; the column as tall as its content; slot 1 as an avatar and YOU |
| `src/ui/gym.css` | the reserved row at the mode row's height, Match options as a disclosure; the chip without the record at 900 px or less and wider names; the skeleton column as a card |
| `tools/preview/shift-loop.cjs` (new) | the real page through a tab loop under a layout-shift observer, with the tag's layout position sampled on every frame; exit status 1 on a shift above 0.0005 or more than one position |
| `tools/tests/` | `gym-layout.test.mjs` (the one anchor, the column, Match options, slot 1, the chip), `gym-camera.test.mjs` (headroom at the real insets at four sizes), `gym-stage-party.test.mjs` (the tag's gap and centring), `ui-gym.test.mjs` (the new insets) |

Measured on the real page (software rendering; the hero from `gymLook()`, boxes from `getBoundingClientRect`):

| | hero as seen | hair under the bar | platform over the stack | invite tag over the pedestal | column |
|---|---|---|---|---|---|
| high 1920x1080 | 73.4 % | 41.2 px (3.8 %) | 14.5 px | 9.8 px, centred | 76.7 to 367.6 (a card; was to the foot) |
| medium 1366x768 | 72.3 % | 31.6 px (4.1 %) | 14.5 px | 10.1 px, centred | 54.5 to 355.7 (a card; was to the foot) |
| lite 844x390 | 73.5 % | 15.9 px (4.1 %) | beside him | docked | drawer |
| medium 390x844 | 45.9 % of the view (was 48.6) | 23.5 px (2.8 %, was 2 to 8) | over the sheet | docked | sheet |

Before the repair the hair stood 0 to 5 px under the bar (a measured 5.0, 5.0 and 5.0 px of the model at 1920, 1366 and 844; 0 to 4 px read on 3x crops), the hero was 75.2, 73.4 and 74.6 percent, and the invite tag stood 18 to 40 px over its pedestal.

Layout shift: `tools/preview/shift-loop.cjs 9811 1366 768 medium 2` (two loops of Customize, Shop, Social, Gym) reads no shift that no click caused and one layout position of the tag (`0,683`) over 309 samples on the new build; on the build before the repair, the same loop samples two positions (`0,683` and `716,683`, 187 and 158 samples) whether or not the observer happened to see a shift (it did not in that run, and did in the probe that logged the class changes: 0.0033 with the tag moving from y 716 to 448). The same loop on the final build reads no shift and one tag position at 1920x1080 high (8 changes, `0,960`, 106 samples), 844x390 lite (8 changes, `0,128`, 632 samples) and 390x844 medium (4 changes, `0,0`, 149 samples). The shift is timing-dependent (the class toggles when the camera's move crosses the pedestal's margin), so the check is the layout position, which is deterministic.

Deviations and what is not fixed:

1. A phone held upright loses 2.7 points of hero (48.6 to 45.9 percent of the view) for 19 to 23 px of sky (2.2 percent asked, 2.8 read); the landscape sizes keep 72 percent or more.
2. At 1366x768 the hero is 72.3 percent: 0.3 over the floor, and the real page reads up to 1.1 point under the camera model, so the number moves with the bounce of his guard (the model says 73.4).
3. The record is not drawn on a phone (900 px wide or less): the chip's name for a screen reader and Career carry it, and Spotlight is absent there. A player on a phone sees the record only in Career.
4. The friends card with no friends is still about a quarter of the height at 1366x768 (300 px): the header, the add field with its two reserved lines of words (D75) and the empty-state paragraph. The part under it is the night, as asked; a smaller card would need the reserved lines to go.
5. The Social tab's tab strip is clipped at 768x1024 as before (SOCIAL cut): the wider name takes about 60 px of the strip's room, which scrolls.
6. The page's `no-ghost` and `no-room` classes still toggle with the camera (the tag then stands beside the plate or is hidden); only the box no longer moves. A hidden tag is `visibility: hidden`, which is not a shift.

Tests: `node --test tools/tests/*.test.mjs` is 1364 tests, 1364 pass, 0 fail, 222 s (1353 before the repair): `gym-layout.test.mjs` 4 new (the one anchor, Match options, slot 1, the chip) and the transform-only test strengthened, `gym-camera.test.mjs` 7 new (headroom at the real insets at four sizes, `freeRect` and `heroBand` with `head`, the portrait phone, the defect before), `ui-gym.test.mjs` the new `insets()` numbers, `gym-stage-party.test.mjs` the tag's gap and centring. A mutation check by hand: putting `top: auto; bottom: var(--cr-row-bottom)` back in the `no-ghost` rule fails the anchor test.

What I Read (screenshots, `gym-v2-3r-shots` in the report's folder): `e1-high-1920x1080.png`, `e1-medium-1366x768.png`, `e1-lite-844x390.png`, `e1-medium-390x844.png` (the final four, against `da4f4326-image.png` and against `a0-*` from before the repair), `c1-larger-lite-844x390.png` and `c1-larger-medium-390x844.png` (Larger text), `c1-lite-768x1024.png` and `c0-lite-768x1024.png` (a tablet, after and before), `f1-social-medium-1366x768.png`, `f1-customize-lite-844x390.png` and `f1-party2-medium-1366x768.png` (a pair, the partner's tag in its row). Against the reference: the hero now has sky over his head and stands in the scene; the friends are a card at the edge and the skyline and moon show under it; the mode card reads as three even rows and a block; the invite tag and its pedestal read as one slot. Still not like it: the procedural skyline and platform read stylised, and the reference's friends are a presence strip with avatars, not a form.

### 9.14 Lobby v2 step V4 as built

Quick Match: the service side (8.9), the card and the panel (D109), the fallback and what ends a search (D108, D110), the quick room's way out and its result (D111). Decisions D105 to D114. No gameplay-owned folder, no new dependency, no new asset.

| Part | Where |
|---|---|
| Contract and constants | `src/services/contract.js` (`MatchmakingApi`, `MatchmakingState`, `Room.mode`, `NO_OPPONENT`, `GymServiceParts.matchmaking`), `src/services/config.js` (`QUICK_MATCH_FALLBACK_SECONDS`, `QUICK_MATCH_GIVE_UP_SECONDS`) |
| The fake | `src/services/fake/matchmaking.js` (new), `presence.js` (the queue in the heartbeat), `room-authority.js` (`createRoom` mode, `casualWantsStart`, `casualStart`, history mode), `fake-service.js` (the namespace, `makeRoom`, `scheduleCasual`, the guards on `create` and `join`, presence word, party attach) |
| The card | `src/ui/gym.js` (`setQuick`, `onQuickCancel`, `quickStatus`, the locks), `gym.css` (the row, the panel, the compact card's three segments, the z-order), `tools/preview/scenes/gym.js` (`show=searching`, `found`, `sparring`) |
| The wiring | `src/shell/gym-quick-shell.js` (new), `gym-shell.js` (`quick`, the `sparring` callback, Escape), `online-match.js` (casual exits, `findAnother`, `leaving`), `src/ui/result.js` (`online.casual`, `onFindAnother`), `src/main.js` (13 lines, 9.3) |
| Tests | `matchmaking.test.mjs` (new, 27), `gym-quick-shell.test.mjs` (new, 11), `ui-result-casual.test.mjs` (new, 6), `online-match.test.mjs` (+9), `ui-gym.test.mjs` (+9 and the snapshot), `gym-contrast.test.mjs` (+1), `gym-layout.test.mjs` (+1 and the skeleton's three rows), `inventory.test.mjs` (the capability) |

Measured on the real page, software GL, hero from `gymLook()`, boxes from `getBoundingClientRect` (`gymv24-real.cjs shots`):

| | hero idle / searching | card | FIGHT | search row | panel | Spotlight | `[gym]` draw calls, triangles | page scroll |
|---|---|---|---|---|---|---|---|---|
| high 1920x1080 | 74.4 / 74.0 % | 389 x 414 | 363 x 93 | 363 x 67 | 389 x 214 | 389 x 125 | 51, 32,140 | none |
| medium 1366x768 | 72.4 / 72.2 % | 276 x 303 | 258 x 66 | 258 x 48 | 276 x 207 | 276 x 90 | 38, 32,128 | none |
| lite 844x390 | 73.5 / 73.4 % | 220 x 210 | 202 x 52 | 202 x 44 | 300 x 100 | absent | 33, 30,568 | none |
| medium 390x844 | 46.5 / 46.4 % of the view | 390 x 217 | 374 x 60 | 374 x 44 | 374 x 171 | absent | 22, 31,366 | none |

The hero did not change (V3 repair: 73.4, 72.3, 73.5, 45.9 percent), and the card, FIGHT and Spotlight are the same boxes while a search runs. The card grew by a row (1920: 332 to 414 px, 1366: 247 to 303), which the stage does not mind (it reads the rail's right edge only). Layout shift outside input on the Gym: none at the four sizes (`PerformanceObserver` from first paint, a search, Escape). The panel's box was the same (top, height) from Searching to Match found on two pages (276 x 207 at 1366, 300 x 100 at 844), after the first build moved it by 0.003 (D109). Console: no error, warning, failed request or external request in any run (the FBX loader and canvas read-back warnings a fight prints, which no Gym screen prints, are filtered and listed by the script).

Two pages of one browser context (`gymv24-real.cjs pair`, 1366x768 medium and 844x390 lite, one played to the end): both default to Quick Match with FIGHT focused; A presses Enter, the row reads "Searching 0:01", FIGHT reads Searching and is locked, Cancel has focus, the panel has the one-tab hint and the honesty line, no room exists; B presses FIGHT; both pages show "Match found: Name" with each other's name; both are in one room of mode `casual` (the same code), the fight starts on both with no walkout, `landing` was `gym` on both the whole time (the lobby never opened), and no room chip showed. At 844x390 the match was played: A "YOU LOSE", B "YOU WIN", both result panels have Rematch, Find another opponent and Back to Gym, both histories hold the match as `casual`, the wallet has one `casual` entry (both tabs share one wallet in a browser and the request id is the match id, so it paid once), the notes are the honest ones ("Your result is the room result. No netcode yet: Mara Vale was played by the CPU on your screen." and "The host's result counts. Your screen showed the CPU standing in for Kai Storm, so it may have ended differently."). A pressed Find another opponent and was in the Gym searching again with no room; B's Rematch was closed with "A rematch needs both players in the room."; B pressed Back to Gym, was out of the room on Quick Match, pressed Enter, and both were in a new `casual` room (a different code). One page alone (`alone`, 844x390 lite, played to the end): the clock ran, the hint showed, and the CPU was chosen 8.1 and 8.0 seconds after FIGHT (two runs; the fight began at the same moment), no room was made, the HUD bar, the scorebug and the result card say "Sparring partner (CPU)" (cut to "SPARRING PARTNE..." in the scorebug and the result card at 844 wide), the buttons are the offline ones, the wallet entry and the record are `offline`. A page closed while searching leaves the queue at once (`close`: the other page saw nobody else searching within a second; the Node test is `a tab that is closed leaves the queue at once`). A party invite accepted and a room link while searching were tested through the service in Node, not in a browser.

Mutation checks: `gymv24-mutate.py` makes 50 changes, one at a time, to the new code and the tests that cover it (`gym-v2-4-mutations.log` in the report's folder): 44 are caught by a named test file. Six are not and cannot be, because the code they remove is checked twice: the version compared in the queue (the younger tab also refuses another version), a partner in the party on the accepting side (`find` and the party subscription already end it), a tab of the same person in the queue (the accepting side refuses it), a younger tab that is already pairing (reachable only when two elders offer at once, which the order of the queue prevents), the status check in the fallback timer (the Match found state clears the timer first), and the room left again after a fight that cannot load (the room's own snapshot sends the page to the Gym too). The first run of the checks found five tests that let a change through (the youngest of three left out, two tabs of one person, a tab that refused being left alone, a quick room closed under a page, the lobby words in the other page's message, and the numbers 8 and 120); they are in the commit that says so.

Tests: `node --test tools/tests/*.test.mjs` is 1428 tests, 1428 pass, 0 fail, 224 s (1364 before the step: `matchmaking.test.mjs` 27, `gym-quick-shell.test.mjs` 11, `ui-result-casual.test.mjs` 6, `online-match.test.mjs` +9, `ui-gym.test.mjs` +9, `gym-contrast.test.mjs` +1, `gym-layout.test.mjs` +1)..

Screenshots I Read (`gym-v2-4-shots` in the report's folder): `v4-idle-shots-high-1920x1080.png`, `v4-searching-shots-high-1920x1080.png` and the same at medium 1366x768, lite 844x390 and medium 390x844 (the final four, against `da4f4326-image.png`: hero centred and the largest thing, a gold FIGHT block in a mode card at the bottom left with Quick Match first, Spotlight at the top left, the search panel between them, friends at the right, a tab bar on top); `v4-a-found-pair-medium-1366x768.png`, `v4-a-searching-pair-medium-1366x768.png`, `v4-a-fight-pair-lite-844x390.png` ("Waiting for Mara Vale..."), `v4-a-result-pair-lite-844x390.png`, `v4-alone-searching-alone-lite-844x390.png`, `v4-alone-sparring-alone-lite-844x390.png`, `v4-alone-fight-alone-lite-844x390.png`, `v4-alone-result-alone-lite-844x390.png`; preview states `p-searching-1366x768.png`, `p-searching-844x390.png`, `p-found-390x844.png`.

Deviations from the plan:

1. FIGHT is not `aria-busy` while searching (the plan said "FIGHT shows busy"): it is locked, reads Searching or Starting and has no spinner (D109), because the spinner moved when the label changed width.
2. The state has `error` and `notice` beyond the proposal on issue 23 (D105). A follow-up comment is needed there.
3. "Auto-ready" is `casualStart` setting the flags itself at the start, not a ready beforehand, and `scheduleCasual` is a sibling of `schedulePractice`, not a reuse of it (the practice partner readies in the lobby, which a quick room does not have).
4. A quick match has the room defaults for rounds (3) and walkouts off, not the setup menu's Rounds (D107).
5. A search in Practice from Match options, the hub or a fight is cancelled by the Gym being hidden (D110), not by a hook in `startOfflineFight`, which would have cost `main.js` lines.
6. The name "Sparring partner (CPU)" is cut to "SPARRING PARTNE..." in the scorebug and in the result card at 844 px wide; the HUD bar shows it whole.
7. `main.js` is 82 added lines against the step 1 base (13 in this step), over the 60 of 9.3 as it has been since step 5 (9.3).

Open issues:

1. The first lines of the fight HUD move at the start of an online fight, which a quick match uses: `DIV.cr-hud-notice` (the loading line with the honesty line, then "Waiting for ...") shifted 0.0087 at 1366x768 and the bottom of the HUD 0.04 at 844x390 (the loading text wraps to two lines and then one). It is in `hud.js` and the online loading text, it is the same for a private room, and it is not in the Gym; V4 did not change it.
2. (Fixed in 9.15, D116.) In Quick Match the reserved row of the card was empty, so there was a gap above FIGHT in the default mode.
3. No "Searching" presence word for friends (D114), no queue for a party of two, no Ranked.
4. A reload in the "Match found" moment loses the pairing (the other tab is told and goes to the CPU); a reload during a quick match is the existing orphan path (the host's page gives the match up as a forfeit).
5. Honesty: until issue 21 carries real fights, a paired room is two tabs each fighting a CPU. The wording on the panels and the result is the lobby's (`HONESTY_LINE`) and needs the operator's decision before a relay.
6. Not measurable here: frame rate, the feel of the search, a real display, the second tab on a real phone (the operator's Mac pass).

### 9.15 Lobby v2 step V4 repair

Four blocking findings of the skeptic and the visual reviewer on Quick Match, each fixed in a small commit with a test where the defect can be tested: the search at Larger text on a phone held sideways (D115), the panel over the fighter on a phone held upright (D115), the friends column as a flat box (D117) and the empty row above FIGHT (D116). No gameplay-owned folder, no new dependency, no new asset. `src/main.js` is not touched (82 added and 157 removed against the step 1 base, as before).

| Finding | Before (measured on the real page) | After |
|---|---|---|
| 1. 844 x 390, Larger (1.4): FIGHT label | SEARCHING 219 px in a 200 px block | 200 in 200 (0.84 of the size, 0.06 em spacing) |
| 1. same: the row | "SEARC..." | word and clock on two lines, 102 in 102 |
| 1. same: the panel | 300 x 10 px, content 181 | 329 x 159 at y 52, content 157 in 157, whole honesty line |
| 1. 844 x 390, Large (1.2) | panel 104 px for 136 of content (the honesty line cut), SEARCHING 202 in 200 | panel 329 x 117 at y 101, content 115 in 115, SEARCHING 200 in 200 |
| 2. 390 x 844 panel | 374 x 171 at y 450 to 620, over the shins, feet and platform | 374 x 114 at y 567 to 681 (Large 107, Larger 145 at y 536), the platform and both feet in full view; the name plate stands at 570 (544 at Larger) |
| 3. friends column | 365 x 290 at 1920, 300 x 300 at 1366 | 367 x 120 at 1920, 300 x 112 at 1366 (372 x 128 at 1.4); a friend: 300 x 208, nothing above the list moves |
| 4. reserved row, Quick Match idle | an empty band of 95 px at 1920, 55 at 1366, 50 at 844, 60 at 390 | the quiet line fills it: 363 x 67, 258 x 48, 202 x 44, 374 x 44, the same box as the Searching row |

The hero did not change at any size (idle against searching: 74.1 and 74.0 percent at 1920, 72.0 and 72.9 at 1366, 72.8 and 73.5 at 844, 46.5 and 46.3 at 390, the differences being the idle loop's breath, as in V4; the stage reads only the card's right edge). The card, FIGHT and the friends tile are the same boxes from idle to searching at every size, and Spotlight too, except at Large and Larger on a window up to 820 px high where a search does not draw it (D115). Layout shift outside input on the real page: none at the four sizes, at Large and at Larger; with two tabs a friend arriving moved nothing of the column (a first build moved the head 24 px, D117), and the only shift left is the party slot's own text width, `cr-party-long`, 0.00005, which the party slot has had since V3. Console: no error, warning, failed or external request in any run.

The checks of the script `gymv24r.cjs` (in the report's folder) compare `scrollWidth` and `scrollHeight` with the client size of FIGHT, the row's words, Cancel and the panel, that the panel stays inside the window and (upright) starts below the platform, that the friends tile is 130 px or less where it is a column, and that the idle row is the reserved row's box; all pass at 1920 x 1080 high, 1366 x 768 medium, 844 x 390 lite and 390 x 844 medium at Normal, Large and Larger, and at 1280 x 720 Larger.

Tests: `node --test tools/tests/*.test.mjs` is 1438 tests, 1438 pass, 0 fail, 216 s (1428 before the repair): `gym-layout.test.mjs` +3 (the rules of D115: the label and the row's words, the pull over the strip or the rows with the numbers the margin counts, Spotlight), `ui-social.test.mjs` +4 (the column is small with nobody and not with a friend, a request or an invite, and not before the first snapshot; the field's description and the empty line keep their words; "No friends yet." is said in the message line and gives it up; the style sheet's rules are the column's only), `ui-gym.test.mjs` +2 and the snapshot (the reserved row is never blank, the seconds are the config's), `gym-quick-shell.test.mjs` the new line. Mutation checks (`gymv24r-mutate.py`): 16 changes to the sources, 15 caught; the one that survived writes the 8 seconds out instead of reading them from the config (the same value, so no test can tell).

Screenshots I Read (`gym-v2-4r-shots` in the report's folder, `e1` is the final run): `r-idle-` and `r-searching-` at `high-1920x1080`, `medium-1366x768`, `lite-844x390` and `medium-390x844` (Normal), at `lite-844x390-large`, `lite-844x390-larger`, `medium-390x844-large`, `medium-390x844-larger`, `medium-1366x768-large`, `medium-1366x768-larger`, `lite-667x375-larger`, and `r-friends-with-lite-1366x768.png`, against `da4f4326-image.png` and against the V4 shots. Compared with the reference: the hero is centred and the largest thing, the lit platform is in view while a search runs at every size, FIGHT is the one gold block and everything else is quiet (the friends tile is a small presence strip like the reference's, not a form), the card reads as one group from Quick Match to FIGHT. Not like it: the procedural look, and the panel's honesty line, which the reference has no counterpart for.

What is not fixed:

1. A phone of 667 x 375 (an old iPhone held sideways): at Larger the panel is 144 px for 204 of content, so the last line of the honesty text is below a scroll inside the panel; at Normal 93 for 98 and at Large 150 for 157. The panel is 260 px wide there (39 vw), and there is no room beside the fighter for more. The top bar at that size and Larger text is also cut ("[GY"), a step 2 finding.
2. The panel is the one thing over the mode strip or rows while a search runs on a short screen, so the chosen mode is not visible then (the Cancel row and FIGHT say what is under way). At Large on a phone held upright the tops of the name plate and the party slot show 10 px above the panel.
3. The panel's backing stays at 0.88 (rule 3 and `gym-contrast.test.mjs`): what makes the friends tile lighter is its size, not a thinner backing. It is as translucent as the handle tile.
4. "If nobody answers in 8 s, the CPU steps in." leaves "in." on a line of its own at 1366 x 768 Normal (a card 276 px wide).
5. Not measurable here: frame rate, a real display, a real phone; the operator's Mac pass.
