const r=[{locale:"es",flag:"🇪🇸",labelKey:"language.spanish"},{locale:"fr",flag:"🇫🇷",labelKey:"language.french"},{locale:"en",flag:"🇬🇧",labelKey:"language.english"},{locale:"pt",flag:"🇵🇹",labelKey:"language.portuguese"}];function o(e,a,d){let g=null;e.innerHTML=`
    <section class="landing landing--language">
      <div class="city-backdrop" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
      <div class="landing__noise" aria-hidden="true"></div>
      <div class="language-card">
        <div class="brand-mark"><span>BB</span><small>1985</small></div>
        <p class="eyebrow" data-language-subtitle>${a.t("language.subtitle")}</p>
        <h1 data-language-title>${a.t("language.title")}</h1>
        <p class="language-card__prompt" data-language-prompt>${a.t("language.prompt")}</p>
        <div class="language-grid">
          ${r.map(({locale:t,flag:n,labelKey:s})=>`
                <button class="language-option" type="button" data-locale="${t}" aria-pressed="false">
                  <span class="language-option__flag" aria-hidden="true">${n}</span>
                  <span>${a.t(s)}</span>
                  <span class="language-option__check" aria-hidden="true">✓</span>
                </button>`).join("")}
        </div>
        <button class="button button--primary language-continue" type="button" data-continue disabled>
          ${a.t("language.continue")} <span aria-hidden="true">↗</span>
        </button>
      </div>
    </section>`;const l=e.querySelector("[data-continue]");e.querySelectorAll("[data-locale]").forEach(t=>{t.addEventListener("click",()=>{const n=t.dataset.locale;g=n,a.setLocale(n),e.querySelectorAll("[data-locale]").forEach(i=>{i.classList.toggle("is-selected",i===t),i.setAttribute("aria-pressed",String(i===t))});const s=e.querySelector("[data-language-title]"),u=e.querySelector("[data-language-subtitle]"),c=e.querySelector("[data-language-prompt]");s&&(s.textContent=a.t("language.title")),u&&(u.textContent=a.t("language.subtitle")),c&&(c.textContent=a.t("language.prompt")),l&&(l.disabled=!1,l.innerHTML=`${a.t("language.continue")} <span aria-hidden="true">↗</span>`)})}),l?.addEventListener("click",()=>{g&&d(g)})}export{o as mountLanguageScene};
