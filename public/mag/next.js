// When the next event is added to site/data/events.js, the homepage switches from
// "follow for the next drop" to tickets on its own (hero button, nav, phone dock, close).
(async () => {
  let data;
  try {
    const r = await fetch('/api/events', { headers: { accept: 'application/json' } });
    if (!r.ok) return;
    data = await r.json();
  } catch { return; }
  const next = (data.events || []).filter((e) => !e.ended)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  if (!next) return;

  const url = `/events/${encodeURIComponent(next.slug)}`;
  const when = new Date(next.startsAt).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Toronto' });
  const toTickets = (a, text) => {
    if (!a) return;
    a.href = url; a.textContent = text;
    a.removeAttribute('target'); a.removeAttribute('rel');
  };

  toTickets(document.querySelector('.cover .actions .btn-accent'), `Tickets for ${next.name}`);
  toTickets(document.querySelector('.bar nav .btn-accent'), 'Tickets');
  toTickets(document.querySelector('.close .actions .btn-accent'), `Get tickets for ${next.name}`);
  toTickets(document.querySelector('[data-dock] .btn-accent'), 'Tickets');

  const dock = document.querySelector('[data-dock] p');
  if (dock) {
    dock.innerHTML = '<strong></strong><span></span>';
    dock.querySelector('strong').textContent = next.name;
    dock.querySelector('span').textContent = when;
  }
  const close = document.getElementById('close-title');
  if (close) close.textContent = `The next issue: ${next.name}, ${when}.`;
  const iss = document.querySelector('[data-issue]');
  if (iss) iss.textContent = 'Issue No. 5';
})();
