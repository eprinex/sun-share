import { THEMES, loadSettings, saveSettings } from "./theme";
import { getApiBase } from "./apiBase";
import { fetchInfo, getServerSettings, setServerPin } from "./shareApi";
import { nativeExtras, isElectron } from "./native";
import { pushLog } from "./eventLog";
import { showToast } from "./toast";
import { APP_VERSION } from "./version";

export class SettingsController {
  constructor(root: HTMLElement) {
    const settings = loadSettings();
    root.innerHTML = `
      <div class="card">
        <h3 class="card-title">🎨 Tema</h3>
        <div class="chip-row" id="set-themes"></div>
      </div>

      <div class="card">
        <h3 class="card-title">🔒 Paylaşım PIN’i</h3>
        <p class="lede tight">PIN koyulursa bu PC’ye gönderim/silme PIN ister. Telefonda bir kez girilir.</p>
        <div style="display:flex;gap:0.5rem">
          <input type="password" class="text-input" id="set-pin" inputmode="numeric" maxlength="12" placeholder="4-12 haneli PIN" />
          <button type="button" class="btn primary" id="set-pin-save">Kaydet</button>
        </div>
        <div class="btn-row">
          <button type="button" class="btn ghost btn-mini" id="set-pin-clear">PIN’i kaldır</button>
        </div>
        <div class="muted" id="set-pin-state">Durum okunuyor…</div>
      </div>

      <div class="card">
        <h3 class="card-title">📤 Gönderim</h3>
        <label class="field-label">
          Varsayılan paylaşım süresi
          <select id="set-ttl" class="target-select">
            <option value="3600">1 saat</option>
            <option value="86400">24 saat</option>
            <option value="604800">7 gün</option>
            <option value="0">Sınırsız</option>
          </select>
        </label>
        <div class="toggle-row">
          <div><div class="toggle-label">Fotoğrafları sıkıştır</div><div class="toggle-hint">Büyük fotoğraflar 2048px’e iner — çok daha hızlı</div></div>
          <label class="switch"><input type="checkbox" id="set-compress" /><span class="track"></span></label>
        </div>
        <div class="toggle-row">
          <div><div class="toggle-label">İndirince otomatik aç</div><div class="toggle-hint">Çekilen dosya hemen açılır</div></div>
          <label class="switch"><input type="checkbox" id="set-autoopen" /><span class="track"></span></label>
        </div>
        <div class="toggle-row">
          <div><div class="toggle-label">Bitti bildirimi</div><div class="toggle-hint">Gönderim/indirme bitince sistem bildirimi</div></div>
          <label class="switch"><input type="checkbox" id="set-notify" /><span class="track"></span></label>
        </div>
      </div>

      <div class="card" id="set-pc-card">
        <h3 class="card-title">💻 PC</h3>
        <div class="toggle-row" id="row-autostart">
          <div><div class="toggle-label">Oturum açılınca başlat</div><div class="toggle-hint">PC açılınca Sun-Share hazır olur</div></div>
          <label class="switch"><input type="checkbox" id="set-autostart" /><span class="track"></span></label>
        </div>
        <div class="toggle-row" id="row-tray">
          <div><div class="toggle-label">Kapatınca tepside kal</div><div class="toggle-hint">Pencere kapanır, paylaşım sürer</div></div>
          <label class="switch"><input type="checkbox" id="set-tray" /><span class="track"></span></label>
        </div>
        <div class="toggle-row">
          <div><div class="toggle-label">Pano takibi</div><div class="toggle-hint">Yeni kopyalama gelince “gönder” önerisi</div></div>
          <label class="switch"><input type="checkbox" id="set-clipwatch" /><span class="track"></span></label>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">ℹ️ Sürüm</h3>
        <div class="muted" id="set-version">Uygulama v${APP_VERSION}</div>
      </div>
    `;

    const themesRow = root.querySelector("#set-themes")!;
    for (const theme of Object.values(THEMES)) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `chip ${theme.name === settings.theme ? "active" : ""}`;
      chip.textContent = theme.label;
      chip.addEventListener("click", () => {
        saveSettings({ theme: theme.name });
        themesRow.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
      });
      themesRow.appendChild(chip);
    }

