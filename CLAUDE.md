# Cage Rivals

Browser UFC-style fighting game built with three.js (no build step). Two people work on this repo, each with their own Claude. Follow every rule below in every session.

## Folder layout: always put files here

```
index.html                         game entry page (stays in the root)
src/                               all game code (.js modules)
assets/
  models/characters/male/          male fighter models (.fbx / .glb)
  models/characters/female/        female fighter models
  models/characters/killer/        masked / special fighters
  models/                          other 3D models: make a subfolder per kind (e.g. models/arena/, models/props/)
  textures/characters/             character skins, same base name as the model (Character_Male_34.png ↔ Character_Male_34.fbx)
  textures/                        other textures: subfolder per kind (e.g. textures/arena/)
  animations/                      animation clips (.fbx / .glb), one move per file
  audio/                           sound effects and music (.mp3 / .ogg / .wav)
  ui/                              menu, HUD and icon images
docs/                              design notes, plans, credits and licenses
tools/                             helper scripts for development (not loaded by the game)
```

### Sorting rules
- Every new file goes in the folder above that matches its type. Never leave files loose in the root or in `assets/`.
- If nothing fits, make a new **subfolder** inside the closest matching folder (e.g. `assets/models/props/`). Do not invent new top-level folders without asking the user.
- Names: models, textures and animations keep the `Character_Male_34` / `Kick_Roundhouse` style (PascalCase words joined by `_`). Code files in `src/` use lowercase-with-dashes: `src/fight-ai.js`.
- A texture lives in `assets/textures/...` and has the same base name as the model it belongs to.
- When you move or rename a file, use `git mv` and update every path in the code that points to it, then check the game still loads.
- When you add an asset someone else made, record where it came from and its license in `docs/CREDITS.md`.
- Before finishing a task, check `git status` for files in the wrong place and move them.

## Working together
- Start every session with `git pull --rebase`.
- One branch per task, named `<yourname>/<short-task>`. Open a pull request; never commit straight to `main`.
- Keep commits small and focused. Resolve merge conflicts; never throw away the other person's changes.
- Check open pull requests before starting big work so you don't both build the same thing.

## Security (non-negotiable)
- Never commit secrets: API keys, tokens, passwords, `.env` files, private keys. Check `git diff --staged` before every commit.
- This project uses **no MCP servers** and **no paid APIs**. Never add `.mcp.json`, MCP config or API keys.
- Personal Claude settings go in `.claude/settings.local.json` (git-ignored).
- Never force-push. Never rewrite `main`'s history.
- If a secret is ever committed, tell the user immediately: the key must be revoked, deleting the commit is not enough.
- Never download or run `.exe`, `.msi`, `.bat` or installer files from asset sites.
