# csTimer++

**100% offline** Manifest V3 browser extension for [csTimer](https://cstimer.net/) (Desktop Chrome / Edge / Brave & Android Kiwi / Mises Browser).
Everything runs locally in your browser — no external servers, no telemetry, no CDNs.
Supports **English, Russian, Spanish, and Japanese** (`EN / RU / ES / JA`).

<p align="center">
  <img src="docs/autorecon-preview.gif?raw=true" alt="csTimer++ 3D Auto-Reconstruction Preview" width="720" />
</p>

---

## Download & Install

**[Download latest release (`csTimer++-v1.6.0.zip`)](https://github.com/rudy-speedcuber/csTimer-plus-plus/releases/latest)**

### Desktop (Chrome / Edge / Brave)
1. Download `csTimer++-vX.Y.Z.zip` from **[Releases](https://github.com/rudy-speedcuber/csTimer-plus-plus/releases/latest)** and extract it into a permanent folder (e.g. `C:\csTimer++`).
2. Open `chrome://extensions` (or `edge://extensions`).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted folder.
5. Open or reload [cstimer.net](https://cstimer.net/).

### Android (Kiwi Browser / Mises Browser)
1. Download `csTimer++-vX.Y.Z.zip` from **[Releases](https://github.com/rudy-speedcuber/csTimer-plus-plus/releases/latest)**.
2. Open Extensions (`chrome://extensions` in Kiwi/Mises), enable **Developer mode**, and tap **+(from .zip/.crx/.user.js)** to install the `.zip` directly.
3. Open or reload [cstimer.net](https://cstimer.net/).

### How to Update
1. Download the new `csTimer++-vX.Y.Z.zip` from **[Releases](https://github.com/rudy-speedcuber/csTimer-plus-plus/releases/latest)**.
2. Extract it **over your existing folder** (replacing old files).
3. Go to `chrome://extensions` and click the **Reload (↻)** button on **csTimer++**.
   - *Your settings, Virtual Cube presets, inspection times, and gyro recordings are preserved automatically.*

---

## Key Features

- **3D SmartCube & Gyroscope Support**
  - Works with **GAN**, **MoYu** (WeiLong AI / Super WeiLong / RS3M AI / WeiPo V5 2x2), **QiYi / X-Man Design** (Tornado V4 AI), **GoCube**, **Rubik's Connected**, and **Giiker** smartcubes.
  - Smooth offline 3D WebGL cube with live gyroscope tracking, battery toolbar popup, quick `Reset Gyro` / `Reset State` gestures, optional scramble audio cues, and **Gyroscope Stackmat Simulation** (arm on table, lift to start, drop to stop, optional WCA `+2`).
- **3D Auto-Reconstruction & Interactive Editor**
  - Automatic 3D replay (with continuous recorded gyro or smooth inferred rotations) supporting **CFOP, Roux, ZZ, ZB, and Beginner's** methods.
  - Visual **Recog + Exec** timeline with TPS curve, ergonomic Optimal Cross / X-Cross / FB / ZZ Advisors (auto-picked inspection rotations & wide moves), **Mini-Coach Insights**, and an interactive **Recon Editor** (click rotations to auto-adjust following moves, Undo/Redo, and smart auto-fix suggestions).
  - Share solves with **Open in CubeDB**, **Open in Ao1K**, **Copy Text** (Discord / Telegram), and **offline PNG & animated GIF export**.
- **Built-in Trainers & Ergonomic 3×3 Scrambles**
  - 12 color-neutral auto-stop trainers right under `Input`: **Cross, X-Cross, XX-Cross, F2L** (CFOP), **EOLine, EOCross, ZZ F2L** (ZZ), **First Block, F2B, Second Block** (Roux), plus **Daisy** & **First Layer** (Beginner's).
  - Optional **Ergonomic 3×3 Scrambles** (Options → Scramble): keeps the exact WCA random-state cube distribution while choosing fingertrick-friendly sequences with far fewer awkward `B` / `D` moves.
- **Enhanced Stats, Tools & Virtual Cube**
  - Canonical **STM**, **Fluency %**, real pre-solve **inspection time**, custom inspection duration, automatic skip/X-Cross/Optimal Cross tagging, **Algorithm Statistics** (OLL/PLL/CMLL/COLL/ZBLL), and a customizable **Tools** menu.
  - Full **Virtual Cube Keybind Editor** with physical key remapping (EN/RU), wide moves, `Space` binding, and saved presets.
- **Automatic Local Backups & Safe Export / Import**
  - Automatic local session snapshots (plus an automatic safety backup before every Import) with confirmation diffs before restoring.
  - All extension settings, presets, recon edits, inspection times, and gyro recordings sync inside standard csTimer exports - while staying 100% compatible with vanilla csTimer.
- **Trash / Undo, Inspection Audio Coach & Cube Health**
  - **Trash / Undo deleted solves** restores accidentally deleted solves at their original position via a native dialog (up to 100 entries, per-session aware).
  - **Inspection Audio Coach** (optional) speaks custom warning times (default `8 12` seconds) with 100% offline voice clips 1-30 s and a WebAudio beep fallback.
  - **Cube Health / Diagnostics** shows battery history, connection counts, SmartCube packet/move/gap metrics, gyro rate, and environment info from Options -> Virtual & Bluetooth.

---

## License

Copyright © 2026 **rudy-speedcuber**

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see the [LICENSE](LICENSE) file for details.
You may use, study, and modify the code, **provided that** you preserve attribution/copyright notices and distribute any modified versions under the same **GPL-3.0** license with full source code.
