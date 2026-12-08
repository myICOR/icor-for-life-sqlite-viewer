import { Platform } from 'obsidian';

/* ========================================================================
 * 3. THE OBSIDIAN SURFACE
 * ====================================================================== */

/* ------------------------------------------------- calm primaries -- */

/* INKLINER (2 Dec 2026): a primary action is a calm button that shows its
 * key, never a pill filled in the marker. The key chip is drawn for the eye
 * and hidden from screen readers; the label stays the button's name. */
const MOD_ENTER = () => (Platform.isMacOS ? '⌘↵' : 'Ctrl ↵');
const MOD_ENTER_WORDS = () => (Platform.isMacOS ? 'Cmd+Enter' : 'Ctrl+Enter');

function primaryButton(parent, text, key, danger) {
  const b = parent.createEl('button', { cls: danger ? 'icor-sqlv-primary icor-sqlv-danger' : 'icor-sqlv-primary' });
  b.createSpan({ text });
  if (key) {
    b.createEl('kbd', { cls: 'icor-sqlv-key', text: key, attr: { 'aria-hidden': 'true' } });
    b.setAttribute('title', text + ' (' + MOD_ENTER_WORDS() + ')');
  }
  b.setAttribute('aria-label', text);
  return b;
}

/* Cmd/Ctrl+Enter anywhere in `el` runs `fn`: the key the primary shows. */
function onModEnter(el, fn) {
  el.addEventListener('keydown', (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') { ev.preventDefault(); fn(); }
  });
}

export { MOD_ENTER, primaryButton, onModEnter };
