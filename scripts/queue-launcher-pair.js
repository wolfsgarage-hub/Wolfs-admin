/* The launcher URL carries only a public attempt locator. All proofs travel in POST bodies. */
(function (root) {
  'use strict';
  const storageKey = 'wgQueueDeviceSession';
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const revokePrefix = 'wgQueueRevokeOutbox:';
  const receipt = /^wgqr1\.[a-f0-9]{64}$/;
  const token = /^wgq1\.[a-f0-9]{64}$/;
  let attempt = null;
  const fragment = root.location && root.location.hash || '';
  if (/^#pair(?:=|$)/.test(fragment)) {
    const value = fragment.slice(6);
    attempt = uuid.test(value) ? value : '';
    root.history.replaceState(root.history.state, '', root.location.pathname + root.location.search);
  }
  function consumeAttempt() {
    const id = attempt;
    attempt = null;
    return id;
  }
  function valid(value) {
    return !!value && typeof value.token === 'string' && token.test(value.token) && receipt.test(value.revoke_token)
      && typeof value.expires_at === 'string' && Date.parse(value.expires_at) > Date.now();
  }
  function read() {
    try {
      const raw = root.localStorage.getItem(storageKey);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      if (valid(entry) && root.localStorage.getItem(revokePrefix + entry.revoke_token) === null) return entry;
    } catch (_) {}
    try { root.localStorage.removeItem(storageKey); } catch (_) {}
    return null;
  }
  function save(value) {
    if (!valid(value)) throw Error('Device sign-in could not be verified.');
    root.localStorage.setItem(storageKey, JSON.stringify({token:value.token, expires_at:value.expires_at, revoke_token:value.revoke_token}));
  }
  function queueRevoke(proof) {
    if (!receipt.test(proof)) throw Error('Invalid device lock receipt.');
    root.localStorage.setItem(revokePrefix + proof, '1');
  }
  function pendingRevokes() {
    const result = [];
    try {
      for (let i = 0; i < root.localStorage.length; i++) {
        const key = root.localStorage.key(i);
        if (key && key.startsWith(revokePrefix) && receipt.test(key.slice(revokePrefix.length))) result.push(key.slice(revokePrefix.length));
      }
    } catch (_) {}
    return result;
  }
  function confirmedRevoke(proof) { root.localStorage.removeItem(revokePrefix + proof); }
  async function verifyReceipt(device) {
    const digest = await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode('wg_queue_revoke:v1:' + device.token));
    return device.revoke_token === 'wgqr1.' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  }
  function base64url(bytes) {
    return root.btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function wait(ms, signal) {
    return new Promise(function(resolve, reject) {
      if (signal.aborted) return reject(Error('Pairing cancelled.'));
      const timer = setTimeout(function() { signal.removeEventListener('abort', stop); resolve(); }, ms);
      function stop() { clearTimeout(timer); reject(Error('Pairing cancelled.')); }
      signal.addEventListener('abort', stop, {once:true});
    });
  }
  async function connect(id, send, showCode, signal) {
    if (!uuid.test(id) || root.location.origin !== 'https://wolfsgarage-hub.github.io'
        || root.location.pathname !== '/Wolfs-admin/social-queue.html' || !root.crypto || !root.crypto.subtle) throw Error('Open Social Queue again from the desktop launcher.');
    const verifier = base64url(root.crypto.getRandomValues(new Uint8Array(32)));
    const challenge = base64url(new Uint8Array(await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    if (signal.aborted) throw Error('Pairing cancelled.');
    const bound = await send('wg_queue_pair_bind', {p_attempt_id:id, p_challenge:challenge}, signal);
    const expires = Math.min(Date.parse(bound && bound.expires_at), Date.now() + 300000);
    if (signal.aborted || !bound || typeof bound.code !== 'string' || !/^\d{8}$/.test(bound.code)
        || !Number.isFinite(expires) || expires <= Date.now()) throw Error('Open Social Queue again from the desktop launcher.');
    showCode(bound.code.slice(0, 4) + ' ' + bound.code.slice(4));
    while (!signal.aborted && Date.now() < expires) {
      const result = await send('wg_queue_pair_redeem', {p_attempt_id:id, p_verifier:verifier}, signal);
      if (result && result.state === 'approved' && valid(result) && await verifyReceipt(result)) return result;
      if (!result || result.state !== 'waiting') break;
      await wait(Math.min(2000, expires - Date.now()), signal);
    }
    throw Error('Open Social Queue again from the desktop launcher.');
  }
  root.WGQueuePair = {storageKey, consumeAttempt, read, save, valid, connect, queueRevoke, pendingRevokes, confirmedRevoke};
})(window);
