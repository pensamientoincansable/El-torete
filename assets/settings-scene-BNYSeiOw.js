import{d as k}from"./input-CASvhCNO.js";import{a as m}from"./index-8A6QssNl.js";const E=[{action:"moveForward",label:"settings.bindMoveForward"},{action:"moveBackward",label:"settings.bindMoveBackward"},{action:"moveLeft",label:"settings.bindMoveLeft"},{action:"moveRight",label:"settings.bindMoveRight"},{action:"interact",label:"settings.bindInteract"},{action:"steal",label:"settings.bindSteal"},{action:"run",label:"settings.bindRun"},{action:"jump",label:"settings.bindJump"},{action:"attack",label:"settings.bindAttack"},{action:"useItem",label:"settings.bindUseItem"}],L=[{locale:"es",labelKey:"language.spanish"},{locale:"fr",labelKey:"language.french"},{locale:"en",labelKey:"language.english"},{locale:"pt",labelKey:"language.portuguese"}];function K(i,t,c,p,g,l,o){let s={...c},u={...p},r=null,v=!1;const d=()=>{if(v)return;const e=t.t(`settings.preset.${l.preset}`);i.innerHTML=`
      <section class="settings-screen">
        <div class="settings-topbar">
          <button class="icon-button" type="button" aria-label="${t.t("settings.back")}" data-settings-back>←</button>
          <div><p class="eyebrow">BB / ${t.t("ui.systemStamp")}</p><h1>${t.t("settings.title")}</h1></div>
          <span class="settings-topbar__status"><i></i>${t.t("settings.saved")}</span>
        </div>
        <div class="settings-layout">
          <section class="settings-card settings-card--wide">
            <div class="settings-section-title"><span class="section-index">01</span><div><h2>${t.t("settings.graphics")}</h2><p>${t.t("settings.recommended",{preset:e,gpu:l.gpu})}</p></div></div>
            <div class="settings-grid settings-grid--two">
              ${b(t.t("settings.quality"),"preset",s.preset,[["auto",t.t("settings.preset.auto")],["low",t.t("settings.preset.low")],["medium",t.t("settings.preset.medium")],["high",t.t("settings.preset.high")],["ultra",t.t("settings.preset.ultra")]])}
              ${b(t.t("settings.shadows"),"shadows",s.shadows,[["off",t.t("settings.shadows.off")],["basic",t.t("settings.shadows.basic")],["pcf",t.t("settings.shadows.pcf")]])}
              ${f(t.t("settings.resolution"),"resolutionScale",s.resolutionScale,.55,1.2,.05,`${Math.round(s.resolutionScale*100)}%`)}
              ${f(t.t("settings.drawDistance"),"drawDistance",s.drawDistance,70,260,5,`${s.drawDistance} m`)}
              ${f(t.t("settings.traffic"),"trafficDensity",s.trafficDensity,0,1,.05,`${Math.round(s.trafficDensity*100)}%`)}
              ${f(t.t("settings.pedestrians"),"pedestrianDensity",s.pedestrianDensity,0,1,.05,`${Math.round(s.pedestrianDensity*100)}%`)}
              ${b(t.t("settings.post"),"postEffect",s.postEffect,[["none",t.t("settings.post.none")],["bloom",t.t("settings.post.bloom")],["scanlines",t.t("settings.post.scanlines")],["vignette",t.t("settings.post.vignette")]])}
              ${b(t.t("settings.textures"),"textureQuality",s.textureQuality,[["low",t.t("settings.texture.low")],["high",t.t("settings.texture.high")]])}
              ${b(t.t("settings.fps"),"fpsTarget",String(s.fpsTarget),[["30",t.t("settings.fps30")],["60",t.t("settings.fps60")]])}
            </div>
            <div class="settings-toggles">
              ${w(t.t("settings.dynamic"),"dynamicResolution",s.dynamicResolution)}
              ${w(t.t("settings.debug"),"debug",s.debug)}
            </div>
          </section>
          <section class="settings-card settings-card--language">
            <div class="settings-section-title"><span class="section-index">02</span><div><h2>${t.t("settings.accessibility")}</h2><p>${t.t("settings.language")}</p></div></div>
            <label class="settings-field settings-field--select"><span>${t.t("settings.language")}</span><select data-locale>
              ${L.map(({locale:a,labelKey:n})=>`<option value="${a}" ${g===a?"selected":""}>${t.t(n)}</option>`).join("")}
            </select></label>
            <div class="settings-tip"><span aria-hidden="true">✦</span><p>${t.t("settings.rebindHint")}</p></div>
            <button class="button button--ghost settings-reset" type="button" data-reset>${t.t("settings.reset")}</button>
          </section>
          <section class="settings-card settings-card--controls">
            <div class="settings-section-title"><span class="section-index">03</span><div><h2>${t.t("settings.controls")}</h2><p>${t.t("settings.rebindHint")}</p></div></div>
            <div class="controls-grid">
              ${E.map(({action:a,label:n})=>`
                    <div class="control-row"><span>${t.t(n)}</span><button type="button" class="key-rebind ${r===a?"is-listening":""}" data-bind="${a}">${r===a?"…":k(u[a])}</button></div>`).join("")}
            </div>
            <button class="button button--ghost settings-reset" type="button" data-default-keys>${t.t("settings.defaultKeys")}</button>
          </section>
        </div>
        <footer class="settings-footer"><span>BB / 1985</span><button class="button button--primary" type="button" data-settings-done>${t.t("settings.back")} <span aria-hidden="true">↗</span></button></footer>
      </section>`,S()},$=()=>{i.querySelectorAll("[data-setting]").forEach(e=>{const a=e.dataset.setting,n=s[a];e instanceof HTMLInputElement&&e.type==="checkbox"?e.checked=!!n:e.value=String(n);const y=i.querySelector(`[data-value-for="${a}"]`);y&&(a==="resolutionScale"||a==="trafficDensity"||a==="pedestrianDensity"?y.textContent=`${Math.round(Number(n)*100)}%`:a==="drawDistance"&&(y.textContent=`${n} m`))})},S=()=>{i.querySelector("[data-settings-back]")?.addEventListener("click",o.onBack),i.querySelector("[data-settings-done]")?.addEventListener("click",o.onBack),i.querySelectorAll("[data-setting]").forEach(e=>{const a=()=>{const n=e.dataset.setting;n==="preset"?(s=m(e.value,l),$()):e instanceof HTMLInputElement&&e.type==="checkbox"?s={...s,[n]:e.checked}:n==="resolutionScale"||n==="trafficDensity"||n==="pedestrianDensity"?s={...s,[n]:Number(e.value)}:n==="drawDistance"?s={...s,drawDistance:Number(e.value)}:n==="fpsTarget"?s={...s,fpsTarget:Number(e.value)}:(n==="shadows"||n==="postEffect"||n==="textureQuality")&&(s={...s,[n]:e.value}),o.onSettingsChange({...s}),$()};e.addEventListener(e instanceof HTMLInputElement&&e.type==="range"?"input":"change",a)}),i.querySelector("[data-locale]")?.addEventListener("change",e=>{const a=e.currentTarget.value;o.onLocaleChange(a),t.setLocale(a),d()}),i.querySelector("[data-reset]")?.addEventListener("click",()=>{s=m("auto",l),o.onSettingsChange({...s}),d()}),i.querySelector("[data-default-keys]")?.addEventListener("click",()=>{u={moveForward:"KeyW",moveBackward:"KeyS",moveLeft:"KeyA",moveRight:"KeyD",interact:"KeyE",steal:"KeyF",run:"ShiftLeft",jump:"Space",attack:"KeyG",useItem:"KeyQ"},o.onBindingsChange({...u}),d()}),i.querySelectorAll("[data-bind]").forEach(e=>{e.addEventListener("click",()=>{r=e.dataset.bind,d()})})},h=e=>{if(r){if(e.preventDefault(),e.stopPropagation(),e.code==="Escape"){r=null,d();return}e.code==="Tab"||e.code==="Enter"||(u={...u,[r]:e.code},r=null,o.onBindingsChange({...u}),d())}};return window.addEventListener("keydown",h,!0),d(),()=>{v=!0,window.removeEventListener("keydown",h,!0)}}function b(i,t,c,p){return`<label class="settings-field settings-field--select"><span>${i}</span><select data-setting="${t}" id="setting-${t}">${p.map(([g,l])=>`<option value="${g}" ${c===g?"selected":""}>${l}</option>`).join("")}</select></label>`}function f(i,t,c,p,g,l,o){return`<label class="settings-field settings-field--range"><span class="settings-field__label">${i}<b data-value-for="${t}">${o}</b></span><input data-setting="${t}" type="range" min="${p}" max="${g}" step="${l}" value="${c}"></label>`}function w(i,t,c){return`<label class="toggle-row"><span>${i}</span><input data-setting="${t}" type="checkbox" ${c?"checked":""}><i aria-hidden="true"></i></label>`}export{K as mountSettingsScene};
