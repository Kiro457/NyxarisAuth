const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle, PermissionsBitField
} = require('discord.js');

const DEFAULT_ENDPOINTS = {
  keyLookup: { method: 'GET', path: '/projects/{project}/keys/{key}' },
  keyRevoke: { method: 'DELETE', path: '/projects/{project}/keys/{key}' },
  hwidReset: [{ method: 'POST', path: '/keys/{keyId}/reset-hwid' }]
};
const BAD_STATES = new Set(['revoked', 'banned', 'expired', 'disabled', 'blacklisted', 'inactive']);

function createBuyer(ctx) {
  const { db, save, config, flowRequest, resetFlowAuthHwid, flowProjects, isFlowManager, safeReply, embed, log } = ctx;

  const cooldown = new Map();
  const onCooldown = (userId, ms = 3000) => {
    const now = Date.now();
    if (now - (cooldown.get(userId) || 0) < ms) return true;
    cooldown.set(userId, now);
    return false;
  };

  const records = () => (db.buyerKeys ||= {});
  const settings = guildId => ((db.buyerSettings ||= {})[guildId] ||= {});
  const endpointList = name => {
    const c = config.flowauthEndpoints?.[name];
    const list = Array.isArray(c) ? c : (c ? [{ ...DEFAULT_ENDPOINTS[name], ...c }] : [].concat(DEFAULT_ENDPOINTS[name]));
    const hit = working[name];
    return hit ? [hit, ...list.filter(e => e !== hit)] : list;
  };
  const working = {};
  const projectById = (guildId, id) => Object.values(flowProjects(guildId)).find(p => String(p.projectId) === String(id));
  const projectSettings = (guildId, id) => ((settings(guildId)[id] ||= { roleId: '', loader: '' }));

  async function sendWhitelistTranscript(server, { admin, user, project, keyValue, days }) {
    const channelId = db.buyerTranscriptChannels?.[server.id];
    if (!channelId) return { ok: false, reason: 'Whitelist transcript channel is not configured.' };
    const channel = await server.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased?.() || !channel.send) return { ok: false, reason: 'Configured transcript channel is unavailable.' };
    const issuedAt = records()[keyValue]?.issuedAt || Date.now();
    const expiresAt = records()[keyValue]?.expiresAt ?? (days ? issuedAt + days * 86400000 : null);
    const duration = days ? `${days} day(s)` : 'Lifetime';
    const transcript = new EmbedBuilder()
      .setColor(0x2ECC71)
      .setTitle('NYXARIS • WHITELIST TRANSCRIPT')
      .setDescription('A new whitelist was successfully issued.')
      .addFields(
        { name: 'Whitelisted by', value: `${admin}\n\`${admin.tag || admin.username}\``, inline: true },
        { name: 'Whitelisted user', value: `${user}\n\`${user.tag || user.username}\`\nID: \`${user.id}\``, inline: true },
        { name: 'Project', value: String(project.name || project.projectId), inline: true },
        { name: 'License key', value: `\`\`\`\n${String(keyValue).slice(0, 900)}\n\`\`\``, inline: false },
        { name: 'Duration', value: duration, inline: true },
        { name: 'Expires', value: expiresAt ? `<t:${Math.floor(expiresAt / 1000)}:F>\n<t:${Math.floor(expiresAt / 1000)}:R>` : 'Never (Lifetime)', inline: true },
        { name: 'Issued at', value: `<t:${Math.floor(issuedAt / 1000)}:F>\n<t:${Math.floor(issuedAt / 1000)}:R>`, inline: true }
      )
      .setFooter({ text: `Guild: ${server.id} • NYXARIS Audit Log` })
      .setTimestamp(issuedAt);
    await channel.send({ embeds: [transcript], allowedMentions: { parse: [] } });
    return { ok: true };
  }

  // Tries each configured endpoint; moves on only when the path does not exist (404/405).
  async function callEndpoint(name, project, keyValue, keyId) {
    let lastErr;
    for (const ep of endpointList(name)) {
      const fill = t => t.replace('{project}', encodeURIComponent(project.projectId)).replace('{key}', encodeURIComponent(keyValue)).replace('{keyId}', encodeURIComponent(keyId ?? ''));
      const body = ep.method === 'GET' ? null : JSON.parse(JSON.stringify(ep.body || {}).replace('{key}', String(keyValue).replace(/["\\]/g, '')));
      try {
        const res = await flowRequest(fill(ep.path), body, null, ep.method);
        working[name] = ep;
        return res;
      } catch (err) {
        lastErr = err;
        if (!/HTTP (404|405)\b/.test(err.message)) throw err;
      }
    }
    throw lastErr;
  }

  // Walks the project's key list (search, cursor, offset or page paging) until match(key) returns a value.
  async function scanKeys(project, match) {
    const base = `/projects/${encodeURIComponent(project.projectId)}/keys`;
    const rows = d => (Array.isArray(d) ? d : d?.keys || d?.data?.keys || d?.data || d?.items || d?.results || []);
    const cursorOf = d => d?.next_cursor ?? d?.nextCursor ?? d?.cursor ?? d?.meta?.next_cursor ?? d?.pagination?.next_cursor ?? null;
    const fetchPage = async q => { try { return await flowRequest(`${base}?${q}&status=all&meta=1`); } catch { return null; } };
    const LIMIT = 100;
    for (const q of (match.search ? [`search=${encodeURIComponent(match.search)}&limit=${LIMIT}`] : [])) {
      const data = await fetchPage(q);
      for (const k of rows(data)) { const r = match(k); if (r) return r; }
    }
    for (const mode of ['cursor', 'offset', 'page']) {
      const seen = new Set(); let cursor = null;
      for (let n = 0; n < 50; n++) {
        const q = mode === 'cursor' ? `limit=${LIMIT}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
          : mode === 'offset' ? `limit=${LIMIT}&offset=${n * LIMIT}` : `limit=${LIMIT}&page=${n + 1}`;
        const data = await fetchPage(q);
        const list = rows(data);
        if (!list.length) break;
        const ids = list.map(k => k?.id ?? k?.key_id ?? k?.key_value ?? k?.key);
        if (ids.every(id => seen.has(id))) break;
        ids.forEach(id => seen.add(id));
        for (const k of list) { const r = match(k); if (r) return r; }
        if (mode === 'cursor') { cursor = cursorOf(data); if (!cursor) break; }
        if (list.length < LIMIT && mode !== 'cursor') break;
      }
    }
    return null;
  }

  // true / false when the key list shows device binding, null when it cannot be told.
  async function isDeviceBound(project, keyValue) {
    const match = k => (k && (k.key_value === keyValue || k.key === keyValue) ? { k } : null);
    match.search = keyValue;
    let hit;
    try { hit = await scanKeys(project, match); } catch { return null; }
    const k = hit?.k;
    if (!k) return null;
    if (Array.isArray(k.devices)) return k.devices.length > 0;
    for (const f of ['device_count', 'hwid_count', 'bound_devices']) if (typeof k[f] === 'number') return k[f] > 0;
    for (const f of ['hwid_set', 'hwid_bound', 'bound', 'is_bound']) if (typeof k[f] === 'boolean') return k[f];
    if ('hwid' in k) return Boolean(k.hwid) && !/^(any|none|null)/i.test(String(k.hwid));
    return null;
  }

  // FlowAuth addresses keys by id, so find the id that belongs to a key value.
  async function findKeyId(project, keyValue) {
    const match = k => { const id = k && JSON.stringify(k).includes(keyValue) ? (k.id ?? k.key_id ?? k._id) : null; return id != null ? { id } : null; };
    match.search = keyValue;
    const hit = await scanKeys(project, match);
    if (!hit) throw new Error('Could not find this key in FlowAuth (HTTP 404).');
    return hit.id;
  }

  // Finds a key FlowAuth already links to this Discord user (id in discord field or operator note).
  async function detectKey(guildId, project, userId) {
    const match = k => {
      const keyValue = k?.key_value || k?.key;
      if (!keyValue || !JSON.stringify(k).includes(userId)) return null;
      const info = normalize(k);
      const known = records()[keyValue];
      if (!info.active || (known?.discordId && known.discordId !== userId)) return null;
      return { keyValue, k, info, known };
    };
    match.search = userId;
    const hit = await scanKeys(project, match);
    if (!hit) return null;
    const { keyValue, k, info, known } = hit;
    records()[keyValue] = { ...(known || {}), keyId: k.id ?? k.key_id ?? k._id ?? known?.keyId ?? null, guildId, projectId: project.projectId, discordId: userId, issuedBy: known?.issuedBy ?? null, issuedAt: known?.issuedAt || Date.now(), redeemedAt: known?.redeemedAt || Date.now(), expiresAt: info.expiresAt, revoked: false, lastHwidReset: known?.lastHwidReset || 0, hwidResets: known?.hwidResets || 0 };
    save();
    return [keyValue, records()[keyValue]];
  }

  // Reads the project's HWID reset settings (cooldown days, resets allowed) from FlowAuth.
  const policyCache = {};
  async function resetPolicy(project) {
    const hit = policyCache[project.projectId];
    if (hit && Date.now() - hit.at < 300000) return hit.value;
    const value = { cooldownDays: null, allowed: null };
    try {
      const data = await flowRequest(`/projects/${encodeURIComponent(project.projectId)}`);
      const walk = o => {
        if (!o || typeof o !== 'object') return;
        for (const [k, v] of Object.entries(o)) {
          if (typeof v === 'number' && /reset.*cooldown|cooldown.*reset/i.test(k)) value.cooldownDays ??= v;
          else if (typeof v === 'boolean' && /(allow|enable).*(hwid|device).*reset|reset.*(allowed|enabled)/i.test(k)) value.allowed ??= v;
          else if (v && typeof v === 'object') walk(v);
        }
      };
      walk(data);
    } catch {}
    policyCache[project.projectId] = { at: Date.now(), value };
    return value;
  }

  const blacklist = () => (db.buyerBlacklist ||= {});
  const blacklistReason = (guildId, userId) => blacklist()[`${guildId}:${userId}`]?.reason || null;

  // Deletes a key on FlowAuth: DELETE /v1/keys/{keyId}, falling back to the project-scoped path.
  async function deleteKeyOnFlowAuth(project, keyValue, rec) {
    try {
      rec.keyId ??= await findKeyId(project, keyValue);
      try { await flowRequest(`/keys/${encodeURIComponent(rec.keyId)}`, null, null, 'DELETE'); return { ok: true }; }
      catch (err) {
        if (!/HTTP (404|405)\b/.test(err.message)) throw err;
        await callEndpoint('keyRevoke', project, keyValue);
        return { ok: true };
      }
    } catch (err) { return { ok: false, error: String(err.message || err).replace(/\s+/g, ' ').slice(0, 140) }; }
  }

  // Removes the Buyer role of a project (or every project) when the user has no other live key there.
  async function stripBuyerRoles(guild, userId, onlyProjectId, reason) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return 'User is not in the server, so no role was removed.';
    const removed = [];
    for (const project of Object.values(flowProjects(guild.id))) {
      if (onlyProjectId != null && String(project.projectId) !== String(onlyProjectId)) continue;
      const roleId = projectSettings(guild.id, project.projectId).roleId;
      if (!roleId || !member.roles.cache.has(roleId)) continue;
      const stillBuyer = onlyProjectId != null && Object.values(records()).some(r => r.guildId === guild.id && String(r.projectId) === String(project.projectId) && r.discordId === userId && isLive(r));
      if (stillBuyer) continue;
      if (await member.roles.remove(roleId, reason).then(() => true).catch(() => false)) removed.push(`<@&${roleId}>`);
    }
    return removed.length ? `Removed role(s): ${removed.join(' ')}.` : '';
  }

  // Refresh a linked license against FlowAuth before granting panel actions.
  async function refreshLicense(guild, project, keyValue, rec) {
    if (!rec || rec.revoked || rec.expired) return false;
    if (rec.expiresAt && rec.expiresAt <= Date.now()) {
      rec.expired = true; rec.expiredAt ||= Date.now(); save();
      if (rec.discordId) await stripBuyerRoles(guild, rec.discordId, project.projectId, 'NYXARIS license expired');
      return false;
    }
    try {
      const info = normalize(await callEndpoint('keyLookup', project, keyValue));
      if (info.expiresAt != null) rec.expiresAt = info.expiresAt;
      if (!info.active || (info.expiresAt && info.expiresAt <= Date.now())) {
        rec.expired = true; rec.expiredAt ||= Date.now(); rec.expiryStatus = info.status || 'expired';
        save();
        if (rec.discordId) await stripBuyerRoles(guild, rec.discordId, project.projectId, 'NYXARIS license expired or inactive');
        return false;
      }
      rec.lastStatusCheck = Date.now();
      save();
      return true;
    } catch (err) {
      // A temporary API/network failure must not revoke a still-valid local license.
      rec.lastStatusCheckError = String(err.message || err).slice(0, 180);
      if (rec.expiresAt && rec.expiresAt <= Date.now()) {
        rec.expired = true; rec.expiredAt ||= Date.now(); save();
        if (rec.discordId) await stripBuyerRoles(guild, rec.discordId, project.projectId, 'NYXARIS license expired');
        return false;
      }
      return true;
    }
  }

  let expiryMonitorStarted = false;
  function startExpiryMonitor(client) {
    if (expiryMonitorStarted) return;
    expiryMonitorStarted = true;
    const sweep = async () => {
      for (const [keyValue, rec] of Object.entries(records())) {
        if (!rec || rec.revoked || rec.expired || !rec.discordId || !rec.guildId) continue;
        const guild = client.guilds.cache.get(rec.guildId) || await client.guilds.fetch(rec.guildId).catch(() => null);
        if (!guild) continue;
        const project = projectById(rec.guildId, rec.projectId);
        if (!project) continue;
        await refreshLicense(guild, project, keyValue, rec);
      }
    };
    // Check on startup and every 2 minutes so expired FlowAuth keys lose Discord access promptly.
    sweep().catch(err => console.error('[NYXARIS] License expiry sweep failed:', err));
    const timer = setInterval(() => sweep().catch(err => console.error('[NYXARIS] License expiry sweep failed:', err)), 120000);
    timer.unref?.();
  }

  // Match only explicit Discord-link fields or operator notes; avoid guessing from unrelated key data.
  function keyBelongsToDiscordUser(key, userId) {
    if (!key || typeof key !== 'object') return false;
    const fields = ['discord_id', 'discordId', 'discord_user_id', 'discordUserId', 'linked_discord_id', 'linkedDiscordId'];
    if (fields.some(field => String(key[field] ?? '') === String(userId))) return true;
    const note = String(key.operator_note ?? key.operatorNote ?? key.note ?? '');
    return note.includes(String(userId));
  }

  async function scanAllProjectKeys(project, search) {
    const base = `/projects/${encodeURIComponent(project.projectId)}/keys`;
    const rows = d => Array.isArray(d) ? d : d?.keys || d?.data?.keys || d?.data || d?.items || d?.results || [];
    const cursorOf = d => d?.next_cursor ?? d?.nextCursor ?? d?.cursor ?? d?.meta?.next_cursor ?? d?.pagination?.next_cursor ?? null;
    const found = new Map();
    const fetchPage = async q => flowRequest(`${base}?${q}&status=all&meta=1`);
    const limit = 100;
    try {
      const first = await fetchPage(`search=${encodeURIComponent(search)}&limit=${limit}`);
      for (const key of rows(first)) {
        const value = key?.key_value ?? key?.key;
        if (value) found.set(String(value), key);
      }
    } catch {}
    for (const mode of ['cursor', 'offset', 'page']) {
      const seen = new Set(); let cursor = null;
      for (let n = 0; n < 50; n++) {
        let data;
        try {
          const q = mode === 'cursor' ? `limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
            : mode === 'offset' ? `limit=${limit}&offset=${n * limit}` : `limit=${limit}&page=${n + 1}`;
          data = await fetchPage(q);
        } catch { break; }
        const list = rows(data);
        if (!list.length) break;
        const ids = list.map(k => String(k?.id ?? k?.key_id ?? k?.key_value ?? k?.key ?? ''));
        if (ids.every(id => seen.has(id))) break;
        ids.forEach(id => seen.add(id));
        for (const key of list) {
          const value = key?.key_value ?? key?.key;
          if (value) found.set(String(value), key);
        }
        if (mode === 'cursor') { cursor = cursorOf(data); if (!cursor) break; }
        if (list.length < limit && mode !== 'cursor') break;
      }
    }
    return [...found.values()];
  }

  async function wipeUserKeys(guild, userId, onlyProjectId, byId) {
    const notes = []; let count = 0, failed = 0;
    const targets = new Map();
    for (const [keyValue, rec] of Object.entries(records())) {
      if (rec.guildId === guild.id && rec.discordId === userId &&
          (onlyProjectId == null || String(rec.projectId) === String(onlyProjectId)) &&
          (!rec.revoked || rec.revocationPending)) targets.set(keyValue, rec);
    }
    // Also discover keys created outside this bot (for example directly in FlowAuth).
    const projects = Object.values(flowProjects(guild.id)).filter(project =>
      onlyProjectId == null || String(project.projectId) === String(onlyProjectId));
    for (const project of projects) {
      try {
        const remoteKeys = await scanAllProjectKeys(project, userId);
        for (const key of remoteKeys) {
          if (!keyBelongsToDiscordUser(key, userId)) continue;
          const keyValue = String(key.key_value ?? key.key ?? '');
          if (!keyValue) continue;
          const existing = targets.get(keyValue) || records()[keyValue] || {};
          const rec = targets.get(keyValue) || existing;
          Object.assign(rec, { guildId: guild.id, projectId: project.projectId, discordId: userId,
            keyId: key.id ?? key.key_id ?? key._id ?? rec.keyId ?? null });
          records()[keyValue] = rec;
          targets.set(keyValue, rec);
        }
      } catch (err) {
        notes.push(`Could not scan **${project.name}** for additional keys (${String(err.message || err).slice(0,100)}). Check FlowAuth manually.`);
      }
    }

    for (const [keyValue, rec] of targets) {
      const project = projectById(guild.id, rec.projectId);
      const res = project ? await deleteKeyOnFlowAuth(project, keyValue, rec) : { ok: false, error: 'project is no longer connected' };
      if (res.ok) {
        rec.revoked = true; rec.revocationPending = false; rec.revokedAt = Date.now(); rec.revokedBy = byId;
        count++;
      } else {
        // Never mark a key deleted locally when FlowAuth rejected or could not confirm the operation.
        rec.revoked = false; rec.revocationPending = true; rec.lastRevocationError = res.error;
        failed++;
        notes.push(`FlowAuth could not revoke \`${mask(keyValue)}\` (${res.error}). It may still work until revoked in FlowAuth.`);
      }
    }
    save();
    return { count, failed, notes };
  }

  // Normalizes whatever the key-lookup endpoint returns into one shape.
  function normalize(data) {
    const d = data?.key && typeof data.key === 'object' ? data.key : (data?.data && typeof data.data === 'object' ? data.data : data) || {};
    const status = String(d.status || d.state || '').toLowerCase();
    const exp = d.expires_at ?? d.expiresAt ?? d.expiry ?? d.expires ?? null;
    const expMs = exp ? (typeof exp === 'number' ? (exp < 1e12 ? exp * 1000 : exp) : Date.parse(exp)) : null;
    const flagged = d.revoked === true || d.banned === true || d.active === false || BAD_STATES.has(status);
    return { active: !flagged, status: status || (flagged ? 'inactive' : 'active'), expiresAt: Number.isFinite(expMs) ? expMs : null, hwidSet: Boolean(d.hwid || d.hwid_set || d.hwidBound), raw: d };
  }

  const isLive = r => r && !r.revoked && !r.expired && !(r.expiresAt && r.expiresAt <= Date.now());
  const userRecord = (guildId, projectId, userId) =>
    Object.entries(records()).find(([, r]) => r.guildId === guildId && String(r.projectId) === String(projectId) && r.discordId === userId && isLive(r) && r.redeemedAt);
  const mask = k => (k.length > 8 ? `${k.slice(0, 4)}…${k.slice(-4)}` : '••••');

  // Called by /flow-whitelist so the issued key is pre-assigned to the buyer.
  function registerIssuedKey({ guildId, projectId, keyValue, keyId = null, discordId, issuedBy, days }) {
    records()[keyValue] = {
      keyId, guildId, projectId, discordId, issuedBy, issuedAt: Date.now(), redeemedAt: null,
      expiresAt: days ? Date.now() + days * 86400000 : null, revoked: false, lastHwidReset: 0, hwidResets: 0
    };
    save();
  }

  function memberHasWhitelistRole(member, guildId, projectId) {
    const roleIds = projectSettings(guildId, projectId).whitelistRoleIds || [];
    return roleIds.find(roleId => member?.roles?.cache?.has(roleId)) || null;
  }

  // Role-whitelisted members receive their own private FlowAuth key on first panel use.
  // This mirrors /whitelist without sharing one key across every member of the role.
  async function ensureRoleAccessKey(i, project, roleId) {
    const existing = userRecord(i.guildId, project.projectId, i.user.id) || await detectKey(i.guildId, project, i.user.id);
    if (existing) return existing;
    const result = await flowRequest(`/projects/${encodeURIComponent(project.projectId)}/keys`, {
      count: 1, length: 32, tier: 'premium',
      note: `NYXARIS role whitelist: ${i.user.username} (${i.user.id}) via role ${roleId}`
    }, `nyxaris-role-whitelist:${i.guildId}:${project.projectId}:${i.user.id}`);
    const item = Array.isArray(result.created) ? result.created[0] : null;
    const keyValue = item?.key_value || item?.key;
    if (!keyValue) throw new Error('FlowAuth returned no key value. Check the FlowAuth dashboard.');
    registerIssuedKey({ guildId: i.guildId, projectId: project.projectId, keyValue, keyId: item?.id ?? item?.key_id ?? item?._id ?? null, discordId: i.user.id, issuedBy: null, days: null });
    records()[keyValue].redeemedAt = Date.now();
    records()[keyValue].roleWhitelistRoleId = roleId;
    records()[keyValue].roleWhitelistIssued = true;
    save();
    return [keyValue, records()[keyValue]];
  }

  function panelPayload(guildId, project, user) {
    const mode = projectSettings(guildId, project.projectId).mode || 'keyless';
    const keyed = mode === 'key';

    // Preserve the existing keyless panel exactly as it was.
    if (!keyed) {
      const e = new EmbedBuilder().setColor(0x5865F2)
        .setAuthor({ name: 'NYXARIS • SCRIPT PORTAL', iconURL: user.displayAvatarURL() })
        .setTitle(`${project.name} | Script Access`)
        .setDescription('Press **Open Script** to receive the keyless loader. Access is available to all server members.')
        .setFooter({ text: `Project ID: ${project.projectId} • KEYLESS ACCESS • NYXARIS` })
        .setTimestamp();
      const btn = new ButtonBuilder().setCustomId(`buyer:script:${project.projectId}`)
        .setLabel('Open Script').setEmoji('📜').setStyle(ButtonStyle.Primary);
      return { embeds: [e], components: [new ActionRowBuilder().addComponents(btn)] };
    }

    const e = new EmbedBuilder().setColor(0x5865F2)
      .setAuthor({ name: 'NYXARIS • BUYER PORTAL', iconURL: user.displayAvatarURL() })
      .setTitle(`${project.name} | Script Access`)
      .setDescription('Manage your license and script access below.')
      .setFooter({ text: `Project ID: ${project.projectId} • KEY ACCESS • NYXARIS` });
    const id = project.projectId;
    const btn = (action, label, emoji, style) =>
      new ButtonBuilder().setCustomId(`buyer:${action}:${id}`).setLabel(label).setEmoji(emoji).setStyle(style);
    return {
      embeds: [e],
      components: [
        new ActionRowBuilder().addComponents(
          btn('redeem', 'Redeem Key', '🔑', ButtonStyle.Success),
          btn('script', 'Get Script', '📜', ButtonStyle.Primary)
        ),
        new ActionRowBuilder().addComponents(
          btn('role', 'Buyer Role', '👤', ButtonStyle.Secondary),
          btn('hwid', 'Reset HWID', '⚙️', ButtonStyle.Secondary),
          btn('stats', 'License Info', '📊', ButtonStyle.Secondary)
        )
      ]
    };
  }

  async function handleCommand(i, server) {
    const name = i.commandName;
    if (!isFlowManager(i)) return safeReply(i, 'Only the owner and the selected FlowAuth manager role can use this command.');
    if (name === 'hwid-logs') {
      const channel = i.options.getChannel('channel');
      db.hwidTrackingChannels ||= {};
      if (!channel) {
        delete db.hwidTrackingChannels[i.guildId];
        save();
        return safeReply(i, 'HWID tracking logs disabled for this server.');
      }
      if (!channel.isTextBased?.() || !channel.send) return safeReply(i, 'Choose a text channel.');
      db.hwidTrackingChannels[i.guildId] = channel.id;
      save();
      const base = String(process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
      const secret = process.env.FLOWAUTH_WEBHOOK_SECRET;
      const hook = base && secret ? `${base}/flowauth/webhook?token=${encodeURIComponent(secret)}` : null;
      return safeReply(i, `FlowAuth tracking logs will be sent to ${channel}. Keep this channel private.\n${hook ? `Set this URL as the FlowAuth project Logs webhook:\n\`${hook}\`` : 'To receive live FlowAuth events, set PUBLIC_BASE_URL and FLOWAUTH_WEBHOOK_SECRET in hosting variables, then use the webhook URL format: PUBLIC_BASE_URL/flowauth/webhook?token=FLOWAUTH_WEBHOOK_SECRET.'}\nFlowAuth must include device/executor fields in its event for those values to appear.`);
    }
    if (name === 'whitelist-logs') {
      const channel = i.options.getChannel('channel');
      db.buyerTranscriptChannels ||= {};
      if (!channel) {
        delete db.buyerTranscriptChannels[i.guildId];
        save();
        return safeReply(i, 'Whitelist transcripts disabled for this server.');
      }
      if (!channel.isTextBased?.() || !channel.send) return safeReply(i, 'Choose a text channel.');
      db.buyerTranscriptChannels[i.guildId] = channel.id;
      save();
      return safeReply(i, `Whitelist transcripts will now be sent to ${channel}. Keep this channel private and restrict access to trusted staff.`);
    }
    if (name === 'deletekey' || name === 'blacklist' || name === 'unblacklist') {
      await i.deferReply({ ephemeral: true });
      const user = i.options.getUser('user', true);
      if (name === 'unblacklist') {
        if (!blacklist()[`${i.guildId}:${user.id}`]) return safeReply(i, `${user} is not blacklisted.`);
        delete blacklist()[`${i.guildId}:${user.id}`]; save();
        await log(server, `${i.user.tag} removed ${user.tag} from the blacklist.`);
        return safeReply(i, `${user} was removed from the blacklist. Their old keys stay deleted, so give them a new key with /whitelist.`);
      }
      if (name === 'deletekey') {
        const pname = i.options.getString('project');
        const project = pname ? flowProjects(i.guildId)[pname.trim().toLowerCase()] : null;
        if (pname && !project) return safeReply(i, 'Project not found.');
        const { count, failed, notes } = await wipeUserKeys(server, user.id, project?.projectId ?? null, i.user.id);
        if (!count && !failed) return safeReply(i, `${user} has no linked active key${project ? ` for **${project.name}**` : ''}. Keys created directly in FlowAuth must include their Discord ID in the operator note to be discovered.`);
        if (!count && failed) return safeReply(i, [`No key was confirmed revoked for ${user}.`, ...notes, 'Fix the FlowAuth API permission/endpoint, then run /deletekey again.'].join('\n'));
        const roleNote = await stripBuyerRoles(server, user.id, project?.projectId ?? null, `Key deleted by ${i.user.tag}`);
        await log(server, `${i.user.tag} revoked ${count} key(s) of ${user.tag}${project ? ` (${project.name})` : ''}.`);
        return safeReply(i, [`FlowAuth confirmed revocation for ${count} key(s) of ${user}.`, failed ? `${failed} key(s) still need revocation; run /deletekey again after fixing the API issue.` : 'No pending revocations remain.', roleNote, ...notes].filter(Boolean).join('\n'));
      }
      const reason = i.options.getString('reason', true).trim();
      blacklist()[`${i.guildId}:${user.id}`] = { reason, by: i.user.id, at: Date.now() };
      const { count, failed, notes } = await wipeUserKeys(server, user.id, null, i.user.id);
      const roleNote = await stripBuyerRoles(server, user.id, null, `Blacklisted by ${i.user.tag}: ${reason}`);
      save();
      await user.send(`You have been blacklisted from **${server.name}**'s NYXARIS panels.\nReason: ${reason}\nFlowAuth key revocation: ${count} confirmed, ${failed} pending/failed. If a key is still active, server staff must complete revocation in FlowAuth.`).catch(() => {});
      await log(server, `${i.user.tag} blacklisted ${user.tag}. Reason: ${reason}. FlowAuth revocations confirmed: ${count}; pending/failed: ${failed}.`);
      return safeReply(i, [`${user} is blacklisted. Reason: ${reason}`, `FlowAuth successfully revoked: ${count} key(s).`, failed ? `Revocation pending/failed: ${failed} key(s). Run /blacklist again after fixing the FlowAuth API permission or endpoint; these keys may still work.` : 'All keys the bot could identify were confirmed revoked.', roleNote, ...notes].filter(Boolean).join('\n'));
    }
    const pnameRaw = i.options.getString('project');
    const pname = pnameRaw ? String(pnameRaw).trim() : '';
    const projects = flowProjects(i.guildId);
    const selectedKey = db.activeFlowProjects?.[i.guildId];
    let project = pname ? projects[pname.toLowerCase()] : (selectedKey ? projects[selectedKey] : null);
    if (name === 'setup-script') {
      const pid = i.options.getInteger('project_id'), ch = i.options.getChannel('channel');
      if (!project && pname && pid && ch) {
        project = projects[pname.toLowerCase()] = { name: pname, projectId: pid, channelId: ch.id, createdBy: i.user.id, createdAt: Date.now() };
      } else if (project && pid && ch) {
        const previousProjectId = String(project.projectId);
        project.projectId = pid;
        project.channelId = ch.id;
        // If staff reconnects an existing project to a new FlowAuth ID, carry its panel settings forward.
        if (previousProjectId !== String(pid)) {
          db.buyerSettings ||= {};
          db.buyerSettings[i.guildId] ||= {};
          const oldSettings = db.buyerSettings[i.guildId][previousProjectId];
          if (oldSettings) {
            db.buyerSettings[i.guildId][String(pid)] = { ...oldSettings, ...(db.buyerSettings[i.guildId][String(pid)] || {}) };
            delete db.buyerSettings[i.guildId][previousProjectId];
          }
        }
      }
    }
    if (!project) return safeReply(i, 'No project is selected. Run `/keydrop` with a project, or run `/setup-script` with a project name, `project_id`, and `channel` first.');
    // Keep one active project per server so setup, panel publishing and keydrop stay in sync.
    db.activeFlowProjects ||= {};
    db.activeFlowProjects[i.guildId] = Object.keys(projects).find(k => projects[k] === project) || project.name.toLowerCase();
    save();

    if (name === 'keydrop') {
      await i.deferReply({ ephemeral: true });
      const channel = i.options.getChannel('channel', true);
      if (!channel.isTextBased() || !channel.guildId || channel.guildId !== i.guildId)
        return safeReply(i, 'Choose a text channel in this server.');
      const duration = i.options.getString('duration', true);
      const amount = i.options.getInteger('amount') || 1;
      const unitDays = { day: 1, week: 7, month: 30, year: 365 };
      const days = duration === 'lifetime' ? null : unitDays[duration] * amount;
      const durationLabel = duration === 'lifetime' ? 'Lifetime' : `${amount} ${duration}${amount === 1 ? '' : 's'} (${days} days)`;
      let created;
      try {
        const result = await flowRequest(`/projects/${encodeURIComponent(project.projectId)}/keys`, {
          count: 1, length: 32, tier: 'premium', ...(days ? { duration_days: days } : {}),
          note: `NYXARIS keydrop by ${i.user.username} (${i.user.id})`
        }, `nyxaris-keydrop:${i.id}`);
        const item = Array.isArray(result.created) ? result.created[0] : null;
        created = { keyValue: item?.key_value || item?.key, keyId: item?.id ?? item?.key_id ?? item?._id ?? null };
        if (!created.keyValue) throw new Error('FlowAuth returned no key value. Check the FlowAuth dashboard before retrying.');
      } catch (err) {
        console.error('keydrop failed:', err);
        return safeReply(i, `Keydrop creation failed: ${String(err.message || err).slice(0, 600)}`);
      }
      registerIssuedKey({ guildId: i.guildId, projectId: project.projectId, keyValue: created.keyValue, keyId: created.keyId, discordId: null, issuedBy: i.user.id, days });
      let countdown;
      try {
        countdown = await channel.send({
          embeds: [embed('🎁 NYXARIS KEYDROP', `A **${durationLabel}** key for **${project.name}** is dropping soon!\n\n**10**`) ],
          allowedMentions: { parse: [] }
        });
      } catch (err) {
        console.error('keydrop countdown could not post:', err);
        return safeReply(i, 'The key was created in FlowAuth, but I could not post the countdown. Check my View Channel, Send Messages, and Embed Links permissions.');
      }
      for (let n = 9; n >= 1; n--) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        await countdown.edit({ embeds: [embed('🎁 NYXARIS KEYDROP', `A **${durationLabel}** key for **${project.name}** is dropping soon!\n\n**${n}**`)] }).catch(() => {});
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
      await countdown.edit({ embeds: [embed('🎁 NYXARIS KEYDROP', `The **${durationLabel}** key for **${project.name}** is now available below!`)] }).catch(() => {});
      await channel.send({
        embeds: [embed('🔑 KEY DROP • CLAIM NOW', `**Project:** ${project.name}\n**Duration:** ${durationLabel}\n**Key:**\n\`\`\`\n${created.keyValue}\n\`\`\`\nFirst come, first served. Redeem it through the project's key panel/loader.`)],
        allowedMentions: { parse: [] }
      });
      await log(server, `${i.user.tag} started a public ${durationLabel} keydrop for ${project.name} in #${channel.name}.`);
      return safeReply(i, `Keydrop posted in ${channel}. The key is public, so anyone who can view that channel may copy and redeem it.`);
    }

    if (name === 'buyer-role-set') {
      const role = i.options.getRole('role', true);
      const me = server.members.me;
      if (!me?.permissions.has(PermissionsBitField.Flags.ManageRoles) || role.position >= me.roles.highest.position)
        return safeReply(i, 'I cannot manage that role. Move my bot role above it and enable Manage Roles.');
      projectSettings(i.guildId, project.projectId).roleId = role.id;
      save();
      return safeReply(i, `Buyer role for **${project.name}** set to ${role}. New /whitelist users will receive it automatically, and it will be removed when their license expires or is revoked.`);
    }

    if (name === 'whitelist-role' || name === 'unwhitelist-role') {
      await i.deferReply({ ephemeral: true });
      const role = i.options.getRole('role', true);
      const ps = projectSettings(i.guildId, project.projectId);
      ps.whitelistRoleIds ||= [];
      if (name === 'whitelist-role') {
        if (!ps.whitelistRoleIds.includes(role.id)) ps.whitelistRoleIds.push(role.id);
        save();
        await i.channel?.send({ content: `**Role access enabled:** ${role} can now use **${project.name}** Key mode without manually redeeming a key. Each member receives an individual license on first use.`, allowedMentions: { roles: [role.id] } }).catch(() => {});
        await log(server, `${i.user.tag} role-whitelisted ${role.name} for ${project.name}.`);
        return safeReply(i, `${role} is now whitelisted for **${project.name}**. Members get their own FlowAuth key automatically when they use the panel.`);
      }
      if (!ps.whitelistRoleIds.includes(role.id)) return safeReply(i, `${role} is not whitelisted for **${project.name}**.`);
      ps.whitelistRoleIds = ps.whitelistRoleIds.filter(id => id !== role.id);
      const notes = [];
      for (const [keyValue, rec] of Object.entries(records())) {
        if (rec.guildId !== i.guildId || String(rec.projectId) !== String(project.projectId) || rec.roleWhitelistRoleId !== role.id || rec.revoked) continue;
        const result = await deleteKeyOnFlowAuth(project, keyValue, rec);
        if (result.ok) { rec.revoked = true; rec.revokedAt = Date.now(); rec.revokedBy = i.user.id; }
        else { rec.revocationPending = true; rec.lastRevocationError = result.error; notes.push(`Could not revoke ${mask(keyValue)} in FlowAuth (${result.error}). Revoke it manually in FlowAuth.`); }
      }
      save();
      await i.channel?.send({ content: `**Role access removed:** ${role} can no longer use **${project.name}** through role whitelist.`, allowedMentions: { parse: [] } }).catch(() => {});
      await log(server, `${i.user.tag} removed role whitelist ${role.name} from ${project.name}.`);
      return safeReply(i, [`${role} was removed from the whitelist for **${project.name}**.`, 'Role-issued keys were revoked where FlowAuth confirmed deletion.', ...notes].join('\n'));
    }

    if (name === 'whitelist' || name === 'genkey') {
      await i.deferReply({ ephemeral: true });
      const days = i.options.getInteger('days');
      const count = name === 'genkey' ? (i.options.getInteger('count') || 1) : 1;
      const user = name === 'whitelist' ? i.options.getUser('user', true) : null;
      if (user && blacklistReason(i.guildId, user.id)) return safeReply(i, `${user} is blacklisted (${blacklistReason(i.guildId, user.id)}). Run /unblacklist first.`);
      let keys, created;
      try {
        const result = await flowRequest(`/projects/${project.projectId}/keys`, {
          count, length: 32, tier: 'premium', ...(days ? { duration_days: days } : {}),
          note: user ? `NYXARIS whitelist: ${user.username} (${user.id})` : `NYXARIS genkey by ${i.user.username} (${i.user.id})`
        }, `nyxaris-${name}:${i.id}`);
        created = (Array.isArray(result.created) ? result.created : []).map(c => ({ keyValue: c?.key_value || c?.key, keyId: c?.id ?? c?.key_id ?? c?._id ?? null })).filter(c => c.keyValue);
        keys = created.map(c => c.keyValue);
        if (!keys.length) throw new Error('FlowAuth returned no key value. Check the FlowAuth dashboard before retrying.');
      } catch (err) {
        console.error(`${name} failed:`, err);
        return safeReply(i, `Key creation failed: ${String(err.message || err).slice(0, 700)}`);
      }
      const dur = days ? `${days} day(s)` : 'Lifetime';

      if (name === 'genkey') {
        for (const c of created) registerIssuedKey({ guildId: i.guildId, projectId: project.projectId, keyValue: c.keyValue, keyId: c.keyId, discordId: null, issuedBy: i.user.id, days });
        return safeReply(i, `Generated ${keys.length} key(s) for **${project.name}** (${dur}):\n\`\`\`\n${keys.join('\n')}\n\`\`\`Buyers redeem them with **Redeem Key** on the panel.`);
      }

      const keyValue = keys[0];
      registerIssuedKey({ guildId: i.guildId, projectId: project.projectId, keyValue, keyId: created[0].keyId, discordId: user.id, issuedBy: i.user.id, days });
      records()[keyValue].redeemedAt = Date.now(); save();
      const notes = [];
      const roleId = projectSettings(i.guildId, project.projectId).roleId;
      if (roleId) {
        const member = await server.members.fetch(user.id).catch(() => null);
        const role = await server.roles.fetch(roleId).catch(() => null);
        const me = server.members.me;
        if (!member) notes.push('User is not in this server, so no role was assigned.');
        else if (!role || !me?.permissions.has(PermissionsBitField.Flags.ManageRoles) || role.position >= me.roles.highest.position)
          notes.push('Could not assign the Buyer role; check the role exists, bot Manage Roles permission, and role hierarchy.');
        else await member.roles.add(role, `Whitelisted by ${i.user.tag}`).then(() => notes.push('Buyer role assigned.')).catch(() => notes.push('Could not assign the Buyer role; check my permissions.'));
      } else notes.push('No Buyer role is configured yet. Staff can set one with `/buyer-role-set`.');
      let dm = true;
      await user.send(`You have been whitelisted for **${project.name}**.\n\nYour key: \`${keyValue}\`\nDuration: ${dur}\nUse the panel buttons in the server to get your script.`).catch(() => { dm = false; });
      if (!dm) notes.push(`Could not DM the key. It is: \`${keyValue}\` (only visible to you).`);
      await i.channel?.send({ content: `${user} got whitelisted! You can access the panel in <#${project.channelId}>.`, allowedMentions: { users: [user.id] } }).catch(() => {});
      await log(server, `${i.user.tag} whitelisted ${user.tag} for ${project.name} (${dur}).`);
      try {
        const transcriptResult = await sendWhitelistTranscript(server, { admin: i.user, user, project, keyValue, days });
        if (!transcriptResult.ok) notes.push('Whitelist succeeded, but no transcript was posted: run `/whitelist-logs` to configure a private transcript channel.');
      } catch (err) {
        console.error('Whitelist transcript failed:', err);
        notes.push('Whitelist succeeded, but the transcript could not be posted. Check the transcript channel permissions.');
      }
      return safeReply(i, [`${user} whitelisted for **${project.name}** (${dur}).`, ...notes].join('\n'));
    }

    if (name === 'setup-script') {
      const s = projectSettings(i.guildId, project.projectId);
      const mode = i.options.getString('mode');
      const loader = i.options.getString('loader');
      const loaderUrl = i.options.getString('loader_url');
      if (mode) s.mode = mode;
      if (loaderUrl) {
        let ok = false; try { ok = new URL(loaderUrl.trim()).protocol === 'https:'; } catch {}
        if (!ok) return safeReply(i, 'The loader URL must be a valid https link.');
        s.loaderUrl = loaderUrl.trim();
      }
      if (loader) s.loader = loader.trim();
      const activeMode = s.mode || 'keyless';
      const configuredLoader = s.loaderUrl || s.loader;
      if (activeMode === 'key' && configuredLoader && !s.loaderUrl && !configuredLoader.includes('{key}'))
        return safeReply(i, 'Key mode custom loaders must include the `{key}` placeholder where the key should be inserted.');
      if (activeMode === 'keyless' && s.loader && (s.loader.includes('{key}') || /script_key\s*=/.test(s.loader)))
        return safeReply(i, 'Keyless mode cannot contain `{key}` or a `script_key` assignment. Use Key mode or remove the key requirement.');
      save();
      return safeReply(i, `Script setup for **${project.name}** saved.\nMode: **${activeMode.toUpperCase()}**\nAccess: ${activeMode === 'key' ? 'valid FlowAuth project key required' : 'all server members'}\nLoader URL: ${s.loaderUrl || 'not set'}\nCustom loader: ${s.loader ? 'set' : 'not set'}\nRun \`/script-panel\` to publish/update the panel.`);
    }

    if (name === 'script-panel') {
      const channel = await server.channels.fetch(project.channelId).catch(() => null);
      if (!channel?.isTextBased() || !channel.send) return safeReply(i, 'The project channel is unavailable.');
      await channel.send(panelPayload(i.guildId, project, i.user));
      return safeReply(i, `Buyer panel published in ${channel}.`);
    }

    if (name === 'unwhitelist') {
      await i.deferReply({ ephemeral: true });
      const user = i.options.getUser('user', true);
      const matches = Object.entries(records()).filter(([, r]) => r.guildId === i.guildId && String(r.projectId) === String(project.projectId) && r.discordId === user.id && !r.revoked);
      if (!matches.length) return safeReply(i, `${user} has no active key for **${project.name}**.`);
      const notes = [];
      for (const [keyValue, r] of matches) {
        const res = await deleteKeyOnFlowAuth(project, keyValue, r);
        if (!res.ok) notes.push(`FlowAuth could not delete \`${mask(keyValue)}\` (${res.error}). Delete it in the dashboard too.`);
        r.revoked = true; r.expired = false; r.revokedAt = Date.now(); r.revokedBy = i.user.id;
      }
      save();
      const roleId = projectSettings(i.guildId, project.projectId).roleId;
      let roleNote = '';
      if (roleId) {
        const member = await server.members.fetch(user.id).catch(() => null);
        const stillBuyer = Object.values(records()).some(r => r.guildId === i.guildId && String(r.projectId) === String(project.projectId) && r.discordId === user.id && isLive(r));
        if (member && !stillBuyer) await member.roles.remove(roleId, `Unwhitelisted by ${i.user.tag}`).then(() => { roleNote = 'Buyer role removed.'; }).catch(() => { roleNote = 'Could not remove the Buyer role; check my permissions.'; });
      }
      await i.channel?.send({ content: `${user} has been unwhitelisted from **${project.name}**.`, allowedMentions: { users: [user.id] } }).catch(() => {});
      await log(server, `${i.user.tag} unwhitelisted ${user.tag} from ${project.name}.`);
      return safeReply(i, [`${user} was unwhitelisted from **${project.name}**.`, roleNote, ...notes].filter(Boolean).join('\n'));
    }
  }

  async function handleComponent(i) {
    if (!i.guildId || !i.guild) return safeReply(i, 'This only works inside a server.');
    const [, action, projectId] = i.customId.split(':');
    const project = projectById(i.guildId, projectId);
    const blocked = blacklistReason(i.guildId, i.user.id);
    if (blocked) return safeReply(i, `You are blacklisted and cannot use this panel.\nReason: ${blocked}`);

    if (i.isModalSubmit()) {
      await i.deferReply({ ephemeral: true });
      if (!project) return safeReply(i, 'This panel is no longer connected to a project.');
      return redeem(i, project, i.fields.getTextInputValue('key').trim());
    }

    if (!project) return safeReply(i, 'This panel is no longer connected to a project.');
    const ps = projectSettings(i.guildId, project.projectId);

    // Key mode: restore the full buyer portal actions from the earlier panel.
    if ((ps.mode || 'keyless') === 'key') {
      if (action === 'redeem') {
        const roleId = memberHasWhitelistRole(i.member, i.guildId, project.projectId);
        if (roleId) {
          await i.deferReply({ ephemeral: true });
          try {
            await ensureRoleAccessKey(i, project, roleId);
            return safeReply(i, `Role access verified for **${project.name}**. Your individual license is ready. Press **Get Script** to receive your loader.`);
          } catch (err) {
            return safeReply(i, `Could not activate role access right now: ${String(err.message || err).slice(0, 300)}`);
          }
        }
        const modal = new ModalBuilder().setCustomId(`buyer:key:${project.projectId}`).setTitle(`${project.name} • Redeem Key`);
        const field = new TextInputBuilder().setCustomId('key').setLabel('Your license key')
          .setStyle(TextInputStyle.Short).setRequired(true).setMinLength(8).setMaxLength(128);
        modal.addComponents(new ActionRowBuilder().addComponents(field));
        return i.showModal(modal);
      }

      if (!['script', 'role', 'hwid', 'stats'].includes(action))
        return safeReply(i, 'This button is no longer available.');
      if (onCooldown(i.user.id)) return safeReply(i, 'Slow down a little and try again.');
      await i.deferReply({ ephemeral: true });

      let found = userRecord(i.guildId, project.projectId, i.user.id) ||
        await detectKey(i.guildId, project, i.user.id);
      const roleId = memberHasWhitelistRole(i.member, i.guildId, project.projectId);
      if (!found && roleId) {
        try { found = await ensureRoleAccessKey(i, project, roleId); }
        catch (err) { return safeReply(i, `Could not activate role access right now: ${String(err.message || err).slice(0, 300)}`); }
      }
      if (!found) return safeReply(i, 'No active key found for your account. Press **Redeem Key** and enter your key, or ask staff to whitelist your role.');
      const [keyValue, rec] = found;
      const licenseActive = await refreshLicense(i.guild, project, keyValue, rec);
      if (!licenseActive) return safeReply(i, 'Your license has expired or is inactive. Your Buyer role has been removed; contact staff if you need renewed access.');
      if (rec.roleWhitelistIssued && (!roleId || roleId !== rec.roleWhitelistRoleId))
        return safeReply(i, 'Your role-based access is no longer active. Ask staff to restore your role whitelist.');

      if (action === 'script') return sendKeyLoader(i, project, keyValue);

      if (action === 'role') {
        const roleId = projectSettings(i.guildId, project.projectId).roleId;
        if (!roleId) return safeReply(i, 'The Buyer role has not been configured yet. Contact staff.');
        const me = i.guild.members.me;
        const role = await i.guild.roles.fetch(roleId).catch(() => null);
        if (!role || !me?.permissions.has(PermissionsBitField.Flags.ManageRoles) || role.position >= me.roles.highest.position)
          return safeReply(i, 'I cannot assign the Buyer role right now. Contact staff.');
        await i.member.roles.add(role, `Buyer verified for ${project.name}`);
        return safeReply(i, `Access verified. You now have ${role}.`);
      }

      if (action === 'stats') {
        let live = null;
        try { live = normalize(await callEndpoint('keyLookup', project, keyValue)); } catch {}
        const exp = live?.expiresAt ?? rec.expiresAt;
        const e = embed(`${project.name} | License Info`, [
          `**Key:** \`${mask(keyValue)}\``,
          `**Status:** ${live ? (live.active ? 'Active' : `Inactive (${live.status})`) : 'Active (not re-checked with FlowAuth)'}`,
          `**Expires:** ${exp ? `<t:${Math.floor(exp / 1000)}:F> (<t:${Math.floor(exp / 1000)}:R>)` : 'Lifetime'}`,
          `**Redeemed:** <t:${Math.floor(rec.redeemedAt / 1000)}:R>`,
          `**HWID resets used:** ${rec.hwidResets || 0}`
        ].join('\n'));
        return safeReply(i, { embeds: [e] });
      }

      if (action === 'hwid') {
        const cooldownMs = Number(config.buyer?.hwidCooldownHours ?? 24) * 3600000;
        const wait = (rec.lastHwidReset || 0) + cooldownMs - Date.now();
        if (wait > 0) return safeReply(i, `You can reset your HWID again <t:${Math.floor((Date.now() + wait) / 1000)}:R>.`);
        try {
          if (rec.keyId == null) { rec.keyId = await findKeyId(project, keyValue); save(); }
          await resetFlowAuthHwid(rec.keyId);
          rec.lastHwidReset = Date.now();
          rec.pendingDeviceAfterReset = true;
          rec.hwidResets = (rec.hwidResets || 0) + 1;
          save();
          await log(i.guild, `${i.user.tag} reset HWID for ${project.name}.`);
          return safeReply(i, 'Your HWID has been reset. Run the script on your new device.');
        } catch (err) {
          console.error('HWID reset failed:', err.message);
          await log(i.guild, `HWID reset failed for ${i.user.tag} (${project.name}): ${String(err.message).slice(0, 300)}`);
          return safeReply(i, `HWID reset failed: ${String(err.message).replace(/\s+/g, ' ').slice(0, 200)}`);
        }
      }
      return;
    }

    // Keyless mode remains the original one-button flow.
    if (action !== 'script') return safeReply(i, 'This button is no longer available.');
    if (onCooldown(i.user.id)) return safeReply(i, 'Slow down a little and try again.');
    await i.deferReply({ ephemeral: true });

    const loader = ps.loaderUrl
      ? `loadstring(game:HttpGet("${ps.loaderUrl}"))()`
      : String(ps.loader || '').trim();
    if (!loader) return safeReply(i, 'The keyless loader has not been configured yet. Ask staff to run `/setup-script`.');
    if (loader.includes('{key}') || /script_key\s*=/.test(loader))
      return safeReply(i, 'This project is configured with a key-based loader. Ask staff to select Keyless mode in `/setup-script` to use open access.');
    return safeReply(i, `Your **${project.name}** keyless loader:\n\`\`\`lua\n${loader}\n\`\`\``);
  }

  async function redeem(i, project, keyValue) {
    if (!/^[\w\-.:]{8,128}$/.test(keyValue)) return safeReply(i, 'That does not look like a valid key.');
    const existing = records()[keyValue];
    if (existing) {
      if (existing.guildId !== i.guildId || String(existing.projectId) !== String(project.projectId)) return safeReply(i, 'That key belongs to a different project.');
      if (existing.revoked) return safeReply(i, 'That key has been revoked.');
      if (existing.expiresAt && existing.expiresAt < Date.now()) return safeReply(i, 'That key has expired.');
      if (existing.discordId && existing.discordId !== i.user.id) return safeReply(i, 'That key is already assigned to another account.');
      existing.discordId = i.user.id; existing.redeemedAt ||= Date.now(); save();
      return safeReply(i, `Key activated for **${project.name}**. Use **Get Script** to receive your loader.`);
    }
    // Unknown locally: only accept if FlowAuth confirms it exists and is active.
    let info;
    try { info = normalize(await callEndpoint('keyLookup', project, keyValue)); }
    catch (err) { return safeReply(i, /HTTP 404/.test(err.message) ? 'Invalid key.' : 'Could not verify that key with FlowAuth right now. Try again later or contact staff.'); }
    if (!info.active) return safeReply(i, `That key is not active (${info.status}).`);
    if (info.expiresAt && info.expiresAt < Date.now()) return safeReply(i, 'That key has expired.');
    records()[keyValue] = { guildId: i.guildId, projectId: project.projectId, discordId: i.user.id, issuedBy: null, issuedAt: Date.now(), redeemedAt: Date.now(), expiresAt: info.expiresAt, revoked: false, lastHwidReset: 0, hwidResets: 0 };
    save();
    return safeReply(i, `Key activated for **${project.name}**. Use **Get Script** to receive your loader.`);
  }

  async function sendKeyLoader(i, project, keyValue) {
    const ps = projectSettings(i.guildId, project.projectId);
    let loader = ps.loaderUrl
      ? `script_key=\"${keyValue}\"\nloadstring(game:HttpGet(\"${ps.loaderUrl}\"))()`
      : String(ps.loader || '').trim().replace(/\{key\}/gi, keyValue);
    if (!loader) return safeReply(i, `Key redeemed for **${project.name}**, but the key-based loader is not configured. Ask staff to run \`/setup-script\`.`);
    return safeReply(i, `Key verified for **${project.name}**. Your loader:\n\`\`\`lua\n${loader}\n\`\`\``);
  }

  // Builds the loader line a buyer pastes into their executor.
  function loaderFor(guildId, projectId) {
    const ps = projectSettings(guildId, projectId);
    return ps.loaderUrl ? `loadstring(game:HttpGet("${ps.loaderUrl}"))()` : String(ps.loader || '').trim();
  }

  return { handleCommand, handleComponent, registerIssuedKey, loaderFor, blacklistReason, startExpiryMonitor };
}

module.exports = { createBuyer };
