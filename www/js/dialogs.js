// JcMUsiC · Menús, preguntas y confirmaciones en una hoja inferior
import { $, esc } from './core.js';
import { icon, openSheet, closeSheet } from './ui.js';

function head(title, html = '') {
  $('menuTitle').textContent = title;
  $('menuHead').innerHTML = html;
  $('menuHead').hidden = !html;
  $('menuTitle').hidden = !!html;
  const body = $('menuBody');
  body.innerHTML = '';
  return body;
}
export function menu(title, items, headHtml = '') {
  const body = head(title, headHtml);
  for (const it of items) {
    if (!it) continue;
    const b = document.createElement('button');
    b.className = 'mi' + (it.danger ? ' danger' : '') + (it.sel ? ' sel' : '');
    b.innerHTML = icon(it.icon || 'check') + `<span>${esc(it.label)}${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</span>` + (it.sel ? icon('check', 'mark') : '');
    b.onclick = () => { closeSheet($('sheetMenu')); setTimeout(() => it.action(), 30); };
    body.appendChild(b);
  }
  openSheet($('sheetMenu'));
  return $('menuHead');
}
export function askText(title, placeholder = '', value = '', okLabel = 'Guardar') {
  return askForm(title, [{ key: 'v', label: '', placeholder, value }], okLabel).then(r => (r && r.v) || null);
}
export function askForm(title, fields, okLabel = 'Guardar') {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const body = head(title);
    const form = document.createElement('form'); form.className = 'askform';
    form.innerHTML = fields.map(f => `<label class="field-block">${esc(f.label)}<input class="input" name="${f.key}" placeholder="${esc(f.placeholder || '')}" value="${esc(f.value || '')}" autocomplete="off"></label>`).join('') +
      `<button class="btn accent wide" type="submit">${esc(okLabel)}</button>`;
    form.onsubmit = e => { e.preventDefault(); const r = {}; fields.forEach(f => { r[f.key] = form.elements[f.key].value.trim(); }); finish(r); closeSheet($('sheetMenu')); };
    body.appendChild(form);
    openSheet($('sheetMenu'), () => finish(null));
    setTimeout(() => form.querySelector('input').focus(), 280);
  });
}
export function confirmBox(title, msg, okLabel) {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const body = head(title);
    body.innerHTML = `<p>${esc(msg)}</p><div class="pair"><button class="btn" data-no>Cancelar</button><button class="btn danger solid" data-yes>${esc(okLabel)}</button></div>`;
    body.querySelector('[data-yes]').onclick = () => { finish(true); closeSheet($('sheetMenu')); };
    body.querySelector('[data-no]').onclick = () => { finish(false); closeSheet($('sheetMenu')); };
    openSheet($('sheetMenu'), () => finish(false));
  });
}
export function infoBox(title, rows) {
  const body = head(title);
  body.innerHTML = `<dl class="facts">${rows.filter(r => r[1]).map(r => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('')}</dl>`;
  openSheet($('sheetMenu'));
}