    const ttlEl = root.querySelector<HTMLSelectElement>("#set-ttl")!;
    ttlEl.value = String(settings.ttlSec);
    ttlEl.addEventListener("change", () => {
      saveSettings({ ttlSec: Number(ttlEl.value) });
      showToast("Süre kaydedildi");
    });

    bindToggle(root, "#set-compress", settings.compressPhotos, (v) => saveSettings({ compressPhotos: v }));
    bindToggle(root, "#set-autoopen", settings.autoOpen, (v) => saveSettings({ autoOpen: v }));
    bindToggle(root, "#set-notify", settings.notifyDone, (v) => saveSettings({ notifyDone: v }));
    bindToggle(root, "#set-clipwatch", settings.watchClipboard, (v) => saveSettings({ watchClipboard: v }));

    const native = nativeExtras();
    if (!isElectron()) {
      root.querySelector("#row-autostart")?.classList.add("hidden");
      root.querySelector("#row-tray")?.classList.add("hidden");
    } else {
      const autoEl = root.querySelector<HTMLInputElement>("#set-autostart")!;
      autoEl.checked = settings.autoStart;
      void native.getAutoStart?.().then((on) => {
        autoEl.checked = Boolean(on);
      });
      autoEl.addEventListener("change", () => {
        void native.setAutoStart?.(autoEl.checked).then((on) => {
          saveSettings({ autoStart: Boolean(on) });
          showToast(on ? "Otomatik başlatma açık" : "Kapalı");
        });
      });
      bindToggle(root, "#set-tray", settings.closeToTray, (v) => {
        saveSettings({ closeToTray: v });
        void native.setCloseToTray?.(v);
      });
    }

    // PIN + sürüm: PC sunucusundan oku
    const pinState = root.querySelector<HTMLElement>("#set-pin-state")!;
    const base = getApiBase() || "http://127.0.0.1:8787";
    void getServerSettings(base)
      .then((s) => {
        pinState.textContent = s.pinRequired
          ? "PIN aktif — gönderim/silme korumalı"
          : "PIN yok — ağdaki herkes gönderebilir";
      })
      .catch(() => {
        pinState.textContent = "PC’ye ulaşılamadı";
      });

    root.querySelector("#set-pin-save")!.addEventListener("click", () => {
      void (async () => {
        const input = root.querySelector<HTMLInputElement>("#set-pin")!;
        const pin = input.value.trim();
        if (pin.length < 4) {
          showToast("PIN en az 4 hane");
          return;
        }
        try {
          const current = loadSettings().pin;
          await setServerPin(base, pin, current);
          saveSettings({ pin });
          pinState.textContent = "PIN aktif — gönderim/silme korumalı";
          pushLog("ok", "PIN ayarlandı");
          showToast("PIN kaydedildi");
          input.value = "";
        } catch (err) {
          showToast(err instanceof Error ? err.message : "PIN kaydedilemedi");
        }
      })();
    });

    root.querySelector("#set-pin-clear")!.addEventListener("click", () => {
      void (async () => {
        try {
          const current = loadSettings().pin;
          await setServerPin(base, "", current);
          saveSettings({ pin: "" });
          pinState.textContent = "PIN yok — ağdaki herkes gönderebilir";
          pushLog("info", "PIN kaldırıldı");
          showToast("PIN kaldırıldı");
        } catch (err) {
          showToast(err instanceof Error ? err.message : "Kaldırılamadı");
        }
      })();
    });

    void fetchInfo(base)
      .then((info) => {
        const el = root.querySelector<HTMLElement>("#set-version");
        if (!el) return;
        const serverV = info.version || "?";
        const fresh = serverV === APP_VERSION ? "güncel" : `PC v${serverV} — uygulamayı güncelle`;
        el.textContent = `Uygulama v${APP_VERSION} · PC v${serverV} · ${fresh}`;
      })
      .catch(() => undefined);
  }

  destroy(): void {
    /* noop */
  }
}

function bindToggle(
  root: HTMLElement,
  selector: string,
  initial: boolean,
  onChange: (v: boolean) => void,
): void {
  const el = root.querySelector<HTMLInputElement>(selector);
  if (!el) return;
  el.checked = initial;
  el.addEventListener("change", () => onChange(el.checked));
}
