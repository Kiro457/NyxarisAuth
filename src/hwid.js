const crypto = require('node:crypto');
function createHwidTracker({ client, db, save }) {
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  function collect(obj, out = [], depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 8) return out;
    if (Array.isArray(obj)) { for (const v of obj) collect(v, out, depth + 1); return out; }
    for (const [k, v] of Object.entries(obj)) {
      if (v !== null && typeof v !== 'object') out.push([norm(k), v]);
      else collect(v, out, depth + 1);
    }
    return out;
  }
  function first(fields, names) {
    for (const name of names) {
      const hit = fields.find(([k, v]) => k === name && v !== '' && v !== null && v !== undefined);
      if (hit) return String(hit[1]).slice(0, 500);
    }
    return null;
  }
  function matchRecord(fields) {
    const keyValue = first(fields, ['keyvalue', 'licensekey', 'key']);
    const keyId = first(fields, ['keyid', 'licenseid']);
    for (const [value, rec] of Object.entries(db.buyerKeys || {})) {
      if ((keyValue && value === keyValue) || (keyId && String(rec.keyId || '') === keyId)) return { value, rec };
    }
    return null;
  }
  async function handle(payload) {
    const fields = collect(payload);
    const event = first(fields, ['event', 'eventtype', 'type', 'action', 'name']) || 'unknown';
    const eventText = event.toLowerCase();
    const reset = /reset/.test(eventText);
    const run = /(run|deliver|start|success|execution|claim)/.test(eventText);
    if (!reset && !run) return { accepted: true, tracked: false, reason: 'unsupported_event' };
    const match = matchRecord(fields);
    if (!match) return { accepted: true, tracked: false, reason: 'key_not_linked_to_nyxaris' };

    const deviceRaw = first(fields, ['hwid', 'hardwareid', 'deviceid', 'devicefingerprint', 'fingerprint', 'clientid']);
    const executor = first(fields, ['executor', 'executorname', 'clientname', 'client', 'executorversion']);
    const deviceFingerprint = deviceRaw ? crypto.createHash('sha256').update(deviceRaw).digest('hex').slice(0, 16) : null;
    const { value, rec } = match;
    const now = Date.now();
    const history = (db.hwidEvents ||= {});
    const key = `${rec.guildId}:${rec.projectId}:${value}`;
    const rows = (history[key] ||= []);
    const eventId = first(fields, ['eventid', 'webhookid', 'logid']);
    if (eventId && rows.some(row => row.eventId === eventId)) return { accepted: true, tracked: true, duplicate: true };

    let newDevice = false;
    let newExecutor = false;
    if (deviceFingerprint && run) {
      newDevice = Boolean((rec.pendingDeviceAfterReset && (!rec.deviceFingerprint || rec.deviceFingerprint !== deviceFingerprint)) || (rec.deviceFingerprint && rec.deviceFingerprint !== deviceFingerprint));
      rec.deviceFingerprint = deviceFingerprint;
      rec.pendingDeviceAfterReset = false;
      rec.lastDeviceSeenAt = now;
      if (newDevice) rec.deviceChanges = (rec.deviceChanges || 0) + 1;
    }
    if (executor && run) {
      newExecutor = Boolean(rec.lastExecutor && rec.lastExecutor.toLowerCase() !== executor.toLowerCase());
      if (newExecutor) rec.executorChanges = (rec.executorChanges || 0) + 1;
      rec.lastExecutor = executor.slice(0, 100);
    }
    if (reset) { rec.lastFlowAuthResetEventAt = now; rec.pendingDeviceAfterReset = true; }
    const item = {
      at: now, event: String(event).slice(0, 100), type: reset ? 'reset' : 'run',
      deviceFingerprint, executor: executor ? executor.slice(0, 100) : null,
      newDevice, newExecutor, eventId: eventId || null
    };
    rows.push(item);
    if (rows.length > 30) rows.splice(0, rows.length - 30);
    save();

    const guild = client.guilds.cache.get(rec.guildId);
    const channelId = db.hwidTrackingChannels?.[rec.guildId];
    const channel = guild && channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
    if (channel?.isTextBased?.() && channel.send) {
      const embed = {
        color: reset ? 0xE0A12D : (newDevice ? 0xE74C3C : (newExecutor ? 0x9B59B6 : 0x3498DB)),
        title: reset ? 'NYXARIS • HWID RESET EVENT' : (newDevice ? 'NYXARIS • NEW DEVICE DETECTED' : (newExecutor ? 'NYXARIS • NEW EXECUTOR DETECTED' : 'NYXARIS • KEY EXECUTION EVENT')),
        fields: [
          { name: 'Buyer', value: rec.discordId ? `<@${rec.discordId}>` : 'Unknown', inline: true },
          { name: 'Project ID', value: String(rec.projectId), inline: true },
          { name: 'Event', value: String(event).slice(0, 100), inline: true },
          { name: 'Device fingerprint', value: deviceFingerprint ? `\`${deviceFingerprint}\`` : 'Not provided by FlowAuth', inline: true },
          { name: 'Executor', value: executor || 'Not provided by FlowAuth', inline: true },
          { name: 'New device', value: newDevice ? 'Yes — differs from last recorded device' : (deviceFingerprint ? 'No change detected' : 'Cannot determine'), inline: true },
          { name: 'New executor', value: newExecutor ? 'Yes — differs from last recorded executor' : (executor ? 'No change detected' : 'Cannot determine'), inline: true }
        ],
        footer: { text: `Key: ${value.length > 8 ? `${value.slice(0,4)}…${value.slice(-4)}` : 'Hidden'} • NYXARIS tracking` },
        timestamp: new Date(now).toISOString()
      };
      await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(err => console.error('[HWID] Discord log failed:', err.message));
    }
    return { accepted: true, tracked: true, newDevice, newExecutor, hasDevice: Boolean(deviceFingerprint), hasExecutor: Boolean(executor) };
  }
  return { handle };
}

module.exports = { createHwidTracker };
