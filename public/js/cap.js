import { esc } from './common.js';

// Staff-only view of the online ticket limit (all channels). Door walk-ins don't count.
export const capPanel = `
  <div class="panel cap-panel">
    <div class="cap-top">
      <div><small>Online ticket limit</small><b><span data-cap="sold">0</span> <span class="muted">/ <span data-cap="total">0</span></span></b></div>
      <div class="cap-left"><b data-cap="left">0</b><small>left</small></div>
    </div>
    <div class="bar"><i data-cap="bar" style="width:0"></i></div>
    <p class="muted" data-cap="note"></p>
  </div>`;

export function renderCap(root, e) {
  const sold = e.sold + e.eventbriteSold + (e.manualSold || 0);
  const left = Math.max(0, e.capacity - sold);
  const set = (k, v) => { root.querySelector(`[data-cap="${k}"]`).textContent = v; };
  set('sold', sold); set('total', e.capacity); set('left', left);
  root.querySelector('[data-cap="bar"]').style.width = Math.min(100, (sold / e.capacity) * 100) + '%';
  root.querySelector('.cap-panel').classList.toggle('is-full', left === 0);
  root.querySelector('[data-cap="note"]').innerHTML = left === 0
    ? '<b>Online is sold out.</b> Last Call shows SOLD OUT on the site. Door walk-ins still count on /door.'
    : `Website, Eventbrite, Interac and comp tickets count toward it. When it hits ${esc(String(e.capacity))}, Last Call shows SOLD OUT online. Door walk-ins don't count.`;
}
