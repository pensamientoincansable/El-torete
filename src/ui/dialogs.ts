export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

export function simpleDialogMarkup(title: string, body: string, closeLabel: string): string {
  return `
    <section class="dialog-shade" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <div class="dialog-card simple-dialog"><span class="eyebrow">BB / 1985</span>
        <h2 id="dialog-title">${escapeHtml(title)}</h2><p>${escapeHtml(body)}</p>
        <button class="button button--primary" type="button" data-dialog-close>${escapeHtml(closeLabel)}</button>
      </div>
    </section>`;
}
