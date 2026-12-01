function m(o,s,d,n,c,a){const i=s.getLocale(),p=t=>{const l=Math.floor(t/3600),e=Math.floor(t%3600/60);return`${String(l).padStart(2,"0")}:${String(e).padStart(2,"0")}`};o.innerHTML=`
    <section class="slots-screen">
      <div class="slots-header">
        <button class="icon-button" type="button" aria-label="${s.t("slots.back")}" data-slots-back>←</button>
        <div><p class="eyebrow">BB / ${s.t("ui.archiveStamp")}</p><h1>${s.t("slots.title")}</h1></div>
        <span class="slots-counter">03 <small>/ 03</small></span>
      </div>
      <div class="slots-grid">
        ${d.map((t,l)=>{const e=l+1,u=c?.slot===e,b=t?.updatedAt?new Intl.DateTimeFormat(i,{dateStyle:"short",timeStyle:"short"}).format(t.updatedAt):"";return`
              <article class="save-slot ${t?"save-slot--filled":"save-slot--empty"} ${u?"is-active":""}">
                <div class="save-slot__header"><span class="save-slot__index">${String(e).padStart(2,"0")}</span><span class="save-slot__status"><i></i>${t?s.t("slots.lastSaved",{date:b}):s.t("slots.empty")}</span></div>
                <div class="save-slot__body">
                  <span class="save-slot__chapter">${t?s.t("slots.chapter",{number:t.chapter}):s.t("slots.empty")}</span>
                  <h2>${t?s.t("mission."+Math.min(t.chapter,5)+".title"):s.t("slots.slot",{number:e})}</h2>
                  ${t?`<p>${s.t("slots.money",{amount:t.money.toLocaleString(i)})} <span>·</span> ${s.t("slots.playtime",{time:p(t.playTimeSeconds)})}</p>`:`<p>${s.t("menu.startHelp")}</p>`}
                </div>
                <div class="save-slot__actions">
                  <button class="button ${t?"button--primary":"button--ghost"}" type="button" data-slot="${e}">${t?s.t("slots.load"):s.t("slots.start")}</button>
                  ${c?`<button class="button button--ghost button--compact" type="button" data-save-slot="${e}">${s.t("slots.save")}</button>`:""}
                </div>
                ${u?`<span class="slot-active-tag">${s.t("slots.active")}</span>`:""}
              </article>`}).join("")}
      </div>
      <div class="slots-bottom">
        <article class="quick-save-card">
          <div><span class="eyebrow">BB / QUICK</span><h2>${s.t("slots.quick")}</h2><p>${n?s.t("slots.chapter",{number:n.chapter}):s.t("slots.empty")}</p></div>
          <div class="quick-save-card__actions">
            ${n?`<button class="button button--ghost" type="button" data-quick-load>${s.t("slots.load")}</button>`:""}
            ${c?`<button class="button button--primary" type="button" data-quick-save>${s.t("slots.save")}</button>`:""}
          </div>
        </article>
        <div class="slots-tools">
          <button class="button button--ghost" type="button" data-export ${c||n?"":"disabled"}>${s.t("slots.export")}</button>
          <button class="button button--ghost" type="button" data-import>${s.t("slots.import")}</button>
          <input class="visually-hidden" type="file" accept="application/json,.json" data-import-file>
        </div>
      </div>
      <footer class="slots-footer"><span>${s.t("slots.select")}</span><button class="button button--primary" type="button" data-slots-back>${s.t("slots.back")} <span aria-hidden="true">↗</span></button></footer>
    </section>`,o.querySelectorAll("[data-slots-back]").forEach(t=>{t.addEventListener("click",a.onBack)}),o.querySelectorAll("[data-slot]").forEach(t=>{t.addEventListener("click",()=>{const l=Number(t.dataset.slot);a.onChooseSlot(l,d[l-1]??null)})}),o.querySelectorAll("[data-save-slot]").forEach(t=>{t.addEventListener("click",()=>a.onSaveSlot(Number(t.dataset.saveSlot)))}),o.querySelector("[data-quick-load]")?.addEventListener("click",a.onQuickLoad),o.querySelector("[data-quick-save]")?.addEventListener("click",a.onQuickSave),o.querySelector("[data-export]")?.addEventListener("click",a.onExport);const r=o.querySelector("[data-import-file]");o.querySelector("[data-import]")?.addEventListener("click",()=>r?.click()),r?.addEventListener("change",()=>{const t=r.files?.[0];t&&a.onImport(t)})}export{m as mountSlotsScene};
