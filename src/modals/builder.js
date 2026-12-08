import { Modal } from 'obsidian';
import { MOD_ENTER, primaryButton, onModEnter } from '../ui/primaries.js';

/* ------------------------------------------------------ builder modals -- */

/* A plain confirm dialog, so nothing ever falls back to window.confirm. */
class ConfirmModal extends Modal {
  constructor(app, { title, body, cta, onConfirm }) {
    super(app);
    this.opts = { title, body, cta, onConfirm };
  }
  onOpen() {
    this.titleEl.setText(this.opts.title);
    (this.modalEl || this.contentEl).setAttribute('data-ink-plugin', 'icor-for-life-sqlite-viewer');
    this.contentEl.empty();
    this.contentEl.createDiv({ text: this.opts.body });
    const bar = this.contentEl.createDiv({ cls: 'icor-sqlv-console-bar icor-sqlv-modal-bar' });
    const go = primaryButton(bar, this.opts.cta, MOD_ENTER(), true);
    const confirm = async () => { this.close(); await this.opts.onConfirm(); };
    go.addEventListener('click', confirm);
    const cancel = bar.createEl('button', { text: 'Cancel' });
    cancel.addEventListener('click', () => this.close());
    /* Cancel holds the focus, so a stray Enter changes nothing; the shown
       key confirms. */
    onModEnter(this.modalEl || this.contentEl, confirm);
    if (typeof cancel.focus === 'function') { cancel.focus(); if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(() => cancel.focus()); }
  }
  onClose() { this.contentEl.empty(); }
}

export { ConfirmModal };
