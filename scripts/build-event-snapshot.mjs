// Runs on every Netlify deploy (see netlify.toml), after the menu snapshot.
// Saves the currently featured event (the one the site promotes) into
// events.html, so a shared link like /events/<slug> shows the event
// instantly even while the ReraOS API on Render is waking up. The page still
// refreshes from the live API in the background for places left, open/closed
// status and price.
//
// If the API can't be reached, the snapshot already in events.html is kept.
// If there's no featured event, the snapshot is cleared so nothing stale shows.
//
// Local use: EVENT_JSON_FILE=path/to/event.json node scripts/build-event-snapshot.mjs

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const API_ORIGIN = 'https://reraos.onrender.com';
const EVENTS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'events.html');
const START = '<!-- EVENT_SNAPSHOT:START -->';
const END = '<!-- EVENT_SNAPSHOT:END -->';

const ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 60_000; // a sleeping Render instance can take ~50s to wake
const RETRY_DELAY_MS = 10_000;

async function getJson(url) {
  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } catch (err) {
      lastError = err;
      console.warn(`[event-snapshot] ${url} attempt ${attempt}/${ATTEMPTS} failed: ${err.message}`);
      if (attempt < ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
  throw lastError;
}

async function loadFeaturedEvent() {
  if (process.env.EVENT_JSON_FILE) {
    return JSON.parse(await readFile(process.env.EVENT_JSON_FILE, 'utf8'));
  }
  const featured = await getJson(`${API_ORIGIN}/public/events/featured`);
  if (!featured || !featured.slug) return null;
  return getJson(`${API_ORIGIN}/public/events/${encodeURIComponent(featured.slug)}`);
}

async function main() {
  let event;
  try {
    event = await loadFeaturedEvent();
  } catch (err) {
    console.warn(`[event-snapshot] could not load the featured event (${err.message}); keeping the committed snapshot.`);
    return;
  }

  // "<" is escaped so event text can never close the script tag early.
  const json = JSON.stringify(event ? { ...event, snapshotAt: new Date().toISOString() } : null).replace(/</g, '\\u003c');
  const block = `<script type="application/json" id="eventSnapshot">${json}</script>`;

  const html = await readFile(EVENTS_FILE, 'utf8');
  const from = html.indexOf(START);
  const to = html.indexOf(END);
  if (from === -1 || to === -1 || to < from) {
    console.warn('[event-snapshot] markers not found in events.html; skipped.');
    return;
  }
  await writeFile(EVENTS_FILE, html.slice(0, from + START.length) + '\n' + block + '\n' + html.slice(to));
  console.log(event ? `[event-snapshot] saved "${event.title}" (/events/${event.slug})` : '[event-snapshot] no featured event; cleared snapshot');
}

main().catch((err) => console.warn(`[event-snapshot] skipped: ${err.message}`));
