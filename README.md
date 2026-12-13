# csTimer++

**100% offline** Manifest V3 browser extension for [csTimer](https://cstimer.net/) (Desktop Chrome / Edge / Brave & Android Kiwi / Mises Browser).
Zero external servers, zero telemetry, zero CDNs — all 3D WebGL rendering, solvers, reconstructions, and GIF/PNG exports run locally in your browser.
Supports **English, Russian, Spanish, and Japanese** (`EN / RU / ES / JA`).

<p align="center">
  <img src="docs/autorecon-preview.gif" alt="csTimer++ 3D Auto-Reconstruction Preview" width="720" />
</p>

---

## Download & Install / Скачать и установить

👉 **[Download latest release (`csTimer++-v1.3.0.zip`)](https://github.com/rudy-speedcuber/csTimer-plus-plus/releases/latest)**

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

### How to Update / Как обновиться
1. Download the new `csTimer++-vX.Y.Z.zip` from **[Releases](https://github.com/rudy-speedcuber/csTimer-plus-plus/releases/latest)**.
2. Extract it **over your existing folder** (replacing old files).
3. Go to `chrome://extensions` and click the **Reload (↻)** button on **csTimer++**.
   - *Your settings, Virtual Cube presets, inspection times, and gyro recordings are preserved automatically.*

---

## Key Features / Основные возможности

- **3D SmartCube & Gyroscope (`GAN`, `MoYu`, `QiYi / X-Man Design`, `GoCube`, `Giiker`)**
  - **GAN** (`Gen1 / Gen2 / Gen3 / Gen4 / GAN251Ui` — full bitwise gyro & battery).
  - **MoYu** (`WCU_MY3* / WCU_MY32* / WCU_MY33* / WCU_MY22* 2x2 / ^S*` — WeiLong V10 AI, Super WeiLong AI, WeiPo V5 AI 2x2 with `0xAC`/`0xAB` gyro & battery; plus classic `MHC` MoYu AI with `0x1004` gyro & V1 battery/state).
  - **QiYi / X-Man Design** (`QY-QYSC-A / QY-QYSC-S / XMD-TornadoV4-i` — X-Man Tornado V4 AI `0xCC` CRC-verified gyro, fixed MAC auto-inference, 11-slot move history, and instant battery updates).
  - **GoCube / Rubik's Connected / Giiker** (`GoCube` real-time gyro & battery, `Rubiks Connected`, `Giiker` / `Mi Smart` timeout-safe battery).
  - Custom offline Three.js WebGL 3D SmartCube with smooth gyro tracking, battery toolbar popup (synced with csTimer's active theme), configurable `Reset Gyro` / `Reset State` gestures, optional **Record inspection** gyro capture, optional **SmartCube scramble sound** (beep on wrong move / chime when scrambled), and opt-in yaw drift compensation.
  - **Gyroscope Stackmat Simulation**: arm on table (green LCD), lift to start, drop on table to stop — with configurable start/stop hold times and optional WCA `+2` penalty detection (1 HTM off solved).
- **CubeDB-Style 3D Auto-Reconstruction**
  - Interactive 3D playback (continuous 60fps recorded gyro replay or smooth inferred rotations), redesigned soft **Recog + Exec** timeline with smoothed TPS curve, **5 solving methods** (CFOP, Roux, ZZ EOLine/EOCross, ZB, Beginner's), Optimal Cross / X-Cross / FB / ZZ Advisors, **Mini-Coach Solve Insights**, Extra Moves & AUF analyzer, direct **Open in CubeDB** & **Open in Ao1K (`ao1k.com`)** links, **one-click Copy Text (Discord / Telegram)**, and **100% offline Share PNG & animated GIF89a export**.
- **`csTimer++` Scramble Category (right under `Input`)**
  - 12 color-neutral auto-stop trainers for SmartCube & Virtual Cube, configurable via csTimer's native **Scramble Options (`⚙`) Length** input:
    - **CFOP:** `Cross`, `X-Cross`, `XX-Cross`, `F2L`
    - **ZZ:** `EOLine`, `EOCross`, `ZZ F2L`
    - **Roux:** `First Block`, `F2B`, `Second Block`
    - **Beginner's:** `Daisy`, `First Layer`
- **Stats, Tools, Metronome & Local Auto-Backups**
  - Canonical **STM** (synced 1:1 with timer turns/TPS), **Fluency %**, real pre-solve **inspection time**, Custom Inspection Time (`1–600s`), **Include inspection in time**, **TPS Metronome** for Lookahead, Auto-tagging, **Algorithm Statistics**, and customizable **Options → Tools** visibility manager (all tools enabled by default).
  - **Automatic Local Session Backups** (compressed snapshots in `chrome.storage.local` with 1-click restore in Options → Global).
- **Virtual Cube Keybind Editor**
  - Full physical-key remapping (EN/RU layouts), `Space` binding, `Fw`/`Fw'`, `Rw/Lw/Uw/Dw/Fw` notation, `F`/`J` home-key highlights, and custom **Saved Presets**.
- **Full Export / Import Compatibility**
  - Exports all extension settings, presets, inspection times, and compact v3 gyro recordings inside standard csTimer exports — while remaining 100% compatible with vanilla csTimer even when the extension is disabled.

---

## License / Лицензия

Copyright © 2026 **rudy-speedcuber**

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see the [LICENSE](LICENSE) file for details.
You may use, study, and modify the code, **provided that** you preserve attribution/copyright notices and distribute any modified versions under the same **GPL-3.0** license with full source code.
