// محفظتي: background work (Capacitor Background Runner), roughly every 30 minutes.
// 1) price alerts  2) the morning portfolio notification, priced live at send time.
// Uses only Binance's public price endpoint. No API keys ever reach this file:
// the app sends holdings quantities only.

function loadKey(k) {
  try {
    const r = CapacitorKV.get(k);
    const v = r && typeof r === 'object' ? r.value : r;
    return v ? JSON.parse(v) : null;
  } catch (e) {
    return null;
  }
}
function storeKey(k, v) {
  CapacitorKV.set(k, JSON.stringify(v));
}

const pct = (n) => (n >= 0 ? '+' : '') + (n * 100).toFixed(1) + '%';
const money = (n) => '$' + (n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(3) : n.toPrecision(4));
const sgn = (n) => (n >= 0 ? '+' : '−') + '$' + Math.abs(n).toFixed(2);
const dayKey = (d) => d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
const NOTIF_HOUR = 10;

// Alerts: keep the reference price of symbols we already watch, unless the thresholds changed (reset).
addEventListener('setConfig', (resolve, reject, args) => {
  try {
    const next = (args && args.cfg) || {};
    const old = loadKey('cfg');
    const keep = {};
    if (old && old.items && !(args && args.reset)) old.items.forEach((i) => (keep[i.sym] = i.ref));
    next.items = (next.items || []).map((i) => ({ sym: i.sym, n: i.n, ref: keep[i.sym] || i.ref }));
    storeKey('cfg', next);
    resolve();
  } catch (e) {
    reject(e);
  }
});

// Portfolio: quantities per priced symbol, plus the part we can't price live (stocks, Alpha, etc.).
addEventListener('setPort', (resolve, reject, args) => {
  try {
    const p = (args && args.port) || null;
    const old = loadKey('port');
    if (p && old && old.sent) p.sent = old.sent;
    storeKey('port', p);
    resolve();
  } catch (e) {
    reject(e);
  }
});

// Lets the app see whether background work actually runs on this phone.
addEventListener('status', (resolve) => {
  const s = loadKey('status') || {};
  const port = loadKey('port');
  resolve({ lastRun: s.lastRun || 0, lastSent: s.lastSent || 0, hasPort: !!(port && port.items) });
});

addEventListener('checkPrices', (resolve, reject) => {
  const now = new Date();
  const st = loadKey('status') || {};
  st.lastRun = now.getTime();
  storeKey('status', st);

  const cfg = loadKey('cfg');
  const port = loadKey('port');
  const alertsOn = !!(cfg && cfg.on && cfg.items && cfg.items.length);
  const portDue = !!(port && port.items && now.getHours() >= NOTIF_HOUR && port.sent !== dayKey(now));
  if (!alertsOn && !portDue) {
    resolve();
    return;
  }

  // All prices in one call: a single bad symbol can't break the request this way.
  fetch('https://api.binance.com/api/v3/ticker/price')
    .then((r) => r.json())
    .then((arr) => {
      const P = {};
      (Array.isArray(arr) ? arr : []).forEach((t) => (P[t.symbol] = +t.price));
      const out = [];

      if (alertsOn) {
        const up = (+cfg.up || 10) / 100;
        const dn = (+cfg.dn || 10) / 100;
        cfg.items.forEach((i, k) => {
          const p = P[i.sym];
          if (!p || !i.ref) return;
          const ch = p / i.ref - 1;
          if (ch >= up || ch <= -dn) {
            out.push({
              id: 600 + k,
              title: i.n + (ch > 0 ? ' صعد ' : ' نزل ') + pct(ch),
              body: 'هسه ' + money(p) + ' · كان ' + money(i.ref) + '. القرار إلك.',
            });
            i.ref = p;
          }
        });
        storeKey('cfg', cfg);
      }

      if (portDue) {
        let tot = +port.fixed || 0;
        port.items.forEach((i) => {
          const p = P[i.sym];
          tot += p ? p * i.q : +i.v || 0;
        });
        const cap = +port.cap || 0;
        const pl = tot - cap;
        const hm = now.getHours() + ':' + String(now.getMinutes()).padStart(2, '0');
        out.push({
          id: 400,
          title: 'محفظتك: $' + tot.toFixed(2),
          body:
            (cap > 0 ? (pl >= 0 ? 'ربحك ' : 'خسارتك ') + sgn(pl) + ' (' + ((pl / cap) * 100).toFixed(1) + '%) · ' : '') +
            'بأسعار الساعة ' + hm,
          channelId: 'mahfazti-inv',
        });
        port.sent = dayKey(now);
        storeKey('port', port);
        st.lastSent = now.getTime();
        storeKey('status', st);
      }

      if (out.length) CapacitorNotifications.schedule(out);
      resolve();
    })
    .catch((e) => reject(e));
});
