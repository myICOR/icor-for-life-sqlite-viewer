import { Modal } from 'obsidian';
import { baseName, formatBytes } from '../lib/format.js';

/* --------------------------------------------------- the index modal -- */

class DatabaseIndexModal extends Modal {
  constructor(plugin, onPick) {
    super(plugin.app);
    this.plugin = plugin;
    this.onPick = onPick || null;
  }

  onOpen() {
    this.titleEl.setText('Databases in this vault');
    (this.modalEl || this.contentEl).setAttribute('data-ink-plugin', 'icor-for-life-sqlite-viewer');
    const { contentEl } = this;
    contentEl.empty();
    const dbs = this.plugin.vaultDatabases();
    if (!dbs.length) {
      contentEl.createDiv({ text: 'No SQLite databases found. Files ending in .db, .sqlite or .sqlite3 would be listed here.' });
      return;
    }
    const list = contentEl.createDiv({ cls: 'icor-sqlv-index' });
    for (const db of dbs) {
      const row = list.createDiv({ cls: 'icor-sqlv-index-row' });
      const label = row.createDiv({ cls: 'icor-sqlv-index-path' });
      label.createSpan({ text: baseName(db.path) });
      label.createDiv({ cls: 'icor-sqlv-index-folder', text: db.path });
      row.createSpan({ cls: 'icor-sqlv-index-size', text: formatBytes(db.size) });
      row.addEventListener('click', async () => {
        this.close();
        if (this.onPick) this.onPick(db.path);
        else await this.plugin.openBrowserFor(db.path);
      });
    }
  }

  onClose() { this.contentEl.empty(); }
}

export { DatabaseIndexModal };
