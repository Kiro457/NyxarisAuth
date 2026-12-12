const { Events, PermissionsBitField } = require('discord.js');

const INVITE_RE = /(?:discord\.gg|discord(?:app)?\.com\/invite|discord\.new)\/([\w-]{2,})/gi;
const URL_RE = /(?:https?:\/\/|hxxps?:\/\/|www\.)[^\s<>()]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|gg|io|xyz|me|co|app|dev|ly|tv|to|cc|club|site|online|shop|store|link|ru|cn|info|biz|top|live|click|work|pro|cloud|website|fun|icu|pw|tk|ml|ga|cf)\b(?:\/[^\s]*)?/gi;
const MODULE_LABELS = { raid: 'Anti-raid', spam: 'Anti-spam', links: 'Anti-link', invites: 'Anti-invite (Discord servers)', mentions: 'Mass mentions', caps: 'Excess caps' };
const FAKE_ACCOUNT_AGE_MS = 3 * 86400000;

function createProtection(ctx) {
  const { client, db, save, config, embed, log, safeReply, isBotAdmin } = ctx;

  /* ---------------------------- invite tracking ---------------------------- */
  const statsFor = (guildId, userId) => (((db.inviteStats ||= {})[guildId] ||= {})[userId] ||= { joins: 0, left: 0, fake: 0 });
  const metaFor = guildId => ((db.inviteMeta ||= {})[guildId] ||= {});
  const legacyOf = (userId, st) => Math.max(0, (db.inviteCounts?.[userId] || 0) - st.joins);
  const activeOf = (userId, st) => legacyOf(userId, st) + st.joins - st.left - st.fake;

  async function primeInvites(guild) {
    const invites = await guild.invites.fetch().catch(() => null);
    if (!invites) return;
    (db.inviteUses ||= {})[guild.id] = Object.fromEntries(invites.map(inv => [inv.code, inv.uses || 0]));
    const meta = metaFor(guild.id);
    for (const inv of invites.values()) if (inv.inviter) meta[inv.code] ??= inv.inviter.id;
    save();
  }

  // Returns the inviter's id (or null when the invite could not be determined).
  async function onMemberJoin(member) {
    const guild = member.guild;
    const protectionSettings = settings(guild.id);
    const raid = protectionSettings.modules.raid;
    if (raid.enabled) {
      const now = Date.now();
      const joins = (raidTracker.get(guild.id) || []).filter(t => now - t < raid.seconds * 1000);
      joins.push(now); raidTracker.set(guild.id, joins);
      const accountAgeHours = (now - member.user.createdTimestamp) / 3600000;
      if (joins.length >= raid.joins && accountAgeHours < raid.minAccountHours && member.moderatable) {
        const duration = Math.max(1, Math.min(protectionSettings.timeoutMinutes, 60));
        await member.timeout(duration * 60000, 'NYXARIS anti-raid: rapid join burst and new account').catch(() => {});
        await log(guild, `Anti-raid: ${member.user.tag} joined during a burst (${joins.length} joins/${raid.seconds}s; account age ${Math.floor(accountAgeHours)}h). Timeout attempted.`);
      }
    }
    const current = await guild.invites.fetch().catch(() => null);
    if (!current) return null;
    const previous = (db.inviteUses ||= {})[guild.id] || {};
    const meta = metaFor(guild.id);
    let inviterId = null;
    const used = current.find(inv => (inv.uses || 0) > (previous[inv.code] || 0));
    if (used) inviterId = meta[used.code] ?? used.inviter?.id ?? null;
    else {
      // A single-use or max-use invite disappears right after being used.
      const gone = Object.keys(previous).filter(code => !current.has(code));
      if (gone.length === 1) inviterId = meta[gone[0]] ?? null;
    }
    db.inviteUses[guild.id] = Object.fromEntries(current.map(inv => [inv.code, inv.uses || 0]));
    for (const inv of current.values()) if (inv.inviter) meta[inv.code] ??= inv.inviter.id;
    if (!inviterId) { save(); return null; }
    const st = statsFor(guild.id, inviterId);
    const fake = Date.now() - member.user.createdTimestamp < FAKE_ACCOUNT_AGE_MS;
    st.joins++; if (fake) st.fake++;
    (db.inviteJoins ||= {})[`${guild.id}:${member.id}`] = { inviterId, fake };
    save();
    return inviterId;
  }

  function onMemberLeave(member) {
    const key = `${member.guild.id}:${member.id}`;
    const rec = db.inviteJoins?.[key];
    if (!rec) return;
    const st = statsFor(member.guild.id, rec.inviterId);
    st.left++;
    delete db.inviteJoins[key];
    save();
  }

  /* -------------------------------- automod -------------------------------- */
  const defaultsFor = () => ({
    timeoutMinutes: 10, allowOwnInvites: true, allowedDomains: [], exemptRoles: [], exemptChannels: [],
    modules: {
      raid: { enabled: Boolean(config.antiRaid?.enabled), action: 'timeout', joins: Number(config.antiRaid?.joins || 8), seconds: Number(config.antiRaid?.seconds || 10), minAccountHours: Number(config.antiRaid?.minAccountHours || 24) },
      spam: { enabled: Boolean(config.antiSpam?.enabled), action: 'timeout', messages: Number(config.antiSpam?.maxMessages || 6), seconds: Math.round(Number(config.antiSpam?.intervalMs || 7000) / 1000) },
      links: { enabled: Boolean(config.antiLink?.enabled), action: 'delete' },
      invites: { enabled: false, action: 'delete' },
      mentions: { enabled: false, action: 'timeout', limit: 5 },
      caps: { enabled: false, action: 'delete', percent: 70, minLength: 15 }
    }
  });
  const settings = guildId => {
    const base = defaultsFor();
    const current = ((db.automod ||= {})[guildId] ||= base);
    current.modules ||= {};
    for (const [key, value] of Object.entries(base.modules)) current.modules[key] = { ...value, ...(current.modules[key] || {}) };
    current.exemptRoles ||= []; current.exemptChannels ||= []; current.allowedDomains ||= [];
    if (current.allowOwnInvites === undefined) current.allowOwnInvites = true;
    if (!current.timeoutMinutes) current.timeoutMinutes = 10;
    return current;
  };

  const spamTracker = new Map();
  const raidTracker = new Map();
  const ownInviteCache = new Map();

  async function ownInviteCodes(guild) {
    const hit = ownInviteCache.get(guild.id);
    if (hit && Date.now() - hit.at < 60000) return hit.codes;
    const invites = await guild.invites.fetch().catch(() => null);
    const codes = new Set(invites ? [...invites.keys()].map(c => c.toLowerCase()) : []);
    if (guild.vanityURLCode) codes.add(guild.vanityURLCode.toLowerCase());
    ownInviteCache.set(guild.id, { at: Date.now(), codes });
    return codes;
  }

  function isExempt(message, s) {
    if (isBotAdmin(message.author.id, message)) return true;
    const perms = message.member?.permissions;
    if (perms?.has(PermissionsBitField.Flags.Administrator) || perms?.has(PermissionsBitField.Flags.ManageMessages)) return true;
    if (s.exemptChannels.includes(message.channelId) || (message.channel.parentId && s.exemptChannels.includes(message.channel.parentId))) return true;
    return s.exemptRoles.some(r => message.member?.roles.cache.has(r));
  }

  async function punish(message, s, moduleName, reason, extraIds = []) {
    const mod = s.modules[moduleName];
    const ids = [...new Set([message.id, ...extraIds])];
    if (ids.length > 1) await message.channel.bulkDelete(ids, true).catch(() => message.delete().catch(() => {}));
    else await message.delete().catch(() => {});
    let outcome = 'message removed';
    const member = message.member;
    if (mod.action === 'timeout' && member?.moderatable) {
      const ok = await member.timeout(s.timeoutMinutes * 60000, `NYXARIS automod: ${reason}`).then(() => true).catch(() => false);
      if (ok) outcome = `timed out for ${s.timeoutMinutes} min`;
    } else if (mod.action === 'kick' && member?.kickable) {
      const ok = await member.kick(`NYXARIS automod: ${reason}`).then(() => true).catch(() => false);
      if (ok) outcome = 'kicked';
    }
    const notice = await message.channel.send(`${message.author}, ${reason}.`).catch(() => null);
    if (notice) setTimeout(() => notice.delete().catch(() => {}), 5000);
    await log(message.guild, `Automod (${MODULE_LABELS[moduleName]}): ${message.author.tag} in <#${message.channelId}> - ${reason} (${outcome}).`);
  }

  // Returns true when the message was handled by a protection module.
  async function handleMessage(message) {
    if (!message.guild || message.author.bot) return false;
    const s = settings(message.guild.id);
    const m = s.modules;
    if (!Object.values(m).some(x => x.enabled) || isExempt(message, s)) return false;
    const content = message.content || '';

    if (m.spam.enabled) {
      const now = Date.now(), key = `${message.guild.id}:${message.author.id}`;
      const recent = (spamTracker.get(key) || []).filter(e => now - e.ts < m.spam.seconds * 1000);
      const normalized = content.toLowerCase().replace(/\s+/g, ' ').trim();
      recent.push({ ts: now, id: message.id, channelId: message.channelId, content: normalized });
      spamTracker.set(key, recent);
      const duplicateCount = normalized.length >= 4 ? recent.filter(e => e.content === normalized).length : 0;
      if (recent.length >= m.spam.messages || duplicateCount >= 3) {
        spamTracker.delete(key);
        await punish(message, s, 'spam', 'slow down, you are sending messages too fast', recent.filter(e => e.channelId === message.channelId).map(e => e.id));
        return true;
      }
    }

    const inviteCodes = [...content.matchAll(INVITE_RE)].map(x => x[1].toLowerCase());
    if (m.invites.enabled && inviteCodes.length) {
      const own = s.allowOwnInvites ? await ownInviteCodes(message.guild) : new Set();
      if (inviteCodes.some(c => !own.has(c))) {
        await punish(message, s, 'invites', 'Discord server invites are not allowed here');
        return true;
      }
    }

    if (m.links.enabled) {
      const rawText = [content, ...message.embeds.flatMap(e => [e.url, e.description, e.title].filter(Boolean))].join(' ');
      const text = rawText.replace(/[。．｡]/g, '.').replace(/\s*\[\.\]\s*/g, '.').replace(/\s*\(dot\)\s*/gi, '.').replace(INVITE_RE, ' ');
      const hosts = [...text.matchAll(URL_RE)].map(x => x[0].replace(/^hxxps?:\/\//i, '').replace(/^https?:\/\//i, '').split(/[/?#]/)[0].replace(/^www\./i, '').toLowerCase().replace(/[,;.!]+$/, ''));
      const blocked = hosts.some(h => !s.allowedDomains.some(d => h === d || h.endsWith(`.${d}`)));
      if (blocked) {
        await punish(message, s, 'links', 'links are not allowed here');
        return true;
      }
    }

    if (m.mentions.enabled) {
      const count = message.mentions.users.size + message.mentions.roles.size + (message.mentions.everyone ? 1 : 0);
      if (count >= m.mentions.limit) {
        await punish(message, s, 'mentions', 'too many mentions in one message');
        return true;
      }
    }

    if (m.caps.enabled && content.length >= m.caps.minLength) {
      const letters = content.replace(/[^a-z]/gi, '');
      if (letters.length >= m.caps.minLength && (letters.replace(/[^A-Z]/g, '').length / letters.length) * 100 >= m.caps.percent) {
        await punish(message, s, 'caps', 'please do not use excessive caps');
        return true;
      }
    }
    return false;
  }

  /* -------------------------------- commands -------------------------------- */
  function viewEmbed(guildId) {
    const s = settings(guildId), m = s.modules;
    const on = x => (x ? 'ON' : 'OFF');
    const lines = [
      `**Anti-raid:** ${on(m.raid.enabled)} | ${m.raid.joins} joins / ${m.raid.seconds}s | new accounts under ${m.raid.minAccountHours}h`,
      `**Anti-spam:** ${on(m.spam.enabled)} | ${m.spam.messages} msgs / ${m.spam.seconds}s | ${m.spam.action}`,
      `**Anti-link:** ${on(m.links.enabled)} | ${m.links.action} | allowed: ${s.allowedDomains.join(', ') || 'none'}`,
      `**Anti-invite:** ${on(m.invites.enabled)} | ${m.invites.action} | own server invites ${s.allowOwnInvites ? 'allowed' : 'blocked'}`,
      `**Mass mentions:** ${on(m.mentions.enabled)} | limit ${m.mentions.limit} | ${m.mentions.action}`,
      `**Excess caps:** ${on(m.caps.enabled)} | ${m.caps.percent}% over ${m.caps.minLength} chars | ${m.caps.action}`,
      `**Timeout length:** ${s.timeoutMinutes} min`,
      `**Exempt roles:** ${s.exemptRoles.map(r => `<@&${r}>`).join(' ') || 'none'}`,
      `**Exempt channels:** ${s.exemptChannels.map(c => `<#${c}>`).join(' ') || 'none'}`,
      '\nBot admins and members with Manage Messages are always exempt.'
    ];
    return embed('Server Protection', lines.join('\n'));
  }

  async function handleCommand(i) {
    if (!i.guildId) return safeReply(i, 'This only works inside a server.');
    const name = i.commandName;

    if (name === 'invites') {
      const user = i.options.getUser('user') || i.user;
      const st = statsFor(i.guildId, user.id);
      return safeReply(i, { embeds: [embed(`${user.username}'s Invites`, [
        `**Active invites:** ${activeOf(user.id, st)}`,
        `**Joined:** ${st.joins + legacyOf(user.id, st)} | **Left:** ${st.left} | **Fake (new accounts):** ${st.fake}`
      ].join('\n'))] }, false);
    }

    if (name === 'invite-leaderboard') {
      const ids = new Set([...Object.keys(db.inviteStats?.[i.guildId] || {}), ...Object.keys(db.inviteCounts || {})]);
      const rows = [...ids].map(id => ({ id, st: statsFor(i.guildId, id) }))
        .map(r => ({ ...r, active: activeOf(r.id, r.st) })).filter(r => r.active > 0 || r.st.joins > 0)
        .sort((a, b) => b.active - a.active).slice(0, 10);
      if (!rows.length) return safeReply(i, 'No invites have been tracked yet.', false);
      const medals = ['🥇', '🥈', '🥉'];
      const text = rows.map((r, n) => `${medals[n] || `**${n + 1}.**`} <@${r.id}> - **${r.active}** invites (${r.st.joins + legacyOf(r.id, r.st)} joined, ${r.st.left} left, ${r.st.fake} fake)`).join('\n');
      return safeReply(i, { embeds: [embed('Invite Leaderboard', text)] }, false);
    }

    if (name !== 'automod') return;
    const s = settings(i.guildId), m = s.modules, sub = i.options.getSubcommand();
    let note = '';
    if (sub === 'view') return safeReply(i, { embeds: [viewEmbed(i.guildId)] });
    if (sub === 'raid') {
      m.raid.enabled = i.options.getBoolean('enabled', true);
      const joins = i.options.getInteger('joins'); const seconds = i.options.getInteger('seconds'); const age = i.options.getInteger('min_account_hours');
      if (joins !== null) m.raid.joins = joins; if (seconds !== null) m.raid.seconds = seconds; if (age !== null) m.raid.minAccountHours = age;
      note = `Anti-raid is ${m.raid.enabled ? 'ON' : 'OFF'}: ${m.raid.joins} joins/${m.raid.seconds}s; flag accounts younger than ${m.raid.minAccountHours}h.`;
    } else if (sub === 'toggle') {
      const mod = i.options.getString('module', true), on = i.options.getBoolean('enabled', true);
      m[mod].enabled = on; note = `${MODULE_LABELS[mod]} is now ${on ? 'ON' : 'OFF'}.`;
    } else if (sub === 'action') {
      const mod = i.options.getString('module', true), action = i.options.getString('action', true);
      m[mod].action = action; note = `${MODULE_LABELS[mod]} will now: ${action}.`;
    } else if (sub === 'spam') {
      m.spam.messages = i.options.getInteger('messages', true); m.spam.seconds = i.options.getInteger('seconds', true);
      note = `Spam limit: ${m.spam.messages} messages in ${m.spam.seconds}s.`;
    } else if (sub === 'mentions') {
      m.mentions.limit = i.options.getInteger('limit', true); note = `Mention limit: ${m.mentions.limit} per message.`;
    } else if (sub === 'caps') {
      m.caps.percent = i.options.getInteger('percent', true); m.caps.minLength = i.options.getInteger('min_length', true);
      note = `Caps limit: ${m.caps.percent}% for messages over ${m.caps.minLength} characters.`;
    } else if (sub === 'timeout') {
      s.timeoutMinutes = i.options.getInteger('minutes', true); note = `Timeout length: ${s.timeoutMinutes} minutes.`;
    } else if (sub === 'own-invites') {
      s.allowOwnInvites = i.options.getBoolean('allow', true); note = `Invites to this server are now ${s.allowOwnInvites ? 'allowed' : 'blocked'}.`;
    } else if (sub === 'allow-domain') {
      const domain = i.options.getString('domain', true).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].trim();
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return safeReply(i, 'That does not look like a valid domain, for example `youtube.com`.');
      if (i.options.getBoolean('remove')) { s.allowedDomains = s.allowedDomains.filter(d => d !== domain); note = `Removed ${domain} from allowed domains.`; }
      else { if (!s.allowedDomains.includes(domain)) s.allowedDomains.push(domain); note = `${domain} is now allowed by anti-link.`; }
    } else if (sub === 'exempt') {
      const role = i.options.getRole('role'), channel = i.options.getChannel('channel'), remove = i.options.getBoolean('remove');
      if (!role && !channel) return safeReply(i, 'Pick a role or a channel.');
      const apply = (list, id) => (remove ? list.filter(x => x !== id) : (list.includes(id) ? list : [...list, id]));
      if (role) s.exemptRoles = apply(s.exemptRoles, role.id);
      if (channel) s.exemptChannels = apply(s.exemptChannels, channel.id);
      note = `${remove ? 'Removed' : 'Added'} exemption: ${[role, channel].filter(Boolean).join(' ')}.`;
    }
    save();
    return safeReply(i, note || 'Saved.');
  }

  function register() {
    client.on(Events.InviteCreate, invite => {
      if (!invite.guild) return;
      (db.inviteUses ||= {})[invite.guild.id] ||= {};
      db.inviteUses[invite.guild.id][invite.code] = invite.uses || 0;
      if (invite.inviter) metaFor(invite.guild.id)[invite.code] ??= invite.inviter.id;
      save();
    });
  }

  // Public helpers used by the rewards panel.
  const invitesOf = (guildId, userId) => {
    const st = statsFor(guildId, userId);
    return { active: activeOf(userId, st), joined: st.joins + legacyOf(userId, st), left: st.left, fake: st.fake };
  };
  function resetInvites(guildId, userId) {
    statsFor(guildId, userId);
    db.inviteStats[guildId][userId] = { joins: 0, left: 0, fake: 0 };
    if (db.inviteCounts) db.inviteCounts[userId] = 0;
    for (const [key, rec] of Object.entries(db.inviteJoins || {})) if (key.startsWith(`${guildId}:`) && rec.inviterId === userId) delete db.inviteJoins[key];
    save();
  }
  const registerInviteOwner = (guildId, code, userId) => { metaFor(guildId)[code] = userId; save(); };
  function leaderboardRows(guildId, limit = 10) {
    const ids = new Set([...Object.keys(db.inviteStats?.[guildId] || {}), ...Object.keys(db.inviteCounts || {})]);
    return [...ids].map(id => ({ id, ...invitesOf(guildId, id) })).filter(r => r.active > 0 || r.joined > 0).sort((a, b) => b.active - a.active).slice(0, limit);
  }

  return { invitesOf, resetInvites, registerInviteOwner, leaderboardRows, primeInvites, onMemberJoin, onMemberLeave, handleMessage, handleCommand, register };
}

module.exports = { createProtection };
