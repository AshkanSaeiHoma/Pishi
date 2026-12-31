// Lightweight persistent Windows open-window & AI-editor tracker (zero native C++ modules!).
// Emits { ledges, aiApp, aiFg } JSON lines with PID caching & backoff auto-restart.

const { spawn } = require('child_process');

class WindowTracker {
  constructor(scriptPath, excludePid, onUpdate, pollMs = 750) {
    this.scriptPath = scriptPath;
    this.excludePid = excludePid;
    this.onUpdate = onUpdate;
    this.pollMs = Math.max(250, Math.min(5000, Number(pollMs) || 750));
    this.proc = null;
    this.buffer = '';
    this.stderrBuf = '';
    this.running = false;
    this.desired = false;
    this.restartCount = 0;
    this.restartTimer = null;
  }

  start() {
    if (process.platform !== 'win32') return;
    this.desired = true;
    if (this.running) return;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this._spawn();
  }

  _spawn() {
    if (!this.desired || this.running) return;
    this.running = true;
    this.buffer = '';
    this.stderrBuf = '';

    this.proc = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        this.scriptPath,
        '-ExcludePid',
        String(this.excludePid),
        '-PollMs',
        String(this.pollMs),
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) continue;
        try {
          const parsed = JSON.parse(trimmed);
          this.restartCount = 0;
          if (Array.isArray(parsed)) {
            this.onUpdate({ ledges: parsed, aiApp: null, aiFg: false });
          } else {
            this.onUpdate({
              ledges: Array.isArray(parsed.ledges) ? parsed.ledges : [],
              aiApp: parsed.aiApp || null,
              aiFg: Boolean(parsed.aiFg),
            });
          }
        } catch (_) {}
      }
    });

    if (this.proc.stderr) {
      this.proc.stderr.setEncoding('utf8');
      this.proc.stderr.on('data', (chunk) => {
        this.stderrBuf = (this.stderrBuf + chunk).slice(-2048);
      });
    }

    this.proc.on('exit', (code) => {
      this.proc = null;
      this.running = false;
      if (this.desired) {
        const msg = this.stderrBuf.trim();
        if (msg) console.error('WindowTracker exited unexpectedly:', code, msg);
        const delayMs = Math.min(15000, 1000 * Math.pow(2, Math.min(this.restartCount, 4)));
        this.restartCount += 1;
        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          this._spawn();
        }, delayMs);
      }
    });

    this.proc.on('error', (err) => {
      console.error('WindowTracker spawn error:', err);
      this.proc = null;
      this.running = false;
    });
  }

  stop() {
    this.desired = false;
    this.running = false;
    this.restartCount = 0;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.proc) {
      try { this.proc.kill(); } catch (_) {}
      this.proc = null;
    }
  }
}

module.exports = { WindowTracker };
