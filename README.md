# Pro Guitar Tuner

A single-page vintage analog & chromatic **Guitar Tuner** web application built with vanilla HTML5, CSS3, SVG, Canvas, and the Web Audio API — zero build step required and ready to host directly on **GitHub Pages**.

## Features

- **Authentic Vintage Skeuomorphic Design**:
  - Backlit parchment analog cent meter (`-50` to `+50` cents with `1¢` ticks) and Breguet-ring needle with dynamic drop shadow.
  - Center 3D mahogany/rose-bronze dome housing a glowing circular 7/10-segment digital LCD (`C0`–`B7`, color-shifting smoothly from vermilion to amber to vivid emerald green when in tune).
  - Continuous 3D cylindrical **Note Wheel** drum that scrolls smoothly across semitones (`G · G# · A · A# · B`) with `10¢` ruler subdivisions.
  - Interactive rosewood fretboard with plain steel & wound bronze strings that physically vibrate when plucked or tuned, plus a built-in plucked guitar string reference synthesizer.
- **Studio-Grade Pitch Detection**:
  - FFT-accelerated exact **McLeod Pitch Method (MPM / NSDF)** with parabolic peak interpolation (`< 0.05¢` precision from `A0` 27.5 Hz up to `F6` 1400 Hz) and 5-frame median pick-transient filtering.
  - Disables browser `echoCancellation`, `noiseSuppression`, and `autoGainControl` so sustained guitar notes ring cleanly.
- **Smooth, Intuitive Needle & Wheel Physics**:
  - Adaptive second-order spring-damper needle dynamics (brisk tracking when turning tuning pegs, high-inertia stability near `0¢`).
  - **Auto Mode** (chromatic + smart string highlight) or **String-Lock Mode** (click any fretboard note pill to lock target & hear its reference pitch).
  - Built-in **Demo Mode** with a virtual tuning-peg slider to test-drive live DSP & needle physics without a microphone.
- **Custom Tunings & Calibration**:
  - 13 built-in presets (Standard, Drop D, Eb Standard, D Standard, Drop C, DADGAD, Open G, Open D, Open E, FACGCE, 7-String, 4-String Bass, Ukulele).
  - **Custom Tuning Builder** supporting **4 to 8 strings**, interactive per-string semitone steppers, quick shorthand notation (e.g. `DADGAD`, `FACGCE`, `D2 A2 D3 F#3 A3 D4`), `localStorage` persistence, and **shareable URL links** (`#tuning=...`).
  - Concert pitch `A4` calibration (`415–466 Hz`), Sharp (`♯`) / Flat (`♭`) display toggle, and adjustable microphone noise gate.

## Hosting on GitHub Pages

No build pipeline or dependencies are needed — all paths are relative and `.nojekyll` is included:

1. Push this directory to a GitHub repository:
   ```bash
   git init
   git add .
   git commit -m "Initial commit: Pro Guitar Tuner"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<repo-name>.git
   git push -u origin main
   ```
2. On GitHub, open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**, select **`main`** and **`/ (root)`**, and click **Save**.
4. Your tuner will be live over HTTPS (required by browsers for microphone access) at `https://<your-username>.github.io/<repo-name>/`.

## Running Locally

Serve the folder over `localhost` (browsers allow `getUserMedia` microphone access on `localhost` and `127.0.0.1`):

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser.
