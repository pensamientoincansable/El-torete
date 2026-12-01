function i(e,t,n){e.querySelector(t)?.addEventListener("click",n)}function d(e,t,n,a){e.innerHTML=`
    <section class="landing landing--menu">
      <div class="city-backdrop" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
      <div class="landing__noise" aria-hidden="true"></div>
      <header class="menu-topbar">
        <div class="brand-mark brand-mark--small"><span>BB</span><small>1985</small></div>
        <div class="menu-topbar__right">
          <span class="signal-tag"><i></i>${t.t("menu.subtitle")}</span>
          <span class="menu-year">${t.t("menu.year")}</span>
        </div>
      </header>
      <main class="menu-layout">
        <section class="menu-hero">
          <p class="eyebrow menu-hero__eyebrow">${t.t("menu.kicker")}</p>
          <h1 class="menu-title">${t.t("menu.title")}<span class="menu-title__stamp">${t.t("menu.year")}</span></h1>
          <p class="menu-tagline">${t.t("menu.tagline")}</p>
          <p class="menu-description">${t.t("menu.startHelp")}</p>
          <div class="menu-actions">
            <button class="button button--primary menu-primary" type="button" data-menu-start>
              ${n?t.t("menu.continue"):t.t("menu.start")}
              <span class="button__arrow" aria-hidden="true">↗</span>
            </button>
            <button class="button button--ghost" type="button" data-menu-new>${t.t("menu.newGame")}</button>
          </div>
          <p class="menu-controls-hint"><span class="key-chip">W</span><span class="key-chip">A</span><span class="key-chip">S</span><span class="key-chip">D</span> ${t.t("menu.controlsHint")}</p>
        </section>
        <aside class="menu-sidecard">
          <div class="menu-sidecard__top"><span class="menu-sidecard__number">01—05</span><span class="status-dot"></span></div>
          <div class="sidecard-art" aria-hidden="true"><div class="sidecard-art__moon"></div><div class="sidecar"></div><div class="sidecard-art__road"></div></div>
          <p class="eyebrow">${t.t("game.location")}</p>
          <h2>${t.t("mission.1.title")}</h2>
          <p>${t.t("menu.continueHelp")}</p>
          <div class="sidecard-stats"><span><b>05</b><small>${t.t("game.chapter").replace("{number}","01")}</small></span><span><b>∞</b><small>${t.t("menu.subtitle")}</small></span></div>
        </aside>
      </main>
      <footer class="menu-footer">
        <span>${t.t("menu.footer")}</span>
        <nav class="menu-footer__nav" aria-label="${t.t("menu.settings")}">
          <button type="button" data-menu-slots>${t.t("menu.slots")}</button>
          <button type="button" data-menu-settings>${t.t("menu.settings")}</button>
          <button type="button" data-menu-credits>${t.t("credits.title")}</button>
        </nav>
      </footer>
      <div class="credits-layer" data-credits-layer hidden>
        <div class="dialog-card dialog-card--credits" role="dialog" aria-modal="true" aria-labelledby="credits-title">
          <span class="eyebrow">BB / 1985</span><h2 id="credits-title">${t.t("credits.title")}</h2>
          <p>${t.t("credits.body")}</p><button class="button button--primary" type="button" data-credits-close>${t.t("credits.close")}</button>
        </div>
      </div>
    </section>`,i(e,"[data-menu-start]",a.onStart),e.querySelector("[data-menu-new]")?.addEventListener("click",a.onNewGame),e.querySelector("[data-menu-slots]")?.addEventListener("click",a.onSlots),e.querySelector("[data-menu-settings]")?.addEventListener("click",a.onSettings);const s=e.querySelector("[data-credits-layer]");e.querySelector("[data-menu-credits]")?.addEventListener("click",()=>{s&&(s.hidden=!1)}),e.querySelector("[data-credits-close]")?.addEventListener("click",()=>{s&&(s.hidden=!0)})}export{d as mountMenuScene};
